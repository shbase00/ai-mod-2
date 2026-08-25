const SECRET_KEY = /token|secret|api[_-]?key|private[_-]?key|authorization/i;

function sanitize(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sanitize);
  const out: Record<string, unknown> = {};
  for (const [k,v] of Object.entries(value as Record<string,unknown>)) out[k] = SECRET_KEY.test(k) ? '[REDACTED]' : sanitize(v);
  return out;
}

export function log(level:'debug'|'info'|'warn'|'error', event:string, data:Record<string,unknown>={}):void {
  const payload={ts:new Date().toISOString(),level,...sanitize(data) as object,event,message:event};
  const text=JSON.stringify(payload);
  if(level==='error') console.error(text); else if(level==='warn') console.warn(text); else console.log(text);
}
