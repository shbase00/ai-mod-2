import { db } from '../db/pool.js';

export class InviteRepository {
  async snapshots(guildId:string):Promise<Map<string,{uses:number;inviterUserId:string|null}>>{
    const rows=(await db.query('SELECT code,uses,inviter_user_id FROM invite_snapshots WHERE guild_id=$1',[guildId])).rows;
    return new Map(rows.map((r)=>[String(r.code),{uses:Number(r.uses),inviterUserId:r.inviter_user_id?String(r.inviter_user_id):null}]));
  }
  async replaceSnapshots(guildId:string,invites:Array<{code:string;uses:number;inviterUserId:string|null}>):Promise<void>{
    const client=await db.connect();try{await client.query('BEGIN');await client.query('DELETE FROM invite_snapshots WHERE guild_id=$1',[guildId]);
      for(const x of invites) await client.query('INSERT INTO invite_snapshots(guild_id,code,inviter_user_id,uses) VALUES($1,$2,$3,$4)',[guildId,x.code,x.inviterUserId,x.uses]);
      await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }
  async recordJoin(guildId:string,joinedUserId:string,inviterUserId:string|null,inviteCode:string|null,confidence:number):Promise<void>{
    await db.query('INSERT INTO invite_joins(guild_id,joined_user_id,inviter_user_id,invite_code,attribution_confidence) VALUES($1,$2,$3,$4,$5)',[guildId,joinedUserId,inviterUserId,inviteCode,confidence]);
  }
}
