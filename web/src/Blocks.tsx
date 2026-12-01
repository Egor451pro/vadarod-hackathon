import type { AgentUiBlock } from "@vadarod/shared";
import { formatByn } from "@vadarod/shared";

type Props = {
  blocks: AgentUiBlock[];
  onConfirm?: () => void;
  onCancel?: () => void;
  onOtp?: (code: string) => void;
};

export function Blocks({ blocks, onConfirm, onCancel, onOtp }: Props) {
  return (
    <>
      {blocks.map((b, i) => (
        <div className="block" key={`${b.type}-${i}`}>
          {b.type === "text" && <div>{b.text}</div>}

          {b.type === "operations" && (
            <>
              {b.title && <strong>{b.title}</strong>}
              <table>
                <tbody>
                  {b.items.map((it) => (
                    <tr key={it.id}>
                      <td>{it.date ?? "—"}</td>
                      <td>{it.counterparty ?? "—"}</td>
                      <td>{it.amount ? formatByn(it.amount) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {b.type === "payment_draft" && (
            <>
              <strong>Черновик платежа</strong>
              <ul>
                {Object.entries(b.requisites).map(([k, v]) => (
                  <li key={k}>
                    <span className="muted">{k}: </span>
                    {v}
                  </li>
                ))}
              </ul>
              {b.needsConfirmation && (
                <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                  {onConfirm && (
                    <button className="primary" type="button" onClick={onConfirm}>
                      Подтвердить
                    </button>
                  )}
                  {onCancel && (
                    <button className="secondary" type="button" onClick={onCancel}>
                      Отменить
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {b.type === "balance" && (
            <ul>
              {b.accounts.map((a) => (
                <li key={a.accountNumber}>
                  {a.accountNumber.slice(-8)} — {formatByn(a.balance)} {a.currency.alphaCode}
                </li>
              ))}
            </ul>
          )}

          {b.type === "forecast" && (
            <>
              <strong>Прогноз на {b.horizonDays} дн.</strong>
              <div>{formatByn(b.projectedBalance)}</div>
              <p>{b.rationale}</p>
              <div className="muted">Факты: {b.facts.join("; ") || "—"}</div>
              <div className="muted">Допущения: {b.assumptions.join("; ") || "—"}</div>
            </>
          )}

          {b.type === "confirm_prompt" && (
            <>
              <div>{b.message}</div>
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                {onConfirm && (
                  <button className="primary" type="button" onClick={onConfirm}>
                    Да, подтверждаю
                  </button>
                )}
                {onCancel && (
                  <button className="secondary" type="button" onClick={onCancel}>
                    Отменить
                  </button>
                )}
              </div>
            </>
          )}

          {b.type === "otp_prompt" && (
            <OtpBlock message={b.message} onOtp={onOtp} />
          )}

          {b.type === "explain" && (
            <>
              <strong>Почему так</strong>
              <ol>
                {b.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              <div className="muted">Факты: {b.facts.join("; ")}</div>
              <div className="muted">Допущения: {b.assumptions.join("; ")}</div>
            </>
          )}

          {b.type === "counterparties" && (
            <ul>
              {b.items.map((c) => (
                <li key={`${c.counterparty_id}-${c.account}`}>
                  {c.name} ({c.unp}) — {c.account}
                </li>
              ))}
            </ul>
          )}

          {b.type === "document" && (
            <div>
              Документ #{b.document.id} — {b.document.status.name}
            </div>
          )}
        </div>
      ))}
    </>
  );
}

function OtpBlock({
  message,
  onOtp,
}: {
  message: string;
  onOtp?: (code: string) => void;
}) {
  return (
    <div>
      <div>{message}</div>
      {onOtp && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            onOtp(String(fd.get("code") ?? ""));
          }}
          style={{ display: "flex", gap: 8, marginTop: 8 }}
        >
          <input name="code" placeholder="000000" defaultValue="000000" />
          <button className="primary" type="submit">
            Отправить
          </button>
        </form>
      )}
    </div>
  );
}
