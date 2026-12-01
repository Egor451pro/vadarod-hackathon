import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, asc, inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { agentSessions, agentMessages, documents, idempotencyKeys } from '../../db/schema.js';
import { ApiError } from '../../errors.js';
import { requireAuth } from '../../auth/jwt.js';
import { writeAudit } from '../../audit.js';
import { createAiProvider } from '../../ai/createProvider.js';
import { documentStatusIds, type AgentUiBlock } from '@vadarod/shared';
import { config } from '../../config.js';
import { createHash } from 'node:crypto';

const aiProvider = createAiProvider(config);

function idempHash(body: unknown): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

function lastExplainFromAi(aiResp: {
  text?: string;
  intent?: string;
  explainSteps?: string[];
  blocks: AgentUiBlock[];
}) {
  const forecast = aiResp.blocks.find((block) => block.type === 'forecast');
  return {
    steps: aiResp.explainSteps ?? [],
    intent: aiResp.intent ?? null,
    text: aiResp.text,
    facts: forecast?.type === 'forecast' ? forecast.facts : undefined,
    assumptions: forecast?.type === 'forecast' ? forecast.assumptions : undefined,
  };
}

export async function registerAgentRoutes(app: FastifyInstance) {
  const auth = requireAuth;

  // ── POST /agent/sessions ─────────────────────────────────────────────────
  app.post('/sessions', { preHandler: auth }, async (request, reply) => {
    const rows = await db
      .insert(agentSessions)
      .values({ clientId: request.clientId })
      .returning();

    const session = rows[0]!;

    await writeAudit({
      clientId: request.clientId,
      action: 'agent.session.create',
      objectType: 'session',
      objectId: session.id,
      result: 'ok',
      requestId: request.id,
    });

    const proactive = await aiProvider.proactiveOpen({
      clientId: request.clientId,
      sessionId: session.id,
      history: [],
      pendingDocumentId: null,
      pendingAction: null,
    });

    const [assistantMsg] = await db
      .insert(agentMessages)
      .values({
        sessionId: session.id,
        role: 'assistant',
        text: proactive.text,
        blocks: proactive.blocks as unknown[],
      })
      .returning();

    await db.update(agentSessions).set({
      lastExplain: lastExplainFromAi(proactive),
    }).where(eq(agentSessions.id, session.id));

    await writeAudit({
      clientId: request.clientId,
      action: 'agent.proactive',
      objectType: 'session',
      objectId: session.id,
      result: 'ok',
      requestId: request.id,
      meta: { intent: proactive.intent },
    });

    return reply.status(201).send({
      id: session.id,
      clientId: session.clientId,
      status: session.status,
      messages: [msgToDto(assistantMsg!)],
    });
  });

  // ── GET /agent/sessions/:id ──────────────────────────────────────────────
  app.get('/sessions/:id', { preHandler: auth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = await getSession(id, request.clientId);

    // On-read operator promotion
    await promoteAcceptedDocs(request.clientId);

    const msgs = await db
      .select()
      .from(agentMessages)
      .where(eq(agentMessages.sessionId, id))
      .orderBy(asc(agentMessages.createdAt));

    const messages = msgs.map(msgToDto);
    const paymentBlocks = messages.flatMap(({ blocks }) => blocks.filter((block) => block.type === 'document'))
      .filter(({ document }) => document.status.id === documentStatusIds.acceptedByBank);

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
      for (const { document } of paymentBlocks) {
        const doc = docsById.get(document.id);
        if (doc) {
          document.status = {
            id: doc.statusId,
            name: doc.statusName,
            statusColor: doc.statusColor ?? undefined,
            iconName: doc.statusIcon ?? undefined,
          };
        }
      }
    }

    return reply.send({
      id: session.id,
      clientId: session.clientId,
      status: session.status,
      pendingDocumentId: session.pendingDocumentId,
      pendingRecipientSelection: session.pendingAction?.startsWith('recipient:') ? session.pendingAction : undefined,
      messages,
    });
  });

  // ── POST /agent/sessions/:id/messages ────────────────────────────────────
  app.post(
    '/sessions/:id/messages',
    { preHandler: auth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSession(id, request.clientId);

      const bodySchema = z.object({ text: z.string().min(1) });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Поле text обязательно');
      const { text } = parsed.data;

      // Save user message
      await db.insert(agentMessages).values({
        sessionId: id,
        role: 'user',
        text,
        blocks: [],
      });

      await writeAudit({
        clientId: request.clientId,
        action: 'agent.message.user',
        objectType: 'session',
        objectId: id,
        result: 'ok',
        requestId: request.id,
        meta: { text: text.slice(0, 200) },
      });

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
      if (session.pendingDocumentId && session.status !== 'awaiting_otp' && isConfirmText(text)) {
        const confirmMsg = await confirmPendingPayment({
          sessionId: id,
          clientId: request.clientId,
          session,
          requestId: request.id,
          via: 'message',
        });
        return reply.send(msgToDto(confirmMsg));
      }

      // Build history for context
      const history = await db
        .select()
        .from(agentMessages)
        .where(eq(agentMessages.sessionId, id))
        .orderBy(asc(agentMessages.createdAt))
        .limit(20);

      const aiCtx = {
        clientId: request.clientId,
        sessionId: id,
        history: history.map((m) => ({
          role: m.role as 'user' | 'assistant' | 'system',
          text: m.text ?? '',
        })),
        pendingDocumentId: session.pendingDocumentId,
        pendingAction: session.pendingAction,
      };

      const aiResp = await aiProvider.respond(aiCtx, text);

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

      await db.update(agentSessions).set({
        pendingAction: aiResp.pendingAction,
        pendingDocumentId: aiResp.pendingDocumentId,
        lastExplain: lastExplainFromAi(aiResp),
      }).where(eq(agentSessions.id, id));

      await writeAudit({
        clientId: request.clientId,
        action: 'agent.message.assistant',
        objectType: 'session',
        objectId: id,
        result: 'ok',
        requestId: request.id,
        meta: { intent: aiResp.intent },
      });

      return reply.send(msgToDto(assistantMsg!));
    },
  );

  // ── POST /agent/sessions/:id/confirm ────────────────────────────────────
  app.post(
    '/sessions/:id/confirm',
    { preHandler: auth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSession(id, request.clientId);

      if (!session.pendingDocumentId) {
        throw new ApiError(
          'BAD_REQUEST',
          'Нет черновика платежа для подтверждения. Сначала попросите агента подготовить платёж.',
        );
      }

      const confirmMsg = await confirmPendingPayment({
        sessionId: id,
        clientId: request.clientId,
        session,
        requestId: request.id,
        via: 'confirm',
      });
      return reply.send(msgToDto(confirmMsg));
    },
  );

  // ── POST /agent/sessions/:id/cancel ─────────────────────────────────────
  app.post(
    '/sessions/:id/cancel',
    { preHandler: auth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSession(id, request.clientId);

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
      const session = await getSession(id, request.clientId);

      if (session.status !== 'awaiting_otp') {
        throw new ApiError(
          'CONFIRMATION_REQUIRED',
          'Сначала подтвердите платёж (POST /confirm), затем вводите OTP',
        );
      }

      const bodySchema = z.object({ code: z.string() });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Поле code обязательно');
      const { code } = parsed.data;

      // Validate OTP
      if (config.DEMO_MODE) {
        if (code !== '000000') {
          await writeAudit({
            clientId: request.clientId,
            action: 'agent.otp',
            objectType: 'session',
            objectId: id,
            result: 'blocked',
            requestId: request.id,
            meta: { reason: 'invalid_otp' },
          });
          throw new ApiError('OTP_INVALID', 'Неверный OTP. В DEMO_MODE используйте «000000»');
        }
      }

      if (!session.pendingDocumentId) {
        throw new ApiError(
          'BAD_REQUEST',
          'Нет черновика платежа для подписания. Сначала подготовьте платёж в чате.',
        );
      }

      const docRows = await db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.id, session.pendingDocumentId),
            eq(documents.clientId, request.clientId),
          ),
        );

      if (!docRows[0]) {
        throw new ApiError('NOT_FOUND', 'Черновик платежа не найден');
      }

      const doc = docRows[0];
      if (!(doc.statusId === 17010 || doc.statusId === 0)) {
        throw new ApiError('DOCUMENT_WRONG_STATUS', `Документ в статусе «${doc.statusName}», подписание невозможно`);
      }

      const now = new Date();
      const attrs = (doc.attributes as Array<{ enumName: string; value: string }>) ?? [];
      const updatedAttrs = attrs.filter((a) => a.enumName !== 'COMMON_COLUMNS_DATE_RECEIVED');
      updatedAttrs.push({
        enumName: 'COMMON_COLUMNS_DATE_RECEIVED',
        value: now.toLocaleString('ru-BY'),
      });

      await db.update(documents).set({
        statusId: 17020,
        statusName: 'Принят банком',
        statusColor: '#2196F3',
        statusIcon: 'Received',
        attributes: updatedAttrs,
        acceptedAt: now,
      }).where(eq(documents.id, session.pendingDocumentId));

      await db.update(agentSessions).set({
        status: 'active',
        pendingDocumentId: null,
        pendingAction: null,
        lastExplain: {
          steps: [
            'Пользователь подтвердил платёж',
            'Введён корректный OTP',
            `Документ #${session.pendingDocumentId} переведён в «Принят банком»`,
            'Оператор переведёт в «Исполнен» через ~5 секунд',
          ],
          facts: [`documentId=${session.pendingDocumentId}`, 'signType=OTP_SMS'],
          assumptions: ['DEMO_MODE: OTP фиксированный 000000'],
        } as unknown,
      }).where(eq(agentSessions.id, id));

      const [otpMsg] = await db.insert(agentMessages).values({
        sessionId: id,
        role: 'assistant',
        text: 'Платёж отправлен. Статус обновится автоматически.',
        blocks: [
          {
            type: 'document',
            document: {
              id: doc.id,
              docType: 'PAYDOCBY',
              attributes: updatedAttrs,
              status: {
                id: 17020,
                name: 'Принят банком',
                statusColor: '#2196F3',
                iconName: 'Received',
              },
            },
          },
        ] as AgentUiBlock[],
      }).returning();

      await writeAudit({
        clientId: request.clientId,
        action: 'agent.otp',
        objectType: 'session',
        objectId: id,
        result: 'ok',
        requestId: request.id,
        meta: { pendingDocumentId: session.pendingDocumentId },
      });

      return reply.send(msgToDto(otpMsg!));
    },
  );

  // ── POST /agent/sessions/:id/ui-action ──────────────────────────────────
  app.post(
    '/sessions/:id/ui-action',
    { preHandler: auth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSession(id, request.clientId);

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

      await db.insert(agentMessages).values({
        sessionId: id,
        role: 'user',
        text: echoText,
        blocks: [],
      });

      await writeAudit({
        clientId: request.clientId,
        action: 'agent.ui_action',
        objectType: 'session',
        objectId: id,
        result: 'ok',
        requestId: request.id,
        meta: { actionId, payload: payload ?? null },
      });

      if (actionId === 'confirm' || actionId.endsWith('.confirm')) {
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
        });
        return reply.send(msgToDto(confirmMsg));
      }

      if (actionId === 'cancel' || actionId.endsWith('.cancel')) {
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

      const history = await db
        .select()
        .from(agentMessages)
        .where(eq(agentMessages.sessionId, id))
        .orderBy(asc(agentMessages.createdAt))
        .limit(20);

      const aiCtx = {
        clientId: request.clientId,
        sessionId: id,
        history: history.map((m) => ({
          role: m.role as 'user' | 'assistant' | 'system',
          text: m.text ?? '',
        })),
        pendingDocumentId: session.pendingDocumentId,
        pendingAction: session.pendingAction,
      };

      const aiResp = await aiProvider.respond(aiCtx, echoText);

      const [assistantMsg] = await db
        .insert(agentMessages)
        .values({
          sessionId: id,
          role: 'assistant',
          text: aiResp.text,
          blocks: aiResp.blocks as unknown[],
        })
        .returning();

      await db.update(agentSessions).set({
        pendingAction: aiResp.pendingAction,
        pendingDocumentId: aiResp.pendingDocumentId,
        lastExplain: lastExplainFromAi(aiResp),
      }).where(eq(agentSessions.id, id));

      await writeAudit({
        clientId: request.clientId,
        action: 'agent.message.assistant',
        objectType: 'session',
        objectId: id,
        result: 'ok',
        requestId: request.id,
        meta: { intent: aiResp.intent, via: 'ui-action', actionId },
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
      const session = await getSession(id, request.clientId);

      const explain = session.lastExplain as {
        steps?: string[];
        facts?: string[];
        assumptions?: string[];
        text?: string;
      } | null;

      const block: AgentUiBlock = {
        type: 'explain',
        steps: explain?.steps?.length
          ? explain.steps
          : ['Нет данных об объяснении для этой сессии'],
        facts: explain?.facts?.length
          ? explain.facts
          : ['Данные получены из bank mock DB'],
        assumptions: explain?.assumptions?.length
          ? explain.assumptions
          : ['DEMO_MODE активен — реальных транзакций нет'],
      };

      return reply.send({
        sessionId: id,
        explain: block,
      });
    },
  );

  // ── GET /audit ───────────────────────────────────────────────────────────
  app.get('/audit', { preHandler: auth }, async (request, reply) => {
    const q = request.query as { limit?: string };
    const limit = Math.min(Number(q.limit ?? 50), 200);

    const { auditLog } = await import('../../db/schema.js');
    const { desc } = await import('drizzle-orm');

    const rows = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.clientId, request.clientId))
      .orderBy(desc(auditLog.createdAt))
      .limit(limit);

    return reply.send(rows);
  });
}

async function getSession(sessionId: string, clientId: number) {
  const rows = await db
    .select()
    .from(agentSessions)
    .where(and(eq(agentSessions.id, sessionId), eq(agentSessions.clientId, clientId)));

  if (!rows[0]) throw new ApiError('NOT_FOUND', 'Сессия не найдена');
  return rows[0];
}

function isCancelText(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!?…]+$/u, '').trim();
  return /^(нет|не|отмена|отменить|отклонить|cancel|no)$/u.test(t);
}

function isConfirmText(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!?…]+$/u, '').trim();
  return /^(да|подтверждаю|подтвердить|отправляй|отправь|yes|ok|ок)$/u.test(t);
}

async function confirmPendingPayment(params: {
  sessionId: string;
  clientId: number;
  session: typeof agentSessions.$inferSelect;
  requestId: string;
  via: string;
  actionId?: string;
}) {
  const { sessionId, clientId, session, requestId, via, actionId } = params;

  await db.update(agentSessions)
    .set({ status: 'awaiting_otp' })
    .where(eq(agentSessions.id, sessionId));

  const [confirmMsg] = await db.insert(agentMessages).values({
    sessionId,
    role: 'assistant',
    text: 'Подтверждение получено. Введите OTP-код (в DEMO_MODE: 000000).',
    blocks: [{ type: 'otp_prompt', message: 'Введите одноразовый код из SMS' }] as AgentUiBlock[],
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
    const rows = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, pendingId), eq(documents.clientId, clientId)));
    if (rows[0] && (rows[0].statusId === 17010 || rows[0].statusId === 0)) {
      await db.update(documents).set({
        statusId: 17050,
        statusName: 'Отклонён',
        statusColor: '#E53935',
        statusIcon: 'Reject',
      }).where(eq(documents.id, pendingId));
    }
  }

  await db.update(agentSessions).set({
    status: 'active',
    pendingDocumentId: null,
    pendingAction: null,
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
