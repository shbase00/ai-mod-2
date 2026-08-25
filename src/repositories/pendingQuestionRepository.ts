import { db } from '../db/pool.js';
import type { PendingTeamQuestion } from '../types.js';

export class PendingQuestionRepository {
  async create(input:Omit<PendingTeamQuestion,'id'|'status'|'team_prompt_message_id'>):Promise<PendingTeamQuestion>{const row=await db.query(`INSERT INTO pending_team_questions(guild_id,original_channel_id,original_message_id,original_user_id,question,team_channel_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[input.guild_id,input.original_channel_id,input.original_message_id,input.original_user_id,input.question,input.team_channel_id]);return row.rows[0];}
  async attachPrompt(id:string,messageId:string):Promise<void>{await db.query('UPDATE pending_team_questions SET team_prompt_message_id=$2 WHERE id=$1',[id,messageId]);}
  async findByTeamReply(guildId:string,teamChannelId:string,referencedMessageId?:string):Promise<PendingTeamQuestion|null>{
    if(!referencedMessageId)return null;
    await this.expireStale(guildId);
    const direct=await db.query(`SELECT * FROM pending_team_questions WHERE guild_id=$1 AND team_channel_id=$2 AND team_prompt_message_id=$3 AND status='pending' AND created_at>NOW()-INTERVAL '48 hours' LIMIT 1`,[guildId,teamChannelId,referencedMessageId]);
    return direct.rows[0]??null;
  }
  async expireStale(guildId:string):Promise<void>{await db.query(`UPDATE pending_team_questions SET status='cancelled' WHERE guild_id=$1 AND status='pending' AND created_at<=NOW()-INTERVAL '48 hours'`,[guildId]);}
  async resolve(id:string,userId:string,resolution:string):Promise<void>{await db.query(`UPDATE pending_team_questions SET status='resolved',resolved_by_user_id=$2,resolution=$3,resolved_at=NOW() WHERE id=$1 AND status='pending'`,[id,userId,resolution]);}
}
