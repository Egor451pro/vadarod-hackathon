import type { Config } from '../config.js';
import { DemoAiProvider } from './demo.js';
import { createBankFailureWording } from './bankFailure.js';
import type { AiProvider } from './interface.js';
import { DeepSeekAiProvider } from './deepseek.js';
import { OpenAiCompatibleProvider } from './openai.js';
import { assertPublicLlmAllowed, isAllowPublicLlm } from './publicLlm.js';

/**
 * Factory for chat/agent AI. Real HTTP LLM providers plug in here
 * behind the same AiProvider interface; Voice STT/TTS stays outside this path.
 */
export function createAiProvider(
  cfg: Pick<Config, 'AI_PROVIDER' | 'DEEPSEEK_API_KEY' | 'AI_BASE_URL' | 'AI_API_KEY' | 'AI_MODEL'> & {
    ALLOW_PUBLIC_LLM?: boolean;
  },
): AiProvider {
  const name = (cfg.AI_PROVIDER || 'demo').toLowerCase().trim();
  /** When false (default), public LLM sees only sanitized/public references — no raw bank history. */
  const allowPublic = cfg.ALLOW_PUBLIC_LLM === true || isAllowPublicLlm();
  const publicOnly = !allowPublic;

  const failureWording = cfg.DEEPSEEK_API_KEY
    ? createBankFailureWording('https://api.deepseek.com', cfg.DEEPSEEK_API_KEY, 'deepseek-flash', true)
    : undefined;

  switch (name) {
    case 'demo':
      return cfg.DEEPSEEK_API_KEY
        ? new DeepSeekAiProvider(cfg.DEEPSEEK_API_KEY, publicOnly)
        : new DemoAiProvider();
    case 'deepseek':
      if (!cfg.DEEPSEEK_API_KEY) throw new Error('DEEPSEEK_API_KEY is required for DeepSeek');
      assertPublicLlmAllowed({ baseUrl: 'https://api.deepseek.com', allowPublic });
      return new DeepSeekAiProvider(cfg.DEEPSEEK_API_KEY, publicOnly);
    case 'openai':
    case 'aiai':
      if (cfg.AI_BASE_URL && cfg.AI_API_KEY) {
        assertPublicLlmAllowed({ baseUrl: cfg.AI_BASE_URL, allowPublic });
        const model = cfg.AI_MODEL || 'deepseek-v4-pro';
        return new OpenAiCompatibleProvider(
          cfg.AI_BASE_URL,
          cfg.AI_API_KEY,
          model,
          false,
          failureWording ?? (/deepseek/i.test(model) ? createBankFailureWording(cfg.AI_BASE_URL, cfg.AI_API_KEY, model) : undefined),
          publicOnly,
          !publicOnly,
        );
      }
      console.warn('[ai] AI_BASE_URL or AI_API_KEY missing, falling back to demo provider.');
      return new DemoAiProvider(undefined, failureWording);
    default:
      console.warn(
        `[ai] Unknown AI_PROVIDER="${cfg.AI_PROVIDER}", falling back to demo. ` +
          'HTTP LLM providers will be registered here later.',
      );
      return new DemoAiProvider(undefined, failureWording);
  }
}
