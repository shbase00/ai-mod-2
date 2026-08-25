import { db } from '../db/pool.js';

export interface ProactiveState {
  guild_id:string;
  channel_id:string;
  anchor_message_id:string|null;
  next_proactive_at:Date|null;
  claim_until:Date|null;
  last_proactive_at:Date|null;
  last_sent_anchor_message_id:string|null;
  local_date:string|null;
  daily_count:number;
}

export class SocialStateRepository {
  async getProactive(guildId:string,channelId:string):Promise<ProactiveState|null>{
    const row=(await db.query('SELECT * FROM proactive_channel_state WHERE guild_id=$1 AND channel_id=$2',[guildId,channelId])).rows[0];
    if(!row)return null;
    return {...row,next_proactive_at:row.next_proactive_at?new Date(row.next_proactive_at):null,claim_until:row.claim_until?new Date(row.claim_until):null,last_proactive_at:row.last_proactive_at?new Date(row.last_proactive_at):null,daily_count:Number(row.daily_count??0)} as ProactiveState;
  }

  async setAnchor(guildId:string,channelId:string,anchorMessageId:string,nextAt:Date,localDate:string):Promise<void>{
    await db.query(`INSERT INTO proactive_channel_state(guild_id,channel_id,anchor_message_id,next_proactive_at,local_date,daily_count,updated_at)
      VALUES($1,$2,$3,$4,$5,0,NOW())
      ON CONFLICT(guild_id,channel_id) DO UPDATE SET
        anchor_message_id=EXCLUDED.anchor_message_id,
        next_proactive_at=EXCLUDED.next_proactive_at,
        claim_until=NULL,
        local_date=EXCLUDED.local_date,
        daily_count=CASE WHEN proactive_channel_state.local_date IS DISTINCT FROM EXCLUDED.local_date THEN 0 ELSE proactive_channel_state.daily_count END,
        updated_at=NOW()
      WHERE proactive_channel_state.anchor_message_id IS DISTINCT FROM EXCLUDED.anchor_message_id`,[guildId,channelId,anchorMessageId,nextAt,localDate]);
  }

  async claimDue(guildId:string,channelId:string,anchorMessageId:string,localDate:string,dailyCap:number):Promise<boolean>{
    const row=await db.query(`UPDATE proactive_channel_state SET claim_until=NOW()+INTERVAL '10 minutes',updated_at=NOW(),
      daily_count=CASE WHEN local_date IS DISTINCT FROM $4 THEN 0 ELSE daily_count END,
      local_date=$4
      WHERE guild_id=$1 AND channel_id=$2 AND anchor_message_id=$3
        AND next_proactive_at IS NOT NULL AND next_proactive_at<=NOW()
        AND last_sent_anchor_message_id IS DISTINCT FROM $3
        AND (claim_until IS NULL OR claim_until<NOW())
        AND (CASE WHEN local_date IS DISTINCT FROM $4 THEN 0 ELSE daily_count END)<$5
      RETURNING channel_id`,[guildId,channelId,anchorMessageId,localDate,dailyCap]);
    return !!row.rowCount;
  }

  async markProactiveSent(guildId:string,channelId:string,anchorMessageId:string,localDate:string):Promise<void>{
    await db.query(`UPDATE proactive_channel_state SET last_proactive_at=NOW(),last_sent_anchor_message_id=$3,next_proactive_at=NULL,claim_until=NULL,
      local_date=$4,daily_count=CASE WHEN local_date IS DISTINCT FROM $4 THEN 1 ELSE daily_count+1 END,updated_at=NOW()
      WHERE guild_id=$1 AND channel_id=$2`,[guildId,channelId,anchorMessageId,localDate]);
  }

  async releaseProactiveClaim(guildId:string,channelId:string,delayMinutes=30):Promise<void>{
    await db.query(`UPDATE proactive_channel_state SET claim_until=NULL,next_proactive_at=GREATEST(COALESCE(next_proactive_at,NOW()),NOW()+($3::text||' minutes')::interval),updated_at=NOW() WHERE guild_id=$1 AND channel_id=$2`,[guildId,channelId,String(delayMinutes)]);
  }

  async claimCooldown(guildId:string,channelId:string,key:string,minutes:number):Promise<boolean>{
    const row=await db.query(`INSERT INTO social_channel_cooldowns(guild_id,channel_id,cooldown_key,last_at) VALUES($1,$2,$3,NOW())
      ON CONFLICT(guild_id,channel_id,cooldown_key) DO UPDATE SET last_at=NOW()
      WHERE social_channel_cooldowns.last_at<=NOW()-($4::text||' minutes')::interval
      RETURNING cooldown_key`,[guildId,channelId,key,String(minutes)]);
    return !!row.rowCount;
  }

  async recentWelcomes(guildId:string,limit=20):Promise<string[]>{
    return (await db.query('SELECT content FROM welcome_history WHERE guild_id=$1 ORDER BY created_at DESC LIMIT $2',[guildId,limit])).rows.map(r=>String(r.content));
  }
  async addWelcome(guildId:string,memberUserId:string,messageId:string,content:string):Promise<void>{
    await db.query('INSERT INTO welcome_history(guild_id,member_user_id,message_id,content) VALUES($1,$2,$3,$4)',[guildId,memberUserId,messageId,content.slice(0,1000)]);
  }
}
