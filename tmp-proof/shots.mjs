// Pictures of the three refusal messages at 320 and 390 px, from the real routes (fake names only).
import fs from 'node:fs';
import { chromium, webkit } from 'playwright';
import { session } from '../scripts/validators/lib/admin_scenario.mjs';

const s = await session();
const { env, get, post, rk, siteRequest, one } = s;

const JPG = (n) => new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, n, 0xff, 0xd9]);
const addId = (key, n) => post('/admin/requests/id/upload', { r: rk(key), id_photo: new File([JPG(n)], 'id', { type: 'image/jpeg' }) });
const make = async (name) => {
  const made = await siteRequest({ service: 'rentals', name, phone: '901-555-0100', email: `${name.split(' ')[0].toLowerCase()}@example.com`, games: ['giant-uno'], duration: 'day', rental_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), pickup_when: 'morning', return_when: 'after' });
  const key = made.row.request_key;
  await post('/admin/requests/cancel', { r: rk(key) });
  await post('/admin/requests/archive', { r: rk(key) });
  return key;
};
const page = async (res) => (await get(res.location.split('#')[0])).text;
const bucket = env.IDS;
const during = (method, act) => { env.IDS = { ...bucket, [method]: async (...a) => { env.IDS = bucket; await act(); return bucket[method](...a); } }; };
const del = (key) => post('/admin/requests/delete', { r: rk(key), confirm: 'yes' });

// A photo lands while the card is deleting: the card stays.
const a = await make('Mo Sample');
during('delete', () => addId(a, 31));
const oneCard = await page(await del(a));
env.IDS = bucket;

// The same under Delete all cards.
const b = await make('Bo Sample');
const n = Number(((await get('/admin/?pa=1')).text.match(/data-delete-all="putaway"[^>]*>[\s\S]*?Delete all (\d+) put-away card/) || [])[1]);
const bId = (await one('SELECT id_object FROM requests WHERE request_key = ?1', b)).id_object;
env.IDS = { ...bucket, delete: async (k) => { if (k === bId) { env.IDS = bucket; await addId(b, 32); } return bucket.delete(k); } };
const allCards = await page(await post('/admin/requests/delete-all', { group: 'putaway', n: String(n), confirm: 'yes' }));
env.IDS = bucket;

// The card is deleted while a photo is uploading: the upload is refused.
const c = await make('Lou Sample');
during('put', () => del(c));
const notAdded = await page(await addId(c, 33));
env.IDS = bucket;
const hidden = await one('SELECT deleted_at, id_object, extra_ids FROM requests WHERE request_key = ?1', c);
if (!hidden.deleted_at || hidden.id_object || hidden.extra_ids) throw new Error('setup: the deleted card took the photo');

const STATES = [
  { name: 'delete-card-kept', html: oneCard, say: 'The card was not deleted: an ID photo is still on it. Try again.' },
  { name: 'delete-all-cards-kept', html: allCards, say: 'with an ID photo still on the card. Try again.' },
  { name: 'upload-not-added', html: notAdded, say: 'That photo was not added: the card changed. Look again.' },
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
          const box = el.getBoundingClientRect();
          return { said: el.textContent.trim().replace(/\s+/g, ' '), off: box.right > innerWidth + 0.5 || box.left < -0.5, over: document.documentElement.scrollWidth - innerWidth };
        }, { say: st.say });
        const file = `oneid-shots/${st.name}-${width}-${scheme}-${engine}.png`;
        if (info.missing) { console.log(`${file}: MISSING ${info.missing}`); bad += 1; await context.close(); continue; }
        await tab.screenshot({ path: file });
        shots += 1;
        if (info.off || info.over > 1 || errors.length) { bad += 1; console.log(`${file}: off-screen=${info.off} overflow=${info.over} errors=${errors.join('; ')}`); }
        if (width === 320 && scheme === 'light' && engine === 'chromium') console.log(`TEXT ${st.name}: ${info.said}`);
        await context.close();
      }
    }
  }
  await browser.close();
}
console.log(`shots: ${shots} of ${STATES.length * 8}, problems: ${bad}`);
process.exit(bad || shots !== STATES.length * 8 ? 1 : 0);
