#!/usr/bin/env node
// The request form, end to end in real browsers (owner, 9 Dec 2026: "make sure u test pnp
// thoroughly i want no more failrues with that form"). Every send either saves and shows the real
// confirmation (the received page reads the stored row back: "Thank you, <first name>!"), or comes
// back 400 with "Your request has not been sent yet" at the top, the call/text number and the
// answers kept. Never a 5xx, never the generic thank-you without a saved row.
//
// Local (default): the real Pages Functions under `wrangler pages dev` (workerd, local D1 + R2,
// Turnstile's always-pass TEST keys), every path x every device, and each saved/refused claim is
// checked against the local D1 file itself (--db). CI: .github/workflows/request-form-e2e.yml.
//   node scripts/validators/validate_request_form_e2e.mjs --base http://127.0.0.1:8789 --db <d1.sqlite> --shots e2e-shots [--headed]
// Production (--prod): every device loads the live form and its own check stops an empty send
// (no POST), then ONE marked TEST request goes through the full success path (--submit-one).
// Branch previews refuse every POST (preview-guard.mjs), so a preview gets the GET checks only.
//
// Devices: WebKit with Playwright's iPhone 13 profile (touch, 390 px), Chromium with the Pixel 7
// profile, desktop Chromium 1280 px, desktop Firefox. Playwright cannot drive a real iPhone, a
// real HEIC decode or Chrome's own autofill: the HEIC case sends HEIC bytes the browser cannot
// read (what Android Chrome and desktop browsers do with one), and the autofill case fills the
// hidden trap box the way a password manager did on 9 Dec 2026.
//
// Exit 0 only when every case ran and passed; a case that did not run is a fail (Rule 0).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name, fallback = '') => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://127.0.0.1:8789').replace(/\/$/, '');
const DB_FILE = arg('db');
const SHOTS = arg('shots', 'e2e-shots');
const PROD = flag('prod');
const SUBMIT_ONE = flag('submit-one');
const HEADED = flag('headed');
const ONLY = arg('only');
const ONLY_DEVICE = arg('device');
const FORM_KEY = arg('form-key', 'local-dev-session-key');
const TEST_EMAIL = arg('test-email', 'test-e2e@example.com');
const STAMP = Date.now().toString(36);

let pw;
try { pw = await import('playwright'); } catch {
  console.error('NAMED STOP [PLAYWRIGHT_MISSING]: npm i --no-save playwright && npx playwright install --with-deps chromium webkit firefox');
  process.exit(2);
}
const { chromium, webkit, firefox, devices } = pw;

let db = null;
if (!PROD) {
  if (!DB_FILE || !fs.existsSync(DB_FILE)) { console.error(`NAMED STOP [NO_LOCAL_DB]: --db must name the local D1 file (got "${DB_FILE}")`); process.exit(2); }
  const { DatabaseSync } = await import('node:sqlite');
  db = new DatabaseSync(DB_FILE);
}
const q = (sql, ...a) => db.prepare(sql).all(...a);
const one = (sql, ...a) => db.prepare(sql).get(...a);

// Per-hour and per-day limits (request-submit.mjs RATE) are real and would hold back case 4 onward
// from one test IP; each case starts from a clean slate of limit counters on the LOCAL database.
function resetLimits() {
  if (!db) return;
  db.exec("DELETE FROM form_attempts; UPDATE requests SET submitted_at = datetime(submitted_at, '-3 days'), owner_emailed_at = NULL WHERE source = 'site' AND submitted_at > datetime('now', '-2 days'); DELETE FROM form_failures;");
}

const DEVICES = [
  { id: 'iphone-safari', engine: webkit, ctx: { ...devices['iPhone 13'] } },
  { id: 'android-chrome', engine: chromium, ctx: { ...devices['Pixel 7'] }, cdp: true },
  { id: 'desktop-chrome', engine: chromium, ctx: { viewport: { width: 1280, height: 900 } }, cdp: true },
  { id: 'desktop-firefox', engine: firefox, ctx: { viewport: { width: 1280, height: 900 } } },
].filter((d) => !ONLY_DEVICE || d.id === ONLY_DEVICE);

// Real pictures the browsers can decode (the site's own), plus bytes they cannot (HEIC).
const JPG = fs.readFileSync(path.join(ROOT, 'assets/img/form/party-email.jpg'));
const PNG = fs.readFileSync(path.join(ROOT, 'assets/img/icons/icon-192.png'));
const BIG_JPG = Buffer.concat([JPG, Buffer.alloc(12 * 1024 * 1024, 7)]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.from([0, 0, 0, 0]), Buffer.from('mif1heic'), crypto.randomBytes(4000)]);
const file = (name, mimeType, buffer) => ({ name, mimeType, buffer });

const day = (n) => { const d = new Date(Date.now() + n * 86400000); return d.toISOString().slice(0, 10); };
// Each device books its own far-away dates, so one device's rental never blocks another's.
// A run-specific offset keeps a re-run on the same local database off the dates an earlier run booked.
const ALL_DEVICE_IDS = ['iphone-safari', 'android-chrome', 'desktop-chrome', 'desktop-firefox'];
const RUN_OFFSET = Number(arg('day-offset', String(Math.floor(Date.now() / 1000) % 250)));
const devDay = (dev, n) => day(40 + RUN_OFFSET + ALL_DEVICE_IDS.indexOf(dev.id) * 14 + n);

async function tile(page, value) {
  const label = page.locator(`label:has(input[name=service][value=${value}])`).first();
  await label.click();
}
async function radio(page, name, value) {
  const inp = page.locator(`input[name="${name}"][value="${value}"]`).first();
  const label = page.locator(`label:has(input[name="${name}"][value="${value}"])`).first();
  if (await label.count()) await label.click(); else await inp.check();
}
async function contact(page, who) {
  await page.fill('input[name=name]', who.name);
  await page.fill('input[name=phone]', who.phone || '901-555-0142');
  await page.fill('input[name=email]', who.email);
  await page.fill('input[name=dob]', '1990-04-12');
}
async function idPhoto(page, f = file('id.jpg', 'image/jpeg', JPG), { wait = true } = {}) {
  await page.setInputFiles('input[name=id_photo]', f);
  if (wait) await page.waitForFunction(() => { const s = document.querySelector('[data-id-status]'); return !s || !/Getting/.test(s.textContent); }, null, { timeout: 15000 });
}
async function agree(page) {
  // A slow runner can drop the first tap: tick it, and if it is still unticked a moment later tick it once more. A box that never ticks still fails.
  const box = page.locator('input[name=agree]').first();
  await page.locator('label:has(input[name=agree])').first().click();
  await page.waitForFunction(() => { const i = document.querySelector('input[name=agree]'); return i && i.checked; }, null, { timeout: 1500 }).catch(async () => { await page.locator('label:has(input[name=agree])').first().click(); });
  must(await box.isChecked(), 'the agree box did not tick');
}
async function porch(page, { pick = true } = {}) {
  if (pick) await tile(page, 'porch');
  await radio(page, 'porch_season', 'Christmas & holidays');
  await radio(page, 'porch_decor', 'classic');
  await page.fill('input[name=porch_address]', '123 TEST Street, Memphis, TN 38103');
  await radio(page, 'porch_size', 'A standard front porch');
  await radio(page, 'porch_steps', '1 to 3');
}
async function partyAnswers(page, dev) {
  await tile(page, 'party'); await radio(page, 'party_event', 'Birthday'); await radio(page, 'party_where', 'Home');
  await eventBits(page, dev);
}
async function eventBits(page, dev, { location = 'TEST venue' } = {}) {
  await page.fill('input[name=event_date]', devDay(dev, 3));
  if (location) await page.fill('input[name=location]', location);
  await page.fill('textarea[name=notes]', 'TEST automated form check, ignore');
}
async function rentals(page, dev, game = 'cornhole', n = 0) {
  await page.locator(`label:has(input[name=games][value=${game}])`).first().click();
  await page.fill('input[name=rental_date]', devDay(dev, n));
  await radio(page, 'duration', 'day');
  await radio(page, 'pickup_when', 'morning');
  await radio(page, 'return_when', 'after');
}

// Turnstile (TEST keys locally): the widget fills its token by itself; the form also waits for it.
async function robotCheck(page) {
  await page.waitForFunction(() => { const t = document.querySelector('input[name="cf-turnstile-response"]'); return !document.querySelector('.cf-turnstile') || (t && t.value); }, null, { timeout: 20000 }).catch(() => {});
}
// The server refuses a send inside 3 s of the stamp in the page (request-submit.mjs MIN_SECONDS), so
// wait on that stamp, never on when the browser says the page loaded: after Back, Firefox can report
// the start of the cancelled Forward, about a second before the page was made (CI 23 Dec 2026).
async function settle(page) {
  const stamped = Number((await page.inputValue('input[name=ts]')).split('.')[0]);
  must(stamped > 0, 'the form carries no time stamp');
  const wait = (stamped + 3) * 1000 + 600 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  await robotCheck(page);
}
async function open(page, pathAndQuery = '/request') {
  return page.goto(`${BASE}${pathAndQuery}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
}
async function send(page, { taps = 1 } = {}) {
  const btn = page.locator('.rq-submit').first();
  const posted = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/request', { timeout: 120000 });
  posted.catch(() => {});
  if (taps === 2) await btn.dblclick(); else await btn.click();
  const res = await posted;
  // The browser is done when the answer is on screen: the received page after a 303, the
  // "not sent yet" summary after a 400 (WebKit and Firefox report the POST before they navigate).
  const status = res.status();
  if (status === 303) await page.waitForURL(/\/request\/received\?/, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  else await page.waitForSelector('#rq-errors, body', { timeout: 60000 }).catch(() => {});
  await page.waitForLoadState('domcontentloaded');
  return status;
}

const failures = [];
function must(c, what) { if (!c) throw new Error(what); }
const savedFor = (email) => (db ? q("SELECT * FROM requests WHERE lower(email) = lower(?) AND deleted_at IS NULL", email) : null);

async function expectSaved(page, status, email, { heldBack = false } = {}) {
  if (status !== 303) {
    // Say WHY it was refused (the page's own error text and the recorded reasons), so a flake is never just "400".
    const shown = (await page.locator('#rq-errors, .rq-bad').allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ').slice(0, 300);
    const rec = db ? q("SELECT outcome, reasons FROM form_failures WHERE lower(COALESCE(email, '')) = lower(?) ORDER BY at DESC LIMIT 1", email) : null;
    must(false, `POST /request answered ${status}, expected 303; page says: ${shown || '(nothing)'}; recorded: ${JSON.stringify(rec)}`);
  }
  must(/\/request\/received\?k=[a-f0-9]{32}$/.test(page.url()), `landed on ${new URL(page.url()).pathname}${new URL(page.url()).search}, not the real received page`);
  const box = page.locator('[data-received]');
  must(await box.count() === 1, 'the received page does not show the saved request (generic thank-you only)');
  must(/Thank you, TEST!/.test(await box.innerText()), 'the received page does not greet the TEST name');
  // On a phone the thank-you box is on screen when the page opens (not the form's intro above it).
  // The browser restores its scroll a moment after the page is ready: look for up to 4 s. A heading that never sits in the top half still fails.
  // (page.evaluate, not waitForFunction: a page with JavaScript off cannot run the wait's own timer.)
  let seen = false;
  for (let k = 0; k < 16 && !seen; k++) {
    seen = await page.locator('#rq-received h2').evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight / 2; }).catch(() => false);
    if (!seen) await page.waitForTimeout(250);
  }
  must(seen, 'the thank-you heading is not in the top half of the screen when the received page opens (the visitor sees the form intro again)');
  const copy = await page.locator('[data-received] [data-copy]').innerText();
  // 'either' (production only): live Turnstile gives an automated browser no token, so the TEST
  // request is kept for Valerie without the confirmation email; both are the real received page.
  must(heldBack === 'either' ? /Valerie will text you|sent a copy to your email/.test(copy) : heldBack ? /Valerie will text you/.test(copy) : /sent a copy to your email/.test(copy), `the received page says "${copy}"`);
  if (db) {
    const rows = savedFor(email);
    must(rows.length === 1, `${rows.length} saved rows for this send, expected exactly 1`);
    return rows[0];
  }
  return null;
}
async function expectRefused(page, status, email, field) {
  must(status === 400, `POST /request answered ${status}, expected 400`);
  const sum = page.locator('#rq-errors');
  must(await sum.count() === 1, 'no "not sent yet" summary on the page');
  must(/has not been sent yet/.test(await sum.innerText()) && /901-355-1518/.test(await sum.innerText()), 'the summary does not say "not sent yet" with the number');
  const top = await sum.evaluate((e) => e.getBoundingClientRect().top);
  must(top < (page.viewportSize()?.height || 700), `the summary is not on screen (top ${Math.round(top)} px)`);
  if (field) must(await page.locator(`#err-${field}`).count() === 1, `no error line on the ${field} question`);
  must((await page.inputValue('input[name=name]').catch(() => '')).startsWith('TEST'), 'the typed name was not kept');
  if (db) must(savedFor(email).length === 0, 'a refused send saved a row');
}

// Each case: run(page, dev, who) does the clicking and the checks. local: needs the local DB/server.
const CASES = [
  { id: 'porch', title: 'Porch decor (Christmas, address, takedown)', run: async (page, dev, who) => {
    await open(page); await porch(page); await radio(page, 'porch_takedown', 'yes'); await page.fill('input[name=event_date]', devDay(dev, 5));
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    const row = await expectSaved(page, await send(page), who.email);
    if (row) must(JSON.parse(row.services).includes('porch'), 'saved without the porch service');
  } },
  { id: 'party-inspo', title: 'Party, hotel room, 2 inspiration photos', run: async (page, dev, who) => {
    await open(page); await tile(page, 'party'); await radio(page, 'party_event', 'Birthday'); await radio(page, 'party_where', 'Hotel room');
    await eventBits(page, dev, { location: '' });
    await page.setInputFiles('input[name=inspo_photos]', [file('a.jpg', 'image/jpeg', JPG), file('b.png', 'image/png', PNG)]);
    await page.waitForFunction(() => /ready/.test((document.querySelector('[data-inspo-status]') || {}).textContent || 'ready'), null, { timeout: 15000 });
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    const row = await expectSaved(page, await send(page), who.email);
    if (row) must(JSON.parse(row.inspo_objects || '[]').length === 2, `saved ${JSON.parse(row.inspo_objects || '[]').length} inspiration photos, expected 2`);
  } },
  { id: 'party-home', title: 'Party at home (no grazing tile is offered any more)', run: async (page, dev, who) => {
    await open(page);
    must(await page.locator('input[name=service][value=grazing]').count() === 0, 'the retired grazing tile is still on the form');
    await tile(page, 'party'); await radio(page, 'party_event', 'Graduation'); await radio(page, 'party_where', 'Home'); await eventBits(page, dev);
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    await expectSaved(page, await send(page), who.email);
  } },
  { id: 'rentals-hold', title: 'Rentals: quote and 24-hour hold', run: async (page, dev, who) => {
    await open(page); await tile(page, 'rentals'); await rentals(page, dev, 'cornhole', 0);
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    await expectSaved(page, await send(page), who.email);
    must(/held until/.test(await page.locator('[data-hold]').innerText()), 'the received page does not show the hold');
    if (db) must(one('SELECT COUNT(*) AS n FROM holds h JOIN requests r ON r.request_key = h.request_key WHERE lower(r.email) = lower(?)', who.email).n === 1, 'no hold row');
  } },
  { id: 'rentals-taken', title: 'Rentals: same game, same day, already booked', local: true, run: async (page, dev, who) => {
    await open(page); await tile(page, 'rentals'); await rentals(page, dev, 'cornhole', 0);
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    await expectRefused(page, await send(page), who.email, 'games');
    must(/already booked/.test(await page.locator('#err-games').innerText()), 'the games error does not say it is booked');
  } },
  { id: 'multi', title: 'Several services: porch + party + rentals', run: async (page, dev, who) => {
    await open(page); await tile(page, 'multi');
    for (const v of ['porch', 'party', 'rentals']) await page.locator(`label:has(input[name=multi][value=${v}])`).first().click();
    await porch(page, { pick: false }); await radio(page, 'party_event', 'Anniversary'); await radio(page, 'party_where', 'Home');
    await eventBits(page, dev); await rentals(page, dev, 'giant-uno', 7);
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    const row = await expectSaved(page, await send(page), who.email);
    if (row) must(['porch', 'party', 'rentals'].every((s) => JSON.parse(row.services).includes(s)), `saved services ${row.services}`);
  } },
  { id: 'corporate', title: 'Business: lobby decor', run: async (page, dev, who) => {
    await open(page); await radio(page, 'audience', 'corporate'); await tile(page, 'party');
    await radio(page, 'party_lobby', 'lobby'); await radio(page, 'party_event', 'Holiday or other'); await radio(page, 'party_where', 'Event space or venue');
    await eventBits(page, dev); await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    const row = await expectSaved(page, await send(page), who.email);
    if (row) must(row.corporate === 1, 'not saved as a business request');
  } },
  { id: 'referral', title: 'Friend link (?ref=) credits the friend', local: true, run: async (page, dev, who) => {
    const friend = one("SELECT referral_code FROM requests WHERE referral_code IS NOT NULL AND name LIKE 'TEST%' ORDER BY submitted_at DESC LIMIT 1");
    must(friend && friend.referral_code, 'no earlier TEST request to refer from');
    await open(page, `/request?ref=${friend.referral_code}`); await partyAnswers(page, dev);
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    const row = await expectSaved(page, await send(page), who.email);
    must(row.referred_by === friend.referral_code, `referred_by is ${row.referred_by}`);
  } },
  { id: 'heic-then-jpeg', title: 'HEIC ID the browser cannot read: told plainly, then sent with a JPEG', run: async (page, dev, who) => {
    await open(page); await porch(page); await page.fill('input[name=event_date]', devDay(dev, 5));
    await contact(page, who); await idPhoto(page, file('IMG_0001.HEIC', 'image/heic', HEIC)); await agree(page); await settle(page);
    await expectRefused(page, await send(page), who.email, 'id_photo');
    await idPhoto(page); await page.locator('input[name=agree]').check(); await settle(page);
    await expectSaved(page, await send(page), who.email);
  } },
  { id: 'big-photo-fast-send', title: '12 MB photo, Send tapped while it is still getting ready', run: async (page, dev, who) => {
    await open(page); await porch(page); await page.fill('input[name=event_date]', devDay(dev, 5));
    await contact(page, who); await agree(page); await settle(page);
    await idPhoto(page, file('IMG_4032.JPG', 'image/jpeg', BIG_JPG), { wait: false });
    await expectSaved(page, await send(page), who.email);
  } },
  { id: 'empty-send', title: 'Send with only the service picked', run: async (page) => {
    // The questions and Send appear once a service is picked (the tiles come first).
    await open(page); await tile(page, 'party'); await settle(page);
    let posted = false; page.on('request', (r) => { if (r.method() === 'POST') posted = true; });
    await page.locator('.rq-submit').first().click(); await page.waitForTimeout(800);
    must(!posted, 'an empty form was posted');
    must(await page.locator('.rq-bad').count() >= 1, 'no question was marked to fix');
  } },
  { id: 'back-forward', title: 'Refused, Back, Forward, Back, fix, send', run: async (page, dev, who) => {
    await open(page); await partyAnswers(page, dev); await contact(page, who); await agree(page); await settle(page);
    // No ID photo and the browser check skipped (an old phone): the server refuses it.
    await page.evaluate(() => { document.querySelector('input[name=id_photo]').removeAttribute('required'); });
    await expectRefused(page, await send(page), who.email, 'id_photo');
    // Forward onto a POST answer is the browser's own "resubmit?" screen; what matters is that
    // the form the person goes back to still works.
    await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {}); await page.waitForTimeout(800);
    await page.goForward({ waitUntil: 'domcontentloaded' }).catch(() => {}); await page.waitForTimeout(800);
    await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {}); await page.waitForTimeout(800);
    if (!(await page.locator('form.rq-form').count().catch(() => 0))) await open(page);
    const answered = await page.evaluate(() => ['service=party', 'party_event=Birthday', 'party_where=Home'].every((p) => { const [n, v] = p.split('='); const i = document.querySelector(`input[name="${n}"][value="${v}"]`); return i && i.checked; }) && !!(document.querySelector('input[name=event_date]') || {}).value).catch(() => false);
    if (!answered) await partyAnswers(page, dev);
    if (!(await page.inputValue('input[name=name]'))) await contact(page, who);
    await idPhoto(page); if (!(await page.locator('input[name=agree]').isChecked())) await agree(page); await settle(page);
    await expectSaved(page, await send(page), who.email);
  } },
  { id: 'quick-fix', title: 'Refused for one box, ticked and sent again within a second', run: async (page, dev, who) => {
    await open(page); await partyAnswers(page, dev); await contact(page, who); await idPhoto(page); await settle(page);
    await page.evaluate(() => { document.querySelector('input[name=agree]').removeAttribute('required'); });
    await expectRefused(page, await send(page), who.email, 'agree');
    // A person who only has to tick the box does it at once, on the page that just loaded: no settle()
    // here, so a shown-again page stamped "now" is refused and this case goes red.
    await idPhoto(page); await page.locator('input[name=agree]').check(); await robotCheck(page);
    await expectSaved(page, await send(page), who.email);
  } },
  { id: 'back-after-send', title: 'Back from the confirmation, then send again', run: async (page, dev, who) => {
    await open(page); await partyAnswers(page, dev);
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    await expectSaved(page, await send(page), who.email);
    await page.goBack({ waitUntil: 'domcontentloaded' });
    const btn = page.locator('.rq-submit').first();
    must(await btn.isEnabled(), `after Back the Send button is stuck ("${(await btn.innerText()).trim()}")`);
  } },
  { id: 'long-open', title: 'Page open 3 days, then sent', local: true, run: async (page, dev, who) => {
    await open(page); await porch(page); await page.fill('input[name=event_date]', devDay(dev, 5));
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    const t = String(Math.floor(Date.now() / 1000) - 3 * 86400);
    const sig = crypto.createHmac('sha256', FORM_KEY).update(`request-form:${t}`).digest('base64url');
    await page.evaluate((v) => { document.querySelector('input[name=ts]').value = v; }, `${t}.${sig}`);
    await expectRefused(page, await send(page), who.email, 'agree');
    must(/open a long time/.test(await page.locator('#err-agree').innerText()), 'the old-page message is missing');
    await idPhoto(page); await page.locator('input[name=agree]').check(); await settle(page);
    await expectSaved(page, await send(page), who.email);
  } },
  { id: 'double-tap', title: 'Double tap on Send', run: async (page, dev, who) => {
    await open(page); await partyAnswers(page, dev);
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    await expectSaved(page, await send(page, { taps: 2 }), who.email);
  } },
  { id: 'slow-3g', title: 'Slow 3G (400 kb/s, 400 ms)', cdp: true, run: async (page, dev, who) => {
    await open(page); await porch(page); await page.fill('input[name=event_date]', devDay(dev, 5));
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 50000, uploadThroughput: 50000 });
    await expectSaved(page, await send(page), who.email);
  } },
  { id: 'autofill-trap', title: 'Autofill fills the hidden trap box: kept, not dropped', run: async (page, dev, who) => {
    await open(page); await partyAnswers(page, dev);
    await contact(page, who); await page.evaluate(() => { document.querySelector('input[name=rq_hush_9]').value = 'Xk29!autofilled'; });
    await idPhoto(page); await agree(page); await settle(page);
    await expectSaved(page, await send(page), who.email, { heldBack: true });
  } },
  { id: 'no-javascript', title: 'JavaScript off', nojs: true, run: async (page, dev, who) => {
    await open(page); await page.check('input[name=service][value=party]'); await page.check('input[name=party_event][value=Birthday]');
    await page.check('input[name=party_where][value=Home]');
    await page.fill('input[name=event_date]', devDay(dev, 3));
    await contact(page, who); await page.setInputFiles('input[name=id_photo]', file('id.jpg', 'image/jpeg', JPG)); await page.check('input[name=agree]');
    await page.waitForTimeout(3600);
    const posted = page.waitForResponse((r) => r.request().method() === 'POST', { timeout: 60000 });
    await page.locator('.rq-submit').first().click(); const res = await posted; await page.waitForLoadState('domcontentloaded');
    await expectSaved(page, res.status(), who.email, { heldBack: true });
  } },
];

// Production: GET checks on every device, then at most ONE TEST send (party: no hold, no booking).
const PROD_CASES = [
  { id: 'live-form-loads', title: 'Live form loads with the robot check', run: async (page) => {
    const res = await open(page); must(res && res.status() === 200, `GET /request answered ${res && res.status()}`);
    must(await page.locator('form.rq-form input[name=ts]').count() === 1, 'no signed stamp on the live form');
    must(await page.locator('.cf-turnstile').count() === 1, 'no Turnstile box on the live form');
  } },
  { id: 'empty-send', title: CASES.find((c) => c.id === 'empty-send').title, run: CASES.find((c) => c.id === 'empty-send').run },
];

const results = [];
fs.mkdirSync(SHOTS, { recursive: true });
const cases = (PROD ? PROD_CASES : CASES).filter((c) => !ONLY || ONLY.split(',').includes(c.id));
for (const dev of DEVICES) {
  const browser = await dev.engine.launch({ headless: !HEADED });
  for (const c of cases) {
    if (c.cdp && !dev.cdp) { results.push({ dev: dev.id, id: c.id, title: c.title, verdict: 'n/a', why: 'network throttling needs Chromium' }); continue; }
    resetLimits();
    const ctx = await browser.newContext({ ...dev.ctx, javaScriptEnabled: !c.nojs, extraHTTPHeaders: { 'X-E2E': STAMP } });
    const page = await ctx.newPage();
    const statuses = [];
    page.on('response', (r) => { if (new URL(r.url()).pathname.startsWith('/request') && r.status() >= 500) statuses.push(`${r.request().method()} ${r.status()}`); });
    const who = { name: `TEST E2E ${c.id}`, phone: `901-555-01${String(cases.indexOf(c)).padStart(2, '0')}`, email: PROD ? TEST_EMAIL : `test+${c.id}-${dev.id}-${STAMP}@example.com` };
    const t0 = Date.now();
    let verdict = 'pass'; let why = '';
    try {
      await c.run(page, dev, who);
      if (statuses.length) throw new Error(`server error: ${statuses.join(', ')}`);
    } catch (e) { verdict = 'FAIL'; why = String(e && e.message || e).split('\n')[0].slice(0, 220); }
    await page.screenshot({ path: path.join(SHOTS, `${dev.id}--${c.id}.png`), fullPage: false }).catch(() => {});
    results.push({ dev: dev.id, id: c.id, title: c.title, verdict, why, ms: Date.now() - t0 });
    console.log(`${verdict === 'pass' ? 'ok  ' : 'FAIL'} ${dev.id.padEnd(16)} ${c.id.padEnd(20)} ${why}`);
    await ctx.close();
  }
  await browser.close();
}

if (PROD && SUBMIT_ONE) {
  // The one live TEST request (lawyer POV: TEST in capitals, a reserved or owner inbox, removed after).
  const dev = DEVICES.find((d) => d.id === 'iphone-safari') || DEVICES[0];
  const browser = await dev.engine.launch({ headless: !HEADED });
  const ctx = await browser.newContext({ ...dev.ctx });
  const page = await ctx.newPage();
  const who = { name: 'TEST Formproof', email: TEST_EMAIL };
  let verdict = 'pass'; let why = ''; let receipt = '';
  try {
    await open(page); await tile(page, 'party'); await radio(page, 'party_event', 'Birthday'); await radio(page, 'party_where', 'Home');
    await page.fill('input[name=event_date]', day(60)); await page.fill('textarea[name=notes]', 'TEST automated form check, please ignore. This request is removed right after.');
    await contact(page, who); await idPhoto(page); await agree(page); await settle(page);
    const status = await send(page);
    receipt = new URL(page.url()).searchParams.get('k') || '';
    await expectSaved(page, status, who.email, { heldBack: 'either' });
  } catch (e) { verdict = 'FAIL'; why = String(e && e.message || e).split('\n')[0]; }
  await page.screenshot({ path: path.join(SHOTS, `${dev.id}--live-test-request.png`) }).catch(() => {});
  results.push({ dev: dev.id, id: 'live-test-request', title: 'ONE live TEST request, full success path', verdict, why, receipt });
  console.log(`${verdict === 'pass' ? 'ok  ' : 'FAIL'} live TEST request receipt=${receipt} ${why}`);
  await browser.close();
}

fs.writeFileSync(path.join(SHOTS, 'results.json'), JSON.stringify({ base: BASE, prod: PROD, at: new Date().toISOString(), results }, null, 2));
const ran = results.filter((r) => r.verdict !== 'n/a');
const failed = ran.filter((r) => r.verdict !== 'pass');
console.log(`OUTPUT ${ran.length - failed.length} cases passed of ${ran.length} (${DEVICES.length} devices x ${cases.length} paths${PROD && SUBMIT_ONE ? ' + 1 live TEST request' : ''})`);
if (!ran.length) { console.error('NAMED STOP [NO_CASES_RAN]: nothing was checked'); process.exit(1); }
if (failed.length) { console.error(`NAMED STOP [FORM_E2E_FAILED]: ${failed.length} failed`); process.exit(1); }
