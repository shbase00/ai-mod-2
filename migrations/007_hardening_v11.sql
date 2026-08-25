CREATE EXTENSION IF NOT EXISTS pg_trgm;


-- Legacy channel modes are obsolete: reading is permission-driven and welcomes use GENERAL.
DELETE FROM configured_channels WHERE kind IN ('AI_READ','WELCOME');

ALTER TABLE knowledge_entries
  ADD COLUMN IF NOT EXISTS entity_key TEXT NOT NULL DEFAULT 'server',
  ADD COLUMN IF NOT EXISTS entity_name TEXT,
  ADD COLUMN IF NOT EXISTS audience TEXT NOT NULL DEFAULT 'SOURCE_CHANNEL',
  ADD COLUMN IF NOT EXISTS visibility_channel_id TEXT,
  ADD COLUMN IF NOT EXISTS valid_from TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS valid_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'active';

ALTER TABLE knowledge_entries DROP CONSTRAINT IF EXISTS knowledge_entries_audience_check;
ALTER TABLE knowledge_entries ADD CONSTRAINT knowledge_entries_audience_check CHECK (audience IN ('PUBLIC','SOURCE_CHANNEL','TEAM_ONLY'));
ALTER TABLE knowledge_entries DROP CONSTRAINT IF EXISTS knowledge_entries_lifecycle_status_check;
ALTER TABLE knowledge_entries ADD CONSTRAINT knowledge_entries_lifecycle_status_check CHECK (lifecycle_status IN ('active','expired','retracted'));

UPDATE knowledge_entries SET entity_key='server' WHERE entity_key IS NULL OR entity_key='';
UPDATE knowledge_entries SET audience='SOURCE_CHANNEL' WHERE audience IS NULL OR audience='';
UPDATE knowledge_entries SET visibility_channel_id=source_channel_id WHERE visibility_channel_id IS NULL;

-- Do NOT promote legacy FAQ-backed facts to PUBLIC here. Older versions did not
-- record the original member channel on the knowledge row, so widening those rows could
-- leak a holder/staff-only answer. New team escalations persist an explicit visibility
-- channel and can safely be PUBLIC only when the original question was in a public channel.

CREATE INDEX IF NOT EXISTS idx_knowledge_entity_fact ON knowledge_entries(guild_id,entity_key,fact_key) WHERE active=TRUE AND authoritative=TRUE;
CREATE INDEX IF NOT EXISTS idx_knowledge_validity ON knowledge_entries(guild_id,lifecycle_status,valid_until);
CREATE INDEX IF NOT EXISTS idx_knowledge_trgm ON knowledge_entries USING gin (normalized_text gin_trgm_ops);

ALTER TABLE faq_entries ADD COLUMN IF NOT EXISTS entity_key TEXT NOT NULL DEFAULT 'server';
CREATE INDEX IF NOT EXISTS idx_faq_entity_active ON faq_entries(guild_id,entity_key,active);

ALTER TABLE history_backfill_state
  ADD COLUMN IF NOT EXISTS latest_seen_message_id TEXT,
  ADD COLUMN IF NOT EXISTS latest_seen_at TIMESTAMPTZ;

DELETE FROM message_references WHERE kind='bot_published';
ALTER TABLE message_references DROP CONSTRAINT IF EXISTS message_references_kind_check;
ALTER TABLE message_references ADD CONSTRAINT message_references_kind_check CHECK (kind IN ('trusted_team','bot_official','bot_aco','official_reference'));
CREATE INDEX IF NOT EXISTS idx_message_references_content_trgm ON message_references USING gin (content gin_trgm_ops);

ALTER TABLE scheduled_tasks
  ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS delivery_message_id TEXT;
CREATE INDEX IF NOT EXISTS idx_tasks_stale_running ON scheduled_tasks(status,lease_until) WHERE status='running';

ALTER TABLE recurring_runs
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'completed',
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS failure_info TEXT;
ALTER TABLE recurring_runs ALTER COLUMN executed_at DROP NOT NULL;
ALTER TABLE recurring_runs ALTER COLUMN executed_at SET DEFAULT NULL;
ALTER TABLE recurring_runs DROP CONSTRAINT IF EXISTS recurring_runs_status_check;
ALTER TABLE recurring_runs ADD CONSTRAINT recurring_runs_status_check CHECK (status IN ('running','completed','failed'));

ALTER TABLE community_members
  ADD COLUMN IF NOT EXISTS is_present BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS left_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS reaction_activity_events (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  emoji_key TEXT NOT NULL,
  receiver_user_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id,channel_id,message_id,user_id,emoji_key)
);

CREATE INDEX IF NOT EXISTS idx_reaction_activity_receiver ON reaction_activity_events(guild_id,receiver_user_id,created_at DESC);

-- Rebuild ACO-channel knowledge using the new entity/audience semantics. Historical
-- backfill will restore still-valid trusted facts with their correct collection entity.
UPDATE knowledge_entries k
SET active=FALSE,lifecycle_status='retracted',updated_at=NOW()
WHERE k.active=TRUE
  AND k.source_channel_id IN (
    SELECT channel_id FROM configured_channels c
    WHERE c.guild_id=k.guild_id AND c.kind='ACO'
  );

-- v1.1 changes how history is classified/indexed. Keep the forward cursor for
-- downtime catch-up but run one fresh backwards pass under the new rules.
UPDATE history_backfill_state
SET next_before_message_id=NULL,completed=FALSE,updated_at=NOW();
