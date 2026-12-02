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

export async function sendMessage(token: string, id: string, text: string): Promise<AgentMessage> {
  return parse(
    await backendFetch(`/agent/sessions/${id}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: JSON.stringify({ text }),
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
): Promise<AgentMessage | null> {
  const res = await backendFetch(`/agent/sessions/${id}/messages?stream=1`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      ...jsonHeaders,
      accept: "text/event-stream",
    },
    body: JSON.stringify({ text }),
    signal,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? "Не удалось выполнить запрос.");
  }
  if (!res.body) {
    return sendMessage(token, id, text);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalMessage: AgentMessage | null = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      const dataLine = chunk.split("\n").find((line) => line.startsWith("data: "));
      if (!dataLine) continue;
      let event: {
        type: string;
        step?: LiveAgentStep;
        text?: string;
        blocks?: AgentUiBlock[];
        role?: string;
      };
      try {
        event = JSON.parse(dataLine.slice(6));
      } catch {
        continue;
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
  }
  return finalMessage;
}

export async function confirmSession(token: string, id: string): Promise<AgentMessage> {
  return parse(
    await backendFetch(`/agent/sessions/${id}/confirm`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: "{}",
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

export async function explainSession(token: string, id: string) {
  return parse<{
    sessionId: string;
    explain: AgentUiBlock & { type: "explain" };
    blocks?: AgentUiBlock[];
  }>(
    await backendFetch(`/agent/sessions/${id}/explain`, {
      headers: { authorization: `Bearer ${token}` },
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

export type AuditEvent = {
  id: number | string;
  action: string;
  objectType?: string | null;
  objectId?: string | null;
  result?: string | null;
  requestId?: string | null;
  createdAt?: string | null;
};

export async function fetchAudit(token: string, limit = 30) {
  return parse<AuditEvent[]>(
    await backendFetch(`/agent/audit?limit=${limit}`, {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
}
