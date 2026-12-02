import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { defaultVoiceSpeaker, voiceSpeakers } from '@vadarod/shared';
import { config } from '../config.js';
import { requireAuth } from '../auth/jwt.js';
import { ApiError } from '../errors.js';

import { correctVoiceTranscript, normalizeVoiceTranscript } from './voiceNormalize.js';
import { prepareSpeechText } from './spokenSummary.js';

/** Whisper-style vocabulary bias for banking demo phrases (ru). */
const STT_PROMPT =
  'Банковский ассистент Рахунак. Фразы: да, нет, отмена, подтвердить, покажи баланс, ' +
  'покажи расходы, календарь кэша, повтори платёж, переведи 2000 BYN, переведи белорусские рубли, ' +
  'ООО Альфа, ООО Ромашка, подготовь платёжное поручение, получатель, сумма, BYN, ООО, УНП, IBAN, ' +
  'сделай прогноз, почему, OTP.';

function audioFilename(contentType: string | undefined): string {
  const type = (contentType ?? 'audio/webm').toLowerCase();
  if (type.includes('ogg')) return 'voice.ogg';
  if (type.includes('wav')) return 'voice.wav';
  if (type.includes('mpeg') || type.includes('mp3')) return 'voice.mp3';
  if (type.includes('mp4') || type.includes('m4a')) return 'voice.m4a';
  return 'voice.webm';
}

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
    if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
      throw new ApiError('BAD_REQUEST', 'Запись пуста');
    }

    const contentType = request.headers['content-type'] ?? 'audio/webm';
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(request.body)], { type: contentType }),
      audioFilename(contentType),
    );
    form.append('language', 'ru');
    form.append('prompt', STT_PROMPT);

    const upstream = await fetch(voiceUrl('/transcribe'), {
      method: 'POST',
      headers: headers(),
      body: form,
      signal: AbortSignal.timeout(60000),
    });
    if (!upstream.ok) throw new ApiError('UPSTREAM_ERROR', 'Не удалось распознать запись');

    const parsed = z.object({ text: z.string() }).safeParse(await upstream.json());
    if (!parsed.success) throw new ApiError('UPSTREAM_ERROR', 'Некорректный ответ голосового сервиса');

    const text = normalizeVoiceTranscript(parsed.data.text);
    if (!text) throw new ApiError('EMPTY_RESULT', 'Речь не распознана. Повторите фразу чуть громче.');

    const { final } = request.query as { final?: string };
    return reply.send({ text: final === 'true' && config.DEMO_MODE
      ? await correctVoiceTranscript(text, config.DEEPSEEK_API_KEY)
      : text });
  });

  app.post('/tts', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = z.object({
      text: z.string().trim().min(1).max(32000),
      speaker: z.enum(voiceSpeakers).default(defaultVoiceSpeaker),
    }).safeParse(request.body);
    if (!parsed.success) throw new ApiError('BAD_REQUEST', 'Проверьте текст и выбранный голос');
    const narration = prepareSpeechText(parsed.data.text);
    const upstream = await fetch(voiceUrl('/tts'), {
      method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ speaker: parsed.data.speaker, text: narration }), signal: AbortSignal.timeout(60000),
    });
    if (!upstream.ok) throw new ApiError('UPSTREAM_ERROR', 'Не удалось озвучить ответ');
    return reply.header('X-Spoken-Text', Buffer.from(narration).toString('base64')).type('audio/wav').send(Buffer.from(await upstream.arrayBuffer()));
  });
}
