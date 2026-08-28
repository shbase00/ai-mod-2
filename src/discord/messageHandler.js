import { SettingsRepository } from '../repositories/settingsRepository.js';
import { AnalyticsRepository } from '../repositories/analyticsRepository.js';
import { TrustedTeamService } from '../services/trustedTeamService.js';
import { KnowledgeService } from '../services/knowledgeService.js';
import { TeamEscalationService } from '../services/teamEscalationService.js';
import { TaskIntentService } from '../services/taskIntentService.js';
import { ParticipationService } from '../services/participationService.js';
import { ConversationService } from '../services/conversationService.js';
import { EngagementService } from '../services/engagementService.js';
import { isMeaningfulMessage, looksSpammy } from '../core/text.js';
import { env } from '../config/env.js';
import { log } from '../core/logger.js';
import { MessageReferenceRepository } from '../repositories/messageReferenceRepository.js';
import { searchableMessageText } from '../core/messageText.js';
import { ModerationService } from '../services/moderationService.js';
import { RaidService } from '../services/raidService.js';
import { isAcoOperationRequest } from '../core/acoBoundary.js';
const settings = new SettingsRepository();
const analytics = new AnalyticsRepository();
const trusted = new TrustedTeamService(settings);
const knowledge = new KnowledgeService();
const escalation = new TeamEscalationService(settings, undefined, knowledge, trusted);
const teamActions = new TaskIntentService();
const participation = new ParticipationService(settings);
const conversations = new ConversationService(undefined, undefined, knowledge, escalation, settings);
const engagement = new EngagementService(settings);
const references = new MessageReferenceRepository();
const moderation = new ModerationService(undefined, trusted);
const raids = new RaidService();
const memberConversationQueues = new Map();
async function inMemberConversationQueue(key, task) {
    const previous = memberConversationQueues.get(key) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(task);
    memberConversationQueues.set(key, current);
    try {
        await current;
    }
    finally {
        if (memberConversationQueues.get(key) === current)
            memberConversationQueues.delete(key);
    }
}
export async function handleMessage(message) {
    const guild = message.guild;
    if (!message.guildId || !guild || !message.member)
        return;
    await settings.ensureGuild(message.guildId, env.timezone, env.participationLevel, env.teamPrereminderMinutes);
    // Bot-authored source references are indexed explicitly at the operation that created
    // them (announcement, success post, trusted-team resolution). This prevents
    // ordinary Shaky chat from becoming an "official source" merely because it happened in
    // an announcement/engagement channel.
    if (message.author.bot)
        return;
    if (!message.content.trim())
        return;
    // Link moderation runs before analytics/conversation ingestion so deleted spam cannot
    // pollute chat context, knowledge retrieval, or activity quality signals.
    if (await moderation.inspect(message))
        return;
    const memberType = await trusted.classify(message.member);
    const memberTrusted = await trusted.isTrusted(message.member);
    const acoOperational = isAcoOperationRequest(message.content);
    // Identity and authority are deliberately separate. A TEAM role tells Whale who the
    // speaker is, but only TRUSTED authority may create official knowledge or execute
    // privileged operational flows.
    if (memberTrusted && !acoOperational) {
        const searchable = searchableMessageText(message);
        if (searchable)
            await references.add({ guildId: message.guildId, channelId: message.channelId, messageId: message.id, userId: message.author.id, content: searchable, kind: 'trusted_team', sourceCreatedAt: message.createdAt, sourceRoleIds: [...message.member.roles.cache.keys()], sourceIsOwner: message.author.id === guild.ownerId }).catch(() => undefined);
        else
            await references.remove(message.id).catch(() => undefined);
    }
    await analytics.upsertMember(message.guildId, message.author.id, memberType, message.member.joinedAt ?? undefined);
    await analytics.recordMessage(message.guildId, message.author.id, isMeaningfulMessage(message.content), looksSpammy(message.content), !!message.reference?.messageId);
    await conversations.record(message, false);
    if (message.reference?.messageId && memberType === 'COMMUNITY' && message.content.trim().length >= 20) {
        try {
            const parent = await message.channel.messages.fetch(message.reference.messageId);
            if (/[?؟]/u.test(parent.content) && isMeaningfulMessage(message.content))
                await analytics.recordHelpful(message.guildId, message.author.id);
        }
        catch { /* unavailable */ }
    }
    if (await escalation.maybeResolve(message, message.client))
        return;
    let handledTeamAction = false;
    if (memberTrusted && !acoOperational) {
        try {
            if (await raids.maybePrepare(message))
                return;
        }
        catch (error) {
            log('error', 'raid_setup_failed', { guildId: message.guildId, messageId: message.id, error: error instanceof Error ? error.message : String(error) });
        }
        try {
            handledTeamAction = await teamActions.handleTrusted(message, message.member);
        }
        catch (error) {
            log('error', 'team_action_failed', { guildId: message.guildId, messageId: message.id, error: error instanceof Error ? error.message : String(error) });
        }
        try {
            await engagement.maybePromote(message);
        }
        catch (error) {
            log('warn', 'engagement_promotion_failed', { guildId: message.guildId, messageId: message.id, error: error instanceof Error ? error.message : String(error) });
        }
        try {
            await knowledge.extractTrusted(message);
        }
        catch (error) {
            log('warn', 'trusted_knowledge_extraction_failed', { guildId: message.guildId, messageId: message.id, error: error instanceof Error ? error.message : String(error) });
        }
        if (handledTeamAction)
            return;
    }
    await inMemberConversationQueue(`${message.guildId}:${message.author.id}`, async () => {
        if (!(await participation.shouldReply(message)))
            return;
        try {
            const result = await conversations.respond(message);
            if (result === 'replied')
                participation.markReply(message.guildId, message.channelId, message.author.id);
        }
        catch (error) {
            log('error', 'conversation_failed', { guildId: message.guildId, channelId: message.channelId, messageId: message.id, error: error instanceof Error ? error.message : String(error) });
        }
    });
}
export async function handleMessageUpdate(message) {
    const guild = message.guild;
    if (!message.guildId || !guild)
        return;
    if (message.author.id === message.client.user.id) {
        const searchable = searchableMessageText(message);
        if (searchable)
            await references.updateExisting(message.id, searchable).catch(() => undefined);
        if (message.content.trim())
            await conversations.updateContent(message.guildId, message.id, message.content).catch(() => undefined);
        else
            await conversations.removeMessage(message.guildId, message.id).catch(() => undefined);
        return;
    }
    if (message.author.bot)
        return;
    const member = message.member ?? await guild.members.fetch(message.author.id).catch(() => null);
    if (!member)
        return;
    // Edits are a fresh moderation event. A harmless message must not become a phishing
    // carrier after creation without going through the exact same delete/strike path.
    if (await moderation.inspect(message, { edited: true })) {
        await Promise.allSettled([references.remove(message.id), knowledge.retractSourceMessage(message.guildId, message.id), conversations.removeMessage(message.guildId, message.id)]);
        return;
    }
    if (message.content.trim())
        await conversations.updateContent(message.guildId, message.id, message.content).catch(() => undefined);
    else
        await conversations.removeMessage(message.guildId, message.id).catch(() => undefined);
    const memberTrusted = await trusted.isTrusted(member);
    if (memberTrusted && isAcoOperationRequest(message.content)) {
        await Promise.allSettled([references.remove(message.id), knowledge.retractSourceMessage(message.guildId, message.id)]);
        return;
    }
    if (!memberTrusted) {
        // If authority was removed after the original message was learned, an edit by that
        // now-untrusted member must not leave the old statement active as official truth.
        await Promise.allSettled([references.remove(message.id), knowledge.retractSourceMessage(message.guildId, message.id)]);
        return;
    }
    const searchable = searchableMessageText(message);
    if (searchable)
        await references.add({ guildId: message.guildId, channelId: message.channelId, messageId: message.id, userId: message.author.id, content: searchable, kind: 'trusted_team', sourceCreatedAt: message.createdAt, sourceRoleIds: [...member.roles.cache.keys()], sourceIsOwner: message.author.id === guild.ownerId }).catch(() => undefined);
    else
        await references.remove(message.id).catch(() => undefined);
    if (message.content.trim() && (knowledge.shouldExtract(message.content) || message.author.id === guild.ownerId)) {
        const editStartedAt = new Date();
        try {
            await knowledge.extractTrusted(message);
            await knowledge.retractSourceEntriesNotRefreshedSince(message.guildId, message.id, editStartedAt);
        }
        catch (error) {
            log('warn', 'trusted_knowledge_edit_extract_failed', { guildId: message.guildId, messageId: message.id, error: error instanceof Error ? error.message : String(error) });
        }
    }
    else {
        await knowledge.retractSourceMessage(message.guildId, message.id).catch(() => undefined);
    }
}
export async function handleMessageDelete(guildId, messageId) {
    await Promise.allSettled([references.remove(messageId), knowledge.retractSourceMessage(guildId, messageId), conversations.removeMessage(guildId, messageId)]);
}
