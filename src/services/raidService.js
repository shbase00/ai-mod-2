import { PermissionsBitField } from 'discord.js';
import { AIService } from './aiService.js';
import { formatRaidType, looksLikeRaidCreationRequest, parseRaidRequest, roleNameFromHandle } from '../core/raid.js';
import { log } from '../core/logger.js';
function normalizeRoleName(name) { return name.trim().replace(/\s+/g, ' ').toLowerCase(); }
function safeRoleName(name) { return name.trim().replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').slice(0, 100) || 'Raid Reward'; }
export class RaidService {
    ai;
    constructor(ai = new AIService()) {
        this.ai = ai;
    }
    detectsIntent(content) { return looksLikeRaidCreationRequest(content); }
    findPingRole(message) {
        const mentioned = message.mentions.roles.first();
        if (mentioned)
            return mentioned;
        if (!message.guild)
            return null;
        const exact = message.guild.roles.cache.find(r => normalizeRoleName(r.name) === normalizeRoleName('Watcher 👀'));
        if (exact)
            return exact;
        return message.guild.roles.cache.find(r => /^watcher\b/i.test(r.name)) ?? null;
    }
    async resolveFields(message, base) {
        try {
            const parsed = await this.ai.structured({ ...(message.guildId ? { guildId: message.guildId } : {}), requestType: 'raid_setup_parse', name: 'raid_setup', instructions: `Extract settings for an Engage /tweet quest from a trusted team member's natural-language request. Never invent a project name from nowhere. reward_role_name should be the explicit collection/project/mint/page name if the user actually states one; otherwise null. actions may only contain Like, Retweet, Comment. If no interaction type is stated, return an empty actions array. duration_hours and total_points should be null unless explicitly stated.`, input: message.content, schema: { type: 'object', properties: { reward_role_name: { type: ['string', 'null'] }, actions: { type: 'array', items: { type: 'string', enum: ['Like', 'Retweet', 'Comment'] }, maxItems: 3 }, duration_hours: { type: ['integer', 'null'] }, total_points: { type: ['integer', 'null'] } }, required: ['reward_role_name', 'actions', 'duration_hours', 'total_points'], additionalProperties: false }, maxOutputTokens: 180 });
            const uniqueActions = [...new Set(parsed.actions)];
            return { roleName: safeRoleName(parsed.reward_role_name ?? base.rewardRoleName ?? roleNameFromHandle(base.pageHandle)), actions: uniqueActions.length ? uniqueActions : base.actions, durationHours: parsed.duration_hours == null ? base.durationHours : Math.max(1, Math.min(168, parsed.duration_hours)), totalPoints: parsed.total_points == null ? base.totalPoints : Math.max(0, Math.min(999, parsed.total_points)) };
        }
        catch (error) {
            log('warn', 'raid_setup_ai_parse_failed', { guildId: message.guildId, messageId: message.id, error: error instanceof Error ? error.message : String(error) });
            return { roleName: base.rewardRoleName, actions: base.actions, durationHours: base.durationHours, totalPoints: base.totalPoints };
        }
    }
    async ensureRewardRole(guild, name, tweetUrl) {
        const normalized = normalizeRoleName(name);
        const existing = guild.roles.cache.find(r => !r.managed && normalizeRoleName(r.name) === normalized);
        if (existing)
            return { role: existing, created: false, warning: null };
        const me = guild.members.me;
        if (!me?.permissions.has(PermissionsBitField.Flags.ManageRoles))
            return { role: null, created: false, warning: 'I need **Manage Roles** to create the reward role automatically.' };
        try {
            const role = await guild.roles.create({ name: safeRoleName(name), permissions: [], mentionable: false, hoist: false, reason: `Shaky Engage raid reward role for ${tweetUrl}` });
            return { role, created: true, warning: null };
        }
        catch (error) {
            return { role: null, created: false, warning: `Could not create the reward role: ${error instanceof Error ? error.message : String(error)}` };
        }
    }
    async maybePrepare(message) {
        if (!message.guildId || !message.guild || !this.detectsIntent(message.content))
            return false;
        const base = parseRaidRequest(message.content);
        if (!base)
            return false;
        const resolved = await this.resolveFields(message, base);
        const reward = await this.ensureRewardRole(message.guild, resolved.roleName, base.tweetUrl);
        const pingRole = this.findPingRole(message);
        const rewardValue = reward.role ? `<@&${reward.role.id}>` : `${resolved.roleName} (create/select this role)`;
        const pingValue = pingRole ? `<@&${pingRole.id}>` : '@Watcher 👀 (role not found)';
        const lines = [
            'raid setup ready ✅',
            reward.created ? `created reward role: ${rewardValue}` : `reward role: ${rewardValue}`,
            '',
            '**Engage `/tweet` values**',
            `tweet_url: ${base.tweetUrl}`,
            `type: ${formatRaidType(resolved.actions)}`,
            `duration: ${resolved.durationHours} hour${resolved.durationHours === 1 ? '' : 's'}`,
            `assign-role: ${rewardValue}`,
            `ping-role: ${pingValue}`,
            `total-points: ${resolved.totalPoints}`,
            '',
            'Discord only lets a user invoke another app\'s slash command, so I can prepare everything and create/reuse the role, but I cannot press Engage\'s `/tweet` command as the other bot.',
        ];
        if (reward.warning)
            lines.push(`⚠️ ${reward.warning}`);
        if (!pingRole)
            lines.push('⚠️ I could not find the Watcher role automatically; mention the ping role in your request or select it in Engage.');
        await message.reply({ content: lines.join('\n').slice(0, 1900), allowedMentions: { parse: [] } });
        return true;
    }
}
