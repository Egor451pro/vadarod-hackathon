CREATE TABLE IF NOT EXISTS document_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id integer NOT NULL,
  client_id integer NOT NULL,
  version integer NOT NULL DEFAULT 1,
  document_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS document_confirmations_doc_idx
  ON document_confirmations (document_id, created_at DESC);
