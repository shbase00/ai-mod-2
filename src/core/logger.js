const SECRET_KEY = /token|secret|api[_-]?key|private[_-]?key|authorization/i;
function sanitize(value) {
    if (!value || typeof value !== 'object')
        return value;
    if (Array.isArray(value))
        return value.map(sanitize);
    const out = {};
    for (const [k, v] of Object.entries(value))
        out[k] = SECRET_KEY.test(k) ? '[REDACTED]' : sanitize(v);
    return out;
}
export function log(level, event, data = {}) {
    const payload = { ts: new Date().toISOString(), level, ...sanitize(data), event, message: event };
    const text = JSON.stringify(payload);
    if (level === 'error')
        console.error(text);
    else if (level === 'warn')
        console.warn(text);
    else
        console.log(text);
}
