import { z } from 'zod';

const wordings = {
  draft: ['Не получилось сохранить черновик платежа.', 'Реквизиты готовы, но черновик платежа сохранить не удалось.'],
  recipient: ['Не удалось открыть список получателей.', 'Справочник получателей сейчас недоступен.'],
  balance: ['Не получилось проверить остаток на счетах.', 'Данные об остатке сейчас недоступны.'],
  plan: ['Не удалось получить данные о запланированных операциях.', 'Сведения о будущих поступлениях и платежах сейчас недоступны.'],
  history: ['Не удалось загрузить историю платежей.', 'История операций сейчас недоступна.'],
} as const;

export type BankFailureStage = keyof typeof wordings;
export type BankFailureWording = (stage: BankFailureStage, options: readonly string[]) => Promise<number | undefined>;

export function bankFailureStage(operation: string): BankFailureStage {
  if (operation.startsWith('POST ') && operation.endsWith('/documents')) return 'draft';
  if (operation.endsWith('/counterparties')) return 'recipient';
  if (operation.endsWith('/balance')) return 'balance';
  if (operation.includes('/scheduled_')) return 'plan';
  return 'history';
}

export async function bankFailureIntroduction(stage: BankFailureStage, choose?: BankFailureWording): Promise<string> {
  const options = wordings[stage];
  try {
    const index = await choose?.(stage, options);
    if (index !== undefined && options[index]) return options[index];
  } catch {
    // A wording provider failure never prevents recovery from the bank failure.
  }
  return options[0];
}

export function createBankFailureWording(baseUrl: string, key: string, model = 'deepseek-flash', disableThinking = false): BankFailureWording {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  return async (stage, options) => {
    const reply = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(3500),
      body: JSON.stringify({
        model,
        ...(disableThinking ? { thinking: { type: 'disabled' } } : {}),
        max_tokens: 80,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'Выбери самую ясную фразу для клиента банка. Верни JSON вида {"index":0}, где index — номер фразы из массива, начиная с нуля.' },
          { role: 'user', content: JSON.stringify({ stage, options }) },
        ],
      }),
    });
    if (!reply.ok) return undefined;
    const body = await reply.json() as { choices?: { message?: { content?: string } }[] };
    const result = z.object({ index: z.number().int().min(0).max(options.length - 1) })
      .safeParse(JSON.parse(body.choices?.[0]?.message?.content ?? 'null'));
    return result.success ? result.data.index : undefined;
  };
}
