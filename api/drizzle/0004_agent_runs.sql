CREATE TABLE IF NOT EXISTS agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  intent text,
  status text NOT NULL DEFAULT 'ok',
  explanation jsonb,
  ms integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_runs_session_created_idx
  ON agent_runs (session_id, created_at DESC);
