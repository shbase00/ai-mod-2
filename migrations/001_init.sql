CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS guild_settings (
  guild_id TEXT PRIMARY KEY,
  timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
  engagement_level DOUBLE PRECISION NOT NULL DEFAULT 0.72 CHECK (engagement_level BETWEEN 0 AND 1),
  morning_time TIME,
  evening_time TIME,
  team_prereminder_minutes INTEGER NOT NULL DEFAULT 30 CHECK (team_prereminder_minutes >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS configured_channels (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, kind, channel_id)
);
CREATE INDEX IF NOT EXISTS idx_configured_channels_lookup ON configured_channels(guild_id, kind);

CREATE TABLE IF NOT EXISTS trusted_roles (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  role_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, role_id)
);

CREATE TABLE IF NOT EXISTS knowledge_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'general',
  subject TEXT,
  fact_key TEXT,
  content TEXT NOT NULL,
  normalized_text TEXT NOT NULL,
  keywords TEXT[] NOT NULL DEFAULT '{}',
  authoritative BOOLEAN NOT NULL DEFAULT TRUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  superseded_by UUID REFERENCES knowledge_entries(id),
  source_channel_id TEXT,
  source_message_id TEXT,
  source_user_id TEXT,
  source_role_ids TEXT[] NOT NULL DEFAULT '{}',
  confidence DOUBLE PRECISION NOT NULL DEFAULT 1 CHECK (confidence >= 0 AND confidence <= 1),
  learned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_knowledge_active ON knowledge_entries(guild_id, active, authoritative);
CREATE INDEX IF NOT EXISTS idx_knowledge_fact_key ON knowledge_entries(guild_id, fact_key) WHERE active = TRUE;

CREATE TABLE IF NOT EXISTS faq_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  canonical_question TEXT NOT NULL,
  normalized_question TEXT NOT NULL,
  answer TEXT NOT NULL,
  knowledge_entry_id UUID REFERENCES knowledge_entries(id) ON DELETE SET NULL,
  hit_count INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_faq_active ON faq_entries(guild_id, active);

CREATE TABLE IF NOT EXISTS conversation_messages (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_conversation_recent ON conversation_messages(guild_id, channel_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pending_team_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  original_channel_id TEXT NOT NULL,
  original_message_id TEXT NOT NULL,
  original_user_id TEXT NOT NULL,
  question TEXT NOT NULL,
  team_channel_id TEXT NOT NULL,
  team_prompt_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resolved','cancelled')),
  resolved_by_user_id TEXT,
  resolution TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_pending_team_open ON pending_team_questions(guild_id, team_channel_id, status);

CREATE TABLE IF NOT EXISTS scheduled_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  task_type TEXT NOT NULL,
  requested_by_user_id TEXT NOT NULL,
  target_channel_id TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  preremind_at TIMESTAMPTZ,
  instructions TEXT NOT NULL,
  rendered_content TEXT,
  metadata JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','running','completed','failed','cancelled')),
  prereminded_at TIMESTAMPTZ,
  executed_at TIMESTAMPTZ,
  failure_info TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON scheduled_tasks(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_tasks_preremind ON scheduled_tasks(status, preremind_at) WHERE prereminded_at IS NULL;

CREATE TABLE IF NOT EXISTS community_members (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  member_type TEXT NOT NULL DEFAULT 'COMMUNITY' CHECK (member_type IN ('COMMUNITY','TEAM','BOT')),
  joined_at TIMESTAMPTZ,
  last_active_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS member_activity_daily (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  activity_date DATE NOT NULL,
  messages INTEGER NOT NULL DEFAULT 0,
  replies INTEGER NOT NULL DEFAULT 0,
  reactions_received INTEGER NOT NULL DEFAULT 0,
  reactions_given INTEGER NOT NULL DEFAULT 0,
  meaningful_messages INTEGER NOT NULL DEFAULT 0,
  spam_like_messages INTEGER NOT NULL DEFAULT 0,
  helpful_interactions INTEGER NOT NULL DEFAULT 0,
  invite_joins INTEGER NOT NULL DEFAULT 0,
  activity_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id, activity_date)
);
CREATE INDEX IF NOT EXISTS idx_activity_daily_rank ON member_activity_daily(guild_id, activity_date, activity_score DESC);

CREATE TABLE IF NOT EXISTS invite_snapshots (
  guild_id TEXT NOT NULL,
  code TEXT NOT NULL,
  inviter_user_id TEXT,
  uses INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, code)
);

CREATE TABLE IF NOT EXISTS invite_joins (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  joined_user_id TEXT NOT NULL,
  inviter_user_id TEXT,
  invite_code TEXT,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attribution_confidence DOUBLE PRECISION NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT,
  request_type TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  total_tokens INTEGER,
  estimated_cost_usd NUMERIC(12,6),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_recent ON ai_usage(guild_id, created_at DESC);

CREATE TABLE IF NOT EXISTS aco_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'ACO Registration',
  requested_by_user_id TEXT,
  announcement_channel_id TEXT NOT NULL,
  announcement_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','completed','deleted')),
  success_count INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_aco_jobs_active ON aco_jobs(guild_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS aco_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES aco_jobs(id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  discord_username TEXT NOT NULL,
  label_name TEXT NOT NULL,
  wallet_address TEXT NOT NULL,
  wallet_address_normalized TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(job_id, wallet_address_normalized)
);
CREATE INDEX IF NOT EXISTS idx_aco_submissions_job ON aco_submissions(job_id, submitted_at);

CREATE TABLE IF NOT EXISTS user_flow_state (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  flow_key TEXT NOT NULL,
  state JSONB NOT NULL DEFAULT '{}',
  expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id, flow_key)
);
