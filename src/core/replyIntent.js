import { normalizeText } from './text.js';
export function explicitlyNotForBot(content) {
    return /\b(?:not\s+(?:talking|speaking)\s+to\s+you|wasn'?t\s+talking\s+to\s+you|not\s+you|talking\s+to\s+someone\s+else)\b/i.test(content)
        || /(?:مش\s*بكلمك|مش\s*ليك|مش\s*ليَك|مش\s*قصدي\s*انت|مش\s*قصدي\s*إنت|بكلم\s+\S+\s+مش\s+انت|بتكلم\s+مع\s+\S+\s+مش\s+انت)/u.test(content);
}
export function looksLikeDirectRequest(content) {
    const text = normalizeText(content);
    if (!text)
        return false;
    return /\b(?:can\s+you|could\s+you|would\s+you|will\s+you|tell\s+me|show\s+me|help\s+me|check(?:\s+(?:this|that|it|the))?|review(?:\s+(?:this|that|it|the))?|look\s+at\s+(?:this|that)|remind\s+me|do\s+you\s+(?:know|remember|think)|what\s+do\s+you\s+think|i\s+(?:want|wanna|need)|need\s+(?:help|an?|the)|give\s+me|let\s+me)\b/i.test(text)
        || /(?:عايزك|عاوزك|محتاجك|(?:^|\s)(?:عايز|عاوز|محتاج)(?:\s|$)|ممكن\s+(?:تقول|تقولي|تساعد|تشوف|تراجع|تفتكر)|قول(?:ي|لي)|ساعدني|شوف(?:لي)?|راجع(?:لي)?|فاكر|تفتكر|انت\s+عارف|إنت\s+عارف|رأيك\s+ايه|رايك\s+ايه)/u.test(content);
}
export function looksLikeMemoryRecall(content) {
    return /\b(?:remember|remembered|recall|i\s+told\s+you|told\s+you\s+(?:before|earlier)|we\s+talked\s+about|what\s+do\s+you\s+know\s+about\s+me|what\s+did\s+i\s+say|my\s+(?:job|work|name|project|favorite|favourite|preference))\b/i.test(content)
        || /(?:فاكر|تفتكر|قلتلك|قولتلك|كلمتك\s+عن|اتكلمنا\s+عن|تعرف\s+عني|عارف\s+عني|شغلي|اسمي|إسمي|مشروعي|بحب\s+ايه|بفضل\s+ايه)/u.test(content);
}
const STOPWORDS = new Set([
    'the', 'and', 'for', 'that', 'this', 'with', 'from', 'what', 'when', 'where', 'why', 'how', 'you', 'your', 'yours', 'me', 'my', 'mine', 'about', 'did', 'does', 'are', 'was', 'were', 'have', 'has', 'had', 'tell', 'told', 'remember', 'recall', 'think', 'know', 'please', 'pls', 'can', 'could', 'would', 'should', 'will', 'just', 'like', 'before', 'earlier',
    'انا', 'إنا', 'انت', 'إنت', 'انتي', 'إنتي', 'هو', 'هي', 'ده', 'دا', 'دي', 'دول', 'عن', 'على', 'علي', 'في', 'من', 'الى', 'إلى', 'ايه', 'إيه', 'اي', 'إي', 'ليه', 'ازاي', 'إزاي', 'فاكر', 'تفتكر', 'قلتلك', 'قولتلك', 'عارف', 'تعرف', 'ممكن', 'عايز', 'عاوز', 'كنت', 'كان', 'كده', 'كدا', 'بس', 'ولا', 'ولا', 'مش', 'كل', 'حاجه', 'حاجة'
]);
export function memorySearchTerms(content, maxTerms = 10) {
    const tokens = normalizeText(content).match(/[\p{L}\p{N}_-]+/gu) ?? [];
    const out = [];
    for (const token of tokens) {
        let value = token.toLowerCase();
        // Normalize common Arabic conjunction/definite-article prefixes for fuzzy recall,
        // so "والمينت" can still find an older message that said "مينت".
        if (/[\u0600-\u06FF]/u.test(value) && value.startsWith('و') && value.length > 4)
            value = value.slice(1);
        if (/[\u0600-\u06FF]/u.test(value) && value.startsWith('ال') && value.length > 4)
            value = value.slice(2);
        if (value.length < 2 || STOPWORDS.has(value) || out.includes(value))
            continue;
        out.push(value);
        if (out.length >= maxTerms)
            break;
    }
    return out;
}
export function looksLikeDirectNameCall(content, name) {
    const candidate = name?.trim();
    if (!candidate)
        return false;
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const start = new RegExp(`^\\s*(?:(?:hey|yo|hi|hello|gm|bro|يا)\\s+)?${escaped}(?:\\s|[,:!?؟]|$)`, 'iu');
    if (start.test(content))
        return true;
    const end = new RegExp(`(?:^|\\s)${escaped}[,:!?؟]*\\s*$`, 'iu');
    return end.test(content) && (/[?؟]/u.test(content) || looksLikeDirectRequest(content));
}
