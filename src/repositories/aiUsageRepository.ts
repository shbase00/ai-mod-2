import { db } from '../db/pool.js';
import type { AIUsageRecord } from '../types.js';

export class AIUsageRepository {
  async add(x:AIUsageRecord):Promise<void>{
    await db.query(`INSERT INTO ai_usage(guild_id,request_type,model,input_tokens,output_tokens,total_tokens,estimated_cost_usd) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [x.guildId??null,x.requestType,x.model,x.inputTokens??null,x.outputTokens??null,x.totalTokens??null,x.estimatedCostUsd??null]);
  }
  async summary(guildId:string,days=7){return (await db.query(`SELECT request_type,model,COUNT(*)::int requests,COALESCE(SUM(total_tokens),0)::bigint total_tokens FROM ai_usage WHERE guild_id=$1 AND created_at>=NOW()-($2::text||' days')::interval GROUP BY request_type,model ORDER BY requests DESC`,[guildId,String(days)])).rows;}
}
