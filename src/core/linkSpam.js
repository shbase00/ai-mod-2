export const DEFAULT_SAFE_LINK_DOMAINS = ['opensea.io'];
const SHORTENER_DOMAINS = new Set(['bit.ly', 'tinyurl.com', 't.ly', 'cutt.ly', 'rb.gy', 'is.gd', 'shorturl.at', 'rebrand.ly', 'tiny.one']);
const HIGH_RISK_TERMS = [
    /\bclaim\b/i, /\bverify\b/i, /\bconnect\s+(?:your\s+)?wallet\b/i, /\bsync\s+(?:your\s+)?wallet\b/i,
    /\bseed\s+phrase\b/i, /\bprivate\s+key\b/i, /\bairdrop\b/i, /\bfree\s+(?:mint|nft|eth|token)\b/i,
    /\breward\b/i, /\bbonus\b/i, /\bwallet\s+validation\b/i, /\bclaim\s+now\b/i, /\burgent\b/i,
    /(?:اربط|وصل)\s*(?:محفظتك|المحفظه|المحفظة)/u, /(?:ايردروب|إيردروب|مكافاه|مكافأة|كليم|تحقق)/u,
];
function trimUrl(raw) { return raw.replace(/[)>\]}.,!?؛،]+$/u, ''); }
export function normalizeDomain(input) { return input.trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, ''); }
export function domainAllowed(domain, safeDomains) {
    const host = normalizeDomain(domain);
    for (const candidateRaw of safeDomains) {
        const candidate = normalizeDomain(candidateRaw);
        if (!candidate)
            continue;
        if (host === candidate || host.endsWith(`.${candidate}`))
            return true;
    }
    return false;
}
export function normalizeSafeDomainInput(input) {
    const raw = input.trim().toLowerCase();
    if (!raw)
        return null;
    try {
        const parsed = new URL(raw.includes('://') ? raw : `https://${raw}`);
        const host = normalizeDomain(parsed.hostname);
        return /^[a-z0-9.-]+$/i.test(host) && host.includes('.') ? host : null;
    }
    catch {
        return null;
    }
}
/**
 * Extract protocol URLs plus common protocol-less links (www.example.com/path and
 * example.com/path). Discord users frequently paste links without https://; moderation
 * must inspect those too. Email addresses are deliberately excluded.
 */
export function extractHttpUrls(content, safeDomains) {
    const pattern = /(?:https?:\/\/[^\s<>"']+|\bwww\.[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s<>"']*)?|(?<![@\w])(?:[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\.)+[a-z]{2,24}(?:\/[^\s<>"']*)?)/giu;
    const matches = content.match(pattern) ?? [];
    const result = [];
    const seen = new Set();
    for (const rawMatch of matches) {
        const raw = trimUrl(rawMatch);
        const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        try {
            const parsed = new URL(candidate);
            if (!/^https?:$/.test(parsed.protocol))
                continue;
            const domain = normalizeDomain(parsed.hostname);
            if (!domain.includes('.'))
                continue;
            // ENS / chain-name identifiers typed as plain text are not clickable web links.
            // Still inspect them when the member explicitly supplied http(s) or www.
            if (!/^https?:\/\//i.test(raw) && !/^www\./i.test(raw) && /\.(?:eth|sol|btc)$/i.test(domain) && !raw.includes('/'))
                continue;
            parsed.hostname = domain;
            parsed.hash = '';
            const normalized = parsed.toString();
            const fingerprint = `${domain}|${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`.toLowerCase();
            if (seen.has(fingerprint))
                continue;
            seen.add(fingerprint);
            result.push({ raw, normalized, domain, fingerprint, safe: domainAllowed(domain, safeDomains) });
        }
        catch { /* invalid url */ }
    }
    return result;
}
function isIpHost(domain) { return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(domain) || domain.includes(':'); }
function suspiciousDomain(domain) {
    if (domain.startsWith('xn--') || isIpHost(domain) || SHORTENER_DOMAINS.has(domain))
        return true;
    const labels = domain.split('.');
    const first = labels[0] ?? '';
    if (first.length >= 24 && /\d/.test(first) && /[a-z]/i.test(first))
        return true;
    if ((first.match(/-/g)?.length ?? 0) >= 4)
        return true;
    return false;
}
export function assessLinkSpam(content, safeDomains, recentExactMatches = 0, recentDomainPosts = 0) {
    const urls = extractHttpUrls(content, safeDomains);
    const unsafe = urls.filter(x => !x.safe);
    if (!urls.length || !unsafe.length)
        return { hasLinks: urls.length > 0, unsafe, spam: false, score: 0, reason: 'no unsafe links' };
    let score = 0;
    const reasons = [];
    // Link count alone is not enough to punish a Web3 community member. It is only a weak
    // signal that becomes meaningful when combined with bait, suspicious domains, or repetition.
    if (unsafe.length >= 4) {
        score += 2;
        reasons.push('many external links');
    }
    else if (unsafe.length >= 2) {
        score += 1;
        reasons.push('multiple external links');
    }
    if (unsafe.some(x => suspiciousDomain(x.domain))) {
        score += 4;
        reasons.push('suspicious/shortened domain');
    }
    const riskTerms = HIGH_RISK_TERMS.filter(r => r.test(content)).length;
    if (riskTerms >= 3) {
        score += 6;
        reasons.push('credential/claim bait');
    }
    else if (riskTerms === 2) {
        score += 4;
        reasons.push('high-risk link wording');
    }
    else if (riskTerms === 1) {
        score += 1;
        reasons.push('risk wording');
    }
    if (recentExactMatches >= 3) {
        score += 5;
        reasons.push('same link repeatedly posted');
    }
    else if (recentExactMatches >= 2) {
        score += 3;
        reasons.push('same link repeated');
    }
    else if (recentExactMatches >= 1) {
        score += 1;
        reasons.push('same link seen recently');
    }
    if (recentDomainPosts >= 5) {
        score += 3;
        reasons.push('same external domain posted repeatedly');
    }
    else if (recentDomainPosts >= 3) {
        score += 1;
        reasons.push('same external domain seen repeatedly');
    }
    const spam = score >= 6;
    return { hasLinks: true, unsafe, spam, score, reason: reasons.join(', ') || 'external link' };
}
