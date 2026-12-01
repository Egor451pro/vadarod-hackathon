import type { Config } from '../config.js';
import { DemoAiProvider } from './demo.js';
import type { AiProvider } from './interface.js';
import { DeepSeekAiProvider } from './deepseek.js';

/**
 * Factory for chat/agent AI. Real HTTP LLM providers plug in here later
 * behind the same AiProvider interface; Voice STT/TTS stays outside this path.
 */
export function createAiProvider(cfg: Pick<Config, 'AI_PROVIDER' | 'DEEPSEEK_API_KEY'>): AiProvider {
  const name = (cfg.AI_PROVIDER || 'demo').toLowerCase().trim();

  switch (name) {
    case 'demo':
      return new DemoAiProvider();
    case 'deepseek':
      if (!cfg.DEEPSEEK_API_KEY) throw new Error('DEEPSEEK_API_KEY is required for DeepSeek');
      return new DeepSeekAiProvider(cfg.DEEPSEEK_API_KEY);
    default:
      console.warn(
        `[ai] Unknown AI_PROVIDER="${cfg.AI_PROVIDER}", falling back to demo. ` +
          'HTTP LLM providers will be registered here later.',
      );
      return new DemoAiProvider();
  }
}
