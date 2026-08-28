import 'dotenv/config';
function required(name) {
    const value = process.env[name]?.trim();
    if (!value)
        throw new Error(`Missing required environment variable: ${name}`);
    return value;
}
function numberEnv(name, fallback, options) {
    const raw = process.env[name];
    const value = raw == null || raw.trim() === '' ? fallback : Number(raw);
    if (!Number.isFinite(value) || (options.integer && !Number.isInteger(value)) || value < options.min || value > options.max) {
        throw new Error(`Invalid numeric environment variable: ${name} (expected ${options.integer ? 'integer ' : ''}${options.min}..${options.max})`);
    }
    return value;
}
function boolEnv(name, fallback) {
    const raw = process.env[name]?.toLowerCase();
    if (!raw)
        return fallback;
    if (['1', 'true', 'yes', 'on'].includes(raw))
        return true;
    if (['0', 'false', 'no', 'off'].includes(raw))
        return false;
    throw new Error(`Invalid boolean environment variable: ${name}`);
}
export const env = {
    discordToken: required('DISCORD_BOT_TOKEN'),
    discordClientId: process.env.DISCORD_CLIENT_ID?.trim() || undefined,
    discordGuildId: process.env.DISCORD_GUILD_ID?.trim() || undefined,
    bootstrapOwnerId: process.env.BOOTSTRAP_OWNER_ID?.trim() || undefined,
    databaseUrl: required('DATABASE_URL'),
    databaseSslRejectUnauthorized: boolEnv('DATABASE_SSL_REJECT_UNAUTHORIZED', false),
    openaiApiKey: required('OPENAI_API_KEY'),
    openaiModel: process.env.OPENAI_MODEL?.trim() || 'gpt-5.6-luna',
    openaiBaseUrl: process.env.OPENAI_BASE_URL?.trim() || undefined,
    openSeaApiKey: process.env.OPENSEA_API_KEY?.trim() || undefined,
    timezone: process.env.TIMEZONE?.trim() || 'Africa/Cairo',
    logLevel: process.env.LOG_LEVEL?.trim() || 'info',
    schedulerPollMs: numberEnv('SCHEDULER_POLL_MS', 15_000, { min: 5_000, max: 300_000, integer: true }),
    participationLevel: numberEnv('PARTICIPATION_LEVEL', 0.88, { min: 0, max: 1 }),
    teamPrereminderMinutes: numberEnv('TEAM_PREREMINDER_MINUTES', 30, { min: 0, max: 1440, integer: true }),
    conversationContextMessages: numberEnv('CONVERSATION_CONTEXT_MESSAGES', 12, { min: 4, max: 100, integer: true }),
    conversationRetentionDays: numberEnv('CONVERSATION_RETENTION_DAYS', 0, { min: 0, max: 3650, integer: true }),
    knowledgeMatchThreshold: numberEnv('KNOWLEDGE_MATCH_THRESHOLD', 0.58, { min: 0, max: 1 }),
    webResearchEnabled: boolEnv('WEB_RESEARCH_ENABLED', true),
    aiMaxConcurrency: numberEnv('AI_MAX_CONCURRENCY', 4, { min: 1, max: 32, integer: true }),
    aiMaxQueue: numberEnv('AI_MAX_QUEUE', 100, { min: 1, max: 2000, integer: true }),
    aiRequestTimeoutMs: numberEnv('AI_REQUEST_TIMEOUT_MS', 45_000, { min: 5_000, max: 300_000, integer: true }),
};
