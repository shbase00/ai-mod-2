ALTER TABLE guild_settings
  ADD COLUMN IF NOT EXISTS bot_display_name TEXT NOT NULL DEFAULT 'Shaky',
  ADD COLUMN IF NOT EXISTS morning_greeting_role_id TEXT,
  ADD COLUMN IF NOT EXISTS proactive_chat_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE aco_jobs
  ADD COLUMN IF NOT EXISTS mint_name TEXT,
  ADD COLUMN IF NOT EXISTS collection_url TEXT;

-- The owner explicitly wants the mod to be highly active. Existing low/default values are nudged up once.
UPDATE guild_settings SET engagement_level=0.88, updated_at=NOW() WHERE engagement_level < 0.80;
