import { ChannelType, PermissionsBitField } from 'discord.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function hasArabic(text) { return /[\u0600-\u06FF]/u.test(text); }
function looksLikeWinnerAnalysisRequest(text) {
    const value = text.trim();
    if (!value)
        return false;
    return /\b(?:how\s+many|count|check|scan|analy[sz]e|analyse).{0,40}\b(?:win|wins|won|winner|winners|raffles?|gtd|wl|og|fcfs|spots?)\b/i.test(value)
        || /\b(?:did\s+i\s+win|have\s+i\s+won|what\s+did\s+i\s+win)\b/i.test(value)
        || /(?:كام|كم|احسب|شوف|شيك|حلل).{0,40}(?:فوز|كسبت|كسب|فزت|وينز?|جيتي?دي|جي\s*تي\s*دي|وايت\s*ليست|wl|og|fcfs|سبوت)/u.test(value)
        || /(?:فزت\s*في\s*ايه|كسبت\s*كام|عدد\s*الفوز)/u.test(value);
}
function requestedTypes(text) {
    const out = [];
    if (/\bgtd\b|جي\s*تي\s*دي|جتد/u.test(text))
        out.push('GTD');
    if (/\bwl\b|whitelist|وايت\s*ليست/u.test(text))
        out.push('WL');
    if (/\bog\b/u.test(text))
        out.push('OG');
    if (/\bfcfs\b/u.test(text))
        out.push('FCFS');
    return out;
}
function inferTimeWindow(text) {
    const now = Date.now();
    if (/\b(?:today|tonight|in\s+the\s+last\s+24\s*hours?)\b/i.test(text) || /(?:النهارده|النهاردة|اليوم|خلال\s*24\s*ساع)/u.test(text))
        return { name: 'last 24h', after: new Date(now - 24 * 60 * 60_000) };
    if (/\b(?:this\s+week|last\s+7\s*days?)\b/i.test(text) || /(?:الاسبوع|الأسبوع|7\s*ايام|٧\s*ايام)/u.test(text))
        return { name: 'last 7 days', after: new Date(now - 7 * 24 * 60 * 60_000) };
    if (/\b(?:this\s+month|last\s+30\s*days?)\b/i.test(text) || /(?:الشهر|30\s*يوم|٣٠\s*يوم)/u.test(text))
        return { name: 'last 30 days', after: new Date(now - 30 * 24 * 60 * 60_000) };
    return { name: 'recent history', after: null };
}
function inferType(text) {
    if (/\bgtd\b|جي\s*تي\s*دي|جتد/u.test(text))
        return 'GTD';
    if (/\bwl\b|whitelist|وايت\s*ليست/u.test(text))
        return 'WL';
    if (/\bog\b/u.test(text))
        return 'OG';
    if (/\bfcfs\b/u.test(text))
        return 'FCFS';
    return 'UNKNOWN';
}
function candidateChannelName(name) {
    return /\b(?:winner|winners|success|results?|gtd|wl|giveaway|alpha[-_ ]?wins?)\b/i.test(name);
}
async function visibleWinnerChannels(guild, member, settings) {
    const configured = await settings.getAllChannels(guild.id);
    const configuredSuccess = new Set(configured.SUCCESS ?? []);
    const all = await guild.channels.fetch();
    const out = [];
    for (const channel of all.values()) {
        if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type))
            continue;
        const perms = channel.permissionsFor(member);
        if (!perms?.has(PermissionsBitField.Flags.ViewChannel) || !perms.has(PermissionsBitField.Flags.ReadMessageHistory))
            continue;
        const channelAny = channel;
        if (configuredSuccess.has(channel.id) || candidateChannelName(String(channelAny?.name ?? '')))
            out.push(channel);
    }
    return out;
}
function targetMatchers(message) {
    const targetUser = message.mentions.users.first() ?? message.author;
    const member = message.guild?.members.cache.get(targetUser.id) ?? null;
    const names = [targetUser.username, targetUser.globalName ?? '', member?.displayName ?? ''].map(x => String(x ?? '').trim()).filter(Boolean);
    const patterns = [new RegExp(`<@!?${escapeRegExp(targetUser.id)}>`), new RegExp(`\\b${escapeRegExp(targetUser.id)}\\b`)];
    for (const name of [...new Set(names)]) {
        if (name.length < 3)
            continue;
        patterns.push(new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(name)}([^\\p{L}\\p{N}_]|$)`, 'iu'));
    }
    return { userId: targetUser.id, label: member?.displayName ?? targetUser.globalName ?? targetUser.username, patterns };
}
function initCounts() { return { GTD: 0, WL: 0, OG: 0, FCFS: 0, UNKNOWN: 0 }; }
export class ServerAnalysisService {
    settings;
    constructor(settings = new SettingsRepository()) {
        this.settings = settings;
    }
    async answerIfApplicable(message) {
        if (!message.guildId || !message.guild || !message.member)
            return null;
        if (!looksLikeWinnerAnalysisRequest(message.content))
            return null;
        const channels = await visibleWinnerChannels(message.guild, message.member, this.settings);
        if (!channels.length) {
            return { text: hasArabic(message.content) ? 'ملقتش أي winner/success channels أقدر أوصلها دلوقتي.' : 'i couldnt find any visible winner/success channels to scan.' };
        }
        const target = targetMatchers(message);
        const filterTypes = requestedTypes(message.content);
        const window = inferTimeWindow(message.content);
        const counts = initCounts();
        const hits = [];
        for (const channel of channels.slice(0, 8)) {
            let before = undefined;
            for (let page = 0; page < 6; page++) {
                const batch = await channel.messages.fetch(before ? { limit: 100, before } : { limit: 100 });
                if (!batch.size)
                    break;
                const messages = [...batch.values()].sort((a, b) => b.createdTimestamp - a.createdTimestamp);
                for (const item of messages) {
                    if (window.after && item.createdAt < window.after)
                        continue;
                    const body = [item.content, ...item.embeds.flatMap(embed => [embed.title ?? '', embed.description ?? '', ...embed.fields.flatMap(field => [field.name, field.value])])].join('\n');
                    if (!body.trim())
                        continue;
                    if (!target.patterns.some(pattern => pattern.test(body)))
                        continue;
                    const type = inferType(body);
                    if (filterTypes.length && !filterTypes.includes(type))
                        continue;
                    if (hits.some(hit => hit.id === item.id))
                        continue;
                    counts[type]++;
                    hits.push({ channel: channel.id, id: item.id, type, createdAt: item.createdAt });
                }
                const oldest = messages[messages.length - 1];
                if (!oldest || batch.size < 100)
                    break;
                before = oldest.id;
            }
        }
        const filteredTotal = (filterTypes.length ? filterTypes.reduce((sum, key) => sum + counts[key], 0) : counts.GTD + counts.WL + counts.OG + counts.FCFS + counts.UNKNOWN);
        const parts = [];
        if (filterTypes.length) {
            for (const key of filterTypes) {
                if (counts[key] > 0)
                    parts.push(`${key}: ${counts[key]}`);
            }
            if (!parts.length)
                parts.push(`${filterTypes.join(', ')}: 0`);
        }
        else {
            for (const key of ['GTD', 'WL', 'OG', 'FCFS']) {
                if (counts[key] > 0)
                    parts.push(`${key}: ${counts[key]}`);
            }
            if (counts.UNKNOWN > 0)
                parts.push(`other/unknown: ${counts.UNKNOWN}`);
        }
        const introAr = hasArabic(message.content) ? 'شيكت' : 'i checked';
        const totalLabel = filterTypes.length ? filterTypes.join('/') : 'wins';
        const targetWord = target.userId === message.author.id ? 'for you' : `for ${target.label}`;
        const summary = filteredTotal
            ? `${introAr} ${channels.length} visible winner/success channel${channels.length === 1 ? '' : 's'} and found ${filteredTotal} ${totalLabel} ${targetWord} (${window.name}). ${parts.join(' • ')}.`
            : `${introAr} ${channels.length} visible winner/success channel${channels.length === 1 ? '' : 's'} and found no matching ${totalLabel} ${targetWord} in ${window.name}.`;
        return { text: summary.slice(0, 1800) };
    }
}
