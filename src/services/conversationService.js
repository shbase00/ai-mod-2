import { PermissionsBitField } from 'discord.js';
import { AIService } from './aiService.js';
import { ConversationRepository } from '../repositories/conversationRepository.js';
import { KnowledgeService } from './knowledgeService.js';
import { TeamEscalationService } from './teamEscalationService.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
import { MessageReferenceRepository } from '../repositories/messageReferenceRepository.js';
import { env } from '../config/env.js';
import { communityVoiceInstructions } from '../core/chatStyle.js';
import { looksLikeQuestion, looksLikeStandaloneRoomGreeting, mentionsName } from '../core/conversationSignals.js';
import { asksForMessageSource, shouldAttachSourceMessage, discordMessageUrl, stripDiscordJumpLinks } from '../core/discordLinks.js';
import { capabilityFallback, capabilityProfileForQuestion, isBotCapabilityQuestion } from '../core/capabilities.js';
import { looksLikeMemoryRecall, memorySearchTerms } from '../core/replyIntent.js';
import { ExternalContextService } from './externalContextService.js';
import { TrustedTeamService } from './trustedTeamService.js';
import { acoBoundaryReply, isAcoOperationalContext, shouldRedirectAcoOperation } from '../core/acoBoundary.js';
import { ServerAnalysisService } from './serverAnalysisService.js';
export class ConversationService {
    ai;
    conversations;
    knowledge;
    escalation;
    settings;
    references;
    external;
    trusted;
    analysis;
    constructor(ai = new AIService(), conversations = new ConversationRepository(), knowledge = new KnowledgeService(), escalation = new TeamEscalationService(), settings = new SettingsRepository(), references = new MessageReferenceRepository(), external = new ExternalContextService(), trusted = new TrustedTeamService(settings), analysis = new ServerAnalysisService(settings)) {
        this.ai = ai;
        this.conversations = conversations;
        this.knowledge = knowledge;
        this.escalation = escalation;
        this.settings = settings;
        this.references = references;
        this.external = external;
        this.trusted = trusted;
        this.analysis = analysis;
    }
    async record(message, isBot = false) {
        if (!message.guildId || !message.content.trim())
            return;
        const replyToMessageId = message.reference?.messageId ?? null;
        let replyToUserId = null;
        if (replyToMessageId) {
            replyToUserId = await this.conversations.authorForMessage(message.guildId, replyToMessageId).catch(() => null);
            if (!replyToUserId) {
                try {
                    replyToUserId = (await message.channel.messages.fetch(replyToMessageId)).author.id;
                }
                catch { /* unavailable */ }
            }
        }
        await this.conversations.add(message.guildId, message.channelId, message.id, message.author.id, isBot, message.content, { replyToMessageId, replyToUserId });
    }
    async updateContent(guildId, messageId, content) {
        await this.conversations.updateContent(guildId, messageId, content);
    }
    async removeMessage(guildId, messageId) {
        await this.conversations.removeMessage(guildId, messageId);
    }
    likelyOfficialQuestion(content) { if (/\bwhy\b.{0,45}\b(?:send|sent|sending)\b.{0,55}\b(?:message|msg|discord)?\s*link\b/i.test(content) || /(?:ليه|لماذا).{0,35}(?:بعت|بعتلي|ارسل|أرسل|بتبعت).{0,45}(?:لينك|رابط)/u.test(content))
        return false; return /\b(mint|supply|price|wl|whitelist|fcfs|public phase|chain|contract|roadmap|website|opensea|checker|giveaway|spots?|snapshot|launch|when.*mint|how many.*(nft|supply)|official link|team|project|collection|role|holder|access|engage|raid|task)\b/i.test(content) || /(مينت|منت|سبلاي|العدد|سعر|السعر|وايت.?ليست|بابلك|فري|تشين|(?:ال)?شبك[هة]|كونتراكت|عقد|رودماب|موقع|لينك|اوبن.?سي|أوبن.?سي|جيفاوي|سبوت|سنابشوت|موعد|كولكشن|مشروع|تيم|رول|رتبه|رتبة|هولدر|انجيج|إنجيج|رايد|تاسك|مهمه|مهمة)/u.test(content); }
    canMemberView(message, channelId) { if (!channelId || !message.guild || !message.member)
        return false; const channel = message.guild.channels.cache.get(channelId); return !!channel?.permissionsFor(message.member)?.has(PermissionsBitField.Flags.ViewChannel); }
    visibleChannelIds(message) { if (!message.guild || !message.member)
        return [message.channelId]; return [...message.guild.channels.cache.values()].filter(c => c.permissionsFor(message.member)?.has(PermissionsBitField.Flags.ViewChannel)).map(c => c.id); }
    async visibleReferences(message, query, visible) { if (!message.guildId)
        return []; return this.references.search(message.guildId, query, visible, 6); }
    async expandedReferences(message, query, visible) {
        if (!message.guildId)
            return [];
        try {
            const expanded = await this.ai.structured({ guildId: message.guildId, requestType: 'reference_search_expand', name: 'reference_search_queries', instructions: 'Create up to 4 short search phrases for finding the trusted/official Discord message that answers this request. Preserve project/collection/role/task names exactly. The question and source may be in different languages, so include useful Arabic and English equivalents. Preserve terms that express an undecided state such as TBA, not decided, لسه مش محددين, or غير محدد. Do not answer the user.', input: query, schema: { type: 'object', properties: { queries: { type: 'array', items: { type: 'string' }, maxItems: 4 } }, required: ['queries'], additionalProperties: false }, maxOutputTokens: 130 });
            const found = new Map();
            for (const q of [query, ...expanded.queries.slice(0, 4)])
                for (const row of await this.references.search(message.guildId, q, visible, 6)) {
                    if (row.kind === 'bot_aco')
                        continue;
                    const old = found.get(row.message_id);
                    if (!old || row.score > old.score)
                        found.set(row.message_id, row);
                }
            return [...found.values()].sort((a, b) => b.score - a.score || new Date(b.source_created_at).getTime() - new Date(a.source_created_at).getTime()).slice(0, 6);
        }
        catch {
            return [];
        }
    }
    sourceWanted(text) { return shouldAttachSourceMessage(text); }
    sourceQuery(messageText, recent) { if (!this.sourceWanted(messageText))
        return messageText; const useful = [...recent].reverse().map(x => x.content).filter(x => x && !asksForMessageSource(x)).slice(0, 4).reverse(); return `${useful.join(' ')} ${messageText}`.trim(); }
    knowledgeQuery(messageText, recent) {
        const short = messageText.trim().length <= 90;
        const contextual = /(?:\b(?:when|price|supply|mint|link|date|time|how many|what about|this|that|it)\b|(?:امتى|متى|سعر|سبلاي|مينت|منت|لينك|رابط|ده|دا|دي|كام))/iu.test(messageText);
        if (!short || !contextual)
            return messageText;
        const useful = [...recent].reverse().map(x => x.content).filter(x => x && !asksForMessageSource(x)).slice(0, 3).reverse();
        return `${useful.join(' ')} ${messageText}`.trim();
    }
    async repliedToContext(message) {
        const id = message.reference?.messageId;
        if (!id)
            return null;
        try {
            const parent = await message.channel.messages.fetch(id);
            let identity = parent.author.bot ? 'BOT' : 'COMMUNITY';
            if (parent.member)
                identity = await this.trusted.identity(parent.member);
            return { userId: parent.author.id, username: parent.author.username, content: parent.content, identity };
        }
        catch {
            return null;
        }
    }
    async ambientTranscript(message, rows) {
        const lines = [];
        for (const row of rows) {
            let identity = 'COMMUNITY';
            const member = message.guild?.members.cache.get(row.user_id) ?? await message.guild?.members.fetch(row.user_id).catch(() => null);
            if (member)
                identity = await this.trusted.identity(member);
            lines.push(`${identity} USER ${row.user_id}: ${row.content}`);
        }
        return lines.join('\n');
    }
    async send(message, text, _direct) { const payload = { content: text.slice(0, 1900), allowedMentions: { parse: [] } }; try {
        return await message.reply(payload);
    }
    catch {
        return message.channel.isSendable() ? message.channel.send(payload) : null;
    } }
    async recordSent(message, sent, _direct) { if (!message.guildId || !sent)
        return; await this.conversations.add(message.guildId, message.channelId, sent.id, message.client.user.id, true, sent.content, { replyToMessageId: message.id, replyToUserId: message.author.id }); }
    async roomGreetingReply(message, botName) {
        const ar = /[\u0600-\u06FF]/u.test(message.content);
        const morning = /(?:\bgm\b|good morning|morning|صباح)/iu.test(message.content);
        let fallback = ar ? (morning ? 'صباح النور 👋' : 'مساء النور 👋') : (morning ? 'gm 👋' : 'good evening 👋');
        try {
            fallback = await this.ai.generate({ guildId: message.guildId, requestType: 'room_greeting', instructions: `${communityVoiceInstructions(botName)}\nReply to this simple room greeting with ONE very short friendly greeting only. Do not introduce yourself, explain capabilities, ask the team, mention project facts, or start a long conversation. Apply the primary-English language policy from the voice rules: for a non-English greeting, a tiny same-language greeting may come first, then finish in English.`, input: message.content, maxOutputTokens: 45 });
        }
        catch { /* deterministic fallback */ }
        const text = fallback.trim().slice(0, 220) || (ar ? 'اهلا 👋' : 'hey 👋');
        const sent = await this.send(message, text, true);
        await this.recordSent(message, sent, true);
        return sent ? 'replied' : 'none';
    }
    async capabilityReply(message, botName) {
        let text = capabilityFallback(message.content, botName);
        const profile = capabilityProfileForQuestion(message.content);
        try {
            text = await this.ai.generate({ ...(message.guildId ? { guildId: message.guildId } : {}), requestType: 'self_capabilities', instructions: `${communityVoiceInstructions(botName)}
You are describing your actual implemented capabilities. Use ONLY the focused capability profile supplied below. Answer only what the member asked and never ask the team. For a broad question such as "how can you help here?" give a very short member-facing summary, normally one sentence or at most two short lines. Do NOT volunteer internal/team/admin features such as scheduling, analytics, moderation internals, memory architecture, web-research plumbing, or escalation mechanics unless the member explicitly asks about that exact capability. If they explicitly ask about moderation, reply behavior, permissions, or memory, answer that specific point accurately. Do not invent powers. Apply the primary-English language policy from the voice rules.`, input: `RELEVANT MEMBER-FACING CAPABILITIES:
- ${profile.join('\n- ')}

USER:
${message.content}`, maxOutputTokens: 120 });
        }
        catch { /* deterministic fallback */ }
        const sent = await this.send(message, text, true);
        await this.recordSent(message, sent, true);
        return sent ? 'replied' : 'none';
    }
    async respond(message) {
        if (!message.guildId)
            return 'none';
        const guildSettings = await this.settings.getGuild(message.guildId);
        const botName = String(guildSettings?.bot_display_name ?? 'Shaky');
        const speakerIdentity = message.member ? await this.trusted.identity(message.member) : 'COMMUNITY';
        const speakerTrusted = message.member ? await this.trusted.isTrusted(message.member) : false;
        const personal = (await this.conversations.recentForUser(message.guildId, message.channelId, message.author.id, Math.max(8, env.conversationContextMessages))).filter(x => x.message_id !== message.id);
        const memoryRecall = looksLikeMemoryRecall(message.content);
        const longRecent = (await this.conversations.recentForUserAcrossGuild(message.guildId, message.author.id, memoryRecall ? 60 : 24)).filter(x => x.message_id !== message.id);
        const memoryTerms = memorySearchTerms(message.content);
        const memoryMatches = (await this.conversations.searchForUserAcrossGuild(message.guildId, message.author.id, memoryTerms, memoryRecall ? 24 : 8)).filter(x => x.message_id !== message.id);
        const ambient = (await this.conversations.ambientHumans(message.guildId, message.channelId, message.author.id, 5)).filter(x => x.message_id !== message.id);
        const replyContext = await this.repliedToContext(message);
        const acoContext = [replyContext?.content ?? '', ...personal.slice(-6).map(x => x.content)];
        if (shouldRedirectAcoOperation(message.content, acoContext)) {
            const sent = await this.send(message, acoBoundaryReply(), true);
            await this.recordSent(message, sent, true);
            return sent ? 'replied' : 'none';
        }
        // Questions about Shaky itself are product/self-description questions, never unknown
        // official project facts. Answer from the implemented capability profile directly.
        if (isBotCapabilityQuestion(message.content))
            return this.capabilityReply(message, botName);
        // A bare community greeting is one of the few cases where Shaky may answer even when
        // the member did not mention/reply to it. Keep this path intentionally tiny so a simple
        // gm / صباح الخير never triggers knowledge lookup, web research, or team escalation.
        if (looksLikeStandaloneRoomGreeting(message.content))
            return this.roomGreetingReply(message, botName);
        const analysis = await this.analysis.answerIfApplicable(message);
        if (analysis?.text) {
            const sent = await this.send(message, analysis.text, true);
            await this.recordSent(message, sent, true);
            return sent ? 'replied' : 'none';
        }
        // Understand deterministic link/platform semantics before deciding that an unknown NFT
        // noun is a server/project fact. Include the current member's recent thread so a short
        // follow-up like "what is AudioMaps?" can still see the OpenSea/X link they just sent.
        const currentTerms = message.content.toLowerCase().split(/[^\p{L}\p{N}_-]+/u).filter(x => x.length >= 4 && !['what', 'whats', 'which', 'this', 'that', 'with', 'from', 'have', 'about'].includes(x));
        const deictic = /(?:\b(?:this|that|it|above|link)\b|(?:ده|دا|دي|الرابط|اللينك))/iu.test(message.content);
        const relatedHistory = personal.slice(-8).map(x => x.content).filter(line => /https?:\/\//i.test(line) && (deictic || currentTerms.some(term => line.toLowerCase().includes(term))));
        const externalQuery = [...relatedHistory, replyContext?.content ?? '', message.content].filter(Boolean).join('\n');
        const external = await this.external.build(externalQuery, message.guildId);
        const explicitlyThisProject = /(?:\btwinkle\b|\bthis server\b|\bour server\b|\bserver role\b|توينكل|سيرفرنا|السيرفر بتاعنا)/iu.test(message.content);
        const externalThirdParty = external.hasExternalProjectLink && !explicitlyThisProject;
        const visible = this.visibleChannelIds(message);
        const wantsSource = this.sourceWanted(message.content);
        const heuristicOfficial = this.likelyOfficialQuestion(message.content);
        const initialOfficial = heuristicOfficial && !externalThirdParty;
        const queryForKnowledge = this.knowledgeQuery(message.content, personal);
        const known = await this.knowledge.answerKnown(message.guildId, queryForKnowledge, visible);
        const queryForSources = this.sourceQuery(message.content, personal);
        let refs = (wantsSource || initialOfficial) ? (await this.visibleReferences(message, queryForSources, visible)).filter(x => x.kind !== 'bot_aco') : [];
        const isQuestion = looksLikeQuestion(message.content);
        let classification = { official_project_question: isQuestion && initialOfficial, needs_current_web: external.needsLiveWeb, confidence: 0.7 };
        if (isQuestion && !known) {
            try {
                classification = await this.ai.structured({ guildId: message.guildId, requestType: 'classification', name: 'question_classification', instructions: 'Classify this Discord message in any language. official_project_question=true ONLY when the correct answer depends on official/private facts about THIS Discord server/Twinkle project, its roles/access/tasks/raids or past official announcements. A third-party NFT collection, marketplace, mint page, X/Twitter account/post, blockchain concept, contract concept, or general crypto/NFT question is NOT an official server/project question. needs_current_web=true for current external facts, a current third-party collection/project, current mint status/stages/prices, X posts/profiles, market/news, or when live link data is unavailable. Questions about what the bot itself can do are not official project questions.', input: `EXTERNAL/LINK SIGNALS:\n${external.text || '(none)'}\n\nCURRENT MESSAGE:\n${message.content}`, schema: { type: 'object', properties: { official_project_question: { type: 'boolean' }, needs_current_web: { type: 'boolean' }, confidence: { type: 'number' } }, required: ['official_project_question', 'needs_current_web', 'confidence'], additionalProperties: false }, maxOutputTokens: 120 });
                classification.needs_current_web = classification.needs_current_web || external.needsLiveWeb;
                if (externalThirdParty)
                    classification.official_project_question = false;
            }
            catch { /* heuristic */ }
        }
        if (isQuestion && classification.official_project_question && !refs.length)
            refs = (await this.visibleReferences(message, queryForSources, visible)).filter(x => x.kind !== 'bot_aco');
        // Official answers are often stated by the team in Arabic and then asked about in
        // English (or the reverse). Expand trusted-reference search across languages before
        // escalating. For a short follow-up such as "which chain?", use the contextual
        // knowledge query so the previous project name/statement remains part of the search.
        if ((wantsSource || (isQuestion && classification.official_project_question)) && (!refs[0] || refs[0].score < 0.28)) {
            const expanded = await this.expandedReferences(message, wantsSource ? queryForSources : queryForKnowledge, visible);
            if (expanded.length)
                refs = expanded;
        }
        const bestRef = refs[0] ?? null;
        let official = externalThirdParty ? '' : await this.knowledge.context(message.guildId, queryForKnowledge, visible);
        const hasTrustedReference = !!bestRef && bestRef.score >= 0.28;
        // A weak same-language search result should never prevent a stronger bilingual search.
        if (isQuestion && classification.official_project_question && !known && !hasTrustedReference) {
            const expandedOfficial = await this.knowledge.expandedContext(message.guildId, queryForKnowledge, visible);
            if (expandedOfficial)
                official = [official, expandedOfficial].filter(Boolean).join('\n');
        }
        const hasContextualPersonalEvidence = queryForKnowledge.trim() !== message.content.trim() && personal.some(x => !x.is_bot && x.content.trim().length > 0);
        // If this is clearly a contextual follow-up, let the conversation model inspect what
        // this same member just told Shaky before escalating. That memory is not promoted to
        // official server truth; the model must attribute it to the member unless trusted
        // knowledge/reference evidence also exists.
        if (isQuestion && classification.official_project_question && !known && !official && !hasTrustedReference && !hasContextualPersonalEvidence) {
            await this.escalation.escalate(message);
            return 'escalated';
        }
        const direct = message.mentions.has(message.client.user.id) || mentionsName(message.content, botName) || isQuestion || !!message.reference?.messageId;
        // Even a strong cached official answer goes through the conversational renderer.
        // This keeps the new primary-English policy consistent: a member asking in another
        // language gets a brief acknowledgement in that language, then the answer continues
        // in English. The matched official text is still supplied below as authoritative
        // context, so facts/links remain grounded instead of being re-invented.
        const personalForAi = personal.filter(x => !x.is_bot || (x.user_id === message.client.user.id && !isAcoOperationalContext(x.content)));
        const ambientForAi = ambient;
        const personalTranscript = personalForAi.map(x => `${x.is_bot ? botName : `CURRENT USER ${message.author.id}`}: ${x.content}`).join('\n');
        const memorySeen = new Set(personalForAi.map(x => x.message_id));
        const longTermBase = [...longRecent, ...memoryMatches];
        const longTermRows = longTermBase.filter(x => !memorySeen.has(x.message_id));
        const dedupedLongTerm = [...new Map(longTermRows.map(x => [x.message_id, x])).values()].sort((a, b) => a.created_at.getTime() - b.created_at.getTime()).slice(-(memoryRecall ? 40 : 30));
        const longTermTranscript = dedupedLongTerm.map(x => `MEMBER ${message.author.id} [${x.created_at.toISOString()}]: ${x.content.slice(0, 900)}`).join('\n');
        const ambientTranscript = await this.ambientTranscript(message, ambientForAi);
        const repliedTranscript = replyContext ? `REPLIED-TO MESSAGE from ${replyContext.username} (${replyContext.userId}) [${replyContext.identity}]: ${replyContext.content}` : '(none)';
        const refContext = refs.filter(x => x.score >= 0.16).slice(0, 4).map((x, i) => `[Reference ${i + 1}] ${x.content}`).join('\n');
        const knownContext = known ? `BEST MATCHED OFFICIAL INFO:\n${known.answer}` : '(none)';
        const answer = await this.ai.generate({ guildId: message.guildId, requestType: classification.needs_current_web ? 'web_research' : 'conversation', web: classification.needs_current_web, instructions: `${communityVoiceInstructions(botName)}\nThe CURRENT SPEAKER is ${message.author.username} (Discord user ${message.author.id}). SERVER IDENTITY=${speakerIdentity}. TRUSTED OFFICIAL AUTHORITY=${speakerTrusted ? 'YES' : 'NO'}. Founder means server owner/founder (or an explicitly configured founder role). Team means staff/team identity. Community means an ordinary member. Bot means an automated account. Use this identity naturally to understand authority and context; do not repeatedly call people by titles unless relevant. TEAM identity alone is not proof that a statement is official unless TRUSTED OFFICIAL AUTHORITY=YES. Answer ONLY the current speaker's current message. PERSONAL THREAD is the current member/bot thread. LONG-TERM MEMORY contains only older messages authored by this member. Use long-term memory to preserve continuity and remember facts this member previously told you across channels or long gaps, but never claim a memory that is not present in the supplied context. PERSONAL THREAD and LONG-TERM MEMORY are not official project truth by themselves. However, when the current member is clearly asking you to recall or continue something that this SAME member just told you, you may answer from that memory with attribution such as 'you said earlier...' / 'انت قلت من شوية...' instead of asking the team again. Never use one member's personal memory as an official answer for another member. AMBIENT CHAT is background from other people; never continue another person's request, question, or task as if it belongs to the current speaker. If the current message is casual or changes topic, follow the new topic. ACO operations belong to a separate ACO Service bot. This AI Mod must never create, open, close, submit, edit, settle, relay, forward, hand off, or accept collection links/private keys on behalf of that service. Never ask a member to send you an OpenSea link for an ACO request and never promise to pass anything to the ACO Service. If an ACO operation is requested, direct the member to the separate ACO Service panel instead. Use official info and references naturally, even when the source is in a different language from the current question. An official statement that a value is not decided yet / not confirmed yet / TBA / لسه مش محددين is a complete valid answer: say that it is still undecided and mention the candidate options if they were stated; do NOT output NEED_TEAM merely because there is no final choice yet. EXTERNAL/LINK CONTEXT describes third-party links/platforms and may contain current OpenSea data plus stable general NFT reference. Treat deterministic URL types as reliable semantics. For third-party NFT/platform/general crypto questions, answer from EXTERNAL/LINK CONTEXT and current web research when enabled; never ask the Twinkle team merely because you do not know a third-party collection. Do not confuse an X post/profile with a mint page. Do not claim a current mint stage/price/supply unless current external evidence supports it. NEED_TEAM is reserved for genuinely unknown THIS-SERVER/Twinkle official facts. Never expose information from channels the member cannot view; all supplied context is already permission-filtered. Do NOT output Discord jump URLs yourself; the application appends a permission-checked source link only when the current request actually needs one. If evidence is insufficient for a genuinely official project/server question output exactly NEED_TEAM. If no useful reply output exactly NO_REPLY.`, input: `EXTERNAL/LINK CONTEXT + GENERAL NFT REFERENCE:\n${external.text || '(none)'}\n\nOFFICIAL KNOWLEDGE:\n${official || '(none)'}\n${knownContext}\nTRUSTED/OFFICIAL REFERENCES:\n${refContext || '(none)'}\nPERSONAL THREAD WITH CURRENT MEMBER:\n${personalTranscript || '(none)'}\n\nLONG-TERM MEMORY FOR THIS SAME MEMBER — older cross-channel messages authored by this member. Use this only as personal conversational memory, never as official server/project truth, and never expose another member's history:\n${longTermTranscript || '(none)'}\n${repliedTranscript}\nAMBIENT CHAT FROM OTHER MEMBERS — BACKGROUND ONLY:\n${ambientTranscript || '(none)'}\n\nCURRENT MESSAGE FROM ${message.author.username} (${message.author.id}) [IDENTITY=${speakerIdentity}; TRUSTED=${speakerTrusted ? 'YES' : 'NO'}]:\n${message.content}`, maxOutputTokens: 240 });
        const normalized = answer.trim().toUpperCase();
        if (normalized === 'NEED_TEAM') {
            if (isQuestion && classification.official_project_question) {
                await this.escalation.escalate(message);
                return 'escalated';
            }
            // Internal control tokens must never leak into public chat. For an external/general
            // question, make one constrained recovery attempt and allow an honest "couldn't verify"
            // instead of escalating a third-party topic to the Twinkle team.
            const recovery = await this.ai.generate({ guildId: message.guildId, requestType: 'external_answer_recovery', web: classification.needs_current_web || external.needsLiveWeb, instructions: `${communityVoiceInstructions(botName)}\nAnswer the user's external/general NFT question naturally from the supplied link/reference context and current web if available. This is NOT a Twinkle/team escalation. Never output control tokens such as NEED_TEAM or NO_REPLY. If a current fact cannot be verified, say that briefly and explain what the link/platform is.`, input: `CONTEXT:\n${external.text || '(none)'}\n\nUSER:\n${message.content}`, maxOutputTokens: 180 });
            if (!recovery.trim())
                return 'none';
            const finalRecovery = stripDiscordJumpLinks(recovery.trim().slice(0, 1750));
            const sent = await this.send(message, finalRecovery, direct);
            await this.recordSent(message, sent, direct);
            return sent ? 'replied' : 'none';
        }
        if (!answer || normalized === 'NO_REPLY')
            return 'none';
        let finalAnswer = stripDiscordJumpLinks(answer.trim().slice(0, 1750));
        if (wantsSource) {
            const source = known?.sourceUrl && this.canMemberView(message, known.sourceChannelId) ? known.sourceUrl : (bestRef && bestRef.score >= 0.28 ? discordMessageUrl(message.guildId, bestRef.channel_id, bestRef.message_id) : null);
            if (source)
                finalAnswer += `\n${source}`;
        }
        const sent = await this.send(message, finalAnswer, direct);
        await this.recordSent(message, sent, direct);
        return sent ? 'replied' : 'none';
    }
}
