import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { clients, accounts } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { signToken, requireAuth } from './jwt.js';
import { ApiError } from '../errors.js';
import { writeAudit } from '../audit.js';
import { config } from '../config.js';

export async function registerAuthRoutes(app: FastifyInstance) {
  /**
   * POST /auth/demo
   * Demo login: { clientId: number } → { token, client }
   */
  app.post('/auth/demo', async (request, reply) => {
    if (!config.DEMO_MODE) {
      throw new ApiError('FORBIDDEN', 'Демо-вход отключён (DEMO_MODE=false)');
    }

    const { getPreferredClientId } = await import('../modules/operator/aiStop.js');
    const schema = z.object({ clientId: z.number().int().optional() });
    const parsed = schema.safeParse(request.body ?? {});
    const preferred = getPreferredClientId();
    const clientId = parsed.success && parsed.data.clientId !== undefined
      ? parsed.data.clientId
      : preferred ?? undefined;
    if (clientId === undefined) {
      throw new ApiError('BAD_REQUEST', 'clientId должен быть числом');
    }

    const rows = await db.select().from(clients).where(eq(clients.id, clientId));
    if (!rows[0]) {
      throw new ApiError('NOT_FOUND', `Клиент ${clientId} не найден`);
    }
    const cl = rows[0];

    const ibans = await db
      .select({ iban: accounts.iban })
      .from(accounts)
      .where(eq(accounts.clientId, clientId));

    const token = await signToken(clientId);

    await writeAudit({
      clientId,
      action: 'auth.demo',
      objectType: 'client',
      objectId: String(clientId),
      result: 'ok',
      requestId: request.id,
    });

    return reply.status(200).send({
      token,
      client: {
        id: cl.id,
        name: cl.name,
        unp: cl.unp,
        branch: cl.branch,
        type: cl.type,
        lawAddress: cl.lawAddress,
        contacts: cl.contacts,
        accounts: ibans.map((r) => r.iban),
      },
    });
  });

  /**
   * GET /me
   * Return current client + accounts from JWT.
   */
  app.get('/me', { preHandler: requireAuth }, async (request, reply) => {
    const rows = await db
      .select()
      .from(clients)
      .where(eq(clients.id, request.clientId));
    if (!rows[0]) throw new ApiError('NOT_FOUND', 'Клиент не найден');
    const cl = rows[0];

    const accs = await db
      .select()
      .from(accounts)
      .where(eq(accounts.clientId, request.clientId));

    return reply.send({
      id: cl.id,
      name: cl.name,
      unp: cl.unp,
      branch: cl.branch,
      type: cl.type,
      lawAddress: cl.lawAddress,
      contacts: cl.contacts,
      accounts: accs.map((a) => ({
        iban: a.iban,
        currency: { code: a.currencyCode, alphaCode: a.currencyAlpha },
        balance: a.balance,
      })),
    });
  });
}
