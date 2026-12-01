CREATE TABLE IF NOT EXISTS scheduled_inflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  amount TEXT NOT NULL,
  counterparty_name TEXT NOT NULL,
  account TEXT NOT NULL,
  purpose TEXT NOT NULL
);
