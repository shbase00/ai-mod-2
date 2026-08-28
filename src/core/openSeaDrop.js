function first(obj, keys) { for (const key of keys) {
    if (obj && obj[key] !== undefined && obj[key] !== null)
        return obj[key];
} return null; }
function scalar(value) { if (typeof value === 'string' && value.trim())
    return value.trim(); if (typeof value === 'number' && Number.isFinite(value))
    return String(value); return null; }
function iso(value) {
    if (value == null)
        return null;
    if (typeof value === 'number' && Number.isFinite(value)) {
        const ms = value < 10_000_000_000 ? value * 1000 : value;
        const d = new Date(ms);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    if (typeof value === 'string' && value.trim()) {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    return null;
}
function textBlob(value) { try {
    return JSON.stringify(value).toLowerCase();
}
catch {
    return String(value ?? '').toLowerCase();
} }
function findStageArray(root) {
    const preferred = ['stages', 'mint_stages', 'mintStages', 'drop_stages', 'dropStages', 'phases'];
    for (const key of preferred) {
        if (Array.isArray(root?.[key]))
            return root[key];
    }
    const seen = new Set();
    const queue = [root];
    while (queue.length) {
        const cur = queue.shift();
        if (!cur || typeof cur !== 'object' || seen.has(cur))
            continue;
        seen.add(cur);
        for (const [key, value] of Object.entries(cur)) {
            if (Array.isArray(value) && preferred.some(k => k.toLowerCase() === key.toLowerCase()) && value.length)
                return value;
            if (value && typeof value === 'object')
                queue.push(value);
        }
    }
    return [];
}
function normalizePrice(raw) {
    const direct = scalar(first(raw, ['price', 'mint_price', 'mintPrice', 'price_display', 'priceDisplay']));
    if (direct)
        return direct;
    const payment = first(raw, ['payment', 'price_details', 'priceDetails']);
    if (payment && typeof payment === 'object') {
        const amount = scalar(first(payment, ['amount', 'value', 'quantity']));
        const symbol = scalar(first(payment, ['symbol', 'currency', 'token_symbol', 'tokenSymbol']));
        if (amount)
            return `${amount}${symbol ? ` ${symbol}` : ''}`;
    }
    return null;
}
function stageAccess(raw, name, blob) {
    const explicit = first(raw, ['is_public', 'isPublic', 'public', 'open_to_all', 'openToAll']);
    if (explicit === true)
        return 'public';
    const restriction = first(raw, ['allowlist', 'allow_list', 'merkle_root', 'merkleRoot', 'required_token', 'requiredToken', 'eligibility', 'gating']);
    if (restriction && restriction !== false)
        return 'restricted';
    if (/\b(public|public sale|open mint|open sale|general sale)\b/i.test(name) || /"is_public":true|"public":true/.test(blob))
        return 'public';
    if (/allowlist|whitelist|gtd|presale|pre-sale|holder|token.?gate|merkle|eligib|private/.test(blob + name.toLowerCase()))
        return 'restricted';
    return 'unknown';
}
function explicitlyPublicStage(stage) {
    return /\b(public(?: stage| sale)?|open mint|open sale|general sale)\b/i.test(stage.name) || /"is_public":true|"public":true/.test(stage.rawHint);
}
export function normalizeOpenSeaStageOrder(stages) {
    if (stages.length < 2)
        return stages.map((stage, index) => ({ ...stage, number: index + 1 }));
    // OpenSea's drop payload can expose the public stage before its allowlist stages
    // even though the website presents the actual mint schedule chronologically and
    // the public sale is the final stage. Prefer chronological starts when all are
    // available; otherwise preserve allowlist order and move the explicit public
    // stage to the end. Never use the raw API-array index as a user-facing stage #.
    const allHaveStarts = stages.every(stage => stage.startAt !== null);
    let ordered;
    if (allHaveStarts) {
        ordered = stages.map((stage, index) => ({ stage, index })).sort((a, b) => {
            const delta = new Date(a.stage.startAt).getTime() - new Date(b.stage.startAt).getTime();
            if (delta !== 0)
                return delta;
            const aPublic = explicitlyPublicStage(a.stage), bPublic = explicitlyPublicStage(b.stage);
            if (aPublic !== bPublic)
                return aPublic ? 1 : -1;
            return a.index - b.index;
        }).map(row => row.stage);
    }
    else {
        const nonPublic = stages.filter(stage => !explicitlyPublicStage(stage));
        const publicStages = stages.filter(explicitlyPublicStage);
        ordered = [...nonPublic, ...publicStages];
    }
    return ordered.map((stage, index) => ({ ...stage, number: index + 1 }));
}
export function normalizeOpenSeaStages(root) {
    const rows = findStageArray(root);
    const normalized = rows.map((raw, index) => {
        const name = scalar(first(raw, ['name', 'stage_name', 'stageName', 'title', 'label'])) ?? `Stage ${index + 1}`;
        const blob = textBlob(raw);
        return { number: index + 1, name, startAt: iso(first(raw, ['start_time', 'startTime', 'start_at', 'startAt', 'starts_at', 'startsAt', 'start_date', 'startDate'])), endAt: iso(first(raw, ['end_time', 'endTime', 'end_at', 'endAt', 'ends_at', 'endsAt', 'end_date', 'endDate'])), access: stageAccess(raw, name, blob), price: normalizePrice(raw), rawHint: blob.slice(0, 900) };
    });
    return normalizeOpenSeaStageOrder(normalized);
}
export function chooseFcfsCandidate(stages) {
    if (!stages.length)
        return null;
    const ranked = [];
    for (const stage of stages) {
        const n = stage.name.toLowerCase();
        if (/\bfcfs\b|first[ -]?come/.test(n))
            ranked.push({ stage, confidence: 0.99, reason: 'stage name explicitly says FCFS/first-come-first-served' });
        else if (/\bpublic\b|open mint|open sale|general sale/.test(n))
            ranked.push({ stage, confidence: 0.96, reason: 'stage name is public/open/general sale' });
        else if (stage.access === 'public')
            ranked.push({ stage, confidence: 0.92, reason: 'OpenSea stage metadata indicates public access' });
    }
    return ranked.sort((a, b) => b.confidence - a.confidence || a.stage.number - b.stage.number)[0] ?? null;
}
export function openSeaNestedField(root, keys) {
    const wanted = new Set(keys.map(x => x.toLowerCase()));
    const seen = new Set();
    const queue = [root];
    while (queue.length) {
        const cur = queue.shift();
        if (!cur || typeof cur !== 'object' || seen.has(cur))
            continue;
        seen.add(cur);
        for (const [k, v] of Object.entries(cur)) {
            if (wanted.has(k.toLowerCase())) {
                const s = scalar(v);
                if (s)
                    return s;
            }
            if (v && typeof v === 'object')
                queue.push(v);
        }
    }
    return null;
}
export function normalizeOpenSeaDate(value) { return iso(value); }
