CREATE TABLE IF NOT EXISTS moderation_safe_domains (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  created_by_user_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, domain)
);

CREATE TABLE IF NOT EXISTS moderation_link_observations (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  url TEXT NOT NULL,
  domain TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mod_link_obs_user_recent
  ON moderation_link_observations(guild_id,user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mod_link_obs_fingerprint_recent
  ON moderation_link_observations(guild_id,user_id,fingerprint,created_at DESC);

CREATE TABLE IF NOT EXISTS moderation_member_strikes (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  strike_count INTEGER NOT NULL DEFAULT 0 CHECK (strike_count >= 0),
  last_reason TEXT,
  last_message_id TEXT,
  last_strike_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id,user_id)
);

CREATE TABLE IF NOT EXISTS moderation_actions (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  message_id TEXT,
  channel_id TEXT,
  action TEXT NOT NULL,
  reason TEXT,
  strike_count INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_moderation_actions_recent
  ON moderation_actions(guild_id,created_at DESC);
