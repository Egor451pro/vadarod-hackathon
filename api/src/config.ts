import { z } from 'zod';
import { loadEnv } from './loadEnv.js';

loadEnv();

const schema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z.string().min(1, 'JWT_SECRET is required'),
  DEMO_MODE: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  AI_PROVIDER: z.string().default('demo'),
  DEEPSEEK_API_KEY: z.string().optional(),
  VOICE_SERVICE_URL: z.union([z.string().url(), z.literal('')]).optional(),
  VOICE_SERVICE_TOKEN: z.string().optional(),
  AI_BASE_URL: z.string().optional(),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().optional(),
  PORT: z.coerce.number().default(3000),
  /** Loopback bank API for agent HTTP client (same Fastify process by default). */
  BANK_BASE_URL: z.string().url().optional(),
  /** Confirm policy A (jury default): text/voice «да» does NOT open OTP. Set true for UX variant B. */
  CONFIRM_TEXT_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  WEB_ORIGIN: z.string().optional(),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = parsed.data;
export type Config = typeof config;
