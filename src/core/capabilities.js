export const BOT_CAPABILITY_PROFILE = [
    'chat naturally with members and keep community conversations active',
    'answer server/project questions using official knowledge learned from trusted team members',
    'find and link old announcements, role instructions, engage/raid/task posts, and other official Discord messages when members ask where or how',
    'ask the trusted team when a genuinely official project answer is missing, then remember the confirmed answer',
    'understand and reply in multiple languages, including Arabic and English, matching the member style when possible',
    'welcome new members and post scheduled morning/evening community messages',
    'help trusted team schedule announcements, reminders, engagement posts, and follow-ups',
    'track community activity and contribution signals for team analytics',
    'use current web research for external/current questions when enabled',
    'reply directly to the specific Discord message being answered so multi-person chat stays clear',
    'moderate high-confidence spam links from non-team members: remove the spam message, warn on the first and second violations, and kick on the third when Discord permissions and role hierarchy allow it; OpenSea links are allowed by default; borderline suspicious links are sent to TEAM_HELP for review without a strike',
    'respect Discord permissions and role hierarchy: actions only work where the bot role has the required access; the spam workflow uses message deletion and kick when permitted, and it has no automatic ban flow',
    'keep each member conversation separate and retain that member’s text history as long-term memory by default so older details can be recalled without mixing people together',
    'reply selectively in configured AI_WRITE channels: direct mentions/name calls/replies are clear signals, ambiguous questions or requests are conservatively classified from context, and ordinary human-to-human chat is left alone',
    'when proactive chat is enabled, only use an occasional quiet-channel conversation starter rather than jumping into active human conversations',
];
export const PUBLIC_MEMBER_CAPABILITY_PROFILE = [
    'answer member questions about Twinkle and the server using confirmed official information',
    'find useful old official announcements, task posts, role instructions, and links when a member asks for them',
    'chat naturally with members without jumping into unrelated human-to-human conversations',
];
export function capabilityProfileForQuestion(input) {
    const text = input.trim();
    if (/\b(?:permissions?|permission|role hierarchy|what access)\b/i.test(text) || /(?:صلاحيات|بيرمشن|رول\s*هيراركي|ترتيب\s*الرول)/u.test(text))
        return BOT_CAPABILITY_PROFILE.filter(x => /permissions|role hierarchy|spam workflow|automatic ban/i.test(x));
    if (/\b(?:delete|remove|kick|ban|spam|moderate)\b/i.test(text) || /(?:تمسح|تحذف|تطرد|تبند|بان|سبام)/u.test(text))
        return BOT_CAPABILITY_PROFILE.filter(x => /spam|kick|ban|moderate|automatic ban/i.test(x));
    if (/\b(?:reply|respond|mentioned|tagged|every message|all messages|remember|memory|history)\b/i.test(text) || /(?:بترد|ترد|ريبلاي|منشن|فاكر|ذاكر|ميموري|هيستوري)/u.test(text))
        return BOT_CAPABILITY_PROFILE.filter(x => /reply|conversation|memory|history|member conversation/i.test(x));
    return PUBLIC_MEMBER_CAPABILITY_PROFILE;
}
export function isBotCapabilityQuestion(input) {
    const text = input.trim();
    if (!text)
        return false;
    const english = /\b(?:what\s+(?:can|do)\s+you\s+(?:do|help(?:\s+with)?)|what\s+do\s+you\s+do|how\s+can\s+you\s+help(?:\s+me)?|what\s+(?:else|services?)\s+(?:can\s+you\s+do|do\s+you\s+have)|what\s+are\s+you\s+(?:able|capable)\s+to\s+do|what\s+are\s+your\s+(?:features|capabilities|permissions)|what(?:'s| is)\s+your\s+(?:role|job|name)\b|tell\s+me\s+what\s+you\s+do|what\s+are\s+you\s+here\s+for|can\s+you\s+(?:delete|remove)\s+(?:(?:a|the)\s+)?(?:spam\s+)?(?:link\s+)?messages?|can\s+you\s+(?:kick|ban)\b|do\s+you\s+moderate|can\s+you\s+reply\b|do\s+you\s+reply\s+(?:only\s+)?(?:when|if)\s+(?:mentioned|tagged)|only\s+reply\s+(?:when|if)\s+(?:mentioned|tagged)|don'?t\s+reply\s+unless\s+(?:mentioned|tagged)|why\s+(?:did|do)\s+you\s+reply|are\s+you\s+(?:shaky|whale))\b/i.test(text);
    const arabic = /(?:بتعمل\s*ايه|بتعمل\s*إيه|تقدر\s*تعمل\s*ايه|تقدر\s*تعمل\s*إيه|بتقدر\s*تعمل\s*ايه|بتقدر\s*تعمل\s*إيه|تقدر\s*تساعد(?:ني|نا)?\s*ازاي|تقدر\s*تساعد(?:ني|نا)?\s*إزاي|ازاي\s*تقدر\s*تساعد(?:ني|نا)?|إزاي\s*تقدر\s*تساعد(?:ني|نا)?|خدماتك\s*ايه|خدماتك\s*إيه|بتقدم\s*ايه|بتقدم\s*إيه|دورك\s*(?:ايه|إيه)|مهمتك\s*(?:ايه|إيه)|انت\s*بتعمل\s*(?:ايه|إيه)\s*هنا|صلاحياتك\s*(?:ايه|إيه)|اسمك\s*(?:ايه|إيه)|انت\s*اسمك\s*(?:ايه|إيه)|تقدر\s*(?:تمسح|تحذف)\s*(?:(?:رساله|رسالة)|(?:لينكات?|روابط?)\s*(?:ال)?سبام)|تقدر\s*(?:تطرد|تبند|تعمل\s*بان)|تقدر\s*تعمل\s*(?:ريبلاي|رد)|بتعرف\s*(?:تمسح|تطرد|تبند)|بترد\s*(?:امتى|إمتى|متى|ليه)|لازم\s*(?:منشن|ريبلاي).*ترد|بترد\s*بس.*(?:منشن|ريبلاي)|عايزك.*ترد.*(?:منشن|ريبلاي)|خليك.*ترد.*(?:منشن|ريبلاي)|متردش.*غير.*(?:منشن|ريبلاي)|رد\s*بس.*(?:منشن|ريبلاي))/iu.test(text);
    return english || arabic;
}
export function capabilityFallback(input, botName) {
    const ar = /[\u0600-\u06FF]/u.test(input);
    if (ar) {
        if (/(?:بترد|ترد|ريبلاي|رد)/u.test(input) && /(?:امتى|إمتى|متى|كل|منشن|ريبلاي|ليك|ليَك|بكلمك)/u.test(input))
            return `مش برد على كل رسالة. لو حد منشنّي أو ناداني باسمي أو عمل reply لرسالتي فده واضح، ولو الرسالة محتملة براجع سياق الشات بشكل محافظ؛ لو مش واضح إنها ليا بسكت. وكمان بفضل فاكر سياق كل عضو لوحده من الـtext history.`;
        if (/(?:صلاحيات|بيرمشن|ترتيب\s*الرول)/u.test(input))
            return `صلاحياتي فعلية حسب Discord والـrole hierarchy بس. اقدر امسح spam مؤكد لو عندي Manage Messages واعمل kick في المخالفة الثالثة لو عندي Kick Members وترتيب الرول يسمح. مفيش automatic ban flow.`;
        if (/(?:تمسح|تحذف|تطرد|تبند|بان|سبام)/u.test(input))
            return `اقدر امسح لينكات السبام المؤكدة من non-team members واحذر اول وثاني مرة، والمخالفة الثالثة اقدر اعمل kick لو صلاحياتي وترتيب الرول يسمحوا. OpenSea مسموح افتراضيا، والحالات المشكوك فيها بتروح للـteam review من غير strike. مفيش automatic ban flow.`;
        if (/(?:اسمك|whale|shaky|شيكي|شاكي)/iu.test(input))
            return `انا ${botName} 😄`;
        return `اقدر اساعدك في اسئلة Twinkle والسيرفر من المعلومات الرسمية، واجيبلك الرسائل او المعلومات القديمة لما تحتاجها، واساعدك بالمعلومات والروابط الرسمية اللي تحتاجها 😄`;
    }
    if (/\b(reply|respond|mentioned|tagged|every message|all messages)\b/i.test(input))
        return `i don't reply to every message. mentions, my name, or replies to me are clear signals; ambiguous questions/requests are checked against chat context conservatively, and i stay out if it doesn't look like it's for me. i also keep each member's text history separate for long-term continuity.`;
    if (/\b(permissions?|permission|role hierarchy|what access)\b/i.test(input))
        return `my powers are limited by Discord permissions + role hierarchy. i can delete confirmed spam if i have Manage Messages and kick on strike 3 if i have Kick Members and the role position allows it. there is no automatic ban flow.`;
    if (/\b(delete|remove|kick|ban|spam|moderate)\b/i.test(input))
        return `i can remove high-confidence spam links from non-team members, warn on strike 1 and 2, then kick on strike 3 if my Discord permissions + role position allow it. OpenSea links are allowed by default; borderline suspicious links go to team review without a strike. there is no automatic ban flow.`;
    if (/\b(name|whale|shaky)\b/i.test(input))
        return `i'm ${botName} 😄`;
    return `i can help with Twinkle/server questions using official info, find old official posts or links when you need them, and help you find the official info or links you need 😄`;
}
