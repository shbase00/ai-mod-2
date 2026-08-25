import { createHash } from 'node:crypto';
import { db } from '../db/pool.js';

function stableKey(input:{guildId:string;taskType:string;requestedBy:string;targetChannelId:string;scheduledAt:Date;sourceKey?:string|null;instructions:string}):string{
  const basis=input.sourceKey?.trim()||`${input.guildId}|${input.requestedBy}|${input.taskType}|${input.targetChannelId}|${input.scheduledAt.toISOString()}|${input.instructions.trim()}`;
  return `task:${createHash('sha256').update(basis).digest('hex')}`;
}

export class TaskRepository {
  async create(input:{guildId:string;taskType:string;requestedBy:string;targetChannelId:string;scheduledAt:Date;preremindAt?:Date|null;instructions:string;renderedContent?:string|null;metadata?:Record<string,unknown>;sourceKey?:string|null}):Promise<string>{
    const key=stableKey(input);
    const row=await db.query(`INSERT INTO scheduled_tasks(guild_id,task_type,requested_by_user_id,target_channel_id,scheduled_at,preremind_at,instructions,rendered_content,metadata,idempotency_key)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT(idempotency_key) DO UPDATE SET updated_at=scheduled_tasks.updated_at RETURNING id`,[input.guildId,input.taskType,input.requestedBy,input.targetChannelId,input.scheduledAt,input.preremindAt??null,input.instructions,input.renderedContent??null,input.metadata??{},key]);
    return row.rows[0].id;
  }

  async claimDue(limit=20,guildId?:string){
    const client=await db.connect();try{await client.query('BEGIN');const rows=await client.query(`SELECT * FROM scheduled_tasks WHERE ($2::text IS NULL OR guild_id=$2) AND ((status='scheduled' AND scheduled_at<=NOW()) OR (status='running' AND lease_until<NOW())) AND attempt_count<max_attempts ORDER BY scheduled_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED`,[limit,guildId??null]);const ids=rows.rows.map(r=>r.id);if(ids.length)await client.query(`UPDATE scheduled_tasks SET status='running',lease_until=NOW()+INTERVAL '2 minutes',attempt_count=attempt_count+1,updated_at=NOW() WHERE id=ANY($1::uuid[])`,[ids]);await client.query('COMMIT');return rows.rows.map(r=>({...r,attempt_count:Number(r.attempt_count)+1}));}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }

  async claimPrereminders(limit=20,guildId?:string){
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const selected=await client.query(`SELECT id FROM scheduled_tasks
        WHERE ($2::text IS NULL OR guild_id=$2) AND status='scheduled' AND preremind_at IS NOT NULL AND prereminded_at IS NULL
          AND preremind_at<=NOW() AND (prereminder_claimed_at IS NULL OR prereminder_claimed_at<NOW()-INTERVAL '10 minutes')
        ORDER BY preremind_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED`,[limit,guildId??null]);
      const ids=selected.rows.map(r=>r.id);
      let rows:any[]=[];
      if(ids.length)rows=(await client.query(`UPDATE scheduled_tasks SET prereminder_claimed_at=NOW(),updated_at=NOW() WHERE id=ANY($1::uuid[]) RETURNING *`,[ids])).rows;
      await client.query('COMMIT');return rows;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  async markPrereminded(id:string,messageId?:string|null):Promise<void>{await db.query('UPDATE scheduled_tasks SET prereminded_at=NOW(),prereminder_claimed_at=NULL,prereminder_message_id=COALESCE($2,prereminder_message_id),updated_at=NOW() WHERE id=$1 AND prereminded_at IS NULL',[id,messageId??null]);}
  async releasePrereminder(id:string):Promise<void>{await db.query('UPDATE scheduled_tasks SET prereminder_claimed_at=NULL,updated_at=NOW() WHERE id=$1 AND prereminded_at IS NULL',[id]);}
  async rememberRendered(id:string,content:string):Promise<void>{await db.query(`UPDATE scheduled_tasks SET rendered_content=$2,updated_at=NOW() WHERE id=$1 AND status='running'`,[id,content]);}
  async markDelivered(id:string,messageId:string):Promise<void>{await db.query(`UPDATE scheduled_tasks SET delivery_message_id=$2,lease_until=NOW()+INTERVAL '2 minutes',updated_at=NOW() WHERE id=$1 AND status='running'`,[id,messageId]);}
  async complete(id:string):Promise<void>{await db.query(`UPDATE scheduled_tasks SET status='completed',executed_at=NOW(),lease_until=NULL,updated_at=NOW() WHERE id=$1 AND status='running'`,[id]);}
  async retryOrFail(id:string,error:string,attemptCount:number,maxAttempts:number):Promise<void>{if(attemptCount<maxAttempts){const delay=Math.min(15,Math.max(1,attemptCount*2));await db.query(`UPDATE scheduled_tasks SET status='scheduled',scheduled_at=NOW()+($2::text||' minutes')::interval,lease_until=NULL,failure_info=$3,updated_at=NOW() WHERE id=$1`,[id,String(delay),error.slice(0,2000)]);}else await db.query(`UPDATE scheduled_tasks SET status='failed',lease_until=NULL,failure_info=$2,updated_at=NOW() WHERE id=$1`,[id,error.slice(0,2000)]);}
  async cancel(id:string):Promise<boolean>{const r=await db.query(`UPDATE scheduled_tasks SET status='cancelled',lease_until=NULL,prereminder_claimed_at=NULL,updated_at=NOW() WHERE id=$1 AND status IN ('scheduled','running')`,[id]);return !!r.rowCount;}
  async recent(guildId:string,limit=20){return (await db.query('SELECT * FROM scheduled_tasks WHERE guild_id=$1 ORDER BY created_at DESC LIMIT $2',[guildId,limit])).rows;}
}
