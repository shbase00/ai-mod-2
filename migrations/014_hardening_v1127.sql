-- v1.1.27 production hardening: persistent social cadence, atomic reminder claims,
-- durable welcome anti-repetition, and recurring-delivery recovery metadata.

CREATE TABLE IF NOT EXISTS proactive_channel_state (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  anchor_message_id TEXT,
  next_proactive_at TIMESTAMPTZ,
  claim_until TIMESTAMPTZ,
  last_proactive_at TIMESTAMPTZ,
  last_sent_anchor_message_id TEXT,
  local_date TEXT,
  daily_count INTEGER NOT NULL DEFAULT 0 CHECK (daily_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, channel_id)
);
CREATE INDEX IF NOT EXISTS idx_proactive_due ON proactive_channel_state(next_proactive_at) WHERE next_proactive_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS social_channel_cooldowns (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  cooldown_key TEXT NOT NULL,
  last_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, channel_id, cooldown_key)
);

CREATE TABLE IF NOT EXISTS welcome_history (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  member_user_id TEXT,
  message_id TEXT,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_welcome_history_recent ON welcome_history(guild_id, created_at DESC);

CREATE TABLE IF NOT EXISTS moderation_review_requests (
  guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  source_message_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, source_message_id)
);
CREATE INDEX IF NOT EXISTS idx_moderation_review_recent ON moderation_review_requests(guild_id, created_at DESC);

-- Trusted raw-message references now carry the role snapshot used when they were
-- indexed. Purge legacy trusted rows once so stale authority cannot survive a role-policy
-- change; the history backfill rebuilds them under the current policy after startup.
ALTER TABLE message_references
  ADD COLUMN IF NOT EXISTS source_role_ids TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS source_is_owner BOOLEAN NOT NULL DEFAULT FALSE;

-- Knowledge facts also keep the authority snapshot. Runtime search re-checks that
-- role-bound facts still intersect the guild's CURRENT trusted/founder policy.
-- Manual corrections have an empty source_role_ids array and are not affected.
ALTER TABLE knowledge_entries
  ADD COLUMN IF NOT EXISTS source_is_owner BOOLEAN NOT NULL DEFAULT FALSE;
DELETE FROM message_references WHERE kind='trusted_team';
UPDATE history_backfill_state SET next_before_message_id=NULL,completed=FALSE,completed_at=NULL,updated_at=NOW();

ALTER TABLE scheduled_tasks
  ADD COLUMN IF NOT EXISTS prereminder_claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS prereminder_message_id TEXT;
CREATE INDEX IF NOT EXISTS idx_tasks_prereminder_claim ON scheduled_tasks(status, preremind_at, prereminder_claimed_at)
  WHERE preremind_at IS NOT NULL AND prereminded_at IS NULL;

ALTER TABLE recurring_runs
  ADD COLUMN IF NOT EXISTS rendered_content TEXT,
  ADD COLUMN IF NOT EXISTS delivery_message_id TEXT,
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0);

ALTER TABLE aco_jobs
  ADD COLUMN IF NOT EXISTS announcement_claimed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_aco_announcement_claim ON aco_jobs(status,announcement_claimed_at)
  WHERE announcement_message_id IS NULL AND status='open';

-- Re-evaluate every still-open OpenSea-derived cutoff under the stricter v1.1.27
-- deterministic-only policy before the scheduler is allowed to close anything.
UPDATE aco_jobs
SET stage_resolution_status='unresolved',
    target_stage_number=NULL,
    target_stage_name=NULL,
    target_stage_start_at=NULL,
    auto_close_at=NULL,
    timing_source=NULL,
    timing_confidence=NULL,
    stage_question_message_id=NULL
WHERE status='open' AND timing_source='opensea_api';
