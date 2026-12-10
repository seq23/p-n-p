#!/usr/bin/env node
/**
 * Orphan ID photos are swept (owner, 9 Dec 2026: a photo saved but the request did not, so a
 * customer's ID sat in storage with no card pointing at it). Over a fresh local database and an
 * in-memory bucket that lists like R2 (never production). Fails when:
 *  1. a website request whose save fails after the upload leaves its ID photo, and the hourly
 *     ID deleter (autoDeleteIds) does not delete it once it is over an hour old;
 *  2. the sweep deletes a photo any request names (its ID, an extra ID, an inspiration photo, a
 *     deleted card's), one under an hour old (still being saved), or anything outside ids/ and
 *     inspo/ (the outreach mail in the same bucket);
 *  3. it misses an orphan on a second list page;
 *  4. a failed or empty requests read, or a read where most photos look orphaned, deletes anything.
 */
import { session } from './lib/admin_scenario.mjs';
import { mod, makeDb, makeEnv } from './lib/admin_harness.mjs';

let checks = 0;
const fails = [];
const must = (ok, msg) => { checks += 1; if (!ok) fails.push(msg); };
const IA = await mod('functions/_lib/id-auto.mjs');
const F = await mod('functions/_lib/request-form.mjs');
const HOUR = 3600000;

// An R2-like bucket: list({prefix, cursor, limit}) pages, objects carry `uploaded`.
function bucket(clock) {
  const m = new Map();
  return {
    m,
    put: async (key, bytes) => { m.set(key, { bytes, uploaded: new Date(clock.now) }); },
    get: async (key) => (m.has(key) ? { body: m.get(key).bytes } : null),
    delete: async (key) => { m.delete(key); },
    list: async ({ prefix = '', cursor, limit = 1000 } = {}) => {
      const keys = [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const page = keys.slice(start, start + Math.min(limit, 2)); // 2 a page: proves the cursor is followed
      const next = start + page.length;
      return { objects: page.map((key) => ({ key, uploaded: m.get(key).uploaded })), truncated: next < keys.length, cursor: next < keys.length ? String(next) : undefined };
    },
  };
}
const put = (b, key, at) => b.m.set(key, { bytes: new Uint8Array([1]), uploaded: new Date(at) });

// ---- 1. The real path: the save fails after the upload -----------------------------------------
{
  const clock = { now: Date.now() };
  const s = await session();
  s.env.IDS = bucket(clock);
  await s.db.prepare("INSERT INTO requests (request_key, source, submitted_at, services, name, email, phone, answers, id_object) VALUES ('k-keep', 'site', '2026-12-01 10:00:00', '[\"porch\"]', 'Kept Person', 'kept@example.com', '9015550100', '[]', 'ids/kept.jpg')").run();
  put(s.env.IDS, 'ids/kept.jpg', clock.now - 5 * HOUR);
  const plus = (n) => { const d = new Date(`${F.chicagoToday()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const fd = new FormData();
  const fields = { ts: await s.RS.signTs(s.env, Date.now() - 10000), [F.HONEYPOT]: '', agree: 'yes', rules_version: F.RULES_VERSION, service: 'porch', porch_season: 'Fall / Halloween', porch_decor: 'not_sure',
    porch_address: '701 Magnolia Ln, Germantown, TN 38138', porch_size: 'A wide or wraparound porch', porch_steps: '4 or more', porch_features: 'Columns or railings', porch_takedown: 'not_sure', event_date: plus(14),
    location: 'Germantown', name: 'Orphan Case', phone: '(901) 555-2301', email: 'orphan@example.com', dob: '1984-07-19', heard: 'Instagram' };
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('id_photo', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9])], 'id.jpg', { type: 'image/jpeg' }));
  const realPrepare = s.db.prepare;
  s.db.prepare = (sql) => (/^\s*INSERT INTO requests/.test(sql) ? { bind: () => ({ run: async () => { throw new Error('TEST D1 outage'); } }) } : realPrepare(sql));
  const realErr = console.error; console.error = () => {};
  let res;
  try { res = await s.RS.handleRequestPage({ request: new Request('https://porchandparty901.com/request', { method: 'POST', body: fd, headers: { 'CF-Connecting-IP': '198.51.100.77' } }), env: s.env, params: {} }); } finally { s.db.prepare = realPrepare; console.error = realErr; }
  const left = [...s.env.IDS.m.keys()].filter((k) => k !== 'ids/kept.jpg' && k.startsWith('ids/'));
  must(res.status === 500 && left.length === 1, `the failed save did not leave exactly one orphan ID photo to sweep (status ${res.status}, ${left.length})`);
  const early = await IA.autoDeleteIds(s.env, { now: clock.now + 30 * 60000 });
  must(s.env.IDS.m.has(left[0]) && early.orphans && early.orphans.ok, `an orphan under an hour old was deleted, or the sweep did not run (${JSON.stringify(early.orphans)})`);
  const late = await IA.autoDeleteIds(s.env, { now: clock.now + HOUR + 60000 });
  must(!s.env.IDS.m.has(left[0]) && late.orphans && late.orphans.deleted === 1, `the hourly ID deleter did not delete the orphan after an hour (${JSON.stringify(late.orphans)})`);
  must(s.env.IDS.m.has('ids/kept.jpg'), "the sweep deleted a request's own ID photo");
}

// ---- 2 + 3. What is kept, what goes, every page ------------------------------------------------------
{
  const now = Date.now();
  const db = makeDb();
  const env = makeEnv(db);
  env.IDS = bucket({ now });
  db.raw.exec(`INSERT INTO requests (request_key, source, submitted_at, services, name, email, phone, answers, id_object, extra_ids, inspo_objects, deleted_at) VALUES
    ('a', 'site', '2026-12-01 10:00:00', '[]', 'A', 'a@example.com', '1', '[]', 'ids/a.jpg', '[{"o":"ids/a2.jpg","t":"image/jpeg"}]', '["inspo/a.jpg"]', NULL),
    ('b', 'site', '2026-12-01 10:00:00', '[]', 'B', 'b@example.com', '1', '[]', 'ids/b.png', NULL, NULL, '2026-12-05 10:00:00')`);
  const old = now - 3 * HOUR;
  for (const k of ['ids/a.jpg', 'ids/a2.jpg', 'inspo/a.jpg', 'ids/b.png', 'ids/z-orphan1.jpg', 'inspo/z-orphan2.jpg', 'outreach/raw/old.eml']) put(env.IDS, k, old);
  put(env.IDS, 'ids/z-new.jpg', now - 10 * 60000);
  const r = await IA.sweepOrphanPhotos(env, { now });
  const has = (k) => env.IDS.m.has(k);
  must(['ids/a.jpg', 'ids/a2.jpg', 'inspo/a.jpg', 'ids/b.png'].every(has), "the sweep deleted a photo a request names (ID, extra ID, inspiration or a deleted card's)");
  must(!has('ids/z-orphan1.jpg') && !has('inspo/z-orphan2.jpg') && r.deleted === 2, `the orphan ID and inspiration photos (one on a later list page) were not both deleted (${JSON.stringify(r)})`);
  must(has('ids/z-new.jpg'), 'a photo under an hour old (still being saved) was deleted');
  must(has('outreach/raw/old.eml'), 'the sweep touched something outside ids/ and inspo/');
  const dry = await IA.sweepOrphanPhotos(env, { now: now + 2 * HOUR, dryRun: true });
  must(dry.orphans === 1 && has('ids/z-new.jpg'), 'a dry run deleted something or did not count the orphan');
}

// ---- 4. Safety stops: nothing deleted when the read is not trustworthy -----------------------------------
{
  const now = Date.now();
  const empty = makeDb();
  const e1 = makeEnv(empty); e1.IDS = bucket({ now });
  put(e1.IDS, 'ids/x.jpg', now - 5 * HOUR);
  const r1 = await IA.sweepOrphanPhotos(e1, { now });
  must(!r1.ok && e1.IDS.m.has('ids/x.jpg'), 'an empty requests read deleted a photo');

  const db = makeDb();
  db.raw.exec("INSERT INTO requests (request_key, source, submitted_at, services, name, email, phone, answers, id_object) VALUES ('k', 'site', '2026-12-01 10:00:00', '[]', 'K', 'k@example.com', '1', '[]', 'ids/k.jpg')");
  const e2 = makeEnv(db); e2.IDS = bucket({ now });
  put(e2.IDS, 'ids/k.jpg', now - 5 * HOUR);
  for (let i = 0; i < 12; i += 1) put(e2.IDS, `ids/o${i}.jpg`, now - 5 * HOUR);
  const r2 = await IA.sweepOrphanPhotos(e2, { now });
  must(!r2.ok && /ORPHAN_SWEEP_REFUSED/.test(r2.skipped || '') && e2.IDS.m.size === 13, `most photos looking orphaned did not stop the sweep (${JSON.stringify(r2)})`);

  const e3 = makeEnv(db); e3.IDS = bucket({ now });
  put(e3.IDS, 'ids/o.jpg', now - 5 * HOUR);
  const realPrepare = db.prepare;
  db.prepare = (sql) => (/SELECT id_object, extra_ids, inspo_objects FROM requests/.test(sql) ? { all: async () => { throw new Error('TEST D1 outage'); } } : realPrepare(sql));
  let r3;
  try { r3 = await IA.autoDeleteIds(e3, { now }); } finally { db.prepare = realPrepare; }
  must(r3.orphans && r3.orphans.ok === false && /ORPHAN_SWEEP_FAILED/.test(r3.orphans.error || '') && e3.IDS.m.has('ids/o.jpg'), `a failed requests read deleted a photo or was not named (${JSON.stringify(r3.orphans)})`);
  const r4 = await IA.sweepOrphanPhotos({ ...e3, IDS: { delete: async () => {} } }, { now });
  must(!r4.ok && /no IDS list/.test(r4.skipped || ''), 'a bucket that cannot list is not a named skip');
}

if (fails.length) { console.error(`validate:id-orphan-sweep FAILED (${fails.length} of ${checks}):\n- ${fails.join('\n- ')}`); process.exit(1); }
console.log(`validate:id-orphan-sweep OK (${checks} checks)`);
