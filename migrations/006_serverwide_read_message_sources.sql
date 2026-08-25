CREATE TABLE IF NOT EXISTS message_references (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('trusted_team','bot_published','official_reference')),
  content TEXT NOT NULL,
  keywords TEXT[] NOT NULL DEFAULT '{}',
  source_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  indexed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_message_references_guild_time
  ON message_references(guild_id, source_created_at DESC);

-- v1.0.9 expands the historical candidate rules (roles/engage/tasks and bot-published
-- messages), so intentionally run one fresh resumable backfill after this migration.
DELETE FROM history_backfill_state;
