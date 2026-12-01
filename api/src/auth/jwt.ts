import { randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { config } from '../config.js';
import { ApiError } from '../errors.js';
import type { FastifyRequest } from 'fastify';

// Module augmentation so request.clientId is typed everywhere
declare module 'fastify' {
  interface FastifyRequest {
    clientId: number;
    loginId?: string;
  }
}

function getSecret(): Uint8Array {
  return new TextEncoder().encode(config.JWT_SECRET);
}

export async function signToken(clientId: number): Promise<string> {
  return new SignJWT({ sub: String(clientId), role: 'client' })
    .setProtectedHeader({ alg: 'HS256' })
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime('24h')
    .sign(getSecret());
}

export async function requireAuth(request: FastifyRequest): Promise<void> {
  const auth = request.headers['authorization'];
  if (!auth?.startsWith('Bearer ')) {
    throw new ApiError('UNAUTHORIZED', 'Требуется авторизация Bearer-токеном');
  }
  const token = auth.slice(7);
  try {
    const { payload } = await jwtVerify(token, getSecret());
    request.clientId = Number(payload.sub);
    request.loginId = payload.jti;
    if (!request.clientId || isNaN(request.clientId)) {
      throw new Error('invalid sub');
    }
  } catch {
    throw new ApiError('UNAUTHORIZED', 'Недействительный или просроченный токен');
  }
}

export function requireRequestId(request: FastifyRequest): void {
  if (!request.headers['x-request-id']) {
    throw new ApiError('BAD_REQUEST', 'Требуется заголовок X-Request-ID');
  }
}
