import { and, desc, eq } from 'drizzle-orm';

export class BankUpstreamError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly operation: string,
    message?: string,
  ) {
    super(message ?? `Bank API вернул ошибку ${statusCode} при выполнении ${operation}`);
    this.name = 'BankUpstreamError';
  }
}

export type DemoBankFaults = {
  api500?: boolean;
  searchEmpty?: boolean;
  slow?: boolean;
};

export type FaultWrapOptions = {
  /**
   * When true (repeat/create mid-chain), GET documents succeeds so steps can
   * record the found source; POST createPaymentDraft still fails if api500.
   */
  allowDocumentReads?: boolean;
};

const SLOW_MS = 2500;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Interceptor in front of mock bank data — jury «Сломай меня» faults. */
export function wrapBankDataSource(
  inner: BankDataSource,
  faults: DemoBankFaults | null | undefined,
  opts: FaultWrapOptions = {},
): BankDataSource {
  const api500 = Boolean(faults?.api500);
  const searchEmpty = Boolean(faults?.searchEmpty);
  const slow = Boolean(faults?.slow);
  const allowDocumentReads = Boolean(opts.allowDocumentReads);

  async function beforeRead(operation: string) {
    if (slow) await sleep(SLOW_MS);
    // Mid-chain (repeat/create): reads succeed; search/history intents fail here.
    if (api500 && !allowDocumentReads) {
      throw new BankUpstreamError(500, operation);
    }
  }

  async function beforeWrite(operation: string) {
    if (slow) await sleep(SLOW_MS);
    if (api500) {
      throw new BankUpstreamError(500, operation);
    }
  }

  return {
    async getClient(clientId) {
      // Balance/client recovery stays available while API→500 is on.
      if (slow) await sleep(SLOW_MS);
      return inner.getClient(clientId);
    },
    async getAccounts(clientId) {
      if (slow) await sleep(SLOW_MS);
      return inner.getAccounts(clientId);
    },
    async getCounterparties(clientId) {
      await beforeRead('GET /api/v1/clients/{id}/counterparties');
      return inner.getCounterparties(clientId);
    },
    async getDocuments(clientId, docOpts) {
      await beforeRead('GET /api/v1/clients/{id}/documents');
      if (searchEmpty) return [];
      return inner.getDocuments(clientId, docOpts);
    },
    async getDocumentById(clientId, docId) {
      await beforeRead('GET /api/v1/clients/{id}/documents/{documentId}');
      return inner.getDocumentById(clientId, docId);
    },
    async createPaymentDraft(params) {
      await beforeWrite('POST /api/v1/clients/{id}/documents');
      return inner.createPaymentDraft(params);
    },
    async getScheduledPayments(clientId) {
      await beforeRead('GET /scheduled_payments');
      return inner.getScheduledPayments(clientId);
    },
    async getScheduledInflows(clientId) {
      await beforeRead('GET /scheduled_inflows');
      return inner.getScheduledInflows(clientId);
    },
  };
}

export type BankAccountRecord = {
  iban: string;
  clientId: number;
  currencyCode: string;
  currencyAlpha: string;
  balance: string;
};

export type BankClientRecord = {
  id: number;
  name: string;
  unp: string;
};

export type BankCounterpartyRecord = {
  rowId: number;
  id: string;
  clientId: number;
  name: string;
  unp: string;
  account: string;
  bank: string;
  bic: string;
};

export type BankDocumentAttr = {
  enumName: string;
  value: string;
};

export type BankDocumentRecord = {
  id: number;
  clientId: number;
  docType: string;
  statusId: number;
  statusName: string;
  statusColor: string;
  statusIcon: string;
  attributes: BankDocumentAttr[];
  isFavorite: boolean;
  serviceType: string | null;
  customerCreatorId: number | null;
  postClientCreatorId: number | null;
  acceptedAt: Date | null;
};

export type BankScheduledRecord = {
  id: string;
  clientId: number;
  date: string;
  amount: string;
  counterpartyName: string;
  account: string;
  purpose: string;
};

export interface BankDataSource {
  getClient(clientId: number): Promise<BankClientRecord | null>;
  getAccounts(clientId: number): Promise<BankAccountRecord[]>;
  getCounterparties(clientId: number): Promise<BankCounterpartyRecord[]>;
  getDocuments(clientId: number, opts?: { statusId?: number; limit?: number }): Promise<BankDocumentRecord[]>;
  getDocumentById(clientId: number, docId: number): Promise<BankDocumentRecord | null>;
  createPaymentDraft(params: {
    clientId: number;
    attributes: BankDocumentAttr[];
  }): Promise<{ id: number }>;
  getScheduledPayments(clientId: number): Promise<BankScheduledRecord[]>;
  getScheduledInflows(clientId: number): Promise<BankScheduledRecord[]>;
}

/**
 * Default BankDataSource backed by PostgreSQL via Drizzle.
 * Uses dynamic import so unit tests with an in-memory BankDataSource
 * do not require DATABASE_URL at module load time.
 */
export function createDrizzleBankDataSource(): BankDataSource {
  async function loadDb() {
    const [{ db }, schema] = await Promise.all([
      import('../db/client.js'),
      import('../db/schema.js'),
    ]);
    return { db, ...schema };
  }

  return {
    async getClient(clientId) {
      const { db, clients } = await loadDb();
      const rows = await db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
      return rows[0] ? { id: rows[0].id, name: rows[0].name, unp: rows[0].unp } : null;
    },

    async getAccounts(clientId) {
      const { db, accounts } = await loadDb();
      return db.select().from(accounts).where(eq(accounts.clientId, clientId));
    },

    async getCounterparties(clientId) {
      const { db, counterparties } = await loadDb();
      return db.select().from(counterparties).where(eq(counterparties.clientId, clientId));
    },

    async getDocuments(clientId, opts) {
      const { db, documents } = await loadDb();
      const conds = [eq(documents.clientId, clientId)];
      if (opts?.statusId !== undefined) conds.push(eq(documents.statusId, opts.statusId));
      const rows = await db
        .select()
        .from(documents)
        .where(and(...conds))
        .orderBy(desc(documents.id))
        .limit(opts?.limit ?? 100);
      return rows.map((r) => ({
        ...r,
        attributes: (r.attributes as BankDocumentAttr[]) ?? [],
      }));
    },

    async getDocumentById(clientId, docId) {
      const { db, documents } = await loadDb();
      const rows = await db
        .select()
        .from(documents)
        .where(and(eq(documents.clientId, clientId), eq(documents.id, docId)))
        .limit(1);
      if (!rows[0]) return null;
      return {
        ...rows[0],
        attributes: (rows[0].attributes as BankDocumentAttr[]) ?? [],
      };
    },

    async createPaymentDraft({ clientId, attributes }) {
      const [{ documents }, { withNextDocumentId }] = await Promise.all([
        loadDb(),
        import('../modules/bank/sign.js'),
      ]);
      return withNextDocumentId(async (id, tx) => {
        const draftAttributes = attributes.filter(({ enumName }) =>
          enumName !== 'COMMON_COLUMNS_DOC_NUMBER' && enumName !== 'COMMON_COLUMNS_DOC_REFERENCE',
        );
        draftAttributes.push(
          { enumName: 'COMMON_COLUMNS_DOC_NUMBER', value: `R${id}` },
          { enumName: 'COMMON_COLUMNS_DOC_REFERENCE', value: `DRAFT-${id}` },
        );
        await tx.insert(documents).values({
          id,
          clientId,
          docType: 'PAYDOCBY',
          statusId: 17010,
          statusName: 'Готов к подписанию',
          statusColor: '#F5A623',
          statusIcon: 'Pending',
          attributes: draftAttributes,
          isFavorite: false,
          serviceType: 'MOBILE_CLIENT',
          customerCreatorId: 30700047,
          postClientCreatorId: clientId,
        });
        return { id };
      });
    },

    async getScheduledPayments(clientId) {
      const { db, scheduledPayments } = await loadDb();
      return db.select().from(scheduledPayments).where(eq(scheduledPayments.clientId, clientId));
    },

    async getScheduledInflows(clientId) {
      const { db, scheduledInflows } = await loadDb();
      return db.select().from(scheduledInflows).where(eq(scheduledInflows.clientId, clientId));
    },
  };
}
