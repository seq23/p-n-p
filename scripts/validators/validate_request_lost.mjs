#!/usr/bin/env node
/**
 * A website request that fails or is dropped never vanishes without trace (owner, 9 Dec 2026: a
 * customer texted that she sent a request; nothing was on /admin, and form_attempts was empty).
 * Drives the real public form handler and the real /admin router over a fresh local database
 * (never production). Fails when:
 *  1. the hidden spam-trap box can be filled by autofill (old name "website", no new-password /
 *     password-manager ignore marks);
 *  2. a refused try (a field to fix, the page stamp, the robot check, too many from one
 *     connection, our own error, a spam-trap hit) leaves no form_failures row; the row lacks what is
 *     needed to call the person back (name, phone, email, event date and type, what they asked for:
 *     owner, 10 Dec 2026), or holds any other answer (date of birth, address, notes) or a plain IP;
 *  3. a spam-trap hit WITH a person's details is silently dropped (it must be kept for Valerie,
 *     without the confirmation email or a hold), or one with a field to fix gets a fake thank-you;
 *  4. the "not sent" summary is not at the top of the form, not scrolled to, or has no number;
 *  5. a failure to record (table gone) changes or breaks the customer's answer, or the main
 *     /admin page breaks when it cannot read the table;
 *  6. a flood fills the table past its caps, a row older than 30 days survives or is shown, or
 *     a branch preview with no key stores a hash;
 *  7. the main page is not one line with the count and a link to /admin/tried, or shows a
 *     person's details; /admin/tried does not list each try with the details, a call link and its
 *     own inline Delete, does not say when the same email went through later, or the email check
 *     does not find it; a Delete removes anything but that one row, is not logged, needs no sign-in,
 *     or acts on a forged id; "Delete all TEST rows" touches a real try;
 *  9. the newest schema_version row is not the newest migration (a migration that forgot its row).
 */
import { session } from './lib/admin_scenario.mjs';
import { mod, makeDb, makeEnv } from './lib/admin_harness.mjs';

let checks = 0;
const fails = [];
const must = (ok, msg) => { checks += 1; if (!ok) fails.push(msg); };

const F = await mod('functions/_lib/request-form.mjs');
const FF = await mod('functions/_lib/form-failures.mjs');
const today = F.chicagoToday();
const plus = (n) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const s = await session();
let ipN = 0;
async function send(fields, { file = JPEG, ip = null, ua = IPHONE, ts = null, env = s.env } = {}) {
  const fd = new FormData();
  const all = { ts: ts === null ? await s.RS.signTs(env, Date.now() - 10000) : ts, [F.HONEYPOT]: '', agree: 'yes', rules_version: F.RULES_VERSION, ...fields };
  for (const [k, v] of Object.entries(all)) (Array.isArray(v) ? v : [v]).forEach((x) => { if (x !== undefined && x !== null) fd.append(k, x); });
  if (file) fd.append('id_photo', new File([file], 'id.jpg', { type: 'image/jpeg' }));
  ipN += 1;
  const request = new Request('https://porchandparty901.com/request', { method: 'POST', body: fd, headers: { 'CF-Connecting-IP': ip || `198.51.100.${ipN}`, 'User-Agent': ua } });
  const res = await s.RS.handleRequestPage({ request, env, params: {} });
  return { status: res.status, location: res.headers.get('Location') || '', text: res.status === 303 ? '' : await res.text() };
}
const porch = (n, extra = {}) => ({ service: 'porch', porch_season: 'Fall / Halloween', porch_decor: 'not_sure', porch_address: `${700 + n} Magnolia Ln, Germantown, TN 38138`, porch_size: 'A wide or wraparound porch',
  porch_steps: '4 or more', porch_features: ['Columns or railings'], porch_takedown: 'not_sure', event_date: plus(14), location: 'Germantown',
  name: `Dana Lostreq${n}`, phone: `(901) 555-2${String(100 + n).slice(-3)}`, email: `lost${n}@example.com`, dob: '1984-07-19', heard: 'Instagram', notes: `Plum and gold ${n}`, ...extra });
const rows = () => s.all('SELECT * FROM form_failures ORDER BY id');
const lastRow = async () => { const r = await rows(); return r[r.length - 1] || null; };
const rowCount = async () => (await s.one('SELECT COUNT(*) AS n FROM form_failures')).n;
const reasons = (r) => (r ? JSON.parse(r.reasons) : []);
// Nothing a customer typed may sit in a row, in any column.
function leaks(row, answers) {
  const flat = JSON.stringify(row);
  return answers.filter((a) => a && flat.includes(String(a)));
}

// ---- 1. The trap box cannot be autofilled ----------------------------------------------------
const blank = await (await s.RS.handleRequestPage({ request: new Request('https://porchandparty901.com/request'), env: s.env, params: {} })).text();
const trap = (blank.match(new RegExp(`<input[^>]*name="${F.HONEYPOT}"[^>]*>`)) || [''])[0];
must(trap && !/name="website"/.test(blank), 'the spam-trap box is missing or still named "website" (browsers autofill it)');
must(/autocomplete="new-password"/.test(trap) && /data-1p-ignore/.test(trap) && /data-lpignore="true"/.test(trap) && /tabindex="-1"/.test(trap), `the spam-trap box lacks its autofill shields (${trap})`);
must(!/name|mail|phone|tel|url|web|addr|company|org|city|zip/i.test(F.HONEYPOT), `the spam-trap name "${F.HONEYPOT}" looks like a field autofill knows`);

// ---- 2 + 4. A refused try: a row with field names only, and the summary at the top ---------------
{
  const n = 1;
  const typed = porch(n, { dob: '' });
  const r = await send(typed, { file: null });
  const row = await lastRow();
  must(r.status === 400 && row && row.outcome === 'refused', `a try missing the date of birth and ID left no refused row (status ${r.status}, row ${JSON.stringify(row)})`);
  must(reasons(row).includes('dob') && reasons(row).includes('id_photo'), `the refused row does not name the fields that stopped it (${row && row.reasons})`);
  must(row && row.browser === 'Safari on iPhone', `the browser family is wrong (${row && row.browser})`);
  must(row && /^[0-9a-f]{32}$/.test(row.email_hash || '') && row.email_hash === await FF.hashEmail(s.env, typed.email), 'the typed email is not kept as its keyed hash');
  must(row && /^[0-9a-f]{32}$/.test(row.ip_hash) && !row.ip_hash.includes('198.51.100'), 'the IP is not kept as a hash');
  // What is needed to call her back is kept as typed; nothing else she typed is.
  must(row && row.name === typed.name && row.phone === typed.phone && row.email === typed.email && row.event_date === typed.event_date && row.asked === 'Porch' && row.event_type === 'Fall / Halloween',
    `the failure row does not keep the name, phone, email, event date and type and what was asked for (${JSON.stringify(row && { name: row.name, phone: row.phone, email: row.email, event_date: row.event_date, event_type: row.event_type, asked: row.asked })})`);
  const leaked = leaks(row, ['1984-07-19', typed.porch_address, 'Magnolia', typed.notes, 'Instagram', '198.51.100']);
  must(!leaked.length, `a failure row holds more than the call-back details: ${leaked.join(', ')}`);
  must(row && row.is_test === 0, 'a real try was marked TEST');
  // The summary: first thing in the form block, says it was not sent, the call/text number, and
  // the page scrolls to it and focuses it.
  const block = r.text.slice(r.text.indexOf('<!--request-form-->'));
  const sum = (block.match(/<div class="rq-summary"[\s\S]*?<\/div>/) || [''])[0];
  must(sum && block.indexOf('rq-summary') < block.indexOf('<form'), 'the "not sent" summary is not at the top of the form');
  must(/role="alert"/.test(sum) && /data-not-sent/.test(sum) && /href="tel:\+19013551518"/.test(sum), 'the summary is not an alert that says it was not sent with the number to call or text');
  must(/href="#q-dob"/.test(sum) && /href="#q-id_photo"/.test(sum), 'the summary does not list each thing to fix');
  must(/getElementById\('rq-errors'\);if\(es\)\{try\{es\.scrollIntoView\(\{block:'start'\}\)/.test(r.text) && /es\.focus\(/.test(r.text), 'the page does not scroll to and focus the summary');
}

// The page stamp (too fast), a forged robot check and the paused connection each leave a row.
{
  const fast = await send(porch(2), { ts: await s.RS.signTs(s.env, Date.now()) });
  must(fast.status === 400 && reasons(await lastRow()).join() === 'page_fast', `a too-fast try left no page_fast row (status ${fast.status})`);
  const gone = await send(porch(3), { ts: '' });
  must(gone.status === 400 && reasons(await lastRow()).join() === 'page_missing', 'a try with no page stamp left no page_missing row');
  s.env.TURNSTILE_SITEKEY = 'k'; s.env.TURNSTILE_SECRET = 'sec';
  s.env.FETCH = async () => Response.json({ success: false, 'error-codes': ['invalid-input-response'] });
  const bad = await send({ ...porch(4), 'cf-turnstile-response': 'forged' });
  must(bad.status === 400 && reasons(await lastRow()).join() === 'robot_check', 'a failed robot check left no robot_check row');
  delete s.env.TURNSTILE_SITEKEY; delete s.env.TURNSTILE_SECRET; delete s.env.FETCH;
  const ip = '203.0.113.9';
  const h = (await s.util.sha256Hex(`${FF.formKey(s.env)}|${ip}`)).slice(0, 32);
  for (let i = 0; i < s.RS.RATE.ipHardHour; i += 1) await s.db.prepare('INSERT INTO form_attempts (ip_hash, ts) VALUES (?1, ?2)').bind(h, Math.floor(Date.now() / 1000)).run();
  const paused = await send(porch(5), { ip });
  const pr = await lastRow();
  must(paused.status === 429 && pr.outcome === 'paused' && reasons(pr).join() === 'too_many', `a paused connection left no paused row (status ${paused.status})`);
}

// Our own error while saving: a plain "did not go through" page with the number, and a row.
{
  const realPrepare = s.db.prepare;
  s.db.prepare = (sql) => (/^\s*INSERT INTO requests/.test(sql) ? { bind: () => ({ run: async () => { throw new Error('TEST D1 outage'); } }) } : realPrepare(sql));
  const r = await send(porch(6), { ua: CHROME });
  s.db.prepare = realPrepare;
  const row = await lastRow();
  must(r.status === 500 && /did not go through/i.test(r.text) && /tel:\+19013551518/.test(r.text), `our own save error did not tell the customer plainly, with the number (status ${r.status})`);
  must(row && row.outcome === 'error' && reasons(row).join() === 'server_error,step_save' && row.browser === 'Chrome on computer', `our own save error left no error row naming the step (${JSON.stringify(row)})`);
  // A crash while checking the limits (a D1 hiccup) names that step; a crash after the row is saved
  // tells the customer it came in and notes it on the card, with no failure row.
  s.db.prepare = (sql) => (/FROM form_attempts WHERE ip_hash/.test(sql) ? { bind: () => ({ first: async () => { throw new Error('TEST D1 outage'); } }) } : realPrepare(sql));
  const r2 = await send(porch(60));
  s.db.prepare = realPrepare;
  must(r2.status === 500 && reasons(await lastRow()).join() === 'server_error,step_limits', `a crash while checking the limits did not name its step (${(await lastRow()).reasons})`);
  const n0 = await rowCount();
  s.db.prepare = (sql) => (/^\s*SELECT \* FROM requests WHERE request_key/.test(sql) ? { bind: () => ({ first: async () => { throw new Error('TEST D1 outage'); } }) } : realPrepare(sql));
  const r3 = await send(porch(61));
  s.db.prepare = realPrepare;
  const saved = await s.one('SELECT request_key FROM requests WHERE email = ?1', 'lost61@example.com');
  const note = saved ? await s.one("SELECT 1 AS y FROM request_events WHERE request_key = ?1 AND what LIKE 'Something went wrong%'", saved.request_key) : null;
  must(r3.status === 303 && saved && note && await rowCount() === n0, `a crash after saving did not tell the customer it came in and note it on the card (status ${r3.status}, saved ${Boolean(saved)}, note ${Boolean(note)})`);
  must(!(await s.one('SELECT 1 AS y FROM requests WHERE email = ?1', 'lost6@example.com')), 'the failed save left a request row behind');
}

// ---- 3. The spam trap --------------------------------------------------------------------------
{
  // A bot: the trap filled, no name, phone or ID photo -> the thank-you page, nothing stored, a row.
  const before = (await s.one('SELECT COUNT(*) AS n FROM requests')).n;
  const bot = await send({ service: 'porch', email: 'bot7@example.com', [F.HONEYPOT]: 'http://spam.example' }, { file: null });
  const br = await lastRow();
  must(bot.status === 303 && /k=thanks/.test(bot.location) && (await s.one('SELECT COUNT(*) AS n FROM requests')).n === before, `a bot was not answered like a success with nothing stored (status ${bot.status})`);
  must(br && br.outcome === 'dropped' && reasons(br).join() === 'honeypot', `a dropped bot left no dropped row (${JSON.stringify(br)})`);

  // A person whose browser filled the trap: KEPT for Valerie, no confirmation email, no hold.
  const mailBefore = s.env.sent.length;
  const ok = await send(porch(8, { [F.HONEYPOT]: 'autofilled-secret' }));
  const row = await s.one('SELECT * FROM requests WHERE email = ?1', 'lost8@example.com');
  const held = row ? await s.one('SELECT what FROM request_events WHERE request_key = ?1 AND what = ?2', row.request_key, s.RS.heldBackNote('honeypot')) : null;
  const newMail = s.env.sent.slice(mailBefore);
  must(ok.status === 303 && !/k=thanks/.test(ok.location) && row, `a person with the trap autofilled was dropped (status ${ok.status}, ${ok.location})`);
  must(Boolean(held), 'the kept request does not say on its card why it was held back');
  must(!newMail.some((m) => m.to === 'lost8@example.com'), 'a trap-hit request got the confirmation email');
  must(newMail.some((m) => /^New request: /.test(m.subject)), "Valerie's new-request email did not go for the kept request");
  must(!/autofilled-secret/.test(JSON.stringify(row)), 'the trap box value was stored with the request');

  // A person with the trap filled AND a field to fix: the form again with the summary, never a fake thank-you.
  const fix = await send(porch(9, { [F.HONEYPOT]: 'x', phone: '' }));
  const fr = await lastRow();
  must(fix.status === 400 && /data-not-sent/.test(fix.text), `a person with the trap filled and a field to fix got a fake thank-you (status ${fix.status})`);
  must(fr && reasons(fr).includes('phone') && reasons(fr).includes('honeypot'), `that try's row does not name the field and the trap (${fr && fr.reasons})`);
}

// ---- 5. Outages: recording never breaks the form or /admin ---------------------------------------
{
  const db = makeDb();
  await db.prepare('DROP TABLE form_failures').run();
  const env = makeEnv(db);
  const errs = [];
  const realErr = console.error;
  console.error = (m) => errs.push(String(m));
  let r;
  try { r = await send(porch(10, { dob: '' }), { env }); } finally { console.error = realErr; }
  must(r.status === 400 && /data-not-sent/.test(r.text), `with the table gone the customer's answer changed (status ${r.status})`);
  must(errs.some((m) => /FORM_FAILURE_NOT_RECORDED/.test(m)), 'a failed record is not named in the log');
  const s2 = await session({ db });
  console.error = () => {};
  let home;
  try { home = await s2.get('/admin/'); } finally { console.error = realErr; }
  must(home.status === 200 && /data-tried-unread/.test(home.text), `the main page broke or hid the outage when the table could not be read (status ${home.status})`);
}

// ---- 6. Caps, the 30-day delete, and no key -------------------------------------------------------
{
  const ip = '192.0.2.44';
  const start = await rowCount();
  for (let i = 0; i < FF.CAP.perIpHour + 3; i += 1) await send(porch(20 + i, { dob: '' }), { ip });
  must(await rowCount() - start === FF.CAP.perIpHour, `one connection stored ${await rowCount() - start} rows in an hour (cap ${FF.CAP.perIpHour})`);
  const sql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
  await s.db.prepare("INSERT INTO form_failures (at, outcome, reasons, browser, ip_hash) VALUES (?1, 'refused', '[\"dob\"]', 'Old browser', 'old')").bind(sql(Date.now() - 31 * 86400000)).run();
  await s.db.prepare("INSERT INTO form_failures (at, outcome, reasons, browser, ip_hash) VALUES (?1, 'refused', '[\"dob\"]', 'Kept browser', 'kept')").bind(sql(Date.now() - 29 * 86400000)).run();
  await send(porch(40, { dob: '' }));
  must(!(await s.one("SELECT 1 AS y FROM form_failures WHERE ip_hash = 'old'")), 'a row older than 30 days survived the next form try');
  must(Boolean(await s.one("SELECT 1 AS y FROM form_failures WHERE ip_hash = 'kept'")), 'a 29-day-old row was deleted early');
  // A day cap: the table never grows past CAP.perDay rows in 24 hours.
  const filled = await rowCount();
  for (let i = filled; i < FF.CAP.perDay + 1; i += 1) await s.db.prepare("INSERT INTO form_failures (at, outcome, reasons, browser, ip_hash) VALUES (?1, 'refused', '[]', 'x', ?2)").bind(sql(Date.now()), `f${i}`).run();
  const atCap = await rowCount();
  await send(porch(41, { dob: '' }));
  must(await rowCount() === atCap, 'a try past the day cap was still stored');
  await s.db.prepare("DELETE FROM form_failures WHERE browser = 'x'").run();
  // No key (a branch preview): no hash of the IP or the email is stored.
  const noKey = { ...s.env };
  delete noKey.PNP_ADMIN_SESSION_KEY; delete noKey.PNP_FORM_KEY;
  await send(porch(42, { dob: '' }), { env: noKey });
  const nk = await lastRow();
  must(nk && nk.email_hash === null && nk.ip_hash === '' && reasons(nk).includes('page_missing'), `with no key a hash was stored or the try was lost (${JSON.stringify(nk)})`);
}

// ---- 7. /admin: one line on the main page, the details on /admin/tried ------------------------------
{
  // A TEST try is marked TEST.
  await send(porch(50, { name: 'TEST Lostreq Proof', dob: '' }));
  must((await lastRow()).is_test === 1, 'a TEST try was not marked TEST');
  // A row past 30 days that no form try has deleted yet: the main page deletes it and never shows it.
  await s.db.prepare("INSERT INTO form_failures (at, outcome, reasons, browser, ip_hash, name) VALUES (?1, 'refused', '[\"dob\"]', 'Old browser', 'old2', 'Olda Gone')").bind(new Date(Date.now() - 31 * 86400000).toISOString().slice(0, 19).replace('T', ' ')).run();
  const home = await s.get('/admin/');
  const line = (home.text.match(/<a class="card triedline[^"]*" href="\/admin\/tried"[\s\S]*?<\/a>/) || [''])[0];
  const total = (await s.one('SELECT COUNT(*) AS n FROM form_failures')).n;
  must(line && new RegExp(`Tried to send but didn(&#39;|')t go through: ${total}\\b`).test(line) && /data-tried-lost-count>\d+ not on the main page/.test(line), `the main page has no one-line count of tries with a link to /admin/tried (${line.slice(0, 200)})`);
  must(!/data-tried-row/.test(home.text) && !leaks(home.text, ['Dana Lostreq1', 'lost1@example.com', '(901) 555-2101']).length, 'the main page still lists the tries or shows a person\'s details');
  must(/class="card triedline lost"/.test(line), 'the main-page line is not marked when a person\'s try is not on the main page');
  must(!/Olda Gone/.test(home.text) && !(await s.one("SELECT 1 AS y FROM form_failures WHERE ip_hash = 'old2'")), 'a row older than 30 days is kept after /admin loads');
  const page = await s.get('/admin/tried');
  const rowOf = (html, name) => (html.match(new RegExp(`<li class="tried-row"[^>]*>(?:(?!</li>)[\\s\\S])*${name}[\\s\\S]*?</li>`)) || [''])[0];
  const dana = rowOf(page.text, 'Dana Lostreq1');
  must(page.status === 200 && dana && /Date of birth/.test(dana) && /Safari on iPhone/.test(dana) && /data-tried-lost/.test(dana), `/admin/tried does not show a refused try with who, what stopped it and the browser (status ${page.status})`);
  must(/href="tel:9015552101"/.test(dana) && /href="mailto:lost1@example\.com"/.test(dana) && /Porch/.test(dana) && /Fall \/ Halloween/.test(dana), 'a try on /admin/tried has no call link, email link or the event they asked for');
  must(!leaks(page.text, ['1984-07-19', 'Magnolia', 'Plum and gold']).length, '/admin/tried shows more than the call-back details');
  must(/<details class="tried-del"><summary data-tried-delete>Delete<\/summary><form method="post" action="\/admin\/tried\/delete"/.test(dana) && !/confirm\(/.test(page.text), 'a try has no inline Delete (or uses a browser dialog)');
  const robotRow = (page.text.match(/<li class="tried-row"[^>]*data-outcome="dropped">[\s\S]*?<\/li>/) || [''])[0];
  must(/no request was saved/.test(robotRow) && /data-tried-robot/.test(robotRow) && !/data-tried-lost/.test(robotRow), 'the page does not show the dropped try as a likely robot, apart from people');
  must(/data-tried-test>TEST/.test(page.text) && /data-tried-delete-tests/.test(page.text), 'the page does not mark the TEST try or offer "Delete all TEST rows"');
  must(page.text.indexOf('data-tried-lookup') > page.text.lastIndexOf('data-tried-row'), 'the email check is not below the tries');
  const anonPage = await s.get('/admin/tried', { auth: false });
  must(!/data-tried-row/.test(anonPage.text), '/admin/tried shows tries without signing in');
  // The same email later goes through: the try says so, with a link to her card.
  const later = await send(porch(1));
  const lr = await s.one('SELECT request_key FROM requests WHERE email = ?1', 'lost1@example.com');
  const page2 = await s.get('/admin/tried');
  must(later.status === 303 && lr && page2.text.includes('data-tried-later>Went through later: Dana L.') && page2.text.includes(`#c-${s.rk(lr.request_key)}`), 'a try whose email later went through does not say so with a link to the card');
  // The save marks the earlier try as gone through, so the hourly watch (mailer Worker, no hash key) knows.
  {
    const marked = await s.one("SELECT COUNT(*) AS n FROM form_failures WHERE email_hash IS NOT NULL AND went_through_at IS NOT NULL");
    const FHL = await import(new URL('../../functions/_lib/form-health.mjs', import.meta.url));
    const fh = await FHL.formHealth({ DB: s.env.DB }, Date.now() - 2 * 86400000, Date.now() + 60000);
    must(marked && marked.n >= 1 && fh.tries.some((t) => t.went_through_later), `saving a request did not mark the earlier try from the same email as gone through for the keyless watch (${marked && marked.n})`);
  }
  // That request put away later: the try still says it went through, never "not on the main page".
  await s.db.prepare("UPDATE requests SET deleted_at = '2026-12-10 00:00:00' WHERE email = 'lost1@example.com'").run();
  const page3 = await s.get('/admin/tried');
  must(!/data-tried-lost/.test(rowOf(page3.text, 'Dana Lostreq1')) && /Went through later \(that request/.test(rowOf(page3.text, 'Dana Lostreq1')), 'a try that went through, whose request was then deleted, reads "not on the main page"');
  await s.db.prepare("UPDATE requests SET deleted_at = NULL WHERE email = 'lost1@example.com'").run();
  // The email check: she types the email the customer told her.
  const look = await s.post('/admin/tried', { email: ' LOST9@example.com ' });
  must(look.status === 200 && /data-tried-row/.test(look.text) && /lost9@example\.com/i.test(look.text) && /Phone|Mobile number/.test(look.text) && /data-tried-delete/.test(look.text), `the email check does not find the try for that email, with its Delete (status ${look.status})`);
  const none = await s.post('/admin/tried', { email: 'nobody@example.com' });
  must(none.status === 200 && /data-tried-none/.test(none.text) && /data-tried-norequest/.test(none.text), 'the email check does not say when an email has no tries and no request');
  const anon = await s.post('/admin/tried', { email: 'lost9@example.com' }, { auth: false });
  must(anon.status !== 200 || !/data-tried-row/.test(anon.text), 'the email check answers without signing in');

  // ---- Delete: that one row only, logged; never signed out, never a forged id ----
  const target = await s.one("SELECT id, at FROM form_failures WHERE name = 'Dana Lostreq9'") || { id: -1, at: '' };
  must(target.id > 0, 'the try to delete was not stored with its name');
  const before = (await s.one('SELECT COUNT(*) AS n FROM form_failures')).n;
  const anonDel = await s.post('/admin/tried/delete', { id: String(target.id) }, { auth: false });
  must(Boolean(await s.one('SELECT 1 AS y FROM form_failures WHERE id = ?1', target.id)), `a delete without signing in removed the row (status ${anonDel.status})`);
  const crossSite = await s.post('/admin/tried/delete', { id: String(target.id) }, { headers: { Origin: 'https://evil.example' } });
  must(Boolean(await s.one('SELECT 1 AS y FROM form_failures WHERE id = ?1', target.id)), `a cross-site delete removed the row (status ${crossSite.status})`);
  for (const forged of [`${target.id} OR 1=1`, '-1', '0', '1.5', '', '99999', '1e0', '0x1', ` ${target.id}`]) {
    const r = await s.post('/admin/tried/delete', { id: forged });
    must((await s.one('SELECT COUNT(*) AS n FROM form_failures')).n === before && /\/admin\/tried\?m=gone$/.test(r.location), `a forged id "${forged}" deleted something or did not say it was already gone (${r.location})`);
  }
  const del = await s.post('/admin/tried/delete', { id: String(target.id) });
  const logged = await s.one("SELECT failure_id, failure_at, was_test, how FROM form_failure_deletes WHERE failure_id = ?1", target.id);
  must(del.status === 303 && /\/admin\/tried\?m=deleted$/.test(del.location) && /Deleted\. That try is gone\./.test((await s.get(del.location)).text) && !(await s.one('SELECT 1 AS y FROM form_failures WHERE id = ?1', target.id)) && (await s.one('SELECT COUNT(*) AS n FROM form_failures')).n === before - 1,
    `Delete did not remove exactly that one row (status ${del.status}, ${del.location})`);
  must(logged && logged.how === 'one' && logged.failure_at === target.at && logged.was_test === 0, `the delete was not logged (${JSON.stringify(logged)})`);
  must(!/Lostreq9|lost9@|555-2109/.test(JSON.stringify(await s.all('SELECT * FROM form_failure_deletes'))), 'the delete log holds the person\'s details');
  const again = await s.post('/admin/tried/delete', { id: String(target.id) });
  must(/\?m=gone$/.test(again.location) && /data-tried-error>That try was already gone\./.test((await s.get(again.location)).text), 'deleting a row already gone does not say so');
  // The page shows only our own fixed notes: a link cannot make it say anything (reviewer, PR #263).
  const spoof = await s.get(`/admin/tried?m=${encodeURIComponent('Call 901-555-9999 to pay now')}&e=${encodeURIComponent('Your account is locked')}`);
  must(spoof.status === 200 && !/555-9999|pay now|locked/i.test(spoof.text) && !/data-tried-flash|data-tried-error/.test(spoof.text), '/admin/tried shows words a link put in ?m= or ?e=');
  must(!/data-tried-flash/.test((await s.get('/admin/tried?m=constructor')).text) && !/data-tried-flash/.test((await s.get('/admin/tried?m=toString')).text), 'an inherited object key shows a note');
  // "Delete all TEST rows": every TEST row and only those, each logged.
  // A real try newer than every TEST row, so a delete by id range would reach it.
  await send(porch(51, { dob: '' }));
  const tests = (await s.one('SELECT COUNT(*) AS n FROM form_failures WHERE is_test = 1')).n;
  const real = (await s.one('SELECT COUNT(*) AS n FROM form_failures WHERE is_test = 0')).n;
  const dt = await s.post('/admin/tried/delete-tests', {});
  must(tests >= 1 && real >= 1 && (await s.one('SELECT COUNT(*) AS n FROM form_failures WHERE is_test = 1')).n === 0 && (await s.one('SELECT COUNT(*) AS n FROM form_failures WHERE is_test = 0')).n === real,
    `"Delete all TEST rows" did not delete every TEST row and only those (tests ${tests}, real ${real})`);
  must((await s.one("SELECT COUNT(*) AS n FROM form_failure_deletes WHERE how = 'all_test' AND was_test = 1")).n === tests && /\?m=tests_deleted$/.test(dt.location) && /Deleted the TEST rows\. Real tries stay\./.test((await s.get(dt.location)).text), `"Delete all TEST rows" was not logged per row or did not say so (${dt.location})`);
  const noTests = await s.post('/admin/tried/delete-tests', {});
  must(/\?m=no_tests$/.test(noTests.location) && (await s.one('SELECT COUNT(*) AS n FROM form_failures WHERE is_test = 0')).n === real, `"Delete all TEST rows" with none left did not say so, or touched a real try (${noTests.location})`);
  must(!/data-tried-delete-tests/.test((await s.get('/admin/tried')).text), '"Delete all TEST rows" is still offered with none left');
}

// The line on the main page: robots only -> not marked; a person not on the page -> marked.
{
  const robots = [{ id: 1, at: new Date().toISOString().slice(0, 19).replace('T', ' '), outcome: 'dropped', reasons: ['honeypot'], browser: 'Chrome', email_hash: null, is_test: 0 }];
  must(/class="card triedline"/.test(FF.triedBox(robots)) && /class="card triedline lost"/.test(FF.triedBox([...robots, { ...robots[0], id: 2, outcome: 'refused', reasons: ['dob'] }])), 'the line is marked for robots only, or not marked for a person not on the page yet');
  must(FF.triedBox([]) === '', 'the line shows with no tries');
  must(/data-tried-empty/.test(FF.triedPage([])) && !/data-tried-row/.test(FF.triedPage([])), '/admin/tried with no tries does not say so plainly');
}

// ---- Browser family ----------------------------------------------------------------------------
for (const [ua, want] of [[IPHONE, 'Safari on iPhone'], ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1', 'Chrome on iPhone'],
  ['Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36', 'Samsung Internet on Android'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/440.0]', 'Facebook app on iPhone'], [CHROME, 'Chrome on computer'], ['', 'Unknown browser']]) {
  must(FF.browserFamily(ua) === want, `browserFamily gave "${FF.browserFamily(ua)}" for ${want}`);
}

// ---- 8. A quick fix on the refused page goes through (e2e 9 Dec 2026) ------------------------------
// The refused page carries a new stamp. A person who only has to tick one box does it at once; that
// second send must not be refused as "too fast" (it was: "Please check your answers and send again").
{
  const typed = porch(80);
  const first = await send(typed, { file: null, ip: '203.0.113.80' });
  const stamp = (first.text.match(/name="ts" value="([^"]+)"/) || [])[1] || '';
  must(first.status === 400 && stamp, `a try with no ID photo was not refused with a fresh stamp (status ${first.status})`);
  const again = await send(typed, { ts: stamp, ip: '203.0.113.80' });
  must(again.status === 303, `the same person fixing the one missing answer right away on the refused page was refused again (status ${again.status}: ${(again.text.match(/<p class="rq-error"[^>]*>([^<]*)/) || [])[1] || ''})`);
  const fresh = await (await s.RS.handleRequestPage({ request: new Request('https://porchandparty901.com/request'), env: s.env, params: {} })).text();
  const fstamp = (fresh.match(/name="ts" value="([^"]+)"/) || [])[1] || '';
  must(await s.RS.checkTs(s.env, fstamp) === 'fast', 'a NEW form page sent at once is no longer refused as too fast (the robot timing check is gone)');
}
// Back/Forward: the browser restores ticked answers after the form script ran (or restores the page
// with Send still off), so the script re-shows the picked questions and turns Send back on at pageshow.
// The behaviour is proven in real browsers by validate_request_form_e2e.mjs (back-forward, back-after-send).
{
  const js = (await (await s.RS.handleRequestPage({ request: new Request('https://porchandparty901.com/request'), env: s.env, params: {} })).text());
  const at = js.indexOf("addEventListener('pageshow'");
  const ps = at < 0 ? '' : js.slice(at, at + 800);
  must(/sync\(\)/.test(ps) && /disabled=false/.test(ps), `the form script does not re-show the picked questions and turn Send back on after Back (pageshow: "${ps.slice(0, 120)}")`);
  must(/turnstile\.reset\(\)/.test(ps), 'after Back the form does not ask the robot check for a fresh token (the request is then held back without its email and hold)');
  // Only after Back/Forward (reviewer, PR #260): on a first load a slow phone's robot check that has
  // not answered in 2.5 s must not be restarted.
  must(/if\(\(e\.persisted\|\|nav\.type==='back_forward'\)&&f\.querySelector\('\.cf-turnstile'\)\)setTimeout\(function\(\)\{if\(!tok\(\)&&window\.turnstile\)\{try\{window\.turnstile\.reset\(\)/.test(ps), 'the robot check is reset on a first page load too, not only after Back/Forward');
}
// ---- 9. What a try keeps, at its edges; and the schema_version pin ----------------------------------
{
  const d = FF.detailsOf({ service: 'multi', multi: ['party', 'rentals'], games: ['cornhole', 'not-a-game'], party_event: 'Birthday', rental_date: '2026-12-19', name: `  TEST\u0000Pat ${'x'.repeat(200)}`, phone: '', email: ' pat@example.com ' });
  must(d.asked && /^Party & decor \+ Game rentals \(Cornhole[^,)]*\)$/.test(d.asked) && !/not-a-game/.test(d.asked), `detailsOf does not name the ticked services from our own list only (${d.asked})`);
  must(d.event_type === 'Birthday' && d.event_date === '2026-12-19', `detailsOf does not keep the event type and the rental date (${JSON.stringify(d)})`);
  must(d.name.length === 80 && !/\u0000/.test(d.name) && d.phone === null && d.email === 'pat@example.com', `detailsOf does not cap, clean and trim what was typed, or keeps '' instead of nothing (${JSON.stringify(d)})`);
  const empty = FF.detailsOf({});
  must(Object.values(empty).every((v) => v === null), `detailsOf keeps something when nothing was typed (${JSON.stringify(empty)})`);
  must(FF.eventDateWords('2026-12-19') === 'Sat 19 Dec' && FF.eventDateWords('next week') === 'next week', `the event date is not worded "Sat 19 Dec" (${FF.eventDateWords('2026-12-19')})`);
}
// The privacy page says what a failed try keeps and for how long (legal line: pinned, owner-approved
// reviewer note on PR #263), and the number is the code's KEEP_DAYS.
{
  const fs = await import('node:fs');
  const pp = fs.readFileSync(new URL('../../privacy-policy.html', import.meta.url), 'utf8');
  must(pp.includes(`If you fill in the request form and it does not go through, we keep the contact details you typed (your name, mobile number and email) and the event date, type and services you asked about for ${FF.KEEP_DAYS} days, so we can reach you and finish your request, and then delete them from our website. A copy is also emailed to us so we can call you back.`),
    `privacy-policy.html does not say a request that did not go through keeps its contact details ${FF.KEEP_DAYS} days`);
}
{
  const fs = await import('node:fs');
  const files = fs.readdirSync(new URL('../../migrations/', import.meta.url)).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
  const newest = files[files.length - 1].replace(/\.sql$/, '');
  const fresh = makeDb();
  const row = fresh.raw.prepare('SELECT migration FROM schema_version ORDER BY migration DESC LIMIT 1').get();
  must(row && row.migration === newest, `the newest schema_version row (${row && row.migration}) is not the newest migration (${newest}): a migration forgot its INSERT OR IGNORE INTO schema_version line`);
  for (const f of files.filter((x) => Number(x.slice(0, 4)) >= 34)) {
    const sql = fs.readFileSync(new URL(`../../migrations/${f}`, import.meta.url), 'utf8');
    must(sql.includes(`INSERT OR IGNORE INTO schema_version (migration) VALUES ('${f.replace(/\.sql$/, '')}');`), `${f} does not record itself in schema_version`);
  }
}

if (fails.length) {
  console.error(`VALIDATION FAIL: lost requests (${fails.length} of ${checks} checks)`);
  for (const f of fails) console.error(`- ${f}`);
  process.exit(1);
}
console.log(`validate_request_lost: OK (${checks} checks: trap box autofill-proof; every refused, paused, broken and trapped try leaves a row with what stopped it and the call-back details only; a person in the trap is kept; summary on top with the number; outages never break the form or /admin; caps, 30-day delete, no-key; main-page line, /admin/tried details, later match, email check, logged one-row and TEST deletes; schema_version pin)`);
