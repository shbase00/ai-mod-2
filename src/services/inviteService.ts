import type { Guild, GuildMember } from 'discord.js';
import { InviteRepository } from '../repositories/inviteRepository.js';
import { AnalyticsRepository } from '../repositories/analyticsRepository.js';
import { log } from '../core/logger.js';

export class InviteService {
  constructor(private readonly repo=new InviteRepository(),private readonly analytics=new AnalyticsRepository()){}

  async snapshot(guild:Guild):Promise<void>{
    try{
      const invites=await guild.invites.fetch();
      await this.repo.replaceSnapshots(guild.id,[...invites.values()].map(i=>({code:i.code,uses:i.uses??0,inviterUserId:i.inviter?.id??null})));
    }catch(error){log('warn','invite_snapshot_failed',{guildId:guild.id,error:error instanceof Error?error.message:String(error)});}
  }

  async memberJoined(member:GuildMember):Promise<void>{
    const before=await this.repo.snapshots(member.guild.id);
    try{
      const now=await member.guild.invites.fetch();
      const changed=[...now.values()].filter(i=>(i.uses??0)>(before.get(i.code)?.uses??0));
      let inviter:string|null=null,code:string|null=null,confidence=0;
      if(changed.length===1){inviter=changed[0]!.inviter?.id??null;code=changed[0]!.code;confidence=1;}
      else if(changed.length>1){confidence=0.25;}
      await this.repo.recordJoin(member.guild.id,member.id,inviter,code,confidence);
      if(inviter && confidence===1) await this.analytics.addInviteJoin(member.guild.id,inviter);
      await this.repo.replaceSnapshots(member.guild.id,[...now.values()].map(i=>({code:i.code,uses:i.uses??0,inviterUserId:i.inviter?.id??null})));
    }catch(error){log('warn','invite_attribution_failed',{guildId:member.guild.id,userId:member.id,error:error instanceof Error?error.message:String(error)});}
  }
}
