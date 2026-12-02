import { backendFetch } from "./backendFetch";
import type { AccountBalance, AgentMessage, AgentSession, AgentUiBlock, BankDocument, Client, DemoFaults } from "@vadarod/shared";

const jsonHeaders = { "content-type": "application/json" };

async function parse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = res.status >= 500
      ? "Сервис временно недоступен. Попробуйте ещё раз."
      : body?.error?.message ?? "Не удалось выполнить запрос.";
    throw new Error(msg);
  }
  if (body === null || typeof body !== "object") {
    throw new Error("Сервис вернул неожиданный ответ. Попробуйте ещё раз.");
  }
  return body as T;
}

export async function authDemo(clientId: number, signal?: AbortSignal): Promise<{ token: string; client: Client }> {
  return parse(
    await backendFetch("/auth/demo", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ clientId }),
      signal,
    }),
  );
}

export async function getMe(token: string): Promise<Client> {
  return parse(
    await backendFetch("/me", {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
}

export async function getBalance(token: string, accountNumber: string, signal?: AbortSignal) {
  return parse<AccountBalance>(
    await backendFetch(`/api/v1/accounts/${encodeURIComponent(accountNumber)}/balance`, {
      signal,
      headers: {
        authorization: `Bearer ${token}`,
        "x-request-id": crypto.randomUUID(),
      },
    }),
  );
}

export async function createSession(token: string, signal?: AbortSignal): Promise<AgentSession> {
  return parse(
    await backendFetch("/agent/sessions", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: "{}",
      signal,
    }),
  );
}

export async function getSession(token: string, id: string, signal?: AbortSignal): Promise<AgentSession> {
  return parse(
    await backendFetch(`/agent/sessions/${id}`, {
      headers: { authorization: `Bearer ${token}` },
      signal,
    }),
  );
}

export type LiveAgentStep = {
  id: string;
  kind: string;
  title: string;
  summary: string;
  status: string;
  ref?: string;
  requestId?: string;
  ms?: number;
};

/** Stream agent turn (`?stream=1`); updates live steps; returns final assistant message. */
export async function sendMessageStream(
  token: string,
  id: string,
  text: string,
  onEvent: (event: { type: string; step?: LiveAgentStep; text?: string; blocks?: AgentUiBlock[] }) => void,
  signal?: AbortSignal,
): Promise<AgentMessage> {
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  const timer = window.setTimeout(() => controller.abort(), 30_000);

  try {
    const res = await backendFetch(`/agent/sessions/${id}/messages?stream=1`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        ...jsonHeaders,
        accept: "text/event-stream",
      },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    if (res.status >= 500) throw new IncompleteAgentReply();
    if (!res.ok) return await parse<AgentMessage>(res);

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const message = await res.json().catch(() => null) as AgentMessage | null;
      if (message?.role !== "assistant" || !Array.isArray(message.blocks)) throw new IncompleteAgentReply();
      return message;
    }
    if (!contentType.includes("text/event-stream") || !res.body) throw new IncompleteAgentReply();

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalMessage: AgentMessage | null = null;
    function handleChunk(chunk: string) {
      const data = chunk.split(/\r?\n/u).filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /u, "")).join("\n");
      if (!data) return;
      let event: {
        type: string;
        step?: LiveAgentStep;
        text?: string;
        blocks?: AgentUiBlock[];
        role?: string;
      };
      try {
        event = JSON.parse(data);
      } catch {
        return;
      }
      onEvent(event);
      if (event.type === "message" && event.role === "assistant") {
        finalMessage = {
          id: crypto.randomUUID(),
          role: "assistant",
          text: event.text ?? "",
          blocks: event.blocks ?? [],
          createdAt: new Date().toISOString(),
        };
      }
    }

    try {
      while (true) {
        const { done, value } = await reader.read();
        buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
        const chunks = buffer.split(/\r?\n\r?\n/u);
        buffer = chunks.pop() ?? "";
        for (const chunk of chunks) handleChunk(chunk);
        if (done) break;
      }
      if (buffer.trim()) handleChunk(buffer);
    } catch (error) {
      if (!finalMessage) throw new IncompleteAgentReply();
    } finally {
      reader.releaseLock();
    }
    if (!finalMessage) throw new IncompleteAgentReply();
    return finalMessage;
  } catch (error) {
    if (!signal?.aborted && (controller.signal.aborted || error instanceof TypeError)) throw new IncompleteAgentReply();
    throw error;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export class IncompleteAgentReply extends Error {
  constructor() {
    super("Ответ прервался. Обновите чат, чтобы проверить результат перед повторной отправкой.");
  }
}

export async function confirmSession(
  token: string,
  id: string,
  binding?: { documentId?: number; version?: number; documentHash?: string },
): Promise<AgentMessage> {
  return parse(
    await backendFetch(`/agent/sessions/${id}/confirm`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: JSON.stringify(binding ?? {}),
    }),
  );
}

export async function cancelSession(token: string, id: string): Promise<AgentMessage> {
  return parse(
    await backendFetch(`/agent/sessions/${id}/cancel`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: "{}",
    }),
  );
}

export async function listDocuments(token: string, clientId: number, signal?: AbortSignal) {
  return parse<BankDocument[]>(
    await backendFetch(`/api/v1/clients/${clientId}/documents?limit=12&sort=id_desc`, {
      signal,
      cache: "no-store",
      headers: {
        authorization: `Bearer ${token}`,
        "x-request-id": crypto.randomUUID(),
      },
    }),
  );
}

export async function sendOtp(token: string, id: string, code: string): Promise<AgentMessage> {
  return parse(
    await backendFetch(`/agent/sessions/${id}/otp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: JSON.stringify({ code }),
    }),
  );
}

export async function explainSession(token: string, id: string, signal?: AbortSignal) {
  return parse<{
    sessionId: string;
    explain: AgentUiBlock & { type: "explain" };
    blocks?: AgentUiBlock[];
  }>(
    await backendFetch(`/agent/sessions/${id}/explain`, {
      headers: { authorization: `Bearer ${token}` },
      signal,
    }),
  );
}

export async function sendUiAction(
  token: string,
  id: string,
  actionId: string,
  payload?: Record<string, unknown>,
): Promise<AgentMessage> {
  return parse(
    await backendFetch(`/agent/sessions/${id}/ui-action`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: JSON.stringify({ actionId, payload }),
    }),
  );
}

export async function getDemoFaults(token: string, id: string) {
  return parse<{ demoFaultsEnabled: boolean; demoFaults: DemoFaults }>(
    await backendFetch(`/agent/sessions/${id}/demo-faults`, {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
}

export async function putDemoFaults(token: string, id: string, demoFaults: DemoFaults) {
  return parse<{ demoFaultsEnabled: boolean; demoFaults: DemoFaults }>(
    await backendFetch(`/agent/sessions/${id}/demo-faults`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: JSON.stringify(demoFaults),
    }),
  );
}

export type AuditBankHttpCall = {
  method?: string;
  path?: string;
  status?: number;
  ms?: number;
  requestId?: string;
};

export type AuditLlmCall = {
  purpose?: string;
  provider?: string;
  model?: string;
  endpoint?: string;
  status?: number;
  ms?: number;
  promptPreview?: string;
  toolCall?: string;
};

export type AuditEventMeta = {
  intent?: string | null;
  runId?: string;
  stream?: boolean;
  via?: string;
  actionId?: string;
  userText?: string;
  durationMs?: number;
  steps?: string[];
  bankHttpCalls?: AuditBankHttpCall[];
  llmCalls?: AuditLlmCall[];
  bankFailure?: { operation?: string; statusCode?: number };
  documentId?: number | string | null;
  documentVersion?: number | null;
  documentHash?: string | null;
  pendingDocumentId?: number | string | null;
  pendingAction?: string | null;
  confirmation?: string | null;
  statusId?: number | null;
  reason?: string;
  code?: string;
  text?: string;
  [key: string]: unknown;
};

export type AuditEvent = {
  id: number | string;
  action: string;
  objectType?: string | null;
  objectId?: string | null;
  result?: string | null;
  requestId?: string | null;
  createdAt?: string | null;
  meta?: AuditEventMeta | null;
  hash?: string | null;
  prevHash?: string | null;
};

export async function fetchAudit(token: string, limit = 30, signal?: AbortSignal) {
  return parse<AuditEvent[]>(
    await backendFetch(`/agent/audit?limit=${limit}`, {
      signal,
      headers: { authorization: `Bearer ${token}` },
    }),
  );
}

export async function downloadAuditExport(token: string, signal?: AbortSignal) {
  const res = await backendFetch("/agent/audit/export", {
    signal,
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error("Не удалось скачать журнал аудита.");
  }
  const body = await res.text();
  const url = URL.createObjectURL(new Blob([body], { type: "application/x-ndjson;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `audit-export-${new Date().toISOString().slice(0, 10)}.jsonl`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
