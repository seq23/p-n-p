// Screenshots of the real admin routes (invented seed rows) in headless Chrome, over the DevTools protocol.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { world, mod } from './seed.mjs';

const OUT = 'proof-pictures';
const CHROME = '/usr/bin/google-chrome';
fs.mkdirSync(OUT, { recursive: true });

const worlds = {};
let current = 'A';
async function get(w) {
  if (worlds[w]) return worlds[w];
  const s = await world(w);
  Object.assign(s.env, { CF2_ACCOUNT_ID: undefined, CF2_WORKERS_AI_TOKEN: undefined, CLOUDFLARE_ACCOUNT_ID: undefined });
  s.env.AI = { run: async (model, body) => {
    const q = body.messages[1].content;
    if (/slow/.test(q)) await new Promise((r) => setTimeout(r, 2500));
    if (/jenga/.test(q)) return { response: JSON.stringify({ tool: 'not_sure', near: ['games_out', 'who_owes', 'today'] }) };
    return { response: JSON.stringify({ tool: 'who_owes' }) };
  } };
  return (worlds[w] = s);
}

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    const s = await get(current);
    const headers = { Origin: 'https://porchandparty901.com', Cookie: `${s.cookie}; pp_pearl=1000abcd.owner` };
    if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
    const request = new Request(`https://porchandparty901.com${req.url}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    const r = await s.routed({ request, env: s.env, params: {}, next: async () => new Response('next', { status: 404 }) });
    const h = Object.fromEntries([...r.headers].filter(([k]) => !['set-cookie', 'content-security-policy', 'strict-transport-security'].includes(k)));
    res.writeHead(r.status, h);
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(500); res.end(String(e.stack || e)); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pearl-shot-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank']);
const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  const t = setTimeout(() => reject(new Error('Chrome did not start')), 120000);
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\S+)/); if (m) { clearTimeout(t); resolve(m[1]); } });
});
const ws = new WebSocket(wsUrl);
await new Promise((r) => { ws.onopen = r; });
let id = 0;
const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); const p = pending.get(d.id); if (p) { pending.delete(d.id); if (d.error) p[1](new Error(d.error.message)); else p[0](d.result); } };
const send = (method, params = {}, sessionId) => new Promise((ok, no) => { id += 1; pending.set(id, [ok, no]); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, sid);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sid)).result.value;

const OVERLAP = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0; };
  const out = [];
  for (const b of document.querySelectorAll('.pearlpill, .pearltop')) {
    if (!vis(b)) continue;
    const r = b.getBoundingClientRect();
    for (const c of document.querySelectorAll('a[href], button, input, select, textarea, summary')) {
      if (c === b || !vis(c) || c.closest('.pearlsheet')) continue;
      for (const q of c.getClientRects()) if (q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top) { out.push(b.className + ' over ' + (c.textContent || c.getAttribute('aria-label') || c.tagName).trim().slice(0, 30)); break; }
    }
  }
  return { pill: [...document.querySelectorAll('.pearlpill')].some(vis), top: [...document.querySelectorAll('.pearltop')].some(vis), wide: document.documentElement.scrollWidth, over: out };
})()`;

async function view(width, dark) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: width < 700 ? 720 : 1000, deviceScaleFactor: 1, mobile: width < 700 }, sid);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }, sid);
}
async function open(p) { await send('Page.navigate', { url: BASE + p }, sid); await wait(1200); }
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' }, sid);
  fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64'));
  const o = await js(OVERLAP);
  console.log(name, JSON.stringify(o));
}

await get('A');
const tap = (sel) => js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(e)e.click();return !!e})()`);
const type = (q) => js(`(()=>{const i=document.querySelector('[data-pearl-q]');i.value=${JSON.stringify(q)};document.querySelector('[data-pearl-form]').requestSubmit();return 1})()`);
const state = () => js(`JSON.stringify({kept:(sessionStorage.getItem('pnp_pearl')||'').length, readable:/Dana|owes|jenga/.test(sessionStorage.getItem('pnp_pearl')||''), thread:(document.querySelector('[data-pearl-out]').innerText||'').replace(/\\s+/g,' ').slice(0,160), box:document.querySelector('[data-pearl-q]').value})`);
for (const width of [320, 390, 768]) {
  await view(width, false);
  await open('/admin/');
  await js("sessionStorage.clear()");
  await open('/admin/');
  await tap('.pearlpill, .pearltop');
  await wait(1500);
  await type('who owes me');
  await wait(1800);
  await shot(`a-asked-${width}`);
  await open('/admin/calendar');
  await tap('.pearlpill, .pearltop');
  await wait(900);
  console.log(width, 'next page', await state());
  await shot(`b-next-page-${width}`);
  await type('slow one');
  await wait(300);
  await shot(`c-waiting-${width}`);
  await wait(3200);
  await type('the jenga thing');
  await wait(1800);
  console.log(width, 'not sure', await state());
  await shot(`d-not-sure-${width}`);
  await js("window.__t = setTimeout; window.setTimeout = (f, ms) => window.__t(f, ms === 30000 ? 200 : ms)");
  await type('slow one again');
  await wait(900);
  console.log(width, 'too long', await state());
  await shot(`e-too-long-${width}`);
  await wait(3000);
}
await view(390, false);
await js("document.querySelector('form[action=\"/admin/logout\"]') && document.querySelector('form[action=\"/admin/logout\"]').addEventListener('submit', (e) => e.preventDefault())");
await js("(()=>{const f=document.querySelector('form[action=\"/admin/logout\"]');if(f)f.requestSubmit();return !!f})()");
await wait(600);
console.log('after sign out: kept bytes', await js("(sessionStorage.getItem('pnp_pearl')||'').length"));
ws.close();
chrome.kill();
server.close();
console.log('RUN COMPLETE', OUT);
process.exit(0);
