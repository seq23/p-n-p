// Pearl's model (22 Dec 2026). The model only turns typed words into ONE look-up tool and its
// inputs; it never sees a customer record and never words an answer.
// Free only: the two Workers AI lanes of the model plan's "private_free" kind (boss-os
// chains.json; no model id is typed here). Cloudflare does not train on Workers AI content
// (developers.cloudflare.com/workers-ai/platform/data-usage/, read 22 Dec 2026). No other
// company is ever called. Anything unreadable, over the cap, slow or odd = no model.
export const PLAN_URL = 'https://raw.githubusercontent.com/seq23/boss-os/main/src/shared/models/chains.json';
export const PLAN_KIND = 'private_free';
export const FREE_LANES = ['workers_ai_cf2', 'workers_ai_main'];
// The free 10,000 neurons a day are shared with her other sites (pricing page, read 22 Dec 2026):
// Pearl takes at most this much per lane.
export const DAY_NEURONS = 1000;
export const HOUR_QUESTIONS = 40;
export const TIMEOUT_MS = 8000;
export const MAX_OUT = 200;

export const utcDay = (now) => new Date(now).toISOString().slice(0, 10);

// Add n to a counter only if it stays within cap: one statement, so two taps cannot both pass.
export async function reserve(db, day, lane, n, cap) {
  await db.prepare('INSERT OR IGNORE INTO pearl_usage (day, lane, n) VALUES (?1, ?2, 0)').bind(day, lane).run();
  const r = await db.prepare('UPDATE pearl_usage SET n = n + ?3 WHERE day = ?1 AND lane = ?2 AND n + ?3 <= ?4').bind(day, lane, n, cap).run();
  return Boolean(r && r.meta && r.meta.changes === 1);
}

// The plan's lanes for Pearl, in the plan's order. A lane this file does not know, or one with
// no model or no neuron rate, closes the whole kind: never a guess about what is free.
export async function loadLanes(fetchFn = fetch) {
  try {
    const res = await fetchFn(PLAN_URL, { signal: AbortSignal.timeout(4000), cf: { cacheTtl: 600, cacheEverything: true } });
    if (!res.ok) return [];
    const order = (await res.json()).kinds[PLAN_KIND].order;
    const rate = (n) => Number.isFinite(n) && n > 0;
    const ok = order.every((s) => FREE_LANES.includes(s.lane) && typeof s.model === 'string' && s.model.startsWith('@cf/')
      && s.neuronsPerM && rate(s.neuronsPerM.in) && rate(s.neuronsPerM.out));
    return ok ? order : [];
  } catch { return []; }
}

// Worst case for one question, counted before the call (3 characters a token is generous).
export const worstNeurons = (chars, rate) => Math.ceil((Math.ceil(chars / 3) * rate.in + MAX_OUT * rate.out) / 1e6);

const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('timeout')), ms);
  promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

async function callLane(env, lane, body, { fetchFn, timeoutMs }) {
  if (lane.lane === 'workers_ai_cf2') {
    const res = await withTimeout(fetchFn(`https://api.cloudflare.com/client/v4/accounts/${env.CF2_ACCOUNT_ID}/ai/run/${lane.model}`, {
      method: 'POST', headers: { Authorization: `Bearer ${env.CF2_WORKERS_AI_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }), timeoutMs);
    if (!res.ok) throw new Error(`lane answered ${res.status}`);
    return (await res.json()).result;
  }
  return withTimeout(env.AI.run(lane.model, body), timeoutMs);
}

// The reply as {tool, ...} or null: anything else is a failed lane.
export function parseReply(out) {
  if (!out) return null;
  let text = out.response ?? out.choices?.[0]?.message?.content;
  if (text && typeof text === 'object') return typeof text.tool === 'string' ? text : null;
  const m = /\{[\s\S]*\}/.exec(String(text || ''));
  if (!m) return null;
  try { const j = JSON.parse(m[0]); return typeof j.tool === 'string' ? j : null; } catch { return null; }
}

const usable = (env, lane) => (lane.lane === 'workers_ai_main' ? Boolean(env.AI)
  // The second lane must be a different account. Which one is the main account comes from
  // CLOUDFLARE_ACCOUNT_ID; without it that cannot be told, so the lane stays closed.
  : Boolean(env.CF2_ACCOUNT_ID && env.CF2_WORKERS_AI_TOKEN && env.CLOUDFLARE_ACCOUNT_ID && env.CF2_ACCOUNT_ID !== env.CLOUDFLARE_ACCOUNT_ID));

// {reply, lane} or {reply: null}. One try per lane, and timeoutMs is the whole wait, not per lane.
export async function askModel(env, { system, user }, { fetchFn = fetch, now = Date.now(), timeoutMs = TIMEOUT_MS } = {}) {
  const none = { reply: null, lane: '' };
  try {
    const until = Date.now() + timeoutMs;
    const lanes = (await loadLanes(fetchFn)).filter((l) => usable(env, l));
    if (!lanes.length) return none;
    if (!(await reserve(env.DB, new Date(now).toISOString().slice(0, 13), 'questions', 1, HOUR_QUESTIONS))) return none;
    const body = {
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      max_completion_tokens: MAX_OUT, max_tokens: MAX_OUT, temperature: 0, chat_template_kwargs: { enable_thinking: false },
    };
    for (const [i, lane] of lanes.entries()) {
      // What is left is shared by the lanes still to try, so a hung one does not use it all.
      const share = Math.ceil((until - Date.now()) / (lanes.length - i));
      if (share <= 0) break;
      if (!(await reserve(env.DB, utcDay(now), lane.lane, worstNeurons(system.length + user.length, lane.neuronsPerM), DAY_NEURONS))) continue;
      try {
        const reply = parseReply(await callLane(env, lane, body, { fetchFn, timeoutMs: share }));
        if (reply) return { reply, lane: lane.lane };
      } catch { /* this lane is down or slow: the next one */ }
    }
    return none;
  } catch { return none; } // the meter cannot be read (no table yet, database down): no model
}
