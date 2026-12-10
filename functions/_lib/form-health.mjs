// What the hourly request-form watch reads from the database (functions/_lib/request-watch.mjs, run
// by the pnp-mailer Worker's cron with the D1 binding; no HTTP route, no token).
//
// The watch compares this with Cloudflare's own count of POST /request answers, so a request the
// customer was told came in ("received", a 303) but that has no saved row is seen the same hour.
//
// What it reads of a person: for each try that did not go through, the name, phone, email, event
// and what they asked for as typed (migration 0034), so the alert email can say who to call back
// (owner, 10 Dec 2026). Never an answer beyond those, a hash or a request key. Reads only.
//
// Returns:
//   {"generated_at": ISO, "from": ISO, "to": ISO,
//    "saved_at":   [ISO, ...]  every website request stored in the window (deleted ones too: the
//                               customer was still answered "received"; TEST ones too),
//    "dropped_at": [ISO, ...]  every spam-trap robot answered with the thank-you page,
//    "tries": [{"id", "at": ISO, "outcome", "reasons": [keys], "browser", "test": bool,
//               "went_through_later": bool, "person": {name, phone, email, event_date, event_type,
//               asked} (each null when not typed)}]   every OTHER try that did not go through, robots
//                               (form-failures.mjs isRobotTry) left out,
//    "skipped": [{"hour": ISO, "robots": n, "people": n}]  tries past the table's caps, counted only}
import { isRobotTry } from './form-failures.mjs';

const sql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const iso = (s) => `${String(s).replace(' ', 'T')}Z`;

export async function formHealth(env, fromMs, toMs) {
  const from = sql(fromMs); const to = sql(toMs);
  const { results: saved = [] } = await env.DB.prepare("SELECT submitted_at FROM requests WHERE source = 'site' AND submitted_at >= ?1 AND submitted_at < ?2 ORDER BY submitted_at").bind(from, to).all();
  const { results: fails = [] } = await env.DB.prepare('SELECT id, at, outcome, reasons, browser, is_test, went_through_at, name, phone, email, event_date, event_type, asked FROM form_failures WHERE at >= ?1 AND at < ?2 ORDER BY at, id').bind(from, to).all();
  const rows = fails.map((r) => { let reasons = []; try { reasons = JSON.parse(r.reasons || '[]'); } catch { reasons = []; } return { ...r, reasons }; });
  const people = rows.filter((r) => !isRobotTry(r));
  // Went through later: marked by the site when a request from the same email was saved at or after
  // the try (form-failures.mjs markWentThrough), so this read needs no key.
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
      went_through_later: Boolean(r.went_through_at),
      person: { name: r.name || null, phone: r.phone || null, email: r.email || null, event_date: r.event_date || null, event_type: r.event_type || null, asked: r.asked || null } })),
  };
}
