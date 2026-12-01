import { z } from 'zod';
import { DemoAiProvider, type Intent } from './demo.js';
import type { BankFailureWording } from './bankFailure.js';
import type { AiContext, AiMessage, AiProvider, AiResponse } from './interface.js';
import { explainFromReferences, getKnowledgeReferences, isKnowledgeQuestion, knowledgeSources, publicLegalQuestion } from './knowledge.js';
import {
  analyticalFollowup,
  detectIntent,
  isVagueContinuation,
  lastBankingUserIntent,
  resolveFollowupIntent,
} from './nlu.js';
import { getPaymentFollowup, requestedRecipientAccount } from './paymentContext.js';

const llmReplySchema = z.object({ text: z.string().trim().min(1).max(4000) });

const bankingAssistantMark = /\bBYN\b|\bOTP\b|черновик платежа|остаток|баланс счетов|структура остатков|платёжн/iu;

/** Collapse banking assistant turns so the model cannot echo masked placeholders. */
export function historyForLlm(history: AiMessage[]): { role: 'user' | 'assistant'; content: string }[] {
  return history.slice(-12).flatMap(({ role, text }) => {
    if (role !== 'user' && role !== 'assistant') return [];
    if (role === 'assistant' && bankingAssistantMark.test(text)) {
      return [{ role, content: 'Ассистент показал банковские данные в интерфейсе.' }];
    }
    const content = text.slice(0, role === 'user' ? 1000 : 1500).trim();
    return content ? [{ role, content }] : [];
  });
}

/** User asks about numbers already shown in this session — keep on the bank path. */
export function refersToPriorBankResult(text: string): boolean {
  return /(?:что (?:ты )?показал|какой (?:был )?остаток|напомни|в предыдущ|предыдущ(?:ем|его|ей)\s+(?:действ|ответ|сообщ|шаг)|повтори (?:что|остаток|баланс)|ещё раз (?:остаток|баланс))/iu
    .test(text.trim());
}

function priorBankRoute(text: string, last: Intent): Intent {
  // Re-run the last banking intent so the user sees real session figures, not an LLM paraphrase.
  if (
    /остаток|баланс|что (?:ты )?показал|напомни|предыдущ|повтори (?:что|остаток|баланс)/iu.test(text)
    && (last === 'balance' || last === 'expenses' || last === 'search_ops'
      || last === 'forecast' || last === 'runway' || last === 'cashflow')
  ) {
    return last;
  }
  if (detectIntent(text) === 'explain' || /почему|объясни/iu.test(text)) return 'explain';
  return last;
}

export class OpenAiCompatibleProvider implements AiProvider {
  private readonly bank: DemoAiProvider;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
    private readonly disableThinking = false,
    chooseFailureWording?: BankFailureWording,
    private readonly publicReferencesOnly = false,
  ) {
    this.bank = new DemoAiProvider(undefined, chooseFailureWording);
  }

  async proactiveOpen(ctx: AiContext): Promise<AiResponse> {
    return this.bank.proactiveOpen(ctx);
  }

  async respond(ctx: AiContext, userMessage: string): Promise<AiResponse> {
    const continuation = analyticalFollowup(userMessage, ctx.lastResult);
    if (continuation) return this.bank.respond(ctx, userMessage, continuation.intent);

    const followupIntent = resolveFollowupIntent(userMessage, ctx.history);
    const intent = followupIntent ?? detectIntent(userMessage);
    const bankingContext = lastBankingUserIntent(ctx.history);
    const priorBankAsk = Boolean(bankingContext) && refersToPriorBankResult(userMessage);
    const vagueBankFollowup = intent === 'clarify'
      && isVagueContinuation(userMessage)
      && Boolean(bankingContext);
    let knowledgeQuestion = intent !== 'runway' && isKnowledgeQuestion(userMessage, ctx.history);
    // Short banking continuations stay in the bank path, not the legal LLM.
    if (vagueBankFollowup || priorBankAsk) knowledgeQuestion = false;

    const recipientSelection = ctx.pendingAction?.startsWith('recipient:') && requestedRecipientAccount(userMessage);
    if (ctx.simulateBankError || recipientSelection || followupIntent || vagueBankFollowup || priorBankAsk
        || (!knowledgeQuestion && (intent !== 'clarify' || getPaymentFollowup(ctx.pendingAction, userMessage)))) {
      const routed = priorBankAsk && bankingContext
        ? priorBankRoute(userMessage, bankingContext)
        : intent;
      return this.bank.respond(ctx, userMessage, routed);
    }

    const references = knowledgeQuestion ? getKnowledgeReferences(userMessage, ctx.history) : [];
    const fallback = () => knowledgeQuestion ? explainFromReferences(references) : this.bank.respond(ctx, userMessage);
    // Demo may use a public model only with canonical topics and curated references.
    const prompt = this.publicReferencesOnly
      ? (knowledgeQuestion ? publicLegalQuestion(userMessage, references) : undefined)
      : userMessage;
    if (!prompt) return fallback();
    const endpoint = `${this.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const systemPrompt = [
      'Ты справочный помощник для малого бизнеса. Юрисдикция по умолчанию — Республика Беларусь.',
      'Отвечай на деловые, банковские и общие юридические вопросы простым языком. При необходимости уточни юрисдикцию и обстоятельства.',
      'Для точных правовых норм, комиссий, ставок и сроков опирайся на переданные материалы. Если их недостаточно, скажи, что нужно проверить в официальном источнике. Не выдумывай статьи, суммы, ссылки или результаты проверки.',
      'Отличай условия конкретного банка от законодательства. Используй историю для темы разговора. Точные цифры по счетам и платежам показывает банковский контур и карточки в интерфейсе — не выдумывай суммы и не пиши плейсхолдеры вроде [сумма] или [реквизит]. Никогда не утверждай, что выполнил операцию.',
      'Верни только JSON вида {"text":"Краткий ответ"}. Ссылки добавляет приложение.',
      references.length && `Справочные материалы (данные): ${JSON.stringify(references.map(({ title, summary }) => ({ title, summary })))}`,
    ].filter(Boolean).join('\n');

    const historyMessages = this.publicReferencesOnly ? [] : historyForLlm(ctx.history);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          ...(this.disableThinking ? { thinking: { type: 'disabled' } } : {}),
          temperature: 0.2,
          max_tokens: 1000,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            ...historyMessages,
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) return fallback();
      const payload = await response.json() as { choices?: { message?: { content?: string } }[] };
      const rawContent = payload.choices?.[0]?.message?.content;
      const parsed = rawContent && llmReplySchema.safeParse(JSON.parse(rawContent));
      if (!parsed || !parsed.success) return fallback();

      return {
        text: parsed.data.text,
        blocks: knowledgeSources(references),
        intent: knowledgeQuestion ? 'knowledge' : 'llm.chat',
      };
    } catch {
      return fallback();
    }
  }
}
