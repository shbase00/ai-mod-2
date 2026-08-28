const OPERATION_WORDS = /\b(?:open|create|make|start|request|submit|close|reopen|edit|delete|settle|settlement|finali[sz]e|pass|forward|relay|send|hand\s*off)\b/i;
const ACO_WORD = /\baco\b/i;
const ARABIC_OPERATION = /(?:افتح|فتح|اعمل|عمل|انشئ|أنشئ|اطلب|طلب|سبمت|سابمت|قدم|قدّم|اقفل|قفل|افتحه|عدل|عدّل|امسح|احذف|سوي|سوّي|ابعت|ابعث|مرر|مرّر|حوّل|حول)/u;
const OPENSEA_COLLECTION_URL = /https?:\/\/(?:www\.)?opensea\.io\/collection\/[a-z0-9][a-z0-9_-]*(?:\/[^\s]*)?/i;
export function isAcoOperationRequest(input) {
    const text = input.trim();
    if (!text || !ACO_WORD.test(text))
        return false;
    return OPERATION_WORDS.test(text) || ARABIC_OPERATION.test(text);
}
export function isAcoOperationalContext(input) {
    const text = input.trim();
    if (!text)
        return false;
    if (isAcoOperationRequest(text))
        return true;
    if (!ACO_WORD.test(text))
        return false;
    return /\b(?:pass|forward|relay|send|use|received|handled|service|panel|request|submit|opened|created|closed|settled)\b/i.test(text)
        || /(?:ابعت|ابعث|مرر|مرّر|حوّل|حول|استلم|وصل|سيرفس|بانل|طلب|سبمت|سابمت|قدم|قدّم)/u.test(text);
}
function isBareOpenSeaCollectionLink(input) {
    const match = input.match(OPENSEA_COLLECTION_URL);
    if (!match)
        return false;
    const remainder = input.replace(match[0], '').replace(/[\s\p{P}\p{S}]+/gu, '').trim();
    return remainder.length === 0;
}
function looksLikeAcoOperationalFollowUp(input) {
    const text = input.trim();
    if (!text)
        return false;
    return /^(?:done|did\s+you(?:\s+do\s+it)?|have\s+you(?:\s+done\s+it)?|did\s+it\s+work|what\s+happened|status|go\s+ahead|do\s+it|send\s+it|pass\s+it)[?!.,\s]*$/i.test(text)
        || /^(?:خلص|خلصت|عملتها|عملته|نفذت|نفذتها|تم|بعت|بعتها|مررت|مررتها|ايه\s+اللي\s+حصل|إيه\s+اللي\s+حصل)[؟?!.,\s]*$/u.test(text);
}
export function shouldRedirectAcoOperation(current, context = []) {
    if (isAcoOperationRequest(current))
        return true;
    const hasOperationalContext = [...context].some(isAcoOperationalContext);
    if (!hasOperationalContext)
        return false;
    return isBareOpenSeaCollectionLink(current) || looksLikeAcoOperationalFollowUp(current);
}
export function acoBoundaryReply() {
    return `ACO requests are handled only through the separate ACO Service bot/panel. Use **Request ACO** there — I can't create, submit, forward, or relay ACO requests or collection links from this bot.`;
}
