import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import { env } from './config/env.js';
import { db } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { SettingsRepository } from './repositories/settingsRepository.js';
import { AnalyticsRepository } from './repositories/analyticsRepository.js';
import { TrustedTeamService } from './services/trustedTeamService.js';
import { InviteService } from './services/inviteService.js';
import { SchedulerService } from './services/schedulerService.js';
import { WelcomeService } from './services/welcomeService.js';
import { HistoryBackfillService } from './services/historyBackfillService.js';
import { handleMessage, handleMessageUpdate, handleMessageDelete } from './discord/messageHandler.js';
import { handleInteraction } from './discord/interactionHandler.js';
import { log } from './core/logger.js';
import { commands, commandNames } from './discord/commandDefinitions.js';
import { isGuildAllowed, scopedGuilds } from './core/guildScope.js';
import { APP_VERSION } from './core/version.js';
import { KnowledgeRepository } from './repositories/knowledgeRepository.js';
import { MessageReferenceRepository } from './repositories/messageReferenceRepository.js';

const client=new Client({
  intents:[
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials:[Partials.Message,Partials.Channel,Partials.Reaction],
});

const settings=new SettingsRepository();
const analytics=new AnalyticsRepository();
const trusted=new TrustedTeamService(settings);
const invites=new InviteService();
const scheduler=new SchedulerService(client);
const welcome=new WelcomeService();
const historyBackfill=new HistoryBackfillService(client,settings,trusted);
const knowledgeRepo=new KnowledgeRepository();
const messageReferences=new MessageReferenceRepository();

client.once(Events.ClientReady,async ready=>{
  try{
  log('info','discord_ready',{userId:ready.user.id,guildCount:ready.guilds.cache.size});

  // This application previously hosted another bot with global commands. Global and
  // guild commands are separate registries in Discord, so clear legacy global commands
  // before installing the current guild-scoped command set. This bot is intentionally
  // single-server for now.
  try{
    const existingGlobalCommands=await ready.application.commands.fetch();
    if(existingGlobalCommands.size>0){
      const names=[...existingGlobalCommands.values()].map(command=>command.name);
      await ready.application.commands.set([]);
      log('info','legacy_global_commands_cleared',{count:names.length,names});
    }else{
      log('info','no_legacy_global_commands_found');
    }
  }catch(error){
    log('error','global_command_cleanup_failed',{error:error instanceof Error?error.message:String(error)});
  }

  // Register guild-scoped slash commands after login so command availability does not
  // depend on a separate pre-start REST step or a manually copied application ID.
  const connectedGuilds=[...ready.guilds.cache.values()];
  const targetGuilds=scopedGuilds(ready);
  if(env.discordGuildId && targetGuilds.length===0){
    log('error','configured_guild_not_connected',{
      configuredGuildId:env.discordGuildId,
      connectedGuilds:connectedGuilds.map(g=>({id:g.id,name:g.name})),
      hint:'DISCORD_GUILD_ID must be the Server ID of a guild where this bot application is installed.'
    });
  }
  for(const guild of targetGuilds){
    try{
      await guild.commands.set(commands);
      log('info','guild_commands_registered',{guildId:guild.id,count:commands.length,names:commandNames});
    }catch(error){
      log('error','guild_command_registration_failed',{guildId:guild.id,error:error instanceof Error?error.message:String(error)});
    }
  }
  if(env.discordGuildId){
    for(const guild of connectedGuilds.filter(g=>g.id!==env.discordGuildId)){
      try{await guild.commands.set([]);log('info','out_of_scope_guild_commands_cleared',{guildId:guild.id,name:guild.name});}
      catch(error){log('warn','out_of_scope_command_cleanup_failed',{guildId:guild.id,error:error instanceof Error?error.message:String(error)});}
    }
  }
  for(const guild of targetGuilds){
    await settings.ensureGuild(guild.id,env.timezone,env.participationLevel,env.teamPrereminderMinutes);
    const markedOwnerFacts=await knowledgeRepo.markOwnerSources(guild.id,guild.ownerId);
    if(markedOwnerFacts)log('info','knowledge_owner_sources_marked',{guildId:guild.id,count:markedOwnerFacts});
    await invites.snapshot(guild);
    try{
      const members=await guild.members.fetch();
      for(const member of members.values()) await analytics.upsertMember(guild.id,member.id,await trusted.classify(member),member.joinedAt??undefined);
    }catch(error){log('warn','initial_member_sync_failed',{guildId:guild.id,error:error instanceof Error?error.message:String(error)});}
  }
  scheduler.start();
  historyBackfill.start();
  }catch(error){log('error','client_ready_failed',{error:error instanceof Error?error.message:String(error),stack:error instanceof Error?error.stack:undefined});void shutdown('client_ready_failed',1);}
});

client.on(Events.GuildCreate,(guild)=>{void (async()=>{
  if(!isGuildAllowed(guild.id)){
    log('warn','guild_joined_out_of_scope',{guildId:guild.id,name:guild.name,configuredGuildId:env.discordGuildId});
    return;
  }
  try{
    await guild.commands.set(commands);
    await settings.ensureGuild(guild.id,env.timezone,env.participationLevel,env.teamPrereminderMinutes);
    await knowledgeRepo.markOwnerSources(guild.id,guild.ownerId);
    await invites.snapshot(guild);
    log('info','guild_initialized',{guildId:guild.id,name:guild.name,commands:commandNames});
  }catch(error){log('error','guild_initialization_failed',{guildId:guild.id,error:error instanceof Error?error.message:String(error)});}
})();});

function eventFailure(event:string,context:Record<string,unknown>,error:unknown):void{log('error','discord_event_failed',{event,...context,error:error instanceof Error?error.message:String(error),stack:error instanceof Error?error.stack:undefined});}
client.on(Events.MessageCreate,(message)=>{if(!isGuildAllowed(message.guildId))return;void handleMessage(message).catch(error=>eventFailure('MessageCreate',{guildId:message.guildId,messageId:message.id},error));});
client.on(Events.MessageUpdate,(_oldMessage,newMessage)=>{if(!isGuildAllowed(newMessage.guildId))return;void (async()=>{const message=newMessage.partial?await newMessage.fetch():newMessage;await handleMessageUpdate(message);})().catch(error=>eventFailure('MessageUpdate',{guildId:newMessage.guildId,messageId:newMessage.id},error));});
client.on(Events.MessageDelete,(message)=>{if(!isGuildAllowed(message.guildId))return;void handleMessageDelete(message.guildId!,message.id).catch(error=>eventFailure('MessageDelete',{guildId:message.guildId,messageId:message.id},error));});
client.on(Events.InteractionCreate,(interaction)=>{if(!isGuildAllowed(interaction.guildId))return;void handleInteraction(interaction).catch(error=>eventFailure('InteractionCreate',{guildId:interaction.guildId,interactionId:interaction.id},error));});
client.on(Events.GuildMemberAdd,(member)=>{if(!isGuildAllowed(member.guild.id))return;void (async()=>{await settings.ensureGuild(member.guild.id,env.timezone,env.participationLevel,env.teamPrereminderMinutes);await analytics.upsertMember(member.guild.id,member.id,await trusted.classify(member),member.joinedAt??undefined);await invites.memberJoined(member);await welcome.welcome(member);})().catch(error=>eventFailure('GuildMemberAdd',{guildId:member.guild.id,userId:member.id},error));});
client.on(Events.GuildMemberUpdate,(_oldMember,newMember)=>{if(!isGuildAllowed(newMember.guild.id))return;void (async()=>{const nowTrusted=await trusted.isTrusted(newMember);if(!nowTrusted){const retracted=await knowledgeRepo.retractBySourceUser(newMember.guild.id,newMember.id);await messageReferences.removeTrustedByUser(newMember.guild.id,newMember.id);if(retracted>0)log('info','trusted_authority_revoked',{guildId:newMember.guild.id,userId:newMember.id,retractedKnowledge:retracted});}await analytics.upsertMember(newMember.guild.id,newMember.id,await trusted.classify(newMember),newMember.joinedAt??undefined);})().catch(error=>eventFailure('GuildMemberUpdate',{guildId:newMember.guild.id,userId:newMember.id},error));});
client.on(Events.GuildMemberRemove,(member)=>{if(!isGuildAllowed(member.guild.id))return;void analytics.markLeft(member.guild.id,member.id).catch(error=>log('warn','member_leave_tracking_failed',{guildId:member.guild.id,userId:member.id,error:error instanceof Error?error.message:String(error)}));});
client.on(Events.MessageReactionAdd,(reaction,user)=>void (async()=>{
  if(user.bot) return;
  try{
    if(reaction.partial) await reaction.fetch();
    const message=reaction.message;
    if(!message.guildId || !isGuildAllowed(message.guildId)) return;
    const giver=await message.guild?.members.fetch(user.id);if(!giver) return;
    const giverType=await trusted.classify(giver);await analytics.upsertMember(message.guildId,user.id,giverType,giver.joinedAt??undefined);
    const emojiKey=reaction.emoji.id?`${reaction.emoji.name??'emoji'}:${reaction.emoji.id}`:(reaction.emoji.name??'unknown');
    await analytics.recordReaction(message.guildId,message.channelId,message.id,user.id,message.author?.bot?null:(message.author?.id??null),emojiKey);
  }catch(error){log('warn','reaction_tracking_failed',{error:error instanceof Error?error.message:String(error)});}
})());

let shuttingDown=false;
async function shutdown(signal:string,code=0){
  if(shuttingDown)return;shuttingDown=true;log(code?'error':'info','shutdown',{signal,code});scheduler.stop();historyBackfill.stop();client.destroy();
  await db.end().catch(error=>log('error','database_shutdown_failed',{error:error instanceof Error?error.message:String(error)}));process.exit(code);
}
process.on('SIGTERM',()=>void shutdown('SIGTERM'));
process.on('SIGINT',()=>void shutdown('SIGINT'));
process.on('unhandledRejection',(reason)=>{log('error','unhandled_rejection',{reason:reason instanceof Error?reason.message:String(reason)});void shutdown('unhandledRejection',1);});
process.on('uncaughtException',(error)=>{log('error','uncaught_exception',{error:error.message,stack:error.stack});void shutdown('uncaughtException',1);});

log('info','startup_begin',{node:process.version,version:APP_VERSION});
try {
  log('info','database_migration_start');
  await runMigrations();
  log('info','database_migration_complete');
  log('info','discord_login_start');
  await client.login(env.discordToken);
} catch (error) {
  log('error','startup_failed',{error:error instanceof Error?error.message:String(error),stack:error instanceof Error?error.stack:undefined});
  await db.end().catch(()=>undefined);
  process.exit(1);
}
