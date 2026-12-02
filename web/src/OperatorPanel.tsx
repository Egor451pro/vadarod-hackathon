import { useState } from "react";
import { backendFetch } from "./backendFetch";

async function opFetch(path: string, token: string, init?: RequestInit) {
  const res = await backendFetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      "x-operator-token": token,
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
  return body;
}

export function OperatorPanel() {
  const [token, setToken] = useState(() => localStorage.getItem("operatorToken") ?? "");
  const [clientId, setClientId] = useState("2000000020");
  const [profile, setProfile] = useState("demo");
  const [log, setLog] = useState<string>("");
  const [busy, setBusy] = useState(false);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      localStorage.setItem("operatorToken", token);
      const result = await fn();
      setLog(`${label}\n${JSON.stringify(result, null, 2)}`);
    } catch (error) {
      setLog(`${label}\n${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="operator-panel" style={{ maxWidth: 720, margin: "2rem auto", padding: "1rem", fontFamily: "Georgia, serif" }}>
      <h1>Operator</h1>
      <p className="muted">Токен из OPERATOR_TOKEN. Не для публичного демо без секрета.</p>
      <label>
        Operator token
        <input
          value={token}
          onChange={(e) => setToken(e.target.value)}
          style={{ display: "block", width: "100%", marginTop: 4 }}
        />
      </label>
      <label style={{ display: "block", marginTop: 12 }}>
        Demo client id
        <input
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          style={{ display: "block", width: "100%", marginTop: 4 }}
        />
      </label>
      <label style={{ display: "block", marginTop: 12 }}>
        Model profile
        <input
          value={profile}
          onChange={(e) => setProfile(e.target.value)}
          style={{ display: "block", width: "100%", marginTop: 4 }}
        />
      </label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 16 }}>
        <button type="button" disabled={busy} onClick={() => void run("health", () => opFetch("/operator/health", token))}>
          Health
        </button>
        <button type="button" disabled={busy || !token} onClick={() => void run("verify", () => opFetch("/operator/audit/verify", token))}>
          Verify audit chain
        </button>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => void run("fail-next 500", () => opFetch("/operator/fail-next", token, {
            method: "POST",
            body: JSON.stringify({ status: 500, count: 1 }),
          }))}
        >
          Fail-next 500
        </button>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => void run("fail-next 502", () => opFetch("/operator/fail-next", token, {
            method: "POST",
            body: JSON.stringify({ status: 502, count: 1 }),
          }))}
        >
          Fail-next 502
        </button>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => void run("fail-next 504", () => opFetch("/operator/fail-next", token, {
            method: "POST",
            body: JSON.stringify({ status: 504, count: 1 }),
          }))}
        >
          Fail-next 504
        </button>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => void run("AI stop", () => opFetch("/operator/ai-stop", token, {
            method: "POST",
            body: JSON.stringify({ stopped: true }),
          }))}
        >
          AI stop
        </button>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => void run("AI resume", () => opFetch("/operator/ai-stop", token, {
            method: "POST",
            body: JSON.stringify({ stopped: false }),
          }))}
        >
          AI resume
        </button>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => void run("allow_public on", () => opFetch("/operator/allow-public", token, {
            method: "POST",
            body: JSON.stringify({ allowPublic: true }),
          }))}
        >
          Allow public LLM
        </button>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => void run("allow_public off", () => opFetch("/operator/allow-public", token, {
            method: "POST",
            body: JSON.stringify({ allowPublic: false }),
          }))}
        >
          Deny public LLM
        </button>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => void run("model profile", () => opFetch("/operator/model-profile", token, {
            method: "POST",
            body: JSON.stringify({ profile }),
          }))}
        >
          Set model profile
        </button>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => void run("client", () => opFetch("/operator/client", token, {
            method: "POST",
            body: JSON.stringify({ clientId: Number(clientId) || null }),
          }))}
        >
          Switch client
        </button>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => {
            if (!window.confirm("Запросить seed reset? Это отметит запрос в аудите.")) return;
            void run("seed reset", () => opFetch("/operator/seed/reset", token, { method: "POST", body: "{}" }));
          }}
        >
          Request seed reset
        </button>
        <a href="/">← Назад в Рахунак</a>
      </div>
      <pre style={{ marginTop: 24, whiteSpace: "pre-wrap", background: "#1111", padding: 12 }}>{log || "—"}</pre>
    </main>
  );
}
