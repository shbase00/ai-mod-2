ALTER TABLE knowledge_entries
  ADD COLUMN IF NOT EXISTS source_created_at TIMESTAMPTZ;

UPDATE knowledge_entries
SET source_created_at = learned_at
WHERE source_created_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_knowledge_source_time
  ON knowledge_entries(guild_id, fact_key, source_created_at DESC)
  WHERE authoritative = TRUE;

CREATE TABLE IF NOT EXISTS history_backfill_state (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  next_before_message_id TEXT,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  scanned_messages BIGINT NOT NULL DEFAULT 0,
  trusted_candidates BIGINT NOT NULL DEFAULT 0,
  extracted_facts BIGINT NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  PRIMARY KEY (guild_id, channel_id)
);
