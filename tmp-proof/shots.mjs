// Pictures of a failed delete at 320 and 390 px, from the real routes (fake names only).
import fs from 'node:fs';
import { chromium, webkit } from 'playwright';
import { session } from '../scripts/validators/lib/admin_scenario.mjs';

const s = await session();
const { env, get, post, rk, siteRequest, one } = s;

const JPG = (n) => new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, n, 0xff, 0xd9]);
const make = async (name, extra) => {
  const made = await siteRequest({ service: 'rentals', name, phone: '901-555-0100', email: `${name.split(' ')[0].toLowerCase()}@example.com`, games: ['giant-uno'], duration: 'day', rental_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), pickup_when: 'morning', return_when: 'after' });
  const key = made.row.request_key;
  for (const n of extra) await post('/admin/requests/id/upload', { r: rk(key), id_photo: new File([JPG(20 + n)], 'id', { type: 'image/jpeg' }) });
  return key;
};
const card = (key) => one('SELECT id_object, extra_ids, id_deleted_at FROM requests WHERE request_key = ?1', key);
const count = (r) => [r.id_object, ...JSON.parse(r.extra_ids || '[]').map((x) => x.o)].filter(Boolean).length;
const page = async (location) => (await get(location.split('#')[0])).text;

const key = await make('Mo Sample', [2, 3]);
const realDelete = env.IDS.delete.bind(env.IDS);

// Storage down: every delete throws.
env.IDS.delete = async () => { throw new Error('storage down (test)'); };
const downAll = await page((await post('/admin/requests/id/delete', { r: rk(key) })).location);
const r1 = await card(key);
if (count(r1) !== 3 || r1.id_deleted_at) throw new Error('setup: storage down changed the card');
// One of three fails: the other two go, the card keeps the one left.
const second = JSON.parse(r1.extra_ids)[0].o;
env.IDS.delete = async (o) => { if (o === second) throw new Error('one file fails (test)'); return realDelete(o); };
const partial = await page((await post('/admin/requests/id/delete', { r: rk(key) })).location);
const r2 = await card(key);
if (count(r2) !== 1 || r2.id_deleted_at) throw new Error('setup: the partial delete is wrong');

// Delete all cards with one whose ID will not delete (both cards put away first).
env.IDS.delete = async () => { throw new Error('storage down (test)'); };
await post('/admin/requests/archive', { r: rk(key) });
const oneCard = await page((await post('/admin/requests/delete', { r: rk(key), confirm: 'yes' })).location);
const allCards = await page((await post('/admin/requests/delete-all', { group: 'putaway', n: '1', confirm: 'yes' })).location);
env.IDS.delete = realDelete;

const STATES = [
  { name: 'delete-all-ids-storage-down', html: downAll, say: "Couldn't delete those IDs, try again." },
  { name: 'one-file-failed-card-keeps-it', html: partial, say: "Couldn't delete those IDs, try again.", list: true },
  { name: 'delete-card-kept', html: oneCard, say: 'The card was not deleted' },
  { name: 'delete-all-cards-kept', html: allCards, say: 'would not delete' },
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
        const tab = await context.newPage();
        const errors = [];
        tab.on('pageerror', (e) => errors.push(e.message));
        await tab.route('http://admin.test/**', (route) => (route.request().resourceType() === 'document' ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: st.html }) : route.fulfill({ status: 404, body: '' })));
        await tab.goto('http://admin.test/admin/', { waitUntil: 'load' });
        const info = await tab.evaluate(({ say }) => {
          const all = [...document.querySelectorAll('body *')].filter((el) => el.textContent.includes(say) && ![...el.children].some((c) => c.textContent.includes(say)));
          const el = all.find((e) => e.getBoundingClientRect().width);
          if (!el) return { missing: `not visible: ${say} (${all.length} hidden)` };
          el.scrollIntoView({ block: 'center' });
          const b = el.getBoundingClientRect();
          return { said: el.textContent.trim().replace(/\s+/g, ' '), off: b.right > innerWidth + 0.5 || b.left < -0.5, over: document.documentElement.scrollWidth - innerWidth };
        }, { say: st.say });
        const file = `oneid-shots/${st.name}-${width}-${scheme}-${engine}.png`;
        if (info.missing) { console.log(`${file}: MISSING ${info.missing}`); bad += 1; await context.close(); continue; }
        await tab.screenshot({ path: file });
        shots += 1;
        if (info.off || info.over > 1 || errors.length) { bad += 1; console.log(`${file}: off-screen=${info.off} overflow=${info.over} errors=${errors.join('; ')}`); }
        if (width === 320 && scheme === 'light' && engine === 'chromium') console.log(`TEXT ${st.name}: ${info.said}`);
        if (st.list && width === 320 && scheme === 'light') {
          const rows = await tab.evaluate(() => { const d = [...document.querySelectorAll('details')]; d.forEach((x) => { x.open = true; }); const c = document.querySelector('a[href*="/admin/requests/id"]'); const box = c && (c.closest('article, .card, li, section') || c.parentElement); if (!box) return null; box.setAttribute('data-shot', '1'); return box.innerText.replace(/\s+/g, ' ').slice(0, 500); });
          if (rows) { await tab.locator('[data-shot]').first().screenshot({ path: `oneid-shots/${st.name}-card-${width}-${engine}.png` }); console.log(`CARD ${engine}: ${rows}`); }
        }
        await context.close();
      }
    }
  }
  await browser.close();
}
console.log(`shots: ${shots} of ${STATES.length * 8}, problems: ${bad}`);
process.exit(bad || shots !== STATES.length * 8 ? 1 : 0);
