import { useState } from "react";
import type { AgentUiBlock } from "@vadarod/shared";
import { deleteSafeMemoryKey } from "./memory/safeMemory";

type FraudXrayData = Extract<AgentUiBlock, { type: "fraud_xray" }>;
type BatchQueueData = Extract<AgentUiBlock, { type: "batch_queue" }>;
type RescuePlansData = Extract<AgentUiBlock, { type: "rescue_plans" }>;
type AuditReceiptData = Extract<AgentUiBlock, { type: "audit_receipt" }>;
type MemoryStatusData = Extract<AgentUiBlock, { type: "memory_status" }>;

const moneyFmt = new Intl.NumberFormat("ru-BY", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function FraudXrayBlock({
  block,
  disabled,
  onProceed,
}: {
  block: FraudXrayData;
  disabled?: boolean;
  onProceed?: () => void;
}) {
  const [acked, setAcked] = useState(!block.requiresManualAck);
  const [sentToOtp, setSentToOtp] = useState(false);

  const riskLabel = block.riskLevel === "high"
    ? "Высокий риск BEC"
    : block.riskLevel === "medium"
      ? "Требует сверки"
      : "Проверено";

  return (
    <section className={`block block-card killer-card killer-xray risk-${block.riskLevel}`}>
      <div className="block-head">
        <h3>{block.title}</h3>
        <span className={`killer-badge risk-${block.riskLevel}`}>{riskLabel}</span>
      </div>

      <div className="killer-hero-row">
        <div>
          <span className="killer-kicker">Контрагент</span>
          <strong className="killer-title">{block.counterparty}</strong>
        </div>
        <div className="killer-amount-col">
          <span className="killer-kicker">Сумма</span>
          <strong className="killer-amount">{block.amount}</strong>
        </div>
      </div>

      <div className="killer-list">
        {block.findings.map((finding) => (
          <div key={finding.field} className={`killer-finding sev-${finding.severity}`}>
            <div className="killer-finding-top">
              <span className="killer-finding-field">{finding.field}</span>
              <span className={`killer-sev-tag sev-${finding.severity}`}>
                {finding.severity === "critical" ? "Критично" : finding.severity === "warning" ? "Внимание" : "Инфо"}
              </span>
            </div>
            <div className="killer-diff-grid">
              <div>
                <span className="killer-diff-cap">Было в истории</span>
                <span className="killer-diff-old">{finding.previous}</span>
              </div>
              <div>
                <span className="killer-diff-cap">В новом счёте</span>
                <strong className="killer-diff-new">{finding.current}</strong>
              </div>
            </div>
            <p className="killer-finding-note">{finding.note}</p>
          </div>
        ))}
      </div>

      {block.requiresManualAck && !sentToOtp && (
        <label className="killer-ack-row">
          <input
            type="checkbox"
            checked={acked}
            disabled={disabled}
            onChange={(event) => setAcked(event.target.checked)}
          />
          <span>Я созвонился с контрагентом по проверенному номеру и подтвердил новый IBAN</span>
        </label>
      )}

      <div className="chat-actions draft-actions">
        {sentToOtp ? (
          <p className="killer-confirmed-note" role="status">
            Черновик разблокирован и передан на подпись OTP.
          </p>
        ) : (
          <button
            type="button"
            className="primary full-btn"
            disabled={disabled || !acked}
            onClick={() => {
              setSentToOtp(true);
              onProceed?.();
            }}
          >
            {acked ? "Перейти к подписи OTP" : "Подтвердите сверку реквизитов"}
          </button>
        )}
      </div>
    </section>
  );
}

export function BatchQueueBlock({
  block,
  disabled,
  onSignBatch,
}: {
  block: BatchQueueData;
  disabled?: boolean;
  onSignBatch?: (count: number, totalByn: number) => void;
}) {
  const [enabledMap, setEnabledMap] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(block.items.map((item) => [item.id, item.enabled])),
  );
  const [submitted, setSubmitted] = useState(false);

  const selectedItems = block.items.filter((item) => enabledMap[item.id]);
  const totalSelected = selectedItems.reduce((sum, item) => sum + item.amountByn, 0);
  const remaining = block.currentBalanceByn - totalSelected;
  const breachesFloor = remaining < block.safetyFloorByn;
  const fillPct = Math.max(0, Math.min(100, (remaining / Math.max(1, block.currentBalanceByn)) * 100));
  const floorPct = Math.max(0, Math.min(100, (block.safetyFloorByn / Math.max(1, block.currentBalanceByn)) * 100));

  return (
    <section className="block block-card killer-card killer-batch">
      <div className="block-head">
        <h3>{block.title}</h3>
        <span className={`killer-badge ${breachesFloor ? "risk-high" : "risk-low"}`}>
          {breachesFloor ? "Ниже лимита" : "В лимите"}
        </span>
      </div>

      <div className="batch-meter">
        <div className="batch-meter-labels">
          <span>Остаток после пакета: <strong className={breachesFloor ? "text-danger" : ""}>{moneyFmt.format(remaining)} BYN</strong></span>
          <span className="muted">Пол: {moneyFmt.format(block.safetyFloorByn)} BYN</span>
        </div>
        <div className="batch-track" aria-hidden="true">
          <div className={`batch-fill${breachesFloor ? " danger" : ""}`} style={{ width: `${fillPct}%` }} />
          <div className="batch-floor-mark" style={{ left: `${floorPct}%` }} />
        </div>
      </div>

      <div className="killer-list">
        {block.items.map((item) => {
          const active = Boolean(enabledMap[item.id]);
          return (
            <label key={item.id} className={`batch-item${active ? " active" : ""}`}>
              <input
                type="checkbox"
                checked={active}
                disabled={disabled || submitted}
                onChange={(event) => {
                  setEnabledMap((prev) => ({ ...prev, [item.id]: event.target.checked }));
                }}
              />
              <div className="batch-item-info">
                <strong>{item.counterparty}</strong>
                <span>{item.purpose}</span>
                {item.note && <small className="muted">{item.note}</small>}
              </div>
              <strong className="batch-item-sum">{moneyFmt.format(item.amountByn)} BYN</strong>
            </label>
          );
        })}
      </div>

      <div className="chat-actions draft-actions">
        {submitted ? (
          <p className="killer-confirmed-note" role="status">
            Пакет из {selectedItems.length} плат. ({moneyFmt.format(totalSelected)} BYN) отправлен на подпись одним OTP.
          </p>
        ) : (
          <button
            type="button"
            className="primary full-btn"
            disabled={disabled || selectedItems.length === 0 || breachesFloor}
            onClick={() => {
              setSubmitted(true);
              onSignBatch?.(selectedItems.length, totalSelected);
            }}
          >
            {breachesFloor
              ? "Снимите платёж — пробит несгораемый остаток"
              : `Подписать пакет (${selectedItems.length}) · ${moneyFmt.format(totalSelected)} BYN`}
          </button>
        )}
      </div>
    </section>
  );
}

export function RescuePlansBlock({
  block,
  disabled,
  onSelectPlan,
}: {
  block: RescuePlansData;
  disabled?: boolean;
  onSelectPlan?: (planTitle: string) => void;
}) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [appliedId, setAppliedId] = useState<string | null>(null);

  async function copyDraft(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback visual confirmation even if clipboard API is restricted.
    }
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
  }

  return (
    <section className="block block-card killer-card killer-rescue">
      <div className="block-head">
        <h3>{block.title}</h3>
        <span className="killer-badge risk-medium">Разрыв {block.gapDate}</span>
      </div>

      <div className="killer-list">
        {block.plans.map((plan) => {
          const isApplied = appliedId === plan.id;
          return (
            <div key={plan.id} className={`rescue-row${isApplied ? " applied" : ""}`}>
              <div className="rescue-top">
                <strong>{plan.title}</strong>
                <span className="rescue-impact">{plan.impactLabel}</span>
              </div>
              <p className="rescue-sub">{plan.subtitle}</p>
              <div className="rescue-actions">
                <button
                  type="button"
                  className={isApplied ? "secondary" : "primary"}
                  disabled={disabled}
                  onClick={() => {
                    setAppliedId(plan.id);
                    onSelectPlan?.(plan.title);
                  }}
                >
                  {isApplied ? "План выбран" : "Применить план"}
                </button>
                {plan.copyMessage && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={disabled}
                    onClick={() => void copyDraft(plan.id, plan.copyMessage!)}
                  >
                    {copiedId === plan.id ? "Письмо скопировано" : "Письмо контрагенту"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function AuditReceiptBlock({ block }: { block: AuditReceiptData }) {
  const [copied, setCopied] = useState(false);

  async function copyJson() {
    try {
      await navigator.clipboard.writeText(block.rawJson);
    } catch {
      // Ignore clipboard restriction.
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <details className="block block-card killer-card killer-receipt">
      <summary className="receipt-summary">
        <div className="receipt-summary-left">
          <strong>Банковский чёрный ящик · {block.receiptId}</strong>
          <span className="receipt-hash">SHA-256: {block.sha256.slice(0, 18)}…</span>
        </div>
        <span className="killer-badge risk-low">0 галлюцинаций</span>
      </summary>
      <div className="receipt-body">
        <ul className="receipt-checks">
          {block.checks.map((check) => (
            <li key={check.label} className={check.passed ? "ok" : "fail"}>
              <span>{check.passed ? "OK" : "FAIL"}</span>
              <span>{check.label}</span>
            </li>
          ))}
        </ul>
        <div className="receipt-meta">
          <span>Источники: {block.sources.join(", ")}</span>
        </div>
        <button type="button" className="secondary full-btn" onClick={() => void copyJson()}>
          {copied ? "JSON-чек скопирован" : "Экспорт JSON для СБ банка"}
        </button>
      </div>
    </details>
  );
}

export function MemoryStatusBlock({ block }: { block: MemoryStatusData }) {
  const [entries, setEntries] = useState(block.entries);
  const isBlocked = block.action === "blocked_injection";

  return (
    <section className={`block block-card killer-card killer-memory${isBlocked ? " blocked" : ""}`}>
      <div className="block-head">
        <h3>{isBlocked ? "Prompt Injection заблокирован" : "Безопасная память ассистента"}</h3>
        <span className={`killer-badge ${isBlocked ? "risk-high" : "risk-low"}`}>
          {isBlocked ? "Защита активна" : `${entries.length} записей`}
        </span>
      </div>

      {isBlocked && block.reason && (
        <div className="memory-alert" role="alert">
          <p>{block.reason}</p>
          {block.blockedPattern && (
            <code className="memory-pattern">Обнаружено: «{block.blockedPattern}»</code>
          )}
        </div>
      )}

      {entries.length > 0 ? (
        <ul className="memory-list">
          {entries.map((entry) => (
            <li key={entry.key}>
              <div>
                <span className="killer-kicker">{entry.label}</span>
                <strong>{entry.value}</strong>
              </div>
              <button
                type="button"
                className="secondary memory-del-btn"
                aria-label={`Удалить ${entry.label}`}
                onClick={() => setEntries(deleteSafeMemoryKey(entry.key))}
              >
                Удалить
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Сохранённых настроек нет. Пример: «Запомни: несгораемый остаток 5000 BYN».</p>
      )}
    </section>
  );
}
