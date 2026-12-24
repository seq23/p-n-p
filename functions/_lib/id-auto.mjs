// IDs delete themselves 90 days after they are ready (owner decision and approved mock-up
// "ID Auto Delete", 20 Oct 2026; docs/admin-console.md "IDs ready to delete"; migration 0022).
//
//   Ready     an ID still on file and the job paid in full (for a rental, the games back), or the
//             job cancelled (void). readyToDeleteId is the ONE test: the main page's list, the
//             clock and the hourly delete all read it.
//   Clock     requests.id_ready_since is set the first time an ID is seen ready (the hourly cron or
//             the main page) and cleared by the cron if it stops being ready (a payment undone, a
//             job un-cancelled). IDs already ready when this went live started on that day, so
//             nothing was deleted at switch-on.
//   Delete    deleteDay = the Memphis day 90 days after id_ready_since, or id_keep_until if later;
//             never with id_keep_forever. The pnp-mailer hourly cron (autoDeleteIds) deletes each
//             website-form ID on or after its day through deleteIdNow, the same code path as the
//             manual "Delete now" (R2 object deleted, id_deleted_at set, id_object NULL, logged).
//   Drive     Google-form IDs (source 'google_form', a Drive copy) are NEVER deleted by the cron:
//             the site cannot reach her Drive, so the row says so and offers "I deleted it".
//   Heads-up  the 7 AM to-do email lists, in its last box, every ID that deletes itself within 7
//             days (idsDueSoon), with "Keep it longer" (a confirm screen) and "Open card".
import { loadRequestsFromDb, idOnFile, logEvent } from './requests.mjs';
import { balances } from './ledger.mjs';
import { loadReturns, addDays } from './calendar.mjs';
import { chicagoDate, dayWords } from './reminders.mjs';

export const ID_AUTO_DAYS = 90;
export const ID_WARN_DAYS = 7;
export const AUTO_EVENT = 'ID photo deleted for good automatically (90 days after it was ready)';
export const AUTO_WHO = 'automatic (hourly job)';
export const DRIVE_WORDS = "📁 This one is in your Google Drive ID folder. It can't delete itself.";
export const EMAIL_TITLE = '🪪 IDs that delete themselves this week';
export const EMAIL_FOOT = "Nothing to do if that's fine. It happens by itself.";
// "Keep this ID longer" choices (the approved mock-up, frame 2), in order.
export const KEEP_CHOICES = [['30', 'Keep 30 more days'], ['90', 'Keep 90 more days'], ['forever', 'Keep until I delete it myself']];

// The ONE "ready to delete" test: paid in full and, for a rental, the games back; or cancelled.
export function readyToDeleteId(r, st, inv, ret) {
  const bal = inv && inv.balance;
  if ((st && st.status === 'void') || (bal && bal.void)) return true;
  const paidFull = bal ? (bal.total > 0 && bal.remaining === 0) : Boolean(st && st.status === 'paid');
  if (!paidFull) return false;
  return r.wantsRentals ? Boolean(ret && ret.returned_at) : true;
}

// A website-form (or phone-added) ID lives in the private R2 bucket and can delete itself.
export const canAutoDelete = (r) => r.source !== 'google_form';
const sqlNow = (now) => new Date(now).toISOString().slice(0, 19).replace('T', ' ');
const memphisDayOf = (utc) => chicagoDate(new Date(`${String(utc).replace(' ', 'T')}Z`));
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

// The day it deletes itself (Memphis YYYY-MM-DD), or '' when it never does (Drive, kept forever).
// An ID not clocked yet (ready, the cron has not run since) reads as ready today.
export function deleteDay(r, today) {
  if (!canAutoDelete(r) || r.idKeepForever) return '';
  const base = addDays(r.idReadySince ? memphisDayOf(r.idReadySince) : today, ID_AUTO_DAYS);
  return r.idKeepUntil && r.idKeepUntil > base ? r.idKeepUntil : base;
}

// What one row of "IDs ready to delete" says (the approved mock-up, frames 1 and 6).
export function idRowState(r, today) {
  if (!canAutoDelete(r)) return { kind: 'drive', words: DRIVE_WORDS };
  if (r.idKeepForever) return { kind: 'forever', words: '🔒 Kept until you delete it yourself' };
  const day = deleteDay(r, today);
  const days = Math.max(0, daysBetween(today, day));
  const base = addDays(r.idReadySince ? memphisDayOf(r.idReadySince) : today, ID_AUTO_DAYS);
  if (r.idKeepUntil && r.idKeepUntil > base) return { kind: 'kept', day, days, words: `🔒 Kept until ${dayWords(day)}, then deletes itself` };
  const inWords = days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`;
  const soon = days <= ID_WARN_DAYS;
  return { kind: 'due', day, days, soon, words: `${soon ? '⏳ ' : ''}Deletes itself on ${dayWords(day)} (${inWords})` };
}

// Every request whose ID is ready to delete, from D1 (or from requests the caller already loaded).
export async function readyIds(db, requests = null) {
  const [reqs, bals, returns, { results: stRows }] = await Promise.all([
    requests ? Promise.resolve(requests) : loadRequestsFromDb(db), balances(db), loadReturns(db), db.prepare('SELECT * FROM request_status').all()]);
  const st = Object.fromEntries((stRows || []).map((s) => [s.request_key, s]));
  const ready = reqs.filter((r) => idOnFile(r) && readyToDeleteId(r, st[r.key], st[r.key] && st[r.key].invoice_id && bals[st[r.key].invoice_id] ? { balance: bals[st[r.key].invoice_id] } : null, returns[r.key]));
  return { all: reqs, ready };
}

// Start the clock on every ready website-form ID that has none. clear: also stop the clock on any
// ID still on file that is no longer ready (only the cron clears; it reads every request first).
export async function syncClock(db, { all, ready }, { now = Date.now(), clear = false } = {}) {
  const at = sqlNow(now);
  const readyKeys = new Set(ready.map((r) => r.key));
  let started = 0; let cleared = 0;
  for (const r of ready) {
    if (!canAutoDelete(r) || r.idReadySince) continue;
    const res = await db.prepare('UPDATE requests SET id_ready_since = ?1 WHERE request_key = ?2 AND id_ready_since IS NULL AND id_deleted_at IS NULL').bind(at, r.key).run();
    if (res && res.meta && res.meta.changes) { started += 1; r.idReadySince = at; }
  }
  if (clear) {
    for (const r of all) {
      if (!r.idReadySince || readyKeys.has(r.key) || r.idDeletedAt) continue;
      const res = await db.prepare('UPDATE requests SET id_ready_since = NULL WHERE request_key = ?1 AND id_deleted_at IS NULL').bind(r.key).run();
      if (res && res.meta && res.meta.changes) { cleared += 1; r.idReadySince = ''; }
    }
  }
  return { started, cleared };
}

// Every photo of one card's ID: the first plus any extra IDs (owner, 6 Dec 2026), read here so no caller can miss them.
// The first is read again here too: deleting one ID alone moves the next into first place, so a caller's copy can be old.
async function idObjects(env, key, row) {
  const ex = await env.DB.prepare('SELECT id_object, extra_ids FROM requests WHERE request_key = ?1').bind(key).first();
  return [...new Set([row.id_object, ex && ex.id_object, ...asList(ex && ex.extra_ids).map((x) => x && x.o)].filter(Boolean))];
}

// ---- One ID at a time (owner, 23 Dec 2026: "finish everythign") -------------------------------
// A card's IDs: photos in our private storage, plus (old Google Form requests) a Drive link the site cannot delete.
export const storedIds = (r) => [r.idObject, ...(r.extraIds || []).map((x) => x && x.o)].filter(Boolean);
export const manyIds = (r) => !r.idDeletedAt && storedIds(r).length + (!r.idObject && r.idFile ? 1 : 0) > 1;

// When each stored ID was added is the file's own upload time (there is no date column per ID), read only
// for cards with more than one. A time, null when the file is not there, '' when storage could not be read.
export async function withIdDates(env, requests) {
  for (const r of requests.filter(manyIds)) {
    r.idAdded = {};
    for (const o of storedIds(r)) {
      try {
        const head = await env.IDS.head(o);
        r.idAdded[o] = head ? new Date(head.uploaded).toISOString().slice(0, 19).replace('T', ' ') : null;
      } catch (e) { console.error(`ID_DATE_UNREAD: ${String((e && e.message) || e).slice(0, 160)}`); r.idAdded[o] = ''; }
    }
  }
  return requests;
}

// Delete ONE stored ID by its own storage key, never its place in the list. The file goes first: if that
// fails nothing changed; if the card then fails to update, the key is still on it and a second tap finishes.
// The card is written only if it still reads as it did (two taps, two phones), else read again.
// -> 'deleted' | 'not-on-card' | 'file-failed' | 'card-failed'
export async function deleteOneIdNow(env, key, object, { who = '', now = Date.now() } = {}) {
  const row = await readCard(env, key);
  if (!object || !onCard(row, object)) return 'not-on-card';
  if (!env.IDS) return 'file-failed';
  try { await env.IDS.delete(object); } catch (e) { console.error(`ID_DELETE_FAILED: ${String((e && e.message) || e).slice(0, 160)}`); return 'file-failed'; }
  const state = await takeOffCard(env, key, [object], { row, now });
  if (state === 'deleted') await logAfter(env, key, 'One ID photo deleted for good from private storage', who);
  return state;
}

const readCard = (env, key) => env.DB.prepare('SELECT id_object, id_file, id_deleted_at, extra_ids FROM requests WHERE request_key = ?1').bind(key).first();
const onCard = (row, o) => Boolean(row && !row.id_deleted_at && (row.id_object === o || asList(row.extra_ids).some((x) => x && x.o === o)));
// The files are gone by now, so a log that cannot be written is said in the Worker log, not to her.
const logAfter = async (env, key, what, who) => { try { await logEvent(env.DB, key, what, who); } catch (e) { console.error(`ID_DELETE_UNLOGGED: ${String((e && e.message) || e).slice(0, 160)}`); } };

// Take files that are already deleted off the card: the ONE place a card is marked deleted. The card
// is written only if it still reads as it did (a new upload or a second tap in between is read again,
// never overwritten), and it says "ID deleted" only when nothing is left on it. `all` (delete-all and
// the cron) ends a Google Form Drive link too; one ID alone leaves it showing.
// -> 'deleted' | 'not-on-card' | 'card-failed'
async function takeOffCard(env, key, gone, { row = null, all = false, auto = false, now = Date.now() } = {}) {
  try {
    for (let tries = 0; tries < 4; tries += 1) {
      const card = (tries === 0 && row) || await readCard(env, key);
      if (!card || card.id_deleted_at || (!all && !gone.some((o) => onCard(card, o)))) return 'not-on-card';
      const extras = asList(card.extra_ids).filter((x) => x && x.o && !gone.includes(x.o));
      let first = card.id_object;
      let type = null;
      // The first one went: the next moves up, so the card, the 90-day clock and the orphan sweep still see it.
      const promoted = Boolean(first) && gone.includes(first);
      if (promoted) { const next = extras.shift(); first = next ? next.o : null; type = next ? next.t : null; }
      const last = !first && !extras.length && (all || !(!card.id_object && card.id_file));
      const done = await env.DB.prepare(`UPDATE requests SET id_object = ?1, extra_ids = ?2, id_type = CASE WHEN ?3 = 1 THEN ?4 ELSE id_type END, id_size = CASE WHEN ?3 = 1 THEN NULL ELSE id_size END,
        id_deleted_at = ?5, id_deleted_auto = ?6 WHERE request_key = ?7 AND id_object IS ?8 AND extra_ids IS ?9 AND id_deleted_at IS NULL`)
        .bind(first, extras.length ? JSON.stringify(extras) : null, promoted ? 1 : 0, type, last ? sqlNow(now) : null, last && auto ? 1 : 0, key, card.id_object, card.extra_ids).run();
      if (done.meta.changes) return 'deleted';
    }
  } catch (e) { console.error(`ID_DELETE_CARD_FAILED: ${String((e && e.message) || e).slice(0, 160)}`); }
  return 'card-failed';
}

// Delete a card's IDs for good: the ONE code path for "Delete now" / "Delete all IDs", a deleted card
// and the cron. Storage not connected or failing never marks an ID deleted: a photo that did not go
// stays on the card (the ones that did go come off it), so the next tap or hourly run tries it again.
// -> 'deleted' | 'file-failed' | 'card-failed'
export async function deleteIdNow(env, key, row, { auto = false, who = '', now = Date.now() } = {}) {
  const objects = await idObjects(env, key, row);
  if (objects.length && !env.IDS) { console.error('ID_DELETE_FAILED: storage is not connected'); return 'file-failed'; }
  const gone = [];
  for (const o of objects) {
    try { await env.IDS.delete(o); gone.push(o); } catch (e) { console.error(`ID_DELETE_FAILED: ${String((e && e.message) || e).slice(0, 160)}`); }
  }
  if (gone.length < objects.length) {
    if (gone.length && await takeOffCard(env, key, gone, { now }) === 'deleted') await logAfter(env, key, 'Some ID photos deleted for good; one could not be deleted and stays on the card', who || (auto ? AUTO_WHO : ''));
    return 'file-failed';
  }
  const state = await takeOffCard(env, key, gone, { all: true, auto, now });
  // Gone from the card already (two taps): the end she asked for.
  if (state === 'not-on-card') return 'deleted';
  if (state !== 'deleted') return state;
  const what = auto ? AUTO_EVENT
    : (row.source !== 'google_form' ? 'ID photo deleted for good from private storage' : 'ID marked deleted (the Drive copy is deleted by hand from the ID folder)');
  await logAfter(env, key, what, who || (auto ? AUTO_WHO : ''));
  return 'deleted';
}

// Orphan photos (owner, 9 Dec 2026): the website form and /admin store a photo BEFORE the row that
// points at it, so a save that fails after the upload leaves an ID (or inspiration) photo that no
// request names. Every hourly run deletes each such photo once it is over ORPHAN_AGE_MS old (an
// upload still being saved is never touched). Only the two photo folders are read (ids/, inspo/;
// outreach mail in the same bucket is never listed). A photo is kept while ANY request row names it,
// deleted cards included. Safety stops, nothing deleted: no list on the binding, the requests read
// failing or empty, or more than half of the photos looking orphaned (a broken read, not orphans).
export const ORPHAN_AGE_MS = 3600000;
export const ORPHAN_PREFIXES = ['ids/', 'inspo/'];
const asList = (json) => { try { const v = JSON.parse(json || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
export async function sweepOrphanPhotos(env, { now = Date.now(), dryRun = false } = {}) {
  if (!env.IDS || typeof env.IDS.list !== 'function') return { ok: false, skipped: 'no IDS list: nothing swept' };
  const { results: rows = [] } = await env.DB.prepare('SELECT id_object, extra_ids, inspo_objects FROM requests').all();
  if (!rows.length) return { ok: false, skipped: 'no requests read: nothing swept' };
  const named = new Set();
  for (const r of rows) {
    if (r.id_object) named.add(String(r.id_object));
    for (const x of asList(r.extra_ids)) if (x && x.o) named.add(String(x.o));
    for (const k of asList(r.inspo_objects)) if (k) named.add(String(k));
  }
  let listed = 0; const orphans = [];
  for (const prefix of ORPHAN_PREFIXES) {
    let cursor;
    do {
      const page = await env.IDS.list({ prefix, cursor, limit: 1000 });
      for (const o of page.objects || []) {
        listed += 1;
        const at = o.uploaded instanceof Date ? o.uploaded.getTime() : Date.parse(o.uploaded);
        if (!named.has(o.key) && Number.isFinite(at) && now - at > ORPHAN_AGE_MS) orphans.push(o.key);
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  if (orphans.length > 10 && orphans.length * 2 > listed) return { ok: false, skipped: `ORPHAN_SWEEP_REFUSED: ${orphans.length} of ${listed} photos look orphaned (a broken read?): nothing swept`, listed, orphans: orphans.length };
  if (!dryRun) for (const k of orphans) await env.IDS.delete(k);
  return { ok: true, listed, orphans: orphans.length, deleted: dryRun ? 0 : orphans.length };
}

// The hourly cron (workers/pnp-mailer): clock every ready ID, then delete the ones whose day came,
// then sweep orphan photos.
export async function autoDeleteIds(env, { now = Date.now(), dryRun = false } = {}) {
  if (!env.IDS) return { ok: false, skipped: 'no IDS binding: nothing deleted' };
  const today = chicagoDate(new Date(now));
  const set = await readyIds(env.DB);
  const clock = dryRun ? { started: 0, cleared: 0 } : await syncClock(env.DB, set, { now, clear: true });
  const due = set.ready.filter((r) => canAutoDelete(r) && r.idObject && !r.idDeletedAt && r.idReadySince && deleteDay(r, today) && deleteDay(r, today) <= today);
  const sweep = async (dry) => { try { return await sweepOrphanPhotos(env, { now, dryRun: dry }); } catch (e) { return { ok: false, error: `ORPHAN_SWEEP_FAILED: ${String((e && e.message) || e).slice(0, 160)}` }; } };
  if (dryRun) return { ok: true, dryRun: true, ready: set.ready.length, wouldDelete: due.length, orphans: await sweep(true) };
  // One card that will not delete never stops the others; it stays due, so the next hour tries it again.
  let failed = 0;
  for (const r of due) {
    try { if (await deleteIdNow(env, r.key, { source: r.source, id_object: r.idObject }, { auto: true, now }) !== 'deleted') failed += 1; }
    catch (e) { failed += 1; console.error(`ID_DELETE_FAILED: ${String((e && e.message) || e).slice(0, 160)}`); }
  }
  return { ok: !failed, ready: set.ready.length, clockStarted: clock.started, clockCleared: clock.cleared, deleted: due.length - failed, failed, orphans: await sweep(false) };
}

// "Keep this ID longer": 30 or 90 more days from the day it would delete itself (or today, if
// that is later), or until she deletes it herself. Returns the words for the flash.
export async function keepLonger(db, r, how, { now = Date.now() } = {}) {
  const today = chicagoDate(new Date(now));
  if (how === 'forever') {
    await db.prepare('UPDATE requests SET id_keep_forever = 1 WHERE request_key = ?1').bind(r.key).run();
    await logEvent(db, r.key, 'ID kept until Valerie deletes it herself', 'Valerie');
    return 'Kept ✓ It stays until you delete it yourself.';
  }
  const n = how === '90' ? 90 : 30;
  const from = deleteDay({ ...r, idKeepForever: false }, today);
  const until = addDays(from > today ? from : today, n);
  await db.prepare('UPDATE requests SET id_keep_until = ?1, id_keep_forever = 0 WHERE request_key = ?2').bind(until, r.key).run();
  await logEvent(db, r.key, `ID kept ${n} more days (deletes itself on ${dayWords(until)})`, 'Valerie');
  return `Kept ✓ It now deletes itself on ${dayWords(until)}.`;
}

// The 7 AM email's last box: website-form IDs that delete themselves within 7 days, soonest first.
export async function idsDueSoon(db, today) {
  const { ready } = await readyIds(db);
  return ready.filter((r) => canAutoDelete(r) && r.idObject && !r.isTest)
    .map((r) => ({ r, day: deleteDay(r, today) }))
    .filter((x) => x.day && daysBetween(today, x.day) <= ID_WARN_DAYS)
    .sort((a, b) => a.day.localeCompare(b.day));
}
