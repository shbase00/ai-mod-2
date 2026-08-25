import { db } from '../db/pool.js';
import { extractKeywords, normalizeText } from '../core/text.js';

export interface MessageReferenceInput {guildId:string;channelId:string;messageId:string;userId:string;content:string;kind:'trusted_team'|'bot_official'|'bot_aco'|'official_reference';sourceCreatedAt?:Date;sourceRoleIds?:string[];sourceIsOwner?:boolean}
export interface MessageReferenceRow {guild_id:string;channel_id:string;message_id:string;user_id:string;kind:string;content:string;keywords:string[];source_role_ids:string[];source_is_owner:boolean;source_created_at:Date;score:number}

export class MessageReferenceRepository {
  async remove(messageId:string):Promise<void>{await db.query('DELETE FROM message_references WHERE message_id=$1',[messageId]);}
  async removeTrustedByUser(guildId:string,userId:string):Promise<void>{await db.query(`DELETE FROM message_references WHERE guild_id=$1 AND user_id=$2 AND kind='trusted_team'`,[guildId,userId]);}
  async updateExisting(messageId:string,content:string):Promise<void>{const clean=content.trim();if(!clean){await this.remove(messageId);return;}await db.query(`UPDATE message_references SET content=$2,keywords=$3,indexed_at=NOW() WHERE message_id=$1`,[messageId,clean.slice(0,12000),extractKeywords(clean,24)]);}
  async add(input:MessageReferenceInput):Promise<void>{const content=input.content.trim();if(!content)return;await db.query(`INSERT INTO message_references(guild_id,channel_id,message_id,user_id,kind,content,keywords,source_created_at,source_role_ids,source_is_owner) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(message_id) DO UPDATE SET content=EXCLUDED.content,kind=EXCLUDED.kind,keywords=EXCLUDED.keywords,source_created_at=EXCLUDED.source_created_at,source_role_ids=EXCLUDED.source_role_ids,source_is_owner=EXCLUDED.source_is_owner`,[input.guildId,input.channelId,input.messageId,input.userId,input.kind,content.slice(0,12000),extractKeywords(content,24),input.sourceCreatedAt??new Date(),input.sourceRoleIds??[],input.sourceIsOwner??false]);}
  async addMany(inputs:MessageReferenceInput[]):Promise<void>{for(const input of inputs)await this.add(input);}
  async search(guildId:string,query:string,visibleChannelIds:string[],limit=6):Promise<MessageReferenceRow[]>{
    const q=normalizeText(query);if(!q||!visibleChannelIds.length)return [];
    const rows=(await db.query(`SELECT guild_id,channel_id,message_id,user_id,kind,content,keywords,source_role_ids,source_is_owner,source_created_at,
      GREATEST(similarity(lower(content),$2),similarity(lower(array_to_string(keywords,' ')),$2)) AS score
      FROM message_references WHERE guild_id=$1 AND channel_id=ANY($3::text[])
        AND (kind<>'trusted_team' OR source_is_owner=TRUE OR source_role_ids && ARRAY(
          SELECT role_id FROM trusted_roles WHERE guild_id=$1
          UNION SELECT role_id FROM member_identity_roles WHERE guild_id=$1 AND identity_type='FOUNDER'
        ))
      ORDER BY score DESC,source_created_at DESC LIMIT $4`,[guildId,q,visibleChannelIds,limit])).rows;
    return rows.map(r=>({...r,score:Number(r.score)})) as MessageReferenceRow[];
  }
}
