import { useEffect, useState } from "react";
import type { AgentMessage, AgentSession } from "@vadarod/shared";
import * as api from "./api";
import { Blocks } from "./Blocks";

type Props = {
  token: string;
  onClose: () => void;
};

export function ChatSheet({ token, onClose }: Props) {
  const [session, setSession] = useState<AgentSession | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await api.createSession(token);
        if (!cancelled) setSession(s);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Ошибка сессии");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function refresh(id: string) {
    const s = await api.getSession(token, id);
    setSession(s);
  }

  async function onSend(e: React.FormEvent) {
    e.preventDefault();
    if (!session || !text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.sendMessage(token, session.id, text.trim());
      setText("");
      await refresh(session.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка отправки");
    } finally {
      setBusy(false);
    }
  }

  async function onConfirm() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      await api.confirmSession(token, session.id);
      await refresh(session.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка подтверждения");
    } finally {
      setBusy(false);
    }
  }

  async function onCancel() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      await api.cancelSession(token, session.id);
      await refresh(session.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка отмены");
    } finally {
      setBusy(false);
    }
  }

  async function onOtp(code: string) {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      await api.sendOtp(token, session.id, code);
      await refresh(session.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка OTP");
    } finally {
      setBusy(false);
    }
  }

  async function onExplain() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const ex = await api.explainSession(token, session.id);
      setSession((prev) => {
        if (!prev) return prev;
        const msg: AgentMessage = {
          id: crypto.randomUUID(),
          role: "assistant",
          text: "Объяснение",
          createdAt: new Date().toISOString(),
          blocks: [ex.explain],
        };
        return { ...prev, messages: [...prev.messages, msg] };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Нет объяснения");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sheet" role="dialog" aria-label="Чат агента">
      <div className="sheet-panel">
        <div className="sheet-head">
          <strong>Ассистент</strong>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="secondary" type="button" onClick={onExplain} disabled={busy || !session}>
              Почему?
            </button>
            <button className="secondary" type="button" onClick={onClose}>
              Закрыть
            </button>
          </div>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="chat-log">
          {!session && <div className="muted">Открываем сессию…</div>}
          {session?.messages.map((m) => (
            <div key={m.id} className={`bubble ${m.role === "user" ? "user" : ""}`}>
              {m.text}
              <Blocks
                blocks={m.blocks ?? []}
                onConfirm={onConfirm}
                onCancel={onCancel}
                onOtp={onOtp}
              />
            </div>
          ))}
        </div>
        <form className="chat-input" onSubmit={onSend}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Найдите платёж Альфа… / баланс / прогноз"
            disabled={busy || !session}
          />
          <button type="submit" disabled={busy || !session}>
            →
          </button>
        </form>
      </div>
    </div>
  );
}
