ALTER TABLE aco_jobs
  ADD COLUMN IF NOT EXISTS job_number BIGINT;

-- Backfill existing jobs with stable per-server public numbers in creation order.
WITH numbered AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY guild_id ORDER BY created_at, id)::bigint AS n
  FROM aco_jobs
  WHERE job_number IS NULL
)
UPDATE aco_jobs j
SET job_number = numbered.n
FROM numbered
WHERE j.id = numbered.id;

ALTER TABLE aco_jobs
  ALTER COLUMN job_number SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_aco_jobs_guild_job_number
  ON aco_jobs(guild_id, job_number);
