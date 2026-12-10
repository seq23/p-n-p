// What the hourly request-form watch reads from the database (functions/_lib/request-watch.mjs, run
// by the pnp-mailer Worker's cron with the D1 binding; no HTTP route, no token).
//
// The watch compares this with Cloudflare's own count of POST /request answers, so a request the
// customer was told came in ("received", a 303) but that has no saved row is seen the same hour.
//
// Private by design: times, counts, field names and check keys only. Never a name, email, phone,
// answer, hash or request key. Reads only, writes nothing.
//
// Returns:
//   {"generated_at": ISO, "from": ISO, "to": ISO,
//    "saved_at":   [ISO, ...]  every website request stored in the window (deleted ones too: the
//                               customer was still answered "received"; TEST ones too),
//    "dropped_at": [ISO, ...]  every spam-trap robot answered with the thank-you page,
//    "tries": [{"id", "at": ISO, "outcome", "reasons": [keys], "browser", "test": bool,
//               "went_through_later": bool}]   every OTHER try that did not go through, robots
//                               (form-failures.mjs isRobotTry) left out,
//    "skipped": [{"hour": ISO, "robots": n, "people": n}]  tries past the table's caps, counted only}
import { hashEmail, isRobotTry } from './form-failures.mjs';

const sql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const iso = (s) => `${String(s).replace(' ', 'T')}Z`;

export async function formHealth(env, fromMs, toMs) {
  const from = sql(fromMs); const to = sql(toMs);
  const { results: saved = [] } = await env.DB.prepare("SELECT submitted_at FROM requests WHERE source = 'site' AND submitted_at >= ?1 AND submitted_at < ?2 ORDER BY submitted_at").bind(from, to).all();
  const { results: fails = [] } = await env.DB.prepare('SELECT id, at, outcome, reasons, browser, email_hash, is_test FROM form_failures WHERE at >= ?1 AND at < ?2 ORDER BY at, id').bind(from, to).all();
  const rows = fails.map((r) => { let reasons = []; try { reasons = JSON.parse(r.reasons || '[]'); } catch { reasons = []; } return { ...r, reasons }; });
  const people = rows.filter((r) => !isRobotTry(r));
  // Went through later: a stored website request with the same email (by keyed hash), at or after the try.
  const later = new Map();
  if (people.some((r) => r.email_hash)) {
    const { results: reqs = [] } = await env.DB.prepare("SELECT email, submitted_at FROM requests WHERE source = 'site' AND submitted_at >= ?1 AND email IS NOT NULL AND email <> ''").bind(from).all();
    for (const q of reqs) { const h = await hashEmail(env, q.email); if (h) later.set(h, [...(later.get(h) || []), String(q.submitted_at)]); }
  }
  // Tries past the form_failures caps (form-failures.mjs countSkip): a number per clock hour.
  const { results: skips = [] } = await env.DB.prepare('SELECT hour, kind, n FROM form_failure_skips WHERE hour >= ?1 AND hour <= ?2 ORDER BY hour').bind(from.slice(0, 13), to.slice(0, 13)).all();
  const skipped = new Map();
  for (const k of skips) { const h = `${k.hour.replace(' ', 'T')}:00:00Z`; const e = skipped.get(h) || { hour: h, robots: 0, people: 0 }; e[k.kind === 'robot' ? 'robots' : 'people'] += Number(k.n) || 0; skipped.set(h, e); }
  return {
    generated_at: new Date().toISOString(), from: iso(from), to: iso(to),
    skipped: [...skipped.values()],
    saved_at: saved.map((r) => iso(r.submitted_at)),
    dropped_at: rows.filter((r) => r.outcome === 'dropped').map((r) => iso(r.at)),
    tries: people.map((r) => ({ id: r.id, at: iso(r.at), outcome: r.outcome, reasons: r.reasons, browser: r.browser, test: Boolean(r.is_test),
      went_through_later: Boolean(r.email_hash && (later.get(r.email_hash) || []).some((t) => t >= String(r.at))) })),
  };
}
