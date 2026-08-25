CREATE TABLE IF NOT EXISTS member_identity_roles (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  role_id TEXT NOT NULL,
  identity_type TEXT NOT NULL CHECK (identity_type IN ('FOUNDER','TEAM','COMMUNITY','BOT')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_member_identity_roles_type ON member_identity_roles(guild_id,identity_type);
