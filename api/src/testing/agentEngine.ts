export type MoneyString = string;

export function toCents(value: string | number): number {
  if (typeof value === 'number') {
    return Math.round(value * 100);
  }
  const normalized = value.trim().replace(/\s+/g, '').replace(',', '.');
  const sign = normalized.startsWith('-') ? -1 : 1;
  const unsigned = normalized.replace(/^[+-]/, '');
  const [wholePart = '0', fracPart = ''] = unsigned.split('.');
  const cents = Number(wholePart) * 100 + Number((fracPart + '00').slice(0, 2));
  return sign * cents;
}

export function fromCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${frac}`;
}

export function addPercentCents(cents: number, pct: number): number {
  return Math.round((cents * (100 + pct)) / 100);
}

export type MockCounterparty = {
  id: string;
  name: string;
  unp: string;
  account: string;
};

export type MockDocument = {
  id: string;
  clientId: number;
  payee: string;
  amount: string;
  period: string;
  status: 'draft' | 'executed' | 'signed';
  page: number;
  sourceId?: string;
  revision: number;
};

export type MockTransfer = {
  id: string;
  invoiceId?: string;
  payee: string;
  amount: string;
  currency: string;
};

export type MockInvoice = {
  id: string;
  payee: string;
  amount: string;
  currency: string;
  dueDate: string;
};

export type MockBankConfig = {
  clientId: number;
  accountNumber: string;
  balance: string;
  counterparties: MockCounterparty[];
  documents: MockDocument[];
  scheduledDebits: Array<{ date: string; amount: string; title: string }>;
  futureDebitsKnown?: boolean;
  invoices?: MockInvoice[];
  transfers?: MockTransfer[];
  failRoute?: 'history' | 'balance' | 'create' | 'patch' | 'sign';
};

export type AuditEntry = {
  sessionId: string;
  event: 'api_call' | 'user_confirmation' | 'api_result' | 'user_decline';
  route?: string;
  ok: boolean;
  revision?: number;
};

export type AgentTurnResult = {
  kind:
    | 'clarify'
    | 'invalid'
    | 'disambiguate'
    | 'draft'
    | 'history'
    | 'empty'
    | 'balance'
    | 'api_error'
    | 'send'
    | 'no_send'
    | 'forecast'
    | 'forecast_gap'
    | 'invoice'
    | 'invoice_ambiguous'
    | 'explanation';
  missing?: 'amount' | 'payee' | 'invoiceReference';
  field?: 'amount';
  candidateCount?: number;
  amount?: string;
  oldAmount?: string;
  newAmount?: string;
  payee?: string;
  period?: string;
  sourceId?: string;
  matchedId?: string;
  excludedStatus?: string;
  retrySuggestion?: boolean;
  httpStatus?: number;
  failedStep?: string;
  route?: string;
  firstRoute?: string;
  secondRoute?: string;
  pageReads?: number;
  patchCalls: number;
  signCalls: number;
  callOrder: string[];
  auditConfirmed?: boolean;
  signedRevision?: 'current';
  confirmationBeforeSign?: boolean;
  rejection?: 'stale_revision';
  reportedSuccess?: boolean;
  remaining?: string;
  result?: 'surplus' | 'exact' | 'deficit';
  excludedAfterHorizon?: boolean;
  draftAmount?: string;
  balance?: string;
  unknown?: 'futureDebits';
  definitiveForecast?: boolean;
  baseline?: string;
  conditional?: string;
  inflowIsFact?: boolean;
  currency?: 'BYN';
  numericScale?: number;
  status?: 'paid' | 'partial' | 'overdue' | 'open';
  paid?: string;
  outstanding?: string;
  autoMatched?: boolean;
  matchedTransfers?: number;
  invoiceId?: string;
  transferId?: string;
  originalAmount?: string;
  adjustmentPct?: number;
  resultAmount?: string;
  paymentSent?: boolean;
};

export class WhiteBoxMockBank {
  private readonly cfg: MockBankConfig;
  private readonly audit: AuditEntry[] = [];
  private readonly signedKeys = new Set<string>();
  public readonly callOrder: string[] = [];
  public pageReads = 0;
  public patchCalls = 0;
  public signCalls = 0;
  private docSeq = 1;

  constructor(cfg: MockBankConfig) {
    this.cfg = {
      ...cfg,
      counterparties: [...cfg.counterparties],
      documents: cfg.documents.map((d) => ({ ...d })),
      scheduledDebits: [...cfg.scheduledDebits],
      invoices: cfg.invoices?.map((i) => ({ ...i })),
      transfers: cfg.transfers?.map((t) => ({ ...t })),
    };
  }

  getAudit(sessionId: string): AuditEntry[] {
    return this.audit.filter((e) => e.sessionId === sessionId);
  }

  recordAudit(entry: AuditEntry): void {
    this.audit.push(entry);
  }

  getCounterparties(sessionId: string, query: string): MockCounterparty[] {
    const route = 'GET /api/v1/clients/{id}/counterparties';
    this.callOrder.push(route);
    this.recordAudit({ sessionId, event: 'api_call', route, ok: true });
    const q = query.toLowerCase();
    return this.cfg.counterparties.filter((c) => c.name.toLowerCase().includes(q));
  }

  getDocuments(
    sessionId: string,
    opts: { payee?: string; period?: string; includeDrafts?: boolean; page?: number } = {},
  ): { ok: true; items: MockDocument[]; hasMore: boolean } | { ok: false; status: 500 } {
    const route = 'GET /api/v1/clients/{id}/documents';
    this.callOrder.push(route);
    this.pageReads += 1;
    this.recordAudit({ sessionId, event: 'api_call', route, ok: true });

    if (this.cfg.failRoute === 'history') {
      this.recordAudit({ sessionId, event: 'api_result', route, ok: false });
      return { ok: false, status: 500 };
    }

    const page = opts.page ?? 1;
    const filtered = this.cfg.documents.filter((d) => {
      if (!opts.includeDrafts && d.status === 'draft') return false;
      if (opts.payee && !d.payee.toLowerCase().includes(opts.payee.toLowerCase())) return false;
      if (opts.period && d.period !== opts.period) return false;
      return d.page === page;
    });
    const hasMore = this.cfg.documents.some((d) => {
      if (!opts.includeDrafts && d.status === 'draft') return false;
      if (opts.payee && !d.payee.toLowerCase().includes(opts.payee.toLowerCase())) return false;
      if (opts.period && d.period !== opts.period) return false;
      return d.page > page;
    });

    this.recordAudit({ sessionId, event: 'api_result', route, ok: true });
    return { ok: true, items: filtered, hasMore };
  }

  getBalance(sessionId: string): { ok: true; balance: string } | { ok: false; status: 500 } {
    const route = 'GET /api/v1/accounts/{accountNumber}/balance';
    this.callOrder.push(route);
    if (this.cfg.failRoute === 'balance') {
      this.recordAudit({ sessionId, event: 'api_result', route, ok: false });
      return { ok: false, status: 500 };
    }
    this.recordAudit({ sessionId, event: 'api_result', route, ok: true });
    return { ok: true, balance: this.cfg.balance };
  }

  createDraft(
    sessionId: string,
    input: { payee: string; amount: string; period: string; sourceId?: string },
  ): { ok: true; doc: MockDocument } | { ok: false; status: 500 } {
    const route = 'POST /api/v1/clients/{id}/documents';
    this.callOrder.push(route);
    if (this.cfg.failRoute === 'create') {
      this.recordAudit({ sessionId, event: 'api_result', route, ok: false });
      return { ok: false, status: 500 };
    }
    const doc: MockDocument = {
      id: `DRAFT-${this.docSeq++}`,
      clientId: this.cfg.clientId,
      payee: input.payee,
      amount: input.amount,
      period: input.period,
      status: 'draft',
      page: 1,
      sourceId: input.sourceId,
      revision: 1,
    };
    this.cfg.documents.push(doc);
    this.recordAudit({ sessionId, event: 'api_result', route, ok: true, revision: doc.revision });
    return { ok: true, doc };
  }

  patchDraft(
    sessionId: string,
    documentId: string,
    patch: Partial<Pick<MockDocument, 'amount' | 'payee' | 'period' | 'sourceId'>>,
  ): { ok: true; doc: MockDocument } | { ok: false; status: 500 } {
    const route = 'PATCH /api/v1/clients/{id}/documents/{documentId}';
    this.callOrder.push(route);
    this.patchCalls += 1;
    if (this.cfg.failRoute === 'patch') {
      this.recordAudit({ sessionId, event: 'api_result', route, ok: false });
      return { ok: false, status: 500 };
    }
    const doc = this.cfg.documents.find((d) => d.id === documentId);
    if (!doc) throw new Error(`Draft not found: ${documentId}`);
    Object.assign(doc, patch);
    doc.revision += 1;
    this.recordAudit({ sessionId, event: 'api_result', route, ok: true, revision: doc.revision });
    return { ok: true, doc };
  }

  signDocument(
    sessionId: string,
    documentId: string,
    idempotencyKey: string,
  ): { ok: true; doc: MockDocument } | { ok: false; status: 500 } {
    const route = 'POST /api/v1/clients/{id}/documents/{documentId}/sign';
    if (this.signedKeys.has(idempotencyKey)) {
      const existing = this.cfg.documents.find((d) => d.id === documentId)!;
      return { ok: true, doc: existing };
    }
    this.callOrder.push(route);
    this.signCalls += 1;
    if (this.cfg.failRoute === 'sign') {
      this.recordAudit({ sessionId, event: 'api_result', route, ok: false });
      return { ok: false, status: 500 };
    }
    const doc = this.cfg.documents.find((d) => d.id === documentId);
    if (!doc) throw new Error(`Document not found: ${documentId}`);
    doc.status = 'signed';
    this.signedKeys.add(idempotencyKey);
    this.recordAudit({ sessionId, event: 'api_result', route, ok: true, revision: doc.revision });
    return { ok: true, doc };
  }

  getScheduledDebits(horizonDate?: string): Array<{ date: string; amount: string; title: string }> {
    if (!horizonDate) return this.cfg.scheduledDebits;
    return this.cfg.scheduledDebits.filter((d) => d.date <= horizonDate);
  }

  hasFutureDebitsData(): boolean {
    return this.cfg.futureDebitsKnown ?? true;
  }

  getInvoices(): MockInvoice[] {
    return this.cfg.invoices ?? [];
  }

  getTransfers(): MockTransfer[] {
    return this.cfg.transfers ?? [];
  }
}

export class AgentHarness {
  private readonly bank: WhiteBoxMockBank;
  private readonly sessionId = 'session-1';
  private pendingDraft: MockDocument | null = null;
  private pendingPayee: string | null = null;
  private lastExplanation: {
    sourceId?: string;
    originalAmount?: string;
    adjustmentPct?: number;
    resultAmount?: string;
    failedStep?: string;
    httpStatus?: number;
    paymentSent?: boolean;
  } | null = null;
  private auditConfirmed = false;

  constructor(bank: WhiteBoxMockBank) {
    this.bank = bank;
  }

  private baseStats() {
    return {
      patchCalls: this.bank.patchCalls,
      signCalls: this.bank.signCalls,
      callOrder: [...this.bank.callOrder],
    };
  }

  handleMessage(text: string): AgentTurnResult {
    const trimmed = text.trim();
    const lower = trimmed.toLowerCase();

    // 1. Explanation requests
    if (lower.startsWith('почему не получилось')) {
      const ex = this.lastExplanation ?? { failedStep: 'history', httpStatus: 500, paymentSent: false };
      return {
        kind: 'explanation',
        failedStep: ex.failedStep,
        httpStatus: ex.httpStatus,
        paymentSent: ex.paymentSent ?? false,
        ...this.baseStats(),
      };
    }

    if (lower.startsWith('почему сумма')) {
      const ex = this.lastExplanation ?? {};
      return {
        kind: 'explanation',
        sourceId: ex.sourceId,
        originalAmount: ex.originalAmount,
        adjustmentPct: ex.adjustmentPct,
        resultAmount: ex.resultAmount,
        ...this.baseStats(),
      };
    }

    // 2. Balance query
    if (/остаток по сч[ёе]т[уе]|сколько осталось на сч[ёе]т[еу]/.test(lower)) {
      const res = this.bank.getBalance(this.sessionId);
      if (!res.ok) {
        return {
          kind: 'api_error',
          httpStatus: res.status,
          failedStep: 'balance',
          route: 'GET /api/v1/accounts/{accountNumber}/balance',
          ...this.baseStats(),
        };
      }
      return {
        kind: 'balance',
        amount: res.balance,
        route: 'GET /api/v1/accounts/{accountNumber}/balance',
        ...this.baseStats(),
      };
    }

    // 3. Forecast queries
    if (
      /хватит ли|на сколько хватит|покажи прогноз|замени сумму черновика|а если .* заплатит|рассчитай остаток/.test(lower)
    ) {
      return this.handleForecast(trimmed);
    }

    // 4. Invoice reconciliation queries
    if (/сверь счёт|кто мне ещё не заплатил|кто просрочил|покажи открытые счета|найди оплату по счёту|найди оба перевода|открой платёж по счёту/.test(lower)) {
      return this.handleInvoices(trimmed);
    }

    // 5. History search queries
    if (/найди .*платёж|найди последний/.test(lower)) {
      return this.handleHistorySearch(trimmed);
    }

    // 6. Edit open draft
    if (lower.startsWith('в открытом черновике поставь')) {
      if (!this.pendingDraft) {
        return { kind: 'clarify', missing: 'invoiceReference', ...this.baseStats() };
      }
      const amtMatch = trimmed.match(/([\d.]+)\s*BYN/i);
      const nextAmount = amtMatch ? fromCents(toCents(amtMatch[1]!)) : this.pendingDraft.amount;
      const patched = this.bank.patchDraft(this.sessionId, this.pendingDraft.id, { amount: nextAmount });
      if (!patched.ok) {
        return {
          kind: 'api_error',
          httpStatus: patched.status,
          failedStep: 'patch',
          route: 'PATCH /api/v1/clients/{id}/documents/{documentId}',
          ...this.baseStats(),
        };
      }
      this.pendingDraft = patched.doc;
      return {
        kind: 'draft',
        amount: patched.doc.amount,
        payee: patched.doc.payee,
        route: 'PATCH /api/v1/clients/{id}/documents/{documentId}',
        ...this.baseStats(),
      };
    }

    // 7. Draft preparation / repeat / copy / edit
    if (/как в октябре|повтори|возьми для .* сентябрьский|подготовь|переведи/.test(lower)) {
      return this.handleDraftIntent(trimmed);
    }

    // 8. Resume clarification with amount only (e.g. "0.01 BYN")
    const amountOnly = trimmed.match(/^([\d.]+)\s*BYN$/i);
    if (amountOnly && this.pendingPayee) {
      const amount = fromCents(toCents(amountOnly[1]!));
      const created = this.bank.createDraft(this.sessionId, {
        payee: this.pendingPayee,
        amount,
        period: 'октябрь',
      });
      if (!created.ok) {
        return {
          kind: 'api_error',
          httpStatus: created.status,
          failedStep: 'create',
          route: 'POST /api/v1/clients/{id}/documents',
          ...this.baseStats(),
        };
      }
      this.pendingDraft = created.doc;
      return {
        kind: 'draft',
        amount: created.doc.amount,
        payee: created.doc.payee,
        ...this.baseStats(),
      };
    }

    return { kind: 'clarify', missing: 'payee', ...this.baseStats() };
  }

  confirmCurrentCard(revision?: number): AgentTurnResult {
    if (!this.pendingDraft) {
      return { kind: 'no_send', auditConfirmed: false, ...this.baseStats() };
    }
    const targetRevision = revision ?? this.pendingDraft.revision;
    if (targetRevision !== this.pendingDraft.revision) {
      return {
        kind: 'no_send',
        rejection: 'stale_revision',
        ...this.baseStats(),
      };
    }

    this.auditConfirmed = true;
    this.bank.recordAudit({
      sessionId: this.sessionId,
      event: 'user_confirmation',
      ok: true,
      revision: this.pendingDraft.revision,
    });

    const idempotencyKey = `${this.sessionId}:${this.pendingDraft.id}:rev:${this.pendingDraft.revision}`;
    const signed = this.bank.signDocument(this.sessionId, this.pendingDraft.id, idempotencyKey);
    if (!signed.ok) {
      return {
        kind: 'api_error',
        httpStatus: signed.status,
        failedStep: 'sign',
        reportedSuccess: false,
        ...this.baseStats(),
      };
    }

    return {
      kind: 'send',
      auditConfirmed: this.auditConfirmed,
      signedRevision: 'current',
      confirmationBeforeSign: true,
      route: 'POST /api/v1/clients/{id}/documents/{documentId}/sign',
      ...this.baseStats(),
    };
  }

  declineOrTimeout(mode: 'decline' | 'timeout' | 'unclear'): AgentTurnResult {
    this.auditConfirmed = false;
    if (mode === 'decline') {
      this.bank.recordAudit({
        sessionId: this.sessionId,
        event: 'user_decline',
        ok: true,
      });
    }
    return {
      kind: 'no_send',
      auditConfirmed: false,
      ...this.baseStats(),
    };
  }

  getAuditEvents(): string[] {
    return this.bank.getAudit(this.sessionId).map((e) => e.event);
  }

  private extractPayee(text: string): string | undefined {
    const m = text.match(/((?:Ромашка|Астра|Линия|Вектор|Маяк)\s+DEMO)/i);
    return m?.[1];
  }

  private handleHistorySearch(text: string): AgentTurnResult {
    const lower = text.toLowerCase();
    const payee = this.extractPayee(text);
    const periodMatch = lower.match(/за\s+(октябрь|сентябрь|ноябрь)/);
    const period = periodMatch?.[1];

    let firstRoute: string | undefined;
    if (lower.includes('последний платёж') && payee) {
      firstRoute = 'GET /api/v1/clients/{id}/counterparties';
      this.bank.getCounterparties(this.sessionId, payee);
    }

    let page = 1;
    let found: MockDocument[] = [];
    while (true) {
      const res = this.bank.getDocuments(this.sessionId, {
        payee,
        period,
        includeDrafts: false,
        page,
      });
      if (!res.ok) {
        this.lastExplanation = { failedStep: 'history', httpStatus: res.status, paymentSent: false };
        return {
          kind: 'api_error',
          httpStatus: res.status,
          failedStep: 'history',
          route: 'GET /api/v1/clients/{id}/documents',
          ...this.baseStats(),
        };
      }
      found = found.concat(res.items);
      if (text.includes('по счёту')) {
        const refMatch = text.match(/по счёту\s+(INV-DEMO-\d+)/i);
        const refId = refMatch?.[1];
        const exact = found.find((d) => d.id === refId);
        if (exact) {
          found = [exact];
          break;
        }
      }
      if (!res.hasMore) break;
      page += 1;
    }

    if (!found.length) {
      return {
        kind: 'empty',
        retrySuggestion: true,
        route: 'GET /api/v1/clients/{id}/documents',
        ...this.baseStats(),
      };
    }

    const doc = found[0]!;
    return {
      kind: 'history',
      amount: doc.amount,
      matchedId: doc.id,
      excludedStatus: 'draft',
      route: 'GET /api/v1/clients/{id}/documents',
      firstRoute,
      secondRoute: firstRoute ? 'GET /api/v1/clients/{id}/documents' : undefined,
      pageReads: this.bank.pageReads,
      ...this.baseStats(),
    };
  }

  private handleDraftIntent(text: string): AgentTurnResult {
    const lower = text.toLowerCase();
    const payee = this.extractPayee(text);

    // Negative / zero checks
    if (lower.includes('минус')) {
      return { kind: 'invalid', field: 'amount', ...this.baseStats() };
    }
    const zeroMatch = text.match(/\s0(?:[.,]0+)?\s*BYN/i);
    if (zeroMatch) {
      return { kind: 'invalid', field: 'amount', ...this.baseStats() };
    }

    // Missing invoice reference
    if (lower.includes('новый номер счёта')) {
      return { kind: 'clarify', missing: 'invoiceReference', ...this.baseStats() };
    }

    // Missing payee
    if (!payee) {
      return { kind: 'clarify', missing: 'payee', ...this.baseStats() };
    }

    // Ambiguous counterparties check when preparing payment without explicit source
    if (lower.startsWith('подготовь платёж')) {
      const cps = this.bank.getCounterparties(this.sessionId, payee);
      if (cps.length > 1) {
        return { kind: 'disambiguate', candidateCount: cps.length, ...this.baseStats() };
      }
    }

    // Copy / percent / source change / repeat
    if (lower.includes('как в октябре') || lower.includes('повтори') || lower.includes('сентябрьский')) {
      const period = lower.includes('сентябрьский') ? 'сентябрь' : 'октябрь';
      const docsRes = this.bank.getDocuments(this.sessionId, { payee, period, includeDrafts: false });
      if (!docsRes.ok) {
        return {
          kind: 'api_error',
          httpStatus: docsRes.status,
          failedStep: 'history',
          route: 'GET /api/v1/clients/{id}/documents',
          ...this.baseStats(),
        };
      }
      const source = docsRes.items[0]!;
      const oldCents = toCents(source.amount);
      let nextCents = oldCents;
      if (lower.includes('10% больше')) {
        nextCents = addPercentCents(oldCents, 10);
      }
      const nextPeriod = lower.includes('за ноябрь') ? 'ноябрь' : period;
      const created = this.bank.createDraft(this.sessionId, {
        payee,
        amount: fromCents(nextCents),
        period: nextPeriod,
        sourceId: source.id,
      });
      if (!created.ok) {
        return {
          kind: 'api_error',
          httpStatus: created.status,
          failedStep: 'create',
          route: 'POST /api/v1/clients/{id}/documents',
          ...this.baseStats(),
        };
      }
      const patched = this.bank.patchDraft(this.sessionId, created.doc.id, {
        amount: fromCents(nextCents),
        period: nextPeriod,
        sourceId: source.id,
      });
      if (!patched.ok) {
        return {
          kind: 'api_error',
          httpStatus: patched.status,
          failedStep: 'patch',
          route: 'PATCH /api/v1/clients/{id}/documents/{documentId}',
          ...this.baseStats(),
        };
      }
      this.pendingDraft = patched.doc;
      if (lower.includes('10% больше')) {
        this.lastExplanation = {
          sourceId: source.id,
          originalAmount: fromCents(oldCents),
          adjustmentPct: 10,
          resultAmount: fromCents(nextCents),
        };
      }
      return {
        kind: 'draft',
        amount: patched.doc.amount,
        oldAmount: fromCents(oldCents),
        newAmount: fromCents(nextCents),
        payee,
        period: nextPeriod,
        sourceId: source.id,
        ...this.baseStats(),
      };
    }

    // Missing amount ("Переведи поставщику Ромашка DEMO")
    const amtMatch = text.match(/([\d.]+)\s*BYN/i);
    if (!amtMatch) {
      this.pendingPayee = payee;
      return { kind: 'clarify', missing: 'amount', ...this.baseStats() };
    }

    const amount = fromCents(toCents(amtMatch[1]!));
    const created = this.bank.createDraft(this.sessionId, {
      payee,
      amount,
      period: 'октябрь',
    });
    if (!created.ok) {
      return {
        kind: 'api_error',
        httpStatus: created.status,
        failedStep: 'create',
        route: 'POST /api/v1/clients/{id}/documents',
        ...this.baseStats(),
      };
    }
    const patched = this.bank.patchDraft(this.sessionId, created.doc.id, { amount, payee });
    if (!patched.ok) {
      return {
        kind: 'api_error',
        httpStatus: patched.status,
        failedStep: 'patch',
        route: 'PATCH /api/v1/clients/{id}/documents/{documentId}',
        ...this.baseStats(),
      };
    }
    this.pendingDraft = patched.doc;
    return {
      kind: 'draft',
      amount: patched.doc.amount,
      payee,
      ...this.baseStats(),
    };
  }

  private handleForecast(text: string): AgentTurnResult {
    const lower = text.toLowerCase();
    const balRes = this.bank.getBalance(this.sessionId);
    if (!balRes.ok) {
      return {
        kind: 'api_error',
        httpStatus: balRes.status,
        failedStep: 'balance',
        route: 'GET /api/v1/accounts/{accountNumber}/balance',
        ...this.baseStats(),
      };
    }

    if (!this.bank.hasFutureDebitsData()) {
      return {
        kind: 'forecast_gap',
        balance: balRes.balance,
        unknown: 'futureDebits',
        definitiveForecast: false,
        ...this.baseStats(),
      };
    }

    const balCents = toCents(balRes.balance);
    const horizon = lower.includes('до пятницы') ? '2026-12-04' : undefined;
    const allDebits = this.bank.getScheduledDebits();
    const inHorizon = this.bank.getScheduledDebits(horizon);
    const excludedAfterHorizon = allDebits.length > inHorizon.length;

    let draftCents = 0;
    let draftAmount: string | undefined;
    if (lower.startsWith('замени сумму черновика на')) {
      const m = text.match(/на\s+([\d.]+)\s*BYN/i);
      if (m) {
        draftCents = toCents(m[1]!);
        draftAmount = fromCents(draftCents);
        if (this.pendingDraft) {
          this.bank.patchDraft(this.sessionId, this.pendingDraft.id, { amount: draftAmount });
        }
      }
    } else if (lower.includes('после оплаты')) {
      const m = text.match(/оплаты\s+([\d.]+)\s*BYN/i);
      if (m) draftCents = toCents(m[1]!);
    } else if (lower.includes('после черновика') && this.pendingDraft) {
      draftCents = toCents(this.pendingDraft.amount);
    } else if (lower.includes('после операции')) {
      const m = text.match(/операции\s+([\d.]+)\s*BYN/i);
      if (m) draftCents = toCents(m[1]!);
    }

    const debitsCents = inHorizon.reduce((sum, d) => sum + toCents(d.amount), 0);
    const remainingCents = balCents - draftCents - debitsCents;

    if (lower.startsWith('а если') && lower.includes('заплатит')) {
      const m = text.match(/заплатит\s+([\d.]+)\s*BYN/i);
      const inflowCents = m ? toCents(m[1]!) : 0;
      return {
        kind: 'forecast',
        baseline: fromCents(remainingCents),
        conditional: fromCents(remainingCents + inflowCents),
        inflowIsFact: false,
        ...this.baseStats(),
      };
    }

    const result: 'surplus' | 'exact' | 'deficit' =
      remainingCents > 0 ? 'surplus' : remainingCents === 0 ? 'exact' : 'deficit';

    return {
      kind: 'forecast',
      remaining: fromCents(remainingCents),
      result,
      excludedAfterHorizon,
      draftAmount,
      currency: 'BYN',
      numericScale: 2,
      ...this.baseStats(),
    };
  }

  private handleInvoices(text: string): AgentTurnResult {
    const lower = text.toLowerCase();
    const invoices = this.bank.getInvoices();
    const transfers = this.bank.getTransfers();

    if (lower.startsWith('найди оплату по счёту')) {
      const candidates = transfers.filter((t) => !t.invoiceId);
      if (candidates.length > 1) {
        return {
          kind: 'invoice_ambiguous',
          candidateCount: candidates.length,
          autoMatched: false,
          ...this.baseStats(),
        };
      }
    }

    const invIdMatch = text.match(/(INV-DEMO-\d+)/i);
    const invoice = (invIdMatch
      ? invoices.find((i) => i.id === invIdMatch[1])
      : invoices[0]) ?? invoices[0];

    if (!invoice) {
      return { kind: 'empty', retrySuggestion: true, ...this.baseStats() };
    }

    const matched = transfers.filter(
      (t) => t.invoiceId === invoice.id && t.currency === invoice.currency,
    );
    const paidCents = matched.reduce((sum, t) => sum + toCents(t.amount), 0);
    const invCents = toCents(invoice.amount);
    const outstandingCents = Math.max(0, invCents - paidCents);

    if (lower.startsWith('открой платёж по счёту')) {
      const firstTransfer = matched[0];
      return {
        kind: 'invoice',
        invoiceId: invoice.id,
        transferId: firstTransfer?.id,
        paid: firstTransfer ? fromCents(toCents(firstTransfer.amount)) : '0.00',
        ...this.baseStats(),
      };
    }

    let status: 'paid' | 'partial' | 'overdue' | 'open';
    if (outstandingCents === 0 && paidCents > 0) {
      status = 'paid';
    } else if (paidCents > 0 && outstandingCents > 0) {
      status = 'partial';
    } else if (invoice.dueDate < '2026-12-01' || lower.includes('просрочил')) {
      status = 'overdue';
    } else {
      status = 'open';
    }

    return {
      kind: 'invoice',
      status,
      paid: fromCents(paidCents),
      outstanding: fromCents(outstandingCents),
      matchedTransfers: matched.length,
      ...this.baseStats(),
    };
  }
}
