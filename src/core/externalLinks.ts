export type ExternalLinkKind =
  | 'opensea_collection'
  | 'x_post'
  | 'x_profile'
  | 'magic_eden'
  | 'block_explorer_address'
  | 'block_explorer_tx'
  | 'discord_message'
  | 'generic';

export interface ExternalLinkInfo {
  url:string;
  kind:ExternalLinkKind;
  host:string;
  slug?:string;
  handle?:string;
  statusId?:string;
  explorer?:string;
  address?:string;
  txHash?:string;
}

export function extractUrls(text:string):string[]{
  return [...text.matchAll(/https?:\/\/[^\s<>]+/gi)].map(m=>m[0]!.replace(/[),.;!?]+$/,''));
}

export function classifyExternalUrl(raw:string):ExternalLinkInfo{
  let u:URL;
  try{u=new URL(raw);}catch{return {url:raw,kind:'generic',host:''};}
  const host=u.hostname.toLowerCase().replace(/^www\./,'');
  const parts=u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if(host==='opensea.io'&&parts[0]?.toLowerCase()==='collection'&&parts[1])return {url:raw,kind:'opensea_collection',host,slug:parts[1]};
  if(host==='x.com'||host==='twitter.com'){
    const statusIndex=parts.findIndex(x=>x.toLowerCase()==='status');
    if(parts[0]&&statusIndex===1&&parts[2])return {url:raw,kind:'x_post',host,handle:parts[0],statusId:parts[2]};
    if(parts[0])return {url:raw,kind:'x_profile',host,handle:parts[0]};
  }
  if(host.endsWith('magiceden.io')){
    const slug=parts.at(-1);
    return slug?{url:raw,kind:'magic_eden',host,slug}:{url:raw,kind:'magic_eden',host};
  }
  const explorers=['etherscan.io','basescan.org','arbiscan.io','polygonscan.com','bscscan.com','snowtrace.io','optimistic.etherscan.io'];
  if(explorers.includes(host)){
    if(parts[0]?.toLowerCase()==='address'&&parts[1])return {url:raw,kind:'block_explorer_address',host,explorer:host,address:parts[1]};
    if(parts[0]?.toLowerCase()==='tx'&&parts[1])return {url:raw,kind:'block_explorer_tx',host,explorer:host,txHash:parts[1]};
  }
  if((host==='discord.com'||host==='discordapp.com')&&parts[0]==='channels'&&parts.length>=4)return {url:raw,kind:'discord_message',host};
  return {url:raw,kind:'generic',host};
}

export function linkDescriptorText(link:ExternalLinkInfo):string{
  switch(link.kind){
    case 'opensea_collection':return `OpenSea collection/drop page${link.slug?` (slug: ${link.slug})`:''}`;
    case 'x_post':return `X/Twitter post${link.handle?` by @${link.handle}`:''}`;
    case 'x_profile':return `X/Twitter profile${link.handle?` @${link.handle}`:''}`;
    case 'magic_eden':return 'Magic Eden marketplace/mint page';
    case 'block_explorer_address':return `${link.explorer} blockchain address/contract page`;
    case 'block_explorer_tx':return `${link.explorer} blockchain transaction page`;
    case 'discord_message':return 'Discord message link';
    default:return link.host?`external web page on ${link.host}`:'external web page';
  }
}
