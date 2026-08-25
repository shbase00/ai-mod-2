import type { Message } from 'discord.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';

const recentlyPromoted=new Map<string,number>();
const variants=[
  (channel:string)=>`New engage task is up in ${channel} — let's get on it 👀`,
  (channel:string)=>`Fresh engage task in ${channel}. Show it some love.`,
  (channel:string)=>`Got a new one in ${channel} — go run it up.`,
  (channel:string)=>`Engage task just dropped in ${channel}. You know what to do.`
];

export class EngagementService {
  constructor(private readonly settings=new SettingsRepository()){}
  async maybePromote(message:Message):Promise<boolean>{
    if(!message.guildId) return false;
    const engagementChannels=await this.settings.getChannels(message.guildId,'ENGAGEMENT');
    if(!engagementChannels.includes(message.channelId)) return false;
    if(!/https?:\/\//i.test(message.content) && !/\b(engage|raid|tweet|post)\b/i.test(message.content)) return false;
    const general=await this.settings.getFirstChannel(message.guildId,'AI_WRITE');
    if(!general || general===message.channelId) return false;
    const key=`${message.guildId}:${message.channelId}`;const last=recentlyPromoted.get(key)??0;
    if(Date.now()-last<5*60_000) return false;
    const channel=await message.client.channels.fetch(general);if(!channel?.isSendable()) return false;
    const pick=variants[Math.floor(Math.random()*variants.length)]!;
    await channel.send({content:pick(`<#${message.channelId}>`),allowedMentions:{parse:[]}});recentlyPromoted.set(key,Date.now());return true;
  }
}
