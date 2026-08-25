export function formatKnowledgeId(value:unknown):string{
  const n=Number(value);
  return Number.isInteger(n)&&n>0?`K-${n}`:'K-?';
}

export function parseKnowledgeNumber(value:string):number|null{
  const m=value.trim().match(/^(?:K-)?(\d+)$/i);
  if(!m)return null;
  const n=Number(m[1]);
  return Number.isSafeInteger(n)&&n>0?n:null;
}

export function isUuid(value:string):boolean{
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.trim());
}
