// The agreement record behind /agree/<code> (owner's "yes to all 3", 24 Dec 2026). One invoice, one
// private link; a tap on "I agree" adds one row to invoice_agreements (migration 0038) and no route
// ever changes or removes a row. What the customer saw is frozen in the row's snapshot; the PDF copy
// is made from that row. The words are agreement-terms.mjs.
//
// Two rules everything here keeps:
//   1. A row is written only for exactly what was on screen: the form carries the fingerprint, the
//      wording's date and whether the 48-hour line had passed (shownKey), and the INSERT itself
//      re-checks the invoice's stamp, so an edit landing between load and tap records nothing.
//   2. Nothing here changes an invoice's money, lines or bookings. A customer can only agree, and
//      add a photo ID.
import {
  AGREEMENT_VERSION, CONSENT, OWN_CONTRACT_CENTS, agreementSections, refundCutoff, memphisWall, shownKey,
} from './agreement-terms.mjs';
import { b64url, sha256Hex, shortDate, needsPrice, FROM_EMAIL, ownerCopy, esc } from './util.mjs';
import { prettyTime, bookingsFromInvoice, normName, SETUP_KINDS } from './calendar.mjs';
import { payStepsOf, afterSetupWords, dollars } from './pay-steps.mjs';
import { isRentalInvoice } from './pricing.mjs';
import { DELIVERY_LINE, businessDelivery } from './invoice-note.mjs';
import { PRICE_TABLE } from './prices.mjs';
import { loadRequests } from './requests.mjs';
import { RULES_VERSION } from './request-form.mjs';
import { mailerHeaders } from './mailer-auth.mjs';
import { keepSentCopy } from './sent-copies.mjs';
import { renderAgreementPdf } from './agreement-pdf.mjs';

export const agreementsOn = (settings) => Boolean(settings) && settings.agree_page === 'on';

// Switching on before the database update (migration 0038) would break saving an invoice.
export async function agreementsReady(db) {
  try {
    await db.prepare('SELECT balance_when, agree_code FROM invoices LIMIT 1').first();
    await db.prepare('SELECT id FROM invoice_agreements LIMIT 1').first();
    return true;
  } catch { return false; }
}
export const newCode = () => b64url(crypto.getRandomValues(new Uint8Array(16)));
export const isCode = (s) => /^[A-Za-z0-9_-]{22}$/.test(String(s || ''));
export const agreeUrl = (env, code) => `${(env && env.SITE_ORIGIN) || 'https://porchandparty901.com'}/agree/${code}`;
export const COPY_PREFIX = 'agreements';

// The link for an invoice, made once. '' = it could not be made (the invoice still goes out as
// before, without a link).
export async function ensureCode(db, invoiceId) {
  try {
    await db.prepare("UPDATE invoices SET agree_code = ?2 WHERE id = ?1 AND agree_code IS NULL AND status <> 'void'")
      .bind(invoiceId, newCode()).run();
    const row = await db.prepare('SELECT agree_code FROM invoices WHERE id = ?1').bind(invoiceId).first();
    return (row && row.agree_code) || '';
  } catch (e) {
    console.error('agreement link not made', invoiceId, e && e.message);
    return '';
  }
}
// She texted or sent it: a draft's link opens from here.
export async function markOpened(db, invoiceId) {
  await db.prepare("UPDATE invoices SET agree_opened_at = datetime('now') WHERE id = ?1 AND agree_opened_at IS NULL AND status <> 'void'").bind(invoiceId).run();
}
// "Turn off this link" and Void: the old address is dead for good; the next send makes a new one.
export async function closeLink(db, invoiceId) {
  await db.prepare('UPDATE invoices SET agree_code = NULL, agree_opened_at = NULL WHERE id = ?1').bind(invoiceId).run();
}

// ---- The facts on the page ----------------------------------------------------------------------
const where = (request) => String((((request && request.decor) || []).find((x) => x.label === 'Where is it?') || {}).value || '');
const byDay = (a, b) => String(a.date).localeCompare(String(b.date));

export function factsOf({ invoice, lines, bookings, request }) {
  const work = lines.filter((l) => !DELIVERY_LINE.test(String(l.description || '')));
  const rental = work.length > 0 && work.every((l) => isRentalInvoice([l], PRICE_TABLE));
  let rows = (bookings || []).filter((b) => !b.calendar_note);
  const has = (kind) => rows.some((b) => b.kind === kind);
  // No booking yet (a draft she texted): the same rows sending will make, so the day does not
  // appear later and read as a change.
  if (rental ? !has('rental_pickup') : !SETUP_KINDS.some(has)) {
    rows = rows.concat(bookingsFromInvoice({ invoice, lines, request, table: PRICE_TABLE, isRental: isRentalInvoice(lines, PRICE_TABLE) }));
  }
  const first = (kinds) => rows.filter((b) => kinds.includes(b.kind)).sort(byDay)[0] || null;
  const pickup = rental ? first(['rental_pickup']) : null;
  const back = rental ? first(['rental_return']) : null;
  const setup = rental ? null : first(SETUP_KINDS);
  const date = (rental ? pickup && pickup.date : setup && setup.date) || '';
  const start = rental ? '' : String(invoice.setup_start || '');
  const readyBy = rental ? '' : String(invoice.ready_by || (setup && setup.time) || '');
  const p = payStepsOf(invoice, lines);
  const at = where(request);
  const porch = Boolean(request) && (request.services || []).includes('porch');
  const delivery = work.length < lines.length || businessDelivery(request);
  let place = '';
  if (!rental) {
    if (at === 'Hotel room') place = 'Your hotel';
    else if (at === 'Home' || porch) place = 'Your home';
    else if (at === 'Event space or venue') place = 'Your venue';
  }
  return {
    rental,
    indoor: !rental && at === 'Hotel room',
    place,
    date,
    start,
    readyBy,
    pickupTime: (pickup && pickup.time) || '',
    returnDate: (back && back.date) || '',
    returnTime: (back && back.time) || '',
    pickupPlace: rental ? (delivery ? 'the place we agree with you by text' : PRICE_TABLE.pickupPlace) : '',
    plan: p.plan,
    now: p.now,
    rest: p.rest,
    total: p.total,
    refundable: p.refundable,
    after: !rental && invoice.balance_when === 'after',
    dueDate: String(invoice.due_date || ''),
    depositDueDate: p.depositDueDate || '',
    cutoff: rental ? refundCutoff(date, (pickup && pickup.time) || '', '') : refundCutoff(date, start, readyBy),
  };
}

// When the part not paid up front is due, in the page's words.
export function restWhen(f) {
  const day = f.date ? `, ${shortDate(f.date)}` : '';
  // The invoice's own due day, when it is not the day of the job or no day is saved yet.
  const early = f.dueDate && f.dueDate !== f.date ? `by ${shortDate(f.dueDate)}` : '';
  if (f.rental) return early || `at pickup${day}`;
  if (f.after) return afterSetupWords(f.date ? shortDate(f.date) : '');
  return early || `before we start setting up${day}`;
}

// HOW YOU PAY, in the page's words (the panel file): [{ label, cents }].
export function pageSteps(f) {
  const when = restWhen(f);
  if (f.now <= 0) return [{ label: `All of it, ${when}`, cents: f.total }];
  const nowWhen = f.depositDueDate ? `by ${shortDate(f.depositDueDate)}` : 'now';
  if (f.rest <= 0) return [{ label: `All of it ${nowWhen}, holds your date`, cents: f.total }];
  return [{ label: `Deposit ${nowWhen}, holds your date`, cents: f.now }, { label: `The rest, ${when}`, cents: f.rest }];
}

const flat = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
// What has to stay the same for an agreement to stand: the items, the price, the dates and times,
// the place and the refund cut-off. Not contact details, payments received, the invoice note (the
// customer's page never shows it: it is free text and may hold an address) or the terms version.
export function fingerprintOf(lines, f) {
  const { cutoff, ...rest } = f;
  return sha256Hex(JSON.stringify([
    lines.map((l) => [flat(l.description), Number(l.qty), Number(l.unit_cents), flat(l.note), l.refundable ? 1 : 0]),
    Object.keys(rest).sort().map((k) => [k, typeof rest[k] === 'string' ? flat(rest[k]) : rest[k]]),
    cutoff ? [cutoff.date, cutoff.time] : null,
  ]));
}

// Everything the INSERT re-checks, as one value: the invoice row, its lines and its bookings.
const STAMP = `(SELECT json_array(i.status, i.agree_code, i.due_date, i.deposit_due_date, i.deposit_due_cents, i.pay_plan,
    i.balance_when, i.setup_start, i.ready_by, i.own_contract, i.notes, i.customer_name, i.sent_at, i.agree_opened_at,
    (SELECT json_group_array(json_array(id, description, qty, unit_cents, note, refundable)) FROM (SELECT * FROM invoice_lines WHERE invoice_id = i.id ORDER BY position, id)),
    (SELECT json_group_array(json_array(id, kind, date, time)) FROM (SELECT * FROM bookings WHERE invoice_id = i.id OR (COALESCE(i.request_key, '') <> '' AND request_key = i.request_key) ORDER BY id)))
  FROM invoices i WHERE i.id = ?1)`;

export async function latestAgreement(db, invoiceId) {
  return (await db.prepare('SELECT * FROM invoice_agreements WHERE invoice_id = ?1 ORDER BY id DESC LIMIT 1').bind(invoiceId).first()) || null;
}

// Everything about one invoice's agreement as it stands now. Throws when anything cannot be read:
// a page or card built on half an invoice would show the wrong words.
export async function loadAgreement(env, invoiceId, { request } = {}) {
  const db = env.DB;
  const stampRow = await db.prepare(`SELECT ${STAMP} AS stamp`).bind(invoiceId).first();
  const invoice = await db.prepare('SELECT * FROM invoices WHERE id = ?1').bind(invoiceId).first();
  if (!invoice) return null;
  const lines = (await db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ?1 ORDER BY position, id').bind(invoiceId).all()).results || [];
  const bookings = (await db.prepare("SELECT * FROM bookings WHERE invoice_id = ?1 OR (?2 <> '' AND request_key = ?2) ORDER BY id")
    .bind(invoiceId, invoice.request_key || '').all()).results || [];
  let card = request;
  if (card === undefined) card = invoice.request_key ? ((await loadRequests(env)).find((r) => r.key === invoice.request_key) || null) : null;
  const facts = factsOf({ invoice, lines, bookings, request: card });
  const fingerprint = await fingerprintOf(lines, facts);
  const latest = await latestAgreement(db, invoiceId);
  return { invoice, lines, request: card, facts, fingerprint, stamp: stampRow && stampRow.stamp, latest };
}

const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const needsOwnContract = (invoice, f) => Boolean(invoice.own_contract) || f.total - f.refundable >= OWN_CONTRACT_CENTS;

// 'closed' | 'contract' | 'sign' | 'agreed'. Every reason for 'closed' shows the same page.
export function pageState(d, settings, now = Date.now()) {
  if (!d || !agreementsOn(settings)) return 'closed';
  const { invoice, lines, facts, latest } = d;
  if (!invoice.agree_code || invoice.status === 'void' || !(invoice.sent_at || invoice.agree_opened_at)) return 'closed';
  if (!lines.length || facts.total <= 0 || lines.some((l) => needsPrice(l))) return 'closed';
  const today = memphisWall(now).date;
  const over = Boolean(facts.date) && today > facts.date;
  // After the job: an agreement stays readable for 90 days; nothing new is signed.
  if (latest && over) return today > addDays(facts.date, 90) ? 'closed' : 'agreed';
  if (over) return 'closed';
  if (needsOwnContract(invoice, facts)) return 'contract';
  return latest && latest.fingerprint === d.fingerprint ? 'agreed' : 'sign';
}

export const firstName = (invoice) => String((invoice && invoice.customer_name) || '').trim().split(/\s+/)[0] || '';

export function snapshotOf(d, { at = Date.now() } = {}) {
  const f = d.facts;
  return {
    number: d.invoice.number,
    firstName: firstName(d.invoice),
    lines: d.lines.map((l) => ({ description: l.description, qty: Number(l.qty), unit_cents: Number(l.unit_cents), note: l.note || '', refundable: l.refundable ? 1 : 0 })),
    facts: f,
    steps: pageSteps(f),
    sections: agreementSections(f, { version: AGREEMENT_VERSION, at }),
    consent: CONSENT[AGREEMENT_VERSION],
  };
}

export const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
export const nameOk = (s) => s.length >= 2 && /\p{L}/u.test(s);

// -> { ok: true, id, fresh } or { ok: false, reason: 'name' | 'closed' | 'changed' | 'reread' }
// ('changed': the invoice moved; 'reread': the words on the page did). `fingerprint` is the form's
// shownKey; the row keeps the facts fingerprint alone. Throws when the database cannot be read or
// written: the page then says nothing is agreed yet.
export async function recordAgreement(env, invoiceId, { settings, name, fingerprint, ip = '', userAgent = '', now = Date.now() }) {
  const typed = cleanName(name);
  if (!nameOk(typed)) return { ok: false, reason: 'name' };
  const d = await loadAgreement(env, invoiceId);
  const state = pageState(d, settings, now);
  if (state === 'closed' || state === 'contract') return { ok: false, reason: 'closed' };
  const seen = String(fingerprint || '');
  if (seen.split('.')[0] !== d.fingerprint) return { ok: false, reason: 'changed' };
  if (state === 'agreed') return { ok: true, id: d.latest.id, fresh: false };
  // The same instant checks the words and freezes them into the snapshot.
  if (seen !== shownKey(d.fingerprint, d.facts.cutoff, now)) return { ok: false, reason: 'reread' };
  const at = new Date(now).toISOString().replace(/\.\d+Z$/, 'Z');
  // One statement: the invoice is still what was read, and the last row is not already this one.
  const res = await env.DB.prepare(`INSERT INTO invoice_agreements (invoice_id, typed_name, agreed_at, ip, user_agent, version, terms_version, fingerprint, snapshot)
      SELECT ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
      WHERE ${STAMP} = ?2
        AND COALESCE((SELECT fingerprint FROM invoice_agreements WHERE invoice_id = ?1 ORDER BY id DESC LIMIT 1), '') <> ?9`)
    .bind(invoiceId, d.stamp, typed, at, String(ip).slice(0, 64), String(userAgent).slice(0, 300), AGREEMENT_VERSION, RULES_VERSION, d.fingerprint, JSON.stringify(snapshotOf(d, { at: now }))).run();
  const latest = await latestAgreement(env.DB, invoiceId);
  if (res.meta.changes === 1) return { ok: true, id: latest.id, fresh: true };
  // The second of two taps: the first one's row is this one.
  if (latest && latest.fingerprint === d.fingerprint) return { ok: true, id: latest.id, fresh: false };
  return { ok: false, reason: 'changed' };
}

// At most `max` tries an hour for one bucket ("post:<ip>"), counted and added in one statement, in
// the request form's own attempts table (form_attempts; only a hash is kept).
export async function allowTry(db, bucket, max, now = Date.now()) {
  const key = `agree:${await sha256Hex(bucket)}`;
  const ts = Math.floor(now / 1000);
  const res = await db.prepare('INSERT INTO form_attempts (ip_hash, ts) SELECT ?1, ?2 WHERE (SELECT COUNT(*) FROM form_attempts WHERE ip_hash = ?1 AND ts > ?3) < ?4')
    .bind(key, ts, ts - 3600, max).run();
  return res.meta.changes === 1;
}

// "Thu 24 Dec, 3:42 PM" (card) / "Thu 24 Dec 2026 at 3:42 PM" (page, PDF, email), Memphis time.
export function agreedWhen(iso, { long = false } = {}) {
  const w = memphisWall(Date.parse(iso));
  return long ? `${shortDate(w.date)} ${w.date.slice(0, 4)} at ${prettyTime(w.time)}` : `${shortDate(w.date)}, ${prettyTime(w.time)}`;
}

// The card's line: { kind, at, name, differs, id }.
//   agreed | changed      what they agreed to is, or is no longer, what the invoice says
//   waiting | nolink      a link went out and is not agreed / it was sent with no link on it
//   own                   needs its own contract
//   past                  void now; the copy of what they agreed to is still readable
export function cardState(d) {
  if (!d) return { kind: 'none' };
  const { latest, invoice, facts } = d;
  const signed = latest ? {
    id: latest.id, at: agreedWhen(latest.agreed_at), name: latest.typed_name,
    differs: normName(latest.typed_name) !== normName(invoice.customer_name || ''),
  } : {};
  if (invoice.status === 'void') return latest ? { kind: 'past', ...signed } : { kind: 'none' };
  if (needsOwnContract(invoice, facts)) return { kind: 'own', ...signed };
  if (latest) return { kind: latest.fingerprint === d.fingerprint ? 'agreed' : 'changed', ...signed };
  // agree_opened_at = a link really left the console (email, text or copy that carried it).
  if (invoice.agree_code && invoice.agree_opened_at) return { kind: 'waiting' };
  return { kind: invoice.sent_at ? 'nolink' : 'none' };
}

// The card line of many invoices at once, in a fixed number of reads (the dashboard):
// entries = [{ id, request }] -> { [id]: cardState }.
export async function cardStates(env, entries) {
  const ids = JSON.stringify(entries.map((e) => e.id));
  if (!entries.length) return {};
  const db = env.DB;
  const all = async (sql, ...binds) => (await db.prepare(sql).bind(...binds).all()).results || [];
  const invoices = await all('SELECT * FROM invoices WHERE id IN (SELECT value FROM json_each(?1))', ids);
  const lines = await all('SELECT * FROM invoice_lines WHERE invoice_id IN (SELECT value FROM json_each(?1)) ORDER BY position, id', ids);
  const bookings = await all('SELECT * FROM bookings ORDER BY id');
  const signed = await all('SELECT id, invoice_id, fingerprint, typed_name, agreed_at FROM invoice_agreements WHERE invoice_id IN (SELECT value FROM json_each(?1)) ORDER BY id', ids);
  const out = {};
  for (const { id, request = null } of entries) {
    const invoice = invoices.find((i) => i.id === id);
    if (!invoice) continue;
    const mine = lines.filter((l) => l.invoice_id === id);
    const facts = factsOf({ invoice, lines: mine, bookings: bookings.filter((b) => b.invoice_id === id || (invoice.request_key && b.request_key === invoice.request_key)), request });
    out[id] = cardState({ invoice, facts, fingerprint: await fingerprintOf(mine, facts), latest: signed.filter((s) => s.invoice_id === id).pop() || null });
  }
  return out;
}

// The link to go out with this invoice as it is written now: { url, changed, ...facts } — or null
// (switch off, nothing to agree to, no link to be had, or a read failed: the invoice then goes
// exactly as it did before there was an agreement page).
export async function linkToSend(env, invoiceId, settings, now = Date.now()) {
  if (!agreementsOn(settings) || !invoiceId) return null;
  try {
    const d = await loadAgreement(env, invoiceId);
    // Judged as if it had just gone out: what the page would show the person who gets it.
    if (!d || pageState({ ...d, invoice: { ...d.invoice, agree_code: d.invoice.agree_code || 'new', agree_opened_at: d.invoice.agree_opened_at || 'now' } }, settings, now) !== 'sign') return null;
    const code = await ensureCode(env.DB, invoiceId);
    return code ? { url: agreeUrl(env, code), changed: Boolean(d.latest), now: d.facts.now, rest: d.facts.rest, date: d.facts.date } : null;
  } catch (e) {
    console.error('agreement link not read', invoiceId, e && e.message);
    return null;
  }
}

// ---- The copy ------------------------------------------------------------------------------------
export const copyKey = (row) => `${COPY_PREFIX}/${row.invoice_id}/${row.id}.pdf`;

// The frozen PDF: kept in the private bucket, made again from the row when it is not there.
export async function agreementPdf(env, row) {
  if (env.RECEIPTS) {
    try {
      const kept = await env.RECEIPTS.get(copyKey(row));
      if (kept) return new Uint8Array(await kept.arrayBuffer());
    } catch (e) { console.error('agreement copy not read', row.id, e && e.message); }
  }
  const bytes = await renderAgreementPdf(JSON.parse(row.snapshot), { name: row.typed_name, when: agreedWhen(row.agreed_at, { long: true }) });
  if (env.RECEIPTS) {
    try { await env.RECEIPTS.put(copyKey(row), bytes, { httpMetadata: { contentType: 'application/pdf' } }); } catch (e) { console.error('agreement copy not kept', row.id, e && e.message); }
  }
  return bytes;
}

const sendKey = (row) => `agreement-${String(row.id).padStart(8, '0')}`;
export async function copyEmailed(db, row) {
  const sent = await db.prepare('SELECT state FROM invoice_copy_sends WHERE send_key = ?1').bind(sendKey(row)).first();
  return Boolean(sent) && sent.state === 'sent';
}

const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

// Emails the signed copy to the address on the invoice, once. A definite "no" from the mailer frees
// the claim so the daily run tries again; no answer keeps it, so a copy is never sent twice.
export async function sendAgreementCopy(env, row) {
  const invoice = await env.DB.prepare('SELECT * FROM invoices WHERE id = ?1').bind(row.invoice_id).first();
  const to = String((invoice && invoice.customer_email) || '').trim();
  if (!invoice || !env.MAILER || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) return false;
  const key = sendKey(row);
  const claim = await env.DB.prepare("INSERT OR IGNORE INTO invoice_copy_sends (send_key, invoice_id, channel, to_email, state, at) VALUES (?1, ?2, 'email', ?3, 'sending', ?4)")
    .bind(key, invoice.id, to, new Date().toISOString().replace(/\.\d+Z$/, 'Z')).run();
  if (claim.meta.changes !== 1) return false;
  const release = () => env.DB.prepare("DELETE FROM invoice_copy_sends WHERE send_key = ?1 AND state = 'sending'").bind(key).run();
  let payload; let pdf;
  try {
    pdf = await agreementPdf(env, row);
    const snap = JSON.parse(row.snapshot);
    const words = [
      `Hi${snap.firstName ? ` ${snap.firstName}` : ''},`,
      `Here is your copy of what you agreed to on ${agreedWhen(row.agreed_at, { long: true })}, for invoice ${snap.number} (${dollars(snap.facts.total)}).`,
      'Questions? Just reply to this email.',
      'Thank you!\nPorch & Party',
    ];
    payload = {
      to, ...ownerCopy('invoice'), replyTo: FROM_EMAIL, subject: `Your signed copy, invoice ${snap.number}`,
      text: words.join('\n\n'), html: words.map((w) => `<p>${esc(w).replace(/\n/g, '<br>')}</p>`).join(''),
      attachments: [{ contentBase64: b64(pdf), filename: `${snap.number}-agreement.pdf`, type: 'application/pdf', disposition: 'attachment' }],
    };
  } catch (e) {
    await release();
    console.error('agreement copy not built', row.id, e && e.message);
    return false;
  }
  let out = null; let unsure = false;
  try {
    const res = await env.MAILER.fetch('https://pnp-mailer.internal/send', { method: 'POST', headers: mailerHeaders(env), body: JSON.stringify(payload) });
    try { out = await res.json(); out = res.ok && out && out.ok ? out : null; } catch { unsure = res.ok; out = null; }
  } catch (e) {
    unsure = true;
    console.error('agreement copy not sent', row.id, e && e.message);
  }
  if (!out) { if (!unsure) await release(); return false; }
  const kept = await keepSentCopy(env, { invoiceId: invoice.id, payload, pdfBytes: pdf, tag: key.slice(-8) });
  await env.DB.prepare("UPDATE invoice_copy_sends SET state = 'sent', sent_copy_id = (SELECT id FROM invoice_sent_copies WHERE r2_prefix = ?2) WHERE send_key = ?1").bind(key, kept.prefix || '').run();
  return true;
}

// The daily sheet-resync hook (sync-route.mjs): agreements from the last week whose copy never went.
export async function sendMissingCopies(env, { limit = 10 } = {}) {
  const { results } = await env.DB.prepare(`SELECT a.* FROM invoice_agreements a JOIN invoices i ON i.id = a.invoice_id
      WHERE i.customer_email <> '' AND datetime(a.agreed_at) > datetime('now', '-7 days')
        AND NOT EXISTS (SELECT 1 FROM invoice_copy_sends s WHERE s.send_key = 'agreement-' || printf('%08d', a.id))
      ORDER BY a.id LIMIT ?1`).bind(limit).all();
  let sent = 0;
  for (const row of results || []) if (await sendAgreementCopy(env, row)) sent += 1;
  return sent;
}
