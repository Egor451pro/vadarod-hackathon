-- Initial schema for vadarod-hackathon API
-- Idempotent: uses IF NOT EXISTS

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  unp TEXT NOT NULL,
  branch JSONB,
  type JSONB,
  law_address JSONB,
  contacts JSONB
);

-- accounts PK is composite (client_id, iban) to handle inconsistent synthetic data
CREATE TABLE IF NOT EXISTS accounts (
  iban TEXT NOT NULL,
  client_id INTEGER NOT NULL,
  currency_code TEXT NOT NULL DEFAULT '933',
  currency_alpha TEXT NOT NULL DEFAULT 'BYN',
  balance TEXT NOT NULL DEFAULT '0',
  PRIMARY KEY (client_id, iban)
);

-- counterparties: row_id serial PK allows duplicate counterparty_id across clients
CREATE TABLE IF NOT EXISTS counterparties (
  row_id SERIAL PRIMARY KEY,
  id TEXT NOT NULL,
  client_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  unp TEXT NOT NULL,
  account TEXT NOT NULL,
  bank TEXT NOT NULL,
  bic TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL,
  doc_type TEXT NOT NULL DEFAULT 'PAYDOCBY',
  status_id INTEGER NOT NULL DEFAULT 0,
  status_name TEXT NOT NULL DEFAULT 'Черновик',
  status_color TEXT NOT NULL DEFAULT '',
  status_icon TEXT NOT NULL DEFAULT '',
  attributes JSONB NOT NULL DEFAULT '[]',
  is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
  service_type TEXT,
  customer_creator_id INTEGER,
  post_client_creator_id INTEGER,
  accepted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS scheduled_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  amount TEXT NOT NULL,
  counterparty_name TEXT NOT NULL,
  account TEXT NOT NULL,
  purpose TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  client_id INTEGER NOT NULL,
  route TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  client_id INTEGER,
  action TEXT NOT NULL,
  object_type TEXT,
  object_id TEXT,
  result TEXT,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  meta JSONB
);

CREATE TABLE IF NOT EXISTS agent_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  pending_document_id INTEGER,
  pending_action TEXT,
  last_explain JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  text TEXT,
  blocks JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_client ON documents(client_id);
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status_id);
CREATE INDEX IF NOT EXISTS idx_counterparties_client ON counterparties(client_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_client ON audit_log(client_id);
CREATE INDEX IF NOT EXISTS idx_agent_sessions_client ON agent_sessions(client_id);
CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(session_id);
