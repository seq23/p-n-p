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
for (const width of [320, 360, 390]) {
  for (const dark of [false, true]) {
    await view(width, dark);
    await open('/admin/');
    await js("document.querySelectorAll('[data-tidy-strip]').forEach((d) => { d.open = true; }); window.scrollTo(0, 0)");
    await wait(300);
    const widths = await js("JSON.stringify([...document.querySelectorAll('.mrow>.st,.yrow>.st')].map((e) => [Math.round(e.getBoundingClientRect().width), Math.round(e.parentElement.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]))");
    console.log(width, dark ? 'dark' : 'light', 'sentence width, row width, height', widths, 'page scrolls sideways', await js('document.documentElement.scrollWidth > innerWidth'));
    await shot(`home-${width}${dark ? '-dark' : ''}`);
  }
}
ws.close();
chrome.kill();
server.close();
console.log('RUN COMPLETE', OUT);
process.exit(0);
