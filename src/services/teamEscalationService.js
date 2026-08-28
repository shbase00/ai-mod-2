import { PermissionsBitField } from 'discord.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
import { PendingQuestionRepository } from '../repositories/pendingQuestionRepository.js';
import { KnowledgeService } from './knowledgeService.js';
import { TrustedTeamService } from './trustedTeamService.js';
import { AIService } from './aiService.js';
import { communityVoiceInstructions } from '../core/chatStyle.js';
import { log } from '../core/logger.js';
import { asksForMessageSource, stripDiscordJumpLinks } from '../core/discordLinks.js';
import { MessageReferenceRepository } from '../repositories/messageReferenceRepository.js';
export class TeamEscalationService {
    settings;
    pending;
    knowledge;
    trusted;
    ai;
    references;
    constructor(settings = new SettingsRepository(), pending = new PendingQuestionRepository(), knowledge = new KnowledgeService(), trusted = new TrustedTeamService(), ai = new AIService(), references = new MessageReferenceRepository()) {
        this.settings = settings;
        this.pending = pending;
        this.knowledge = knowledge;
        this.trusted = trusted;
        this.ai = ai;
        this.references = references;
    }
    async escalate(message) {
        if (!message.guildId)
            return;
        const teamChannelId = await this.settings.getFirstChannel(message.guildId, 'TEAM_HELP');
        if (!teamChannelId) {
            await message.reply({ content: "i don't have an official answer for that yet and the team channel isn't set up", allowedMentions: { parse: [] } });
            return;
        }
        const channel = await message.client.channels.fetch(teamChannelId);
        if (!channel?.isSendable()) {
            await message.reply({ content: "i don't have a confirmed answer for that yet", allowedMentions: { parse: [] } });
            return;
        }
        const row = await this.pending.create({ guild_id: message.guildId, original_channel_id: message.channelId, original_message_id: message.id, original_user_id: message.author.id, question: message.content, team_channel_id: teamChannelId });
        const prompt = await channel.send({ allowedMentions: { parse: [] }, content: `**Official answer needed**\nQuestion from <@${message.author.id}> in <#${message.channelId}>:\n> ${message.content.slice(0, 1500)}\n\nA trusted team member can reply to **this message** with the official answer. I'll save the information and answer them naturally.` });
        await this.pending.attachPrompt(row.id, prompt.id);
        try {
            const guildSettings = await this.settings.getGuild(message.guildId);
            const botName = String(guildSettings?.bot_display_name ?? 'Shaky');
            const waitText = await this.ai.generate({ guildId: message.guildId, requestType: 'team_escalation', instructions: `${communityVoiceInstructions(botName)}\nTell the member very briefly that you don't have a confirmed answer yet and you just asked the team. Apply the primary-English language policy from the voice rules. Keep it to one short casual reply; if the question is non-English, a brief same-language acknowledgement can come first and the rest should be English.`, input: message.content, maxOutputTokens: 70 });
            await message.reply({ content: waitText.slice(0, 500), allowedMentions: { parse: [] } });
        }
        catch {
            await message.reply({ content: "not 100% sure on that one yet, checking with the team", allowedMentions: { parse: [] } });
        }
    }
    async maybeResolve(message, client) {
        if (!message.guildId || !message.member || message.author.bot || !message.content.trim())
            return false;
        const teamChannelId = await this.settings.getFirstChannel(message.guildId, 'TEAM_HELP');
        if (message.channelId !== teamChannelId || !(await this.trusted.isTrusted(message.member)))
            return false;
        if (!message.reference?.messageId)
            return false;
        const pending = await this.pending.findByTeamReply(message.guildId, message.channelId, message.reference.messageId);
        if (!pending)
            return false;
        // A team answer should only become public if the original member asked in a channel
        // visible to @everyone. Holder/private-channel answers stay scoped to that original
        // channel even though the authoritative source reply itself lives in TEAM_HELP.
        const originalChannel = message.guild?.channels.cache.get(pending.original_channel_id);
        const publicToEveryone = !!(message.guild && originalChannel?.permissionsFor(message.guild.roles.everyone)?.has(PermissionsBitField.Flags.ViewChannel));
        await this.knowledge.saveTeamAnswer({
            guildId: message.guildId,
            question: pending.question,
            answer: message.content,
            channelId: message.channelId,
            messageId: message.id,
            userId: message.author.id,
            roleIds: [...message.member.roles.cache.keys()],
            sourceIsOwner: message.author.id === message.guild?.ownerId,
            sourceCreatedAt: message.createdAt,
            audience: publicToEveryone ? 'PUBLIC' : 'SOURCE_CHANNEL',
            visibilityChannelId: pending.original_channel_id,
        });
        await this.pending.resolve(pending.id, message.author.id, message.content);
        try {
            const channel = await client.channels.fetch(pending.original_channel_id);
            if (channel?.isSendable()) {
                const guildSettings = await this.settings.getGuild(message.guildId);
                const botName = String(guildSettings?.bot_display_name ?? 'Shaky');
                let natural = message.content;
                try {
                    natural = await this.ai.generate({ guildId: message.guildId, requestType: 'team_resolution', instructions: `${communityVoiceInstructions(botName)}\nAnswer the original member's question using the trusted team answer as authoritative information. Do not say "confirmed by the team" unless it is relevant. Do not copy the team answer word-for-word; use the facts naturally. Apply the primary-English language policy from the voice rules based on the ORIGINAL QUESTION. One or two short chat lines.`, input: `ORIGINAL QUESTION:\n${pending.question}\n\nTRUSTED TEAM ANSWER:\n${message.content}`, maxOutputTokens: 140 });
                }
                catch { /* exact answer fallback is safer than inventing */ }
                if (!asksForMessageSource(pending.question))
                    natural = stripDiscordJumpLinks(natural);
                let sent;
                try {
                    const original = await channel.messages.fetch(pending.original_message_id);
                    sent = await original.reply({ content: natural.slice(0, 1750), allowedMentions: { parse: [] } });
                }
                catch {
                    sent = await channel.send({ content: `<@${pending.original_user_id}> ${natural.slice(0, 1750)}`, allowedMentions: { parse: [], users: [pending.original_user_id] } });
                }
                // This specific bot message is a public/holder-facing rendering of a trusted-team
                // answer, so it is safe to index as an official reference. Ordinary bot chat is
                // never indexed this way.
                await this.references.add({ guildId: message.guildId, channelId: pending.original_channel_id, messageId: sent.id, userId: sent.author.id, content: natural, kind: 'official_reference', sourceCreatedAt: sent.createdAt }).catch(() => undefined);
            }
        }
        catch (error) {
            log('warn', 'team_resolution_reply_failed', { guildId: message.guildId, pendingId: pending.id, error: error instanceof Error ? error.message : String(error) });
        }
        await message.react('✅').catch(() => undefined);
        return true;
    }
}
