import { randomUUID } from 'node:crypto';
import {
  BankUpstreamError,
  type BankAccountRecord,
  type BankClientRecord,
  type BankCounterpartyRecord,
  type BankDataSource,
  type BankDocumentAttr,
  type BankDocumentRecord,
  type BankScheduledRecord,
} from '../ai/bankData.js';

export type HttpBankCallMeta = {
  method: string;
  path: string;
  requestId: string;
  status: number;
  ms: number;
};

export type HttpBankClientOptions = {
  baseUrl: string;
  getToken: () => string;
  /** Forwarded as `x-demo-bank-error` when set (DEMO_MODE bank routes). */
  getDemoBankError?: () => string | undefined;
  onCall?: (meta: HttpBankCallMeta) => void;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

type DocDto = {
  id: number;
  docType: string;
  attributes: BankDocumentAttr[] | null;
  status: { id: number; name: string; statusColor: string; iconName: string };
  customerCreatorId?: number | null;
  postClientCreatorId?: number | null;
  isFavorite?: boolean;
  serviceType?: string | null;
};

type ApiErrorBody = {
  error?: { code?: string; message?: string };
  message?: string;
};

function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

function errorMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object') {
    const body = payload as ApiErrorBody;
    if (body.error?.message) return body.error.message;
    if (typeof body.message === 'string') return body.message;
  }
  return `Bank HTTP ${status}`;
}

function docFromDto(doc: DocDto, clientId: number): BankDocumentRecord {
  return {
    id: doc.id,
    clientId,
    docType: doc.docType,
    statusId: doc.status.id,
    statusName: doc.status.name,
    statusColor: doc.status.statusColor,
    statusIcon: doc.status.iconName,
    attributes: doc.attributes ?? [],
    isFavorite: Boolean(doc.isFavorite),
    serviceType: doc.serviceType ?? null,
    customerCreatorId: doc.customerCreatorId ?? null,
    postClientCreatorId: doc.postClientCreatorId ?? null,
    acceptedAt: null,
  };
}

export class HttpBankClient {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: HttpBankClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  async request<T>(
    method: string,
    path: string,
    init?: { body?: unknown; idempotencyKey?: string; query?: Record<string, string | number | undefined> },
  ): Promise<T> {
    const requestId = randomUUID();
    const url = new URL(joinUrl(this.opts.baseUrl, path));
    if (init?.query) {
      for (const [key, value] of Object.entries(init.query)) {
        if (value === undefined || value === '') continue;
        url.searchParams.set(key, String(value));
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.opts.getToken()}`,
      'X-Request-ID': requestId,
      Accept: 'application/json',
    };
    const demoError = this.opts.getDemoBankError?.();
    if (demoError) headers['x-demo-bank-error'] = demoError;
    if (init?.idempotencyKey) headers['X-Idempotency-Key'] = init.idempotencyKey;
    if (init?.body !== undefined) headers['Content-Type'] = 'application/json';

    const started = Date.now();
    let status = 0;
    try {
      const response = await this.fetchImpl(url, {
        method,
        headers,
        body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      status = response.status;
      const text = await response.text();
      let payload: unknown = null;
      if (text) {
        try {
          payload = JSON.parse(text) as unknown;
        } catch {
          payload = { message: text };
        }
      }
      this.opts.onCall?.({ method, path, requestId, status, ms: Date.now() - started });
      if (!response.ok) {
        throw new BankUpstreamError(status, `${method} ${path}`, errorMessage(payload, status));
      }
      return payload as T;
    } catch (err) {
      if (err instanceof BankUpstreamError) throw err;
      this.opts.onCall?.({ method, path, requestId, status: status || 0, ms: Date.now() - started });
      throw new BankUpstreamError(
        status || 502,
        `${method} ${path}`,
        err instanceof Error ? err.message : 'Bank request failed',
      );
    }
  }

  async issueConfirmation(clientId: number, documentId: number): Promise<{
    documentId: number;
    version: number;
    documentHash: string;
    expiresAt: string;
  }> {
    return this.request(
      'POST',
      `/api/v1/clients/${clientId}/documents/${documentId}/confirmation`,
      { body: {} },
    );
  }

  async signDocument(
    clientId: number,
    documentId: number,
    body: { confirmed: true; otp: string; signType?: string },
  ): Promise<{ id: number; status: string; statusId: number }> {
    return this.request(
      'POST',
      `/api/v1/clients/${clientId}/documents/${documentId}/sign`,
      {
        body: {
          signType: body.signType ?? 'OTP_SMS',
          otp: body.otp,
          confirmed: true,
        },
        idempotencyKey: randomUUID(),
      },
    );
  }

  async getDocument(clientId: number, documentId: number): Promise<{
    id: number;
    status: { id: number; name: string; statusColor: string; iconName: string };
    attributes: Array<{ enumName: string; value: string }>;
    docType: string;
  } | null> {
    const rows = await this.request<Array<{
      id: number;
      docType: string;
      attributes: Array<{ enumName: string; value: string }> | null;
      status: { id: number; name: string; statusColor: string; iconName: string };
    }>>('GET', `/api/v1/clients/${clientId}/documents`, {
      query: { limit: 200, sort: 'id_desc' },
    });
    const document = rows.find((doc) => doc.id === documentId);
    return document ? { ...document, attributes: document.attributes ?? [] } : null;
  }
}

/**
 * BankDataSource adapter that performs real HTTP calls to `/api/v1`.
 * Scheduled payments/inflows stay on the provided fallback (no HTTP routes yet).
 */
export function createHttpBankDataSource(
  opts: HttpBankClientOptions & { scheduledFallback?: BankDataSource },
): BankDataSource {
  const client = new HttpBankClient(opts);
  const fallback = opts.scheduledFallback;

  const source: BankDataSource = {
    async getClient(clientId) {
      const row = await client.request<{
        id: number; name: string; unp: string; accounts?: string[];
      }>('GET', `/api/v1/clients/${clientId}`);
      return { id: row.id, name: row.name, unp: row.unp } satisfies BankClientRecord;
    },

    async getAccounts(clientId) {
      const row = await client.request<{ accounts: string[] }>('GET', `/api/v1/clients/${clientId}`);
      const accounts: BankAccountRecord[] = [];
      for (const iban of row.accounts ?? []) {
        try {
          const bal = await client.request<{
            accountNumber: string;
            clientId: number;
            currency: { code: string; alphaCode: string };
            balance: string;
            available?: string;
            ledger?: string;
            reserved?: string;
          }>('GET', `/api/v1/accounts/${encodeURIComponent(iban)}/balance`);
          accounts.push({
            iban: bal.accountNumber,
            clientId: bal.clientId,
            currencyCode: bal.currency.code,
            currencyAlpha: bal.currency.alphaCode,
            balance: bal.available ?? bal.balance,
          });
        } catch (err) {
          if (err instanceof BankUpstreamError && err.statusCode === 404) continue;
          throw err;
        }
      }
      return accounts;
    },

    async getCounterparties(clientId) {
      const rows = await client.request<Array<{
        counterparty_id: number; name: string; unp: string; account: string; bank: string; bic: string;
      }>>('GET', `/api/v1/clients/${clientId}/counterparties`);
      return rows.map((c): BankCounterpartyRecord => ({
        id: String(c.counterparty_id),
        rowId: c.counterparty_id,
        clientId,
        name: c.name,
        unp: c.unp,
        account: c.account,
        bank: c.bank,
        bic: c.bic,
      }));
    },

    async getDocuments(clientId, docOpts) {
      const rows = await client.request<DocDto[]>('GET', `/api/v1/clients/${clientId}/documents`, {
        query: {
          statusId: docOpts?.statusId,
          limit: docOpts?.limit ?? 100,
          sort: 'id_desc',
        },
      });
      return rows.map((doc) => docFromDto(doc, clientId));
    },

    async getDocumentById(clientId, docId) {
      const rows = await source.getDocuments(clientId, { limit: 200 });
      return rows.find((doc) => doc.id === docId) ?? null;
    },

    async createPaymentDraft({ clientId, attributes }) {
      const created = await client.request<{ id: number }>('POST', `/api/v1/clients/${clientId}/documents`, {
        body: { docType: 'PAYDOCBY', serviceType: 'MOBILE_CLIENT', customerCreatorId: 30700047 },
        idempotencyKey: randomUUID(),
      });
      const draftAttributes = attributes.filter(({ enumName }) =>
        enumName !== 'COMMON_COLUMNS_DOC_NUMBER' && enumName !== 'COMMON_COLUMNS_DOC_REFERENCE',
      );
      draftAttributes.push(
        { enumName: 'COMMON_COLUMNS_DOC_NUMBER', value: `R${created.id}` },
        { enumName: 'COMMON_COLUMNS_DOC_REFERENCE', value: `DRAFT-${created.id}` },
      );
      await client.request('PATCH', `/api/v1/clients/${clientId}/documents/${created.id}`, {
        body: { attributes: draftAttributes, statusId: 17010 },
      });
      return { id: created.id };
    },

    async getScheduledPayments(clientId) {
      if (!fallback) {
        const rows = await client.request<Array<{
          id: string; date: string; amount: string; counterpartyName: string; account: string; purpose: string;
        }>>('GET', `/api/v1/clients/${clientId}/scheduled-payments`);
        return rows.map((row): BankScheduledRecord => ({
          id: row.id,
          clientId,
          date: row.date,
          amount: row.amount,
          counterpartyName: row.counterpartyName,
          account: row.account,
          purpose: row.purpose,
        }));
      }
      // Explicit test/inject fallback only (not battle path).
      const started = Date.now();
      const rows = await fallback.getScheduledPayments(clientId);
      opts.onCall?.({
        method: 'GET',
        path: '/db_fallback/scheduled_payments',
        requestId: 'db_fallback',
        status: 200,
        ms: Date.now() - started,
      });
      return rows;
    },

    async getScheduledInflows(clientId) {
      if (!fallback) {
        const rows = await client.request<Array<{
          id: string; date: string; amount: string; counterpartyName: string; account: string; purpose: string;
        }>>('GET', `/api/v1/clients/${clientId}/scheduled-inflows`);
        return rows.map((row): BankScheduledRecord => ({
          id: row.id,
          clientId,
          date: row.date,
          amount: row.amount,
          counterpartyName: row.counterpartyName,
          account: row.account,
          purpose: row.purpose,
        }));
      }
      const started = Date.now();
      const rows = await fallback.getScheduledInflows(clientId);
      opts.onCall?.({
        method: 'GET',
        path: '/db_fallback/scheduled_inflows',
        requestId: 'db_fallback',
        status: 200,
        ms: Date.now() - started,
      });
      return rows;
    },
  };

  return source;
}

export function defaultBankBaseUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}
