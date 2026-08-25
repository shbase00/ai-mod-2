import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './pool.js';

const migrationDir = join(process.cwd(), 'migrations');
const MIGRATION_LOCK_KEY='twinkle-ai-community-manager:migrations:v1';
const checksum=(sql:string)=>createHash('sha256').update(sql,'utf8').digest('hex');

export async function runMigrations(): Promise<void> {
  const client=await db.connect();
  try{
    await client.query(`SELECT pg_advisory_lock(hashtext($1))`,[MIGRATION_LOCK_KEY]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await client.query(`ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT`);

    const files = (await readdir(migrationDir)).filter((f) => f.endsWith('.sql')).sort();
    for (const filename of files) {
      const sql=await readFile(join(migrationDir,filename),'utf8');
      const digest=checksum(sql);
      const existing=(await client.query('SELECT checksum FROM schema_migrations WHERE filename=$1',[filename])).rows[0];
      if(existing){
        if(existing.checksum&&String(existing.checksum)!==digest)throw new Error(`Migration checksum mismatch for ${filename}; an already-applied migration file changed`);
        if(!existing.checksum)await client.query('UPDATE schema_migrations SET checksum=$2 WHERE filename=$1',[filename,digest]);
        continue;
      }
      try{
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(filename,checksum) VALUES($1,$2)',[filename,digest]);
        await client.query('COMMIT');
        console.log(JSON.stringify({level:'info',message:'migration_applied',event:'migration_applied',filename,checksum:digest}));
      }catch(error){await client.query('ROLLBACK');throw error;}
    }
  }finally{
    await client.query(`SELECT pg_advisory_unlock(hashtext($1))`,[MIGRATION_LOCK_KEY]).catch(()=>undefined);
    client.release();
  }
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  runMigrations()
    .then(async () => {console.log(JSON.stringify({ level: 'info', message: 'migrations_complete', event: 'migrations_complete' }));await db.end();})
    .catch(async (error) => {console.error(JSON.stringify({level:'error',message:'migration_failed',event:'migration_failed',error:error instanceof Error?error.message:String(error)}));await db.end().catch(() => undefined);process.exitCode = 1;});
}
