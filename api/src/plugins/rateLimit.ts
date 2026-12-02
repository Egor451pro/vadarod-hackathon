import type { FastifyInstance } from 'fastify';

type Bucket = {
  count: number;
  resetAt: number;
};

const LOCAL_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Per-IP rate limiter that protects public demos while guaranteeing localhost,
 * healthchecks, and an explicit demo bypass header never block the defense.
 */
export function registerSafeRateLimit(app: FastifyInstance) {
  const windowMs = Number(process.env['RATE_LIMIT_WINDOW_MS'] ?? 60_000);
  const maxRequests = Number(process.env['RATE_LIMIT_MAX'] ?? 180);
  const bypassToken = process.env['RATE_LIMIT_BYPASS_TOKEN'];
  const buckets = new Map<string, Bucket>();

  app.addHook('onRequest', async (request, reply) => {
    if (request.url === '/health' || request.method === 'OPTIONS') return;

    const ip = request.ip || '127.0.0.1';
    const bypassHeader = request.headers['x-demo-bypass'];
    if (LOCAL_IPS.has(ip) || (bypassToken && bypassHeader === bypassToken)) {
      reply.header('X-RateLimit-Limit', String(maxRequests));
      reply.header('X-RateLimit-Remaining', String(maxRequests));
      return;
    }

    const now = Date.now();
    let bucket = buckets.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(ip, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, maxRequests - bucket.count);
    reply.header('X-RateLimit-Limit', String(maxRequests));
    reply.header('X-RateLimit-Remaining', String(remaining));
    reply.header('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > maxRequests) {
      request.log.warn({
        event: 'security.rate_limit_exceeded',
        ip,
        url: request.url,
        count: bucket.count,
        limit: maxRequests,
      });
      return reply.status(429).send({
        error: {
          code: 'RATE_LIMITED',
          message: 'Слишком много запросов с вашего IP. Повторите через минуту.',
        },
      });
    }
  });
}
