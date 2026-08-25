import { classifyExternalUrl, extractUrls, linkDescriptorText, type ExternalLinkInfo } from '../core/externalLinks.js';
import { nftKnowledgeContext } from '../core/nftKnowledge.js';
import { OpenSeaService, type OpenSeaDropSummary } from './openSeaService.js';

export interface ExternalContextResult {text:string;links:ExternalLinkInfo[];drops:OpenSeaDropSummary[];hasExternalProjectLink:boolean;needsLiveWeb:boolean}

function formatDrop(drop:OpenSeaDropSummary):string{
  if(!drop.available)return `OpenSea ${drop.slug}: live drop data unavailable (${drop.error??'unknown error'}).`;
  const head=[`OpenSea drop ${drop.slug}`,drop.name?`name=${drop.name}`:null,drop.chain?`chain=${drop.chain}`:null,drop.contractAddress?`contract=${drop.contractAddress}`:null,drop.supply?`supply=${drop.supply}`:null,drop.mintedSupply?`minted=${drop.mintedSupply}`:null].filter(Boolean).join(' | ');
  const stages=drop.stages.length?drop.stages.map(s=>`stage #${s.number}: ${s.name}; access=${s.access}; start=${s.startAt??'unknown'}; end=${s.endAt??'unknown'}; price=${s.price??'unknown'}`).join('\n'):'no stage data parsed';
  const candidate=drop.fcfsCandidate?`FCFS/public-equivalent candidate: stage #${drop.fcfsCandidate.stage.number} ${drop.fcfsCandidate.stage.name}; confidence=${drop.fcfsCandidate.confidence.toFixed(2)}; reason=${drop.fcfsCandidate.reason}`:'FCFS/public-equivalent candidate: unresolved';
  return `${head}\n${stages}\n${candidate}`;
}

export class ExternalContextService {
  constructor(private readonly openSea=new OpenSeaService()){}
  async build(query:string,guildId?:string):Promise<ExternalContextResult>{
    const links=extractUrls(query).map(classifyExternalUrl);const drops:OpenSeaDropSummary[]=[];
    for(const link of links.filter(x=>x.kind==='opensea_collection'&&x.slug).slice(0,3))drops.push(await this.openSea.getDrop(link.slug!,guildId));
    const descriptors=links.map(x=>`- ${linkDescriptorText(x)}: ${x.url}`);
    const general=nftKnowledgeContext(query,6);
    const text=[descriptors.length?`LINK TYPES:\n${descriptors.join('\n')}`:'',drops.length?`LIVE OPENSEA DATA:\n${drops.map(formatDrop).join('\n---\n')}`:'',general?`GENERAL NFT REFERENCE:\n${general}`:''].filter(Boolean).join('\n\n');
    const hasExternalProjectLink=links.some(x=>['opensea_collection','magic_eden','x_post','x_profile'].includes(x.kind));
    const needsLiveWeb=links.some(x=>x.kind==='x_post'||x.kind==='x_profile'||x.kind==='magic_eden'||x.kind==='generic')||drops.some(x=>!x.available);
    return {text,links,drops,hasExternalProjectLink,needsLiveWeb};
  }
}
