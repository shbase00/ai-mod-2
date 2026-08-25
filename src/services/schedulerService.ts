import type { Client, GuildTextBasedChannel, Message } from 'discord.js';
import { TaskRepository } from '../repositories/taskRepository.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
import { ConversationRepository } from '../repositories/conversationRepository.js';
import { AIService } from './aiService.js';
import { ProactiveChatService } from './proactiveChatService.js';
import { communityVoiceInstructions } from '../core/chatStyle.js';
import { db } from '../db/pool.js';
import { env } from '../config/env.js';
import { log } from '../core/logger.js';
import { MessageReferenceRepository } from '../repositories/messageReferenceRepository.js';
import { scopedGuilds } from '../core/guildScope.js';

export class SchedulerService {
  private timer:NodeJS.Timeout|null=null;
  private running=false;
  private readonly proactive:ProactiveChatService;
  private lastCleanup=0;

  constructor(
    private readonly client:Client,
    private readonly tasks=new TaskRepository(),
    private readonly settings=new SettingsRepository(),
    private readonly ai=new AIService(),
    private readonly conversations=new ConversationRepository(),
    private readonly references=new MessageReferenceRepository(),
  ){
    this.proactive=new ProactiveChatService(client,settings,ai,conversations);
  }

  start():void{if(this.timer)return;this.timer=setInterval(()=>void this.tick(),env.schedulerPollMs);void this.tick();}
  stop():void{if(this.timer)clearInterval(this.timer);this.timer=null;}

  private async runNamed(name:string,fn:()=>Promise<void>):Promise<void>{
    try{await fn();}catch(error){log('error','scheduler_routine_failed',{routine:name,error:error instanceof Error?error.message:String(error),stack:error instanceof Error?error.stack:undefined});}
  }

  private async tick():Promise<void>{
    if(this.running){log('debug','scheduler_tick_skipped_overlap');return;}
    this.running=true;
    try{
      await Promise.all([
        this.runNamed('prereminders',()=>this.runPrereminders()),
        this.runNamed('tasks',()=>this.runTasks()),
        this.runNamed('greetings',()=>this.runGreetings()),
        this.runNamed('proactive',()=>this.proactive.tick()),
        this.runNamed('cleanup',()=>this.cleanup()),
      ]);
    }finally{this.running=false;}
  }


  private async cleanup():Promise<void>{
    if(Date.now()-this.lastCleanup<60*60_000)return;
    await this.conversations.cleanup(env.conversationRetentionDays);
    await db.query(`UPDATE knowledge_entries SET lifecycle_status='expired',active=FALSE,updated_at=NOW() WHERE active=TRUE AND valid_until IS NOT NULL AND valid_until<=NOW()`);
    // Short-lived operational/social evidence must not grow forever. Strike state and
    // durable official knowledge are intentionally kept; these auxiliary rows are not.
    await Promise.all([
      db.query(`DELETE FROM moderation_link_observations WHERE created_at<NOW()-INTERVAL '14 days'`),
      db.query(`DELETE FROM moderation_review_requests WHERE created_at<NOW()-INTERVAL '90 days'`),
      db.query(`DELETE FROM welcome_history WHERE created_at<NOW()-INTERVAL '90 days'`),
      db.query(`DELETE FROM social_channel_cooldowns WHERE last_at<NOW()-INTERVAL '30 days'`),
    ]);
    this.lastCleanup=Date.now();
  }

  private async runPrereminders():Promise<void>{
    for(const task of await this.tasks.claimPrereminders(20,env.discordGuildId)){
      try{
        if(String(task.task_type)==='aco'){await this.tasks.markPrereminded(task.id,null);continue;}
        const teamChannelId=await this.settings.getFirstChannel(task.guild_id,'TEAM_HELP');
        let reminderMessageId:string|null=task.prereminder_message_id?String(task.prereminder_message_id):null;
        if(teamChannelId&&!reminderMessageId){
          const c=await this.client.channels.fetch(teamChannelId);
          if(c?.isTextBased()&&c.isSendable()&&'messages' in c){
            const reminder=`Reminder: scheduled **${task.task_type}** will post <t:${Math.floor(new Date(task.scheduled_at).getTime()/1000)}:R>.`;
            const recovered=await this.findAlreadyDelivered(c as GuildTextBasedChannel,{created_at:new Date(task.preremind_at??task.created_at??0)},reminder);
            if(recovered)reminderMessageId=recovered.id;else reminderMessageId=(await (c as GuildTextBasedChannel).send({content:reminder,allowedMentions:{parse:[]}})).id;
          }
        }
        await this.tasks.markPrereminded(task.id,reminderMessageId);
      }catch(error){
        await this.tasks.releasePrereminder(task.id).catch(()=>undefined);
        log('warn','task_prereminder_failed',{taskId:task.id,error:error instanceof Error?error.message:String(error)});
      }
    }
  }

  private async findAlreadyDelivered(channel:GuildTextBasedChannel,task:any,content:string):Promise<Message|null>{
    try{
      const recent=await channel.messages.fetch({limit:50});
      const createdAt=new Date(task.created_at??0).getTime();
      return [...recent.values()].find(m=>m.author.id===this.client.user?.id&&m.content===content&&m.createdTimestamp>=createdAt-60_000)??null;
    }catch{return null;}
  }

  private async runTasks():Promise<void>{
    for(const task of await this.tasks.claimDue(20,env.discordGuildId)){
      try{
        if(String(task.task_type)==='aco'){await this.tasks.complete(task.id);log('info','legacy_aco_task_skipped',{taskId:task.id});continue;}
        if(task.delivery_message_id){await this.tasks.complete(task.id);continue;}
        const channel=await this.client.channels.fetch(task.target_channel_id);if(!channel?.isTextBased()||!channel.isSendable()||!('messages' in channel))throw new Error('Target channel unavailable or not sendable');
        const guildSettings=await this.settings.getGuild(task.guild_id);const botName=String(guildSettings?.bot_display_name??'Shaky');
        const content=task.rendered_content||await this.ai.generate({guildId:task.guild_id,requestType:'scheduled_generation',instructions:`${communityVoiceInstructions(botName)}\nWrite the requested Discord community message. Preserve facts exactly. Do not invent details or mentions. Output only the message.`,input:task.instructions,maxOutputTokens:350});
        if(!task.rendered_content)await this.tasks.rememberRendered(task.id,content);

        // If Discord accepted a previous attempt but the DB write failed/crashed, recover
        // by exact bot-content match before sending again. This closes the common duplicate
        // window without adding visible idempotency markers to community messages.
        const recovered=await this.findAlreadyDelivered(channel as GuildTextBasedChannel,task,content.slice(0,1900));
        if(recovered){await this.tasks.markDelivered(task.id,recovered.id);await this.tasks.complete(task.id);log('info','scheduled_task_delivery_recovered',{taskId:task.id,messageId:recovered.id});continue;}

        const sent=await (channel as GuildTextBasedChannel).send({content:content.slice(0,1900),allowedMentions:{parse:[]}});
        await this.tasks.markDelivered(task.id,sent.id);
        await this.conversations.add(task.guild_id,task.target_channel_id,sent.id,this.client.user!.id,true,sent.content);
        const sourceKind:'bot_official'|null=['announcement','engagement','success'].includes(String(task.task_type))?'bot_official':null;
        if(sourceKind)await this.references.add({guildId:task.guild_id,channelId:task.target_channel_id,messageId:sent.id,userId:sent.author.id,content:sent.content,kind:sourceKind,sourceCreatedAt:sent.createdAt}).catch(()=>undefined);
        await this.tasks.complete(task.id);
      }catch(error){await this.tasks.retryOrFail(task.id,error instanceof Error?error.message:String(error),Number(task.attempt_count??1),Number(task.max_attempts??4));}
    }
  }

  private localParts(date:Date,timeZone:string):{date:string;time:string}{const parts=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);const get=(type:string)=>parts.find(p=>p.type===type)?.value??'';return {date:`${get('year')}-${get('month')}-${get('day')}`,time:`${get('hour')}:${get('minute')}`};}
  private greetingDue(localTime:string,scheduledTime:string):boolean{const parse=(value:string):[number,number]|null=>{const parts=value.split(':');if(parts.length!==2)return null;const hours=Number(parts[0]??Number.NaN);const minutes=Number(parts[1]??Number.NaN);if(!Number.isInteger(hours)||!Number.isInteger(minutes)||hours<0||hours>23||minutes<0||minutes>59)return null;return [hours,minutes];};const local=parse(localTime);const scheduled=parse(scheduledTime);if(!local||!scheduled)return false;const [lh,lm]=local;const [sh,sm]=scheduled;const delta=(lh*60+lm)-(sh*60+sm);return delta>=0&&delta<=45;}
  private async claimRecurring(guildId:string,key:string,localDate:string):Promise<boolean>{
    const inserted=await db.query(`INSERT INTO recurring_runs(guild_id,run_key,local_date,status,claimed_at,updated_at,attempt_count) VALUES($1,$2,$3,'running',NOW(),NOW(),1) ON CONFLICT DO NOTHING RETURNING run_key`,[guildId,key,localDate]);if(inserted.rowCount)return true;
    // Failed greetings are retried with a short cool-off and a hard attempt cap instead
    // of hammering Discord/OpenAI every scheduler tick for the whole grace window.
    const recovered=await db.query(`UPDATE recurring_runs SET status='running',claimed_at=NOW(),updated_at=NOW(),failure_info=NULL,attempt_count=attempt_count+1 WHERE guild_id=$1 AND run_key=$2 AND local_date=$3 AND attempt_count<4 AND ((status='failed' AND updated_at<NOW()-INTERVAL '2 minutes') OR (status='running' AND claimed_at<NOW()-INTERVAL '10 minutes')) RETURNING run_key`,[guildId,key,localDate]);return !!recovered.rowCount;
  }
  private async getRecurring(guildId:string,key:string,date:string){return (await db.query(`SELECT * FROM recurring_runs WHERE guild_id=$1 AND run_key=$2 AND local_date=$3`,[guildId,key,date])).rows[0]??null;}
  private async rememberRecurringRendered(guildId:string,key:string,date:string,content:string):Promise<void>{await db.query(`UPDATE recurring_runs SET rendered_content=$4,updated_at=NOW() WHERE guild_id=$1 AND run_key=$2 AND local_date=$3`,[guildId,key,date,content]);}
  private async markRecurringDelivered(guildId:string,key:string,date:string,messageId:string):Promise<void>{await db.query(`UPDATE recurring_runs SET delivery_message_id=$4,updated_at=NOW() WHERE guild_id=$1 AND run_key=$2 AND local_date=$3`,[guildId,key,date,messageId]);}
  private async completeRecurring(guildId:string,key:string,date:string):Promise<void>{await db.query(`UPDATE recurring_runs SET status='completed',executed_at=NOW(),updated_at=NOW() WHERE guild_id=$1 AND run_key=$2 AND local_date=$3`,[guildId,key,date]);}
  private async failRecurring(guildId:string,key:string,date:string,error:string):Promise<void>{await db.query(`UPDATE recurring_runs SET status='failed',failure_info=$4,updated_at=NOW() WHERE guild_id=$1 AND run_key=$2 AND local_date=$3`,[guildId,key,date,error.slice(0,1000)]);}

  private async runGreetings():Promise<void>{
    for(const guildId of scopedGuilds(this.client).map(g=>g.id)){
      const settings=await this.settings.getGuild(guildId);if(!settings)continue;const botName=String(settings.bot_display_name??'Shaky');const local=this.localParts(new Date(),String(settings.timezone));
      const specs:[string,string|null,string][]=[['morning',settings.morning_time?String(settings.morning_time).slice(0,5):null,`${communityVoiceInstructions(botName)}\nSend a very short natural good-morning Discord message. No formal tone. Do not ask the same generic engagement question every day.`],['evening',settings.evening_time?String(settings.evening_time).slice(0,5):null,`${communityVoiceInstructions(botName)}\nSend a very short natural evening message. Keep it casual; a question is optional, not required.`]];
      for(const [key,time,instruction] of specs){
        if(!time||!this.greetingDue(local.time,time))continue;if(!(await this.claimRecurring(guildId,key,local.date)))continue;
        try{
          const channelId=(await this.settings.getFirstChannel(guildId,'GENERAL'))??(await this.settings.getFirstChannel(guildId,'AI_WRITE'));if(!channelId)throw new Error('No GENERAL/AI_WRITE channel configured');
          const c=await this.client.channels.fetch(channelId);if(!c?.isTextBased()||!c.isSendable()||!('messages' in c))throw new Error('Greeting channel unavailable');
          const recurring=await this.getRecurring(guildId,key,local.date);
          const roleId=key==='morning'&&settings.morning_greeting_role_id?String(settings.morning_greeting_role_id):null;
          let body=recurring?.rendered_content?String(recurring.rendered_content):'';
          if(!body){const text=await this.ai.generate({guildId,requestType:'engagement',instructions:instruction,input:`Server local date: ${local.date}`,maxOutputTokens:100});body=roleId?`<@&${roleId}> ${text.slice(0,450)}`:text.slice(0,500);await this.rememberRecurringRendered(guildId,key,local.date,body);}
          if(recurring?.delivery_message_id){await this.completeRecurring(guildId,key,local.date);continue;}
          const recovered=await this.findAlreadyDelivered(c as GuildTextBasedChannel,{created_at:new Date(Date.now()-60*60_000)},body);
          if(recovered){await this.markRecurringDelivered(guildId,key,local.date,recovered.id);await this.completeRecurring(guildId,key,local.date);continue;}
          const sent=await (c as GuildTextBasedChannel).send({content:body,allowedMentions:roleId?{roles:[roleId],parse:[]}:{parse:[]}});
          await this.markRecurringDelivered(guildId,key,local.date,sent.id);
          await this.conversations.add(guildId,channelId,sent.id,this.client.user!.id,true,sent.content);
          await this.completeRecurring(guildId,key,local.date);
        }catch(error){await this.failRecurring(guildId,key,local.date,error instanceof Error?error.message:String(error));log('warn','greeting_failed',{guildId,key,error:error instanceof Error?error.message:String(error)});}
      }
    }
  }
}
