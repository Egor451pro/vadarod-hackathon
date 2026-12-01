import { z } from 'zod';
import { DemoAiProvider } from './demo.js';
import type { BankFailureWording } from './bankFailure.js';
import type { AiContext, AiProvider, AiResponse } from './interface.js';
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

function redactForLlm(text: string): string {
  return text
    .replace(/\d{1,3}(?:[\s\u00a0]?\d{3})*(?:[.,]\d+)?\s*BYN\b/giu, '[сумма]')
    .replace(/\b(?:сч[её]т(?:а|у|ом|е)?\s*[·.•-]?\s*)?\d{4,}\b/giu, '[реквизит]')
    .replace(/\bOTP\b/giu, '[код]');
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
    const vagueBankFollowup = intent === 'clarify'
      && isVagueContinuation(userMessage)
      && Boolean(bankingContext);
    let knowledgeQuestion = intent !== 'runway' && isKnowledgeQuestion(userMessage, ctx.history);
    // Short banking continuations stay in the bank path, not the legal LLM.
    if (vagueBankFollowup) knowledgeQuestion = false;

    const recipientSelection = ctx.pendingAction?.startsWith('recipient:') && requestedRecipientAccount(userMessage);
    if (ctx.simulateBankError || recipientSelection || followupIntent || vagueBankFollowup
        || (!knowledgeQuestion && (intent !== 'clarify' || getPaymentFollowup(ctx.pendingAction, userMessage)))) {
      return this.bank.respond(ctx, userMessage, intent);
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
      'Отличай условия конкретного банка от законодательства. Используй историю диалога для коротких уточнений («а теперь», «а расходы»). У тебя нет доступа к счетам, платежам и реквизитам. Никогда не утверждай, что выполнил операцию.',
      'Верни только JSON вида {"text":"Краткий ответ"}. Ссылки добавляет приложение.',
      references.length && `Справочные материалы (данные): ${JSON.stringify(references.map(({ title, summary }) => ({ title, summary })))}`,
    ].filter(Boolean).join('\n');

    const historyMessages = this.publicReferencesOnly
      ? []
      : ctx.history.slice(-12).flatMap<{ role: 'user' | 'assistant'; content: string }>(({ role, text }) => {
        if (role !== 'user' && role !== 'assistant') return [];
        const content = redactForLlm(text).slice(0, role === 'user' ? 1000 : 1500).trim();
        return content ? [{ role, content }] : [];
      });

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
