import { db } from '../db/pool.js';
const TTL = 30_000;
const guildCache = new Map();
const trustedCache = new Map();
const channelCache = new Map();
const identityRoleCache = new Map();
function cached(map, key) {
    const hit = map.get(key);
    if (!hit)
        return null;
    if (hit.expires < Date.now()) {
        map.delete(key);
        return null;
    }
    return hit.value;
}
function setCache(map, key, value) { map.set(key, { value, expires: Date.now() + TTL }); return value; }
function invalidateGuild(guildId) {
    guildCache.delete(guildId);
    trustedCache.delete(guildId);
    identityRoleCache.delete(guildId);
    for (const key of channelCache.keys())
        if (key.startsWith(`${guildId}:`))
            channelCache.delete(key);
}
export class SettingsRepository {
    async ensureGuild(guildId, timezone, engagementLevel, prereminderMinutes) {
        await db.query(`INSERT INTO guild_settings(guild_id, timezone, engagement_level, team_prereminder_minutes)
       VALUES ($1,$2,$3,$4) ON CONFLICT (guild_id) DO NOTHING`, [guildId, timezone, engagementLevel, prereminderMinutes]);
    }
    async getGuild(guildId) {
        const hit = cached(guildCache, guildId);
        if (hit)
            return hit;
        const value = (await db.query('SELECT * FROM guild_settings WHERE guild_id=$1', [guildId])).rows[0] ?? null;
        return setCache(guildCache, guildId, value);
    }
    async setBotDisplayName(guildId, name) {
        const clean = name.trim().slice(0, 40);
        if (!clean)
            throw new Error('Bot display name cannot be empty');
        await db.query('UPDATE guild_settings SET bot_display_name=$2, updated_at=NOW() WHERE guild_id=$1', [guildId, clean]);
        invalidateGuild(guildId);
    }
    async setMorningGreetingRole(guildId, roleId) { await db.query('UPDATE guild_settings SET morning_greeting_role_id=$2, updated_at=NOW() WHERE guild_id=$1', [guildId, roleId]); invalidateGuild(guildId); }
    async setProactiveChat(guildId, enabled) { await db.query('UPDATE guild_settings SET proactive_chat_enabled=$2, updated_at=NOW() WHERE guild_id=$1', [guildId, enabled]); invalidateGuild(guildId); }
    async setTimezone(guildId, timezone) { Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date()); await db.query('UPDATE guild_settings SET timezone=$2,updated_at=NOW() WHERE guild_id=$1', [guildId, timezone]); invalidateGuild(guildId); }
    async setEngagementLevel(guildId, level) { await db.query('UPDATE guild_settings SET engagement_level=$2,updated_at=NOW() WHERE guild_id=$1', [guildId, Math.max(0, Math.min(1, level))]); invalidateGuild(guildId); }
    async setGreetingTime(guildId, kind, value) { if (!['morning_time', 'evening_time'].includes(kind))
        throw new Error('Invalid greeting time kind'); await db.query(`UPDATE guild_settings SET ${kind}=$2,updated_at=NOW() WHERE guild_id=$1`, [guildId, value]); invalidateGuild(guildId); }
    async setGeneralSettings(guildId, input) {
        const clean = input.botDisplayName.trim().slice(0, 40);
        if (!clean)
            throw new Error('Bot display name cannot be empty');
        Intl.DateTimeFormat('en-US', { timeZone: input.timezone }).format(new Date());
        const level = Math.max(0, Math.min(1, input.engagementLevel));
        await db.query(`UPDATE guild_settings SET bot_display_name=$2,timezone=$3,engagement_level=$4,updated_at=NOW() WHERE guild_id=$1`, [guildId, clean, input.timezone, level]);
        invalidateGuild(guildId);
    }
    async setGreetingTimes(guildId, morning, evening) { await db.query(`UPDATE guild_settings SET morning_time=$2,evening_time=$3,updated_at=NOW() WHERE guild_id=$1`, [guildId, morning, evening]); invalidateGuild(guildId); }
    async addTrustedRole(guildId, roleId) { await db.query('INSERT INTO trusted_roles(guild_id,role_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [guildId, roleId]); trustedCache.delete(guildId); }
    async removeTrustedRole(guildId, roleId) { await db.query('DELETE FROM trusted_roles WHERE guild_id=$1 AND role_id=$2', [guildId, roleId]); trustedCache.delete(guildId); }
    async setTrustedRoles(guildId, roleIds, ownerUserId) {
        const next = [...new Set(roleIds)];
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            const previous = (await client.query('SELECT role_id FROM trusted_roles WHERE guild_id=$1 FOR UPDATE', [guildId])).rows.map(r => String(r.role_id));
            await client.query('DELETE FROM trusted_roles WHERE guild_id=$1', [guildId]);
            for (const roleId of next)
                await client.query('INSERT INTO trusted_roles(guild_id,role_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [guildId, roleId]);
            const removed = previous.filter(role => !next.includes(role));
            if (removed.length) {
                const founders = (await client.query(`SELECT role_id FROM member_identity_roles WHERE guild_id=$1 AND identity_type='FOUNDER'`, [guildId])).rows.map(r => String(r.role_id));
                const authority = [...new Set([...next, ...founders])];
                const ids = (await client.query(`SELECT id FROM knowledge_entries WHERE guild_id=$1 AND active=TRUE AND source_role_ids && $2::text[] AND NOT (source_role_ids && $3::text[]) AND ($4::text IS NULL OR source_user_id<>$4)`, [guildId, removed, authority, ownerUserId ?? null])).rows.map(r => String(r.id));
                if (ids.length) {
                    await client.query(`UPDATE knowledge_entries SET active=FALSE,lifecycle_status='retracted',updated_at=NOW() WHERE id=ANY($1::uuid[])`, [ids]);
                    await client.query(`UPDATE faq_entries SET active=FALSE,updated_at=NOW() WHERE knowledge_entry_id=ANY($1::uuid[])`, [ids]);
                }
                await client.query(`DELETE FROM message_references WHERE guild_id=$1 AND kind='trusted_team' AND source_role_ids && $2::text[] AND NOT (source_role_ids && $3::text[]) AND ($4::text IS NULL OR user_id<>$4)`, [guildId, removed, authority, ownerUserId ?? null]);
            }
            await client.query('COMMIT');
        }
        catch (error) {
            await client.query('ROLLBACK');
            throw error;
        }
        finally {
            client.release();
            trustedCache.delete(guildId);
        }
    }
    async resetHistoryBackfill(guildId) { await db.query(`UPDATE history_backfill_state SET next_before_message_id=NULL,completed=FALSE,updated_at=NOW(),completed_at=NULL WHERE guild_id=$1`, [guildId]); }
    async getTrustedRoles(guildId) { const hit = cached(trustedCache, guildId); if (hit)
        return hit; return setCache(trustedCache, guildId, (await db.query('SELECT role_id FROM trusted_roles WHERE guild_id=$1', [guildId])).rows.map(r => String(r.role_id))); }
    async addIdentityRole(guildId, identityType, roleId) { await db.query(`INSERT INTO member_identity_roles(guild_id,role_id,identity_type) VALUES($1,$2,$3) ON CONFLICT(guild_id,role_id) DO UPDATE SET identity_type=EXCLUDED.identity_type,updated_at=NOW()`, [guildId, roleId, identityType]); identityRoleCache.delete(guildId); }
    async removeIdentityRole(guildId, roleId) { await db.query('DELETE FROM member_identity_roles WHERE guild_id=$1 AND role_id=$2', [guildId, roleId]); identityRoleCache.delete(guildId); }
    async setIdentityRoles(guildId, identityType, roleIds, ownerUserId) {
        const next = [...new Set(roleIds)];
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            const previous = (await client.query('SELECT role_id FROM member_identity_roles WHERE guild_id=$1 AND identity_type=$2 FOR UPDATE', [guildId, identityType])).rows.map(r => String(r.role_id));
            await client.query('DELETE FROM member_identity_roles WHERE guild_id=$1 AND identity_type=$2', [guildId, identityType]);
            for (const roleId of next)
                await client.query(`INSERT INTO member_identity_roles(guild_id,role_id,identity_type) VALUES($1,$2,$3) ON CONFLICT(guild_id,role_id) DO UPDATE SET identity_type=EXCLUDED.identity_type,updated_at=NOW()`, [guildId, roleId, identityType]);
            if (identityType === 'FOUNDER') {
                const removed = previous.filter(role => !next.includes(role));
                if (removed.length) {
                    const trusted = (await client.query('SELECT role_id FROM trusted_roles WHERE guild_id=$1', [guildId])).rows.map(r => String(r.role_id));
                    const authority = [...new Set([...next, ...trusted])];
                    const ids = (await client.query(`SELECT id FROM knowledge_entries WHERE guild_id=$1 AND active=TRUE AND source_role_ids && $2::text[] AND NOT (source_role_ids && $3::text[]) AND ($4::text IS NULL OR source_user_id<>$4)`, [guildId, removed, authority, ownerUserId ?? null])).rows.map(r => String(r.id));
                    if (ids.length) {
                        await client.query(`UPDATE knowledge_entries SET active=FALSE,lifecycle_status='retracted',updated_at=NOW() WHERE id=ANY($1::uuid[])`, [ids]);
                        await client.query(`UPDATE faq_entries SET active=FALSE,updated_at=NOW() WHERE knowledge_entry_id=ANY($1::uuid[])`, [ids]);
                    }
                    await client.query(`DELETE FROM message_references WHERE guild_id=$1 AND kind='trusted_team' AND source_role_ids && $2::text[] AND NOT (source_role_ids && $3::text[]) AND ($4::text IS NULL OR user_id<>$4)`, [guildId, removed, authority, ownerUserId ?? null]);
                }
            }
            await client.query('COMMIT');
        }
        catch (error) {
            await client.query('ROLLBACK');
            throw error;
        }
        finally {
            client.release();
            identityRoleCache.delete(guildId);
        }
    }
    async getIdentityRoles(guildId) { const hit = cached(identityRoleCache, guildId); if (hit)
        return hit; const result = { FOUNDER: [], TEAM: [], COMMUNITY: [], BOT: [] }; for (const row of (await db.query('SELECT role_id,identity_type FROM member_identity_roles WHERE guild_id=$1 ORDER BY identity_type,role_id', [guildId])).rows) {
        const type = String(row.identity_type);
        if (type in result)
            result[type].push(String(row.role_id));
    } return setCache(identityRoleCache, guildId, result); }
    async setSingleChannel(guildId, kind, channelId) { await this.replaceChannels(guildId, kind, [channelId]); }
    async addChannel(guildId, kind, channelId) { await db.query('INSERT INTO configured_channels(guild_id,kind,channel_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guildId, kind, channelId]); channelCache.delete(`${guildId}:${kind}`); }
    async removeChannel(guildId, kind, channelId) { await db.query('DELETE FROM configured_channels WHERE guild_id=$1 AND kind=$2 AND channel_id=$3', [guildId, kind, channelId]); channelCache.delete(`${guildId}:${kind}`); }
    async replaceChannels(guildId, kind, channelIds) { const client = await db.connect(); try {
        await client.query('BEGIN');
        await client.query('DELETE FROM configured_channels WHERE guild_id=$1 AND kind=$2', [guildId, kind]);
        for (const channelId of [...new Set(channelIds)])
            await client.query('INSERT INTO configured_channels(guild_id,kind,channel_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guildId, kind, channelId]);
        await client.query('COMMIT');
    }
    catch (error) {
        await client.query('ROLLBACK');
        throw error;
    }
    finally {
        client.release();
        channelCache.delete(`${guildId}:${kind}`);
    } }
    async getChannels(guildId, kind) { const key = `${guildId}:${kind}`; const hit = cached(channelCache, key); if (hit)
        return hit; return setCache(channelCache, key, (await db.query('SELECT channel_id FROM configured_channels WHERE guild_id=$1 AND kind=$2', [guildId, kind])).rows.map(r => String(r.channel_id))); }
    async getFirstChannel(guildId, kind) { return (await this.getChannels(guildId, kind))[0] ?? null; }
    async getAllChannels(guildId) { const rows = (await db.query('SELECT kind,channel_id FROM configured_channels WHERE guild_id=$1 ORDER BY kind', [guildId])).rows; const result = {}; for (const row of rows)
        (result[String(row.kind)] ??= []).push(String(row.channel_id)); return result; }
}
