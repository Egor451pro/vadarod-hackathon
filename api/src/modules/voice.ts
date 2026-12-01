import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { defaultVoiceSpeaker, voiceSpeakers } from '@vadarod/shared';
import { config } from '../config.js';
import { requireAuth } from '../auth/jwt.js';
import { ApiError } from '../errors.js';

export async function registerVoiceRoutes(app: FastifyInstance) {
  app.addContentTypeParser(/^audio\//, { parseAs: 'buffer', bodyLimit: 10 * 1024 * 1024 }, (_request, body, done) => done(null, body));

  function voiceUrl(path: string): string {
    if (!config.VOICE_SERVICE_URL) throw new ApiError('UPSTREAM_ERROR', 'Голосовой сервис недоступен');
    return new URL(path, config.VOICE_SERVICE_URL).toString();
  }

  function headers(): Record<string, string> {
    return config.VOICE_SERVICE_TOKEN ? { Authorization: `Bearer ${config.VOICE_SERVICE_TOKEN}` } : {};
  }

  app.post('/transcribe', { preHandler: requireAuth }, async (request, reply) => {
    if (!Buffer.isBuffer(request.body) || request.body.length === 0) throw new ApiError('BAD_REQUEST', 'Запись пуста');
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(request.body)], { type: request.headers['content-type'] ?? 'audio/webm' }), 'voice');
    const upstream = await fetch(voiceUrl('/transcribe'), { method: 'POST', headers: headers(), body: form, signal: AbortSignal.timeout(60000) });
    if (!upstream.ok) throw new ApiError('UPSTREAM_ERROR', 'Не удалось распознать запись');
    return reply.send(z.object({ text: z.string() }).parse(await upstream.json()));
  });

  app.post('/tts', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = z.object({
      text: z.string().trim().min(1).max(500),
      speaker: z.enum(voiceSpeakers).default(defaultVoiceSpeaker),
    }).safeParse(request.body);
    if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Проверьте текст и выбранный голос');
    const upstream = await fetch(voiceUrl('/tts'), {
      method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed.data), signal: AbortSignal.timeout(60000),
    });
    if (!upstream.ok) throw new ApiError('UPSTREAM_ERROR', 'Не удалось озвучить ответ');
    return reply.type('audio/wav').send(Buffer.from(await upstream.arrayBuffer()));
  });
}
