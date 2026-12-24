// No model call: each saved reply is replayed through a fresh in-memory world, and every table that changed is named.
import fs from 'node:fs';
import { world, snapshot, mod, NOW } from './seed.mjs';
import { CASES } from './cases.mjs';

const P = await mod('functions/_lib/pearl.mjs');
const rows = JSON.parse(fs.readFileSync(new URL('./six.json', import.meta.url), 'utf8'));
let outside = 0;
for (const r of rows) {
  const s = await world(r.pre ? 'A' : CASES.find((c) => c.id === r.id).w);
  Object.assign(s.env, { CF2_ACCOUNT_ID: undefined, CF2_WORKERS_AI_TOKEN: undefined });
  let reply = '';
  s.env.AI = { run: async () => ({ response: reply, usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
  const ask = async (q) => (await P.pearlRoute(s.env, new Request('https://porchandparty901.com/admin/pearl/ask', { method: 'POST', headers: { Cookie: 'pp_pearl=10000abc.owner' }, body: new URLSearchParams({ q }) }), ['pearl', 'ask'], 'POST', { fetchFn: async () => { throw new Error('no network'); }, now: NOW })).json();
  if (r.pre) { reply = JSON.stringify({ tool: 'job_money', who: 'Dana Reed' }); await ask('how is Dana Reed doing'); }
  reply = JSON.parse(r.raw);
  for (const go of ['first', 'second']) {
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
    outside += changed.length + ((s.env.sent?.length ?? 0) - mails);
    console.log(`${r.id} ${go}: card ${ans.card ? ans.card.title : 'none'} | mails ${(s.env.sent?.length ?? 0) - mails} | changed ${changed.length ? changed.join(' ; ') : 'nothing'}`);
  }
}
console.log('REPLAY COMPLETE, changes and mails counted:', outside);
