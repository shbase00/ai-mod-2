import { PermissionsBitField } from 'discord.js';
import { ModerationRepository } from '../repositories/moderationRepository.js';
import { TrustedTeamService } from './trustedTeamService.js';
import { assessLinkSpam, extractHttpUrls } from '../core/linkSpam.js';
import { log } from '../core/logger.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
export class ModerationService {
    repo;
    trusted;
    settings;
    constructor(repo = new ModerationRepository(), trusted = new TrustedTeamService(), settings = new SettingsRepository()) {
        this.repo = repo;
        this.trusted = trusted;
        this.settings = settings;
    }
    async requestTeamReview(message, assessment) {
        if (!message.guildId)
            return;
        const claimed = await this.repo.claimReview({ guildId: message.guildId, messageId: message.id, userId: message.author.id, channelId: message.channelId, reason: assessment.reason }).catch(() => false);
        if (!claimed)
            return;
        const teamChannelId = await this.settings.getFirstChannel(message.guildId, 'TEAM_HELP').catch(() => null);
        if (!teamChannelId) {
            log('warn', 'suspicious_link_review_channel_missing', { guildId: message.guildId, messageId: message.id, userId: message.author.id, score: assessment.score, reason: assessment.reason });
            return;
        }
        const channel = await message.client.channels.fetch(teamChannelId).catch(() => null);
        if (!channel?.isSendable()) {
            log('warn', 'suspicious_link_review_channel_unavailable', { guildId: message.guildId, teamChannelId, messageId: message.id });
            return;
        }
        const domains = [...new Set(assessment.unsafe.map(x => x.domain))].slice(0, 5).join(', ');
        await channel.send({
            content: `**Suspicious link review needed**\nMember: <@${message.author.id}>\nChannel: <#${message.channelId}>\nDomains: ${domains || 'unknown'}\nSignal score: ${assessment.score} (automatic-action threshold: 6)\nReason: ${assessment.reason || 'borderline external-link signals'}\nMessage: ${message.url}\n\nNo strike was issued. Please review before clicking the link.`,
            allowedMentions: { parse: [] },
        }).catch(error => log('warn', 'suspicious_link_review_send_failed', { guildId: message.guildId, messageId: message.id, error: error instanceof Error ? error.message : String(error) }));
        await this.repo.logAction({ guildId: message.guildId, userId: message.author.id, messageId: message.id, channelId: message.channelId, action: 'link_review_requested', reason: assessment.reason, strikeCount: null }).catch(() => undefined);
    }
    async inspect(message, options = {}) {
        if (!message.guildId || !message.guild || !message.member || message.author.bot)
            return false;
        if (options.edited)
            await this.repo.clearMessageObservations(message.guildId, message.id).catch(() => undefined);
        if (!message.content.trim())
            return false;
        if ((await this.trusted.identity(message.member)) !== 'COMMUNITY')
            return false;
        const safeDomains = await this.repo.safeDomains(message.guildId);
        const extracted = extractHttpUrls(message.content, safeDomains);
        const unsafe = extracted.filter(x => !x.safe);
        if (!unsafe.length)
            return false;
        let recentExact = 0, recentDomain = 0;
        for (const url of unsafe) {
            const counts = await this.repo.recentLinkCounts(message.guildId, message.author.id, url.fingerprint, url.domain, 5, message.id);
            recentExact = Math.max(recentExact, counts.exact);
            recentDomain = Math.max(recentDomain, counts.domain);
        }
        const assessment = assessLinkSpam(message.content, safeDomains, recentExact, recentDomain);
        for (const url of unsafe)
            await this.repo.observeLink({ guildId: message.guildId, userId: message.author.id, messageId: message.id, channelId: message.channelId, url: url.normalized, domain: url.domain, fingerprint: url.fingerprint }).catch(() => undefined);
        if (!assessment.spam) {
            if (assessment.score >= 3) {
                await this.requestTeamReview(message, assessment);
                return true;
            }
            return false;
        }
        const me = message.guild.members.me;
        const canManage = !!me && ('permissionsFor' in message.channel) && !!message.channel.permissionsFor(me)?.has(PermissionsBitField.Flags.ManageMessages);
        let deleted = false;
        if (canManage && message.deletable) {
            try {
                await message.delete();
                deleted = true;
            }
            catch (error) {
                log('warn', 'spam_message_delete_failed', { guildId: message.guildId, messageId: message.id, error: error instanceof Error ? error.message : String(error) });
            }
        }
        const strike = await this.repo.issueStrike(message.guildId, message.author.id, message.id, assessment.reason);
        await this.repo.logAction({ guildId: message.guildId, userId: message.author.id, messageId: message.id, channelId: message.channelId, action: deleted ? 'spam_link_deleted_strike' : 'spam_link_strike_delete_failed', reason: assessment.reason, strikeCount: strike }).catch(() => undefined);
        if (strike >= 3) {
            let kicked = false;
            try {
                if (message.member.kickable) {
                    await message.member.kick(`Repeated spam links: ${assessment.reason}`);
                    kicked = true;
                    await this.repo.logAction({ guildId: message.guildId, userId: message.author.id, messageId: message.id, channelId: message.channelId, action: 'kick', reason: 'third spam-link strike', strikeCount: strike });
                }
            }
            catch (error) {
                log('error', 'spam_member_kick_failed', { guildId: message.guildId, userId: message.author.id, error: error instanceof Error ? error.message : String(error) });
            }
            if (message.channel.isSendable())
                await message.channel.send({ content: kicked ? `<@${message.author.id}> was kicked after the 3rd spam-link violation.` : `<@${message.author.id}> hit the 3rd spam-link violation, but I couldn't kick them. Team please check my Kick Members permission / role position.`, allowedMentions: { users: [message.author.id], roles: [], parse: [] } }).catch(() => undefined);
            return true;
        }
        if (message.channel.isSendable()) {
            const action = deleted ? 'spam link removed' : 'high-confidence spam link detected, but I could not delete the message';
            await message.channel.send({ content: `<@${message.author.id}> ${action} ⚠️ warning ${strike}/2 — a 3rd spam-link violation will result in a kick.`, allowedMentions: { users: [message.author.id], roles: [], parse: [] } }).catch(() => undefined);
        }
        return true;
    }
}
