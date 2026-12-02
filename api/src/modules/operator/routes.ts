import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../../config.js';
import { ApiError } from '../../errors.js';
import { verifyAuditChain } from '../../audit.js';
import { writeAudit } from '../../audit.js';
import { bumpFailNext, peekFailNext } from './failNext.js';
import {
  getPreferredClientId,
  isAiStopped,
  setAiStopped,
  setPreferredClientId,
} from './aiStop.js';

function requireOperator(request: FastifyRequest) {
  const token = config.OPERATOR_TOKEN;
  if (!token) {
    throw new ApiError('FORBIDDEN', 'OPERATOR_TOKEN не задан');
  }
  const header = request.headers['x-operator-token'];
  if (header !== token) {
    throw new ApiError('UNAUTHORIZED', 'Неверный operator token');
  }
}

export async function registerOperatorRoutes(app: FastifyInstance) {
  app.get('/operator/health', async () => ({
    status: 'ok',
    failNext: peekFailNext(),
    absDelaySeconds: config.ABS_DELAY_SECONDS,
    aiStopped: isAiStopped(),
    preferredClientId: getPreferredClientId(),
  }));

  app.get('/operator/audit/verify', async (request) => {
    requireOperator(request);
    return verifyAuditChain(1000);
  });

  app.post('/operator/fail-next', async (request, reply) => {
    requireOperator(request);
    const parsed = z.object({
      status: z.union([z.literal(500), z.literal(502)]),
      count: z.number().int().positive().max(20).default(1),
    }).safeParse(request.body);
    if (!parsed.success) throw new ApiError('BAD_REQUEST', 'status=500|502 и count');
    bumpFailNext(parsed.data.status, parsed.data.count);
    await writeAudit({
      action: 'operator.fail_next',
      result: 'ok',
      requestId: request.id,
      meta: parsed.data,
    });
    return reply.send({ ok: true, failNext: peekFailNext() });
  });

  app.post('/operator/seed/reset', async (request, reply) => {
    requireOperator(request);
    // Soft reset signal — full seed is a separate CLI; we audit the request.
    await writeAudit({
      action: 'operator.seed_reset_requested',
      result: 'ok',
      requestId: request.id,
      meta: { note: 'Run npm run db:seed -w api on the host/container' },
    });
    return reply.send({
      ok: true,
      message: 'Запрос зафиксирован. Выполните db:seed в контейнере api/bank.',
    });
  });

  app.post('/operator/ai-stop', async (request, reply) => {
    requireOperator(request);
    const parsed = z.object({ stopped: z.boolean() }).safeParse(request.body);
    if (!parsed.success) throw new ApiError('BAD_REQUEST', 'stopped: boolean');
    setAiStopped(parsed.data.stopped);
    await writeAudit({
      action: 'operator.ai_stop',
      result: 'ok',
      requestId: request.id,
      meta: parsed.data,
    });
    return reply.send({ ok: true, aiStopped: isAiStopped() });
  });

  app.post('/operator/client', async (request, reply) => {
    requireOperator(request);
    const parsed = z.object({ clientId: z.number().int().positive().nullable() }).safeParse(request.body);
    if (!parsed.success) throw new ApiError('BAD_REQUEST', 'clientId: number|null');
    setPreferredClientId(parsed.data.clientId);
    await writeAudit({
      action: 'operator.client_switch',
      result: 'ok',
      requestId: request.id,
      meta: parsed.data,
    });
    return reply.send({ ok: true, preferredClientId: getPreferredClientId() });
  });
}
