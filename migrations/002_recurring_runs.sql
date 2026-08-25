CREATE TABLE IF NOT EXISTS recurring_runs (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  run_key TEXT NOT NULL,
  local_date DATE NOT NULL,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(guild_id, run_key, local_date)
);
