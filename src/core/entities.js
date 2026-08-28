import { normalizeText } from './text.js';
export function entityKeyFromName(name) {
    const normalized = normalizeText(name ?? '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
    return normalized ? `entity:${normalized.slice(0, 120)}` : 'server';
}
export function deriveValidity(content, sourceTime, explicitUntil) {
    if (explicitUntil) {
        const parsed = new Date(explicitUntil);
        if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > sourceTime.getTime())
            return parsed;
    }
    const text = content.toLowerCase();
    const activity = /\b(raid|engage|engagement|task)\b|(?:رايد|انجيج|إنجيج|تاسك|مهمة|مهمه)/u.test(text);
    const temporary = /\b(live|active|new|latest|today|tonight|now|just dropped|currently)\b|(?:شغال|لايف|جديد|النهارده|الليلة|دلوقتي|نازل حالا|نازل حالًا)/u.test(text);
    const ttlHours = activity && temporary ? 36
        : /\b(live now|is live|open now|today|tonight|right now|currently open)\b|(?:شغال دلوقتي|لايف دلوقتي|النهارده|الليلة|مفتوح دلوقتي)/u.test(text) ? 48
            : /\b(giveaway|raffle)\b|(?:جيفاوي|مسابقة)/u.test(text) ? 168
                : null;
    return ttlHours ? new Date(sourceTime.getTime() + ttlHours * 60 * 60 * 1000) : null;
}
