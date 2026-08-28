import { SettingsRepository } from '../repositories/settingsRepository.js';
import { ConversationRepository } from '../repositories/conversationRepository.js';
import { looksLikeLowValueAcknowledgement, looksLikeQuestion, looksLikeStandaloneRoomGreeting, mentionsName } from '../core/conversationSignals.js';
import { isBotCapabilityQuestion } from '../core/capabilities.js';
import { AIService } from './aiService.js';
import { explicitlyNotForBot, looksLikeDirectNameCall, looksLikeDirectRequest } from '../core/replyIntent.js';
import { SocialStateRepository } from '../repositories/socialStateRepository.js';
import { writePolicyForChannel } from '../core/channelPolicy.js';
const lastChannelReply = new Map();
const lastUserReply = new Map();
export class ParticipationService {
    settings;
    conversations;
    ai;
    social;
    constructor(settings = new SettingsRepository(), conversations = new ConversationRepository(), ai = new AIService(), social = new SocialStateRepository()) {
        this.settings = settings;
        this.conversations = conversations;
        this.ai = ai;
        this.social = social;
    }
    async ambiguousAddressDecision(message, botName, continuing) {
        if (!message.guildId)
            return false;
        const recent = (await this.conversations.recent(message.guildId, message.channelId, 10).catch(() => [])).filter(x => x.message_id !== message.id);
        const transcript = recent.map(x => x.is_bot ? `BOT ${botName}${x.reply_to_user_id ? ` -> USER ${x.reply_to_user_id}` : ''}: ${x.content}` : `USER ${x.user_id}: ${x.content}`).join('\n');
        try {
            const result = await this.ai.structured({
                guildId: message.guildId,
                requestType: 'reply_addressing',
                name: 'reply_addressing',
                instructions: `Decide whether the CURRENT MESSAGE is actually addressed to the Discord bot named ${botName}. Be conservative. Return addressed_to_bot=true only when the speaker is clearly asking/talking to the bot or clearly continuing a conversation the bot was having with this same speaker. Generic room chat, a question to everyone, a conversation between humans, jokes/reactions between humans, or uncertain cases are false. A recent bot reply to this same user is useful evidence, but do not claim the message is for the bot if the current message clearly targets another human. Do not answer the message; only classify it.`,
                input: `RECENT CHANNEL CHAT:\n${transcript || '(none)'}\n\nBOT RECENTLY REPLIED TO CURRENT SPEAKER: ${continuing ? 'yes' : 'no'}\nCURRENT SPEAKER: ${message.author.username} (${message.author.id})\nCURRENT MESSAGE:\n${message.content}`,
                schema: { type: 'object', properties: { addressed_to_bot: { type: 'boolean' }, confidence: { type: 'number' }, reason: { type: 'string' } }, required: ['addressed_to_bot', 'confidence', 'reason'], additionalProperties: false },
                maxOutputTokens: 120,
            });
            return result.addressed_to_bot && Number(result.confidence) >= 0.64;
        }
        catch {
            return false;
        }
    }
    async shouldReply(message, options = {}) {
        if (!message.guildId || message.author.bot || !message.content.trim())
            return false;
        const configured = await this.settings.getAllChannels(message.guildId);
        const configuredKinds = Object.entries(configured).filter(([, ids]) => ids.includes(message.channelId)).map(([kind]) => kind);
        const channelAny = message.channel;
        const policy = writePolicyForChannel({ name: channelAny?.name ?? null, topic: channelAny?.topic ?? null, configuredKinds });
        if (policy.reactiveMode === 'none')
            return false;
        const guild = await this.settings.getGuild(message.guildId);
        const botName = String(guild?.bot_display_name ?? 'Shaky');
        const mentioned = message.mentions.has(message.client.user.id);
        const named = mentionsName(message.content, botName);
        const directNameCall = named && looksLikeDirectNameCall(message.content, botName);
        const capability = isBotCapabilityQuestion(message.content);
        if (explicitlyNotForBot(message.content))
            return false;
        // An explicit mention or a direct name-call is the strongest signal and is allowed even
        // inside a reply chain, because the member deliberately pulled Shaky into that message.
        // Broad self/capability wording is NOT allowed to bypass the reply-chain guard below:
        // people can discuss the bot while replying to each other without inviting it in.
        if (mentioned || directNameCall)
            return true;
        if (message.reference?.messageId) {
            try {
                const parent = await message.channel.messages.fetch(message.reference.messageId);
                if (parent.author.id === message.client.user.id) {
                    // Do not turn every tiny acknowledgement into a bot-to-user ping-pong. A reply
                    // such as “yeah”, “nice”, or an emoji should end the turn even when the bot's
                    // parent happened to be a question. Do not manufacture ping-pong from tiny replies.
                    if (looksLikeLowValueAcknowledgement(message.content))
                        return false;
                    return true;
                }
                // A Discord reply to anyone other than this bot belongs to that existing reply
                // chain unless the current message explicitly mentioned/named Shaky above. This
                // includes human-to-human replies and replies to another Discord bot/app.
                return false;
            }
            catch { /* unavailable */ }
        }
        const socialChannel = policy.reactiveMode === 'social';
        const assistantChannel = policy.reactiveMode === 'assistant';
        const explicitOnly = policy.reactiveMode === 'explicit_only';
        const otherMentions = [...message.mentions.users.values()].filter(u => u.id !== message.client.user.id && !u.bot);
        if (otherMentions.length > 0)
            return false;
        // Self/meta questions are handled from the built-in capability profile, but only after
        // human-targeting guards have run so they cannot hijack another conversation.
        if (capability)
            return !explicitOnly || mentioned || directNameCall || !!message.reference?.messageId;
        // Explicit operational service intents are not treated as ordinary social chatter.
        // They do not need a Discord reply/mention and must not be sent through the
        // conservative AI addressing classifier. Human-to-human reply/mention guards above
        // still win, so this cannot hijack another person's conversation.
        if (options.explicitServiceIntent)
            return !explicitOnly || mentioned || directNameCall || !!message.reference?.messageId;
        const question = looksLikeQuestion(message.content);
        const roomGreeting = looksLikeStandaloneRoomGreeting(message.content);
        // Explicit exceptions to the normal addressed-to-bot rule:
        // 1) standalone questions in an AI_WRITE channel can be answered without a mention/reply;
        // 2) simple room greetings such as gm / good morning / صباح الخير / مساء الخير can get a short social reply.
        // Replies to another human and messages mentioning another human were already rejected above,
        // so these exceptions cannot hijack a human-to-human reply chain.
        if (question) {
            if (explicitOnly)
                return mentioned || directNameCall || !!message.reference?.messageId;
            return true;
        }
        if (roomGreeting) {
            if (!socialChannel)
                return false;
            // A room full of people saying gm should not make Whale answer every single line.
            // Keep the behavior, but pace it so the bot feels social rather than automated.
            // Persist the room-greeting cooldown so a deploy/restart or another replica
            // cannot make Shaky answer a fresh wave of `gm` messages immediately.
            return await this.social.claimCooldown(message.guildId, message.channelId, 'reactive_room_greeting', 15);
        }
        const now = Date.now();
        const channelKey = `${message.guildId}:${message.channelId}`;
        const userKey = `${message.guildId}:${message.author.id}`;
        const lastChannel = lastChannelReply.get(channelKey) ?? 0;
        const lastUser = lastUserReply.get(userKey) ?? 0;
        if (lastChannel > now - 2_500 && lastUser <= now - 2_500)
            return false;
        // If Shaky recently replied specifically to this member, ordinary short follow-ups
        // such as a mint name, "yeah", or "the second one" must still be understood even
        // when the user does not create a Discord reply object.
        const recentBotReply = await this.conversations.lastBotReplyToUser(message.guildId, message.channelId, message.author.id).catch(() => null);
        const continuing = !!recentBotReply && recentBotReply.getTime() >= now - 20 * 60_000;
        const directRequest = looksLikeDirectRequest(message.content);
        // Outside an existing bot/member thread, only a question or request-like message is
        // ambiguous enough to classify. Ordinary statements, greetings, jokes and reactions
        // are room chat and stay silent unless the bot was explicitly named/mentioned.
        if (!continuing && !question && !directRequest && !named)
            return false;
        if (explicitOnly && !continuing && !mentioned && !directNameCall && !named)
            return false;
        if (!socialChannel && !assistantChannel && !explicitOnly)
            return false;
        return this.ambiguousAddressDecision(message, botName, continuing);
    }
    markReply(guildId, channelId, userId) {
        const now = Date.now();
        lastChannelReply.set(`${guildId}:${channelId}`, now);
        lastUserReply.set(`${guildId}:${userId}`, now);
    }
}
