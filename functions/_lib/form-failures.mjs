// Website request tries that did not go through (owner, 9 Dec 2026: a customer texted that she had
// sent a request, and nothing was on /admin). Every POST /request that is refused (the form shown
// again), paused (too many from one connection), broken (our error) or caught by the spam trap
// leaves one row in form_failures (migration 0031), and /admin shows them as "Tried to send but
// didn't go through".
//
// Private by design (REVIEW CLASS private-data): a row holds the time, the field names or check
// keys that stopped it, the browser family, and keyed hashes of the IP and the typed email. Never
// an answer, a name, a phone number, a date of birth or a photo. The hashes use the form's server
// key; with no key (a branch preview) neither hash is kept. Rows older than KEEP_DAYS are deleted
// on every form POST and every /admin main-page load, and never shown.
//
// Recording never blocks or changes the customer's answer: any failure here is logged by name
// (FORM_FAILURE_NOT_RECORDED) and the form carries on. A flood cannot fill the table: at most
// CAP.perIpHour rows per hashed IP per hour and CAP.perDay rows per 24 hours; a try past a cap
// only adds 1 to its hour's counter in form_failure_skips (robot or person, migration 0032).
import offers from '../../data/offers/services.json';
import { PRICE_TABLE } from './prices.mjs';
import { questions } from './request-form.mjs';
import { esc, sha256Hex, b64urlText } from './util.mjs';
import { sqlTime } from './holds.mjs';

export const KEEP_DAYS = 30;
export const CAP = { perIpHour: 10, perDay: 300 };
const DAY_MS = 86400000;

// The form's server key: signs the page stamp and keys every hash.
export const formKey = (env) => env.PNP_ADMIN_SESSION_KEY || env.PNP_FORM_KEY || '';

export async function hashEmail(env, email) {
  const key = formKey(env);
  const e = String(email || '').trim().toLowerCase();
  if (!key || !e.includes('@') || e.length > 254) return null;
  return (await sha256Hex(`${key}|email|${e}`)).slice(0, 32);
}
// A request just saved marks every earlier try from the same email (keyed hash) as gone through
// (form_failures.went_through_at, migration 0033). Done here, on the site that holds the key, so the
// hourly watch in the mailer Worker (no key) still knows. Never throws: a save is never undone by it.
export async function markWentThrough(env, email, at) {
  try {
    const h = await hashEmail(env, email);
    if (!h || !env.DB) return 0;
    const r = await env.DB.prepare('UPDATE form_failures SET went_through_at = ?1 WHERE email_hash = ?2 AND went_through_at IS NULL AND at <= ?1').bind(at, h).run();
    return (r && r.meta && r.meta.changes) || 0;
  } catch (e) {
    console.error(`WENT_THROUGH_NOT_MARKED: ${String((e && e.message) || e).slice(0, 160)}`);
    return 0;
  }
}
export async function hashIp(env, ip) {
  const key = formKey(env);
  return key ? (await sha256Hex(`${key}|${ip}`)).slice(0, 32) : '';
}

// Coarse browser family from the User-Agent ("Safari on iPhone", "Chrome on Android"): structure,
// not meaning. The version, model and everything else in the string are dropped.
export function browserFamily(ua) {
  const s = String(ua || '');
  const device = /iPhone|iPod/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Macintosh|Windows|CrOS|Linux|X11/.test(s) ? 'computer' : '';
  const app = /FBAN|FBAV|FB_IAB/.test(s) ? 'Facebook app'
    : /Instagram/.test(s) ? 'Instagram app'
      : /CriOS/.test(s) ? 'Chrome'
        : /FxiOS|Firefox\//.test(s) ? 'Firefox'
          : /EdgiOS|EdgA?\//.test(s) ? 'Edge'
            : /SamsungBrowser/.test(s) ? 'Samsung Internet'
              : /Chrome\/|Chromium/.test(s) ? 'Chrome'
                : /Version\/[\d.]+.*Safari\//.test(s) ? 'Safari' : '';
  if (!app && !device) return 'Unknown browser';
  return device ? `${app || 'Other browser'} on ${device}` : app;
}

// Only our own keys go in: field names from the form and the check keys below.
const cleanReasons = (reasons) => [...new Set((reasons || []).map(String).filter((r) => /^[a-z][a-z0-9_]{0,39}$/.test(r)))].slice(0, 20);
const count = async (db, sql, ...args) => { const row = await db.prepare(sql).bind(...args).first(); return row ? Number(row.n) : 0; };

export const skipHour = (now) => sqlTime(now).slice(0, 13);
async function countSkip(db, kind, now) {
  await db.prepare('INSERT INTO form_failure_skips (hour, kind, n) VALUES (?1, ?2, 1) ON CONFLICT(hour, kind) DO UPDATE SET n = n + 1').bind(skipHour(now), kind).run();
}

export async function purgeOld(db, now = Date.now()) {
  await db.prepare('DELETE FROM form_failures WHERE at < ?1').bind(sqlTime(now - KEEP_DAYS * DAY_MS)).run();
  // The skip counters go with them; a database without migration 0032 yet never breaks the form.
  await db.prepare('DELETE FROM form_failure_skips WHERE hour < ?1').bind(skipHour(now - KEEP_DAYS * DAY_MS)).run().catch(() => {});
}

/**
 * One row for a try that did not go through -> true when stored. outcome: 'refused' | 'dropped' |
 * 'paused' | 'error'. name is read only to mark a TEST row (the word TEST in capitals); it is never
 * stored. person: false when no name, phone or ID photo was typed (the check key no_details is
 * added, so the hourly watch never raises a robot as a lost customer); undefined = not known yet.
 * Never throws.
 */
export async function recordFailure(env, request, { outcome, reasons, email = '', name = '', ip = '', person, now = Date.now() }) {
  try {
    if (person === false && outcome !== 'dropped') reasons = [...(reasons || []), 'no_details'];
    if (!env.DB) return false;
    await purgeOld(env.DB, now);
    const ipHash = await hashIp(env, ip);
    const capped = await count(env.DB, 'SELECT COUNT(*) AS n FROM form_failures WHERE ip_hash = ?1 AND at >= ?2', ipHash, sqlTime(now - 3600000)) >= CAP.perIpHour
      || await count(env.DB, 'SELECT COUNT(*) AS n FROM form_failures WHERE at >= ?1', sqlTime(now - DAY_MS)) >= CAP.perDay;
    // Past a cap the try is still counted (one number per hour and kind, nothing else), so the
    // hourly watch can match every "received" a robot got and still sees a person it missed.
    if (capped) { await countSkip(env.DB, outcome === 'dropped' || person === false ? 'robot' : 'person', now); return false; }
    const ua = request && request.headers ? request.headers.get('User-Agent') : '';
    await env.DB.prepare('INSERT INTO form_failures (at, outcome, reasons, browser, ip_hash, email_hash, is_test) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
      .bind(sqlTime(now), outcome, JSON.stringify(cleanReasons(reasons)), browserFamily(ua), ipHash, await hashEmail(env, email), /\bTEST\b/.test(String(name)) ? 1 : 0).run();
    return true;
  } catch (e) {
    console.error(`FORM_FAILURE_NOT_RECORDED: ${String((e && e.message) || e).slice(0, 160)}`);
    return false;
  }
}

// ---- /admin --------------------------------------------------------------------------------------
const CHECK_WORDS = {
  honeypot: 'the hidden spam trap was filled in (a browser autofill can do this)',
  robot_check: 'the robot check did not pass',
  page_missing: "the page's safety stamp was missing",
  page_bad: "the page's safety stamp was changed",
  page_fast: 'it was sent within 3 seconds of opening the page',
  page_old: 'the page had been open more than 2 days',
  unreadable: 'the form did not arrive in one piece',
  too_many: 'more than 20 tries from one connection in an hour',
  no_details: 'no name, phone or ID photo was typed',
  server_error: 'our website had a problem saving it',
  step_read: 'while reading the form',
  step_limits: 'while checking the spam limits',
  step_photos: 'while reading the photos or answers',
  step_save: 'while saving the request',
};
const FIELD_WORDS = { service: 'What are you planning', multi: 'Which services', audience: 'Who is this for', games: 'Which games', id_photo: 'Photo ID', inspo_photos: 'Inspiration photos', agree: 'The agree box' };
let labels = null;
function labelOf(key) {
  if (!labels) {
    labels = { ...FIELD_WORDS };
    try { for (const list of Object.values(questions(offers, PRICE_TABLE))) for (const q of list) if (q && q.name && !labels[q.name]) labels[q.name] = String(q.label || q.name).replace(/\?$/, ''); } catch { /* names only */ }
  }
  return CHECK_WORDS[key] || labels[key] || key.replace(/_/g, ' ');
}
export const OUTCOME_WORDS = {
  refused: 'They saw the form again with what to fix.',
  dropped: 'No name, phone or ID photo was typed, so it was treated as a spam robot: it was shown a thank-you page and no request was saved.',
  paused: 'They were asked to call or text.',
  error: 'They were asked to call or text.',
};
export function whyWords(reasons) {
  const fields = reasons.filter((r) => !CHECK_WORDS[r]).map(labelOf);
  const checks = reasons.filter((r) => CHECK_WORDS[r]).map(labelOf);
  return [fields.length ? `Needed fixing: ${fields.join(', ')}.` : '', checks.length ? `${checks.join('; ').replace(/^./, (c) => c.toUpperCase())}.` : ''].filter(Boolean).join(' ') || 'No reason was recorded.';
}

export function memphisWords(at) {
  const d = new Date(`${String(at).replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return String(at);
  const day = d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Chicago' }).replace(/^(\w+), (\w+) (\d+)$/, '$1 $3 $2');
  return `${day}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' })}`;
}
const firstAndInitial = (name) => { const p = String(name || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : (p[0] || 'a customer'); };

// The last KEEP_DAYS days of tries, newest first, each with the request it later matched (same
// email, by hash) when there is one.
export async function loadFailures(env, now = Date.now()) {
  await purgeOld(env.DB, now);
  const { results } = await env.DB.prepare('SELECT id, at, outcome, reasons, browser, email_hash, is_test FROM form_failures ORDER BY at DESC, id DESC LIMIT 60').all();
  const rows = (results || []).map((r) => { let reasons = []; try { reasons = JSON.parse(r.reasons || '[]'); } catch { reasons = []; } return { ...r, reasons }; });
  if (rows.some((r) => r.email_hash)) {
    const { results: reqs } = await env.DB.prepare('SELECT request_key, name, email, submitted_at FROM requests WHERE deleted_at IS NULL AND email IS NOT NULL AND email <> \'\' ORDER BY submitted_at').all();
    const byHash = {};
    for (const q of reqs || []) { const h = await hashEmail(env, q.email); if (h) (byHash[h] = byHash[h] || []).push(q); }
    for (const r of rows) {
      const list = r.email_hash ? (byHash[r.email_hash] || []) : [];
      r.later = list.find((q) => String(q.submitted_at) >= String(r.at)) || null;
      r.earlier = r.later ? null : (list[list.length - 1] || null);
    }
  }
  return rows;
}

const cardLink = (key) => `/admin/#c-${b64urlText(key)}`;
// A try with no name, phone or ID photo is a robot (or an empty Send), told apart from a person:
// the spam trap with nothing typed (outcome dropped), or any other stop with nothing typed
// (no_details). The ONE definition: /admin and the hourly watch (form-health.mjs) both use it.
export const isRobotTry = (r) => r.outcome === 'dropped' || (Array.isArray(r.reasons) && r.reasons.includes('no_details'));
const isRobot = isRobotTry;
function rowHtml(r, { email = '' } = {}) {
  const match = isRobot(r) && !r.later && !r.earlier ? '<span class="muted" data-tried-robot>Likely a spam robot. Nothing to do.</span>'
    : r.later ? `<a href="${esc(cardLink(r.later.request_key))}" data-tried-later>Went through later: ${esc(firstAndInitial(r.later.name))}</a>`
    : r.earlier ? `<span class="muted" data-tried-earlier>Same email as an earlier request: <a href="${esc(cardLink(r.earlier.request_key))}">${esc(firstAndInitial(r.earlier.name))}</a></span>`
      : '<strong class="tried-lost" data-tried-lost>Not on this page yet</strong>';
  return `<li class="tried-row" data-tried-row data-outcome="${esc(r.outcome)}">${r.is_test ? '<span class="tried-test" data-tried-test>TEST</span> ' : ''}<b>${esc(memphisWords(r.at))}</b> · ${esc(r.browser)}${email ? ` · ${esc(email)}` : ''}
    <br>${r.outcome === 'dropped' ? 'The hidden spam trap was filled in.' : esc(whyWords(r.reasons))} ${esc(OUTCOME_WORDS[r.outcome] || '')}<br>${match}</li>`;
}
const TRIED_CSS = '<style>.triedcard{padding:10px}.triedcard summary{cursor:pointer;font-weight:700;padding:4px 2px;min-height:44px;display:flex;align-items:center}.tried-list{list-style:none;padding:0;margin:8px 0}.tried-row{border-top:1px solid var(--line,#e5e0da);padding:10px 0;line-height:1.45}.tried-row:first-child{border-top:0}.tried-lost{color:#a8442b}.tried-test{background:#eee;border-radius:6px;padding:0 6px;font-weight:700}.tried-form{display:grid;gap:6px;margin:8px 0 0}.tried-form input{font-size:16px;padding:10px;border:1px solid #c9b8a8;border-radius:10px}.tried-form .btn{min-height:44px}</style>';
const lookupForm = () => `<form class="tried-form" method="post" action="/admin/tried" data-tried-lookup><label for="tried-email">A customer says she sent a request? Type her email to check:</label><input id="tried-email" type="email" name="email" autocomplete="off" required><button class="btn" type="submit">Check this email</button></form>`;

// The main-page box. Nothing in the last KEEP_DAYS days: nothing shown. Open by itself when a try
// in the last 3 days is not on the page yet.
export function triedBox(rows, now = Date.now()) {
  if (!rows.length) return '';
  const recentLost = rows.some((r) => !isRobot(r) && !r.later && !r.earlier && !r.is_test && String(r.at) >= sqlTime(now - 3 * DAY_MS));
  return `${TRIED_CSS}<section class="card triedcard" data-tried><details${recentLost ? ' open' : ''}><summary>Tried to send but didn't go through (${rows.length})</summary>
    <p class="muted">Website request tries from the last ${KEEP_DAYS} days that did not reach this page. We keep only the time, what stopped it, the browser and a scrambled copy of the internet address and email, never their answers.</p>
    <ul class="tried-list">${rows.map((r) => rowHtml(r)).join('')}</ul>${lookupForm()}</details></section>`;
}

// POST /admin/tried: the tries for one email she typed (shown back only to her, never stored).
export async function lookupPage(env, email, now = Date.now()) {
  const typed = String(email || '').trim().slice(0, 254);
  const h = await hashEmail(env, typed);
  const rows = h ? (await loadFailures(env, now)).filter((r) => r.email_hash === h) : [];
  const req = typed ? await env.DB.prepare('SELECT request_key, name FROM requests WHERE deleted_at IS NULL AND lower(email) = ?1 ORDER BY submitted_at DESC').bind(typed.toLowerCase()).first() : null;
  const reqLine = req ? `<p data-tried-request>A request from this email is on file: <a href="${esc(cardLink(req.request_key))}">${esc(firstAndInitial(req.name))}</a>.</p>` : '<p data-tried-norequest>No request from this email is on file.</p>';
  const body = !formKey(env)
    ? '<p data-tried-nokey>Checking by email does not work on this copy of the site (it has no form key).</p>'
    : !h
    ? `<p data-tried-bad>That does not look like an email address. Please check it and try again.</p>${lookupForm()}`
    : rows.length
      ? `<p>Tries from <strong>${esc(typed)}</strong> in the last ${KEEP_DAYS} days that did not go through:</p><ul class="tried-list">${rows.map((r) => rowHtml(r, { email: typed })).join('')}</ul>${reqLine}<p>Text her and ask her to try again, or take the request by phone.</p>`
      : `<p data-tried-none>No tries from <strong>${esc(typed)}</strong> in the last ${KEEP_DAYS} days.</p>${reqLine}<p>She may have used a different email, or the form never reached us. Text her and take the request by phone.</p>${lookupForm()}`;
  return `${TRIED_CSS}<section class="card triedcard" data-tried-page>${body}</section>`;
}
