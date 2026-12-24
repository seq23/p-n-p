// Pictures of the per-ID delete at 320 and 390 px, light and dark, from the real routes (fake names only).
import fs from 'node:fs';
import { chromium, webkit } from 'playwright';
import { mod } from '../scripts/validators/lib/admin_harness.mjs';
import { session } from '../scripts/validators/lib/admin_scenario.mjs';

const s = await session();
const { env, get, post, rk, siteRequest, one } = s;
await mod('functions/_lib/id-auto.mjs');

const JPG = (n) => new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, n, 0xff, 0xd9]);
const made = await siteRequest({ service: 'rentals', name: 'Mo Sample', phone: '901-555-0100', email: 'mo@example.com', games: ['giant-uno'], duration: 'day', rental_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), pickup_when: 'morning', return_when: 'after' });
const key = made.row.request_key;
for (const n of [2, 3]) await post('/admin/requests/id/upload', { r: rk(key), id_photo: new File([JPG(20 + n)], 'id', { type: 'image/jpeg' }) });
const keys = async () => { const r = await one('SELECT id_object, extra_ids FROM requests WHERE request_key = ?1', key); return [r.id_object, ...JSON.parse(r.extra_ids || '[]').map((x) => x.o)].filter(Boolean); };
const ids = await keys();
if (ids.length !== 3) throw new Error(`setup: ${ids.length} IDs`);

const delOne = (o) => post('/admin/requests/id/delete-one', { r: rk(key), o });
const main = (await get('/admin/')).text;
const edit = (await get(`/admin/requests/edit?r=${rk(key)}`)).text;
const realDelete = env.IDS.delete;
env.IDS.delete = async () => { throw new Error('storage down (test)'); };
const down = (await delOne(ids[1])).location;
env.IDS.delete = realDelete;
const downPage = (await get(down.split('#')[0])).text;
const ok = (await delOne(ids[1])).location;
const okPage = (await get(ok.split('#')[0])).text;
if ((await keys()).length !== 2) throw new Error('setup: the delete did not happen');

const STATES = [
  { name: 'card-rows', html: main },
  { name: 'card-confirm-id2', html: main, open: '[data-id-row="2"] details.confirm' },
  { name: 'card-delete-all', html: main, open: 'details.confirm', openText: 'Delete all IDs' },
  { name: 'edit-confirm-id3', html: edit, open: '[data-id-row="3"] details.confirm' },
  { name: 'storage-down', html: downPage, banner: true },
  { name: 'deleted', html: okPage, banner: true },
  { name: 'card-after', html: okPage },
];

fs.mkdirSync('oneid-shots', { recursive: true });
let bad = 0;
let shots = 0;
for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await type.launch();
  for (const width of [320, 390]) {
    for (const scheme of ['light', 'dark']) {
      for (const st of STATES) {
        const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: scheme, deviceScaleFactor: 2 });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.route('http://admin.test/**', (route) => (route.request().resourceType() === 'document' ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: st.html }) : route.fulfill({ status: 404, body: '' })));
        await page.goto('http://admin.test/admin/', { waitUntil: 'load' });
        const info = await page.evaluate(({ open, openText, banner }) => {
          const show = (el) => { for (let n = el; n; n = n.parentElement) { if (n.tagName === 'DETAILS') n.open = true; if (n.hidden) n.hidden = false; } };
          const list = document.querySelector('[data-id-list]');
          let target = list && list.parentElement;
          if (banner) target = document.querySelector('.flash, .banner, .notice, .msg, .error, .ok') || document.body;
          else if (!target) return { missing: 'no ID list' };
          else {
            show(list);
            if (open) {
              let d = target.querySelector(open);
              if (openText) { d = [...document.querySelectorAll(open)].find((x) => x.querySelector('summary').textContent.trim() === openText); while (d && !target.contains(d)) target = target.parentElement; }
              if (!d) return { missing: `no confirm ${openText || open}` };
              show(d);
            }
          }
          target.setAttribute('data-shot', '1');
          const off = [...target.querySelectorAll('a, button, summary, p, span')].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > innerWidth + 0.5 || b.left < -0.5); }).map((el) => el.textContent.trim().slice(0, 40));
          return { off, over: document.documentElement.scrollWidth - innerWidth, text: target.innerText.replace(/\s+/g, ' ').slice(0, 500) };
        }, { open: st.open || '', openText: st.openText || '', banner: Boolean(st.banner) });
        const file = `oneid-shots/${st.name}-${width}-${scheme}-${engine}.png`;
        if (info.missing) { console.log(`${file}: MISSING ${info.missing}`); bad += 1; await context.close(); continue; }
        if (st.banner) await page.screenshot({ path: file });
        else await page.locator('[data-shot]').first().screenshot({ path: file });
        shots += 1;
        if (info.off.length || info.over > 1 || errors.length) { bad += 1; console.log(`${file}: off-screen=${JSON.stringify(info.off)} overflow=${info.over} errors=${errors.join('; ')}`); }
        if (width === 320 && scheme === 'light' && engine === 'chromium') console.log(`TEXT ${st.name}: ${info.text}`);
        await context.close();
      }
    }
  }
  await browser.close();
}
console.log(`shots: ${shots} of ${STATES.length * 8}, problems: ${bad}`);
process.exit(bad || shots !== STATES.length * 8 ? 1 : 0);
