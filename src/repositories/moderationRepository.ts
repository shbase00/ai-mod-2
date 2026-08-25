import { db } from '../db/pool.js';
import { DEFAULT_SAFE_LINK_DOMAINS, normalizeSafeDomainInput } from '../core/linkSpam.js';

export class ModerationRepository {
  async safeDomains(guildId:string):Promise<string[]>{
    const rows=(await db.query('SELECT domain FROM moderation_safe_domains WHERE guild_id=$1 ORDER BY domain',[guildId])).rows.map(r=>String(r.domain));
    return [...new Set([...DEFAULT_SAFE_LINK_DOMAINS,...rows])];
  }
  async addSafeDomain(guildId:string,domainInput:string,createdBy:string):Promise<string|null>{const domain=normalizeSafeDomainInput(domainInput);if(!domain)return null;await db.query('INSERT INTO moderation_safe_domains(guild_id,domain,created_by_user_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[guildId,domain,createdBy]);return domain;}
  async removeSafeDomain(guildId:string,domainInput:string):Promise<boolean>{const domain=normalizeSafeDomainInput(domainInput);if(!domain||DEFAULT_SAFE_LINK_DOMAINS.includes(domain as any))return false;return (await db.query('DELETE FROM moderation_safe_domains WHERE guild_id=$1 AND domain=$2',[guildId,domain])).rowCount===1;}
  async recentLinkCounts(guildId:string,userId:string,fingerprint:string,domain:string,minutes=5,excludeMessageId?:string):Promise<{exact:number;domain:number}>{
    const row=(await db.query(`SELECT COUNT(*) FILTER(WHERE fingerprint=$3)::int AS exact,COUNT(*) FILTER(WHERE domain=$4)::int AS domain_count
      FROM moderation_link_observations WHERE guild_id=$1 AND user_id=$2
        AND created_at>=NOW()-($5::text||' minutes')::interval
        AND ($6::text IS NULL OR message_id<>$6)`,[guildId,userId,fingerprint,domain,String(minutes),excludeMessageId??null])).rows[0];
    return {exact:Number(row?.exact??0),domain:Number(row?.domain_count??0)};
  }
  async clearMessageObservations(guildId:string,messageId:string):Promise<void>{await db.query('DELETE FROM moderation_link_observations WHERE guild_id=$1 AND message_id=$2',[guildId,messageId]);}
  async observeLink(input:{guildId:string;userId:string;messageId:string;channelId:string;url:string;domain:string;fingerprint:string}):Promise<void>{await db.query('INSERT INTO moderation_link_observations(guild_id,user_id,message_id,channel_id,url,domain,fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7)',[input.guildId,input.userId,input.messageId,input.channelId,input.url.slice(0,1800),input.domain,input.fingerprint]);}
  async issueStrike(guildId:string,userId:string,messageId:string,reason:string):Promise<number>{
    const row=(await db.query(`INSERT INTO moderation_member_strikes(guild_id,user_id,strike_count,last_reason,last_message_id,last_strike_at) VALUES($1,$2,1,$4,$3,NOW()) ON CONFLICT(guild_id,user_id) DO UPDATE SET strike_count=CASE WHEN moderation_member_strikes.last_message_id=EXCLUDED.last_message_id THEN moderation_member_strikes.strike_count WHEN moderation_member_strikes.last_strike_at IS NULL OR moderation_member_strikes.last_strike_at<NOW()-INTERVAL '30 days' THEN 1 ELSE LEAST(3,moderation_member_strikes.strike_count+1) END,last_reason=EXCLUDED.last_reason,last_message_id=EXCLUDED.last_message_id,last_strike_at=CASE WHEN moderation_member_strikes.last_message_id=EXCLUDED.last_message_id THEN moderation_member_strikes.last_strike_at ELSE NOW() END,updated_at=NOW() RETURNING strike_count`,[guildId,userId,messageId,reason])).rows[0];return Number(row?.strike_count??1);
  }
  async getStrike(guildId:string,userId:string):Promise<{strike_count:number;last_reason:string|null;last_strike_at:Date|null}|null>{const row=(await db.query('SELECT strike_count,last_reason,last_strike_at FROM moderation_member_strikes WHERE guild_id=$1 AND user_id=$2',[guildId,userId])).rows[0];return row?{strike_count:Number(row.strike_count),last_reason:row.last_reason?String(row.last_reason):null,last_strike_at:row.last_strike_at?new Date(row.last_strike_at):null}:null;}
  async resetStrike(guildId:string,userId:string):Promise<boolean>{return (await db.query('DELETE FROM moderation_member_strikes WHERE guild_id=$1 AND user_id=$2',[guildId,userId])).rowCount===1;}
  async claimReview(input:{guildId:string;messageId:string;userId:string;channelId:string;reason:string}):Promise<boolean>{
    const r=await db.query(`INSERT INTO moderation_review_requests(guild_id,source_message_id,user_id,channel_id,reason) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING source_message_id`,[input.guildId,input.messageId,input.userId,input.channelId,input.reason.slice(0,1000)]);return !!r.rowCount;
  }
  async logAction(input:{guildId:string;userId:string;messageId?:string|null;channelId?:string|null;action:string;reason?:string|null;strikeCount?:number|null}):Promise<void>{await db.query('INSERT INTO moderation_actions(guild_id,user_id,message_id,channel_id,action,reason,strike_count) VALUES($1,$2,$3,$4,$5,$6,$7)',[input.guildId,input.userId,input.messageId??null,input.channelId??null,input.action,input.reason??null,input.strikeCount??null]);}
}
