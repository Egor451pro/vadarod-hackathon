ALTER TABLE agent_sessions
  ADD COLUMN IF NOT EXISTS demo_faults jsonb NOT NULL DEFAULT '{}'::jsonb;
