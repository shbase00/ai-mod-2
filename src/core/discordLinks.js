export function discordMessageUrl(guildId, channelId, messageId) {
    return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}
/**
 * True only when the user is actually asking for the location/source Discord message.
 * Do not treat a generic "where" as a source request, and do not keep sending a link
 * when the user is merely asking why Shaky sent one previously.
 */
export function asksForMessageSource(text) {
    const value = text.trim();
    if (!value)
        return false;
    // Meta-discussion about a link is not a request for another source link.
    if (/\bwhy\b.{0,45}\b(?:send|sent|sending)\b.{0,55}\b(?:message|msg|discord)?\s*link\b/i.test(value)
        || /(?:ليه|لماذا).{0,35}(?:بعت|بعتلي|ارسل|أرسل|بتبعت).{0,45}(?:لينك|رابط)/u.test(value))
        return false;
    const english = /\bwhere\s+did\s+(?:you|u)\s+(?:open|post|send|put)\s+(?:it|that|this)\b/i.test(value)
        || /\b(?:did\s+(?:you|u)|you|u)\s+(?:open|post|send|put)\b.{0,60}\bwhere\b/i.test(value)
        || /\b(?:send|give|show|drop)(?:\s+me)?(?:\s+the)?\s+(?:discord\s+)?(?:message|msg|post|announcement|form|task|raid|engage)\s+link\b/i.test(value)
        || /\b(?:message|msg|post|announcement|form|task|raid|engage)\s+(?:message\s+)?link\b/i.test(value)
        || /\blink\s+(?:to|for)\s+(?:the\s+)?(?:message|msg|post|announcement|form|task|raid|engage)\b/i.test(value)
        || /\bwhere(?:\s+is|\s+was|\s+did\s+you\s+(?:post|send|open))?\b.{0,90}\b(?:message|msg|post|announcement|form|task|raid|engage)\b/i.test(value)
        || /\bwhich\s+channel\b.{0,80}\b(?:message|post|announcement|form|task|raid|engage)?\b/i.test(value);
    const arabic = /(?:فتحته|نزلته|بعتته|حطيته).{0,40}(?:فين|فينه|فينها)/u.test(value)
        || /(?:ابعت|ابعث|هات|وريني|ارسل|أرسل).{0,40}(?:لينك|رابط).{0,30}(?:الرساله|الرسالة|البوست|الاعلان|الإعلان|الفورم|الرايد|الانجيج|الإنجيج|التاسك|المهمة)/u.test(value)
        || /(?:لينك|رابط).{0,20}(?:الرساله|الرسالة|البوست|الاعلان|الإعلان|الفورم|الرايد|الانجيج|الإنجيج|التاسك|المهمة)/u.test(value)
        || /(?:فين|فينه|فينها|انهي قناة|أي قناة|اى قناة).{0,80}(?:الرساله|الرسالة|البوست|الاعلان|الإعلان|الفورم|الرايد|الانجيج|الإنجيج|التاسك|المهمة)/u.test(value)
        || /(?:الرساله|الرسالة|البوست|الاعلان|الإعلان|الفورم).{0,25}(?:فين|فينه|فينها)/u.test(value);
    return english || arabic;
}
export function shouldAttachSourceMessage(text) {
    if (asksForMessageSource(text))
        return true;
    // Procedural source links are useful for "how do I get this role/WL?" style questions,
    // not generic sentences that merely contain the word role/task.
    const english = /\b(?:how|where)\b.{0,55}(?:get|claim|earn|unlock|access|role|task|engage|raid|whitelist|wl|form)\b|\b(?:what do i need|requirements?|reqs?)\b.{0,45}(?:role|access|whitelist|wl|task)|\b(?:get|claim|earn|unlock)\b.{0,30}(?:role|access|wl|whitelist)\b/i.test(text);
    const arabic = /(?:ازاي|إزاي|فين|ازاى).{0,45}(?:اخد|أخد|اجيب|أجيب|اوصل|أوصل|رول|رتبة|رتبه|انجيج|إنجيج|رايد|تاسك|مهمة|مهمه|فورم|وايت)|(?:ايه المطلوب|إيه المطلوب|المتطلبات).{0,35}(?:رول|رتبة|رتبه|وايت|اكسس|أكسس)/u.test(text);
    return english || arabic;
}
export function stripDiscordJumpLinks(text) {
    return text.replace(/https:\/\/discord(?:app)?\.com\/channels\/\d+\/\d+\/\d+/gi, '').replace(/\n{3,}/g, '\n\n').trim();
}
