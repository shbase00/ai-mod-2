import { env } from '../config/env.js';
export function isGuildAllowed(guildId) {
    if (!guildId)
        return false;
    return !env.discordGuildId || guildId === env.discordGuildId;
}
export function scopedGuilds(client) {
    if (!env.discordGuildId)
        return [...client.guilds.cache.values()];
    const guild = client.guilds.cache.get(env.discordGuildId);
    return guild ? [guild] : [];
}
