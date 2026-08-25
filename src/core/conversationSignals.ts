import { normalizeText } from './text.js';

export function looksLikeQuestion(content: string): boolean {
  const text = content.trim();
  if (!text) return false;
  if (/[?؟]/u.test(text)) return true;
  return /^(what|why|when|where|who|how|can|could|would|should|is|are|do|does|did|anyone|wen|which|whats|what's|wheres|where's|hows|how's)\b/i.test(text)
    || /^(ايه|إيه|اي|إي|ليه|لِيه|ازاي|إزاي|كيف|مين|من|امتى|إمتى|متى|فين|أين|هل|هو|هي|ممكن|ينفع|عارف|تعرف|حد يعرف|وش|شو)(?:\s|$|[؟?])/u.test(text);
}

export function looksLikeGreeting(content: string): boolean {
  const text = normalizeText(content);
  return /^(gm|gn|good morning|good evening|morning|evening|hello|hey|hi|yo|sup|wassup|what'?s up)\b/i.test(text)
    || /^(صباح الخير|صباحو|صباح النور|مساء الخير|مساء النور|مسا الخير|اهلا|أهلا|هاي|هلا|السلام عليكم|سلام)(?:\s|$|[!؟?])/u.test(text);
}


export function looksLikeStandaloneRoomGreeting(content: string): boolean {
  const text = normalizeText(content).trim();
  if (!text) return false;
  return /^(?:gm|good morning|good evening|morning|evening)(?:\s+(?:guys|everyone|all|fam|frens|friends|yall|ya'll))?[!., ]*$/i.test(text)
    || /^(?:صباح الخير|صباحو|مساء الخير|مسا الخير|السلام عليكم)(?:\s+(?:يا شباب|يا جماعة|جماعة|شباب|كلكم))?[!،. ]*$/u.test(text);
}


export function looksLikeLowValueAcknowledgement(content:string):boolean{
  const raw=content.trim();if(!raw)return false;
  // normalizeText intentionally strips emoji/punctuation for search. Check emoji-only
  // acknowledgements before normalization so a lone 😂/🔥/👍 can actually end the turn.
  if(/^(?:👍|👌|✅|😂|🤣|😁|🙂|🙌|🔥)(?:[!. ]|\ufe0f)*$/u.test(raw))return true;
  const text=normalizeText(raw).trim();if(!text)return false;
  return /^(?:yeah+|yea+h*|yep+|yup+|yes+|ok(?:ay)?|sure|right|true|fr|facts|bet|cool|nice|same|exactly|lol+|haha+|hehe+|ayo+|mhm+|uhh?uh+)[!. ]*$/i.test(text)
    || /^(?:اه|آه|ايوه|أيوه|ايوة|أيوة|تمام|ماشي|صح|فعلا|فعلاً|بالظبط|بالضبط|حلو|جامد|هههه+)[!،. ]*$/u.test(text);
}

export function looksFunnyOrReactive(content: string): boolean {
  return /(😂|🤣|😭|💀|lol\b|lmao\b|lmfao\b|haha+h*\b|hehe+\b|هههه+|خخخ+)/iu.test(content);
}

export function mentionsName(content: string, name: string | null | undefined): boolean {
  const candidate = name?.trim();
  if (!candidate) return false;
  const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}([^\\p{L}\\p{N}_]|$)`, 'iu').test(content);
}
