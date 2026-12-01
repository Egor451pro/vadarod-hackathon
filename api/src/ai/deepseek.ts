import type { AiContext, AiMessage, AiProvider, AiResponse } from './interface.js';
import { DemoAiProvider, type Intent } from './demo.js';
import { detectIntent } from './nlu.js';

const intents: Intent[] = ['balance', 'search_ops', 'expenses', 'repeat_payment', 'create_payment', 'forecast', 'cashflow', 'explain', 'clarify'];

export async function classifyIntent(
  apiKey: string,
  text: string,
  history: AiMessage[],
  request: typeof fetch = fetch,
): Promise<Intent> {
  const options: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      model: 'deepseek-flash',
      thinking: { type: 'disabled' },
      temperature: 0,
      max_tokens: 128,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Определи намерение банковского запроса. Верни JSON с полем intent. Допустимые значения: balance, search_ops, expenses, repeat_payment, create_payment, forecast, cashflow, explain, clarify. Не выполняй операции. При неоднозначности выбери clarify.' },
        ...history.slice(-6).filter((message) => message.role !== 'system').map((message) => ({ role: message.role, content: message.text })),
        { role: 'user', content: text },
      ],
    }),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await request('https://api.deepseek.com/chat/completions', options);
    if (!response.ok) throw new Error(`DeepSeek returned HTTP ${response.status}`);
    const body = await response.json() as { choices?: { message?: { content?: string } }[] };
    const content = body.choices?.[0]?.message?.content?.trim();
    if (!content) continue;
    try {
      const parsed = JSON.parse(content) as { intent?: string };
      if (intents.includes(parsed.intent as Intent)) return parsed.intent as Intent;
    } catch {
      // Retry a malformed response without executing any action.
    }
  }
  throw new Error('Invalid DeepSeek intent');
}

export class DeepSeekAiProvider implements AiProvider {
  private readonly demo = new DemoAiProvider();

  constructor(private readonly apiKey: string) {}

  proactiveOpen(ctx: AiContext): Promise<AiResponse> {
    return this.demo.proactiveOpen(ctx);
  }

  async respond(ctx: AiContext, text: string): Promise<AiResponse> {
    const localIntent = detectIntent(text);
    if (ctx.simulateBankError === 500 || localIntent === 'create_payment') {
      return this.demo.respond(ctx, text, localIntent);
    }
    try {
      const history = ctx.history.slice(0, -1);
      const intent = await classifyIntent(this.apiKey, text, history);
      return this.demo.respond(ctx, text, intent);
    } catch (error) {
      console.error('[ai] DeepSeek request failed:', error instanceof Error ? error.name : 'unknown error');
      return { text: 'Не удалось связаться с AI-сервисом. Попробуйте повторить запрос.', blocks: [], intent: 'error' };
    }
  }
}
