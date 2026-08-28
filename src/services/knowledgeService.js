import { PermissionsBitField } from 'discord.js';
import { KnowledgeRepository } from '../repositories/knowledgeRepository.js';
import { AIService } from './aiService.js';
import { env } from '../config/env.js';
import { extractKeywords, isMeaningfulMessage } from '../core/text.js';
import { discordMessageUrl } from '../core/discordLinks.js';
import { deriveValidity } from '../core/entities.js';
import { log } from '../core/logger.js';
export class KnowledgeService {
    repo;
    ai;
    constructor(repo = new KnowledgeRepository(), ai = new AIService()) {
        this.repo = repo;
        this.ai = ai;
    }
    async shouldExtractTrustedMessage(message) {
        if (this.shouldExtract(message.content))
            return true;
        const isOwner = message.author.id === message.guild?.ownerId;
        if (!isOwner)
            return false;
        const text = message.content.trim();
        if (!isMeaningfulMessage(text) || text.length < 16)
            return false;
        try {
            const result = await this.ai.structured({ guildId: message.guildId, requestType: 'owner_message_extract_gate', name: 'owner_message_extract_gate', instructions: 'Decide whether this server owner message contains reusable official server/project information, clarification, correction, policy, requirement, schedule, link, role/access rule, collaboration/mint detail, or another fact that members may reasonably ask about later. Casual jokes, reactions, pure social chat, or one-off banter are false. Be slightly recall-friendly: if uncertain between false and a potentially useful official clarification, prefer true only at moderate/high confidence.', input: message.content, schema: { type: 'object', properties: { extract: { type: 'boolean' }, confidence: { type: 'number' } }, required: ['extract', 'confidence'], additionalProperties: false }, maxOutputTokens: 80 });
            return result.extract && Number(result.confidence) >= 0.62;
        }
        catch {
            return false;
        }
    }
    async retractSourceMessage(guildId, messageId) { await this.repo.retractBySourceMessage(guildId, messageId); }
    async retractSourceEntriesNotRefreshedSince(guildId, messageId, since) { await this.repo.retractSourceEntriesNotRefreshedSince(guildId, messageId, since); }
    async answerKnown(guildId, question, visibleChannelIds) {
        const faqs = await this.repo.searchFaq(guildId, question, visibleChannelIds, 2);
        const bestFaq = faqs[0];
        if (bestFaq && bestFaq.score >= env.knowledgeMatchThreshold) {
            await this.repo.hitFaq(bestFaq.id);
            const channelId = bestFaq.source_channel_id ? String(bestFaq.source_channel_id) : null;
            const messageId = bestFaq.source_message_id ? String(bestFaq.source_message_id) : null;
            return { answer: String(bestFaq.answer), source: 'faq', score: Number(bestFaq.score), sourceChannelId: channelId, sourceMessageId: messageId, sourceUrl: channelId && messageId ? discordMessageUrl(guildId, channelId, messageId) : null };
        }
        const matches = await this.repo.search(guildId, question, visibleChannelIds, 3);
        const best = matches[0];
        if (best && best.score >= 0.38) {
            const channelId = best.source_channel_id ? String(best.source_channel_id) : null;
            const messageId = best.source_message_id ? String(best.source_message_id) : null;
            return { answer: best.content, source: 'knowledge', score: best.score, sourceChannelId: channelId, sourceMessageId: messageId, sourceUrl: channelId && messageId ? discordMessageUrl(guildId, channelId, messageId) : null };
        }
        return null;
    }
    async context(guildId, query, visibleChannelIds) {
        const matches = await this.repo.search(guildId, query, visibleChannelIds, 8);
        return matches.filter(x => x.score >= 0.18).map((x, i) => `[Official ${i + 1}${x.entity_name ? ` — ${x.entity_name}` : ''}] ${x.content}`).join('\n');
    }
    async expandedContext(guildId, query, visibleChannelIds) {
        try {
            const result = await this.ai.structured({ guildId, requestType: 'knowledge_search_expand', name: 'knowledge_search_queries', instructions: 'Create up to 4 short search queries for retrieving the same official Discord fact. Preserve project/collection names exactly. The stored fact and current question may use different languages, so include useful English and Arabic equivalents. If the topic could be an undecided/TBA value, include equivalents such as TBA, not decided, لسه مش محددين, and غير محدد. Do not answer the question. Output only search queries.', input: query, schema: { type: 'object', properties: { queries: { type: 'array', items: { type: 'string' }, maxItems: 4 } }, required: ['queries'], additionalProperties: false }, maxOutputTokens: 140 });
            const found = new Map();
            for (const q of [query, ...result.queries.slice(0, 4)])
                for (const row of await this.repo.search(guildId, q, visibleChannelIds, 5)) {
                    const prev = found.get(row.id);
                    if (!prev || row.score > prev.score)
                        found.set(row.id, { text: `${row.entity_name ? `[${row.entity_name}] ` : ''}${row.content}`, score: row.score });
                }
            return [...found.values()].sort((a, b) => b.score - a.score).filter(x => x.score >= 0.16).slice(0, 6).map((x, i) => `[Official ${i + 1}] ${x.text}`).join('\n');
        }
        catch {
            return '';
        }
    }
    shouldExtract(content) {
        if (!isMeaningfulMessage(content))
            return false;
        return /\b(mint|supply|price|chain|base|robinhood|robinchain|tba|wl|whitelist|fcfs|public|giveaway|roadmap|website|twitter|\bx\b|opensea|contract|launch|delay|delayed|spots?|partnership|announcement|checker|snapshot|date|time|utc|eth|free|team|rule|link|role|roles|engage|engagement|raid|task|tasks|holder|access|collection|project)\b/i.test(content)
            || /(مينت|منت|سبلاي|عدد|سعر|السعر|(?:ال)?شبك[هة]|كولكشن|مشروع|وايت.?ليست|بابلك|جيفاوي|رودماب|موقع|تويتر|اكس|أكس|اوبن.?سي|أوبن.?سي|كونتراكت|عقد|اطلاق|إطلاق|تأجيل|سبوت|شراكه|شراكة|اعلان|إعلان|تشيكر|سنابشوت|تاريخ|موعد|وقت|ايث|إيث|فري|تيم|قانون|لينك|رابط|رول|رتبه|رتبة|انجيج|إنجيج|رايد|تاسك|مهمه|مهمة|هولدر|اكسس|أكسس|لسه\s*مش\s*محددين|غير\s*محدد)/u.test(content)
            || /https?:\/\//i.test(content);
    }
    audienceForMessage(message) {
        if (!message.guild)
            return 'SOURCE_CHANNEL';
        const channel = message.guild.channels.cache.get(message.channelId);
        const everyone = message.guild.roles.everyone;
        return channel?.permissionsFor(everyone)?.has(PermissionsBitField.Flags.ViewChannel) ? 'PUBLIC' : 'SOURCE_CHANNEL';
    }
    factSchema() { return { type: 'object', properties: { facts: { type: 'array', items: { type: 'object', properties: { category: { type: 'string' }, subject: { type: ['string', 'null'] }, fact_key: { type: ['string', 'null'] }, entity_name: { type: ['string', 'null'] }, content: { type: 'string' }, keywords: { type: 'array', items: { type: 'string' } }, valid_until_iso: { type: ['string', 'null'] } }, required: ['category', 'subject', 'fact_key', 'entity_name', 'content', 'keywords', 'valid_until_iso'], additionalProperties: false } } }, required: ['facts'], additionalProperties: false }; }
    async extractTrusted(message) {
        if (!message.guildId || !(await this.shouldExtractTrustedMessage(message)))
            return 0;
        const result = await this.ai.structured({ guildId: message.guildId, requestType: 'knowledge_extraction', name: 'official_knowledge', instructions: `Extract reusable official facts from this trusted team message. Server/community name: ${message.guild?.name ?? 'this server'}. If it is about this server/community itself, entity_name=null. If it clearly concerns another named collection/project/mint (for example an external client mint), set entity_name to that exact project/collection name so its mint_date/price/etc never overwrites server facts. Preserve exact dates, numbers, URLs, prices, limits and conditions. A statement that something is not decided yet, not confirmed yet, TBA, or لسه مش محددين is itself a reusable official fact: preserve the undecided state and any candidate options exactly; never choose one of the options. fact_key is a stable lowercase identifier only for replaceable facts. For temporary facts (live now, raid active, giveaway deadline), set valid_until_iso when an expiry/deadline can be inferred from the message and source time. Do not invent. Return no facts for jokes/opinions/speculation. Source time: ${message.createdAt.toISOString()}.`, input: message.content, schema: this.factSchema(), maxOutputTokens: 650 });
        let saved = 0;
        const audience = this.audienceForMessage(message);
        for (const fact of result.facts.slice(0, 8)) {
            if (!fact.content.trim())
                continue;
            const validUntil = deriveValidity(fact.content, message.createdAt, fact.valid_until_iso);
            await this.repo.addAuthoritative({ guildId: message.guildId, category: fact.category, subject: fact.subject, factKey: fact.fact_key, entityName: fact.entity_name, content: fact.content, keywords: fact.keywords.length ? fact.keywords : extractKeywords(fact.content), sourceChannelId: message.channelId, sourceMessageId: message.id, sourceUserId: message.author.id, sourceRoleIds: message.member ? [...message.member.roles.cache.keys()] : [], sourceIsOwner: message.author.id === message.guild?.ownerId, sourceCreatedAt: message.createdAt, audience, visibilityChannelId: message.channelId, validUntil });
            saved++;
        }
        return saved;
    }
    async extractTrustedHistoryBatch(messages) {
        if (!messages.length)
            return 0;
        const guildId = messages[0]?.guildId;
        if (!guildId)
            return 0;
        let total = 0;
        const schema = { type: 'object', properties: { facts: { type: 'array', maxItems: 24, items: { type: 'object', properties: { source_message_id: { type: 'string' }, category: { type: 'string' }, subject: { type: ['string', 'null'] }, fact_key: { type: ['string', 'null'] }, entity_name: { type: ['string', 'null'] }, content: { type: 'string' }, keywords: { type: 'array', items: { type: 'string' }, maxItems: 12 }, valid_until_iso: { type: ['string', 'null'] } }, required: ['source_message_id', 'category', 'subject', 'fact_key', 'entity_name', 'content', 'keywords', 'valid_until_iso'], additionalProperties: false } } }, required: ['facts'], additionalProperties: false };
        const saveFacts = async (result, map) => { for (const fact of result.facts.slice(0, 30)) {
            const source = map.get(fact.source_message_id);
            if (!source || !fact.content.trim())
                continue;
            const validUntil = deriveValidity(fact.content, source.createdAt, fact.valid_until_iso);
            await this.repo.addAuthoritative({ guildId, category: fact.category, subject: fact.subject, factKey: fact.fact_key, entityName: fact.entity_name, content: fact.content, keywords: fact.keywords.length ? fact.keywords : extractKeywords(fact.content), sourceChannelId: source.channelId, sourceMessageId: source.id, sourceUserId: source.author.id, sourceRoleIds: source.member ? [...source.member.roles.cache.keys()] : [], sourceIsOwner: source.author.id === source.guild?.ownerId, sourceCreatedAt: source.createdAt, audience: this.audienceForMessage(source), visibilityChannelId: source.channelId, validUntil });
            total++;
        } };
        const instructions = `Extract reusable official facts from old trusted-team Discord messages. Server/community name: ${messages[0]?.guild?.name ?? 'this server'}. entity_name=null for this server/community facts; use the explicit external project/collection name when the message concerns another external collection or mint. Preserve exact facts, including explicit undecided/TBA states and all stated candidate options without selecting one. Older facts must not replace newer facts; source timestamps are supplied. valid_until_iso should capture explicit deadlines/temporary validity. Ignore casual chat and speculation. Keep each fact concise and self-contained; return at most 4 reusable facts per source message and at most 12 short keywords per fact.`;
        for (let offset = 0; offset < messages.length; offset += 6) {
            const batch = messages.slice(offset, offset + 6);
            const map = new Map(batch.map(m => [m.id, m]));
            const input = batch.map(m => `MESSAGE_ID: ${m.id}\nTIME: ${m.createdAt.toISOString()}\nTEXT: ${m.content.slice(0, 2500)}`).join('\n\n---\n\n');
            try {
                const result = await this.ai.structured({ guildId, requestType: 'history_knowledge_extraction', name: 'historical_official_knowledge', instructions, input, schema, maxOutputTokens: 2400 });
                await saveFacts(result, map);
            }
            catch (error) {
                log('warn', 'history_knowledge_batch_fallback', { guildId, batchSize: batch.length, error: error instanceof Error ? error.message : String(error) });
                // A single pathological old message must not wedge the entire historical cursor
                // forever. Retry each source independently; if one still cannot produce valid
                // structured output, log that message and continue so the rest of history loads.
                for (const source of batch) {
                    try {
                        const oneInput = `MESSAGE_ID: ${source.id}\nTIME: ${source.createdAt.toISOString()}\nTEXT: ${source.content.slice(0, 2500)}`;
                        const result = await this.ai.structured({ guildId, requestType: 'history_knowledge_extraction_single', name: 'historical_official_knowledge_single', instructions, input: oneInput, schema, maxOutputTokens: 1800 });
                        await saveFacts(result, new Map([[source.id, source]]));
                    }
                    catch (singleError) {
                        log('error', 'history_knowledge_message_skipped', { guildId, messageId: source.id, channelId: source.channelId, error: singleError instanceof Error ? singleError.message : String(singleError) });
                    }
                }
            }
        }
        return total;
    }
    async saveTeamAnswer(input) {
        const sourceTime = input.sourceCreatedAt ?? new Date();
        let facts = [];
        try {
            const result = await this.ai.structured({ guildId: input.guildId, requestType: 'knowledge_extraction', name: 'team_answer_knowledge', instructions: `Extract reusable official facts from this trusted-team answer to a community question. These facts are approved for use with the audience of the member who asked. Visibility is enforced separately by the application; do not infer broader publicity. entity_name=null for server facts; use an explicit external collection/project name when relevant. Preserve exact numbers, dates, links, names, prices, limits and conditions. If the answer says a value is undecided/TBA/not confirmed, preserve that state and any candidate options instead of inventing a final value. Source time: ${sourceTime.toISOString()}.`, input: `QUESTION:\n${input.question}\n\nTRUSTED TEAM ANSWER:\n${input.answer}`, schema: this.factSchema(), maxOutputTokens: 600 });
            facts = result.facts.slice(0, 6);
        }
        catch { /* fallback below */ }
        const entries = [];
        for (const fact of facts) {
            if (!fact.content.trim())
                continue;
            entries.push(await this.repo.addAuthoritative({ guildId: input.guildId, category: fact.category, subject: fact.subject, factKey: fact.fact_key, entityName: fact.entity_name, content: fact.content, keywords: fact.keywords.length ? fact.keywords : extractKeywords(fact.content), sourceChannelId: input.channelId, sourceMessageId: input.messageId, sourceUserId: input.userId, sourceRoleIds: input.roleIds, sourceIsOwner: input.sourceIsOwner ?? false, sourceCreatedAt: sourceTime, audience: input.audience ?? 'SOURCE_CHANNEL', visibilityChannelId: input.visibilityChannelId ?? null, validUntil: deriveValidity(fact.content, sourceTime, fact.valid_until_iso) }));
        }
        if (entries.length) {
            const answer = entries.map(x => x.content).join(' ');
            await this.repo.addFaq(input.guildId, input.question, answer, entries[0]?.id, entries[0]?.entity_name ?? null);
            return;
        }
        const entry = await this.repo.addAuthoritative({ guildId: input.guildId, category: 'faq', subject: input.question, factKey: null, content: input.answer, keywords: extractKeywords(`${input.question} ${input.answer}`), sourceChannelId: input.channelId, sourceMessageId: input.messageId, sourceUserId: input.userId, sourceRoleIds: input.roleIds, sourceIsOwner: input.sourceIsOwner ?? false, sourceCreatedAt: sourceTime, audience: input.audience ?? 'SOURCE_CHANNEL', visibilityChannelId: input.visibilityChannelId ?? null });
        await this.repo.addFaq(input.guildId, input.question, input.answer, entry.id, null);
    }
}
