import { AIService } from './aiService.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
import { TaskRepository } from '../repositories/taskRepository.js';
import { log } from '../core/logger.js';
import { communityVoiceInstructions } from '../core/chatStyle.js';
import { MessageReferenceRepository } from '../repositories/messageReferenceRepository.js';
export class TaskIntentService {
    ai;
    settings;
    tasks;
    references;
    constructor(ai = new AIService(), settings = new SettingsRepository(), tasks = new TaskRepository(), references = new MessageReferenceRepository()) {
        this.ai = ai;
        this.settings = settings;
        this.tasks = tasks;
        this.references = references;
    }
    looksLikeComposedCommunityPost(content) {
        const text = content.trim();
        if (text.length < 120)
            return false;
        const structured = /(?:\n|•|-\s|\d+\.|\bSUPPLY\b|\bPRICE\b|\bDATE\b|\bCHAIN\b|\bMINT DETAILS\b|\bGiveaway\b|\bFollow\b|\bLike\b|\bRetweet\b|\bDiscord\b|\bOpenSea\b|https?:\/\/)/i.test(text);
        const directInstruction = /(?:\b(?:post|announce|send|share|publish|schedule|remind|tell\s+people|say\s+that|drop\s+this)\b|اعلن|إعلن|اعلان|إعلان|انزل|نزل|ابعت|إبعت|قول\s*(?:للناس)?|ذكرني|فكرني|شاركه|شاركها)/u.test(text);
        return structured && !directInstruction;
    }
    likelyAction(content) {
        const text = content.trim();
        if (!text || this.looksLikeComposedCommunityPost(text))
            return false;
        return /\b(?:post\s+(?:this|that|it)|announce|announcement|remind|reminder|schedule|send|share\s+this|tell\s+everyone|tell\s+people|let\s+people\s+know|raid|engage|engagement|success\s+post|post\s+about|say\s+that)\b/i.test(text)
            || /(?:اعلن|إعلن|اعلان|إعلان|انزل|نزل|ابعت|إبعت|قول\s*(?:للناس)?|خلي\s*الناس|فكرني|ذكرني|جدول|رايد|انجيج|إنجيج|بوست|منشور|قول\s*لهم|اعمل\s*بوست)/u.test(text);
    }
    async handleTrusted(message, member) {
        if (!message.guildId || !this.likelyAction(message.content))
            return false;
        const guildSettings = await this.settings.getGuild(message.guildId);
        const timezone = String(guildSettings?.timezone ?? 'Africa/Cairo');
        const result = await this.ai.structured({ guildId: message.guildId, requestType: 'team_action', name: 'team_action', instructions: `Interpret natural-language instructions from a verified trusted Discord team member. Current UTC time: ${new Date().toISOString()}. Server timezone: ${timezone}. Only choose post_now or schedule when they clearly ask this bot to communicate something. Messages that already look like finished public copy, templates, mint details, or a posted announcement body are NOT by themselves an instruction unless the teammate also says to post/share/send them. Use ANNOUNCEMENT for announcements, ENGAGEMENT for raids/engage reminders, SUCCESS for success/community result posts, AI_WRITE for generic community posts, TEAM_HELP for team-only reminders. ACO is handled by a separate ACO Service bot and is never an action for this bot. Never ask for, accept, relay, forward, or pass OpenSea links/private keys to that service on the member's behalf. If just conversation choose none.`, input: message.content, schema: { type: 'object', properties: { action: { type: 'string', enum: ['none', 'post_now', 'schedule'] }, target_channel_kind: { type: ['string', 'null'], enum: ['ANNOUNCEMENT', 'ENGAGEMENT', 'SUCCESS', 'AI_WRITE', 'TEAM_HELP', null] }, scheduled_at_iso: { type: ['string', 'null'] }, content_instruction: { type: ['string', 'null'] } }, required: ['action', 'target_channel_kind', 'scheduled_at_iso', 'content_instruction'], additionalProperties: false }, maxOutputTokens: 220 });
        if (result.action === 'none')
            return false;
        const kind = result.target_channel_kind ?? 'AI_WRITE';
        const channelId = await this.settings.getFirstChannel(message.guildId, kind);
        if (!channelId) {
            await message.reply({ content: `I understood the request, but no ${kind} channel is configured yet.`, allowedMentions: { parse: [] } });
            return true;
        }
        const botName = String(guildSettings?.bot_display_name ?? 'Shaky');
        const rendered = await this.ai.generate({ guildId: message.guildId, requestType: 'announcement_generation', instructions: `${communityVoiceInstructions(botName)}
Turn the trusted team instruction into a concise Discord community message. Preserve all concrete facts exactly. Never invent. Make it sound natural and non-repetitive. Avoid repeating the same sentence or call to action in different wording. If the instruction is simply to get people to participate/join/check a linked place, write one short natural prompt, not a spammy hype block. Do not create mentions unless the source instruction literally includes them. Output only the message body.`, input: result.content_instruction ?? message.content, maxOutputTokens: 260 });
        const clean = rendered.trim().slice(0, 1900);
        if (!clean) {
            await message.reply({ content: 'i understood the request, but i could not render a clean message body', allowedMentions: { parse: [] } });
            return true;
        }
        if (result.action === 'post_now') {
            const c = await message.client.channels.fetch(channelId);
            if (c?.isSendable()) {
                const sent = await c.send({ content: clean, allowedMentions: { parse: [] } });
                if (['ANNOUNCEMENT', 'ENGAGEMENT', 'SUCCESS'].includes(kind))
                    await this.references.add({ guildId: message.guildId, channelId, messageId: sent.id, userId: sent.author.id, content: sent.content, kind: 'bot_official', sourceCreatedAt: sent.createdAt }).catch(() => undefined);
                await message.react('✅').catch(() => undefined);
            }
            return true;
        }
        if (result.action === 'schedule') {
            const when = result.scheduled_at_iso ? new Date(result.scheduled_at_iso) : null;
            if (!when || Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
                await message.reply({ content: "couldnt resolve a valid future time for that", allowedMentions: { parse: [] } });
                return true;
            }
            const preMinutes = Number(guildSettings?.team_prereminder_minutes ?? 30);
            const pre = new Date(when.getTime() - preMinutes * 60_000);
            await this.tasks.create({ guildId: message.guildId, taskType: kind.toLowerCase(), requestedBy: member.id, targetChannelId: channelId, scheduledAt: when, preremindAt: pre.getTime() > Date.now() ? pre : null, instructions: result.content_instruction ?? message.content, renderedContent: clean, sourceKey: `${message.guildId}:${message.id}:schedule` });
            await message.reply({ content: `scheduled for <t:${Math.floor(when.getTime() / 1000)}:F>`, allowedMentions: { parse: [] } });
            return true;
        }
        log('debug', 'unhandled_team_action', { action: result.action });
        return false;
    }
}
