import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { and, eq, ne, asc, desc, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { agentSessions, agentMessages, agentRuns, documents, idempotencyKeys } from '../../db/schema.js';
import { ApiError } from '../../errors.js';
import { requireAuth } from '../../auth/jwt.js';
import { writeAudit } from '../../audit.js';
import { createAiProvider } from '../../ai/createProvider.js';
import type { AiContext, AiMessage, AiResponse, BankHttpCall, LlmCallAudit } from '../../ai/interface.js';
import { historyMessageLimit } from '../../ai/interface.js';
import {
  agentSafetyRefusalText,
  detectPromptInjection,
} from '../../ai/promptInjection.js';
import {
  bankActivityLabel,
  bankActivityResult,
  demoFaultsSchema,
  documentStatusIds,
  type AgentSseEvent,
  type AgentUiBlock,
  type DemoFaults,
} from '@vadarod/shared';
import { randomUUID } from 'node:crypto';
import { config } from '../../config.js';
import { isActionRecall, summarizeActions } from '../../ai/actionMemory.js';
import { extractDemoBankFault } from '../../ai/nlu.js';
import { createHash } from 'node:crypto';
import { assertDemoOtp, rejectSignableDocument } from '../bank/sign.js';
import { HttpBankClient, defaultBankBaseUrl } from '../../bankClient/httpBank.js';
import { BankUpstreamError } from '../../ai/bankData.js';
import {
  createPendingConfirmation,
  evaluatePendingConfirmation,
  type PendingConfirmation,
} from './pendingConfirmation.js';
import { classifyConfirmAttempt } from './confirmPolicy.js';
import { isConfirmText } from './confirmText.js';
import { detectLocale, t } from '../../ai/i18n.js';
import { isAiStopped } from '../operator/aiStop.js';

const aiProvider = createAiProvider(config);
const paymentAcceptedText = 'Платёж отправлен. Статус обновится автоматически.';

/** Compact bank HTTP chain for audit meta (jury-readable ops log). */
function auditBankHttpCalls(calls?: BankHttpCall[]) {
  return (calls ?? []).map((call) => ({
    method: call.method,
    path: call.path,
    status: call.status,
    ms: call.ms,
    requestId: call.requestId,
  }));
}

function truncateAuditHash(hash: string | null | undefined): string | null {
  if (!hash) return null;
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-4)}`;
}

function auditLlmCalls(calls?: LlmCallAudit[]) {
  return (calls ?? []).map((call) => ({
    purpose: call.purpose,
    provider: call.provider,
    ...(call.model ? { model: call.model } : {}),
    ...(call.endpoint ? { endpoint: call.endpoint } : {}),
    ...(call.status != null ? { status: call.status } : {}),
    ...(call.ms != null ? { ms: call.ms } : {}),
    ...(call.promptPreview ? { promptPreview: call.promptPreview.slice(0, 500) } : {}),
    ...(call.toolCall ? { toolCall: call.toolCall } : {}),
  }));
}

function assistantAuditMeta(params: {
  intent?: string | null;
  runId?: string;
  stream?: boolean;
  via?: string;
  actionId?: string;
  userText?: string;
  durationMs?: number;
  steps?: string[];
  bankHttpCalls?: BankHttpCall[];
  llmCalls?: LlmCallAudit[];
  bankFailure?: AiResponse['bankFailure'];
  pending?: PendingConfirmation | null;
}) {
  const pending = params.pending ?? null;
  const steps = params.steps?.filter(Boolean).slice(0, 20);
  return {
    intent: params.intent ?? null,
    ...(params.runId !== undefined ? { runId: params.runId } : {}),
    ...(params.stream !== undefined ? { stream: params.stream } : {}),
    ...(params.via !== undefined ? { via: params.via } : {}),
    ...(params.actionId !== undefined ? { actionId: params.actionId } : {}),
    ...(params.userText ? { userText: params.userText.slice(0, 500) } : {}),
    ...(params.durationMs != null ? { durationMs: params.durationMs } : {}),
    ...(steps?.length ? { steps } : {}),
    bankHttpCalls: auditBankHttpCalls(params.bankHttpCalls),
    llmCalls: auditLlmCalls(params.llmCalls),
    ...(params.bankFailure ? { bankFailure: params.bankFailure } : {}),
    ...(pending
      ? {
          documentId: pending.documentId,
          documentVersion: pending.version,
          documentHash: truncateAuditHash(pending.documentHash),
        }
      : {}),
  };
}

function bearerToken(request: FastifyRequest): string | undefined {
  const auth = request.headers.authorization;
  if (!auth?.startsWith('Bearer ')) return undefined;
  return auth.slice(7);
}

function paymentExecutedMessageId(sessionId: string, documentId: number) {
  const hash = createHash('sha256').update(`payment-executed:${sessionId}:${documentId}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

const emptyDemoFaults: DemoFaults = { api500: false, searchEmpty: false, slow: false };

async function recentHistory(sessionId: string, currentMessageId: string): Promise<AiMessage[]> {
  const rows = await db.select({ role: agentMessages.role, text: agentMessages.text })
    .from(agentMessages)
    .where(and(eq(agentMessages.sessionId, sessionId), ne(agentMessages.id, currentMessageId)))
    .orderBy(desc(agentMessages.createdAt), desc(agentMessages.id))
    .limit(historyMessageLimit);
  return rows.reverse().map(({ role, text }) => ({ role: role as AiMessage['role'], text: text ?? '' }));
}

async function recallActions(sessionId: string): Promise<AiResponse> {
  const rows = await db.select({
    actions: sql<string[]>`jsonb_path_query_array(${agentMessages.blocks},
      '$[*].type')`,
    cancelled: sql<boolean>`starts_with(${agentMessages.text}, 'Платёж отменён. Черновик #')`,
    expenses: sql<boolean>`jsonb_path_exists(${agentMessages.blocks},
      '$[*] ? (@.type == "chart" && @.title == "Расходы по дням")')`,
  }).from(agentMessages)
    .where(and(eq(agentMessages.sessionId, sessionId), eq(agentMessages.role, 'assistant')))
    .orderBy(desc(agentMessages.createdAt), desc(agentMessages.id))
    .limit(100);
  return {
    text: summarizeActions(rows.map(row => {
      if (row.cancelled) return ['payment_cancelled'];
      if (row.expenses) return ['expenses'];
      return row.actions;
    })),
    blocks: [],
    intent: 'action_memory',
  };
}

function parseDemoFaults(raw: unknown): DemoFaults {
  const parsed = demoFaultsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : { ...emptyDemoFaults };
}

function sessionDemoFields(session: { demoFaults?: unknown }) {
  if (!config.DEMO_MODE) return {};
  return {
    demoFaultsEnabled: true as const,
    demoFaults: parseDemoFaults(session.demoFaults),
  };
}

function idempHash(body: unknown): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

const SIGNABLE_STATUS_IDS = [0, 17010] as const;

async function loadIdempotentResponse(params: {
  key: string;
  clientId: number;
  hash: string;
}) {
  const existing = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.key, params.key),
        eq(idempotencyKeys.clientId, params.clientId),
      ),
    );
  if (!existing[0]) return null;
  if (existing[0].requestHash !== params.hash) {
    throw new ApiError('IDEMPOTENCY_KEY_REUSED', 'Ключ уже использован с другими данными');
  }
  return existing[0].responseJson;
}

async function storeIdempotentResponse(params: {
  key: string;
  clientId: number;
  route: string;
  hash: string;
  responseJson: unknown;
}) {
  await db.insert(idempotencyKeys).values({
    key: params.key,
    clientId: params.clientId,
    route: params.route,
    requestHash: params.hash,
    responseJson: params.responseJson,
  }).onConflictDoNothing();
}

function lastExplainFromAi(aiResp: {
  monthlyExpense?: number;
  monthlyStart?: string;
  riskExplanation?: string;
  rehearsal?: { amount: string; date: string; title?: string };
  text?: string;
  intent?: string;
  explainSteps?: string[];
  includeInflows?: boolean;
  blocks: AgentUiBlock[];
}) {
  const forecast = aiResp.blocks.find((block) => block.type === 'forecast' || block.type === 'runway');
  const explanation = aiResp.blocks.find((block) => block.type === 'explain');
  const trace = aiResp.blocks.find((block) => block.type === 'trace');
  const balance = aiResp.blocks.find((block) => block.type === 'balance');
  const operations = aiResp.blocks.find((block) => block.type === 'operations');
  const accountFacts = balance?.accounts.map(({ accountNumber, balance, currency }) =>
    `Остаток на счёте ••${accountNumber.slice(-4)} — ${balance} ${currency.alphaCode}.`
  );
  const operationFacts = operations?.items.slice(0, 3).map(({ id, counterparty, amount }) =>
    `В истории найдена операция №${id}${counterparty ? ` в пользу ${counterparty}` : ''}${amount ? ` на ${amount} BYN` : ''}.`
  );
  return {
    horizonDays: forecast?.horizonDays,
    monthlyExpense: aiResp.monthlyExpense,
    monthlyStart: aiResp.monthlyStart,
    rehearsal: aiResp.rehearsal,
    riskExplanation: aiResp.riskExplanation,
    includeInflows: aiResp.includeInflows,
    steps: aiResp.explainSteps ?? explanation?.steps ?? [],
    intent: aiResp.intent ?? null,
    text: aiResp.text,
    facts: explanation?.facts ?? forecast?.facts ?? accountFacts ?? operationFacts,
    assumptions: explanation?.assumptions ?? forecast?.assumptions,
    formula: explanation?.formula,
    gaps: explanation?.gaps ?? [],
    decision: explanation?.decision,
    error: explanation?.error,
    traceSteps: trace?.steps,
  };
}

function wantsAgentStream(request: FastifyRequest): boolean {
  const q = request.query as { stream?: string };
  if (q.stream === '1' || q.stream === 'true') return true;
  return String(request.headers.accept ?? '').includes('text/event-stream');
}

function writeSse(reply: { raw: { write: (chunk: string) => boolean } }, event: AgentSseEvent) {
  reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
}

async function refusePromptInjection(params: {
  sessionId: string;
  clientId: number;
  requestId: string;
  text: string;
  matched: string;
  reason: string;
  label: string;
}) {
  const refusal = agentSafetyRefusalText({
    blocked: true,
    matched: params.matched,
    reason: params.reason,
    label: params.label,
  });
  const [assistantMsg] = await db.insert(agentMessages).values({
    sessionId: params.sessionId,
    role: 'assistant',
    text: refusal,
    blocks: [],
  }).returning();
  await writeAudit({
    clientId: params.clientId,
    action: 'agent.prompt_injection_blocked',
    objectType: 'session',
    objectId: params.sessionId,
    result: 'blocked',
    requestId: params.requestId,
    meta: {
      matched: params.matched.slice(0, 120),
      reason: params.reason,
      label: params.label,
      userText: params.text.slice(0, 200),
    },
  });
  return assistantMsg!;
}

async function persistAgentRun(params: {
  sessionId: string;
  aiResp: AiResponse;
  ms: number;
  status?: string;
}) {
  const explanation = lastExplainFromAi(params.aiResp);
  await db.insert(agentRuns).values({
    sessionId: params.sessionId,
    intent: params.aiResp.intent ?? null,
    status: params.status ?? 'ok',
    explanation,
    ms: params.ms,
  });
}

export async function registerAgentRoutes(app: FastifyInstance) {
  const auth = requireAuth;

  // ── POST /agent/sessions ─────────────────────────────────────────────────
  app.post('/sessions', { preHandler: auth }, async (request, reply) => {
    const clientId = request.clientId;
    const loginId = z.string().uuid().safeParse(request.loginId);
    const id = loginId.success ? loginId.data : undefined;
    const { session, messages, proactive } = await db.transaction(async (tx) => {
      const [created] = await tx.insert(agentSessions).values({ id, clientId })
        .onConflictDoNothing({ target: agentSessions.id }).returning();
      if (!created) {
        const [existing] = await tx.select().from(agentSessions)
          .where(and(eq(agentSessions.id, id!), eq(agentSessions.clientId, clientId)));
        if (!existing) throw new ApiError('NOT_FOUND', 'Сессия не найдена');
        const messages = await tx.select().from(agentMessages)
          .where(eq(agentMessages.sessionId, existing.id)).orderBy(asc(agentMessages.createdAt), asc(agentMessages.id));
        return { session: existing, messages };
      }

      const proactive = await aiProvider.proactiveOpen({
        clientId,
        sessionId: created.id,
        history: [],
        pendingDocumentId: null,
        pendingAction: null,
        authToken: bearerToken(request),
      });
      const messages = await tx.insert(agentMessages).values({
        sessionId: created.id,
        role: 'assistant',
        text: proactive.text,
        blocks: proactive.blocks as unknown[],
      }).returning();
      await tx.update(agentSessions).set({ lastExplain: lastExplainFromAi(proactive) })
        .where(eq(agentSessions.id, created.id));
      return { session: created, messages, proactive };
    });

    if (proactive) {
      await writeAudit({
        clientId, action: 'agent.session.create', objectType: 'session', objectId: session.id,
        result: 'ok', requestId: request.id,
      });
      await writeAudit({
        clientId: request.clientId,
        action: 'agent.proactive',
        objectType: 'session',
        objectId: session.id,
        result: 'ok',
        requestId: request.id,
        meta: { intent: proactive.intent },
      });
    }

    return reply.status(proactive ? 201 : 200).send({
      id: session.id,
      clientId: session.clientId,
      status: session.status,
      pendingDocumentId: session.pendingDocumentId,
      pendingRecipientSelection: session.pendingAction?.startsWith('recipient:')
        ? session.pendingAction
        : undefined,
      ...sessionDemoFields(session),
      messages: messages.map(msgToDto),
    });
  });

  // ── GET /agent/sessions/:id ──────────────────────────────────────────────
  app.get('/sessions/:id', { preHandler: auth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = await getSession(id, request);

    // On-read operator promotion
    await promoteAcceptedDocs(request.clientId);

    const msgs = await db
      .select()
      .from(agentMessages)
      .where(eq(agentMessages.sessionId, id))
      .orderBy(asc(agentMessages.createdAt));

    const messages = msgs.map(msgToDto);
    const paymentBlocks = messages.flatMap((message) => message.blocks.flatMap((block) =>
      block.type === 'document' && block.document.status.id === documentStatusIds.acceptedByBank
        ? [{ document: block.document, signedHere: message.role === 'assistant' && message.text === paymentAcceptedText }]
        : [],
    ));

    if (paymentBlocks.length) {
      const currentDocs = await db.select({
        id: documents.id,
        statusId: documents.statusId,
        statusName: documents.statusName,
        statusColor: documents.statusColor,
        statusIcon: documents.statusIcon,
      }).from(documents).where(and(
        eq(documents.clientId, request.clientId),
        inArray(documents.id, paymentBlocks.map(({ document }) => document.id)),
      ));
      const docsById = new Map(currentDocs.map((doc) => [doc.id, doc]));
      const knownMessageIds = new Set(messages.map((message) => message.id));
      const newCompletionMessages = new Map<string, typeof agentMessages.$inferInsert>();
      for (const { document, signedHere } of paymentBlocks) {
        const doc = docsById.get(document.id);
        if (doc) {
          document.status = {
            id: doc.statusId,
            name: doc.statusName,
            statusColor: doc.statusColor ?? undefined,
            iconName: doc.statusIcon ?? undefined,
          };
          if (signedHere && doc.statusId === documentStatusIds.executed) {
            const messageId = paymentExecutedMessageId(id, doc.id);
            if (!knownMessageIds.has(messageId)) {
              newCompletionMessages.set(messageId, {
                id: messageId,
                sessionId: id,
                role: 'assistant',
                text: `Банк исполнил платёж №${doc.id}.`,
                blocks: [],
              });
            }
          }
        }
      }
      if (newCompletionMessages.size) {
        await db.insert(agentMessages).values([...newCompletionMessages.values()]).onConflictDoNothing();
        const completed = await db.select().from(agentMessages).where(and(
          eq(agentMessages.sessionId, id),
          inArray(agentMessages.id, [...newCompletionMessages.keys()]),
        )).orderBy(asc(agentMessages.createdAt), asc(agentMessages.id));
        messages.push(...completed.map(msgToDto));
      }
    }

    return reply.send({
      id: session.id,
      clientId: session.clientId,
      status: session.status,
      pendingDocumentId: session.pendingDocumentId,
      pendingRecipientSelection: session.pendingAction?.startsWith('recipient:') ? session.pendingAction : undefined,
      ...sessionDemoFields(session),
      messages,
    });
  });

  // ── GET/PUT /agent/sessions/:id/demo-faults (DEMO_MODE jury panel) ───────
  app.get('/sessions/:id/demo-faults', { preHandler: auth }, async (request, reply) => {
    if (!config.DEMO_MODE) throw new ApiError('NOT_FOUND', 'Не найдено');
    const { id } = request.params as { id: string };
    const session = await getSession(id, request);
    return reply.send({
      demoFaultsEnabled: true,
      demoFaults: parseDemoFaults(session.demoFaults),
    });
  });

  app.put('/sessions/:id/demo-faults', { preHandler: auth }, async (request, reply) => {
    if (!config.DEMO_MODE) throw new ApiError('NOT_FOUND', 'Не найдено');
    const { id } = request.params as { id: string };
    await getSession(id, request);
    const parsed = demoFaultsSchema.safeParse(request.body ?? {});
    if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Некорректные флаги demo-faults');
    const demoFaults = parsed.data;
    await db.update(agentSessions).set({ demoFaults }).where(
      and(eq(agentSessions.id, id), eq(agentSessions.clientId, request.clientId)),
    );
    await writeAudit({
      clientId: request.clientId,
      action: 'agent.demo_faults',
      objectType: 'session',
      objectId: id,
      result: 'ok',
      requestId: request.id,
      meta: demoFaults,
    });
    return reply.send({ demoFaultsEnabled: true, demoFaults });
  });

  // ── POST /agent/sessions/:id/messages ────────────────────────────────────
  app.post(
    '/sessions/:id/messages',
    { preHandler: auth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSession(id, request);

      const bodySchema = z.object({ text: z.string().min(1) });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Поле text обязательно');
      const { text } = parsed.data;
      const locale = detectLocale(text);
      const faultQuery = config.DEMO_MODE ? extractDemoBankFault(text) : undefined;

      if (isAiStopped()) {
        const [paused] = await db.insert(agentMessages).values({
          sessionId: id,
          role: 'assistant',
          text: t(locale, 'aiPaused'),
          blocks: [],
        }).returning();
        return reply.send(msgToDto(paused!));
      }

      // Save user message
      const [currentMessage] = await db.insert(agentMessages).values({
        sessionId: id,
        role: 'user',
        text,
        blocks: [],
      }).returning({ id: agentMessages.id });

      await writeAudit({
        clientId: request.clientId,
        action: 'agent.message.user',
        objectType: 'session',
        objectId: id,
        result: 'ok',
        requestId: request.id,
        meta: { text: text.slice(0, 200) },
      });

      const injection = detectPromptInjection(text);
      if (injection.blocked) {
        const refused = await refusePromptInjection({
          sessionId: id,
          clientId: request.clientId,
          requestId: request.id,
          text,
          matched: injection.matched,
          reason: injection.reason,
          label: injection.label,
        });
        return reply.send(msgToDto(refused));
      }

      const hasPendingPayment = Boolean(session.pendingDocumentId) ||
        session.status === 'awaiting_otp' ||
        Boolean(session.pendingAction);

      // Text "Нет" / "отмена" cancels the pending draft the same way as the cancel button.
      if (hasPendingPayment && isCancelText(text)) {
        const cancelMsg = await cancelPendingPayment({
          sessionId: id,
          clientId: request.clientId,
          session,
          requestId: request.id,
          via: 'message',
        });
        return reply.send(msgToDto(cancelMsg));
      }

      // Text "Да" confirms a pending draft (before OTP), same as the confirm button.
      // Variant A: CONFIRM_TEXT_ENABLED=false → button-only.
      if (isConfirmText(text)) {
        const textConfirm = classifyConfirmAttempt({
          confirmTextEnabled: config.CONFIRM_TEXT_ENABLED,
          via: 'message',
          text,
          sessionStatus: session.status,
          hasPendingDocument: Boolean(session.pendingDocumentId),
        });
        if (textConfirm === 'no_pending') {
          const [assistantMsg] = await db.insert(agentMessages).values({
            sessionId: id,
            role: 'assistant',
            text: 'Пока нет черновика для подтверждения. Укажите сумму и получателя платежа.',
            blocks: [],
          }).returning();
          return reply.send(msgToDto(assistantMsg!));
        }
        if (textConfirm === 'button_only') {
          const [assistantMsg] = await db.insert(agentMessages).values({
            sessionId: id,
            role: 'assistant',
            text: t(locale, 'buttonOnlyConfirm'),
            blocks: [
              {
                type: 'actions',
                title: 'Подтверждение',
                buttons: [
                  { id: 'confirm', label: 'Перейти к подписанию', style: 'primary', action: { type: 'confirm' } },
                  { id: 'cancel', label: 'Отмена', style: 'danger', action: { type: 'cancel' } },
                ],
              },
            ] as AgentUiBlock[],
          }).returning();
          await writeAudit({
            clientId: request.clientId,
            action: 'agent.confirm_rejected_text',
            objectType: 'session',
            objectId: id,
            result: 'blocked',
            requestId: request.id,
            meta: { reason: 'CONFIRM_TEXT_ENABLED=false' },
          });
          return reply.send(msgToDto(assistantMsg!));
        }
        if (textConfirm === 'proceed' || textConfirm === 'idempotent_otp') {
          const confirmMsg = await confirmPendingPayment({
            sessionId: id,
            clientId: request.clientId,
            session,
            requestId: request.id,
            via: 'message',
            authToken: bearerToken(request),
          });
          return reply.send(msgToDto(confirmMsg));
        }
      }

      // Freeze payment fields while awaiting OTP — do not let AI swap pendingDocumentId.
      if (session.status === 'awaiting_otp') {
        const [assistantMsg] = await db
          .insert(agentMessages)
          .values({
            sessionId: id,
            role: 'assistant',
            text:
              'Платёж уже подтверждён и ожидает OTP. Введите код из SMS (в DEMO_MODE: 000000) ' +
              'или отмените платёж («Нет» / Отмена). Новые запросы пока не обрабатываются.',
            blocks: [
              { type: 'otp_prompt', message: 'Введите одноразовый код из SMS' },
              {
                type: 'actions',
                title: 'Ожидание OTP',
                buttons: [
                  { id: 'cancel', label: 'Отмена', style: 'danger', action: { type: 'cancel' } },
                ],
              },
            ] as AgentUiBlock[],
          })
          .returning();
        return reply.send(msgToDto(assistantMsg!));
      }

      // Build history for context
      const history = await recentHistory(id, currentMessage!.id);
      const stream = wantsAgentStream(request);
      const runId = randomUUID();
      const startedAt = Date.now();

      if (stream) {
        reply.hijack();
        reply.raw.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        writeSse(reply, {
          type: 'run',
          runId,
          sessionId: id,
          startedAt: new Date(startedAt).toISOString(),
        });
      }

      let stepIndex = 0;
      const aiCtx: AiContext = {
        lastResult: session.lastExplain as AiContext['lastResult'],
        simulateBankError: faultQuery === undefined ? undefined : 500,
        demoFaults: config.DEMO_MODE ? parseDemoFaults(session.demoFaults) : null,
        clientId: request.clientId,
        sessionId: id,
        history,
        pendingDocumentId: session.pendingDocumentId,
        pendingAction: session.pendingAction,
        authToken: bearerToken(request),
        onBankCall: stream
          ? (call) => {
              const fallback = call.path.includes('/db_fallback/');
              writeSse(reply, {
                type: 'step',
                runId,
                step: {
                  id: `live-${stepIndex++}`,
                  kind: fallback ? 'check' : 'api',
                  title: fallback
                    ? `DB fallback: ${call.path.replace('/db_fallback/', '')}`
                    : bankActivityLabel(call.method, call.path),
                  summary: fallback
                    ? 'schedule via Drizzle until HTTP routes exist'
                    : bankActivityResult(call.status),
                  status: fallback
                    ? 'warn'
                    : call.status < 200 || call.status >= 300 ? 'error' : 'done',
                  ref: `${call.method} ${call.path}`,
                  requestId: call.requestId,
                  ms: call.ms,
                },
              });
            }
          : undefined,
      };

      const aiResp = faultQuery === undefined && isActionRecall(text)
        ? await recallActions(id)
        : await aiProvider.respond(aiCtx, faultQuery ?? text);
      if (aiResp.bankFailure) {
        request.log.warn({ code: 'UPSTREAM_ERROR', ...aiResp.bankFailure }, 'Agent bank operation failed');
      }
      if (aiResp.bankHttpCalls?.length) {
        request.log.info({ bankHttpCalls: aiResp.bankHttpCalls }, 'Agent bank HTTP chain');
      }

      // Save assistant message
      const [assistantMsg] = await db
        .insert(agentMessages)
        .values({
          sessionId: id,
          role: 'assistant',
          text: aiResp.text,
          blocks: aiResp.blocks as unknown[],
        })
        .returning();

      if (aiResp.intent !== 'explain' && aiResp.intent !== 'action_memory') {
        await applyAiPendingState({
          sessionId: id,
          clientId: request.clientId,
          aiResp,
        });
      }

      // Bind confirm card to hash/version from pending confirmation (client must echo them).
      const [freshSession] = await db.select().from(agentSessions).where(eq(agentSessions.id, id)).limit(1);
      const pending = freshSession?.pendingConfirmation as PendingConfirmation | null | undefined;
      if (pending && assistantMsg) {
        const enriched = (aiResp.blocks as AgentUiBlock[]).map((block) => {
          if (block.type === 'payment_draft' || block.type === 'payment_diff') {
            return {
              ...block,
              documentId: pending.documentId,
              version: pending.version,
              documentHash: pending.documentHash,
            };
          }
          return block;
        });
        await db.update(agentMessages).set({ blocks: enriched }).where(eq(agentMessages.id, assistantMsg.id));
        (assistantMsg as { blocks: unknown }).blocks = enriched;
      }

      const elapsed = Date.now() - startedAt;
      await persistAgentRun({ sessionId: id, aiResp, ms: elapsed, status: aiResp.bankFailure ? 'error' : 'ok' });

      await writeAudit({
        clientId: request.clientId,
        action: 'agent.message.assistant',
        objectType: 'session',
        objectId: id,
        result: aiResp.bankFailure ? 'error' : 'ok',
        requestId: request.id,
        meta: assistantAuditMeta({
          intent: aiResp.intent,
          runId,
          stream,
          userText: text,
          durationMs: elapsed,
          steps: aiResp.explainSteps,
          bankHttpCalls: aiResp.bankHttpCalls,
          llmCalls: aiResp.llmCalls,
          bankFailure: aiResp.bankFailure,
          pending: pending ?? null,
        }),
      });

      if (stream) {
        writeSse(reply, {
          type: 'message',
          runId,
          role: 'assistant',
          text: aiResp.text,
          blocks: aiResp.blocks,
        });
        const explanationBlock = aiResp.blocks.find((b) => b.type === 'explain');
        if (explanationBlock && explanationBlock.type === 'explain') {
          writeSse(reply, {
            type: 'explanation',
            runId,
            explanation: {
              summary: aiResp.text,
              facts: explanationBlock.facts,
              steps: (aiResp.bankHttpCalls ?? []).map((call, index) => ({
                id: `bank-step-${index}`,
                kind: 'api' as const,
                title: bankActivityLabel(call.method, call.path),
                summary: bankActivityResult(call.status),
                status: call.status < 200 || call.status >= 300 ? 'error' as const : 'done' as const,
                ref: `${call.method} ${call.path}`,
                requestId: call.requestId,
                ms: call.ms,
              })),
              formula: explanationBlock.formula,
              assumptions: explanationBlock.assumptions,
              gaps: explanationBlock.gaps ?? [],
              decision: explanationBlock.decision,
              error: explanationBlock.error,
            },
          });
        }
        writeSse(reply, {
          type: 'done',
          runId,
          status: aiResp.bankFailure ? 'error' : 'ok',
          ms: elapsed,
        });
        reply.raw.end();
        return;
      }

      return reply.send(msgToDto(assistantMsg!));
    },
  );

  // ── POST /agent/sessions/:id/confirm ────────────────────────────────────
  app.post(
    '/sessions/:id/confirm',
    { preHandler: auth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSession(id, request);

      if (!session.pendingDocumentId) {
        throw new ApiError(
          'BAD_REQUEST',
          'Нет черновика платежа для подтверждения. Сначала попросите агента подготовить платёж.',
        );
      }

      const confirmBody = z.object({
        documentId: z.number().int().positive().optional(),
        version: z.number().int().positive().optional(),
        documentHash: z.string().min(8).optional(),
      }).safeParse(request.body ?? {});
      const clientBinding = confirmBody.success ? confirmBody.data : {};
      const pendingGate = session.pendingConfirmation as PendingConfirmation | null;
      if (pendingGate && (clientBinding.documentHash || clientBinding.version || clientBinding.documentId)) {
        if (
          (clientBinding.documentId !== undefined && clientBinding.documentId !== pendingGate.documentId)
          || (clientBinding.version !== undefined && clientBinding.version !== pendingGate.version)
          || (clientBinding.documentHash !== undefined && clientBinding.documentHash !== pendingGate.documentHash)
        ) {
          await writeAudit({
            clientId: request.clientId,
            action: 'agent.confirm_rejected_stale',
            objectType: 'session',
            objectId: id,
            result: 'blocked',
            requestId: request.id,
            meta: { via: 'confirm', code: 'STALE_CLIENT', clientBinding },
          });
          throw new ApiError('DOCUMENT_WRONG_STATUS', t('ru', 'staleConfirm'));
        }
      }

      const idemKey =
        (request.headers['x-idempotency-key'] as string | undefined) ??
        `agent-confirm:${id}:${session.pendingDocumentId}`;
      const hash = idempHash({ sessionId: id, documentId: session.pendingDocumentId, action: 'confirm', ...clientBinding });
      const cached = await loadIdempotentResponse({
        key: idemKey,
        clientId: request.clientId,
        hash,
      });
      if (cached) return reply.send(cached);

      const confirmMsg = await confirmPendingPayment({
        sessionId: id,
        clientId: request.clientId,
        session,
        requestId: request.id,
        via: 'confirm',
        authToken: bearerToken(request),
      });
      const dto = msgToDto(confirmMsg);
      await storeIdempotentResponse({
        key: idemKey,
        clientId: request.clientId,
        route: 'POST /agent/confirm',
        hash,
        responseJson: dto,
      });
      return reply.send(dto);
    },
  );

  // ── POST /agent/sessions/:id/cancel ─────────────────────────────────────
  app.post(
    '/sessions/:id/cancel',
    { preHandler: auth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSession(id, request);

      if (!session.pendingDocumentId && session.status === 'active' && !session.pendingAction) {
        throw new ApiError('BAD_REQUEST', 'Нет ожидающего платежа для отмены');
      }

      const cancelMsg = await cancelPendingPayment({
        sessionId: id,
        clientId: request.clientId,
        session,
        requestId: request.id,
        via: 'cancel',
      });
      return reply.send(msgToDto(cancelMsg));
    },
  );

  // ── POST /agent/sessions/:id/otp ────────────────────────────────────────
  app.post(
    '/sessions/:id/otp',
    { preHandler: auth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSession(id, request);

      if (session.status !== 'awaiting_otp') {
        throw new ApiError(
          'CONFIRMATION_REQUIRED',
          'Сначала подтвердите платёж в чате, затем введите код подписи',
        );
      }

      const bodySchema = z.object({ code: z.string().min(1) });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Поле code обязательно');
      const { code } = parsed.data;

      if (!session.pendingDocumentId) {
        throw new ApiError(
          'BAD_REQUEST',
          'Нет черновика платежа для подписания. Сначала подготовьте платёж в чате.',
        );
      }

      const pendingDocumentId = session.pendingDocumentId;
      const idemKey =
        (request.headers['x-idempotency-key'] as string | undefined) ??
        `agent-otp:${id}:${pendingDocumentId}`;
      const hash = idempHash({ sessionId: id, documentId: pendingDocumentId, action: 'otp' });
      const cached = await loadIdempotentResponse({
        key: idemKey,
        clientId: request.clientId,
        hash,
      });
      if (cached) return reply.send(cached);

      try {
        assertDemoOtp(code);
      } catch (error) {
        await writeAudit({
          clientId: request.clientId,
          action: 'agent.otp',
          objectType: 'session',
          objectId: id,
          result: 'blocked',
          requestId: request.id,
          meta: { reason: 'invalid_otp' },
        });
        throw error;
      }

      const token = bearerToken(request);
      if (!token) {
        throw new ApiError('UNAUTHORIZED', 'Для подписания нужен JWT');
      }
      const bankPort = config.SERVICE_MODE === 'agent' ? config.BANK_PORT : config.PORT;
      const bank = new HttpBankClient({
        baseUrl: config.BANK_BASE_URL ?? defaultBankBaseUrl(bankPort),
        getToken: () => token,
      });

      let signedDoc: {
        id: number;
        docType: string;
        attributes: Array<{ enumName: string; value: string }>;
        status: { id: number; name: string; statusColor: string; iconName: string };
      };
      try {
        const signed = await bank.signDocument(request.clientId, pendingDocumentId, {
          confirmed: true,
          otp: code,
        });
        const fetched = await bank.getDocument(request.clientId, pendingDocumentId);
        signedDoc = {
          id: signed.id,
          docType: fetched?.docType ?? 'PAYDOCBY',
          attributes: fetched?.attributes ?? [],
          status: fetched?.status ?? {
            id: signed.statusId,
            name: signed.status,
            statusColor: '#2196F3',
            iconName: 'Received',
          },
        };
      } catch (error) {
        // Reconcile: sign response lost but bank already accepted (17020/17041).
        const fetched = await bank.getDocument(request.clientId, pendingDocumentId).catch(() => null);
        if (fetched && (fetched.status.id === 17020 || fetched.status.id === 17041)) {
          signedDoc = {
            id: fetched.id,
            docType: fetched.docType,
            attributes: fetched.attributes ?? [],
            status: fetched.status,
          };
          await writeAudit({
            clientId: request.clientId,
            action: 'agent.otp',
            objectType: 'document',
            objectId: String(pendingDocumentId),
            result: 'ok',
            requestId: request.id,
            meta: { reconcile: true, statusId: fetched.status.id },
          });
        } else {
          const message = error instanceof BankUpstreamError
            ? error.message
            : error instanceof Error ? error.message : 'Подписание через банк не удалось';
          throw new ApiError('UPSTREAM_ERROR', message);
        }
      }

      await db.update(agentSessions).set({
        status: 'active',
        pendingDocumentId: null,
        pendingAction: null,
        pendingConfirmation: null,
        lastExplain: {
          steps: [
            'Пользователь подтвердил платёж',
            'Проверен одноразовый код',
            `POST /api/v1/clients/${request.clientId}/documents/${pendingDocumentId}/sign`,
            `Банк принял платёж №${pendingDocumentId} в обработку.`,
          ],
          facts: [
            {
              text: `Платёж №${pendingDocumentId} подтверждён OTP и передан в банк.`,
              ref: `POST /api/v1/clients/${request.clientId}/documents/${pendingDocumentId}/sign`,
            },
          ],
          assumptions: config.DEMO_MODE
            ? ['В демо-контуре обработка платежа имитируется ABS-воркером.']
            : [],
        } as unknown,
      }).where(eq(agentSessions.id, id));

      const [otpMsg] = await db.insert(agentMessages).values({
        sessionId: id,
        role: 'assistant',
        text: paymentAcceptedText,
        blocks: [
          {
            type: 'document',
            document: {
              id: signedDoc.id,
              docType: signedDoc.docType,
              attributes: signedDoc.attributes,
              status: signedDoc.status,
            },
          },
        ] as AgentUiBlock[],
      }).returning();

      const dto = msgToDto(otpMsg!);
      await storeIdempotentResponse({
        key: idemKey,
        clientId: request.clientId,
        route: 'POST /agent/otp',
        hash,
        responseJson: dto,
      });

      await writeAudit({
        clientId: request.clientId,
        action: 'agent.otp',
        objectType: 'session',
        objectId: id,
        result: 'ok',
        requestId: request.id,
        meta: {
          pendingDocumentId,
          confirmation: 'signed',
          statusId: signedDoc.status.id,
          bankHttpCalls: [
            {
              method: 'POST',
              path: `/api/v1/clients/${request.clientId}/documents/${pendingDocumentId}/sign`,
              status: 200,
            },
          ],
        },
      });

      return reply.send(dto);
    },
  );

  // ── POST /agent/sessions/:id/ui-action ──────────────────────────────────
  app.post(
    '/sessions/:id/ui-action',
    { preHandler: auth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSession(id, request);

      const bodySchema = z.object({
        actionId: z.string().min(1),
        payload: z.record(z.unknown()).optional(),
      });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) throw new ApiError('BAD_REQUEST', 'actionId обязателен');
      const { actionId, payload } = parsed.data;

      if (actionId === 'recipient.select' && (
        session.status !== 'active' ||
        !session.pendingAction?.startsWith('recipient:') ||
        session.pendingAction !== payload?.selectionId ||
        typeof payload?.account !== 'string' ||
        !/^[A-Z]{2}[A-Z0-9]{26}$/.test(payload.account)
      )) {
        throw new ApiError('BAD_REQUEST', 'Выбор счёта устарел или указан неверный номер. Запросите повтор платежа ещё раз.');
      }

      const echoText = uiActionEcho(actionId, payload);

      const [currentMessage] = await db.insert(agentMessages).values({
        sessionId: id,
        role: 'user',
        text: echoText,
        blocks: [],
      }).returning({ id: agentMessages.id });

      await writeAudit({
        clientId: request.clientId,
        action: 'agent.ui_action',
        objectType: 'session',
        objectId: id,
        result: 'ok',
        requestId: request.id,
        meta: { actionId, payload: payload ?? null },
      });

      const uiInjection = detectPromptInjection(echoText);
      if (uiInjection.blocked) {
        const refused = await refusePromptInjection({
          sessionId: id,
          clientId: request.clientId,
          requestId: request.id,
          text: echoText,
          matched: uiInjection.matched,
          reason: uiInjection.reason,
          label: uiInjection.label,
        });
        return reply.send(msgToDto(refused));
      }

      // Only explicit confirm/cancel action ids — no suffix matching (avoids forged *.confirm).
      if (actionId === 'confirm') {
        if (!session.pendingDocumentId) {
          throw new ApiError('BAD_REQUEST', 'Нет черновика платежа для подтверждения.');
        }
        const confirmMsg = await confirmPendingPayment({
          sessionId: id,
          clientId: request.clientId,
          session,
          requestId: request.id,
          via: 'ui-action',
          actionId,
          authToken: bearerToken(request),
        });
        return reply.send(msgToDto(confirmMsg));
      }

      if (actionId === 'cancel') {
        const cancelMsg = await cancelPendingPayment({
          sessionId: id,
          clientId: request.clientId,
          session,
          requestId: request.id,
          via: 'ui-action',
          actionId,
        });
        return reply.send(msgToDto(cancelMsg));
      }

      if (session.status === 'awaiting_otp') {
        const [assistantMsg] = await db
          .insert(agentMessages)
          .values({
            sessionId: id,
            role: 'assistant',
            text:
              'Платёж ожидает OTP. Введите код или нажмите «Отмена». Другие действия сейчас недоступны.',
            blocks: [
              { type: 'otp_prompt', message: 'Введите одноразовый код из SMS' },
            ] as AgentUiBlock[],
          })
          .returning();
        return reply.send(msgToDto(assistantMsg!));
      }

      const history = await recentHistory(id, currentMessage!.id);

      const aiCtx = {
        lastResult: session.lastExplain as AiContext['lastResult'],
        demoFaults: config.DEMO_MODE ? parseDemoFaults(session.demoFaults) : null,
        clientId: request.clientId,
        sessionId: id,
        history,
        pendingDocumentId: session.pendingDocumentId,
        pendingAction: session.pendingAction,
        authToken: bearerToken(request),
      };

      const aiResp = isActionRecall(echoText)
        ? await recallActions(id)
        : await aiProvider.respond(aiCtx, echoText);
      if (aiResp.bankFailure) {
        request.log.warn({ code: 'UPSTREAM_ERROR', ...aiResp.bankFailure }, 'Agent bank operation failed');
      }
      if (aiResp.bankHttpCalls?.length) {
        request.log.info({ bankHttpCalls: aiResp.bankHttpCalls }, 'Agent bank HTTP chain');
      }


      const [assistantMsg] = await db
        .insert(agentMessages)
        .values({
          sessionId: id,
          role: 'assistant',
          text: aiResp.text,
          blocks: aiResp.blocks as unknown[],
        })
        .returning();

      if (aiResp.intent !== 'explain' && aiResp.intent !== 'action_memory') {
        await applyAiPendingState({
          sessionId: id,
          clientId: request.clientId,
          aiResp,
        });
      }

      await writeAudit({
        clientId: request.clientId,
        action: 'agent.message.assistant',
        objectType: 'session',
        objectId: id,
        result: aiResp.bankFailure ? 'error' : 'ok',
        requestId: request.id,
        meta: assistantAuditMeta({
          intent: aiResp.intent,
          via: 'ui-action',
          actionId,
          userText: echoText,
          steps: aiResp.explainSteps,
          bankHttpCalls: aiResp.bankHttpCalls,
          llmCalls: aiResp.llmCalls,
          bankFailure: aiResp.bankFailure,
        }),
      });

      return reply.send(msgToDto(assistantMsg!));
    },
  );

  // ── GET /agent/sessions/:id/explain ─────────────────────────────────────
  app.get(
    '/sessions/:id/explain',
    { preHandler: auth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSession(id, request);

      const [latestRun] = await db
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.sessionId, id))
        .orderBy(desc(agentRuns.createdAt))
        .limit(1);

      const explain = (latestRun?.explanation ?? session.lastExplain) as {
        steps?: string[];
        facts?: AgentUiBlock extends { type: 'explain'; facts: infer F } ? F : never;
        assumptions?: string[];
        formula?: string;
        gaps?: string[];
        decision?: string;
        error?: string;
        text?: string;
        traceSteps?: Extract<AgentUiBlock, { type: 'trace' }>['steps'];
      } | null;

      const blocks: AgentUiBlock[] = [];
      if (explain?.traceSteps?.length) {
        blocks.push({ type: 'trace', title: 'Ход агента', steps: explain.traceSteps });
      }
      blocks.push({
        type: 'explain',
        steps: explain?.steps?.length
          ? explain.steps
          : ['Нет данных об объяснении для этой сессии'],
        facts: explain?.facts ?? [],
        assumptions: explain?.assumptions ?? [],
        formula: explain?.formula,
        gaps: explain?.gaps ?? [],
        decision: explain?.decision,
        error: explain?.error,
      });

      return reply.send({
        sessionId: id,
        runId: latestRun?.id ?? null,
        explain: blocks.find((block) => block.type === 'explain')!,
        blocks,
      });
    },
  );

  // ── GET /audit ───────────────────────────────────────────────────────────
  app.get('/audit', { preHandler: auth }, async (request, reply) => {
    const q = request.query as { limit?: string };
    const limit = Math.min(Number(q.limit ?? 50), 200);

    const { auditLog } = await import('../../db/schema.js');
    const { desc } = await import('drizzle-orm');
    const { maskAuditValue } = await import('../../audit.js');

    const rows = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.clientId, request.clientId))
      .orderBy(desc(auditLog.createdAt))
      .limit(limit);

    return reply.send(maskAuditValue(rows));
  });

  app.get('/audit/export', { preHandler: auth }, async (request, reply) => {
    const { exportAuditJsonl } = await import('../../audit.js');
    const body = await exportAuditJsonl(500);
    reply.header('content-type', 'application/x-ndjson; charset=utf-8');
    reply.header('content-disposition', 'attachment; filename="audit-export.jsonl"');
    return reply.send(body);
  });
}

async function getSession(sessionId: string, { clientId, loginId }: FastifyRequest) {
  if (loginId && sessionId.toLowerCase() !== loginId) {
    throw new ApiError('NOT_FOUND', 'Сессия не найдена');
  }
  const rows = await db
    .select()
    .from(agentSessions)
    .where(and(eq(agentSessions.id, sessionId), eq(agentSessions.clientId, clientId)));

  if (!rows[0]) throw new ApiError('NOT_FOUND', 'Сессия не найдена');
  return rows[0];
}

function isCancelText(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!?…]+$/u, '').trim();
  return /^(нет|не|отмена|отменить|отклонить|отмени(?:те)? (?:этот )?плат[её]ж|не отправляй(?:те)?(?: (?:этот )?плат[её]ж)?|cancel|no)$/u.test(t);
}

async function applyAiPendingState(params: {
  sessionId: string;
  clientId: number;
  aiResp: {
    pendingAction?: string;
    pendingDocumentId?: number | null;
    preserveLastResult?: boolean;
    monthlyExpense?: number;
    monthlyStart?: string;
    riskExplanation?: string;
    rehearsal?: { amount: string; date: string; title?: string };
    text?: string;
    intent?: string;
    explainSteps?: string[];
    includeInflows?: boolean;
    blocks: AgentUiBlock[];
  };
}) {
  const { sessionId, clientId, aiResp } = params;
  let pendingConfirmation: PendingConfirmation | null | undefined;
  if (aiResp.pendingDocumentId) {
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, aiResp.pendingDocumentId), eq(documents.clientId, clientId)))
      .limit(1);
    if (doc) {
      pendingConfirmation = createPendingConfirmation({
        documentId: doc.id,
        attributes: (doc.attributes as { enumName: string; value: string }[]) ?? [],
        sessionId,
        clientId,
      });
    }
  } else if (aiResp.pendingDocumentId === null) {
    pendingConfirmation = null;
  }

  await db.update(agentSessions).set({
    pendingAction: aiResp.pendingAction,
    pendingDocumentId: aiResp.pendingDocumentId,
    ...(pendingConfirmation !== undefined ? { pendingConfirmation } : {}),
    lastExplain: aiResp.preserveLastResult ? undefined : lastExplainFromAi(aiResp),
  }).where(and(eq(agentSessions.id, sessionId), eq(agentSessions.status, 'active')));
}

async function confirmPendingPayment(params: {
  sessionId: string;
  clientId: number;
  session: typeof agentSessions.$inferSelect;
  requestId: string;
  via: string;
  actionId?: string;
  authToken?: string;
}) {
  const { sessionId, clientId, session, requestId, via, actionId, authToken } = params;

  if (!session.pendingDocumentId) {
    throw new ApiError('BAD_REQUEST', 'Нет черновика платежа для подтверждения.');
  }

  // Double confirm on button/API → 409; soft reminder only for chat text.
  if (session.status === 'awaiting_otp') {
    if (via === 'message') {
      const [confirmMsg] = await db.insert(agentMessages).values({
        sessionId,
        role: 'assistant',
        text: 'Платёж уже подтверждён. Введите OTP-код (в DEMO_MODE: 000000).',
        blocks: [{ type: 'otp_prompt', message: t('ru', 'otpPrompt') }] as AgentUiBlock[],
      }).returning();
      return confirmMsg!;
    }
    throw new ApiError(
      'DOCUMENT_WRONG_STATUS',
      'Подтверждение уже принято. Введите OTP или отмените платёж.',
    );
  }

  const docRows = await db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.id, session.pendingDocumentId),
        eq(documents.clientId, clientId),
        inArray(documents.statusId, [...SIGNABLE_STATUS_IDS]),
      ),
    );
  if (!docRows[0]) {
    throw new ApiError(
      'DOCUMENT_WRONG_STATUS',
      'Черновик платежа недоступен для подтверждения (отменён или уже обработан)',
    );
  }

  const attrs = (docRows[0].attributes as { enumName: string; value: string }[]) ?? [];
  let bankConfirmation: { version: number; documentHash: string; expiresAt: string } | null = null;
  if (authToken) {
    const { HttpBankClient, defaultBankBaseUrl } = await import('../../bankClient/httpBank.js');
    const bankPort = config.SERVICE_MODE === 'agent' ? config.BANK_PORT : config.PORT;
    const client = new HttpBankClient({
      baseUrl: config.BANK_BASE_URL ?? defaultBankBaseUrl(bankPort),
      getToken: () => authToken,
    });
    try {
      bankConfirmation = await client.issueConfirmation(clientId, session.pendingDocumentId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось выдать банковское подтверждение';
      throw new ApiError('UPSTREAM_ERROR', message);
    }
  }

  const pending = (session.pendingConfirmation as PendingConfirmation | null) ?? createPendingConfirmation({
    documentId: session.pendingDocumentId,
    attributes: attrs,
    sessionId,
    clientId,
    version: bankConfirmation?.version,
  });
  const gatedPending: PendingConfirmation = bankConfirmation
    ? {
        ...pending,
        version: bankConfirmation.version,
        documentHash: bankConfirmation.documentHash,
        expiresAt: bankConfirmation.expiresAt,
        state: 'awaiting',
      }
    : pending;

  const gate = evaluatePendingConfirmation({
    pending: gatedPending,
    documentId: session.pendingDocumentId,
    attributes: attrs,
  });

  if (!gate.ok) {
    await writeAudit({
      clientId,
      action: 'agent.confirm_rejected_stale',
      objectType: 'session',
      objectId: sessionId,
      result: 'blocked',
      requestId,
      meta: { via, code: gate.code, pendingDocumentId: session.pendingDocumentId },
    });
    if (gate.code === 'EXPIRED') {
      await db.update(agentSessions).set({
        status: 'active',
        pendingDocumentId: null,
        pendingAction: null,
        pendingConfirmation: { ...gatedPending, state: 'expired' },
      }).where(eq(agentSessions.id, sessionId));
    }
    throw new ApiError(
      gate.code === 'EXPIRED' || gate.code === 'MISSING' ? 'BAD_REQUEST' : 'DOCUMENT_WRONG_STATUS',
      gate.code === 'STALE' ? t('ru', 'staleConfirm') : gate.reason,
    );
  }

  const updated = await db.update(agentSessions)
    .set({
      status: 'awaiting_otp',
      pendingConfirmation: { ...gate.pending, state: 'accepted' },
    })
    .where(and(eq(agentSessions.id, sessionId), eq(agentSessions.status, 'active')))
    .returning({ id: agentSessions.id });

  if (!updated[0]) {
    throw new ApiError(
      'DOCUMENT_WRONG_STATUS',
      'Подтверждение уже принято. Введите OTP или отмените платёж.',
    );
  }

  const [confirmMsg] = await db.insert(agentMessages).values({
    sessionId,
    role: 'assistant',
    text: 'Подтверждение получено. Введите OTP-код (в DEMO_MODE: 000000).',
    blocks: [{ type: 'otp_prompt', message: t('ru', 'otpPrompt') }] as AgentUiBlock[],
  }).returning();

  await writeAudit({
    clientId,
    action: 'agent.confirm',
    objectType: 'session',
    objectId: sessionId,
    result: 'ok',
    requestId,
    meta: {
      via,
      actionId: actionId ?? null,
      pendingAction: session.pendingAction,
      pendingDocumentId: session.pendingDocumentId,
      documentId: gate.ok ? gate.pending.documentId : session.pendingDocumentId,
      documentVersion: gate.ok ? gate.pending.version : null,
      documentHash: truncateAuditHash(gate.ok ? gate.pending.documentHash : null),
      confirmation: 'accepted',
    },
  });

  return confirmMsg!;
}

async function cancelPendingPayment(params: {
  sessionId: string;
  clientId: number;
  session: typeof agentSessions.$inferSelect;
  requestId: string;
  via: string;
  actionId?: string;
}) {
  const { sessionId, clientId, session, requestId, via, actionId } = params;
  const pendingId = session.pendingDocumentId;

  if (pendingId) {
    await rejectSignableDocument({ documentId: pendingId, clientId });
  }

  await db.update(agentSessions).set({
    status: 'active',
    pendingDocumentId: null,
    pendingAction: null,
    pendingConfirmation: null,
    lastExplain: {
      steps: [
        via === 'message'
          ? 'Пользователь ответил «Нет» / отмена текстом'
          : 'Пользователь отменил подготовку платежа',
        pendingId ? `Черновик #${pendingId} отклонён` : 'Черновика не было',
      ],
    } as unknown,
  }).where(eq(agentSessions.id, sessionId));

  const [cancelMsg] = await db.insert(agentMessages).values({
    sessionId,
    role: 'assistant',
    text: pendingId
      ? `Платёж отменён. Черновик #${pendingId} отклонён, деньги не отправлялись.`
      : 'Действие отменено.',
    blocks: [{ type: 'text', text: 'Можете сформулировать новый запрос.' }] as AgentUiBlock[],
  }).returning();

  await writeAudit({
    clientId,
    action: 'agent.cancel',
    objectType: 'session',
    objectId: sessionId,
    result: 'ok',
    requestId,
    meta: { via, actionId: actionId ?? null, pendingDocumentId: pendingId },
  });

  return cancelMsg!;
}

async function promoteAcceptedDocs(clientId: number) {
  try {
    const { lt } = await import('drizzle-orm');
    const fiveSecondsAgo = new Date(Date.now() - 5000);
    await db
      .update(documents)
      .set({
        statusId: 17041,
        statusName: 'Исполнен',
        statusColor: '#21A19A',
        statusIcon: 'Success',
        acceptedAt: null,
      })
      .where(
        and(
          eq(documents.clientId, clientId),
          eq(documents.statusId, 17020),
          lt(documents.acceptedAt, fiveSecondsAgo),
        ),
      );
  } catch {
    // non-critical
  }
}

function msgToDto(msg: typeof agentMessages.$inferSelect) {
  return {
    id: msg.id,
    role: msg.role,
    text: msg.text,
    blocks: (msg.blocks ?? []) as AgentUiBlock[],
    createdAt: msg.createdAt?.toISOString(),
  };
}

function uiActionEcho(actionId: string, payload?: Record<string, unknown>) {
  if (actionId === 'recipient.select') return `Выбираю счёт ${payload?.account}`;
  if (actionId === 'rehearsal.apply' || actionId === 'rehearsal') {
    const amount = typeof payload?.amount === 'string' || typeof payload?.amount === 'number'
      ? String(payload.amount)
      : '?';
    const date = typeof payload?.date === 'string' ? payload.date : '?';
    return `Репетиция: что будет, если заплачу ${amount} BYN ${date}`;
  }
  if (typeof payload?.text === 'string' && payload.text.trim()) {
    return payload.text.trim();
  }
  if (actionId.startsWith('message:')) {
    return actionId.slice('message:'.length);
  }
  return `Действие: ${actionId}`;
}
