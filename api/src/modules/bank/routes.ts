import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, ilike } from 'drizzle-orm';
import { db } from '../../db/client.js';
import {
  clients,
  accounts,
  counterparties,
  documents,
  documentConfirmations,
  scheduledPayments,
  scheduledInflows,
  idempotencyKeys,
  agentSessions,
} from '../../db/schema.js';
import { consumeOperatorFailNext } from '../operator/failNext.js';
import { ApiError } from '../../errors.js';
import { requireAuth, requireRequestId } from '../../auth/jwt.js';
import { writeAudit } from '../../audit.js';
import { createHash } from 'node:crypto';
import {
  assertDemoOtp,
  requireAgentAwaitingOtp,
  signDocumentToAccepted,
  withNextDocumentId,
} from './sign.js';
import { config } from '../../config.js';
import { validatePaymentAttributes } from './payment-validation.js';
import {
  DEFAULT_CONFIRM_TTL_MS,
  hashDocumentAttributes,
} from '../agent/pendingConfirmation.js';

function idempHash(body: unknown): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

function assertOwner(jwtClientId: number, paramId: number): void {
  if (jwtClientId !== paramId) {
    // return 404, not 403, to avoid revealing existence
    throw new ApiError('NOT_FOUND', 'Клиент не найден');
  }
}

async function withRequestId(request: Parameters<typeof requireRequestId>[0]) {
  requireRequestId(request);
}

export async function registerBankRoutes(app: FastifyInstance) {
  const auth = requireAuth;
  const reqId = withRequestId;
  async function simulateReadFailure(request: Parameters<typeof requireRequestId>[0]) {
    const operatorFault = consumeOperatorFailNext();
    if (operatorFault) {
      const error = new ApiError('UPSTREAM_ERROR', `Operator fail-next HTTP ${operatorFault}`);
      error.statusCode = Number(operatorFault);
      throw error;
    }
    if (config.DEMO_MODE && request.headers['x-demo-bank-error'] === '500') {
      const error = new ApiError('UPSTREAM_ERROR', 'Симуляция ошибки банковского API');
      error.statusCode = 500;
      throw error;
    }
  }

  // ── GET /clients/:id ─────────────────────────────────────────────────────
  app.get(
    '/clients/:id',
    { preHandler: [auth, reqId] },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      assertOwner(request.clientId, id);

      const rows = await db.select().from(clients).where(eq(clients.id, id));
      if (!rows[0]) throw new ApiError('NOT_FOUND', 'Клиент не найден');
      const cl = rows[0];

      const accs = await db
        .select({ iban: accounts.iban })
        .from(accounts)
        .where(eq(accounts.clientId, id));

      await writeAudit({
        clientId: request.clientId,
        action: 'bank.clients.get',
        objectType: 'client',
        objectId: String(id),
        result: 'ok',
        requestId: request.id,
      });

      return reply.send({
        id: cl.id,
        name: cl.name,
        unp: cl.unp,
        branch: cl.branch,
        type: cl.type,
        lawAddress: cl.lawAddress,
        contacts: cl.contacts,
        accounts: [...new Set(accs.map((a) => a.iban))],
      });
    },
  );

  // ── GET /clients/:id/counterparties ──────────────────────────────────────
  app.get(
    '/clients/:id/counterparties',
    { preHandler: [auth, reqId] },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      assertOwner(request.clientId, id);

      const { unp, name } = request.query as { unp?: string; name?: string };

      let q = db
        .select()
        .from(counterparties)
        .where(eq(counterparties.clientId, id));

      // apply filters if present
      if (unp) {
        q = db
          .select()
          .from(counterparties)
          .where(and(eq(counterparties.clientId, id), eq(counterparties.unp, unp)));
      } else if (name) {
        q = db
          .select()
          .from(counterparties)
          .where(
            and(
              eq(counterparties.clientId, id),
              ilike(counterparties.name, `%${name}%`),
            ),
          );
      }

      const rows = await q;

      return reply.send(
        rows.map((r) => ({
          counterparty_id: r.id,
          name: r.name,
          unp: r.unp,
          account: r.account,
          bank: r.bank,
          bic: r.bic,
        })),
      );
    },
  );

  // ── GET /clients/:id/documents ───────────────────────────────────────────
  app.get(
    '/clients/:id/documents',
    { preHandler: [auth, reqId, simulateReadFailure] },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      assertOwner(request.clientId, id);

      const q = request.query as Record<string, string>;
      const limit = Math.min(Number(q['limit'] ?? 50), 200);
      const offset = Number(q['offset'] ?? 0);

      const conditions = [eq(documents.clientId, id)];
      if (q['docType']) conditions.push(eq(documents.docType, q['docType']));
      if (q['statusId']) conditions.push(eq(documents.statusId, Number(q['statusId'])));
      if (q['isFavorite'] !== undefined)
        conditions.push(eq(documents.isFavorite, q['isFavorite'] === 'true'));

      // Date filters against COMMON_COLUMNS_DOC_DATE attribute (DD.MM.YYYY)
      // For simple demo we filter by doc_date attr value lexicographically converted
      const rows = await db
        .select()
        .from(documents)
        .where(and(...conditions))
        .orderBy(...(q['sort'] === 'id_desc' ? [desc(documents.id)] : []))
        .limit(limit)
        .offset(offset);

      // Apply dateFrom/dateTo post-filter on attribute (acceptable for demo scale)
      let result = rows;
      if (q['dateFrom'] || q['dateTo']) {
        result = rows.filter((doc) => {
          const attrs = doc.attributes as Array<{ enumName: string; value: string }>;
          const dateAttr = attrs.find((a) => a.enumName === 'COMMON_COLUMNS_DOC_DATE');
          if (!dateAttr) return true;
          const [d, m, y] = dateAttr.value.split('.');
          const isoDate = `${y}-${m}-${d}`;
          if (q['dateFrom'] && isoDate < q['dateFrom']) return false;
          if (q['dateTo'] && isoDate > q['dateTo']) return false;
          return true;
        });
      }

      await writeAudit({
        clientId: request.clientId,
        action: 'bank.documents.list',
        objectType: 'documents',
        objectId: String(id),
        result: 'ok',
        requestId: request.id,
      });

      return reply.send(result.map(docToDto));
    },
  );

  // ── POST /clients/:id/documents ──────────────────────────────────────────
  app.post(
    '/clients/:id/documents',
    { preHandler: [auth, reqId] },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      assertOwner(request.clientId, id);

      const idemKey = request.headers['x-idempotency-key'] as string | undefined;
      if (!idemKey) throw new ApiError('IDEMPOTENCY_KEY_REQUIRED', 'Требуется X-Idempotency-Key');

      const bodySchema = z.object({
        docType: z.string().default('PAYDOCBY'),
        serviceType: z.string().optional(),
        customerCreatorId: z.number().optional(),
      });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Некорректные поля документа');
      const body = parsed.data;

      // Check idempotency
      const hash = idempHash(body);
      const existing = await db
        .select()
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.key, idemKey),
            eq(idempotencyKeys.clientId, id),
          ),
        );

      if (existing[0]) {
        if (existing[0].requestHash !== hash) {
          throw new ApiError('IDEMPOTENCY_KEY_REUSED', 'Ключ уже использован с другими данными');
        }
        return reply.status(201).send(existing[0].responseJson);
      }

      const responsePayload = await withNextDocumentId(async (newId, tx) => {
        await tx.insert(documents).values({
          id: newId,
          clientId: id,
          docType: body.docType,
          statusId: 0,
          statusName: 'Черновик',
          statusColor: '#888888',
          statusIcon: 'Draft',
          attributes: [],
          isFavorite: false,
          serviceType: body.serviceType ?? null,
          customerCreatorId: body.customerCreatorId ?? null,
          postClientCreatorId: id,
        });
        return { id: newId };
      });
      const newId = responsePayload.id;

      await db.insert(idempotencyKeys).values({
        key: idemKey,
        clientId: id,
        route: 'POST /documents',
        requestHash: hash,
        responseJson: responsePayload,
      });

      await writeAudit({
        clientId: id,
        action: 'bank.documents.create',
        objectType: 'document',
        objectId: String(newId),
        result: 'ok',
        requestId: request.id,
        meta: body,
      });

      return reply.status(201).send(responsePayload);
    },
  );

  // ── PATCH /clients/:id/documents/:documentId ─────────────────────────────
  app.patch(
    '/clients/:id/documents/:documentId',
    { preHandler: [auth, reqId] },
    async (request, reply) => {
      const id = Number((request.params as { id: string; documentId: string }).id);
      const documentId = Number((request.params as { id: string; documentId: string }).documentId);
      assertOwner(request.clientId, id);

      const rows = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, documentId), eq(documents.clientId, id)));
      if (!rows[0]) throw new ApiError('NOT_FOUND', 'Документ не найден');

      const bodySchema = z.object({
        attributes: z.array(z.object({ enumName: z.string(), value: z.string() })).optional(),
        statusId: z.number().optional(),
      });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Некорректные поля PATCH');
      const body = parsed.data;

      const update: Partial<typeof documents.$inferInsert> = {};
      if (rows[0].docType === 'PAYDOCBY' && (body.attributes || body.statusId === 17010)) {
        const attributes = body.attributes ?? (rows[0].attributes as { enumName: string; value: string }[]);
        validatePaymentAttributes(attributes, body.statusId === 17010 || rows[0].statusId === 17010);
      }
      if (body.attributes !== undefined) update.attributes = body.attributes;
      if (body.statusId === 17010) {
        // Only draft (0) or already-ready (17010) can become «Готов к подписанию».
        if (rows[0].statusId !== 0 && rows[0].statusId !== 17010) {
          throw new ApiError(
            'DOCUMENT_WRONG_STATUS',
            `Нельзя вернуть документ из статуса «${rows[0].statusName}» в «Готов к подписанию»`,
          );
        }
        update.statusId = 17010;
        update.statusName = 'Готов к подписанию';
        update.statusColor = '#FFA500';
        update.statusIcon = 'Pending';
      }

      if (Object.keys(update).length > 0) {
        await db.update(documents).set(update).where(eq(documents.id, documentId));
      }

      const updated = await db
        .select()
        .from(documents)
        .where(eq(documents.id, documentId));

      await writeAudit({
        clientId: id,
        action: 'bank.documents.patch',
        objectType: 'document',
        objectId: String(documentId),
        result: 'ok',
        requestId: request.id,
      });

      return reply.send(docToDto(updated[0]!));
    },
  );

  // ── POST /clients/:id/documents/:documentId/confirmation ─────────────────
  app.post(
    '/clients/:id/documents/:documentId/confirmation',
    { preHandler: [auth, reqId] },
    async (request, reply) => {
      const id = Number((request.params as { id: string; documentId: string }).id);
      const documentId = Number((request.params as { id: string; documentId: string }).documentId);
      assertOwner(request.clientId, id);

      const rows = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, documentId), eq(documents.clientId, id)));
      if (!rows[0]) throw new ApiError('NOT_FOUND', 'Документ не найден');
      if (rows[0].statusId !== 17010 && rows[0].statusId !== 0) {
        throw new ApiError(
          'DOCUMENT_WRONG_STATUS',
          `Подтверждение доступно только для черновика. Сейчас: «${rows[0].statusName}»`,
        );
      }

      const attrs = (rows[0].attributes as { enumName: string; value: string }[]) ?? [];
      const documentHash = hashDocumentAttributes(attrs);
      const [latest] = await db
        .select()
        .from(documentConfirmations)
        .where(eq(documentConfirmations.documentId, documentId))
        .orderBy(desc(documentConfirmations.createdAt))
        .limit(1);

      if (latest && !latest.consumedAt && latest.expiresAt.getTime() > Date.now()) {
        if (latest.documentHash === documentHash) {
          return reply.send({
            documentId,
            version: latest.version,
            documentHash: latest.documentHash,
            expiresAt: latest.expiresAt.toISOString(),
          });
        }
        throw new ApiError(
          'DOCUMENT_WRONG_STATUS',
          'Реквизиты изменились после выдачи подтверждения. Создайте подтверждение заново после PATCH.',
        );
      }

      const version = (latest?.version ?? 0) + 1;
      const expiresAt = new Date(Date.now() + DEFAULT_CONFIRM_TTL_MS);
      await db.insert(documentConfirmations).values({
        documentId,
        clientId: id,
        version,
        documentHash,
        expiresAt,
      });

      if (rows[0].statusId === 0) {
        await db.update(documents).set({
          statusId: 17010,
          statusName: 'Готов к подписанию',
          statusColor: '#FFA500',
          statusIcon: 'Pending',
        }).where(eq(documents.id, documentId));
      }

      await writeAudit({
        clientId: id,
        action: 'bank.documents.confirmation',
        objectType: 'document',
        objectId: String(documentId),
        result: 'ok',
        requestId: request.id,
        meta: { version, documentHash },
      });

      return reply.status(201).send({
        documentId,
        version,
        documentHash,
        expiresAt: expiresAt.toISOString(),
      });
    },
  );

  // ── POST /clients/:id/documents/:documentId/sign ─────────────────────────
  app.post(
    '/clients/:id/documents/:documentId/sign',
    { preHandler: [auth, reqId] },
    async (request, reply) => {
      const id = Number((request.params as { id: string; documentId: string }).id);
      const documentId = Number(
        (request.params as { id: string; documentId: string }).documentId,
      );
      assertOwner(request.clientId, id);

      const idemKey = request.headers['x-idempotency-key'] as string | undefined;
      if (!idemKey) throw new ApiError('IDEMPOTENCY_KEY_REQUIRED', 'Требуется X-Idempotency-Key');

      // Check idempotency (scoped to client)
      const hash = idempHash({ documentId, action: 'sign' });
      const existing = await db
        .select()
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.key, idemKey),
            eq(idempotencyKeys.clientId, id),
          ),
        );
      if (existing[0]) {
        if (existing[0].requestHash !== hash) {
          throw new ApiError('IDEMPOTENCY_KEY_REUSED', 'Ключ уже использован');
        }
        return reply.send(existing[0].responseJson);
      }

      const rows = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, documentId), eq(documents.clientId, id)));
      if (!rows[0]) throw new ApiError('NOT_FOUND', 'Документ не найден');

      const doc = rows[0];
      if (doc.statusId !== 17010 && doc.statusId !== 0) {
        throw new ApiError('DOCUMENT_WRONG_STATUS', `Документ в статусе ${doc.statusName}, ожидается черновик или «Готов к подписанию»`);
      }

      const bodySchema = z.object({
        signType: z.string().default('OTP_SMS'),
        otp: z.string().optional(),
        signature: z.string().optional(),
        /** Explicit user confirmation required (agent or UI must set true). */
        confirmed: z.boolean().optional(),
      });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Некорректные поля sign');
      const body = parsed.data;

      if (body.confirmed !== true) {
        await writeAudit({
          clientId: id,
          action: 'bank.documents.sign',
          objectType: 'document',
          objectId: String(documentId),
          result: 'blocked',
          requestId: request.id,
          meta: { reason: 'confirmation_required' },
        });
        throw new ApiError(
          'CONFIRMATION_REQUIRED',
          'Подписание без явного подтверждения запрещено. Передайте confirmed: true после согласия пользователя.',
        );
      }

      // Must already be confirmed in an agent session (awaiting_otp for this document).
      try {
        await requireAgentAwaitingOtp(id, documentId);
      } catch (error) {
        await writeAudit({
          clientId: id,
          action: 'bank.documents.sign',
          objectType: 'document',
          objectId: String(documentId),
          result: 'blocked',
          requestId: request.id,
          meta: { reason: 'agent_confirm_required' },
        });
        throw error;
      }

      try {
        assertDemoOtp(body.otp ?? body.signature);
      } catch (error) {
        await writeAudit({
          clientId: id,
          action: 'bank.documents.sign',
          objectType: 'document',
          objectId: String(documentId),
          result: 'blocked',
          requestId: request.id,
          meta: { reason: 'invalid_otp' },
        });
        throw error;
      }

      const signed = await signDocumentToAccepted({ documentId, clientId: id });
      if (!signed) {
        throw new ApiError(
          'DOCUMENT_WRONG_STATUS',
          'Документ больше нельзя подписать (отменён или уже обработан)',
        );
      }

      await db
        .update(documentConfirmations)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(documentConfirmations.documentId, documentId),
            eq(documentConfirmations.clientId, id),
          ),
        );

      // Clear agent session gate after successful bank sign.
      await db
        .update(agentSessions)
        .set({ status: 'active', pendingDocumentId: null, pendingAction: null })
        .where(
          and(
            eq(agentSessions.clientId, id),
            eq(agentSessions.pendingDocumentId, documentId),
            eq(agentSessions.status, 'awaiting_otp'),
          ),
        );

      const responsePayload = { id: documentId, status: 'Принят банком', statusId: 17020 };

      await db.insert(idempotencyKeys).values({
        key: idemKey, clientId: id, route: 'POST /sign',
        requestHash: hash, responseJson: responsePayload,
      });

      await writeAudit({
        clientId: id, action: 'bank.documents.sign', objectType: 'document',
        objectId: String(documentId), result: 'ok', requestId: request.id,
      });

      return reply.send(responsePayload);
    },
  );

  // ── GET /clients/:id/scheduled-payments ──────────────────────────────────
  app.get(
    '/clients/:id/scheduled-payments',
    { preHandler: [auth, reqId, simulateReadFailure] },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      assertOwner(request.clientId, id);
      const rows = await db.select().from(scheduledPayments).where(eq(scheduledPayments.clientId, id));
      return reply.send(rows.map((row) => ({
        id: row.id,
        date: row.date,
        amount: row.amount,
        counterpartyName: row.counterpartyName,
        account: row.account,
        purpose: row.purpose,
      })));
    },
  );

  // ── GET /clients/:id/scheduled-inflows ───────────────────────────────────
  app.get(
    '/clients/:id/scheduled-inflows',
    { preHandler: [auth, reqId, simulateReadFailure] },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      assertOwner(request.clientId, id);
      const rows = await db.select().from(scheduledInflows).where(eq(scheduledInflows.clientId, id));
      return reply.send(rows.map((row) => ({
        id: row.id,
        date: row.date,
        amount: row.amount,
        counterpartyName: row.counterpartyName,
        account: row.account,
        purpose: row.purpose,
      })));
    },
  );

  // ── payment rules CRUD ───────────────────────────────────────────────────
  app.get(
    '/clients/:id/rules',
    { preHandler: [auth, reqId] },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      assertOwner(request.clientId, id);
      const { listRules } = await import('./rules.js');
      return reply.send(await listRules(id));
    },
  );

  app.post(
    '/clients/:id/rules',
    { preHandler: [auth, reqId] },
    async (request, reply) => {
      const id = Number((request.params as { id: string }).id);
      assertOwner(request.clientId, id);
      const parsed = z.object({
        title: z.string().min(1),
        amount: z.string().min(1),
        counterpartyName: z.string().min(1),
        account: z.string().min(1),
        purpose: z.string().optional(),
        intervalDays: z.number().int().positive().max(365).optional(),
        nextDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      }).safeParse(request.body);
      if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Некорректное тело правила');
      const { createRule } = await import('./rules.js');
      const row = await createRule({ clientId: id, ...parsed.data });
      await writeAudit({
        clientId: id,
        action: 'bank.rules.create',
        objectType: 'rule',
        objectId: String(row.id),
        result: 'ok',
        requestId: request.id,
      });
      return reply.status(201).send(row);
    },
  );

  app.post(
    '/clients/:id/rules/:ruleId/activate',
    { preHandler: [auth, reqId] },
    async (request, reply) => {
      const { id, ruleId } = request.params as { id: string; ruleId: string };
      assertOwner(request.clientId, Number(id));
      const { setRuleActive } = await import('./rules.js');
      const row = await setRuleActive(Number(id), Number(ruleId), true);
      if (!row) throw new ApiError('NOT_FOUND', 'Правило не найдено');
      return reply.send(row);
    },
  );

  app.post(
    '/clients/:id/rules/:ruleId/pause',
    { preHandler: [auth, reqId] },
    async (request, reply) => {
      const { id, ruleId } = request.params as { id: string; ruleId: string };
      assertOwner(request.clientId, Number(id));
      const { setRuleActive } = await import('./rules.js');
      const row = await setRuleActive(Number(id), Number(ruleId), false);
      if (!row) throw new ApiError('NOT_FOUND', 'Правило не найдено');
      return reply.send(row);
    },
  );

  // ── GET /accounts/:accountNumber/balance ─────────────────────────────────
  app.get(
    '/accounts/:accountNumber/balance',
    { preHandler: [auth, reqId, simulateReadFailure] },
    async (request, reply) => {
      const { accountNumber } = request.params as { accountNumber: string };

      const rows = await db
        .select()
        .from(accounts)
        .where(eq(accounts.iban, accountNumber));

      if (!rows.length) {
        throw new ApiError('ACCOUNT_NOT_FOUND', `Счёт ${accountNumber} не найден`);
      }

      // Check ownership: JWT client must own the account
      const owned = rows.find((r) => r.clientId === request.clientId);
      if (!owned) {
        await writeAudit({
          clientId: request.clientId,
          action: 'bank.accounts.balance',
          objectType: 'account',
          objectId: accountNumber,
          result: 'blocked',
          requestId: request.id,
          meta: { reason: 'forbidden' },
        });
        throw new ApiError('FORBIDDEN', 'Счёт принадлежит другому клиенту');
      }

      const { availableBalance } = await import('./reserve.js');
      const available = availableBalance(owned.balance, owned.reserved ?? '0.00');
      return reply.send({
        accountNumber: owned.iban,
        clientId: owned.clientId,
        currency: { code: owned.currencyCode, alphaCode: owned.currencyAlpha },
        balance: available,
        available,
        ledger: owned.balance,
        reserved: owned.reserved ?? '0.00',
      });
    },
  );
}

function docToDto(doc: typeof documents.$inferSelect) {
  return {
    id: doc.id,
    docType: doc.docType,
    attributes: doc.attributes,
    status: {
      id: doc.statusId,
      name: doc.statusName,
      statusColor: doc.statusColor,
      iconName: doc.statusIcon,
    },
    customerCreatorId: doc.customerCreatorId,
    postClientCreatorId: doc.postClientCreatorId,
    serviceType: doc.serviceType,
    isFavorite: doc.isFavorite,
  };
}
