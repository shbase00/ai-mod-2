const STOP_WORDS = new Set([
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'to', 'of', 'for', 'in', 'on', 'at', 'and', 'or', 'it', 'this', 'that',
    'what', 'when', 'where', 'why', 'how', 'do', 'does', 'did', 'we', 'you', 'i', 'our', 'your', 'my', 'with', 'about', 'can', 'will', 'have', 'has',
]);
export function normalizeText(value) {
    return value
        .toLowerCase()
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/<@!?\d+>/g, ' ')
        .replace(/[^\p{L}\p{N}@$#._-]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
export function tokenize(value) {
    return normalizeText(value)
        .split(' ')
        .map((x) => x.trim())
        .filter((x) => x.length > 1 && !STOP_WORDS.has(x));
}
export function similarity(a, b) {
    const aa = new Set(tokenize(a));
    const bb = new Set(tokenize(b));
    if (!aa.size || !bb.size)
        return normalizeText(a) === normalizeText(b) ? 1 : 0;
    let intersection = 0;
    for (const token of aa)
        if (bb.has(token))
            intersection++;
    const union = new Set([...aa, ...bb]).size;
    const jaccard = union ? intersection / union : 0;
    const containment = intersection / Math.min(aa.size, bb.size);
    return Math.max(jaccard, containment * 0.88);
}
export function isMeaningfulMessage(content) {
    const text = normalizeText(content);
    if (text.length < 8)
        return false;
    const tokens = tokenize(text);
    return tokens.length >= 3 || /\?|https?:\/\//i.test(content);
}
export function looksSpammy(content) {
    const text = normalizeText(content);
    if (!text)
        return true;
    if (/^(gm|gn|hi|hello|hey|lol|lmao|wen|moon)[!. ]*$/i.test(text))
        return false;
    const chars = content.replace(/\s/g, '');
    if (chars.length > 8 && new Set(chars.toLowerCase()).size <= 3)
        return true;
    const words = text.split(' ');
    if (words.length >= 6 && new Set(words).size <= Math.ceil(words.length / 3))
        return true;
    return false;
}
export function extractKeywords(content, limit = 12) {
    const counts = new Map();
    for (const token of tokenize(content))
        counts.set(token, (counts.get(token) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([x]) => x);
}
