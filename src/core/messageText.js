export function searchableMessageText(message) {
    const parts = [];
    if (message.content.trim())
        parts.push(message.content.trim());
    for (const embed of message.embeds) {
        if (embed.title)
            parts.push(embed.title);
        if (embed.description)
            parts.push(embed.description);
        for (const field of embed.fields) {
            if (field.name)
                parts.push(field.name);
            if (field.value)
                parts.push(field.value);
        }
        if (embed.url)
            parts.push(embed.url);
    }
    return parts.join('\n').trim().slice(0, 12000);
}
/** Only bot messages deliberately published into operational channels should become
 * searchable references. Legacy ACO registrations remain tagged separately so historical external
 * collection details cannot accidentally answer unrelated Twinkle/server questions. */
export function botPublishedReferenceKind(message, kinds) {
    const set = new Set(kinds);
    if (set.has('ACO')) {
        if (message.components.length > 0 || message.embeds.length > 0 || /\bACO[-\s]?\d+\b/i.test(message.content))
            return 'bot_aco';
    }
    if (set.has('ANNOUNCEMENT') || set.has('ENGAGEMENT') || set.has('SUCCESS')) {
        // Historical messages predate explicit source tagging, so use conservative signals.
        // Replies/casual chat in an operational channel should not become an official source.
        if (message.reference?.messageId)
            return null;
        if (message.components.length > 0 || message.embeds.length > 0)
            return 'bot_official';
        const text = message.content.trim();
        const operational = /https?:\/\/|\b(?:announce|announcement|mint|checker|giveaway|wl|whitelist|fcfs|public|raid|engage|engagement|task|success|successful|spots?|snapshot|live|deadline|claim|role)\b|(?:اعلان|إعلان|مينت|منت|تشيكر|جيفاوي|وايت|رايد|انجيج|إنجيج|تاسك|مهمه|مهمة|نجاح|ناجح|سبوت|سنابشوت|لايف|رول)/iu.test(text);
        if (text.length >= 12 && operational)
            return 'bot_official';
    }
    return null;
}
