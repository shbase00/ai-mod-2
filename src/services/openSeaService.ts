import { env } from '../config/env.js';
import { AIService } from './aiService.js';
import { log } from '../core/logger.js';
import { chooseFcfsCandidate, normalizeOpenSeaDate, normalizeOpenSeaStageOrder, normalizeOpenSeaStages, openSeaNestedField, type FcfsCandidate, type OpenSeaStage } from '../core/openSeaDrop.js';

export type { FcfsCandidate, OpenSeaStage } from '../core/openSeaDrop.js';
export interface OpenSeaDropSummary {
  available:boolean;
  slug:string;
  name:string|null;
  chain:string|null;
  contractAddress:string|null;
  supply:string|null;
  mintedSupply:string|null;
  stages:OpenSeaStage[];
  fcfsCandidate:FcfsCandidate|null;
  stageSource:'none'|'deterministic'|'ai_mapped';
  fetchedAt:string;
  error?:string;
  raw?:unknown;
}

export class OpenSeaService {
  constructor(private readonly ai=new AIService()){}
  async getDrop(slug:string,guildId?:string):Promise<OpenSeaDropSummary>{
    const base:OpenSeaDropSummary={available:false,slug,name:null,chain:null,contractAddress:null,supply:null,mintedSupply:null,stages:[],fcfsCandidate:null,stageSource:'none',fetchedAt:new Date().toISOString()};
    const apiKey=env.openSeaApiKey;if(!apiKey)return {...base,error:'OPENSEA_API_KEY is not configured'};
    try{
      const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),12_000);
      let response:Response;
      try{response=await fetch(`https://api.opensea.io/api/v2/drops/${encodeURIComponent(slug)}`,{headers:{'x-api-key':apiKey,'accept':'application/json'},signal:controller.signal});}finally{clearTimeout(timer);}
      if(!response.ok)return {...base,error:`OpenSea API ${response.status}`};
      const raw=await response.json();let stages=normalizeOpenSeaStages(raw);let stageSource:OpenSeaDropSummary['stageSource']=stages.length?'deterministic':'none';let candidate=chooseFcfsCandidate(stages);
      // The endpoint can evolve its JSON naming. If a valid response contains stages but
      // deterministic normalization cannot identify them, let the model map ONLY the
      // authoritative API payload into the small schema. It is not allowed to invent data.
      if(!stages.length){
        try{
          const mapped=await this.ai.structured<{stages:Array<{number:number;name:string;start_at:string|null;end_at:string|null;access:'public'|'restricted'|'unknown';price:string|null}>}>({...(guildId?{guildId}:{}),requestType:'opensea_stage_parse',name:'opensea_stage_parse',instructions:'Map mint/drop stages from this authoritative OpenSea API JSON. Preserve platform order. Use only values present in the JSON; never infer dates, prices, eligibility, or stages. public means explicitly open/unrestricted. Return [] if no stage array/data is present.',input:JSON.stringify(raw).slice(0,30000),schema:{type:'object',properties:{stages:{type:'array',items:{type:'object',properties:{number:{type:'integer'},name:{type:'string'},start_at:{type:['string','null']},end_at:{type:['string','null']},access:{type:'string',enum:['public','restricted','unknown']},price:{type:['string','null']}},required:['number','name','start_at','end_at','access','price'],additionalProperties:false},maxItems:20}},required:['stages'],additionalProperties:false},maxOutputTokens:800});
          stages=normalizeOpenSeaStageOrder(mapped.stages.map((s,i)=>({number:i+1,name:s.name||`Stage ${i+1}`,startAt:normalizeOpenSeaDate(s.start_at),endAt:normalizeOpenSeaDate(s.end_at),access:s.access,price:s.price,rawHint:''})));if(stages.length)stageSource='ai_mapped';candidate=chooseFcfsCandidate(stages);
        }catch{/* leave empty */}
      }
      return {...base,available:true,name:openSeaNestedField(raw,['name','collection_name','collectionName','title']),chain:openSeaNestedField(raw,['chain','chain_identifier','chainIdentifier']),contractAddress:openSeaNestedField(raw,['contract_address','contractAddress','address']),supply:openSeaNestedField(raw,['total_supply','totalSupply','supply','max_supply','maxSupply']),mintedSupply:openSeaNestedField(raw,['minted_supply','mintedSupply','total_minted','totalMinted','minted']),stages,fcfsCandidate:candidate,stageSource,raw};
    }catch(error){log('warn','opensea_drop_fetch_failed',{slug,error:error instanceof Error?error.message:String(error)});return {...base,error:error instanceof Error?error.message:String(error)};}
  }
}
