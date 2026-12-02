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
  /** Bank process listen port when SERVICE_MODE=bank (or local split). */
  BANK_PORT: z.coerce.number().default(3001),
  /** Loopback/remote bank API for agent HTTP client. */
  BANK_BASE_URL: z.string().url().optional(),
  /** all = monolith; bank = /api/v1 only; agent = auth/agent/voice (+ HTTP to bank). */
  SERVICE_MODE: z.enum(['all', 'bank', 'agent']).default('all'),
  /** Confirm policy A (jury default): text/voice «да» does NOT open OTP. Set true for UX variant B. */
  CONFIRM_TEXT_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  WEB_ORIGIN: z.string().optional(),
  OPERATOR_TOKEN: z.string().optional(),
  ABS_DELAY_SECONDS: z.coerce.number().default(5),
  /** When true, OpenAI/DeepSeek may see sanitized chat history for knowledge answers. */
  ALLOW_PUBLIC_LLM: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = parsed.data;
export type Config = typeof config;
