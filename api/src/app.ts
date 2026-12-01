import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { config } from './config.js';
import { ApiError } from './errors.js';
import { registerAuthRoutes } from './auth/routes.js';
import { registerBankRoutes } from './modules/bank/routes.js';
import { registerAgentRoutes } from './modules/agent/routes.js';
import { registerVoiceRoutes } from './modules/voice.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: process.env['LOG_LEVEL'] ?? 'info',
    },
    requestIdHeader: 'x-request-id',
    genReqId: () => crypto.randomUUID(),
  });

  // ── Decorators ───────────────────────────────────────────────────────────
  // clientId placeholder – actual value set by requireAuth preHandler
  app.decorateRequest('clientId', 0);

  // ── CORS ─────────────────────────────────────────────────────────────────
  await app.register(cors, {
    origin: config.WEB_ORIGIN ?? true,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });

  // ── Error handler ────────────────────────────────────────────────────────
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      });
    }

    // Fastify validation error
    if (error !== null && typeof error === 'object' && 'validation' in error && (error as Record<string, unknown>)['validation']) {
      return reply.status(400).send({
        error: {
          code: 'BAD_REQUEST',
          message: 'Некорректные данные запроса',
          details: (error as Record<string, unknown>)['validation'],
        },
      });
    }

    _request.log.error(error);
    return reply.status(500).send({
      error: { code: 'INTERNAL', message: 'Внутренняя ошибка сервера' },
    });
  });

  // ── Health ───────────────────────────────────────────────────────────────
  app.get('/health', async () => ({ status: 'ok', ts: new Date().toISOString() }));

  // ── Routes ───────────────────────────────────────────────────────────────
  await app.register(registerAuthRoutes);
  await app.register(registerBankRoutes, { prefix: '/api/v1' });
  await app.register(registerAgentRoutes, { prefix: '/agent' });
  await app.register(registerVoiceRoutes, { prefix: '/voice' });

  // Production: serve built web from api/public
  const publicDir = path.resolve(__dirname, '../public');
  if (fs.existsSync(publicDir)) {
    await app.register(fastifyStatic, {
      root: publicDir,
      wildcard: false,
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api') && !request.url.startsWith('/agent') && !request.url.startsWith('/auth') && request.url !== '/me' && !request.url.startsWith('/audit') && request.url !== '/health') {
        return reply.sendFile('index.html');
      }
      return reply.status(404).send({
        error: { code: 'NOT_FOUND', message: 'Не найдено' },
      });
    });
  }

  return app;
}
