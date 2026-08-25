ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS mint_platform TEXT;
ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS collection_slug TEXT;
ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS target_stage_number INTEGER;
ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS target_stage_name TEXT;
ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS target_stage_start_at TIMESTAMPTZ;
ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS auto_close_at TIMESTAMPTZ;
ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS timing_source TEXT;
ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS timing_confidence DOUBLE PRECISION;
ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS stage_resolution_status TEXT NOT NULL DEFAULT 'unresolved';
ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS stage_question_message_id TEXT;
ALTER TABLE aco_jobs ADD COLUMN IF NOT EXISTS external_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$ BEGIN
  ALTER TABLE aco_jobs ADD CONSTRAINT aco_jobs_stage_resolution_status_check
    CHECK (stage_resolution_status IN ('unresolved','resolved','needs_team','manual_required','not_applicable'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_aco_jobs_auto_close ON aco_jobs(status,auto_close_at) WHERE status='open' AND auto_close_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_aco_jobs_stage_question ON aco_jobs(guild_id,stage_question_message_id) WHERE stage_question_message_id IS NOT NULL;
