import { db } from '../db/pool.js';
import { calculateActivityScore } from '../core/activity.js';

const DATE_SQL=`(NOW() AT TIME ZONE COALESCE((SELECT timezone FROM guild_settings WHERE guild_id=$1),'UTC'))::date`;

export class AnalyticsRepository {
  async upsertMember(guildId:string,userId:string,type:'COMMUNITY'|'TEAM'|'BOT',joinedAt?:Date):Promise<void>{await db.query(`INSERT INTO community_members(guild_id,user_id,member_type,joined_at,is_present,left_at) VALUES($1,$2,$3,$4,TRUE,NULL) ON CONFLICT(guild_id,user_id) DO UPDATE SET member_type=EXCLUDED.member_type,joined_at=COALESCE(community_members.joined_at,EXCLUDED.joined_at),is_present=TRUE,left_at=NULL,updated_at=NOW()`,[guildId,userId,type,joinedAt??null]);}
  async markLeft(guildId:string,userId:string):Promise<void>{await db.query(`UPDATE community_members SET is_present=FALSE,left_at=NOW(),updated_at=NOW() WHERE guild_id=$1 AND user_id=$2`,[guildId,userId]);}

  async recordMessage(guildId:string,userId:string,meaningful:boolean,spammy:boolean,isReply:boolean):Promise<void>{
    await db.query(`UPDATE community_members SET last_active_at=NOW(),updated_at=NOW() WHERE guild_id=$1 AND user_id=$2`,[guildId,userId]);
    await db.query(`INSERT INTO member_activity_daily(guild_id,user_id,activity_date,messages,replies,meaningful_messages,spam_like_messages) VALUES($1,$2,${DATE_SQL},1,$3,$4,$5) ON CONFLICT(guild_id,user_id,activity_date) DO UPDATE SET messages=member_activity_daily.messages+1,replies=member_activity_daily.replies+EXCLUDED.replies,meaningful_messages=member_activity_daily.meaningful_messages+EXCLUDED.meaningful_messages,spam_like_messages=member_activity_daily.spam_like_messages+EXCLUDED.spam_like_messages`,[guildId,userId,isReply?1:0,meaningful?1:0,spammy?1:0]);await this.recalculateToday(guildId,userId);
  }

  async recordReaction(guildId:string,channelId:string,messageId:string,giverUserId:string,receiverUserId:string|null,emojiKey:string):Promise<void>{
    const event=await db.query(`INSERT INTO reaction_activity_events(guild_id,channel_id,message_id,user_id,emoji_key,receiver_user_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING user_id`,[guildId,channelId,messageId,giverUserId,emojiKey,receiverUserId]);if(!event.rowCount)return;
    await db.query(`INSERT INTO member_activity_daily(guild_id,user_id,activity_date,reactions_given) VALUES($1,$2,${DATE_SQL},1) ON CONFLICT(guild_id,user_id,activity_date) DO UPDATE SET reactions_given=member_activity_daily.reactions_given+1`,[guildId,giverUserId]);await this.recalculateToday(guildId,giverUserId);
    if(receiverUserId&&receiverUserId!==giverUserId){await db.query(`INSERT INTO member_activity_daily(guild_id,user_id,activity_date,reactions_received) VALUES($1,$2,${DATE_SQL},1) ON CONFLICT(guild_id,user_id,activity_date) DO UPDATE SET reactions_received=member_activity_daily.reactions_received+1`,[guildId,receiverUserId]);await this.recalculateToday(guildId,receiverUserId);}
  }

  async recordHelpful(guildId:string,userId:string):Promise<void>{await db.query(`INSERT INTO member_activity_daily(guild_id,user_id,activity_date,helpful_interactions) VALUES($1,$2,${DATE_SQL},1) ON CONFLICT(guild_id,user_id,activity_date) DO UPDATE SET helpful_interactions=member_activity_daily.helpful_interactions+1`,[guildId,userId]);await this.recalculateToday(guildId,userId);}
  async addInviteJoin(guildId:string,userId:string):Promise<void>{await db.query(`INSERT INTO member_activity_daily(guild_id,user_id,activity_date,invite_joins) VALUES($1,$2,${DATE_SQL},1) ON CONFLICT(guild_id,user_id,activity_date) DO UPDATE SET invite_joins=member_activity_daily.invite_joins+1`,[guildId,userId]);await this.recalculateToday(guildId,userId);}

  async recalculateToday(guildId:string,userId:string):Promise<void>{const row=(await db.query(`SELECT * FROM member_activity_daily WHERE guild_id=$1 AND user_id=$2 AND activity_date=${DATE_SQL}`,[guildId,userId])).rows[0];if(!row)return;const score=calculateActivityScore({messages:Number(row.messages),replies:Number(row.replies),reactionsReceived:Number(row.reactions_received),reactionsGiven:Number(row.reactions_given),meaningfulMessages:Number(row.meaningful_messages),spamLikeMessages:Number(row.spam_like_messages),helpfulInteractions:Number(row.helpful_interactions),inviteJoins:Number(row.invite_joins)});await db.query(`UPDATE member_activity_daily SET activity_score=$3 WHERE guild_id=$1 AND user_id=$2 AND activity_date=${DATE_SQL}`,[guildId,userId,score]);}

  async topMembers(guildId:string,days=7,limit=10){return (await db.query(`SELECT m.user_id,SUM(a.activity_score)::float AS score,SUM(a.messages)::int AS messages,SUM(a.meaningful_messages)::int AS meaningful_messages,SUM(a.invite_joins)::int AS invite_joins,MAX(m.last_active_at) AS last_active_at FROM community_members m JOIN member_activity_daily a ON a.guild_id=m.guild_id AND a.user_id=m.user_id WHERE m.guild_id=$1 AND m.member_type='COMMUNITY' AND m.is_present=TRUE AND a.activity_date>=${DATE_SQL}-($2::int-1) GROUP BY m.user_id ORDER BY score DESC LIMIT $3`,[guildId,days,limit])).rows;}
  async inactiveMembers(guildId:string,days=7,limit=25){return (await db.query(`SELECT user_id,last_active_at FROM community_members WHERE guild_id=$1 AND member_type='COMMUNITY' AND is_present=TRUE AND (last_active_at IS NULL OR last_active_at<NOW()-($2::text||' days')::interval) ORDER BY last_active_at NULLS FIRST LIMIT $3`,[guildId,String(days),limit])).rows;}
}
