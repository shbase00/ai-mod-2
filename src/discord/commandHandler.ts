import { PermissionsBitField, type ChatInputCommandInteraction } from 'discord.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
import { KnowledgeRepository } from '../repositories/knowledgeRepository.js';
import { AIUsageRepository } from '../repositories/aiUsageRepository.js';
import { AnalyticsRepository } from '../repositories/analyticsRepository.js';
import { TrustedTeamService } from '../services/trustedTeamService.js';
import { env } from '../config/env.js';
import { discordMessageUrl } from '../core/discordLinks.js';
import { formatKnowledgeId } from '../core/knowledgeIds.js';
import { ModerationRepository } from '../repositories/moderationRepository.js';
import { DEFAULT_SAFE_LINK_DOMAINS, normalizeSafeDomainInput } from '../core/linkSpam.js';
import { SetupPanel } from './setupPanel.js';

const settings=new SettingsRepository();
const usage=new AIUsageRepository();
const analytics=new AnalyticsRepository();
const trusted=new TrustedTeamService(settings);
const knowledgeRepo=new KnowledgeRepository();
const moderationRepo=new ModerationRepository();
const setupPanel=new SetupPanel(settings);


async function isTrustedInteraction(i:ChatInputCommandInteraction):Promise<boolean>{
  if(!i.guild || !i.member) return false;
  const member=await i.guild.members.fetch(i.user.id);
  return trusted.isTrusted(member);
}


export async function handleCommand(i:ChatInputCommandInteraction):Promise<void>{
  if(!i.guildId || !i.guild){await i.reply({ephemeral:true,content:'This command only works inside a server.'});return;}
  await settings.ensureGuild(i.guildId,env.timezone,env.participationLevel,env.teamPrereminderMinutes);

  if(i.commandName==='setup'){await setupPanel.open(i);return;}

  if(['ai-usage','analytics','knowledge','moderation'].includes(i.commandName) && !(await isTrustedInteraction(i))){await i.reply({ephemeral:true,content:'Trusted team only.'});return;}

  if(i.commandName==='moderation'){
    const group=i.options.getSubcommandGroup(false);const sub=i.options.getSubcommand();
    if(group==='allow'){
      if(sub==='list'){const domains=await moderationRepo.safeDomains(i.guildId);await i.reply({ephemeral:true,content:`Allowed link domains:
${domains.map(d=>`• ${d}${DEFAULT_SAFE_LINK_DOMAINS.includes(d as any)?' (default)':''}`).join('\n')}`.slice(0,1900)});return;}
      const raw=i.options.getString('domain',true);const normalized=normalizeSafeDomainInput(raw);if(!normalized){await i.reply({ephemeral:true,content:'Invalid domain. Example: `x.com`'});return;}
      if(sub==='add'){const domain=await moderationRepo.addSafeDomain(i.guildId,normalized,i.user.id);await i.reply({ephemeral:true,content:domain?`Allowed domain: **${domain}**`:'Invalid domain.'});return;}
      const removed=await moderationRepo.removeSafeDomain(i.guildId,normalized);await i.reply({ephemeral:true,content:removed?`Removed allowed domain: **${normalized}**`:`Couldn't remove **${normalized}**. Default OpenSea allowlist cannot be removed.`});return;
    }
    const user=i.options.getUser('member',true);if(sub==='strikes'){const row=await moderationRepo.getStrike(i.guildId,user.id);await i.reply({ephemeral:true,content:row?`${user.username}: **${row.strike_count}/3** spam-link strikes${row.last_reason?`
Last reason: ${row.last_reason}`:''}`:`${user.username}: no active spam-link strikes.`});return;}
    if(sub==='reset'){const ok=await moderationRepo.resetStrike(i.guildId,user.id);await i.reply({ephemeral:true,content:ok?`Reset spam-link strikes for ${user.username}.`:`${user.username} had no stored strikes.`});return;}
  }


  if(i.commandName==='knowledge'){
    const sub=i.options.getSubcommand();const limit=i.options.getInteger('limit')??10;
    if(sub==='recent'||sub==='search'){
      const rows=sub==='recent'?await knowledgeRepo.adminRecent(i.guildId,limit):await knowledgeRepo.adminSearch(i.guildId,i.options.getString('query',true),limit);
      const text=rows.length?rows.map((r:any)=>`• \`${formatKnowledgeId(r.public_number)}\` ${r.active?'':'[inactive]'}${r.entity_name?` [${r.entity_name}]`:''} ${String(r.content).slice(0,220)}`).join('\n'):'No matching knowledge.';
      await i.reply({ephemeral:true,content:text.slice(0,1900)});return;
    }
    const id=i.options.getString('id',false);
    if(sub==='forget'&&id){const ok=await knowledgeRepo.retractByReference(i.guildId,id);await i.reply({ephemeral:true,content:ok?'Knowledge entry retracted.':'Knowledge entry not found/active.'});return;}
    if(sub==='source'&&id){
      const row=await knowledgeRepo.getByReference(i.guildId,id);if(!row){await i.reply({ephemeral:true,content:'Knowledge entry not found.'});return;}
      let link:string|null=null;
      if(row.source_channel_id&&row.source_message_id){const sourceChannel=i.guild.channels.cache.get(String(row.source_channel_id));const member=await i.guild.members.fetch(i.user.id);if(sourceChannel?.permissionsFor(member)?.has(PermissionsBitField.Flags.ViewChannel))link=discordMessageUrl(i.guildId,String(row.source_channel_id),String(row.source_message_id));}
      await i.reply({ephemeral:true,content:link??'This entry has no source message you can view.'});return;
    }
    if(sub==='correct'){
      const content=i.options.getString('content',true);const factKey=i.options.getString('fact-key',false);const entity=i.options.getString('entity',false);
      const currentChannel=i.guild.channels.cache.get(i.channelId);const publicToEveryone=!!currentChannel?.permissionsFor(i.guild.roles.everyone)?.has(PermissionsBitField.Flags.ViewChannel);
      const entry=await knowledgeRepo.addAuthoritative({guildId:i.guildId,category:'manual_correction',subject:null,factKey:factKey??null,entityName:entity??null,content,keywords:content.toLowerCase().split(/\s+/).slice(0,12),sourceChannelId:i.channelId,sourceUserId:i.user.id,audience:publicToEveryone?'PUBLIC':'SOURCE_CHANNEL',visibilityChannelId:i.channelId,sourceCreatedAt:new Date()});
      await i.reply({ephemeral:true,content:`Saved correction as \`${formatKnowledgeId(entry.public_number)}\` (${publicToEveryone?'public':'this-channel-only'}).`});return;
    }
  }

  if(i.commandName==='ai-usage'){
    const days=i.options.getInteger('days')??7;const rows=await usage.summary(i.guildId,days);const text=rows.length?rows.map((r:any)=>`• ${r.request_type} / ${r.model}: ${r.requests} req, ${r.total_tokens} tokens`).join('\n'):'No AI usage recorded.';await i.reply({ephemeral:true,content:`Last ${days} days:\n${text}`.slice(0,1900)});return;
  }

  if(i.commandName==='analytics'){
    const sub=i.options.getSubcommand();const days=i.options.getInteger('days')??7;const limit=i.options.getInteger('limit')??10;
    if(sub==='top'){
      const rows=await analytics.topMembers(i.guildId,days,limit);const text=rows.length?rows.map((r:any,idx:number)=>`${idx+1}. <@${r.user_id}> — score **${Number(r.score).toFixed(1)}**, ${r.messages} msgs, ${r.meaningful_messages} meaningful, ${r.invite_joins} invite joins`).join('\n'):'No community activity yet.';await i.reply({ephemeral:true,content:text.slice(0,1900)});return;
    }
    const rows=await analytics.inactiveMembers(i.guildId,days,limit);const text=rows.length?rows.map((r:any)=>`• <@${r.user_id}> — last active ${r.last_active_at?`<t:${Math.floor(new Date(r.last_active_at).getTime()/1000)}:R>`:'never recorded'}`).join('\n'):'No matching inactive community members.';await i.reply({ephemeral:true,content:text.slice(0,1900)});return;
  }
}
