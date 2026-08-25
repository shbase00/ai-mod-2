import type { Client, Guild } from 'discord.js';
import { env } from '../config/env.js';

export function isGuildAllowed(guildId: string | null | undefined): boolean {
  if (!guildId) return false;
  return !env.discordGuildId || guildId === env.discordGuildId;
}

export function scopedGuilds(client: Client): Guild[] {
  if (!env.discordGuildId) return [...client.guilds.cache.values()];
  const guild = client.guilds.cache.get(env.discordGuildId);
  return guild ? [guild] : [];
}
