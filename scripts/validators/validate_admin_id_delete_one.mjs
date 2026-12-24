#!/usr/bin/env node
/**
 * One ID can be deleted by itself (owner, 23 Dec 2026; functions/_lib/id-auto.mjs deleteOneIdNow,
 * docs/admin-console.md). Real routes over an in-memory database and bucket, fake names only. Fails when:
 *  1. a card with one ID changes, or a card with several lacks a Delete per ID whose confirm names it
 *     (number, type, date added), or loses "Delete all IDs";
 *  2. anything but the chosen file and its place on the card goes: another customer's, a guessed or an
 *     empty key, or a request that is not signed in, deletes anything;
 *  3. storage down or missing reads as deleted, or a card that did not update says it did, or a second
 *     tap cannot finish it;
 *  4. two taps or two phones at once bring a deleted ID back or take a second one;
 *  5. the next ID does not move up (so the card and the 90-day delete lose it), the last one does not
 *     end like delete-all, or a Google Form Drive photo is marked gone;
 *  6. delete-all, or the date line when storage cannot be read, breaks;
 *  7. "Delete all IDs", a deleted card or the hourly 90-day delete marks an ID deleted while storage is
 *     missing or failing, drops the photo that did not go from the card, or does not try it again;
 *  8. a deleted card ends up naming a stored ID: a photo added while the card's IDs were going, or an
 *     upload that lands after the card was deleted (nothing would ever delete that photo).
 * Rule 0: fewer than 80 checks is a failure.
 */
import { mod } from './lib/admin_harness.mjs';
import { session } from './lib/admin_scenario.mjs';

const errors = [];
let checks = 0;
const must = (ok, msg) => { checks += 1; if (!ok) errors.push(msg); };

const IA = await mod('functions/_lib/id-auto.mjs');
const R = await mod('functions/_lib/reminders.mjs');
const { addDays } = await mod('functions/_lib/calendar.mjs');
const s = await session();
const { env, db, get, post, one, rk, siteRequest } = s;

const JPG = (n) => new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, n, 0xff, 0xd9]);
const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
const row = (key) => one('SELECT id_object, id_type, id_size, extra_ids, id_file, id_deleted_at, id_ready_since, id_keep_until, id_keep_forever FROM requests WHERE request_key = ?1', key);
const keysOf = (r) => [r.id_object, ...JSON.parse(r.extra_ids || '[]').map((x) => x.o)].filter(Boolean);
const said = (res) => decodeURIComponent((res.location.match(/[?&][me]=([^&#]*)/) || [])[1] || '');
const cardOf = (html, key) => { const i = html.indexOf(`id="c-${rk(key)}"`); if (i < 0) return ''; const j = html.indexOf('id="c-', i + 10); return html.slice(i, j < 0 ? undefined : j); };
const card = async (key) => cardOf((await get('/admin/')).text, key);
const addId = (key, bytes, type) => post('/admin/requests/id/upload', { r: rk(key), id_photo: new File([bytes], 'id', { type }) });
const delOne = (key, o, extra = {}, opts) => post('/admin/requests/id/delete-one', { r: rk(key), o, ...extra }, opts);

// A customer with `n` IDs, through the real public form and the real Add another ID.
let booked = 0; // one game, so each customer books their own week
async function customer(name, n) {
  booked += 1;
  const made = await siteRequest({ service: 'rentals', name, phone: '901-555-0100', email: `${name.split(' ')[0].toLowerCase()}@example.com`, games: ['giant-uno'], duration: 'day', rental_date: addDays(R.chicagoDate(), 7 * booked + 3), pickup_when: 'morning', return_when: 'after' });
  const key = made.row && made.row.request_key;
  if (!key) throw new Error(`setup: no request for ${name} (${made.status}) ${(made.text.match(/id="err-[^>]*>[^<]*/g) || []).join(' ')}`);
  for (let i = 1; i < n; i += 1) await addId(key, i === 1 ? PNG : JPG(10 + i), i === 1 ? 'image/png' : 'image/jpeg');
  const have = keysOf(await row(key));
  if (have.length !== n || !have.every((o) => env.idObjects.has(o))) throw new Error(`setup: ${name} has ${have.length} of ${n} IDs`);
  return { key, ids: have };
}

// ---- 1. What the card shows ------------------------------------------------------------------
const solo = await customer('Sol Sample', 1);
let c = await card(solo.key);
must(!/data-id-list/.test(c) && /data-help="card.idDelete"[^>]*>Delete this ID</.test(c) && !/delete-one/.test(c), 'one ID: the card changed (it keeps the single Delete this ID)');

const mo = await customer('Mo Example', 3);
const other = await customer('Pat Sample', 2);
c = await card(mo.key);
must((c.match(/data-id-row=/g) || []).length === 3, 'three IDs: not three rows');
must((c.match(/action="\/admin\/requests\/id\/delete-one"/g) || []).length === 3, 'three IDs: not one Delete per ID');
for (const [i, o] of mo.ids.entries()) {
  const at = c.indexOf(`data-id-row="${i + 1}"`);
  const li = c.slice(at, c.indexOf('</li>', at));
  const kind = i === 1 ? 'PNG' : 'JPG';
  must(li.includes(`name="o" value="${o}"`) && li.includes(`o=${encodeURIComponent(o)}`), `row ${i + 1}: its Delete or Open is not for its own photo`);
  must(new RegExp(`Delete Mo Example&#39;s ID ${i + 1} \\(${kind} photo, added \\w{3}, \\w{3} \\d{1,2}, \\d{4}, \\d{1,2}:\\d\\d [AP]M\\) for good\\? The other IDs stay\\. It cannot be brought back\\.`).test(li), `row ${i + 1}: the confirm does not name the ID (number, type, date added): ${(li.match(/<strong>[^<]*/) || [''])[0]}`);
}
must(/data-help="card.idDeleteAll"[^>]*>Delete all IDs</.test(c) && /action="\/admin\/requests\/id\/delete"/.test(c), 'three IDs: Delete all IDs is gone');
const edit = (await get(`/admin/requests/edit?r=${rk(mo.key)}`)).text;
must((edit.match(/data-id-row=/g) || []).length === 3 && (edit.match(/name="from" value="edit"/g) || []).length >= 4 && /Delete all IDs/.test(edit) && /added \w{3}, /.test(edit), 'Edit page: it does not list each ID with its own Delete');
const shown = await get(`/admin/requests/id?r=${rk(mo.key)}&o=${encodeURIComponent(mo.ids[1])}`);
must(shown.status === 200 && shown.headers.get('Content-Type') === 'image/png' && /no-store/.test(shown.headers.get('Cache-Control')), 'Open ID 2: not that photo');
must((await get(`/admin/requests/id?r=${rk(mo.key)}&o=${encodeURIComponent(other.ids[0])}`)).status === 404, "Open: another customer's ID opened through this card");

// ---- 2. Refusals: nothing goes ----------------------------------------------------------------
const snapshot = async () => JSON.stringify([await row(mo.key), await row(other.key), [...env.idObjects.keys()].sort()]);
let before = await snapshot();
for (const [what, o] of [["another customer's ID", other.ids[0]], ['a guessed key', 'ids/00000000000000000000000000000000.jpg'], ['an empty key', '']]) {
  const res = await delOne(mo.key, o);
  must(/not on this card/.test(said(res)) && /Nothing else was deleted/.test(said(res)) && /[?&]e=/.test(res.location), `${what}: not refused in words (${said(res)})`);
  must(await snapshot() === before, `${what}: something was deleted or changed`);
}
const anon = await delOne(mo.key, mo.ids[0], {}, { auth: false });
must(!/deleted for good/.test(said(anon)) && await snapshot() === before, `not signed in: the ID was deleted (${anon.status} ${anon.location})`);

// ---- 3. Storage down, and a card that does not update ----------------------------------------
const bucket = env.IDS;
env.IDS = { ...bucket, delete: async () => { throw new Error('R2 is down'); } };
let res = await delOne(mo.key, mo.ids[2]);
must(said(res) === "Couldn't delete that ID, try again." && /[?&]e=/.test(res.location), `storage down: wrong words (${said(res)})`);
env.IDS = undefined;
res = await delOne(mo.key, mo.ids[2]);
must(said(res) === "Couldn't delete that ID, try again.", `no storage binding: wrong words (${said(res)})`);
env.IDS = bucket;
must(await snapshot() === before, 'storage down: the card or a file changed');

const prepare = db.prepare.bind(db);
db.prepare = (sql) => { if (/^UPDATE requests SET id_object = \?1, extra_ids/.test(sql)) throw new Error('D1 is down'); return prepare(sql); };
res = await delOne(mo.key, mo.ids[2]);
db.prepare = prepare;
must(said(res) === 'The photo is deleted, but the card did not update. Tap Delete this ID again.' && !env.idObjects.has(mo.ids[2]) && keysOf(await row(mo.key)).includes(mo.ids[2]), `card not updated: wrong state or words (${said(res)})`);
c = await card(mo.key);
must(/ID 3: JPG photo, the photo file is missing: delete it to clear it from the card/.test(c), 'card not updated: the card does not say the file is missing');
res = await delOne(mo.key, mo.ids[2]);
must(/deleted for good/.test(said(res)) && !keysOf(await row(mo.key)).includes(mo.ids[2]), `second tap: did not finish it (${said(res)})`);
let now = await row(mo.key);
must(JSON.stringify(keysOf(now)) === JSON.stringify(mo.ids.slice(0, 2)) && env.idObjects.has(mo.ids[0]) && env.idObjects.has(mo.ids[1]) && !now.id_deleted_at, 'delete one extra: more or less than that one went');
must(JSON.stringify(await row(other.key)) === JSON.stringify(JSON.parse(before)[1]) && other.ids.every((o) => env.idObjects.has(o)), "delete one extra: another customer's row or file changed");
const logged = await one("SELECT COUNT(*) AS n FROM request_events WHERE request_key = ?1 AND what = 'One ID photo deleted for good from private storage'", mo.key);
must(logged && logged.n === 1, `delete one: ${logged && logged.n} history lines, not 1`);

// ---- 4. Two taps, and two phones ---------------------------------------------------------------
// Each file delete waits for the other request's, so both have read the card before either writes it.
// Left to the machine's timing, one request can finish before the other reads, and nothing is raced.
const realDelete = env.IDS.delete;
const raced = async (a, b) => {
  let here = 0;
  let go;
  const both = new Promise((ok) => { go = ok; });
  env.IDS.delete = async (k) => { here += 1; if (here >= 2) go(); await Promise.race([both, new Promise((ok) => setTimeout(ok, 5000).unref())]); return realDelete(k); };
  const out = await Promise.all([a(), b()]);
  env.IDS.delete = realDelete;
  must(here === 2, `the race was not raced: ${here} of 2 requests reached the file delete together`);
  return out;
};
const tap = await customer('Tap Example', 3);
let two = await raced(() => delOne(tap.key, tap.ids[1]), () => delOne(tap.key, tap.ids[1]));
now = await row(tap.key);
must(JSON.stringify(keysOf(now)) === JSON.stringify([tap.ids[0], tap.ids[2]]) && env.idObjects.has(tap.ids[0]) && env.idObjects.has(tap.ids[2]), 'two taps on one ID: the wrong set is left');
must(two.filter((r) => /deleted for good/.test(said(r))).length === 1 && two.filter((r) => /may already be deleted/.test(said(r))).length === 1, `two taps: ${two.map(said).join(' | ')}`);
const pair = await customer('Pair Example', 3);
two = await raced(() => delOne(pair.key, pair.ids[1]), () => delOne(pair.key, pair.ids[2]));
now = await row(pair.key);
must(two.every((r) => /deleted for good/.test(said(r))), `two phones, two IDs: ${two.map(said).join(' | ')}`);
must(JSON.stringify(keysOf(now)) === JSON.stringify([pair.ids[0]]) && env.idObjects.has(pair.ids[0]), `two phones, two IDs: the card still names a deleted one (${keysOf(now).length} left)`);

// ---- 5. The first one, the last one, and the Drive photo ---------------------------------------
const up = await customer('Uma Example', 3);
await db.prepare("UPDATE requests SET id_ready_since = '2026-06-01', id_keep_until = '2026-09-01' WHERE request_key = ?1").bind(up.key).run();
const stale = await db.prepare('SELECT source, id_object FROM requests WHERE request_key = ?1').bind(up.key).first();
res = await delOne(up.key, up.ids[0], { from: 'edit' });
must(/\/admin\/requests\/edit\?r=.*&m=.*&at=id#id$/.test(res.location), `from the Edit page: did not return to it (${res.location})`);
now = await row(up.key);
must(now.id_object === up.ids[1] && now.id_type === 'image/png' && !env.idObjects.has(up.ids[0]), 'delete the first ID: the next did not move up with its type');
must(JSON.stringify(keysOf(now)) === JSON.stringify(up.ids.slice(1)) && !now.id_deleted_at, 'delete the first ID: the rest are not as they were');
must(now.id_ready_since === '2026-06-01' && now.id_keep_until === '2026-09-01', 'delete the first ID: the 90-day clock or Keep changed');
c = await card(up.key);
must((c.match(/data-id-row=/g) || []).length === 2 && /The other ID stays\./.test(c), 'two IDs left: the card does not show two rows');
// A caller holding the old row (the hourly cron) still takes the file that moved up.
await IA.deleteIdNow(env, up.key, stale, { who: 'test' });
now = await row(up.key);
must(up.ids.every((o) => !env.idObjects.has(o)) && now.id_deleted_at && !now.id_object && !now.extra_ids, 'delete all from an old copy of the row: a photo was left behind');

const ret = await customer('Rita Example', 2);
await delOne(ret.key, ret.ids[0]);
await db.prepare("UPDATE requests SET id_ready_since = '2026-01-01', id_keep_until = NULL, id_keep_forever = 0 WHERE request_key = ?1").bind(ret.key).run();
const all = (await (await mod('functions/_lib/requests.mjs')).loadRequests(env));
await db.prepare("UPDATE request_status SET status = 'paid' WHERE request_key = ?1").bind(ret.key).run();
const cron = all.find((r) => r.key === ret.key);
must(cron && cron.idObject === ret.ids[1] && IA.canAutoDelete(cron), 'retention: the moved-up ID is not one the 90-day delete sees');
await IA.deleteIdNow(env, ret.key, { source: cron.source, id_object: cron.idObject }, { auto: true });
must(!env.idObjects.has(ret.ids[1]) && (await row(ret.key)).id_deleted_at, 'retention: the moved-up ID was not deleted');

const last = await customer('Lena Example', 1);
res = await delOne(last.key, last.ids[0]);
now = await row(last.key);
must(/deleted for good/.test(said(res)) && now.id_deleted_at && !now.id_object && !now.extra_ids && !env.idObjects.has(last.ids[0]), 'the last ID: not the same end as delete-all');
res = await delOne(last.key, last.ids[0]);
must(/may already be deleted/.test(said(res)), `already gone: ${said(res)}`);

// An old Google Form request: the Drive photo is not ours to delete.
const drive = await customer('Dee Example', 2);
env.idObjects.delete(drive.ids[0]);
const raw = JSON.stringify({ headers: ['Timestamp', 'Email Address', 'Full Name', 'Photo ID'], row: ['10/1/2026 12:00:00', 'dee@example.com', 'Dee Example', 'https://drive.google.com/open?id=fake'] });
await db.prepare("UPDATE requests SET source = 'google_form', raw_row = ?2, id_object = NULL, id_file = 'https://drive.google.com/open?id=fake' WHERE request_key = ?1").bind(drive.key, raw).run();
c = await card(drive.key);
must((c.match(/data-id-row=/g) || []).length === 1 && /data-id-row="2"/.test(c) && /drive\.google\.com\/open\?id=fake/.test(c) && /Delete all IDs/.test(c), `Drive ID plus an added one: the added one has no Delete of its own, or the Drive link is gone (card ${c.length} chars, rows: ${(c.match(/data-id-row="\d"/g) || ['none']).join(' ')}, drive ${/drive\.google/.test(c)}, all ${/Delete all IDs/.test(c)})`);
res = await delOne(drive.key, drive.ids[1]);
now = await row(drive.key);
must(/deleted for good/.test(said(res)) && !env.idObjects.has(drive.ids[1]) && !now.extra_ids && now.id_file && !now.id_deleted_at, 'Drive ID plus an added one: deleting the added one marked the Drive photo gone');
// An old Drive link already marked deleted, then a new upload: deleting that upload ends it.
const again = await customer('Ada Example', 1);
await db.prepare("UPDATE requests SET id_file = 'https://drive.google.com/open?id=old' WHERE request_key = ?1").bind(again.key).run();
await delOne(again.key, again.ids[0]);
must((await row(again.key)).id_deleted_at, 'a new upload beside an old deleted Drive link: deleting it left the old link showing as on file');

// ---- 6. Delete all, and a date that cannot be read ---------------------------------------------
const head = env.IDS.head;
env.IDS.head = async () => { throw new Error('R2 is down'); };
const page = await get('/admin/');
must(page.status === 200 && /date added not known/.test(cardOf(page.text, other.key)), `storage cannot be read: the card page broke or made up a date (status ${page.status}, card ${cardOf(page.text, other.key).length} chars, rows: ${(cardOf(page.text, other.key).match(/ID \d: [^<]*/g) || ['none']).join(' | ')})`);
env.IDS.head = head;
await post('/admin/requests/id/delete', { r: rk(other.key) });
now = await row(other.key);
must(other.ids.every((o) => !env.idObjects.has(o)) && now.id_deleted_at && !now.id_object && !now.extra_ids, 'Delete all IDs: an ID was left');
must(keysOf(await row(mo.key)).every((o) => env.idObjects.has(o)) && env.idObjects.has(solo.ids[0]), 'Delete all IDs: it reached another customer');

// ---- 7. Delete all, a deleted card and the 90-day delete never claim what did not happen ----------
const NOPE = "Couldn't delete those IDs, try again.";
const fake = env.IDS;
const trueDelete = fake.delete;
const failOn = (...keys) => { fake.delete = async (k) => { if (!keys.length || keys.includes(k)) throw new Error('R2 is down'); return trueDelete(k); }; };
const heal = () => { env.IDS = fake; fake.delete = trueDelete; };
const delAll = (key) => post('/admin/requests/id/delete', { r: rk(key) });
const same = async (key, before) => JSON.stringify(await row(key)) === JSON.stringify(before);
const allThere = (ids) => ids.every((o) => env.idObjects.has(o));
const allGone = (ids) => ids.every((o) => !env.idObjects.has(o));
const deletedLines = async (key) => (await one("SELECT COUNT(*) AS n FROM request_events WHERE request_key = ?1 AND (what LIKE '%deleted%' OR what LIKE '%Deleted%')", key)).n;

for (const [how, breakIt] of [['not connected', () => { env.IDS = undefined; }], ['failing', () => failOn()]]) {
  for (const n of [3, 1]) {
    const x = await customer(`Nia${how === 'failing' ? 'f' : 'n'}${n} Sample`, n);
    const before = await row(x.key);
    breakIt();
    const res = await delAll(x.key);
    heal();
    must(res.status === 303 && /[?&]e=/.test(res.location) && said(res) === (n > 1 ? NOPE : "Couldn't delete that ID, try again."), `storage ${how}, ${n} ID: said "${said(res)}" (${res.status})`);
    must(await same(x.key, before) && allThere(x.ids) && !before.id_deleted_at, `storage ${how}, ${n} ID: the card or a photo changed`);
    must(await deletedLines(x.key) === 0, `storage ${how}, ${n} ID: the history says something was deleted`);
    const again = await delAll(x.key);
    now = await row(x.key);
    must(/deleted for good/.test(said(again)) && now.id_deleted_at && !keysOf(now).length && allGone(x.ids), `storage back, ${n} ID: the second tap did not finish`);
  }
}

// One file of three fails: the other two go, the card keeps the one that is left.
for (const stuck of [0, 1, 2]) {
  const x = await customer(`Lee${stuck} Sample`, 3);
  failOn(x.ids[stuck]);
  const res = await delAll(x.key);
  heal();
  now = await row(x.key);
  must(said(res) === NOPE, `ID ${stuck + 1} of 3 fails: said "${said(res)}"`);
  must(!now.id_deleted_at && JSON.stringify(keysOf(now)) === JSON.stringify([x.ids[stuck]]) && now.id_object === x.ids[stuck], `ID ${stuck + 1} of 3 fails: the card kept ${JSON.stringify(keysOf(now))}, deleted_at ${now.id_deleted_at}`);
  must(env.idObjects.has(x.ids[stuck]) && allGone(x.ids.filter((_, i) => i !== stuck)), `ID ${stuck + 1} of 3 fails: the wrong files are left`);
  must(/data-help="card.idDelete"[^>]*>Delete this ID</.test(await card(x.key)), `ID ${stuck + 1} of 3 fails: the card no longer offers to delete what is left`);
  await delAll(x.key);
  must((await row(x.key)).id_deleted_at && allGone(x.ids), `ID ${stuck + 1} of 3 fails: the next tap did not finish`);
}

// The photos go but the card does not save: it says so, and the next tap finishes.
{
  const x = await customer('Vic Carddown', 2);
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => { if (/UPDATE requests SET id_object/.test(sql)) throw new Error('D1 is down'); return prepare(sql); };
  const res = await delAll(x.key);
  db.prepare = prepare;
  must(/[?&]e=/.test(res.location) && /card did not update/.test(said(res)) && !(await row(x.key)).id_deleted_at, `card write fails: said "${said(res)}"`);
  await delAll(x.key);
  must((await row(x.key)).id_deleted_at && !keysOf(await row(x.key)).length, 'card write fails: the next tap did not finish');
}

// A new ID added while delete-all is running stays on the card: not marked deleted.
{
  const x = await customer('Ray Racer', 2);
  let added = false;
  fake.delete = async (k) => { if (!added) { added = true; await addId(x.key, JPG(99), 'image/jpeg'); } return trueDelete(k); };
  await delAll(x.key);
  heal();
  now = await row(x.key);
  must(added && !now.id_deleted_at && keysOf(now).length === 1 && !x.ids.includes(keysOf(now)[0]) && allThere(keysOf(now)) && allGone(x.ids), `an ID added during delete-all: card has ${JSON.stringify(keysOf(now))}, deleted_at ${now.id_deleted_at}`);
}

// An old Google Form request with only a Drive link has nothing stored: "I deleted it" still works.
{
  const x = await customer('Gil Drive', 1);
  await db.prepare("UPDATE requests SET source = 'google_form', raw_row = ?2, id_object = NULL, id_file = 'https://drive.google.com/open?id=fake' WHERE request_key = ?1").bind(x.key, raw).run();
  env.IDS = undefined;
  const res = await delAll(x.key);
  heal();
  must(/removed from the card/.test(said(res)) && (await row(x.key)).id_deleted_at, `Drive-only card with no storage: said "${said(res)}"`);
}

// Deleting a card takes its IDs: if they do not go, the card stays.
const gone = async (key) => Boolean((await one('SELECT deleted_at FROM requests WHERE request_key = ?1', key)).deleted_at);
const putAway = async (name, n = 2) => { const x = await customer(name, n); await post('/admin/requests/archive', { r: rk(x.key) }); return x; };
for (const [how, breakIt] of [['not connected', () => { env.IDS = undefined; }], ['failing', () => failOn()]]) {
  const x = await putAway(`Cam${how === 'failing' ? 'f' : 'n'} Sample`);
  const before = await row(x.key);
  breakIt();
  const res = await post('/admin/requests/delete', { r: rk(x.key), confirm: 'yes' });
  heal();
  must(/[?&]e=/.test(res.location) && said(res) === 'The card was not deleted: an ID photo is still on it. Try again.', `delete card, storage ${how}: said "${said(res)}"`);
  must(!(await gone(x.key)) && await same(x.key, before) && allThere(x.ids), `delete card, storage ${how}: the card or an ID went`);
  await post('/admin/requests/delete', { r: rk(x.key), confirm: 'yes' });
  must(await gone(x.key) && allGone(x.ids), `delete card, storage back: it did not finish`);
}
{
  const stuck = await putAway('Sam Stuck');
  const fine = await putAway('Fay Fine');
  const n = Number(((await get('/admin/?pa=1')).text.match(/data-delete-all="putaway"[^>]*>[\s\S]*?Delete all (\d+) put-away card/) || [])[1]);
  failOn(stuck.ids[0]);
  const res = await post('/admin/requests/delete-all', { group: 'putaway', n: String(n), confirm: 'yes' });
  heal();
  must(n >= 2 && /[?&]e=/.test(res.location) && said(res) === `Deleted ${n - 1}. Kept 1 with an ID photo still on the card. Try again.`, `Delete all cards with one stuck: said "${said(res)}" of ${n}`);
  must(!(await gone(stuck.key)) && env.idObjects.has(stuck.ids[0]) && !(await row(stuck.key)).id_deleted_at, 'Delete all cards: the stuck card or its ID went');
  must(await gone(fine.key) && allGone(fine.ids), 'Delete all cards: one stuck card stopped the others');
}

// ---- 8. A photo added while a card is being deleted ------------------------------------------
{
  const delCard = (key) => post('/admin/requests/delete', { r: rk(key), confirm: 'yes' });
  const stored = () => JSON.stringify([...env.idObjects.keys()].sort());
  const during = (method, act) => { env.IDS = { ...bucket, [method]: async (...a) => { env.IDS = bucket; await act(); return bucket[method](...a); } }; };
  const realPrepare = env.DB.prepare;
  const beforeSql = (start, act) => {
    env.DB.prepare = (sql) => {
      const st = realPrepare.call(env.DB, sql);
      if (!sql.startsWith(start)) return st;
      env.DB.prepare = realPrepare;
      return { bind: (...a) => ({ run: async () => { await act(); return st.bind(...a).run(); } }) };
    };
  };
  const refused = 'The card was not deleted: an ID photo is still on it. Try again.';

  const x = await putAway('Odie Upload', 1);
  during('delete', () => addId(x.key, JPG(61), 'image/jpeg'));
  let res = await delCard(x.key);
  heal();
  let left = keysOf(await row(x.key));
  must(said(res) === refused && !(await gone(x.key)) && left.length === 1 && left[0] !== x.ids[0] && allThere(left) && allGone(x.ids), `photo added while the card was deleting: said "${said(res)}", card gone ${await gone(x.key)}, names ${left.length}`);
  res = await delCard(x.key);
  must(await gone(x.key) && allGone(left), 'photo added while the card was deleting: the second delete did not finish');

  const y = await putAway('Dov Drive', 1);
  env.idObjects.delete(y.ids[0]);
  await db.prepare("UPDATE requests SET source = 'google_form', raw_row = ?2, id_object = NULL, id_file = 'https://drive.google.com/open?id=fake' WHERE request_key = ?1").bind(y.key, raw).run();
  beforeSql('UPDATE requests SET id_object = ?1, extra_ids = ?2', () => addId(y.key, JPG(62), 'image/jpeg'));
  res = await delCard(y.key);
  env.DB.prepare = realPrepare;
  left = keysOf(await row(y.key));
  must(said(res) === refused && !(await gone(y.key)) && left.length === 1 && allThere(left), `Drive card, photo added mid-delete: said "${said(res)}", card gone ${await gone(y.key)}, names ${left.length}`);
  await delCard(y.key);
  must(await gone(y.key) && allGone(left), 'Drive card: the second delete did not finish');

  const z = await putAway('Wes Window', 1);
  beforeSql("UPDATE requests SET deleted_at", () => addId(z.key, JPG(63), 'image/jpeg'));
  res = await delCard(z.key);
  env.DB.prepare = realPrepare;
  left = keysOf(await row(z.key));
  must(said(res) === refused && !(await gone(z.key)) && left.length === 1 && allThere(left), `photo added just before the card was hidden: said "${said(res)}", card gone ${await gone(z.key)}`);

  const all = await putAway('Ali Allcards', 1);
  const n = Number(((await get('/admin/?pa=1')).text.match(/data-delete-all="putaway"[^>]*>[\s\S]*?Delete all (\d+) put-away card/) || [])[1]);
  env.IDS = { ...bucket, delete: async (k) => { if (k === all.ids[0]) { env.IDS = bucket; await addId(all.key, JPG(64), 'image/jpeg'); } return bucket.delete(k); } };
  res = await post('/admin/requests/delete-all', { group: 'putaway', n: String(n), confirm: 'yes' });
  heal();
  must(/Kept [1-9]\d* with an ID photo still on the card/.test(said(res)) && !(await gone(all.key)) && keysOf(await row(all.key)).length === 1, `Delete all cards, photo added mid-delete: said "${said(res)}"`);

  // The other order: the upload read the card first, and the card was deleted before it wrote.
  const late = await putAway('Lou Late', 1);
  const had = stored();
  during('put', () => delCard(late.key));
  res = await addId(late.key, JPG(65), 'image/jpeg');
  heal();
  must(await gone(late.key) && !keysOf(await row(late.key)).length, 'upload landing after the card was deleted: the card names it');
  const extraFiles = JSON.parse(stored()).filter((k) => !JSON.parse(had).includes(k));
  const named = JSON.stringify((await s.all('SELECT id_object, extra_ids FROM requests')));
  must(/not added/.test(said(res)) && /[?&]e=/.test(res.location) && extraFiles.length === 1 && !named.includes(extraFiles[0]), `upload landing after the card was deleted: said "${said(res)}", or a row names its photo (the orphan sweep could not delete it)`);
  const then = stored();
  res = await addId(late.key, JPG(66), 'image/jpeg');
  must(said(res) === 'That request was not found.' && stored() === then && !keysOf(await row(late.key)).length, `upload to a deleted card: said "${said(res)}"`);

  // Same order on a card whose ID is already gone: deleting it changes nothing but the hide itself.
  const bare = await putAway('Nia Noid', 1);
  await delAll(bare.key);
  during('put', () => delCard(bare.key));
  res = await addId(bare.key, JPG(68), 'image/jpeg');
  heal();
  must(await gone(bare.key) && !keysOf(await row(bare.key)).length && /not added/.test(said(res)), `upload landing after a card with no ID was deleted: said "${said(res)}", card names ${keysOf(await row(bare.key)).length}`);

  // An upload that read the card before "Delete all IDs" finished lands as a first photo, not on a card marked deleted.
  const m = await customer('Mia Midway', 1);
  during('put', () => delAll(m.key));
  res = await addId(m.key, JPG(67), 'image/jpeg');
  heal();
  const after = await row(m.key);
  must(said(res) === 'ID photo added ✓' && !after.id_deleted_at && keysOf(after).length === 1 && allThere(keysOf(after)) && allGone(m.ids), `upload landing after Delete all IDs: said "${said(res)}", card ${JSON.stringify([after.id_deleted_at, keysOf(after).length])}`);

  const kept = await one("SELECT COUNT(*) AS n FROM requests WHERE deleted_at IS NOT NULL AND (id_object IS NOT NULL OR COALESCE(extra_ids, '[]') <> '[]')");
  must(kept.n === 0, `${kept.n} deleted card(s) still name a stored ID`);
}

// The hourly 90-day delete.
{
  const due = async (name, n) => {
    const x = await customer(name, n);
    await post('/admin/requests/cancel', { r: rk(x.key) });
    await db.prepare('UPDATE requests SET id_ready_since = ?2 WHERE request_key = ?1').bind(x.key, '2000-01-01 00:00:00').run();
    return x;
  };
  const a = await due('Ann Due', 2);
  const b = await due('Bo Due', 1);
  const before = [await row(a.key), await row(b.key)];
  for (const [how, breakIt] of [['not connected', () => { env.IDS = undefined; }], ['failing', () => failOn()]]) {
    breakIt();
    const run = await IA.autoDeleteIds(env);
    heal();
    must(run.ok === false && !run.deleted, `cron, storage ${how}: reported ${JSON.stringify(run)}`);
    must(await same(a.key, before[0]) && await same(b.key, before[1]) && allThere([...a.ids, ...b.ids]), `cron, storage ${how}: a card or photo changed`);
  }
  failOn(a.ids[0]);
  let run = await IA.autoDeleteIds(env);
  heal();
  now = await row(a.key);
  must(run.ok === false && run.failed === 1 && run.deleted === 1, `cron, one card stuck: reported ${JSON.stringify(run)}`);
  must(!now.id_deleted_at && JSON.stringify(keysOf(now)) === JSON.stringify([a.ids[0]]) && now.id_ready_since === before[0].id_ready_since && env.idObjects.has(a.ids[0]), 'cron, one file stuck: the card did not keep it, or it is no longer due');
  must((await row(b.key)).id_deleted_at && allGone(b.ids), 'cron: one stuck card stopped the next one');
  run = await IA.autoDeleteIds(env);
  const done = await one('SELECT id_deleted_at, id_deleted_auto FROM requests WHERE request_key = ?1', a.key);
  must(run.ok === true && run.deleted === 1 && run.failed === 0 && done.id_deleted_at && done.id_deleted_auto === 1 && allGone(a.ids), `cron, next hour: did not retry (${JSON.stringify(run)})`);
}

if (checks < 80) errors.push(`Rule 0: only ${checks} checks ran`);
if (errors.length) { console.error(`validate_admin_id_delete_one FAILED (${errors.length}):\n- ${errors.join('\n- ')}`); process.exit(1); }
console.log(`validate_admin_id_delete_one OK (${checks} checks)`);
