import { db } from '../db/pool.js';
import type { ChannelKind } from '../types.js';

const TTL=30_000;
interface CacheEntry<T>{value:T;expires:number}
const guildCache=new Map<string,CacheEntry<any>>();
const trustedCache=new Map<string,CacheEntry<string[]>>();
const channelCache=new Map<string,CacheEntry<string[]>>();
const identityRoleCache=new Map<string,CacheEntry<Record<'FOUNDER'|'TEAM'|'COMMUNITY'|'BOT',string[]>>>();

function cached<T>(map:Map<string,CacheEntry<T>>,key:string):T|null{
  const hit=map.get(key); if(!hit) return null;
  if(hit.expires<Date.now()){map.delete(key);return null;}
  return hit.value;
}
function setCache<T>(map:Map<string,CacheEntry<T>>,key:string,value:T):T{map.set(key,{value,expires:Date.now()+TTL});return value;}
function invalidateGuild(guildId:string):void{
  guildCache.delete(guildId);trustedCache.delete(guildId);identityRoleCache.delete(guildId);
  for(const key of channelCache.keys()) if(key.startsWith(`${guildId}:`)) channelCache.delete(key);
}

export class SettingsRepository {
  async ensureGuild(guildId: string, timezone: string, engagementLevel: number, prereminderMinutes: number): Promise<void> {
    await db.query(
      `INSERT INTO guild_settings(guild_id, timezone, engagement_level, team_prereminder_minutes)
       VALUES ($1,$2,$3,$4) ON CONFLICT (guild_id) DO NOTHING`,
      [guildId, timezone, engagementLevel, prereminderMinutes],
    );
  }

  async getGuild(guildId: string) {
    const hit=cached(guildCache,guildId); if(hit) return hit;
    const value=(await db.query('SELECT * FROM guild_settings WHERE guild_id=$1', [guildId])).rows[0] ?? null;
    return setCache(guildCache,guildId,value);
  }

  async setBotDisplayName(guildId: string, name: string): Promise<void> {
    const clean = name.trim().slice(0, 40); if (!clean) throw new Error('Bot display name cannot be empty');
    await db.query('UPDATE guild_settings SET bot_display_name=$2, updated_at=NOW() WHERE guild_id=$1', [guildId, clean]);invalidateGuild(guildId);
  }
  async setMorningGreetingRole(guildId: string, roleId: string | null): Promise<void> {await db.query('UPDATE guild_settings SET morning_greeting_role_id=$2, updated_at=NOW() WHERE guild_id=$1',[guildId,roleId]);invalidateGuild(guildId);}
  async setProactiveChat(guildId: string, enabled: boolean): Promise<void> {await db.query('UPDATE guild_settings SET proactive_chat_enabled=$2, updated_at=NOW() WHERE guild_id=$1',[guildId,enabled]);invalidateGuild(guildId);}
  async setTimezone(guildId: string, timezone: string): Promise<void> {Intl.DateTimeFormat('en-US',{timeZone:timezone}).format(new Date());await db.query('UPDATE guild_settings SET timezone=$2,updated_at=NOW() WHERE guild_id=$1',[guildId,timezone]);invalidateGuild(guildId);}
  async setEngagementLevel(guildId: string, level: number): Promise<void> {await db.query('UPDATE guild_settings SET engagement_level=$2,updated_at=NOW() WHERE guild_id=$1',[guildId,Math.max(0,Math.min(1,level))]);invalidateGuild(guildId);}
  async setGreetingTime(guildId: string, kind: 'morning_time'|'evening_time', value: string | null): Promise<void> {if(!['morning_time','evening_time'].includes(kind))throw new Error('Invalid greeting time kind');await db.query(`UPDATE guild_settings SET ${kind}=$2,updated_at=NOW() WHERE guild_id=$1`,[guildId,value]);invalidateGuild(guildId);}
  async setGeneralSettings(guildId:string,input:{botDisplayName:string;timezone:string;engagementLevel:number}):Promise<void>{
    const clean=input.botDisplayName.trim().slice(0,40);if(!clean)throw new Error('Bot display name cannot be empty');
    Intl.DateTimeFormat('en-US',{timeZone:input.timezone}).format(new Date());const level=Math.max(0,Math.min(1,input.engagementLevel));
    await db.query(`UPDATE guild_settings SET bot_display_name=$2,timezone=$3,engagement_level=$4,updated_at=NOW() WHERE guild_id=$1`,[guildId,clean,input.timezone,level]);invalidateGuild(guildId);
  }
  async setGreetingTimes(guildId:string,morning:string|null,evening:string|null):Promise<void>{await db.query(`UPDATE guild_settings SET morning_time=$2,evening_time=$3,updated_at=NOW() WHERE guild_id=$1`,[guildId,morning,evening]);invalidateGuild(guildId);}

  async addTrustedRole(guildId: string, roleId: string): Promise<void> {await db.query('INSERT INTO trusted_roles(guild_id,role_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[guildId,roleId]);trustedCache.delete(guildId);}
  async removeTrustedRole(guildId: string, roleId: string): Promise<void> {await db.query('DELETE FROM trusted_roles WHERE guild_id=$1 AND role_id=$2',[guildId,roleId]);trustedCache.delete(guildId);}
  async setTrustedRoles(guildId:string,roleIds:string[],ownerUserId?:string|null):Promise<void>{
    const next=[...new Set(roleIds)];const client=await db.connect();
    try{await client.query('BEGIN');const previous=(await client.query('SELECT role_id FROM trusted_roles WHERE guild_id=$1 FOR UPDATE',[guildId])).rows.map(r=>String(r.role_id));
      await client.query('DELETE FROM trusted_roles WHERE guild_id=$1',[guildId]);for(const roleId of next)await client.query('INSERT INTO trusted_roles(guild_id,role_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[guildId,roleId]);
      const removed=previous.filter(role=>!next.includes(role));if(removed.length){const founders=(await client.query(`SELECT role_id FROM member_identity_roles WHERE guild_id=$1 AND identity_type='FOUNDER'`,[guildId])).rows.map(r=>String(r.role_id));const authority=[...new Set([...next,...founders])];
        const ids=(await client.query(`SELECT id FROM knowledge_entries WHERE guild_id=$1 AND active=TRUE AND source_role_ids && $2::text[] AND NOT (source_role_ids && $3::text[]) AND ($4::text IS NULL OR source_user_id<>$4)`,[guildId,removed,authority,ownerUserId??null])).rows.map(r=>String(r.id));if(ids.length){await client.query(`UPDATE knowledge_entries SET active=FALSE,lifecycle_status='retracted',updated_at=NOW() WHERE id=ANY($1::uuid[])`,[ids]);await client.query(`UPDATE faq_entries SET active=FALSE,updated_at=NOW() WHERE knowledge_entry_id=ANY($1::uuid[])`,[ids]);}
        await client.query(`DELETE FROM message_references WHERE guild_id=$1 AND kind='trusted_team' AND source_role_ids && $2::text[] AND NOT (source_role_ids && $3::text[]) AND ($4::text IS NULL OR user_id<>$4)`,[guildId,removed,authority,ownerUserId??null]);}
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();trustedCache.delete(guildId);}
  }
  async resetHistoryBackfill(guildId: string): Promise<void> {await db.query(`UPDATE history_backfill_state SET next_before_message_id=NULL,completed=FALSE,updated_at=NOW(),completed_at=NULL WHERE guild_id=$1`,[guildId]);}
  async getTrustedRoles(guildId: string): Promise<string[]> {const hit=cached(trustedCache,guildId);if(hit)return hit;return setCache(trustedCache,guildId,(await db.query('SELECT role_id FROM trusted_roles WHERE guild_id=$1',[guildId])).rows.map(r=>String(r.role_id)));}

  async addIdentityRole(guildId:string,identityType:'FOUNDER'|'TEAM'|'COMMUNITY'|'BOT',roleId:string):Promise<void>{await db.query(`INSERT INTO member_identity_roles(guild_id,role_id,identity_type) VALUES($1,$2,$3) ON CONFLICT(guild_id,role_id) DO UPDATE SET identity_type=EXCLUDED.identity_type,updated_at=NOW()`,[guildId,roleId,identityType]);identityRoleCache.delete(guildId);}
  async removeIdentityRole(guildId:string,roleId:string):Promise<void>{await db.query('DELETE FROM member_identity_roles WHERE guild_id=$1 AND role_id=$2',[guildId,roleId]);identityRoleCache.delete(guildId);}
  async setIdentityRoles(guildId:string,identityType:'FOUNDER'|'TEAM'|'COMMUNITY'|'BOT',roleIds:string[],ownerUserId?:string|null):Promise<void>{
    const next=[...new Set(roleIds)];const client=await db.connect();try{await client.query('BEGIN');const previous=(await client.query('SELECT role_id FROM member_identity_roles WHERE guild_id=$1 AND identity_type=$2 FOR UPDATE',[guildId,identityType])).rows.map(r=>String(r.role_id));
      await client.query('DELETE FROM member_identity_roles WHERE guild_id=$1 AND identity_type=$2',[guildId,identityType]);for(const roleId of next)await client.query(`INSERT INTO member_identity_roles(guild_id,role_id,identity_type) VALUES($1,$2,$3) ON CONFLICT(guild_id,role_id) DO UPDATE SET identity_type=EXCLUDED.identity_type,updated_at=NOW()`,[guildId,roleId,identityType]);
      if(identityType==='FOUNDER'){const removed=previous.filter(role=>!next.includes(role));if(removed.length){const trusted=(await client.query('SELECT role_id FROM trusted_roles WHERE guild_id=$1',[guildId])).rows.map(r=>String(r.role_id));const authority=[...new Set([...next,...trusted])];const ids=(await client.query(`SELECT id FROM knowledge_entries WHERE guild_id=$1 AND active=TRUE AND source_role_ids && $2::text[] AND NOT (source_role_ids && $3::text[]) AND ($4::text IS NULL OR source_user_id<>$4)`,[guildId,removed,authority,ownerUserId??null])).rows.map(r=>String(r.id));if(ids.length){await client.query(`UPDATE knowledge_entries SET active=FALSE,lifecycle_status='retracted',updated_at=NOW() WHERE id=ANY($1::uuid[])`,[ids]);await client.query(`UPDATE faq_entries SET active=FALSE,updated_at=NOW() WHERE knowledge_entry_id=ANY($1::uuid[])`,[ids]);}await client.query(`DELETE FROM message_references WHERE guild_id=$1 AND kind='trusted_team' AND source_role_ids && $2::text[] AND NOT (source_role_ids && $3::text[]) AND ($4::text IS NULL OR user_id<>$4)`,[guildId,removed,authority,ownerUserId??null]);}}
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();identityRoleCache.delete(guildId);}
  }
  async getIdentityRoles(guildId:string):Promise<Record<'FOUNDER'|'TEAM'|'COMMUNITY'|'BOT',string[]>>{const hit=cached(identityRoleCache,guildId);if(hit)return hit;const result:Record<'FOUNDER'|'TEAM'|'COMMUNITY'|'BOT',string[]>={FOUNDER:[],TEAM:[],COMMUNITY:[],BOT:[]};for(const row of (await db.query('SELECT role_id,identity_type FROM member_identity_roles WHERE guild_id=$1 ORDER BY identity_type,role_id',[guildId])).rows){const type=String(row.identity_type) as keyof typeof result;if(type in result)result[type].push(String(row.role_id));}return setCache(identityRoleCache,guildId,result);}

  async setSingleChannel(guildId: string, kind: ChannelKind, channelId: string): Promise<void> {await this.replaceChannels(guildId,kind,[channelId]);}
  async addChannel(guildId: string, kind: ChannelKind, channelId: string): Promise<void> {await db.query('INSERT INTO configured_channels(guild_id,kind,channel_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[guildId,kind,channelId]);channelCache.delete(`${guildId}:${kind}`);}
  async removeChannel(guildId: string, kind: ChannelKind, channelId: string): Promise<void> {await db.query('DELETE FROM configured_channels WHERE guild_id=$1 AND kind=$2 AND channel_id=$3',[guildId,kind,channelId]);channelCache.delete(`${guildId}:${kind}`);}
  async replaceChannels(guildId:string,kind:ChannelKind,channelIds:string[]):Promise<void>{const client=await db.connect();try{await client.query('BEGIN');await client.query('DELETE FROM configured_channels WHERE guild_id=$1 AND kind=$2',[guildId,kind]);for(const channelId of [...new Set(channelIds)])await client.query('INSERT INTO configured_channels(guild_id,kind,channel_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[guildId,kind,channelId]);await client.query('COMMIT');}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();channelCache.delete(`${guildId}:${kind}`);}}
  async getChannels(guildId: string, kind: ChannelKind): Promise<string[]> {const key=`${guildId}:${kind}`;const hit=cached(channelCache,key);if(hit)return hit;return setCache(channelCache,key,(await db.query('SELECT channel_id FROM configured_channels WHERE guild_id=$1 AND kind=$2',[guildId,kind])).rows.map(r=>String(r.channel_id)));}
  async getFirstChannel(guildId: string, kind: ChannelKind): Promise<string | null> {return (await this.getChannels(guildId,kind))[0]??null;}
  async getAllChannels(guildId: string): Promise<Record<string,string[]>> {const rows=(await db.query('SELECT kind,channel_id FROM configured_channels WHERE guild_id=$1 ORDER BY kind',[guildId])).rows;const result:Record<string,string[]>={};for(const row of rows)(result[String(row.kind)]??=[]).push(String(row.channel_id));return result;}
}
