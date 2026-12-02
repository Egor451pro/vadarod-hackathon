CREATE TABLE IF NOT EXISTS payment_rules (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  amount TEXT NOT NULL,
  counterparty_name TEXT NOT NULL,
  account TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'Оплата по правилу',
  interval_days INTEGER NOT NULL DEFAULT 30,
  next_date TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_rule_runs (
  id SERIAL PRIMARY KEY,
  rule_id INTEGER NOT NULL REFERENCES payment_rules(id) ON DELETE CASCADE,
  run_date TEXT NOT NULL,
  document_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (rule_id, run_date)
);
