#!/usr/bin/env node
/**
 * The hourly request-form watch and the TEST cleanup (owner, 9 Dec 2026: "i want no more failrues
 * with that form"). Over a fresh local database (never production), fake Cloudflare answers and a
 * fake email sender, fails when:
 *  1. formHealth leaves out a saved (or deleted, or TEST) request; counts a robot as a person; misses
 *     "went through later"; leaves out the details a person typed into a try (name, phone, email,
 *     event, ask: owner, 10 Dec 2026), or shows a hash, a request key or a saved request's name; or
 *     answers zeros when D1 cannot be read;
 *  2. a try with no name, phone or ID photo is not marked no_details, or a person's try is; a robot
 *     flood past the failure table's cap (the real POST /request route) is not counted, or a capped
 *     person is counted as a robot, or the flood reads as a lost request;
 *  3. the watch misses a person's try, a 5xx, a capped person or a "received" with no saved row;
 *     alerts on a robot or a request saved a minute after the hour (clock skew); a try's alert lacks
 *     the time in Central, the person's name, a tap-to-call phone and email; a TEST try reaches
 *     Valerie or is not marked TEST;
 *  4. Cloudflare or the database unreadable, sampled, or a secret missing ends in anything but a
 *     NAMED STOP emailed to the owner once a Central day; an alert is not emailed to the owner and
 *     Valerie, is emailed twice, an outage running on is emailed every hour, an email that could not
 *     go out is marked sent, or a run leaves no form_watch_runs row;
 *  5. the cleanup touches a request not marked TEST, with a real email, a payment, a sent invoice
 *     or the wrong receipt; or, on a TEST one, leaves its photos, draft invoice, bookings or hold;
 *  6. the mailer Worker does not run the watch on its own :20 cron, or the GitHub workflow is back.
 */
import fs from 'node:fs';
import path from 'node:path';
import { session } from './lib/admin_scenario.mjs';
import { mod, makeDb, makeEnv, ROOT } from './lib/admin_harness.mjs';

let checks = 0;
const fails = [];
const must = (ok, msg) => { checks += 1; if (!ok) fails.push(msg); };

const FH = await mod('functions/_lib/form-health.mjs');
const FF = await mod('functions/_lib/form-failures.mjs');
const F = await mod('functions/_lib/request-form.mjs');
const W = await mod('functions/_lib/request-watch.mjs');
const D = await mod('scripts/ops/delete_test_request.mjs');
const sqlT = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const iso = (ms) => new Date(ms).toISOString();
const H = Date.parse('2026-12-09T15:00:00Z'); // the watch runs at 15:20Z: hours 12, 13, 14Z
const NOW = H + 20 * 60000;
const ins = (d, at, name, email, extra = '') => d.raw.exec(`INSERT INTO requests (request_key, source, submitted_at, services, name, email, phone, answers${extra ? ', deleted_at' : ''}) VALUES ('site|${at}|${email}', 'site', '${at}', '["porch"]', '${name}', '${email}', '9015550100', '[]'${extra ? `, '${extra}'` : ''})`);
const KEYED = { PNP_ADMIN_SESSION_KEY: 'test-session-key' }; // the site's key: only the site hashes
// A person's try keeps what they typed to be reached (migration 0034); a robot's has nothing.
const failRow = async (d, _e, at, outcome, reasons, email, isTest = 0, wentAt = null) => {
  const who = email ? { name: `${isTest ? 'TEST ' : ''}Pat ${email.split('@')[0]}`, phone: '(901) 555-0142' } : null;
  d.raw.exec(`INSERT INTO form_failures (at, outcome, reasons, browser, ip_hash, email_hash, is_test, went_through_at, name, phone, email, event_date, event_type, asked) VALUES ('${sqlT(at)}', '${outcome}', '${JSON.stringify(reasons)}', 'Safari on iPhone', 'h', ${email ? `'${await FF.hashEmail(KEYED, email)}'` : 'NULL'}, ${isTest}, ${wentAt ? `'${sqlT(wentAt)}'` : 'NULL'}, ${who ? `'${who.name}', '${who.phone}', '${email}', '2026-12-19', 'Fall / Halloween', 'Porch'` : 'NULL, NULL, NULL, NULL, NULL, NULL'})`);
};

// ---- 1. formHealth: the D1 read ----------------------------------------------------------------------
const db = makeDb();
const env = makeEnv(db);
ins(db, sqlT(H - 150 * 60000), 'Dana Real', 'dana@example.com');
ins(db, sqlT(H - 100 * 60000), 'Gone Card', 'gone@example.com', sqlT(H));
ins(db, sqlT(H - 30 * 60000), 'TEST watch', 'test@example.com');
ins(db, sqlT(H - 25 * 60000), 'Later Person', 'later@example.com');
await failRow(db, env, H - 170 * 60000, 'dropped', ['honeypot'], null);
await failRow(db, env, H - 160 * 60000, 'refused', ['page_missing', 'no_details'], null);
await failRow(db, env, H - 140 * 60000, 'refused', ['dob', 'id_photo'], 'lost@example.com');
await failRow(db, env, H - 40 * 60000, 'refused', ['phone'], 'later@example.com');
await failRow(db, env, H - 35 * 60000, 'refused', ['dob'], 'test@example.com', 1);
// The site marks the try when Later Person's request is saved (request-submit.mjs -> markWentThrough).
must(await FF.markWentThrough(env, 'later@example.com', sqlT(H - 25 * 60000)) === 1 && await FF.markWentThrough(env, 'nobody@example.com', sqlT(H)) === 0, 'markWentThrough did not mark exactly the earlier try from the same email');
const b = await FH.formHealth(env, H - 3 * 3600000 - 120000, H + 120000);
must(Array.isArray(b.saved_at) && b.saved_at.length === 4, `saved_at should hold all 4 website requests incl. deleted and TEST (got ${JSON.stringify(b.saved_at)})`);
must(Array.isArray(b.dropped_at) && b.dropped_at.length === 1, `dropped_at should hold the one spam-trap robot (got ${JSON.stringify(b.dropped_at)})`);
const tries = b.tries || [];
must(tries.length === 3, `tries should hold the 3 person tries, robots left out (got ${tries.length})`);
must(!tries.some((t) => t.outcome === 'dropped' || t.reasons.includes('no_details')), 'a robot try is listed as a person');
const lost = tries.find((t) => t.reasons.includes('id_photo'));
const later = tries.find((t) => t.reasons.join() === 'phone');
must(lost && lost.went_through_later === false && later && later.went_through_later === true, `went_through_later is wrong (lost ${lost && lost.went_through_later}, later ${later && later.went_through_later})`);
must(tries.filter((t) => t.test).length === 1, 'the TEST try is not flagged test');
const flat = JSON.stringify(b);
const leaked = ['Dana', 'dana@', 'site|', 'TEST watch', await FF.hashEmail(env, 'lost@example.com')].filter((x) => flat.includes(x));
must(!leaked.length, `formHealth shows a saved request's name, a hash or a request key: ${leaked.join(', ')}`);
must(lost && lost.person && lost.person.name === 'Pat lost' && lost.person.phone === '(901) 555-0142' && lost.person.email === 'lost@example.com' && lost.person.event_date === '2026-12-19' && lost.person.asked === 'Porch' && lost.person.event_type === 'Fall / Halloween',
  `formHealth leaves out the details the person typed (${JSON.stringify(lost && lost.person)})`);
{
  let threw = false;
  try { await FH.formHealth({ ...env, DB: { prepare: () => { throw new Error('TEST D1 outage'); } } }, H - 3600000, H); } catch { threw = true; }
  must(threw, 'an unreadable database gave formHealth an answer (it must throw, never zeros)');
}

// ---- 2. no_details: robots are marked, people are not ----------------------------------------------
{
  const s = await session();
  const send = async (fields, file = null) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ ts: '', [F.HONEYPOT]: '', agree: 'yes', ...fields })) fd.append(k, v);
    if (file) fd.append('id_photo', new File([file], 'id.jpg', { type: 'image/jpeg' }));
    await s.RS.handleRequestPage({ request: new Request('https://porchandparty901.com/request', { method: 'POST', body: fd, headers: { 'CF-Connecting-IP': `198.51.100.${checks % 250}` } }), env: s.env, params: {} });
    const rows = await s.all('SELECT * FROM form_failures ORDER BY id');
    return JSON.parse(rows[rows.length - 1].reasons);
  };
  must((await send({ service: 'porch' })).includes('no_details'), 'a blind POST with no name, phone or ID photo is not marked no_details');
  must(!(await send({ service: 'porch', name: 'Dana Person' })).includes('no_details'), 'a try with a name typed is marked no_details (the watch would miss a person)');
  must(!(await send({ service: 'porch', phone: '9015550101' })).includes('no_details'), 'a try with a phone typed is marked no_details');
  must(!(await send({ service: 'porch' }, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).includes('no_details'), 'a try with an ID photo is marked no_details');
  must(FF.isRobotTry({ outcome: 'refused', reasons: ['page_missing', 'no_details'] }) && !FF.isRobotTry({ outcome: 'refused', reasons: ['page_missing'] }), 'isRobotTry does not follow no_details');
}


// ---- 2b. a robot flood past the failure table's cap, through the real POST /request route ----------
{
  const s = await session();
  const statuses = [];
  for (let i = 0; i < 11; i += 1) {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ ts: '', [F.HONEYPOT]: 'http://spam.example', agree: 'yes', service: 'porch' })) fd.append(k, v);
    const res = await s.RS.handleRequestPage({ request: new Request('https://porchandparty901.com/request', { method: 'POST', body: fd, headers: { 'CF-Connecting-IP': '198.51.100.77' } }), env: s.env, params: {} });
    statuses.push(res.status);
  }
  must(statuses.every((x) => x === 303), `a spam-trap robot was not answered "received" every time (${statuses.join(',')})`);
  const dropped = (await s.all("SELECT COUNT(*) AS n FROM form_failures WHERE outcome = 'dropped'"))[0].n;
  const skip = await s.all('SELECT hour, kind, n FROM form_failure_skips');
  must(dropped === FF.CAP.perIpHour && skip.length === 1 && skip[0].kind === 'robot' && skip[0].n === 1, `the 11th robot try from one connection was not counted as a robot past the cap (rows ${dropped}, skips ${JSON.stringify(skip)})`);
  // A person's refused try past the same cap is counted as a person, never as a robot.
  for (let i = 0; i < 11; i += 1) await FF.recordFailure(s.env, new Request('https://porchandparty901.com/request'), { outcome: 'refused', reasons: ['dob'], ip: '203.0.113.9', person: true });
  const people = (await s.all("SELECT n FROM form_failure_skips WHERE kind = 'person'"))[0];
  must(people && people.n === 1, `the 11th refused try by a person was not counted as a person past the cap (${JSON.stringify(people)})`);
  // The 300-a-day cap: with 300 rows today, a try from a NEW connection is still counted.
  {
    const d2 = makeDb(); const e2 = makeEnv(d2); const t0 = Date.now();
    for (let i = 0; i < FF.CAP.perDay; i += 1) d2.raw.exec(`INSERT INTO form_failures (at, outcome, reasons, browser, ip_hash, email_hash, is_test) VALUES ('${sqlT(t0 - 7200000 - i * 1000)}', 'refused', '["dob"]', 'x', 'ip${i}', NULL, 0)`);
    const stored = await FF.recordFailure(e2, new Request('https://porchandparty901.com/request'), { outcome: 'refused', reasons: ['dob'], ip: '192.0.2.200', person: true, now: t0 });
    const k2 = d2.raw.prepare('SELECT kind, n FROM form_failure_skips').all();
    must(stored === false && k2.length === 1 && k2[0].kind === 'person' && k2[0].n === 1, `a person's try past the 300-a-day cap was not counted (${JSON.stringify(k2)})`);
  }
  const hourMs = Date.parse(`${skip[0].hour.replace(' ', 'T')}:00:00Z`);
  const fh = await FH.formHealth(s.env, hourMs - 120000, hourMs + 3600000 + 120000);
  const sk = (fh.skipped || [])[0] || {};
  must(sk.robots === 1 && sk.people === 1 && Date.parse(sk.hour) === hourMs, `formHealth does not return the hour's skipped counts (${JSON.stringify(fh.skipped)})`);
  const r = W.decide({ hours: [hourMs], cf: [{ hour: hourMs, status: 303, count: 11 }], health: fh });
  const k = r.alerts.map((a) => a.key);
  must(!k.some((x) => x.startsWith('gap:')), `11 robot "received" answers (10 rows + 1 counted) raised a lost-request alert: ${k.join(',')}`);
  must(k.includes(`skip:${iso(hourMs).slice(0, 13)}`), `a person's try past the cap raised no alert: ${k.join(',')}`);
}

// ---- 3. decide() -----------------------------------------------------------------------------------
const { hours } = W.windowOf(NOW);
must(hours.length === 3 && hours[0] === H - 3 * 3600000 && hours[2] === H - 3600000, 'the window is not the last 3 whole hours');
const health = (over = {}) => ({ saved_at: [], dropped_at: [], tries: [], ...over });
const keys = (r) => r.alerts.map((a) => a.key).sort().join(',');
const h12 = hours[0]; const h13 = hours[1]; const h14 = hours[2];
must(keys(W.decide({ hours, cf: [{ hour: h12, status: 303, count: 1 }], health: health({ dropped_at: [iso(h12 + 60000)] }) })) === '', 'a spam-trap robot answered "received" raised an alert');
must(keys(W.decide({ hours, cf: [{ hour: h12, status: 303, count: 1 }], health: health({ saved_at: [iso(h12 + 600000)] }) })) === '', 'a saved request raised a gap alert');
must(keys(W.decide({ hours, cf: [{ hour: h14, status: 303, count: 1 }], health: health({ saved_at: [iso(H + 50000)] }) })) === '', 'a request saved 50 seconds after the hour (clock skew) raised a gap alert');
must(keys(W.decide({ hours, cf: [{ hour: h14, status: 303, count: 2 }], health: health({ saved_at: [iso(h14 + 60000)] }) })) === `gap:${iso(h14).slice(0, 13)}`, 'two "received" with one saved row raised no gap alert');
must(keys(W.decide({ hours, cf: [{ hour: h12, status: 502, count: 1 }, { hour: h12, status: 400, count: 3 }], health: health() })) === `5xx:${iso(h12).slice(0, 13)}`, 'a 5xx on POST /request raised no alert (or a 400 did)');
const tri = (id, at, o = {}) => ({ id, at: iso(at), outcome: 'refused', reasons: ['dob'], browser: 'Safari on iPhone', test: false, went_through_later: false, person: { name: 'Pat Q', phone: '901-555-0142' }, ...o });
const rd = W.decide({ hours, cf: [], health: health({ tries: [tri(7, h14 + 60000), tri(8, h14 + 120000, { test: true }), tri(9, h12 - 60000)] }) });
must(keys(rd) === 'try:7,try:8', `the try alerts are wrong: want try:7 and the TEST try:8 (one before the window is not an alert), got ${keys(rd)}`);
const a7 = rd.alerts.find((a) => a.key === 'try:7'); const a8 = rd.alerts.find((a) => a.key === 'try:8');
must(/not on the main page/.test(a7.text) && /Date of birth/.test(a7.text) && /Wed, Dec 9, 8:01 AM Central/.test(a7.text) && /Pat Q/.test(a7.text) && !a7.test, `the try alert does not say it is not on the main page, what stopped it in words, who and when in Central (${a7.text})`);
must(a8.test && /^TEST: /.test(a8.text), `a TEST try's alert is not marked TEST (${a8.text})`);
must(/went through later/.test(W.decide({ hours, cf: [], health: health({ tries: [tri(10, h14, { went_through_later: true })] }) }).alerts[0].text), 'a try that went through later does not say so');
must(rd.census.testTries === 1 && rd.census.tries === 1, 'the census does not count tries and TEST tries');
// The #260 reviewer's case: 14 robot "received" in an hour, 10 rows kept, 4 counted past the cap.
const flood = { hour: iso(h13), robots: 4, people: 0 };
must(keys(W.decide({ hours, cf: [{ hour: h13, status: 303, count: 14 }], health: health({ dropped_at: Array.from({ length: 10 }, (_, i) => iso(h13 + i * 60000)), skipped: [flood] }) })) === '', 'a robot flood past the cap raised a lost-request alert');
must(keys(W.decide({ hours, cf: [{ hour: h13, status: 303, count: 15 }], health: health({ dropped_at: Array.from({ length: 10 }, (_, i) => iso(h13 + i * 60000)), skipped: [flood] }) })) === `gap:${iso(h13).slice(0, 13)}`, 'one more "received" than robots and saved rows raised no gap alert');
must(keys(W.decide({ hours, cf: [], health: health({ skipped: [{ hour: iso(h12), robots: 0, people: 2 }] }) })) === `skip:${iso(h12).slice(0, 13)}`, 'a person counted past the cap raised no alert');

// ---- 4. runRequestWatch(): the Worker run over D1, named stops, email, no repeats ---------------------
const zone = { success: true, result: [{ id: 'zone1' }] };
const cfRows = (groups) => ({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: groups }] } } });
const g303 = (hour, count = 1) => ({ count, avg: { sampleInterval: 1 }, dimensions: { datetimeHour: iso(hour), edgeResponseStatus: 303 } });
function cfFetch({ cf = cfRows([g303(h14)]), cfDown = false } = {}) {
  return async (url) => {
    const u = String(url);
    const j = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/zones?name=')) { if (cfDown) throw new Error('network down'); return j(zone); }
    if (u.endsWith('/graphql')) return j(cf);
    return j({}, 404);
  };
}
const OWNER = 'owner-alerts@example.com'; const VALERIE = 'dayl@example.com';
function world({ valerie = VALERIE } = {}) {
  // Only what the pnp-mailer Worker really holds (wrangler secret list): no hash key, no /admin secrets.
  const d = makeDb(); const e = { DB: d, PNP_MAILER_SECRET: 'm', CF_ANALYTICS_TOKEN: 'cf', WATCH_ALERT_TO: OWNER };
  if (valerie) d.raw.exec(`INSERT OR REPLACE INTO settings (key, value) VALUES ('day_list_email', '${valerie}')`);
  ins(d, sqlT(h14 + 60000), 'Dana Real', 'dana@example.com');
  const mail = [];
  const run = async ({ nowMs = NOW, fetchOpts = {}, envOver = {}, sendFails = false } = {}) => {
    const lines = [];
    const send = async (m) => { if (sendFails) throw new Error('TEST email service down'); mail.push(m); };
    const out = await W.runRequestWatch({ ...e, ...envOver }, { nowMs, fetchFn: cfFetch(fetchOpts), send, formHealth: FH.formHealth, log: (l) => lines.push(l) });
    return { out, log: lines.join('\n') };
  };
  const runRow = (nowMs = NOW) => d.raw.prepare('SELECT * FROM form_watch_runs WHERE run_hour = ?').get(iso(nowMs).slice(0, 13));
  return { d, e, mail, run, runRow };
}
// The 30-day delete runs every hour in the watch too (the privacy page's promise holds with no
// form traffic and no /admin visit).
{
  const w = world();
  w.d.raw.exec(`INSERT INTO form_failures (at, outcome, reasons, browser, ip_hash, name, phone, email) VALUES ('${sqlT(NOW - 31 * 86400000)}', 'refused', '["dob"]', 'x', 'h', 'Olda Gone', '901', 'old@example.com'), ('${sqlT(NOW - 29 * 86400000)}', 'refused', '["dob"]', 'x', 'h', 'Still Here', '901', 'kept@example.com')`);
  await w.run();
  const left = w.d.raw.prepare('SELECT name FROM form_failures ORDER BY at').all().map((x) => x.name).join();
  must(left === 'Still Here', `the hourly watch did not delete a 31-day-old failed try (or deleted a 29-day-old one): left ${left}`);
}
{
  const w = world();
  const r = await w.run();
  must(!r.out.stop && r.out.alerts === 0 && w.mail.length === 0 && /^OUTPUT 1 POST \/request answers checked/m.test(r.log), `a clean window did not end with no stop, no email and its OUTPUT census (${JSON.stringify(r.out)} ${r.log})`);
  const row = w.runRow();
  must(row && row.stop === null && JSON.parse(row.census).received === 1, `a clean run left no form_watch_runs row (${JSON.stringify(row)})`);
}
for (const [label, opts, reason] of [
  ['Cloudflare down', { fetchOpts: { cfDown: true } }, 'CF_UNREADABLE'],
  ['Cloudflare GraphQL error', { fetchOpts: { cf: { errors: [{ message: 'not authorized' }] } } }, 'CF_UNREADABLE'],
  ['Cloudflare no data', { fetchOpts: { cf: { data: null } } }, 'CF_UNREADABLE'],
  ['Cloudflare sampled', { fetchOpts: { cf: cfRows([{ ...g303(h14), avg: { sampleInterval: 10 } }]) } }, 'CF_SAMPLED'],
  ['analytics token missing', { envOver: { CF_ANALYTICS_TOKEN: '' } }, 'MISSING_SECRET'],
  ['database unreadable', { envOver: { DB: { prepare: () => { throw new Error('TEST D1 outage'); } } } }, 'D1_UNREADABLE'],
]) {
  const w = world();
  const r = await w.run(opts);
  must(r.out.stop === reason && r.log.includes(`NAMED STOP [${reason}]`) && !/^OUTPUT/m.test(r.log), `${label}: want NAMED STOP [${reason}], got ${JSON.stringify(r.out)}: ${r.log}`);
  must(w.mail.length === 1 && w.mail[0].to === OWNER && w.mail[0].subject.includes(reason), `${label}: the stop was not emailed to the owner's alert inbox only (${w.mail.map((m) => `${m.to}: ${m.subject}`).join(' | ')})`);
  if (reason !== 'D1_UNREADABLE') {
    must(w.runRow() && w.runRow().stop === reason, `${label}: the run left no form_watch_runs row with its stop`);
    await w.run({ ...opts, nowMs: NOW + 6 * 3600000 });
    must(w.mail.length === 1, `${label}: the same stop was emailed again the same Central day`);
    await w.run({ ...opts, nowMs: NOW + 24 * 3600000 });
    must(w.mail.length === 2, `${label}: the next Central day of the same outage was not emailed`);
  }
}
{
  const w = world();
  const r = await w.run({ envOver: { WATCH_ALERT_TO: '' } });
  must(r.out.stop === 'MISSING_SECRET' && /WATCH_ALERT_TO/.test(r.log) && w.runRow() && w.runRow().stop === 'MISSING_SECRET', `no owner alert inbox did not end NAMED STOP [MISSING_SECRET] with a run row (${r.log})`);
}
{
  const w = world();
  await failRow(w.d, w.e, h14 + 90000, 'refused', ['dob', 'id_photo'], 'lost@example.com');
  const r1 = await w.run();
  must(r1.out.emailed === 1 && w.mail.length === 2 && w.mail.map((m) => m.to).sort().join() === [VALERIE, OWNER].sort().join(), `a lost try was not emailed once to the owner and Valerie (${w.mail.map((m) => m.to).join(',')})`);
  must(w.mail.every((m) => /not on the main page/.test(m.text) && /href="https:\/\/porchandparty901\.com\/admin\/tried"/.test(m.html) && /porchandparty901\.com\/admin\/tried/.test(m.text)), 'the alert email does not say the request is not on the main page and link /admin/tried');
  // Who to call back, in the email itself (owner, 10 Dec 2026).
  must(w.mail.every((m) => /Pat lost/.test(m.text) && /\(901\) 555-0142/.test(m.text) && /lost@example\.com/.test(m.text) && /href="tel:9015550142"/.test(m.html) && /href="mailto:lost@example\.com"/.test(m.html) && /Sat 19 Dec/.test(m.text) && /Porch/.test(m.text)),
    `the alert email does not show the person's name, tap-to-call phone, email and event (${w.mail[0] && w.mail[0].text})`);
  must(!/Dana|dana@/.test(w.mail.map((m) => `${m.subject} ${m.text} ${m.html}`).join(' ')), 'an alert email holds a saved request that is not the try');
  await w.run({ nowMs: NOW + 5 * 60000 });
  must(w.mail.length === 2, `the same alert was emailed twice (${w.mail.length})`);
  await failRow(w.d, w.e, h14 + 99000, 'refused', ['phone'], 'other@example.com');
  const r3 = await w.run({ nowMs: NOW + 10 * 60000 });
  must(r3.out.emailed === 1 && w.mail.length === 4 && /Mobile number/.test(w.mail[3].text) && !/Photo ID/.test(w.mail[3].text), 'a new alert was not emailed alone (or repeated the old one)');
}
// A TEST try (the forms-test proof) goes to the owner's inbox only, TEST in the subject and line.
{
  const w = world();
  await failRow(w.d, w.e, h14 + 90000, 'refused', ['dob'], 'proof@example.com', 1);
  const r = await w.run();
  must(r.out.emailed === 1 && w.mail.length === 1 && w.mail[0].to === OWNER && /^TEST: /.test(w.mail[0].subject) && /TEST: /.test(w.mail[0].text) && /TEST Pat proof/.test(w.mail[0].text),
    `a TEST try was not emailed to the owner only, marked TEST (${w.mail.map((m) => `${m.to}: ${m.subject}`).join(' | ')})`);
}
{
  const w = world({ valerie: '' });
  await failRow(w.d, w.e, h14 + 90000, 'refused', ['dob'], 'lost@example.com');
  const r1 = await w.run({ sendFails: true });
  must(r1.out.stop === 'ALERT_NOT_SENT' && r1.log.includes('NAMED STOP [ALERT_NOT_SENT]'), `an alert that could not be emailed did not end NAMED STOP [ALERT_NOT_SENT] (${r1.log})`);
  const r2 = await w.run({ nowMs: NOW + 5 * 60000 });
  must(r2.out.emailed === 1 && w.mail.length === 1 && w.mail[0].to === OWNER, `an alert that failed to send was marked sent and never retried (${JSON.stringify(r2.out)}, ${w.mail.length})`);
}
{
  // Cloudflare down: the failed tries (database only) still reach both inboxes, plus the stop to the owner.
  const w = world();
  await failRow(w.d, w.e, h14 + 90000, 'refused', ['dob'], 'lost@example.com');
  const r = await w.run({ fetchOpts: { cfDown: true } });
  const tos = w.mail.map((m) => `${m.to}:${/stopped/.test(m.subject) ? 'stop' : 'alert'}`).sort().join();
  must(r.out.stop === 'CF_UNREADABLE' && tos === [`${OWNER}:alert`, `${OWNER}:stop`, `${VALERIE}:alert`].sort().join(), `a Cloudflare stop blocked the database-only alerts (${tos})`);
}
{
  // No owner inbox: Valerie still hears about a lost try; the run is a named stop.
  const w = world();
  await failRow(w.d, w.e, h14 + 90000, 'refused', ['dob'], 'lost@example.com');
  const r = await w.run({ envOver: { WATCH_ALERT_TO: '' } });
  must(r.out.stop === 'MISSING_SECRET' && w.mail.length === 1 && w.mail[0].to === VALERIE, `with no owner inbox, Valerie did not hear (${w.mail.map((m) => m.to).join(',')})`);
}
{
  // A try that went through later is the owner's to know; Valerie is not told about it.
  const w = world();
  await failRow(w.d, w.e, h14 + 90000, 'refused', ['phone'], 'later@example.com', 0, h14 + 600000);
  await w.run();
  must(w.mail.length === 1 && w.mail[0].to === OWNER && /went through later/.test(w.mail[0].text), `a try that went through later was not sent to the owner only (${w.mail.map((m) => m.to).join(',')})`);
}
{
  // The :00 run's dead-man check: quiet before the first run, one email a day once the watch stops running.
  const w = world();
  const sent = []; const send = async (m) => { sent.push(m); };
  const a0 = await W.watchAlive(w.e, { nowMs: NOW, send });
  await w.run();
  const a1 = await W.watchAlive(w.e, { nowMs: NOW + 3600000, send });
  const a2 = await W.watchAlive(w.e, { nowMs: NOW + 3 * 3600000, send });
  const a3 = await W.watchAlive(w.e, { nowMs: NOW + 4 * 3600000, send });
  must(a0.skipped && a1.ok && a2.emailed && a3.already && sent.length === 1 && sent[0].to === OWNER && /WATCH_NOT_RUNNING/.test(sent[0].subject), `the watch going quiet was not emailed to the owner once (${JSON.stringify([a0, a1, a2, a3])}, ${sent.length})`);
}
{
  // An outage that runs on: "received" with nothing saved, hour after hour.
  const w = world();
  const gapRun = (nowMs) => { const { hours: hs } = W.windowOf(nowMs); return w.run({ nowMs, fetchOpts: { cf: cfRows(hs.map((x) => g303(x, 3))) } }); };
  await gapRun(NOW);
  const first = w.mail.length;
  for (let i = 1; i <= 5; i += 1) await gapRun(NOW + i * 3600000);
  must(first === 2 && w.mail.length === 2, `an outage running on was emailed every hour (${w.mail.length} emails after 6 runs)`);
  for (let i = 6; i <= 25; i += 1) await gapRun(NOW + i * 3600000);
  must(w.mail.length === 4, `an outage over a day long was not emailed again once a day (${w.mail.length} emails)`);
}

// ---- 5. the TEST cleanup --------------------------------------------------------------------------
{
  const cdb = makeDb();
  const cenv = makeEnv(cdb);
  const add = (n, name, email, status = 'draft', paid = false) => {
    const key = `site|2026-12-09 1${n}:00:00|${email}`;
    cdb.raw.exec(`INSERT INTO requests (request_key, source, submitted_at, services, name, email, phone, answers, receipt_id, id_object, inspo_objects) VALUES ('${key}', 'site', '2026-12-09 1${n}:00:00', '["grazing"]', '${name.replace(/'/g, "''")}', '${email}', '9015550100', '[]', 'rcpt${n}000000000000', 'ids/${n}.jpg', '["inspo/${n}.jpg"]')`);
    cdb.raw.exec(`INSERT INTO invoices (number, request_key, customer_name, issue_date, due_date, status) VALUES ('PNP-T-${n}', '${key}', 'x', '2026-12-09', '2026-12-20', '${status}')`);
    if (paid) cdb.raw.exec(`INSERT INTO payments (invoice_id, amount_cents, received_on, method) SELECT id, 5000, '2026-12-09', 'cash' FROM invoices WHERE number = 'PNP-T-${n}'`);
    cdb.raw.exec(`INSERT INTO holds (request_key, state) VALUES ('${key}', 'held')`);
    cenv.IDS.put(`ids/${n}.jpg`, new Uint8Array([1]), {}); cenv.IDS.put(`inspo/${n}.jpg`, new Uint8Array([1]), {});
    return key;
  };
  const quiet = () => {};
  const state = (key) => cdb.raw.prepare('SELECT deleted_at, id_object FROM requests WHERE request_key = ?').get(key);
  for (const [n, name, email, status, paid, why] of [
    [1, 'Dana Real', 'dana@example.com', 'draft', false, 'a request not marked TEST'],
    [2, 'test lowercase', 'x@example.com', 'draft', false, 'a lowercase "test" name'],
    [3, 'TEST but real email', 'someone@gmail.com', 'draft', false, 'a TEST name with a real email'],
    [4, 'TEST paid', 'paid@example.com', 'draft', true, 'a TEST row with a payment'],
    [5, 'TEST sent', 'sent@example.com', 'sent', false, 'a TEST row with a sent invoice'],
  ]) {
    const key = add(n, name, email, status, paid);
    const r = await D.deleteTestRequest(cenv, `rcpt${n}000000000000`, { apply: true, log: quiet });
    must(r.refused && !state(key).deleted_at && state(key).id_object && await cenv.IDS.get(`ids/${n}.jpg`), `the cleanup touched ${why}`);
  }
  const key = add(6, 'TEST post-land-check', 'test-post-land-check@example.com');
  must((await D.deleteTestRequest(cenv, 'rcpt1000000000000000', { apply: true, log: quiet })).refused, 'the cleanup ran with a receipt that is not this row');
  const dry = await D.deleteTestRequest(cenv, 'rcpt6000000000000', { apply: false, log: quiet });
  must(!dry.done && !state(key).deleted_at && await cenv.IDS.get('ids/6.jpg'), 'the cleanup changed something without --yes');
  const r = await D.deleteTestRequest(cenv, 'rcpt6000000000000', { apply: true, log: quiet });
  const inv = cdb.raw.prepare("SELECT status FROM invoices WHERE number = 'PNP-T-6'").get();
  const hold = cdb.raw.prepare('SELECT 1 AS y FROM holds WHERE request_key = ?').get(key);
  const ev = cdb.raw.prepare("SELECT 1 AS y FROM request_events WHERE request_key = ? AND what LIKE 'TEST request deleted%'").get(key);
  must(r.done && state(key).deleted_at && !state(key).id_object && !(await cenv.IDS.get('ids/6.jpg')) && !(await cenv.IDS.get('inspo/6.jpg')), 'the TEST request was not soft-deleted with its photos gone');
  must(inv && inv.status === 'void' && !hold && ev, `the TEST request left its draft invoice (${inv && inv.status}), hold or no History line`);
  must(D.inline("SELECT ?1, ?2, ?3", ["a'b; DROP TABLE requests;--", 5, null]) === "SELECT 'a''b; DROP TABLE requests;--', 5, NULL", 'the production adapter does not quote values safely');
}

// ---- 6. the mailer Worker runs it on its own cron --------------------------------------------------
{
  const toml = fs.readFileSync(path.join(ROOT, 'workers/pnp-mailer/wrangler.toml'), 'utf8');
  const worker = fs.readFileSync(path.join(ROOT, 'workers/pnp-mailer/src/index.js'), 'utf8');
  must(W.WATCH_CRON === '20 * * * *' && /crons = \[[^\]]*"20 \* \* \* \*"[^\]]*\]/.test(toml), 'the mailer Worker has no :20 hourly cron for the watch');
  // The real Worker entry: its scheduled() on the :20 cron runs the watch (and only the watch).
  const MW = (await mod('workers/pnp-mailer/src/index.js')).default;
  const w = world();
  const sent = []; const waits = [];
  const wenv = { ...w.e, EMAIL: { send: async (m) => { sent.push(m); return { messageId: 'TEST' }; } } };
  await failRow(w.d, w.e, h14 + 90000, 'refused', ['dob'], 'lost@example.com');
  const realFetch = globalThis.fetch; const realLog = console.log;
  globalThis.fetch = cfFetch(); console.log = () => {};
  try {
    await MW.scheduled({ cron: W.WATCH_CRON, scheduledTime: NOW }, wenv, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  } finally { globalThis.fetch = realFetch; console.log = realLog; }
  must(w.runRow() && w.runRow().stop === null && sent.length === 2 && sent.every((m) => /not on the main page/.test(m.text) && /Pat lost/.test(m.text)), `the Worker's :20 cron did not run the watch end to end (row ${JSON.stringify(w.runRow())}, emails ${sent.length})`);
  // The :00 run (runReminders) carries the dead-man check.
  {
    const w2 = world(); const sent2 = [];
    const env2 = { ...w2.e, EMAIL: { send: async (m) => { sent2.push(m); return { messageId: 'TEST' }; } } };
    w2.d.raw.exec(`INSERT INTO form_watch_runs (run_hour, ran_at, alerts, emailed) VALUES ('${iso(NOW - 5 * 3600000).slice(0, 13)}', ${NOW - 5 * 3600000}, 0, 0)`);
    const realLog2 = console.log; const realErr2 = console.error; console.log = () => {}; console.error = () => {};
    let r0; try { r0 = await (await mod('workers/pnp-mailer/src/index.js')).runReminders(env2, new Date(Date.parse('2026-12-09T20:00:00Z'))); } finally { console.log = realLog2; console.error = realErr2; }
    must(r0 && r0.watch && r0.watch.emailed === true && sent2.some((m) => m.to === OWNER && /WATCH_NOT_RUNNING/.test(m.subject)), `the :00 run does not email the owner when the watch has gone quiet (${JSON.stringify(r0 && r0.watch)})`);
  }
  must(/event\.cron === WATCH_CRON\)\s*\{[^}]*runRequestWatch[\s\S]{0,200}return;/.test(worker), 'the :20 cron also runs the hourly reminders (it must run the watch only)');
  must(!fs.existsSync(path.join(ROOT, '.github/workflows/request-form-watch.yml')) && !fs.existsSync(path.join(ROOT, 'scripts/ops/request_form_watch.mjs')), 'the old GitHub-scheduled watch is back beside the Worker one');
  must(!/[a-z0-9._-]+@[a-z0-9-]+\.[a-z]{2,}/i.test(fs.readFileSync(path.join(ROOT, 'functions/_lib/request-watch.mjs'), 'utf8')), 'an inbox address is written into request-watch.mjs (it must come from WATCH_ALERT_TO / settings)');
  must(/request-watch\.mjs/.test(fs.readFileSync(path.join(ROOT, 'docs/SCHEDULE.md'), 'utf8')), 'docs/SCHEDULE.md does not list the watch');
}

// ---- Ask Pearl not keeping up: counts only, the owner's inbox only, once in 7 days -------------------
{
  const logged = (w, n, tool, at = NOW - 3600000) => { for (let i = 0; i < n; i += 1) w.d.raw.exec(`INSERT INTO pearl_log (at, device, question, tool, lane, ms) VALUES ('${sqlT(at)}', 'Valerie', 'TEST Zed question', '${tool}', 'x', 1)`); };
  const pearl = (w) => w.mail.filter((m) => m.subject === 'Ask Pearl is not keeping up');
  const w = world();
  logged(w, 6, 'who_owes');
  logged(w, 2, 'not_sure');
  await w.run();
  must(pearl(w).length === 0, 'exactly a quarter "not sure" sent the Pearl email');
  logged(w, 1, 'not_sure');
  const failed = await w.run({ sendFails: true });
  must(/PEARL_SIGNAL_NOT_SENT/.test(failed.log), 'a Pearl email that could not go out said nothing');
  await w.run();
  const [mail] = pearl(w);
  must(pearl(w).length === 1 && mail.to === OWNER && mail.text.includes('Typed questions in the last 7 days: 9') && mail.text.includes('Answered "not sure": 3') && !/Zed|Valerie/.test(JSON.stringify(mail)), `the Pearl email: ${JSON.stringify(pearl(w))}`);
  await w.run({ nowMs: NOW + 3600000 });
  must(pearl(w).length === 1, 'the Pearl email was sent again within the week');
  logged(w, 8, 'not_sure', NOW + 7 * 86400000);
  await w.run({ nowMs: NOW + 7 * 86400000 + 3600000 });
  must(pearl(w).length === 2, 'a week later it is still not keeping up and nothing was sent');

  const few = world();
  logged(few, 7, 'not_sure');
  await few.run();
  must(pearl(few).length === 0, 'seven questions raised the alarm');
  const down = world();
  logged(down, 1, 'no_model', NOW - 86400000);
  logged(down, 1, 'no_model', NOW - 2 * 86400000);
  logged(down, 5, 'no_model', NOW - 8 * 86400000);
  await down.run();
  must(pearl(down).length === 0, 'two days with no model (or old ones) raised the alarm');
  logged(down, 1, 'no_model');
  await down.run();
  must(pearl(down).length === 1 && pearl(down)[0].text.includes('Days with no model to read a question: 3'), 'three days with no model sent nothing');
}

if (fails.length) { console.error(`validate:request-form-watch FAILED (${fails.length} of ${checks}):\n- ${fails.join('\n- ')}`); process.exit(1); }
console.log(`validate:request-form-watch OK (${checks} checks)`);
