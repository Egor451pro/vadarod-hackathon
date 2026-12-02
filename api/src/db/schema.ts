import {
  pgTable,
  text,
  integer,
  boolean,
  serial,
  uuid,
  jsonb,
  timestamp,
  primaryKey,
} from 'drizzle-orm/pg-core';

export const clients = pgTable('clients', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  unp: text('unp').notNull(),
  branch: jsonb('branch'),
  type: jsonb('type'),
  lawAddress: jsonb('law_address'),
  contacts: jsonb('contacts'),
});

export const accounts = pgTable(
  'accounts',
  {
    iban: text('iban').notNull(),
    clientId: integer('client_id').notNull(),
    currencyCode: text('currency_code').notNull().default('933'),
    currencyAlpha: text('currency_alpha').notNull().default('BYN'),
    /** Ledger / book balance (not yet reduced until ABS execute). */
    balance: text('balance').notNull().default('0'),
    /** Held for status 17020 payments until ABS promotes to 17041. */
    reserved: text('reserved').notNull().default('0.00'),
  },
  (t) => [primaryKey({ columns: [t.clientId, t.iban] })],
);

export const counterparties = pgTable('counterparties', {
  rowId: serial('row_id').primaryKey(),
  id: text('id').notNull(),
  clientId: integer('client_id').notNull(),
  name: text('name').notNull(),
  unp: text('unp').notNull(),
  account: text('account').notNull(),
  bank: text('bank').notNull(),
  bic: text('bic').notNull(),
});

export const documents = pgTable('documents', {
  id: integer('id').primaryKey(),
  clientId: integer('client_id').notNull(),
  docType: text('doc_type').notNull().default('PAYDOCBY'),
  statusId: integer('status_id').notNull().default(0),
  statusName: text('status_name').notNull().default('Черновик'),
  statusColor: text('status_color').notNull().default(''),
  statusIcon: text('status_icon').notNull().default(''),
  attributes: jsonb('attributes').notNull().default([]),
  isFavorite: boolean('is_favorite').notNull().default(false),
  serviceType: text('service_type'),
  customerCreatorId: integer('customer_creator_id'),
  postClientCreatorId: integer('post_client_creator_id'),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
});

/** Bank-issued confirmation challenge (hash/version/TTL) before OTP/sign. */
export const documentConfirmations = pgTable('document_confirmations', {
  id: uuid('id').primaryKey().defaultRandom(),
  documentId: integer('document_id').notNull(),
  clientId: integer('client_id').notNull(),
  version: integer('version').notNull().default(1),
  documentHash: text('document_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const scheduledPayments = pgTable('scheduled_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  clientId: integer('client_id').notNull(),
  date: text('date').notNull(),
  amount: text('amount').notNull(),
  counterpartyName: text('counterparty_name').notNull(),
  account: text('account').notNull(),
  purpose: text('purpose').notNull(),
});

export const scheduledInflows = pgTable('scheduled_inflows', {
  id: uuid('id').primaryKey().defaultRandom(),
  clientId: integer('client_id').notNull(),
  date: text('date').notNull(),
  amount: text('amount').notNull(),
  counterpartyName: text('counterparty_name').notNull(),
  account: text('account').notNull(),
  purpose: text('purpose').notNull(),
});

export const paymentRules = pgTable('payment_rules', {
  id: serial('id').primaryKey(),
  clientId: integer('client_id').notNull(),
  title: text('title').notNull(),
  amount: text('amount').notNull(),
  counterpartyName: text('counterparty_name').notNull(),
  account: text('account').notNull(),
  purpose: text('purpose').notNull().default('Оплата по правилу'),
  intervalDays: integer('interval_days').notNull().default(30),
  nextDate: text('next_date').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const paymentRuleRuns = pgTable('payment_rule_runs', {
  id: serial('id').primaryKey(),
  ruleId: integer('rule_id').notNull(),
  runDate: text('run_date').notNull(),
  documentId: integer('document_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const idempotencyKeys = pgTable('idempotency_keys', {
  key: text('key').primaryKey(),
  clientId: integer('client_id').notNull(),
  route: text('route').notNull(),
  requestHash: text('request_hash').notNull(),
  responseJson: jsonb('response_json'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const auditLog = pgTable('audit_log', {
  id: serial('id').primaryKey(),
  clientId: integer('client_id'),
  action: text('action').notNull(),
  objectType: text('object_type'),
  objectId: text('object_id'),
  result: text('result'),
  requestId: text('request_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  meta: jsonb('meta'),
  prevHash: text('prev_hash'),
  hash: text('hash'),
});

export const agentSessions = pgTable('agent_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  clientId: integer('client_id').notNull(),
  status: text('status').notNull().default('active'),
  pendingDocumentId: integer('pending_document_id'),
  pendingAction: text('pending_action'),
  /** Confirm gate: document hash + version + TTL (Phase C). */
  pendingConfirmation: jsonb('pending_confirmation'),
  lastExplain: jsonb('last_explain'),
  /** DEMO_MODE jury faults: { api500?, searchEmpty?, slow? } */
  demoFaults: jsonb('demo_faults').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const agentMessages = pgTable('agent_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull(),
  role: text('role').notNull(),
  text: text('text'),
  blocks: jsonb('blocks').notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Durable per-turn explain/trace for «Почему?» after reload (parity Phase 2). */
export const agentRuns = pgTable('agent_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull(),
  intent: text('intent'),
  status: text('status').notNull().default('ok'),
  explanation: jsonb('explanation'),
  ms: integer('ms'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
