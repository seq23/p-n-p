// Hourly request-form watch (owner, 9 Dec 2026: "i want no more failrues with that form").
// Runs inside the pnp-mailer Worker on its own Cloudflare cron, at :20 past every hour (UTC), so
// it fires on time (GitHub's hourly schedule skipped hours on this account, 10 Dec 2026). Every run
// reads the last 3 whole clock hours from TWO sources and compares them:
//   - Cloudflare's own count of POST /request answers by status (zone GraphQL analytics), and
//   - the site's database counts (formHealth, functions/_lib/form-health.mjs, read straight from D1).
// It emails an alert the same hour when, in any of those hours:
//   1. a person's try did not go through (a form_failures row that is not a robot and not TEST, or
//      a person's try counted past that table's flood limit, form_failure_skips);
//   2. Cloudflare saw a 5xx answer to POST /request;
//   3. Cloudflare answered "received" (303) more times than the database saved requests plus
//      spam-trap robots, rows or counted past the flood limit (each hour padded 2 minutes each
//      side for clock skew), so a robot flood never reads as a lost request.
// Who hears: a lost or refused request goes to the owner's alert inbox (Worker secret
// WATCH_ALERT_TO, from the vault, never in code) and to Valerie's day-list inbox (settings
// day_list_email, set in /admin), so she can reach out that hour. "The watch itself stopped" goes to
// the owner's inbox only.
// Never a flood: every alert has a key (try:<id>, 5xx:<hour>, gap:<hour>, skip:<hour>) kept in D1
// (form_watch_alerts, migration 0033) and is emailed once. An hourly problem that goes on hour after
// hour is one outage: emailed when it starts and again at most once a day while it lasts. A stop is
// emailed once a Central day per reason. At most one email per inbox per run.
// Rule 0: it never passes silently. A source it cannot read, a sampled Cloudflare count or a missing
// secret is a NAMED STOP (emailed); an email that cannot go out is NAMED STOP [ALERT_NOT_SENT], and
// its alerts are not marked sent, so the next run tries again. Every run writes one form_watch_runs
// row (census, alerts, emailed, stop) and logs: OUTPUT <n> POST /request answers checked ...
// Who to call back (owner, 10 Dec 2026: "it should have the actual details of the person in the
// email for me to quickly view"): a person's try carries the name, a tap-to-call phone, the email,
// the event and what they asked for, as typed (form_failures, migration 0034), and the time in
// Central. A TEST try (the word TEST in capitals in the name) goes to the owner's inbox only, marked
// TEST in the subject and the line, never to Valerie.

export const HOURS = 3;
export const PAD_MS = 2 * 60000;
export const KEEP_DAYS = 30;
export const WATCH_CRON = '20 * * * *';
import { whyWords, eventDateWords, purgeOld } from './form-failures.mjs';
import { purgePearl, pearlSignal } from './pearl.mjs';

const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;
const ADMIN = 'https://porchandparty901.com/admin';
// Kinds that describe an hour: the same kind in back-to-back hours is one outage.
const HOURLY = new Set(['5xx', 'gap', 'skip']);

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
const centralDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const OUTCOME = {
  refused: 'they saw the form again with what to fix',
  paused: 'they were asked to call or text (too many tries from one connection)',
  error: 'our website had a problem saving it; they were asked to call or text',
};

// Pure: the alerts for one window. cf = [{hour: ms, status: n, count: n}], health = formHealth().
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
    census.robots += skip.robots;
    const matched = savedMs.filter(span).length + droppedMs.filter(span).length + skip.robots;
    const when = `${central(h)}–${central(h + HOUR_MS, { weekday: undefined, month: undefined, day: undefined })} Central`;
    if (bad > 0) alerts.push({ key: `5xx:${hourKey(h)}`, hour: h, text: `**${when}:** the website answered ${bad} request-form send${bad === 1 ? '' : 's'} with an error (5xx). Whoever sent then saw an error page. Check /admin/tried.` });
    if (skip.people > 0) alerts.push({ key: `skip:${hourKey(h)}`, hour: h, text: `**${when}:** ${skip.people} ${skip.people === 1 ? 'try' : 'tries'} by someone who typed their details did not go through, past the failure log's flood limit, so no detail was kept. Check /admin and the newest requests; a flood of tries this hour is worth a look.` });
    if (got > matched) alerts.push({ key: `gap:${hourKey(h)}`, hour: h, text: `**${when}:** the website told ${got} sender${got === 1 ? '' : 's'} "received", but only ${matched} ${matched === 1 ? 'was' : 'were'} saved or caught as a robot. A request may be lost: check /admin and the newest requests.` });
  }
  for (const t of health.tries) {
    const at = Date.parse(t.at);
    if (!(at >= start && at < end)) continue;
    if (t.test) census.testTries += 1; else census.tries += 1;
    const p = t.person || {};
    const who = p.name ? `**${p.name}**` : 'Someone (no name typed)';
    const why = t.reasons.length ? ` What stopped it: ${whyWords(t.reasons)}` : '';
    const status = t.went_through_later ? 'It went through later from the same email, so nothing is lost, but the form stopped them first.' : 'It is **not on the main page**: every try is on /admin/tried.';
    alerts.push({ key: `try:${t.id}`, later: Boolean(t.went_through_later), test: Boolean(t.test), person: p,
      text: `${t.test ? 'TEST: ' : ''}**${central(at)} Central** · ${who} tried to send a request and ${OUTCOME[t.outcome] || t.outcome}.${why} ${status}` });
  }
  return { alerts, census };
}

// ---- Cloudflare ------------------------------------------------------------------------------------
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

// ---- the email ------------------------------------------------------------------------------------
const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const plain = (s) => String(s).replace(/\*\*/g, '');
const rich = (s) => escHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\/admin(\/tried)?/, (m) => `<a href="${ADMIN}${m.slice(6)}">${m}</a>`);
// The person's contact lines under a try: a tap-to-call phone, the email, the event and the ask.
const telOf = (v) => String(v || '').replace(/[^\d+]/g, '');
function personBits(p) {
  if (!p) return [];
  return [
    p.phone ? ['Phone', p.phone, telOf(p.phone) ? `tel:${telOf(p.phone)}` : ''] : null,
    p.email ? ['Email', p.email, /^[^\s@"<>]+@[^\s@"<>]+$/.test(p.email) ? `mailto:${p.email}` : ''] : null,
    p.asked ? ['Asked for', p.asked, ''] : null,
    p.event_type ? ['Event', p.event_type, ''] : null,
    p.event_date ? ['Event date', eventDateWords(p.event_date), ''] : null,
  ].filter(Boolean);
}
const personText = (p) => personBits(p).map(([k, v]) => `${k}: ${v}`).join(' · ');
const personHtml = (p) => personBits(p).map(([k, v, href]) => `${escHtml(k)}: ${href ? `<a href="${escHtml(href)}">${escHtml(v)}</a>` : escHtml(v)}`).join('<br>');

export function alertEmail(alerts, nowMs) {
  const n = alerts.length;
  const allTest = n > 0 && alerts.every((a) => a.test);
  const subject = `${allTest ? 'TEST: ' : ''}Request form: someone may not have gotten through (${central(nowMs, { weekday: undefined })} Central)`;
  const intro = `The website's hourly check of the request form found ${n === 1 ? 'one thing' : `${n} things`} to look at:`;
  const after = `If someone was missed, reach out to them. Open /admin/tried: every try with the details they typed, newest first. This check runs every hour; each problem is emailed once, and one that keeps going is emailed again at most once a day.`;
  return {
    subject,
    text: `${intro}\n\n${alerts.map((a) => `- ${plain(a.text)}${personText(a.person) ? `\n  ${personText(a.person)}` : ''}`).join('\n')}\n\n${after.replace('/admin', ADMIN)}\n`,
    html: `<p>${escHtml(intro)}</p><ul>${alerts.map((a) => `<li>${rich(a.text)}${personHtml(a.person) ? `<br>${personHtml(a.person)}` : ''}</li>`).join('')}</ul><p>${rich(after)}</p>`,
  };
}

export function stopEmail(stop, nowMs) {
  const subject = `Request form watch stopped: ${stop.reason} (${central(nowMs, { weekday: undefined })} Central)`;
  const text = `The hourly request-form watch could not check the form: ${stop.message}. Until this is fixed, nothing is watching for lost requests. This email goes once a Central day per reason; the Worker's form_watch_runs table has every run.`;
  return { subject, text, html: `<p>${escHtml(text)}</p>` };
}

// ---- D1: what was already emailed, and one row per run ----------------------------------------------
async function seenAlerts(db, sinceMs) {
  const { results = [] } = await db.prepare('SELECT key, kind, hour, emailed_at FROM form_watch_alerts WHERE first_at >= ?1 OR emailed_at >= ?1').bind(sinceMs).all();
  return new Map(results.map((r) => [r.key, r]));
}

// Which of today's alerts are new, and which of those need an email (vs. folded into an outage
// already emailed within the last day). Pure; rows = the Map from seenAlerts.
export function plan(alerts, rows, nowMs) {
  const fresh = []; const seen = new Map(rows);
  for (const a of alerts) {
    if (seen.has(a.key)) continue;
    const kind = a.key.split(':')[0];
    let emailedAt = nowMs; let email = true;
    if (HOURLY.has(kind) && Number.isFinite(a.hour)) {
      const prev = seen.get(`${kind}:${hourKey(a.hour - HOUR_MS)}`);
      if (prev && prev.emailed_at != null && nowMs - Number(prev.emailed_at) < DAY_MS) { emailedAt = Number(prev.emailed_at); email = false; }
    }
    const row = { key: a.key, kind, hour: Number.isFinite(a.hour) ? hourKey(a.hour) : null, emailed_at: emailedAt };
    seen.set(a.key, row);
    fresh.push({ ...a, row, email });
  }
  return fresh;
}

async function remember(db, rows, nowMs) {
  for (const r of rows) await db.prepare('INSERT OR IGNORE INTO form_watch_alerts (key, kind, hour, first_at, emailed_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(r.key, r.kind, r.hour, nowMs, r.emailed_at).run();
}

async function logRun(env, nowMs, out) {
  try {
    await env.DB.prepare('INSERT OR REPLACE INTO form_watch_runs (run_hour, ran_at, census, alerts, emailed, stop) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(hourKey(nowMs), nowMs, JSON.stringify(out.census || null), out.alerts || 0, out.emailed || 0, out.stop || null).run();
    const old = nowMs - KEEP_DAYS * DAY_MS;
    await env.DB.prepare('DELETE FROM form_watch_runs WHERE ran_at < ?1').bind(old).run();
    await env.DB.prepare('DELETE FROM form_watch_alerts WHERE first_at < ?1 AND (emailed_at IS NULL OR emailed_at < ?1)').bind(old).run();
  } catch { /* the console line still carries the run; the database being down is already a stop */ }
}

async function valerieInbox(db) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'day_list_email'").first();
  const v = row && String(row.value || '').trim();
  return v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : '';
}

// ---- run ------------------------------------------------------------------------------------------
// Ask Pearl not keeping up: at most one email in 7 days, to the owner's inbox only, counts only.
async function pearlAlert(db, { nowMs, owner, send, log }) {
  const s = await pearlSignal(db, nowMs);
  if (!s) return;
  if (await db.prepare("SELECT 1 AS y FROM form_watch_alerts WHERE kind = 'pearl' AND emailed_at >= ?1").bind(nowMs - 7 * DAY_MS).first()) return;
  const lines = [`Typed questions in the last 7 days: ${s.asked}`, `Answered "not sure": ${s.unsure}`, `Days with no model to read a question: ${s.down}`];
  await send({ to: owner, subject: 'Ask Pearl is not keeping up', text: `${lines.join('\n')}\n\nCounts only. Buttons and lists keep working.`, html: `<p>${lines.join('<br>')}</p><p>Counts only. Buttons and lists keep working.</p>` });
  await remember(db, [{ key: `pearl:${centralDay(nowMs)}`, kind: 'pearl', hour: null, emailed_at: nowMs }], nowMs);
  log('EMAILED the Pearl failure signal');
}

// env: DB, CF_ANALYTICS_TOKEN (zone analytics read), WATCH_ALERT_TO (owner's alert inbox), optional
// CF_ZONE. send(msg) sends one email ({to, subject, html, text}) and throws when it cannot.
export async function runRequestWatch(env, { nowMs = Date.now(), fetchFn = fetch, send, formHealth, log = console.log } = {}) {
  const { start, end, hours } = windowOf(nowMs);
  const out = { census: null, alerts: 0, emailed: 0, stop: null };
  const owner = String(env.WATCH_ALERT_TO || '').trim();
  // The 30-day delete of failed tries (and their details) runs every hour here too, so the privacy
  // page's "kept 30 days, then deleted" holds even when nobody sends the form or opens /admin.
  try { if (env.DB) await purgeOld(env.DB, nowMs); } catch (e) { log(`FORM_FAILURES_NOT_PURGED: ${String((e && e.message) || e).slice(0, 120)}`); }
  // Ask Pearl's typed questions are kept 30 days, asked or not.
  try { if (env.DB) await purgePearl(env.DB, nowMs); } catch (e) { log(`PEARL_LOG_NOT_PURGED: ${String((e && e.message) || e).slice(0, 120)}`); }
  try { if (env.DB && owner) await pearlAlert(env.DB, { nowMs, owner, send, log }); } catch (e) { log(`NAMED STOP [PEARL_SIGNAL_NOT_SENT] ${String((e && e.message) || e).slice(0, 120)}`); }
  let stop = null; // the first named stop; D1-only alerts still go out after a Cloudflare stop
  try {
    let cf = [];
    try {
      if (!String(env.CF_ANALYTICS_TOKEN || '').trim()) throw new NamedStop('MISSING_SECRET', 'CF_ANALYTICS_TOKEN');
      cf = await readCloudflare(fetchFn, { token: env.CF_ANALYTICS_TOKEN, zone: env.CF_ZONE || 'porchandparty901.com', start, end });
    } catch (e) { if (!(e instanceof NamedStop)) throw e; stop = e; log(e.message); }
    if (!owner && !stop) { stop = new NamedStop('MISSING_SECRET', 'WATCH_ALERT_TO'); log(stop.message); }
    let health; let rows; let valerie;
    try {
      health = await formHealth(env, start - PAD_MS, end + PAD_MS);
      rows = await seenAlerts(env.DB, nowMs - 2 * DAY_MS);
      valerie = await valerieInbox(env.DB);
    } catch (e) { throw new NamedStop('D1_UNREADABLE', String((e && e.message) || e).slice(0, 120)); }
    const { alerts, census } = decide({ hours, cf, health });
    out.census = census; out.alerts = alerts.length;
    if (stop) log(`only the database was read (${stop.reason}): ${alerts.length} alert(s) from failed tries`);
    else log(`OUTPUT ${census.answers} POST /request answers checked, ${central(start)} to ${central(end)} Central (received ${census.received}, saved ${census.saved}, robots ${census.robots}, 5xx ${census.errors5xx}, tries not through ${census.tries}, TEST tries ${census.testTries}); alerts ${alerts.length}`);
    for (const a of alerts) log(`ALERT ${a.key}`);
    const fresh = plan(alerts, rows, nowMs);
    const toSend = fresh.filter((a) => a.email);
    if (toSend.length) {
      // Valerie gets what she can act on; a try that went through later, and every TEST try, is the
      // owner's to know only.
      const forValerie = toSend.filter((a) => !a.later && !a.test);
      const sends = [[owner, toSend], [valerie && valerie.toLowerCase() !== owner.toLowerCase() ? valerie : '', forValerie]].filter(([to, list]) => to && list.length);
      if (!sends.length) throw new NamedStop('ALERT_NOT_SENT', 'no inbox to send to (WATCH_ALERT_TO and day_list_email both empty)');
      for (const [to, list] of sends) {
        try { await send({ to, ...alertEmail(list, nowMs) }); } catch (e) { throw new NamedStop('ALERT_NOT_SENT', `alert email: ${String((e && e.message) || e).slice(0, 120)}`); }
      }
      out.emailed = toSend.length;
      log(`EMAILED ${toSend.length} new alert(s) to ${sends.length} inbox(es)${fresh.length > toSend.length ? `; ${fresh.length - toSend.length} folded into an outage already emailed today` : ''}`);
    } else if (alerts.length) log(fresh.length ? `${fresh.length} alert(s) folded into an outage already emailed today` : `all ${alerts.length} alert(s) already emailed`);
    try { await remember(env.DB, fresh.map((a) => a.row), nowMs); } catch (e) { log(`could not record the alerts as sent (they may be emailed again): ${String((e && e.message) || e).slice(0, 120)}`); }
    if (!stop) { await logRun(env, nowMs, out); return out; }
  } catch (e) {
    stop = e instanceof NamedStop ? e : new NamedStop('WATCH_CRASHED', String((e && e.message) || e).slice(0, 160));
    log(stop.message);
  }
  {
    out.stop = stop.reason;
    // The owner hears about a stop once a Central day per reason (not when the email itself is what broke).
    if (stop.reason !== 'ALERT_NOT_SENT' && owner) {
      const key = `stop:${stop.reason}:${centralDay(nowMs)}`;
      let already = false;
      try { already = Boolean(await env.DB.prepare('SELECT 1 AS y FROM form_watch_alerts WHERE key = ?1').bind(key).first()); } catch { /* unreadable: send, never stay silent */ }
      if (!already) {
        try {
          await send({ to: owner, ...stopEmail(stop, nowMs) });
          try { await remember(env.DB, [{ key, kind: 'stop', hour: null, emailed_at: nowMs }], nowMs); } catch { /* sent again next hour: better than silent */ }
          log(`EMAILED stop ${key}`);
        } catch (err) { log(`NAMED STOP [ALERT_NOT_SENT] stop email: ${String((err && err.message) || err).slice(0, 120)}`); }
      }
    }
    await logRun(env, nowMs, out);
    return out;
  }
}

// Called by the :00 run (runReminders): a watch that has run before but not in the last 2 hours (its
// cron stopped, or it crashes before writing its row) is emailed to the owner once a Central day.
export async function watchAlive(env, { nowMs = Date.now(), send } = {}) {
  const last = await env.DB.prepare('SELECT MAX(ran_at) AS t FROM form_watch_runs').first();
  if (!last || last.t == null) return { skipped: 'the watch has not run yet' };
  if (nowMs - Number(last.t) < 2 * HOUR_MS) return { ok: true };
  const key = `stop:WATCH_NOT_RUNNING:${centralDay(nowMs)}`;
  if (await env.DB.prepare('SELECT 1 AS y FROM form_watch_alerts WHERE key = ?1').bind(key).first()) return { stop: 'WATCH_NOT_RUNNING', already: true };
  const owner = String(env.WATCH_ALERT_TO || '').trim();
  if (!owner) return { stop: 'WATCH_NOT_RUNNING', emailed: false, why: 'WATCH_ALERT_TO missing' };
  await send({ to: owner, ...stopEmail(new NamedStop('WATCH_NOT_RUNNING', `no run since ${central(Number(last.t))} Central`), nowMs) });
  await remember(env.DB, [{ key, kind: 'stop', hour: null, emailed_at: nowMs }], nowMs);
  return { stop: 'WATCH_NOT_RUNNING', emailed: true };
}
