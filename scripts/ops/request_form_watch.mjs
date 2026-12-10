#!/usr/bin/env node
// Hourly request-form watch (owner, 9 Dec 2026: "i want no more failrues with that form").
// Runs on GitHub Actions (request-form-watch.yml), never on her Mac. Every run reads the last 3
// whole clock hours from TWO sources and compares them:
//   - Cloudflare's own count of POST /request answers by status (zone GraphQL analytics), and
//   - the site's database counts (GET /api/form-health, functions/_lib/form-health.mjs).
// It raises an alert (a GitHub issue, which GitHub emails her) when, in any of those hours:
//   1. a person's try did not go through (a form_failures row that is not a robot and not TEST, or
//      a person's try counted past that table's flood limit, form_failure_skips);
//   2. Cloudflare saw a 5xx answer to POST /request;
//   3. Cloudflare answered "received" (303) more times than the database saved requests plus
//      spam-trap robots, rows or counted past the flood limit (each hour padded 2 minutes each
//      side for clock skew), so a robot flood never reads as a lost request.
// The window overlaps three hours so a skipped or late GitHub run loses nothing; every alert
// carries a key (try:<id>, 5xx:<hour>, gap:<hour>) and a key already in a watch issue is never
// raised twice.
// Rule 0: it never passes silently. A source it cannot read, a sampled Cloudflare count, or a
// missing secret is a NAMED STOP (exit 2) and is filed as an issue too (once a Central day per reason);
// an alert it cannot file is NAMED STOP [ALERT_NOT_FILED] (exit 3). New alerts filed = exit 1.
// Census line every run: OUTPUT <n> POST /request answers checked ...
// Private: the issue holds times, counts, field names and the browser family only (public repo).
//
// usage: node scripts/ops/request_form_watch.mjs [--dry-run] [--now <ISO>]
// env:   FORM_HEALTH_TOKEN, CF_API_TOKEN (zone analytics read), GITHUB_TOKEN, GITHUB_REPOSITORY,
//        optional CF_ZONE (porchandparty901.com), SITE (https://porchandparty901.com)
import { pathToFileURL } from 'node:url';

export const HOURS = 3;
export const PAD_MS = 2 * 60000;
export const TITLE = 'Request form watch';
const HOUR_MS = 3600000;
const KEY_RE = /<!-- watch-key:([^ ]+) -->/g;

export class NamedStop extends Error {
  constructor(reason, detail) { super(`NAMED STOP [${reason}] ${detail}`); this.reason = reason; }
}

export function windowOf(nowMs) {
  const end = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
  const start = end - HOURS * HOUR_MS;
  const hours = [];
  for (let h = start; h < end; h += HOUR_MS) hours.push(h);
  return { start, end, hours };
}

const central = (ms, opts = {}) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...opts });
const hourKey = (ms) => new Date(ms).toISOString().slice(0, 13);
const OUTCOME = {
  refused: 'they saw the form again with what to fix',
  paused: 'they were asked to call or text (too many tries from one connection)',
  error: 'our website had a problem saving it; they were asked to call or text',
};

// Pure: the alerts for one window. cf = [{hour: ms, status: n, count: n}], health = /api/form-health.
export function decide({ hours, cf, health }) {
  const alerts = [];
  const savedMs = health.saved_at.map(Date.parse);
  const droppedMs = health.dropped_at.map(Date.parse);
  const census = { answers: 0, received: 0, errors5xx: 0, saved: 0, robots: 0, tries: 0, testTries: 0 };
  const start = hours[0]; const end = hours[hours.length - 1] + HOUR_MS;
  census.saved = savedMs.filter((t) => t >= start && t < end).length;
  census.robots = droppedMs.filter((t) => t >= start && t < end).length;
  for (const h of hours) {
    const rows = cf.filter((r) => r.hour === h);
    const n = (pred) => rows.filter(pred).reduce((a, r) => a + r.count, 0);
    const all = n(() => true); const got = n((r) => r.status === 303); const bad = n((r) => r.status >= 500);
    census.answers += all; census.received += got; census.errors5xx += bad;
    const span = (t) => t >= h - PAD_MS && t < h + HOUR_MS + PAD_MS;
    // Robots past the failure table's caps were still answered "received": their hourly count matches them.
    const skip = (health.skipped || []).find((k) => Date.parse(k.hour) === h) || { robots: 0, people: 0 };
    const matched = savedMs.filter(span).length + droppedMs.filter(span).length + skip.robots;
    const when = `${central(h)}–${central(h + HOUR_MS, { weekday: undefined, month: undefined, day: undefined })} Central`;
    if (bad > 0) alerts.push({ key: `5xx:${hourKey(h)}`, text: `**${when}:** the website answered ${bad} request-form send${bad === 1 ? '' : 's'} with an error (5xx). Whoever sent then saw an error page. Check /admin → "Tried to send but didn't go through".` });
    if (skip.people > 0) alerts.push({ key: `skip:${hourKey(h)}`, text: `**${when}:** ${skip.people} ${skip.people === 1 ? 'try' : 'tries'} by someone who typed their details did not go through, past the failure log's flood limit, so no detail was kept. Check /admin and the newest requests; a flood of tries this hour is worth a look.` });
    if (got > matched) alerts.push({ key: `gap:${hourKey(h)}`, text: `**${when}:** Cloudflare told ${got} sender${got === 1 ? '' : 's'} "received", but only ${matched} ${matched === 1 ? 'was' : 'were'} saved or caught as a robot. A request may be lost: check /admin and the newest requests.` });
  }
  for (const t of health.tries) {
    const at = Date.parse(t.at);
    if (!(at >= start && at < end)) continue;
    if (t.test) { census.testTries += 1; continue; }
    census.tries += 1;
    const why = t.reasons.length ? ` Stopped by: ${t.reasons.join(', ')}.` : '';
    const status = t.went_through_later ? 'It went through later from the same email, so nothing is lost, but the form stopped them first.' : 'It is **not on /admin yet**: look in /admin → "Tried to send but didn\'t go through"; if she gave her email, "Check this email" finds it.';
    alerts.push({ key: `try:${t.id}`, text: `**${central(at)} Central** · ${t.browser}: someone tried to send a request and ${OUTCOME[t.outcome] || t.outcome}.${why} ${status}` });
  }
  return { alerts, census };
}

// ---- sources ---------------------------------------------------------------------------------------
async function getJson(fetchFn, url, init, reason, what) {
  let res; let body;
  try { res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(30000) }); body = await res.json(); } catch (e) {
    throw new NamedStop(reason, `${what}: ${String((e && e.message) || e).slice(0, 120)}`);
  }
  if (!res.ok) throw new NamedStop(reason, `${what}: HTTP ${res.status}`);
  return body;
}

export async function readCloudflare(fetchFn, { token, zone, start, end }) {
  const auth = { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } };
  const z = await getJson(fetchFn, `https://api.cloudflare.com/client/v4/zones?name=${encodeURIComponent(zone)}`, auth, 'CF_UNREADABLE', 'zone lookup');
  const zoneTag = z && z.success && z.result && z.result[0] && z.result[0].id;
  if (!zoneTag) throw new NamedStop('CF_UNREADABLE', `zone ${zone} not visible to the token`);
  const query = `query($z:String!,$a:Time!,$b:Time!){viewer{zones(filter:{zoneTag:$z}){httpRequestsAdaptiveGroups(limit:1000,filter:{datetime_geq:$a,datetime_lt:$b,clientRequestHTTPMethodName:"POST",clientRequestPath_in:["/request","/request/"]}){count avg{sampleInterval} dimensions{datetimeHour edgeResponseStatus}}}}}`;
  const g = await getJson(fetchFn, 'https://api.cloudflare.com/client/v4/graphql', { ...auth, method: 'POST', body: JSON.stringify({ query, variables: { z: zoneTag, a: new Date(start).toISOString(), b: new Date(end).toISOString() } }) }, 'CF_UNREADABLE', 'analytics');
  if (g.errors && g.errors.length) throw new NamedStop('CF_UNREADABLE', `analytics: ${String(g.errors[0].message).slice(0, 120)}`);
  const groups = g && g.data && g.data.viewer && g.data.viewer.zones && g.data.viewer.zones[0] && g.data.viewer.zones[0].httpRequestsAdaptiveGroups;
  if (!Array.isArray(groups)) throw new NamedStop('CF_UNREADABLE', 'analytics answered with no data');
  if (groups.length >= 1000) throw new NamedStop('CF_UNREADABLE', 'more than 1000 groups (not a full count)');
  // A sampled count is an estimate: never compared as if exact.
  const sampled = groups.find((r) => r.avg && r.avg.sampleInterval > 1);
  if (sampled) throw new NamedStop('CF_SAMPLED', `Cloudflare sampled POST /request (interval ${sampled.avg.sampleInterval}); counts are estimates`);
  return groups.map((r) => ({ hour: Date.parse(r.dimensions.datetimeHour), status: Number(r.dimensions.edgeResponseStatus), count: Number(r.count) }));
}

export async function readHealth(fetchFn, { site, token, start, end }) {
  const url = `${site}/api/form-health?from=${new Date(start - PAD_MS).toISOString()}&to=${new Date(end + PAD_MS).toISOString()}`;
  const h = await getJson(fetchFn, url, { headers: { Authorization: `Bearer ${token}` } }, 'D1_UNREADABLE', 'form-health');
  if (!h || !Array.isArray(h.saved_at) || !Array.isArray(h.dropped_at) || !Array.isArray(h.tries)) throw new NamedStop('D1_UNREADABLE', 'form-health answered in the wrong shape');
  return h;
}

// ---- alerts: GitHub issues ---------------------------------------------------------------------------
export async function fileAlerts(fetchFn, { token, repo, alerts, since, heading }) {
  const api = (path, init = {}) => getJson(fetchFn, `https://api.github.com/repos/${repo}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' } }, 'ALERT_NOT_FILED', `GitHub ${init.method || 'GET'} ${path.split('?')[0]}`);
  // Every OPEN watch issue (however long it has been quiet), plus any touched since `since`.
  const byNo = new Map();
  for (const i of [...await api('/issues?state=open&per_page=100'), ...await api(`/issues?state=all&per_page=100&since=${new Date(since).toISOString()}`)]) byNo.set(i.number, i);
  const issues = [...byNo.values()].filter((i) => !i.pull_request && String(i.title).startsWith(TITLE));
  const seen = new Set();
  for (const i of issues) {
    for (const m of String(i.body || '').matchAll(KEY_RE)) seen.add(m[1]);
    if (i.comments) for (const c of await api(`/issues/${i.number}/comments?per_page=100`)) for (const m of String(c.body || '').matchAll(KEY_RE)) seen.add(m[1]);
  }
  const fresh = alerts.filter((a) => !seen.has(a.key));
  if (!fresh.length) return { filed: 0, already: alerts.length, url: null };
  const body = `${heading}\n\n${fresh.map((a) => `- ${a.text} <!-- watch-key:${a.key} -->`).join('\n')}\n\n_Hourly watch, request-form-watch.yml. Close this issue once checked; a new problem opens a new one._`;
  const open = issues.find((i) => i.state === 'open');
  const out = open ? await api(`/issues/${open.number}/comments`, { method: 'POST', body: JSON.stringify({ body }) })
    : await api('/issues', { method: 'POST', body: JSON.stringify({ title: `${TITLE}: a request may not have come through`, body }) });
  return { filed: fresh.length, already: alerts.length - fresh.length, url: out.html_url || null };
}

// ---- run -------------------------------------------------------------------------------------------
export async function run({ env = process.env, fetchFn = fetch, nowMs = Date.now(), dryRun = false, log = console.log } = {}) {
  const { start, end, hours } = windowOf(nowMs);
  const gh = { token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY, since: start - HOUR_MS };
  const stopIssue = async (stop) => {
    if (dryRun || !gh.token || !gh.repo) return;
    const day = new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
    try { await fileAlerts(fetchFn, { ...gh, since: nowMs - 26 * HOUR_MS, alerts: [{ key: `stop:${stop.reason}:${day}`, text: `The watch could not check the form: ${stop.message}. Until this is fixed, nothing is watching for lost requests.` }], heading: '**The hourly request-form watch stopped.**' }); } catch { /* the red run is the signal */ }
  };
  try {
    const missing = ['FORM_HEALTH_TOKEN', 'CF_API_TOKEN', ...(dryRun ? [] : ['GITHUB_TOKEN', 'GITHUB_REPOSITORY'])].filter((k) => !env[k]);
    if (missing.length) throw new NamedStop('MISSING_SECRET', missing.join(', '));
    const cf = await readCloudflare(fetchFn, { token: env.CF_API_TOKEN, zone: env.CF_ZONE || 'porchandparty901.com', start, end });
    const health = await readHealth(fetchFn, { site: env.SITE || 'https://porchandparty901.com', token: env.FORM_HEALTH_TOKEN, start, end });
    const { alerts, census } = decide({ hours, cf, health });
    log(`OUTPUT ${census.answers} POST /request answers checked, ${central(start)} to ${central(end)} Central (received ${census.received}, saved ${census.saved}, robots ${census.robots}, 5xx ${census.errors5xx}, tries not through ${census.tries}, TEST tries ${census.testTries}); alerts ${alerts.length}`);
    if (!alerts.length) return 0;
    for (const a of alerts) log(`ALERT ${a.key}`);
    if (dryRun) { log('dry run: no issue filed'); return 1; }
    const r = await fileAlerts(fetchFn, { ...gh, alerts, heading: '**The request form may have lost or refused someone.** Each line is one thing the hourly watch saw.' });
    log(r.filed ? `FILED ${r.filed} new alert(s) ${r.url || ''} (${r.already} already reported)` : `all ${r.already} alert(s) already reported`);
    return r.filed ? 1 : 0;
  } catch (e) {
    if (!(e instanceof NamedStop)) e = new NamedStop('WATCH_CRASHED', String((e && e.message) || e).slice(0, 160));
    log(e.message);
    if (e.reason !== 'ALERT_NOT_FILED') await stopIssue(e);
    return e.reason === 'ALERT_NOT_FILED' ? 3 : 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const now = arg('--now') ? Date.parse(arg('--now')) : Date.now();
  process.exitCode = await run({ nowMs: now, dryRun: process.argv.includes('--dry-run') });
}
