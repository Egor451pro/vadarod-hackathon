ALTER TABLE agent_sessions
  ADD COLUMN IF NOT EXISTS pending_confirmation jsonb;
