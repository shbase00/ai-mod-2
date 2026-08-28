import { db } from '../db/pool.js';
import { normalizeText } from '../core/text.js';
import { entityKeyFromName } from '../core/entities.js';
import { isUuid, parseKnowledgeNumber } from '../core/knowledgeIds.js';
export class KnowledgeRepository {
    async addAuthoritative(input) {
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            const normalized = normalizeText(input.content);
            const entityKey = entityKeyFromName(input.entityName);
            if (input.sourceMessageId) {
                const duplicate = await client.query(`SELECT * FROM knowledge_entries WHERE guild_id=$1 AND source_message_id=$2 AND normalized_text=$3 AND entity_key=$4 ORDER BY learned_at DESC LIMIT 1`, [input.guildId, input.sourceMessageId, normalized, entityKey]);
                if (duplicate.rows[0]) {
                    const refreshed = await client.query(`UPDATE knowledge_entries SET audience=$2,source_role_ids=$3,source_is_owner=$4,visibility_channel_id=$5,valid_from=COALESCE($6,valid_from),valid_until=COALESCE($7,valid_until),updated_at=NOW() WHERE id=$1 RETURNING *`, [duplicate.rows[0].id, input.audience ?? 'SOURCE_CHANNEL', input.sourceRoleIds ?? [], input.sourceIsOwner ?? false, input.visibilityChannelId ?? input.sourceChannelId ?? null, input.validFrom ?? null, input.validUntil ?? null]);
                    await client.query('COMMIT');
                    return refreshed.rows[0];
                }
            }
            const numberRow = await client.query(`INSERT INTO knowledge_counters(guild_id,next_number) VALUES($1,2)
        ON CONFLICT(guild_id) DO UPDATE SET next_number=knowledge_counters.next_number+1
        RETURNING next_number-1 AS public_number`, [input.guildId]);
            const publicNumber = Number(numberRow.rows[0].public_number);
            const sourceCreatedAt = input.sourceCreatedAt ?? new Date();
            let priorId = null;
            let insertActive = true;
            if (input.factKey) {
                // Serialize the first authoritative insert too; FOR UPDATE alone cannot lock a row
                // that does not exist yet, so concurrent first facts could otherwise both become active.
                await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`knowledge:${input.guildId}:${entityKey}:${input.factKey}`]);
                const prior = await client.query(`SELECT id,source_created_at,learned_at FROM knowledge_entries WHERE guild_id=$1 AND entity_key=$2 AND fact_key=$3 AND active=TRUE AND authoritative=TRUE ORDER BY COALESCE(source_created_at,learned_at) DESC,learned_at DESC LIMIT 1 FOR UPDATE`, [input.guildId, entityKey, input.factKey]);
                const row = prior.rows[0];
                priorId = row?.id ?? null;
                if (row) {
                    const priorTime = new Date(row.source_created_at ?? row.learned_at).getTime();
                    if (sourceCreatedAt.getTime() < priorTime)
                        insertActive = false;
                }
            }
            const inserted = await client.query(`INSERT INTO knowledge_entries(
        guild_id,public_number,category,subject,fact_key,entity_key,entity_name,content,normalized_text,keywords,authoritative,active,superseded_by,
        source_channel_id,source_message_id,source_user_id,source_role_ids,source_is_owner,confidence,source_created_at,audience,visibility_channel_id,valid_from,valid_until,lifecycle_status
      ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,$11,$12,$13,$14,$15,$16,$17,1,$18,$19,$20,$21,$22,'active') RETURNING *`, [
                input.guildId, publicNumber, input.category ?? 'general', input.subject ?? null, input.factKey ?? null, entityKey, input.entityName ?? null, input.content, normalized, input.keywords ?? [], insertActive, !insertActive && priorId ? priorId : null,
                input.sourceChannelId ?? null, input.sourceMessageId ?? null, input.sourceUserId ?? null, input.sourceRoleIds ?? [], input.sourceIsOwner ?? false, sourceCreatedAt, input.audience ?? 'SOURCE_CHANNEL', input.visibilityChannelId ?? input.sourceChannelId ?? null, input.validFrom ?? null, input.validUntil ?? null,
            ]);
            const row = inserted.rows[0];
            if (priorId && insertActive) {
                await client.query(`UPDATE knowledge_entries SET active=FALSE,superseded_by=$2,updated_at=NOW() WHERE id=$1`, [priorId, row.id]);
                await client.query(`UPDATE faq_entries SET active=FALSE,updated_at=NOW() WHERE knowledge_entry_id=$1`, [priorId]);
            }
            await client.query('COMMIT');
            return row;
        }
        catch (error) {
            await client.query('ROLLBACK');
            throw error;
        }
        finally {
            client.release();
        }
    }
    async search(guildId, query, visibleChannelIds, limit = 5) {
        const q = normalizeText(query);
        if (!q)
            return [];
        const rows = await db.query(`SELECT *,
      GREATEST(
        similarity(normalized_text,$2),
        similarity(lower(COALESCE(subject,'')),$2),
        similarity(lower(COALESCE(fact_key,'')),$2),
        similarity(lower(COALESCE(entity_name,'')),$2),
        similarity(lower(array_to_string(keywords,' ')),$2)
      )
      + CASE WHEN entity_name IS NULL THEN 0.07 WHEN similarity(lower(entity_name),$2)>=0.38 THEN 0.22 ELSE -0.10 END AS score
      FROM knowledge_entries
      WHERE guild_id=$1 AND active=TRUE AND authoritative=TRUE AND lifecycle_status='active'
        AND (valid_from IS NULL OR valid_from<=NOW()) AND (valid_until IS NULL OR valid_until>NOW())
        AND (
          cardinality(source_role_ids)=0 OR source_is_owner=TRUE OR source_role_ids && ARRAY(
            SELECT role_id FROM trusted_roles WHERE guild_id=$1
            UNION
            SELECT role_id FROM member_identity_roles WHERE guild_id=$1 AND identity_type='FOUNDER'
          )
        )
        AND (audience='PUBLIC' OR (audience='SOURCE_CHANNEL' AND COALESCE(visibility_channel_id,source_channel_id) = ANY($3::text[])))
      ORDER BY score DESC,COALESCE(source_created_at,learned_at) DESC LIMIT $4`, [guildId, q, visibleChannelIds, limit]);
        return rows.rows.map(r => ({ ...r, score: Number(r.score) }));
    }
    async addFaq(guildId, question, answer, knowledgeEntryId, entityName) {
        await db.query(`INSERT INTO faq_entries(guild_id,canonical_question,normalized_question,answer,knowledge_entry_id,entity_key) VALUES($1,$2,$3,$4,$5,$6)`, [guildId, question, normalizeText(question), answer, knowledgeEntryId ?? null, entityKeyFromName(entityName)]);
    }
    async searchFaq(guildId, question, visibleChannelIds, limit = 3) {
        const q = normalizeText(question);
        if (!q)
            return [];
        const rows = (await db.query(`SELECT f.*,k.source_channel_id,k.source_message_id,k.source_created_at,k.category AS knowledge_category,k.audience,k.entity_name,
      GREATEST(similarity(f.normalized_question,$2),similarity(lower(f.canonical_question),$2))
      + CASE WHEN k.entity_name IS NULL THEN 0.07 WHEN similarity(lower(k.entity_name),$2)>=0.38 THEN 0.22 ELSE -0.10 END AS score
      FROM faq_entries f LEFT JOIN knowledge_entries k ON k.id=f.knowledge_entry_id
      WHERE f.guild_id=$1 AND f.active=TRUE
        AND (f.knowledge_entry_id IS NULL OR (k.active=TRUE AND k.authoritative=TRUE AND k.lifecycle_status='active' AND (k.valid_from IS NULL OR k.valid_from<=NOW()) AND (k.valid_until IS NULL OR k.valid_until>NOW())
          AND (cardinality(k.source_role_ids)=0 OR k.source_is_owner=TRUE OR k.source_role_ids && ARRAY(
            SELECT role_id FROM trusted_roles WHERE guild_id=$1
            UNION
            SELECT role_id FROM member_identity_roles WHERE guild_id=$1 AND identity_type='FOUNDER'
          ))
          AND (k.audience='PUBLIC' OR (k.audience='SOURCE_CHANNEL' AND COALESCE(k.visibility_channel_id,k.source_channel_id)=ANY($3::text[])))))
      ORDER BY score DESC,f.hit_count DESC,f.updated_at DESC LIMIT $4`, [guildId, q, visibleChannelIds, limit])).rows;
        return rows.map(r => ({ ...r, score: Number(r.score) }));
    }
    async hitFaq(id) { await db.query('UPDATE faq_entries SET hit_count=hit_count+1,updated_at=NOW() WHERE id=$1', [id]); }
    async adminRecent(guildId, limit = 20) { return (await db.query(`SELECT * FROM knowledge_entries WHERE guild_id=$1 ORDER BY COALESCE(source_created_at,learned_at) DESC LIMIT $2`, [guildId, limit])).rows; }
    async adminSearch(guildId, query, limit = 20) {
        const q = normalizeText(query);
        return (await db.query(`SELECT *,GREATEST(similarity(normalized_text,$2),similarity(lower(COALESCE(subject,'')),$2),similarity(lower(COALESCE(entity_name,'')),$2)) AS score FROM knowledge_entries WHERE guild_id=$1 ORDER BY score DESC,COALESCE(source_created_at,learned_at) DESC LIMIT $3`, [guildId, q, limit])).rows;
    }
    async getByReference(guildId, reference) {
        const n = parseKnowledgeNumber(reference);
        if (n !== null)
            return (await db.query('SELECT * FROM knowledge_entries WHERE guild_id=$1 AND public_number=$2', [guildId, n])).rows[0] ?? null;
        if (isUuid(reference))
            return (await db.query('SELECT * FROM knowledge_entries WHERE guild_id=$1 AND id=$2::uuid', [guildId, reference.trim()])).rows[0] ?? null;
        return null;
    }
    async retractByReference(guildId, reference) {
        const row = await this.getByReference(guildId, reference);
        if (!row || !row.active)
            return false;
        const r = await db.query(`UPDATE knowledge_entries SET active=FALSE,lifecycle_status='retracted',updated_at=NOW() WHERE guild_id=$1 AND id=$2 AND active=TRUE`, [guildId, row.id]);
        if (r.rowCount)
            await db.query(`UPDATE faq_entries SET active=FALSE,updated_at=NOW() WHERE knowledge_entry_id=$1`, [row.id]);
        return !!r.rowCount;
    }
    async retract(guildId, id) { return this.retractByReference(guildId, id); }
    async getById(guildId, id) { return this.getByReference(guildId, id); }
    async markOwnerSources(guildId, ownerUserId) {
        const result = await db.query(`UPDATE knowledge_entries SET source_is_owner=TRUE,updated_at=NOW() WHERE guild_id=$1 AND source_user_id=$2 AND source_is_owner=FALSE`, [guildId, ownerUserId]);
        return result.rowCount ?? 0;
    }
    async retractBySourceMessage(guildId, messageId) {
        const ids = (await db.query(`SELECT id FROM knowledge_entries WHERE guild_id=$1 AND source_message_id=$2 AND active=TRUE`, [guildId, messageId])).rows.map(r => String(r.id));
        if (!ids.length)
            return;
        await db.query(`UPDATE knowledge_entries SET active=FALSE,lifecycle_status='retracted',updated_at=NOW() WHERE id=ANY($1::uuid[])`, [ids]);
        await db.query(`UPDATE faq_entries SET active=FALSE,updated_at=NOW() WHERE knowledge_entry_id=ANY($1::uuid[])`, [ids]);
    }
    async retractBySourceUser(guildId, userId) {
        const ids = (await db.query(`SELECT id FROM knowledge_entries WHERE guild_id=$1 AND source_user_id=$2 AND active=TRUE`, [guildId, userId])).rows.map(r => String(r.id));
        if (!ids.length)
            return 0;
        await db.query(`UPDATE knowledge_entries SET active=FALSE,lifecycle_status='retracted',updated_at=NOW() WHERE id=ANY($1::uuid[])`, [ids]);
        await db.query(`UPDATE faq_entries SET active=FALSE,updated_at=NOW() WHERE knowledge_entry_id=ANY($1::uuid[])`, [ids]);
        return ids.length;
    }
    async retractSourceEntriesNotRefreshedSince(guildId, messageId, since) {
        const ids = (await db.query(`SELECT id FROM knowledge_entries WHERE guild_id=$1 AND source_message_id=$2 AND active=TRUE AND updated_at<$3`, [guildId, messageId, since])).rows.map(r => String(r.id));
        if (!ids.length)
            return;
        await db.query(`UPDATE knowledge_entries SET active=FALSE,lifecycle_status='retracted',updated_at=NOW() WHERE id=ANY($1::uuid[])`, [ids]);
        await db.query(`UPDATE faq_entries SET active=FALSE,updated_at=NOW() WHERE knowledge_entry_id=ANY($1::uuid[])`, [ids]);
    }
}
