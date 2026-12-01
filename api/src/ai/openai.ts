import { agentUiBlockSchema, type AgentUiBlock } from '@vadarod/shared';
import { z } from 'zod';
import { DemoAiProvider } from './demo.js';
import type { AiContext, AiProvider, AiResponse } from './interface.js';
import { detectIntent } from './nlu.js';

const llmReplySchema = z.object({
  text: z.string().min(1),
  blocks: z.array(agentUiBlockSchema).default([]),
  intent: z.string().optional(),
  explainSteps: z.array(z.string()).optional(),
});

/**
 * OpenAI-compatible HTTP LLM provider (supports aiai.by, DeepSeek, Qwen, vLLM, OpenRouter).
 * Validates structured blocks via Zod and falls back gracefully to DemoAiProvider on network or schema errors.
 */
export class OpenAiCompatibleProvider implements AiProvider {
  private readonly fallback = new DemoAiProvider();

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async proactiveOpen(ctx: AiContext): Promise<AiResponse> {
    return this.fallback.proactiveOpen(ctx);
  }

  async respond(ctx: AiContext, userMessage: string): Promise<AiResponse> {
    const intent = detectIntent(userMessage);
    if (intent === 'create_payment' || intent === 'repeat_payment' || ctx.pendingAction?.startsWith('recipient:')) {
      return this.fallback.respond(ctx, userMessage, intent);
    }

    const endpoint = `${this.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const systemPrompt = [
      'Ты банковский ИИ-ассистент для малого бизнеса в Беларуси («Рахунак», валюта BYN).',
      'Никогда не придумывай реквизиты, суммы или номера счетов; если данных не хватает — отмечай missing.',
      'Платежи нельзя отправлять без явного confirm пользователя.',
      'Ответь строго JSON-объектом вида {"text": string, "intent"?: string, "blocks": AgentUiBlock[], "explainSteps"?: string[]}.',
    ].join(' ');

    const historyMessages = ctx.history.slice(-6).map((item) => ({
      role: item.role,
      content: item.text,
    }));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            ...historyMessages,
            { role: 'user', content: userMessage },
          ],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        return this.fallback.respond(ctx, userMessage);
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = payload.choices?.[0]?.message?.content;
      if (!rawContent) {
        return this.fallback.respond(ctx, userMessage);
      }

      const parsedJson = JSON.parse(rawContent) as unknown;
      const validated = llmReplySchema.safeParse(parsedJson);
      if (!validated.success) {
        return this.fallback.respond(ctx, userMessage);
      }

      const blocks: AgentUiBlock[] = validated.data.blocks;
      return {
        text: validated.data.text,
        blocks,
        intent: validated.data.intent ?? 'llm.chat',
        explainSteps: validated.data.explainSteps ?? ['Запрос обработан внешней моделью в защищённом контуре.'],
      };
    } catch {
      return this.fallback.respond(ctx, userMessage);
    } finally {
      clearTimeout(timer);
    }
  }
}
