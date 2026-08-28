import { SettingsRepository } from '../repositories/settingsRepository.js';
import { AIService } from './aiService.js';
import { ConversationRepository } from '../repositories/conversationRepository.js';
import { SocialStateRepository } from '../repositories/socialStateRepository.js';
import { communityVoiceInstructions } from '../core/chatStyle.js';
import { log } from '../core/logger.js';
import { stripDiscordJumpLinks } from '../core/discordLinks.js';
import { looksLikeGreeting } from '../core/conversationSignals.js';
import { scopedGuilds } from '../core/guildScope.js';
import { writePolicyForChannel } from '../core/channelPolicy.js';
const lastCheck = new Map();
const DAILY_PROACTIVE_CAP = 2;
export class ProactiveChatService {
    client;
    settings;
    ai;
    conversations;
    social;
    constructor(client, settings = new SettingsRepository(), ai = new AIService(), conversations = new ConversationRepository(), social = new SocialStateRepository()) {
        this.client = client;
        this.settings = settings;
        this.ai = ai;
        this.conversations = conversations;
        this.social = social;
    }
    localParts(timeZone) {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
        const get = (type) => parts.find(p => p.type === type)?.value ?? '';
        return { date: `${get('year')}-${get('month')}-${get('day')}`, minute: Number(get('hour')) * 60 + Number(get('minute')) };
    }
    nearConfiguredGreeting(guildSettings) {
        const now = this.localParts(String(guildSettings.timezone)).minute;
        const values = [guildSettings.morning_time, guildSettings.evening_time].filter(Boolean).map((v) => String(v).slice(0, 5));
        for (const value of values) {
            const [hText = '', mText = ''] = value.split(':', 2);
            const h = Number(hText);
            const m = Number(mText);
            if (!Number.isFinite(h) || !Number.isFinite(m))
                continue;
            const scheduled = h * 60 + m;
            const raw = Math.abs(now - scheduled);
            const distance = Math.min(raw, 1440 - raw);
            if (distance <= 120)
                return true;
        }
        return false;
    }
    nextDelayMs(level) {
        // High engagement still means occasional, not repeated polling until a random roll wins.
        // At level 0.88 this is roughly 2.4–4.4h after the last human message; at low levels
        // it stretches toward 4–7h. The chosen timestamp is persisted so restarts do not reset it.
        const minHours = 4 - 1.8 * level;
        const maxHours = 7 - 3 * level;
        return (minHours + Math.random() * Math.max(0.5, maxHours - minHours)) * 60 * 60_000;
    }
    async tick() {
        const now = Date.now();
        for (const guild of scopedGuilds(this.client)) {
            const guildSettings = await this.settings.getGuild(guild.id);
            if (!guildSettings || guildSettings.proactive_chat_enabled === false)
                continue;
            const level = Math.max(0, Math.min(1, Number(guildSettings.engagement_level ?? 0.82)));
            const botName = String(guildSettings.bot_display_name ?? 'Shaky');
            const local = this.localParts(String(guildSettings.timezone));
            const channels = await this.settings.getChannels(guild.id, 'AI_WRITE');
            for (const channelId of channels) {
                const key = `${guild.id}:${channelId}`;
                if ((lastCheck.get(key) ?? 0) > now - 90_000)
                    continue;
                lastCheck.set(key, now);
                let claimed = false;
                try {
                    const channel = await this.client.channels.fetch(channelId);
                    if (!channel?.isTextBased() || !channel.isSendable() || !('messages' in channel))
                        continue;
                    const channelAny = channel;
                    const policy = writePolicyForChannel({ name: channelAny?.name ?? null, topic: channelAny?.topic ?? null, configuredKinds: ['AI_WRITE'] });
                    if (!policy.proactive)
                        continue;
                    const fetched = await channel.messages.fetch({ limit: 24 });
                    const messages = [...fetched.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
                    const humans = messages.filter(m => !m.author.bot && m.content.trim());
                    if (!humans.length)
                        continue;
                    const latestHuman = humans[humans.length - 1];
                    const latestBot = [...messages].reverse().find(m => m.author.id === this.client.user?.id);
                    const humanAge = now - latestHuman.createdTimestamp;
                    const botAge = latestBot ? now - latestBot.createdTimestamp : Number.POSITIVE_INFINITY;
                    const existing = await this.social.getProactive(guild.id, channelId);
                    if (!existing || existing.anchor_message_id !== latestHuman.id) {
                        const scheduled = new Date(latestHuman.createdTimestamp + this.nextDelayMs(level));
                        await this.social.setAnchor(guild.id, channelId, latestHuman.id, scheduled, local.date);
                    }
                    // Never barge into live human chat, never monologue after a recent bot message,
                    // and do not resurrect extremely stale rooms from context that no longer feels current.
                    if (humanAge < 45 * 60_000 || humanAge > 8 * 60 * 60_000 || botAge < 60 * 60_000)
                        continue;
                    if (this.nearConfiguredGreeting(guildSettings))
                        continue;
                    claimed = await this.social.claimDue(guild.id, channelId, latestHuman.id, local.date, DAILY_PROACTIVE_CAP);
                    if (!claimed)
                        continue;
                    const safeContext = messages.slice(-18).filter(m => {
                        if (m.author.bot)
                            return false;
                        const t = m.content.trim();
                        if (!t)
                            return false;
                        if (/(?:https?:\/\/|www\.)/i.test(t))
                            return false;
                        if (/\b(?:wallets?|registration|opensea|magic\s*eden|mint(?:ing)?\s+service|raid)\b|(?:محفظ|تسجيل|اوبن.?سي|أوبن.?سي|مينت.*خدم|رايد)/iu.test(t))
                            return false;
                        if (looksLikeGreeting(t))
                            return false;
                        return true;
                    }).slice(-10);
                    const transcript = safeContext.map(m => `${m.author.username}: ${m.content}`).join('\n');
                    const instruction = `${communityVoiceInstructions(botName)}\nLANGUAGE OVERRIDE FOR THIS PROACTIVE MESSAGE: write the final message entirely in English.\nThe room has been quiet long enough that ONE natural community message is acceptable. Write a short message that could plausibly come from a regular NFT community member, not an engagement bot. Prefer a light observation or a simple question; do not repeatedly ask generic engagement-survey questions. NEVER mention a specific external collection/project/token/person unless SAFE RECENT CHAT clearly explains it. Do not use gm/good morning/good evening. Do not comment that the room is quiet. Do not address an old speaker directly. If a new room-wide message would feel forced or repetitive, output exactly NO_REPLY.`;
                    const text = await this.ai.generate({ guildId: guild.id, requestType: 'proactive_chat', instructions: `${instruction}\nNever copy or include Discord jump links.`, input: `SAFE RECENT CHAT:\n${transcript || '(no grounded topic — only use a generic NFT/community thought if it genuinely feels natural)'}`, maxOutputTokens: 120 });
                    if (!text || text.trim().toUpperCase() === 'NO_REPLY') {
                        await this.social.releaseProactiveClaim(guild.id, channelId, 60);
                        claimed = false;
                        continue;
                    }
                    const clean = stripDiscordJumpLinks(text);
                    if (!clean) {
                        await this.social.releaseProactiveClaim(guild.id, channelId, 60);
                        claimed = false;
                        continue;
                    }
                    if (/^(?:gm|good\s+morning|good\s+evening|morning\b|evening\b)/i.test(clean.trim())) {
                        await this.social.releaseProactiveClaim(guild.id, channelId, 90);
                        claimed = false;
                        continue;
                    }
                    const sent = await channel.send({ content: clean.slice(0, 800), allowedMentions: { parse: [] } });
                    await this.conversations.add(guild.id, channelId, sent.id, this.client.user.id, true, sent.content);
                    await this.social.markProactiveSent(guild.id, channelId, latestHuman.id, local.date);
                    claimed = false;
                }
                catch (error) {
                    if (claimed)
                        await this.social.releaseProactiveClaim(guild.id, channelId, 30).catch(() => undefined);
                    log('warn', 'proactive_chat_failed', { guildId: guild.id, channelId, error: error instanceof Error ? error.message : String(error) });
                }
            }
        }
    }
}
