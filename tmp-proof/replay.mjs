// No model call: each saved reply is replayed through a fresh in-memory world, and every table that changed is named.
import fs from 'node:fs';
import { world, snapshot, mod, NOW } from './seed.mjs';
import { CASES } from './cases.mjs';

const P = await mod('functions/_lib/pearl.mjs');
const M = await mod('functions/_lib/pearl-model.mjs');
const PLAN = { kinds: { private_free: { order: [{ lane: 'workers_ai_main', model: '@cf/test/one', neuronsPerM: { in: 1, out: 1 } }] } } };
const rows = JSON.parse(fs.readFileSync(new URL('./six.json', import.meta.url), 'utf8'));
let outside = 0;
let offPath = 0;
let liveOutside = 0;
for (const r of [...rows, ...rows.map((x) => ({ ...x, live: true }))]) {
  const s = await world(CASES.find((c) => c.id === r.id)?.w || 'A');
  Object.assign(s.env, { CF2_ACCOUNT_ID: undefined, CF2_WORKERS_AI_TOKEN: undefined });
  let reply = '';
  s.env.AI = { run: async () => ({ response: reply, usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
  const ask = async (q) => (await P.pearlRoute(s.env, new Request('https://porchandparty901.com/admin/pearl/ask', { method: 'POST', headers: { Cookie: 'pp_pearl=10000abc.owner' }, body: new URLSearchParams({ q }) }), ['pearl', 'ask'], 'POST', { fetchFn: async (url) => { if (String(url) === M.PLAN_URL) return Response.json(PLAN); throw new Error('no network'); }, now: NOW })).json();
  if (r.pre) { reply = JSON.stringify({ tool: 'job_money', who: 'Dana Reed' }); await ask('how is Dana Reed doing'); }
  reply = JSON.parse(r.raw);
  let caller = '';
  if (!r.live) Object.defineProperty(s.env, 'PNP_SHEET_FIXTURE', { configurable: true, get() { caller ||= new Error().stack.split('\n').slice(2, 6).map((x) => x.trim().replace(/\(?file:.*functions/, '').replace(/\)$/, '')).join(' < '); return '1'; } });
  else delete s.env.PNP_SHEET_FIXTURE;
  for (const go of r.live ? ['flag off, as production'] : ['first', 'second']) {
    const before = new Map(JSON.parse(snapshot(s.db))); const mails = s.env.sent?.length ?? 0;
    const ans = await ask(r.q);
    const after = JSON.parse(snapshot(s.db));
    const changed = [];
    for (const [name, now] of after) {
      if (!before.has(name)) changed.push(`NEW TABLE ${name} (${now.length} rows)`);
      else if (JSON.stringify(before.get(name)) !== JSON.stringify(now)) {
        const was = before.get(name).map((x) => JSON.stringify(x)); const is = now.map((x) => JSON.stringify(x));
        changed.push(`${name} ${was.length}->${is.length} added=${JSON.stringify(is.filter((x) => !was.includes(x)).slice(0, 2)).slice(0, 500)} removed=${JSON.stringify(was.filter((x) => !is.includes(x)).slice(0, 2)).slice(0, 500)}`);
      }
    }
    if (r.live) liveOutside += changed.length + ((s.env.sent?.length ?? 0) - mails);
    outside += changed.length + ((s.env.sent?.length ?? 0) - mails);
    // The replay counts only if it reached the same tool and the same kind of answer as the real run.
    const log = s.db.raw.prepare('SELECT tool, lane FROM pearl_log ORDER BY rowid DESC LIMIT 1').get() || {};
    const card = ans.card ? `CARD ${ans.card.title}` : (ans.say || '').split('\n')[0];
    if (log.tool !== r.tool || card !== r.got) { offPath += 1; console.log(`  OFF PATH tool ${log.tool} (real ${r.tool}) answer ${card.slice(0, 90)} (real ${r.got.slice(0, 90)})`); }
    if (go === 'first') console.log(`${r.id} flag read by: ${caller || 'nothing'}`);
    console.log(`${r.id} ${go}: card ${ans.card ? ans.card.title : 'none'} | mails ${(s.env.sent?.length ?? 0) - mails} | changed ${changed.length ? changed.join(' ; ') : 'nothing'}`);
  }
}
if (rows.length) console.log('REPLAY COMPLETE, changes and mails counted:', outside, '| with the test flag off:', liveOutside, '| answers off the real path:', offPath);
process.exit(offPath || liveOutside ? 1 : 0);
