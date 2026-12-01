import type { AccountBalance, AgentMessage, AgentSession, BankDocument, Client, DemoFaults } from "@vadarod/shared";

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
    await fetch("/auth/demo", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ clientId }),
      signal,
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

export async function getBalance(token: string, accountNumber: string, signal?: AbortSignal) {
  return parse<AccountBalance>(
    await fetch(`/api/v1/accounts/${encodeURIComponent(accountNumber)}/balance`, {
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

export async function listDocuments(token: string, clientId: number, signal?: AbortSignal) {
  return parse<BankDocument[]>(
    await fetch(`/api/v1/clients/${clientId}/documents?limit=12&sort=id_desc`, {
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

export async function sendUiAction(
  token: string,
  id: string,
  actionId: string,
  payload?: Record<string, unknown>,
): Promise<AgentMessage> {
  return parse(
    await fetch(`/agent/sessions/${id}/ui-action`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: JSON.stringify({ actionId, payload }),
    }),
  );
}

export async function getDemoFaults(token: string, id: string) {
  return parse<{ demoFaultsEnabled: boolean; demoFaults: DemoFaults }>(
    await fetch(`/agent/sessions/${id}/demo-faults`, {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
}

export async function putDemoFaults(token: string, id: string, demoFaults: DemoFaults) {
  return parse<{ demoFaultsEnabled: boolean; demoFaults: DemoFaults }>(
    await fetch(`/agent/sessions/${id}/demo-faults`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, ...jsonHeaders },
      body: JSON.stringify(demoFaults),
    }),
  );
}
