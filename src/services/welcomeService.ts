import type { GuildMember, GuildTextBasedChannel } from 'discord.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
import { ConversationRepository } from '../repositories/conversationRepository.js';
import { SocialStateRepository } from '../repositories/socialStateRepository.js';
import { AIService } from './aiService.js';
import { communityVoiceInstructions } from '../core/chatStyle.js';
import { similarity } from '../core/text.js';
import { log } from '../core/logger.js';

const FALLBACKS=[
  'welcome in 👋 good to have you here',
  'yo welcome 👋 hope you enjoy it here',
  'welcome aboard 👋',
  'hey, welcome in 🙌',
  'good to have you with us 👋',
  'welcome! hope your day is going well',
  'welcome to the server 👋 make yourself at home',
  'glad to have you here 🙌',
  'welcome in, hope you vibe with the place 👋',
  'hey hey, welcome 👋',
  'welcome! nice to have you around',
  'made it in 👋 welcome',
];

function tooSimilar(candidate:string,recent:string[]):boolean{
  const clean=candidate.trim();if(!clean)return true;
  return recent.some(previous=>similarity(clean,previous)>=0.60);
}

export class WelcomeService {
  constructor(
    private readonly settings=new SettingsRepository(),
    private readonly conversations=new ConversationRepository(),
    private readonly ai=new AIService(),
    private readonly social=new SocialStateRepository(),
  ){}

  private fallback(recent:string[]):string{
    const choices=FALLBACKS.filter(text=>!tooSimilar(text,recent));
    const pool=choices.length?choices:FALLBACKS;
    return pool[Math.floor(Math.random()*pool.length)]!;
  }

  async welcome(member:GuildMember):Promise<void>{
    if(member.user.bot) return;
    const channelId=(await this.settings.getFirstChannel(member.guild.id,'GENERAL')) ?? (await this.settings.getFirstChannel(member.guild.id,'AI_WRITE'));
    if(!channelId) return;
    try{
      const channel=await member.client.channels.fetch(channelId);
      if(!channel?.isSendable()) return;
      const guildSettings=await this.settings.getGuild(member.guild.id);
      const botName=String(guildSettings?.bot_display_name??'Shaky');
      const recent=await this.social.recentWelcomes(member.guild.id,20).catch(()=>[]);
      let text='';
      for(let attempt=1;attempt<=2;attempt++){
        try{
          const generated=await this.ai.generate({
            guildId:member.guild.id,
            requestType:'welcome',
            instructions:`${communityVoiceInstructions(botName)}\nWrite ONE very short natural Discord welcome for a new member. One sentence maximum. Vary the structure aggressively: do not keep using “welcome in + how's it going + ask if you need anything”. Most welcomes should contain only one idea. Do not include the member mention because the system adds it. Avoid wording, sentence shape, and emoji placement that resembles RECENT WELCOMES.`,
            input:`New member display name: ${member.displayName}\nGENERATION ATTEMPT: ${attempt}\nRECENT WELCOMES TO AVOID:\n${recent.slice(0,16).join('\n')||'(none)'}`,
            maxOutputTokens:80,
          });
          const clean=generated.trim().replace(/^<@!?\d+>\s*/,'').slice(0,500);
          if(clean&&!tooSimilar(clean,recent)){text=clean;break;}
          log('debug','welcome_similarity_rejected',{guildId:member.guild.id,userId:member.id,attempt});
        }catch(error){
          log('debug','welcome_generation_attempt_failed',{guildId:member.guild.id,userId:member.id,attempt,error:error instanceof Error?error.message:String(error)});
        }
      }
      if(!text)text=this.fallback(recent);
      const body=`<@${member.id}> ${text}`;
      const sent=await (channel as GuildTextBasedChannel).send({content:body,allowedMentions:{parse:[],users:[member.id]}});
      await Promise.all([
        this.conversations.add(member.guild.id,channelId,sent.id,member.client.user.id,true,sent.content),
        this.social.addWelcome(member.guild.id,member.id,sent.id,text),
      ]);
    }catch(error){
      log('warn','welcome_failed',{guildId:member.guild.id,userId:member.id,error:error instanceof Error?error.message:String(error)});
    }
  }
}
