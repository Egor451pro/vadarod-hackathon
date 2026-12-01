import type { AgentMessage, AgentSession, Client } from "@vadarod/shared";

const jsonHeaders = { "content-type": "application/json" };

async function parse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = res.status >= 500
      ? "Сервис временно недоступен. Попробуйте ещё раз."
      : body?.error?.message ?? "Не удалось выполнить запрос.";
    throw new Error(msg);
  }
  return body as T;
}

export async function authDemo(clientId: number): Promise<{ token: string; client: Client }> {
  return parse(
    await fetch("/auth/demo", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ clientId }),
    }),
  );
}

export async function getMe(token: string): Promise<Client> {
  return parse(
    await fetch("/me", {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
}

export async function getBalance(token: string, accountNumber: string) {
  return parse<{ accountNumber: string; balance: string; currency: { alphaCode: string } }>(
    await fetch(`/api/v1/accounts/${encodeURIComponent(accountNumber)}/balance`, {
      headers: {
        authorization: `Bearer ${token}`,
        "x-request-id": crypto.randomUUID(),
      },
    }),
  );
}

export async function createSession(token: string, signal?: AbortSignal): Promise<AgentSession> {
  return parse(
    await fetch("/agent/sessions", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: "{}",
      signal,
    }),
  );
}

export async function getSession(token: string, id: string, signal?: AbortSignal): Promise<AgentSession> {
  return parse(
    await fetch(`/agent/sessions/${id}`, {
      headers: { authorization: `Bearer ${token}` },
      signal,
    }),
  );
}

export async function sendMessage(token: string, id: string, text: string): Promise<AgentMessage> {
  return parse(
    await fetch(`/agent/sessions/${id}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: JSON.stringify({ text }),
    }),
  );
}

export async function confirmSession(token: string, id: string): Promise<AgentMessage> {
  return parse(
    await fetch(`/agent/sessions/${id}/confirm`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: "{}",
    }),
  );
}

export async function cancelSession(token: string, id: string): Promise<AgentMessage> {
  return parse(
    await fetch(`/agent/sessions/${id}/cancel`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: "{}",
    }),
  );
}

export async function listDocuments(token: string, clientId: number) {
  return parse<
    Array<{
      id: number;
      attributes: Array<{ enumName: string; value: string }>;
      status: { id: number; name: string };
      isFavorite?: boolean;
    }>
  >(
    await fetch(`/api/v1/clients/${clientId}/documents?limit=50`, {
      headers: {
        authorization: `Bearer ${token}`,
        "x-request-id": crypto.randomUUID(),
      },
    }),
  );
}

export async function sendOtp(token: string, id: string, code: string): Promise<AgentMessage> {
  return parse(
    await fetch(`/agent/sessions/${id}/otp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: JSON.stringify({ code }),
    }),
  );
}

export async function explainSession(token: string, id: string) {
  return parse<{
    sessionId: string;
    explain: {
      type: "explain";
      steps: string[];
      facts: string[];
      assumptions: string[];
    };
  }>(
    await fetch(`/agent/sessions/${id}/explain`, {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
}
