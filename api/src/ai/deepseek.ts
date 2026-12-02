import type { AiMessage } from './interface.js';
import type { Intent } from './demo.js';
import { OpenAiCompatibleProvider } from './openai.js';
import { createBankFailureWording } from './bankFailure.js';

const intents: Intent[] = [
  'balance',
  'search_ops',
  'expenses',
  'counterparty_profile',
  'period_compare',
  'obligations_checklist',
  'repeat_payment',
  'create_payment',
  'forecast',
  'runway',
  'cashflow',
  'where_money',
  'manage_rules',
  'explain',
  'clarify',
];

export async function classifyIntent(
  apiKey: string,
  text: string,
  _history: AiMessage[],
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
        { role: 'system', content: 'Определи намерение банковского запроса. Верни JSON с полем intent. Допустимые значения: balance, search_ops, expenses, repeat_payment, create_payment, forecast, runway, cashflow, explain, clarify. Не выполняй операции. При неоднозначности выбери clarify.' },
        // No banking history to the public LLM — only the current utterance.
        { role: 'user', content: text.slice(0, 500) },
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

export class DeepSeekAiProvider extends OpenAiCompatibleProvider {
  constructor(apiKey: string, publicReferencesOnly = false) {
    const baseUrl = 'https://api.deepseek.com';
    super(baseUrl, apiKey, 'deepseek-flash', true, createBankFailureWording(baseUrl, apiKey, 'deepseek-flash', true), publicReferencesOnly, !publicReferencesOnly);
  }
}
