import { ChannelType, PermissionsBitField } from 'discord.js';
import { db } from '../db/pool.js';
import { KnowledgeService } from './knowledgeService.js';
import { TrustedTeamService } from './trustedTeamService.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
import { log } from '../core/logger.js';
import { MessageReferenceRepository } from '../repositories/messageReferenceRepository.js';
import { searchableMessageText, botPublishedReferenceKind } from '../core/messageText.js';
import { scopedGuilds } from '../core/guildScope.js';
import { isAcoOperationRequest } from '../core/acoBoundary.js';
export class HistoryBackfillService {
    client;
    settings;
    trusted;
    knowledge;
    references;
    timer = null;
    running = false;
    constructor(client, settings = new SettingsRepository(), trusted = new TrustedTeamService(settings), knowledge = new KnowledgeService(), references = new MessageReferenceRepository()) {
        this.client = client;
        this.settings = settings;
        this.trusted = trusted;
        this.knowledge = knowledge;
        this.references = references;
    }
    start() { if (this.timer)
        return; void this.tick(); this.timer = setInterval(() => void this.tick(), 5 * 60 * 1000); }
    stop() { if (this.timer)
        clearInterval(this.timer); this.timer = null; }
    async tick() { if (this.running)
        return; this.running = true; try {
        for (const guild of scopedGuilds(this.client))
            await this.scanGuild(guild);
    }
    catch (error) {
        log('warn', 'history_backfill_tick_failed', { error: error instanceof Error ? error.message : String(error) });
    }
    finally {
        this.running = false;
    } }
    async scanGuild(guild) {
        const official = new Map();
        for (const kind of ['ANNOUNCEMENT', 'ENGAGEMENT', 'SUCCESS'])
            for (const id of await this.settings.getChannels(guild.id, kind)) {
                const set = official.get(id) ?? new Set();
                set.add(kind);
                official.set(id, set);
            }
        const channels = await guild.channels.fetch();
        for (const channel of channels.values()) {
            if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type))
                continue;
            const me = guild.members.me;
            if (!me)
                continue;
            const perms = channel.permissionsFor(me);
            if (!perms?.has(PermissionsBitField.Flags.ViewChannel) || !perms.has(PermissionsBitField.Flags.ReadMessageHistory))
                continue;
            await this.scanChannel(guild, channel, official.get(channel.id) ?? new Set());
        }
    }
    async getState(guildId, channelId) {
        const row = (await db.query(`SELECT next_before_message_id,completed,latest_seen_message_id FROM history_backfill_state WHERE guild_id=$1 AND channel_id=$2`, [guildId, channelId])).rows[0];
        return row ? { next_before_message_id: row.next_before_message_id ? String(row.next_before_message_id) : null, completed: Boolean(row.completed), latest_seen_message_id: row.latest_seen_message_id ? String(row.latest_seen_message_id) : null } : { next_before_message_id: null, completed: false, latest_seen_message_id: null };
    }
    async saveProgress(input) {
        await db.query(`INSERT INTO history_backfill_state(guild_id,channel_id,next_before_message_id,completed,latest_seen_message_id,latest_seen_at,scanned_messages,trusted_candidates,extracted_facts,completed_at)
      VALUES($1::text,$2::text,$3::text,$4::boolean,$5::text,CASE WHEN $5::text IS NOT NULL THEN NOW() ELSE NULL END,$6::bigint,$7::bigint,$8::bigint,CASE WHEN $4::boolean THEN NOW() ELSE NULL END)
      ON CONFLICT(guild_id,channel_id) DO UPDATE SET
        next_before_message_id=COALESCE(EXCLUDED.next_before_message_id,history_backfill_state.next_before_message_id),
        completed=EXCLUDED.completed,
        latest_seen_message_id=COALESCE(EXCLUDED.latest_seen_message_id,history_backfill_state.latest_seen_message_id),
        latest_seen_at=CASE WHEN EXCLUDED.latest_seen_message_id IS NOT NULL THEN NOW() ELSE history_backfill_state.latest_seen_at END,
        scanned_messages=history_backfill_state.scanned_messages+EXCLUDED.scanned_messages,
        trusted_candidates=history_backfill_state.trusted_candidates+EXCLUDED.trusted_candidates,
        extracted_facts=history_backfill_state.extracted_facts+EXCLUDED.extracted_facts,
        completed_at=CASE WHEN EXCLUDED.completed THEN NOW() ELSE NULL END,
        updated_at=NOW()`, [input.guildId, input.channelId, input.before ?? null, input.completed, input.latest ?? null, input.scanned ?? 0, input.candidates ?? 0, input.facts ?? 0]);
    }
    async processMessages(guild, messages, officialKinds) {
        const candidates = [];
        const references = [];
        for (const message of messages) {
            const searchable = searchableMessageText(message);
            if (!searchable)
                continue;
            if (message.author.id === this.client.user?.id) {
                const kind = botPublishedReferenceKind(message, officialKinds);
                if (kind)
                    references.push({ guildId: guild.id, channelId: message.channelId, messageId: message.id, userId: message.author.id, content: searchable, kind, sourceCreatedAt: message.createdAt });
                continue;
            }
            if (message.author.bot)
                continue;
            let member = message.member;
            if (!member)
                member = await guild.members.fetch(message.author.id).catch(() => null);
            if (!member || !(await this.trusted.isTrusted(member)))
                continue;
            if (isAcoOperationRequest(message.content))
                continue;
            references.push({ guildId: guild.id, channelId: message.channelId, messageId: message.id, userId: message.author.id, content: searchable, kind: 'trusted_team', sourceCreatedAt: message.createdAt, sourceRoleIds: [...member.roles.cache.keys()], sourceIsOwner: message.author.id === guild.ownerId });
            if (message.content.trim() && (this.knowledge.shouldExtract(message.content) || message.author.id === guild.ownerId))
                candidates.push(message);
        }
        if (references.length)
            await this.references.addMany(references).catch(error => log('warn', 'history_reference_index_failed', { guildId: guild.id, error: error instanceof Error ? error.message : String(error) }));
        // Extraction failure must NOT advance the channel cursor. Let it bubble to the tick
        // boundary so this exact page is retried later; message-reference inserts are idempotent.
        let facts = 0;
        if (candidates.length)
            facts = await this.knowledge.extractTrustedHistoryBatch(candidates);
        return { candidates: candidates.length, facts };
    }
    async catchUp(guild, channel, state, officialKinds) {
        if (!state.latest_seen_message_id)
            return state;
        let after = state.latest_seen_message_id;
        for (let page = 0; page < 20; page++) {
            const batch = await channel.messages.fetch({ limit: 100, after });
            if (!batch.size)
                break;
            const messages = [...batch.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
            const result = await this.processMessages(guild, messages, officialKinds);
            const newest = messages[messages.length - 1];
            if (!newest)
                break;
            after = newest.id;
            await this.saveProgress({ guildId: guild.id, channelId: channel.id, completed: state.completed, latest: newest.id, scanned: batch.size, candidates: result.candidates, facts: result.facts });
            if (batch.size < 100)
                break;
        }
        return { ...state, latest_seen_message_id: after };
    }
    async scanChannel(guild, channel, officialKinds) {
        let state = await this.getState(guild.id, channel.id);
        state = await this.catchUp(guild, channel, state, officialKinds);
        if (state.completed)
            return;
        log('info', 'history_backfill_channel_start', { guildId: guild.id, channelId: channel.id, before: state.next_before_message_id });
        let pages = 0;
        while (!state.completed && pages++ < 3) {
            const batch = await channel.messages.fetch(state.next_before_message_id ? { limit: 100, before: state.next_before_message_id } : { limit: 100 });
            if (!batch.size) {
                await this.saveProgress({ guildId: guild.id, channelId: channel.id, before: state.next_before_message_id, completed: true });
                return;
            }
            const messages = [...batch.values()].sort((a, b) => b.createdTimestamp - a.createdTimestamp);
            const result = await this.processMessages(guild, messages, officialKinds);
            const oldest = messages.reduce((a, b) => a.createdTimestamp < b.createdTimestamp ? a : b);
            const newest = messages.reduce((a, b) => a.createdTimestamp > b.createdTimestamp ? a : b);
            const completed = batch.size < 100;
            await this.saveProgress({ guildId: guild.id, channelId: channel.id, before: oldest.id, completed, latest: state.latest_seen_message_id ? null : newest.id, scanned: batch.size, candidates: result.candidates, facts: result.facts });
            state = { next_before_message_id: oldest.id, completed, latest_seen_message_id: state.latest_seen_message_id ?? newest.id };
            log('info', 'history_backfill_progress', { guildId: guild.id, channelId: channel.id, scanned: batch.size, trustedCandidates: result.candidates, facts: result.facts, completed });
        }
    }
}
