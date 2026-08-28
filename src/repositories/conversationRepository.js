import { db } from '../db/pool.js';
export class ConversationRepository {
    async add(guildId, channelId, messageId, userId, isBot, content, meta = {}) {
        await db.query(`INSERT INTO conversation_messages(guild_id,channel_id,message_id,user_id,is_bot,content,reply_to_message_id,reply_to_user_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(message_id) DO UPDATE SET
      content=EXCLUDED.content,
      reply_to_message_id=COALESCE(conversation_messages.reply_to_message_id,EXCLUDED.reply_to_message_id),
      reply_to_user_id=COALESCE(conversation_messages.reply_to_user_id,EXCLUDED.reply_to_user_id)`, [
            guildId, channelId, messageId, userId, isBot, content.slice(0, 4000), meta.replyToMessageId ?? null, meta.replyToUserId ?? null,
        ]);
    }
    async updateContent(guildId, messageId, content) {
        await db.query(`UPDATE conversation_messages SET content=$3 WHERE guild_id=$1 AND message_id=$2`, [guildId, messageId, content.slice(0, 4000)]);
    }
    async removeMessage(guildId, messageId) {
        await db.query(`DELETE FROM conversation_messages WHERE guild_id=$1 AND message_id=$2`, [guildId, messageId]);
    }
    async authorForMessage(guildId, messageId) {
        return String((await db.query(`SELECT user_id FROM conversation_messages WHERE guild_id=$1 AND message_id=$2 LIMIT 1`, [guildId, messageId])).rows[0]?.user_id ?? '') || null;
    }
    async recent(guildId, channelId, limit) {
        const rows = await db.query(`SELECT message_id,user_id,is_bot,content,created_at,reply_to_message_id,reply_to_user_id FROM conversation_messages WHERE guild_id=$1 AND channel_id=$2 ORDER BY created_at DESC LIMIT $3`, [guildId, channelId, limit]);
        return rows.rows.reverse();
    }
    async recentForUser(guildId, channelId, userId, limit) {
        const rows = await db.query(`SELECT message_id,user_id,is_bot,content,created_at,reply_to_message_id,reply_to_user_id
      FROM conversation_messages
      WHERE guild_id=$1 AND channel_id=$2
        AND (user_id=$3 OR (is_bot=TRUE AND reply_to_user_id=$3))
      ORDER BY created_at DESC LIMIT $4`, [guildId, channelId, userId, limit]);
        return rows.rows.reverse();
    }
    async recentForUserAcrossGuild(guildId, userId, limit) {
        const rows = await db.query(`SELECT message_id,user_id,is_bot,content,created_at,reply_to_message_id,reply_to_user_id
      FROM conversation_messages
      WHERE guild_id=$1 AND is_bot=FALSE AND user_id=$2
      ORDER BY created_at DESC LIMIT $3`, [guildId, userId, limit]);
        return rows.rows.reverse();
    }
    async searchForUserAcrossGuild(guildId, userId, terms, limit) {
        const clean = [...new Set(terms.map(x => x.trim().toLowerCase()).filter(x => x.length >= 2))].slice(0, 10);
        if (!clean.length)
            return [];
        const clauses = clean.map((_, i) => `LOWER(content) LIKE $${i + 4}`).join(' OR ');
        const score = clean.map((_, i) => `CASE WHEN LOWER(content) LIKE $${i + 4} THEN 1 ELSE 0 END`).join(' + ');
        const params = [guildId, userId, limit, ...clean.map(x => `%${x}%`)];
        const rows = await db.query(`SELECT message_id,user_id,is_bot,content,created_at,reply_to_message_id,reply_to_user_id
      FROM conversation_messages
      WHERE guild_id=$1 AND is_bot=FALSE AND user_id=$2
        AND (${clauses})
      ORDER BY (${score}) DESC, created_at DESC LIMIT $3`, params);
        return rows.rows.reverse();
    }
    async lastBotReplyToUser(guildId, channelId, userId) {
        const row = (await db.query(`SELECT created_at FROM conversation_messages
      WHERE guild_id=$1 AND channel_id=$2 AND is_bot=TRUE AND reply_to_user_id=$3
      ORDER BY created_at DESC LIMIT 1`, [guildId, channelId, userId])).rows[0];
        return row?.created_at ? new Date(row.created_at) : null;
    }
    async ambientHumans(guildId, channelId, excludeUserId, limit) {
        const rows = await db.query(`SELECT message_id,user_id,is_bot,content,created_at,reply_to_message_id,reply_to_user_id
      FROM conversation_messages
      WHERE guild_id=$1 AND channel_id=$2 AND is_bot=FALSE AND user_id<>$3
      ORDER BY created_at DESC LIMIT $4`, [guildId, channelId, excludeUserId, limit]);
        return rows.rows.reverse();
    }
    async activity(guildId, channelId, seconds = 120) {
        const row = (await db.query(`SELECT COUNT(*) FILTER(WHERE is_bot=FALSE)::int AS human,COUNT(*) FILTER(WHERE is_bot=TRUE)::int AS bot,COUNT(DISTINCT user_id) FILTER(WHERE is_bot=FALSE)::int AS unique_humans
      FROM conversation_messages WHERE guild_id=$1 AND channel_id=$2 AND created_at>=NOW()-($3::text||' seconds')::interval`, [guildId, channelId, String(seconds)])).rows[0];
        return { human: Number(row?.human ?? 0), bot: Number(row?.bot ?? 0), uniqueHumans: Number(row?.unique_humans ?? 0) };
    }
    async cleanup(retentionDays) {
        if (retentionDays <= 0)
            return;
        await db.query(`DELETE FROM conversation_messages WHERE created_at<NOW()-($1::text||' days')::interval`, [String(retentionDays)]);
    }
}
