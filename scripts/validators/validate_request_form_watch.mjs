#!/usr/bin/env node
/**
 * The hourly request-form watch and the TEST cleanup (owner, 9 Dec 2026: "i want no more failrues
 * with that form"). Over a fresh local database (never production) and fake Cloudflare / GitHub
 * answers, fails when:
 *  1. GET /api/form-health answers without its own token, with a wrong one, on a bad window, or
 *     with zeros when the database cannot be read; leaves out a saved (or deleted, or TEST) request;
 *     counts a robot as a person; misses "went through later"; or shows anything a customer typed;
 *  2. a try with no name, phone or ID photo is not marked no_details (so the watch would raise a
 *     robot as a lost customer), or a person's try is;
 *  3. the watch misses a person's try, a 5xx, or a "received" with no saved row; alerts on a robot,
 *     a TEST try, or a request saved a minute after the hour (clock skew);
 *  4. Cloudflare or the database unreadable, sampled, or a secret missing ends in anything but a
 *     NAMED STOP (exit 2); an alert it cannot file is not exit 3; an alert already filed is filed again;
 *  5. the cleanup touches a request not marked TEST, with a real email, a payment, a sent invoice
 *     or the wrong receipt; or, on a TEST one, leaves its photos, draft invoice, bookings or hold;
 *  6. the workflow is not hourly in Central time, or does not run the watch with its secrets.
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
const W = await mod('scripts/ops/request_form_watch.mjs');
const D = await mod('scripts/ops/delete_test_request.mjs');
const TOKEN = 'form-health-token-for-tests-only-0123456789';
const sqlT = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const H = Date.parse('2026-12-09T15:00:00Z'); // the watch runs at 15:20Z: hours 12, 13, 14Z
const NOW = H + 20 * 60000;

// ---- 1. /api/form-health -------------------------------------------------------------------------
const db = makeDb();
const env = { ...makeEnv(db), FORM_HEALTH_TOKEN: TOKEN };
const ins = (at, name, email, extra = '') => db.raw.exec(`INSERT INTO requests (request_key, source, submitted_at, services, name, email, phone, answers${extra ? ', deleted_at' : ''}) VALUES ('site|${at}|${email}', 'site', '${at}', '["porch"]', '${name}', '${email}', '9015550100', '[]'${extra ? `, '${extra}'` : ''})`);
ins(sqlT(H - 150 * 60000), 'Dana Real', 'dana@example.com');
ins(sqlT(H - 100 * 60000), 'Gone Card', 'gone@example.com', sqlT(H));
ins(sqlT(H - 30 * 60000), 'TEST watch', 'test@example.com');
ins(sqlT(H - 25 * 60000), 'Later Person', 'later@example.com');
const fail = async (at, outcome, reasons, email, isTest = 0) => db.raw.exec(`INSERT INTO form_failures (at, outcome, reasons, browser, ip_hash, email_hash, is_test) VALUES ('${sqlT(at)}', '${outcome}', '${JSON.stringify(reasons)}', 'Safari on iPhone', 'h', ${email ? `'${await FF.hashEmail(env, email)}'` : 'NULL'}, ${isTest})`);
await fail(H - 170 * 60000, 'dropped', ['honeypot'], null);
await fail(H - 160 * 60000, 'refused', ['page_missing', 'no_details'], null);
await fail(H - 140 * 60000, 'refused', ['dob', 'id_photo'], 'lost@example.com');
await fail(H - 40 * 60000, 'refused', ['phone'], 'later@example.com');
await fail(H - 35 * 60000, 'refused', ['dob'], 'test@example.com', 1);
const call = async (qs, auth = `Bearer ${TOKEN}`, e = env) => {
  const res = await FH.handleFormHealth({ request: new Request(`https://porchandparty901.com/api/form-health?${qs}`, { headers: auth ? { Authorization: auth } : {} }), env: e });
  return { status: res.status, body: await res.json().catch(() => null), cache: res.headers.get('Cache-Control') };
};
const win = `from=${new Date(H - 3 * 3600000 - 120000).toISOString()}&to=${new Date(H + 120000).toISOString()}`;
must((await call(win, null)).status === 401, 'form-health answered without a token');
must((await call(win, 'Bearer wrong-token-wrong-token-wrong-token')).status === 401, 'form-health answered a wrong token');
must((await call(win, `Bearer ${TOKEN}`, { ...env, FORM_HEALTH_TOKEN: undefined })).status === 401, 'form-health answered with its secret not set');
must((await call(win, `Bearer ${env.PNP_ADMIN_PASSWORD}`)).status === 401, 'form-health took the /admin password as its token');
must((await call(`from=${new Date(H).toISOString()}&to=${new Date(H + 27 * 3600000).toISOString()}`)).status === 400, 'form-health took a window over 26 hours');
must((await call('from=nonsense&to=x')).status === 400, 'form-health took a window that is not ISO times');
const ok = await call(win);
const b = ok.body || {};
must(ok.status === 200 && ok.cache === 'no-store', `form-health did not answer 200 no-store (${ok.status})`);
must(Array.isArray(b.saved_at) && b.saved_at.length === 4, `saved_at should hold all 4 website requests incl. deleted and TEST (got ${JSON.stringify(b.saved_at)})`);
must(Array.isArray(b.dropped_at) && b.dropped_at.length === 1, `dropped_at should hold the one spam-trap robot (got ${JSON.stringify(b.dropped_at)})`);
const tries = b.tries || [];
must(tries.length === 3, `tries should hold the 3 person tries, robots left out (got ${tries.length})`);
must(!tries.some((t) => t.outcome === 'dropped' || t.reasons.includes('no_details')), 'a robot try is listed as a person');
const lost = tries.find((t) => t.reasons.includes('id_photo'));
const later = tries.find((t) => t.reasons.join() === 'phone');
must(lost && lost.went_through_later === false && later && later.went_through_later === true, `went_through_later is wrong (lost ${lost && lost.went_through_later}, later ${later && later.went_through_later})`);
must(tries.some((t) => t.test === true) && tries.filter((t) => t.test).length === 1, 'the TEST try is not flagged test');
const flat = JSON.stringify(b);
const leaked = ['Dana', 'dana@', 'lost@', 'later@', '9015550100', 'site|', 'TEST watch', await FF.hashEmail(env, 'lost@example.com')].filter((x) => flat.includes(x));
must(!leaked.length, `form-health shows what a customer typed or a hash/key: ${leaked.join(', ')}`);
{
  const broken = { ...env, DB: { prepare: () => { throw new Error('TEST D1 outage'); } } };
  const realErr = console.error; console.error = () => {};
  let r; try { r = await call(win, `Bearer ${TOKEN}`, broken); } finally { console.error = realErr; }
  must(r.status === 503 && !(r.body && r.body.saved_at), `an unreadable database answered ${r.status} instead of 503 (never zeros)`);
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

// ---- 3. decide() -----------------------------------------------------------------------------------
const { hours } = W.windowOf(NOW);
must(hours.length === 3 && hours[0] === H - 3 * 3600000 && hours[2] === H - 3600000, 'the window is not the last 3 whole hours');
const health = (over = {}) => ({ saved_at: [], dropped_at: [], tries: [], ...over });
const keys = (r) => r.alerts.map((a) => a.key).sort().join(',');
const h12 = hours[0]; const h14 = hours[2];
const iso = (ms) => new Date(ms).toISOString();
must(keys(W.decide({ hours, cf: [{ hour: h12, status: 303, count: 1 }], health: health({ dropped_at: [iso(h12 + 60000)] }) })) === '', 'a spam-trap robot answered "received" raised an alert');
must(keys(W.decide({ hours, cf: [{ hour: h12, status: 303, count: 1 }], health: health({ saved_at: [iso(h12 + 600000)] }) })) === '', 'a saved request raised a gap alert');
must(keys(W.decide({ hours, cf: [{ hour: h14, status: 303, count: 1 }], health: health({ saved_at: [iso(H + 50000)] }) })) === '', 'a request saved 50 seconds after the hour (clock skew) raised a gap alert');
must(keys(W.decide({ hours, cf: [{ hour: h14, status: 303, count: 2 }], health: health({ saved_at: [iso(h14 + 60000)] }) })) === `gap:${iso(h14).slice(0, 13)}`, 'two "received" with one saved row raised no gap alert');
must(keys(W.decide({ hours, cf: [{ hour: h12, status: 502, count: 1 }, { hour: h12, status: 400, count: 3 }], health: health() })) === `5xx:${iso(h12).slice(0, 13)}`, 'a 5xx on POST /request raised no alert (or a 400 did)');
const tri = (id, at, o = {}) => ({ id, at: iso(at), outcome: 'refused', reasons: ['dob'], browser: 'Safari on iPhone', test: false, went_through_later: false, ...o });
const rd = W.decide({ hours, cf: [], health: health({ tries: [tri(7, h14 + 60000), tri(8, h14 + 120000, { test: true }), tri(9, h12 - 60000)] }) });
must(keys(rd) === 'try:7', `the try alerts are wrong: want try:7 only (a TEST try and one before the window are not alerts), got ${keys(rd)}`);
must(/not on \/admin yet/.test(rd.alerts[0].text) && /dob/.test(rd.alerts[0].text) && /Central/.test(rd.alerts[0].text), `the try alert does not say it is not on /admin, what stopped it and when (${rd.alerts[0].text})`);
must(/went through later/.test(W.decide({ hours, cf: [], health: health({ tries: [tri(10, h14, { went_through_later: true })] }) }).alerts[0].text), 'a try that went through later does not say so');
must(rd.census.testTries === 1 && rd.census.tries === 1, 'the census does not count tries and TEST tries');

// ---- 4. run(): named stops, filing, no repeats --------------------------------------------------------
const zone = { success: true, result: [{ id: 'zone1' }] };
const cfRows = (groups) => ({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: groups }] } } });
const okGroups = [{ count: 1, avg: { sampleInterval: 1 }, dimensions: { datetimeHour: iso(h14), edgeResponseStatus: 303 } }];
const issues = [];
function fakeFetch({ cf = cfRows(okGroups), healthBody = health({ saved_at: [iso(h14 + 60000)] }), healthStatus = 200, ghDown = false, cfDown = false } = {}) {
  return async (url, init = {}) => {
    const u = String(url);
    const j = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/zones?name=')) { if (cfDown) throw new Error('network down'); return j(zone); }
    if (u.endsWith('/graphql')) return j(cf);
    if (u.includes('/api/form-health')) return j(healthBody, healthStatus);
    if (u.startsWith('https://api.github.com/')) {
      if (ghDown) return j({ message: 'down' }, 502);
      // Like GitHub: state=open lists every open issue; since= lists only issues updated since then.
      const since = /since=([^&]+)/.exec(u);
      if (/\/issues\?state=(all|open)/.test(u)) return j(issues.filter((i) => (/state=open/.test(u) ? i.state === 'open' : true) && (!since || i.updated >= Date.parse(decodeURIComponent(since[1])))).map((i) => ({ ...i, comments: i.comments.length })));
      const m = /\/issues\/(\d+)\/comments/.exec(u);
      if (m && (init.method || 'GET') === 'GET') return j(issues[Number(m[1]) - 1].comments.map((body) => ({ body })));
      if (m) { issues[Number(m[1]) - 1].comments.push(JSON.parse(init.body).body); issues[Number(m[1]) - 1].updated = fake.now; return j({ html_url: 'c' }); }
      if (/\/issues$/.test(u)) { const b2 = JSON.parse(init.body); issues.push({ number: issues.length + 1, title: b2.title, body: b2.body, state: 'open', comments: [], updated: fake.now }); return j({ html_url: 'i' }); }
    }
    return j({}, 404);
  };
}
const goodEnv = { FORM_HEALTH_TOKEN: TOKEN, CF_API_TOKEN: 'cf', GITHUB_TOKEN: 'gh', GITHUB_REPOSITORY: 'o/r' };
const fake = { now: NOW };
const runOnce = async (opts, e = goodEnv, nowMs = NOW) => { fake.now = nowMs; const lines = []; const code = await W.run({ env: e, fetchFn: fakeFetch(opts), nowMs, log: (l) => lines.push(l) }); return { code, out: lines.join('\n') }; };
{
  const r = await runOnce({});
  must(r.code === 0 && /^OUTPUT 1 POST \/request answers checked/m.test(r.out) && /alerts 1/.test(r.out) === false, `a clean window did not end 0 with its OUTPUT census (code ${r.code}: ${r.out})`);
}
for (const [label, opts, reason, e] of [
  ['Cloudflare down', { cfDown: true }, 'CF_UNREADABLE'],
  ['Cloudflare GraphQL error', { cf: { errors: [{ message: 'not authorized' }] } }, 'CF_UNREADABLE'],
  ['Cloudflare no data', { cf: { data: null } }, 'CF_UNREADABLE'],
  ['Cloudflare sampled', { cf: cfRows([{ ...okGroups[0], avg: { sampleInterval: 10 } }]) }, 'CF_SAMPLED'],
  ['form-health 401', { healthStatus: 401, healthBody: { error: 'unauthorized' } }, 'D1_UNREADABLE'],
  ['form-health 503', { healthStatus: 503, healthBody: { error: 'could not read the database' } }, 'D1_UNREADABLE'],
  ['form-health wrong shape', { healthBody: { saved_at: 3 } }, 'D1_UNREADABLE'],
  ['secret missing', {}, 'MISSING_SECRET', { ...goodEnv, FORM_HEALTH_TOKEN: '' }],
]) {
  const before = issues.length;
  const r = await runOnce(opts, e);
  must(r.code === 2 && r.out.includes(`NAMED STOP [${reason}]`) && !/^OUTPUT/m.test(r.out), `${label}: want exit 2 NAMED STOP [${reason}], got ${r.code}: ${r.out}`);
  must(issues.length >= before && issues.some((i) => [i.body, ...i.comments].some((t) => t.includes(`stop:${reason}:`))), `${label}: the named stop was not filed as an issue`);
}
// A long outage: the open "watch stopped" issue goes quiet, yet the same Central day never opens another.
issues.length = 0;
{
  await runOnce({ cfDown: true });
  const first = issues.length; const comments = issues.map((i) => i.comments.length).join();
  await runOnce({ cfDown: true }, goodEnv, NOW + 6 * 3600000);
  must(first === 1 && issues.length === 1 && issues.map((i) => i.comments.length).join() === comments, `a 6-hour outage filed the same stop again (issues ${issues.length}, comments ${issues.map((i) => i.comments.length)})`);
  await runOnce({ cfDown: true }, goodEnv, NOW + 24 * 3600000);
  must(issues.length === 1 && issues[0].comments.length === 1, 'the next Central day of the same outage was not added to the open issue');
}
issues.length = 0;
{
  const lostTry = health({ saved_at: [iso(h14 + 60000)], tries: [tri(41, h14 + 90000)] });
  const r1 = await runOnce({ healthBody: lostTry });
  must(r1.code === 1 && issues.length === 1 && issues[0].body.includes('watch-key:try:41') && issues[0].title.startsWith(W.TITLE), `a lost try was not filed as a new issue with exit 1 (code ${r1.code}, issues ${issues.length})`);
  const r2 = await runOnce({ healthBody: lostTry });
  must(r2.code === 0 && issues.length === 1 && issues[0].comments.length === 0, `the same alert was filed twice (code ${r2.code}, comments ${issues[0].comments.length})`);
  const r3 = await runOnce({ healthBody: { ...lostTry, tries: [...lostTry.tries, tri(42, h14 + 99000)] } });
  must(r3.code === 1 && issues.length === 1 && issues[0].comments.length === 1 && issues[0].comments[0].includes('try:42') && !issues[0].comments[0].includes('try:41'), 'a new alert was not added to the open issue (or repeated the old one)');
  const r4 = await runOnce({ healthBody: lostTry, ghDown: true });
  must(r4.code === 3 && r4.out.includes('NAMED STOP [ALERT_NOT_FILED]'), `an alert that could not be filed did not end NAMED STOP [ALERT_NOT_FILED] exit 3 (${r4.code}: ${r4.out})`);
  must(!/@[a-z0-9.-]+\.[a-z]/i.test(issues.map((i) => i.body + i.comments.join()).join()), 'an alert holds an email address');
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

// ---- 6. the workflow ------------------------------------------------------------------------------
{
  const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/request-form-watch.yml'), 'utf8');
  must(/cron: "20 \* \* \* \*"\s*\n\s*timezone: America\/Chicago/.test(wf), 'the watch is not hourly on the Central clock');
  must(/node scripts\/ops\/request_form_watch\.mjs/.test(wf) && /FORM_HEALTH_TOKEN: \$\{\{ secrets\.FORM_HEALTH_TOKEN \}\}/.test(wf) && /CF_API_TOKEN: \$\{\{ secrets\./.test(wf) && /issues: write/.test(wf), 'the workflow does not run the watch with its secrets and issue permission');
  must(!/continue-on-error|\|\| true/.test(wf), 'the workflow can hide a red watch run');
  must(/request-form-watch\.yml/.test(fs.readFileSync(path.join(ROOT, 'docs/SCHEDULE.md'), 'utf8')), 'docs/SCHEDULE.md does not list the watch');
}

if (fails.length) { console.error(`validate:request-form-watch FAILED (${fails.length} of ${checks}):\n- ${fails.join('\n- ')}`); process.exit(1); }
console.log(`validate:request-form-watch OK (${checks} checks)`);
