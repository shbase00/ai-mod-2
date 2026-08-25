ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS public_number BIGINT;

WITH numbered AS (
  SELECT id,guild_id,
         ROW_NUMBER() OVER (PARTITION BY guild_id ORDER BY learned_at ASC,id ASC) AS rn
  FROM knowledge_entries
  WHERE public_number IS NULL
), offsets AS (
  SELECT guild_id,COALESCE(MAX(public_number),0) AS base
  FROM knowledge_entries
  GROUP BY guild_id
)
UPDATE knowledge_entries k
SET public_number=o.base+n.rn
FROM numbered n
JOIN offsets o ON o.guild_id=n.guild_id
WHERE k.id=n.id AND k.public_number IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_knowledge_public_number ON knowledge_entries(guild_id,public_number) WHERE public_number IS NOT NULL;

CREATE TABLE IF NOT EXISTS knowledge_counters (
  guild_id TEXT PRIMARY KEY REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  next_number BIGINT NOT NULL CHECK (next_number > 0)
);

INSERT INTO knowledge_counters(guild_id,next_number)
SELECT guild_id,COALESCE(MAX(public_number),0)+1
FROM knowledge_entries
GROUP BY guild_id
ON CONFLICT(guild_id) DO UPDATE
SET next_number=GREATEST(knowledge_counters.next_number,EXCLUDED.next_number);

ALTER TABLE knowledge_entries ALTER COLUMN public_number SET NOT NULL;
