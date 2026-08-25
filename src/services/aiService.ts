import OpenAI from 'openai';
import { env } from '../config/env.js';
import { AIUsageRepository } from '../repositories/aiUsageRepository.js';
import { log } from '../core/logger.js';

const client = new OpenAI({
  apiKey: env.openaiApiKey,
  ...(env.openaiBaseUrl ? { baseURL: env.openaiBaseUrl } : {}),
  timeout: env.aiRequestTimeoutMs,
  maxRetries: 0,
});
const usageRepo = new AIUsageRepository();

interface GenerateOptions {
  guildId?: string;
  requestType: string;
  instructions: string;
  input: string;
  web?: boolean;
  maxOutputTokens?: number;
}

class Semaphore {
  private active=0;
  private readonly queue:Array<()=>void>=[];
  constructor(private readonly max:number,private readonly maxQueue:number){}
  async acquire():Promise<()=>void>{
    if(this.active>=this.max){
      if(this.queue.length>=this.maxQueue)throw new Error(`AI queue full (${this.maxQueue} waiting)`);
      await new Promise<void>(resolve=>this.queue.push(resolve));
    }
    this.active++;
    let released=false;
    return ()=>{
      if(released)return;released=true;this.active--;
      this.queue.shift()?.();
    };
  }
}

const semaphore=new Semaphore(Math.max(1,Math.floor(env.aiMaxConcurrency)),Math.max(1,Math.floor(env.aiMaxQueue)));

function retryable(error:unknown,timedOut:boolean):boolean{
  if(timedOut)return true;
  const value=error as {status?:number;name?:string;code?:string;cause?:unknown};
  const status=Number(value?.status);
  if([408,409,429].includes(status)||status>=500)return true;
  const name=String(value?.name??'');const code=String(value?.code??'');
  return /APIConnection|Timeout|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed/i.test(`${name} ${code} ${error instanceof Error?error.message:String(error)}`);
}

export class AIService {
  private async run<T>(requestType:string,fn:(signal:AbortSignal)=>Promise<T>,maxAttempts=2):Promise<T>{
    const release=await semaphore.acquire();
    try{
      let lastError:unknown;
      for(let attempt=1;attempt<=maxAttempts;attempt++){
        const controller=new AbortController();let timedOut=false;
        const timer=setTimeout(()=>{timedOut=true;controller.abort();},env.aiRequestTimeoutMs);
        try{
          return await fn(controller.signal);
        }catch(error){
          lastError=error;
          const canRetry=attempt<maxAttempts&&retryable(error,timedOut);
          log(canRetry?'warn':'error','ai_request_attempt_failed',{requestType,attempt,retryable:canRetry,timedOut,error:error instanceof Error?error.message:String(error)});
          if(!canRetry)throw error;
          await new Promise(resolve=>setTimeout(resolve,500*attempt));
        }finally{clearTimeout(timer);}
      }
      throw lastError instanceof Error?lastError:new Error(String(lastError));
    }finally{release();}
  }

  async generate(options: GenerateOptions): Promise<string> {
    const response = await this.run(options.requestType,(signal)=>client.responses.create({
      model: env.openaiModel,
      instructions: options.instructions,
      input: options.input,
      max_output_tokens: options.maxOutputTokens ?? 500,
      ...(options.web && env.webResearchEnabled ? { tools: [{ type: 'web_search' as const }] } : {}),
    },{signal,timeout:env.aiRequestTimeoutMs,maxRetries:0}));
    await this.recordUsage(options.guildId, options.requestType, response.usage);
    return response.output_text.trim();
  }

  async structured<T>(options: GenerateOptions & { name: string; schema: Record<string,unknown> }): Promise<T> {
    let maxOutputTokens=options.maxOutputTokens ?? 700;
    let lastParseError:unknown;
    for(let structuredAttempt=1;structuredAttempt<=2;structuredAttempt++){
      const response = await this.run(options.requestType,(signal)=>client.responses.create({
        model: env.openaiModel,
        instructions: options.instructions,
        input: options.input,
        max_output_tokens: maxOutputTokens,
        text: {format:{type:'json_schema',name:options.name,strict:true,schema:options.schema}},
        ...(options.web && env.webResearchEnabled ? { tools: [{ type: 'web_search' as const }] } : {}),
      },{signal,timeout:env.aiRequestTimeoutMs,maxRetries:0}),structuredAttempt===1?2:1);
      await this.recordUsage(options.guildId, options.requestType, response.usage);
      const output=response.output_text.trim();
      try{return JSON.parse(output) as T;}catch(error){
        lastParseError=error;
        const responseMeta=response as unknown as {status?:string;incomplete_details?:{reason?:string}|null};
        const incompleteReason=responseMeta.incomplete_details?.reason??null;
        log(structuredAttempt<2?'warn':'error','ai_structured_parse_failed',{requestType:options.requestType,structuredAttempt,status:responseMeta.status??null,incompleteReason,maxOutputTokens,outputLength:output.length,outputStart:output.slice(0,350),outputEnd:output.slice(-350)});
        if(structuredAttempt<2){maxOutputTokens=Math.min(6000,Math.max(maxOutputTokens*2,maxOutputTokens+800));continue;}
      }
    }
    throw new Error('AI returned invalid structured output', { cause: lastParseError });
  }

  private async recordUsage(guildId:string|undefined, requestType:string, usage:any): Promise<void> {
    try {
      await usageRepo.add({
        ...(guildId ? {guildId} : {}), requestType, model:env.openaiModel,
        ...(typeof usage?.input_tokens === 'number' ? { inputTokens: usage.input_tokens } : {}),
        ...(typeof usage?.output_tokens === 'number' ? { outputTokens: usage.output_tokens } : {}),
        ...(typeof usage?.total_tokens === 'number' ? { totalTokens: usage.total_tokens } : {}),
      });
    } catch (error) {log('warn','ai_usage_record_failed',{requestType,error:error instanceof Error?error.message:String(error)});}
  }
}
