// Money per invoice from recorded payments (table `payments`, migration 0004), never from a
// status chip. balanceOf is THE one source of truth for "paid / still owed / the rest" on every
// surface (invoice page, card, rental note, email, PDF, Money, calendar, 7 AM email and the
// "How <name> pays" box in pay-steps.mjs): nothing else works these numbers out.
//
// How money received is split (one rule, splitPayment, used here and by Money in money.mjs):
// a payment takes the refundable damage deposit FIRST, then the charges. That is what the
// website tells customers (due now = damage deposit + 50%) and what the owner's 19 Oct 2026
// rental note rule says ("the amount due now takes the refundable damage deposit first"). So
// the deposit is only ever still to pay while less than it has come in, and a customer who has
// paid less than the total always has charges owed: never "Paid in full" (20 Oct 2026 fix; the
// old charges-first split read "Paid in full" with the damage deposit still to pay).
import { invoiceTotal, lineTotal, money, toCents, lineSig, AUTO_KINDS } from './util.mjs';
import { chicagoDate } from './reminders.mjs';

export function splitTotals(lines) {
  const refundable = (lines || []).filter((l) => l.refundable).reduce((s, l) => s + lineTotal(l), 0);
  return { total: invoiceTotal(lines || []), refundable, charges: invoiceTotal(lines || []) - refundable };
}

// One payment of amountCents after paidBefore cents already came in: { deposit, charge }.
// Deposit first, then charges; anything past the total counts as deposit (given back).
export function splitPayment(paidBefore, amountCents, { charges = 0, refundable = 0 } = {}) {
  const before = Math.max(0, paidBefore || 0);
  const amount = Math.max(0, amountCents || 0);
  const deposit0 = Math.min(amount, Math.max(0, refundable - before));
  const chargesBefore = Math.max(0, before - refundable);
  const charge = Math.min(amount - deposit0, Math.max(0, charges - chargesBefore));
  return { deposit: amount - charge, charge };
}

// paidCents: sum of non-voided payments.
//   owed         charges still to pay (never the damage deposit)
//   depositOwed  the refundable damage deposit not collected yet
//   remaining    everything still to pay (owed + depositOwed): THE "still owed" number
//   paidInFull   the whole total is in; the only thing that may ever say "Paid in full"
export function balanceOf(invoice, lines, paidCents) {
  const { total, refundable, charges } = splitTotals(lines);
  const paid = Math.max(0, paidCents || 0);
  const isVoid = Boolean(invoice && invoice.status === 'void');
  const { deposit, charge } = splitPayment(0, paid, { charges, refundable });
  const remaining = isVoid ? 0 : Math.max(0, total - paid);
  return {
    void: isVoid, total, charges, refundable, paid,
    paidCharges: charge, paidDeposit: Math.min(deposit, refundable),
    owed: isVoid ? 0 : Math.max(0, charges - charge),
    depositOwed: isVoid ? 0 : Math.max(0, refundable - deposit),
    remaining,
    paidInFull: !isVoid && total > 0 && remaining === 0,
  };
}

// The ONE way an amount due is said (owner, 20 Oct 2026): with a refundable damage deposit not
// collected yet, "$180 due ($130 + $50 refundable deposit)"; without one, "$130 due". Words only:
// balance.owed (charges) and balance.depositOwed are the same numbers as always, the deposit is
// still never "owed". '' when nothing is due (or the invoice is void).
export const dollars = (c) => money(c).replace(/\.00$/, '');
export function dueWords(bal, fmt = dollars) {
  if (!bal || bal.void || bal.draft) return '';
  const owed = Math.max(0, bal.owed || 0);
  const dep = bal.refundable > 0 ? Math.max(0, bal.depositOwed || 0) : 0;
  if (dep > 0) return owed > 0 ? `${fmt(owed + dep)} due (${fmt(owed)} + ${fmt(dep)} refundable deposit)` : `${fmt(dep)} due (refundable deposit)`;
  return owed > 0 ? `${fmt(owed)} due` : '';
}
export const dueCents = (bal) => (!bal || bal.void || bal.draft ? 0 : Math.max(0, bal.owed || 0) + (bal.refundable > 0 ? Math.max(0, bal.depositOwed || 0) : 0));

// Still to pay on a sent invoice, in cents (0 for a draft or void). Every "owes / Collect /
// Paid in full" decision reads this, never balance.owed alone.
export const owes = (bal) => dueCents(bal) > 0;

export function balanceWords(bal) {
  if (!bal || bal.void) return '';
  if (bal.draft) return 'Invoice not sent yet';
  if (owes(bal)) return dueWords(bal);
  return bal.paidInFull ? 'Paid in full ✓' : '';
}

// What a copy of an invoice says about money today: "$130 due · $50 received", "Paid in full ✓ · $380 received".
export function standingWords(bal) {
  return [balanceWords(bal), bal && bal.paid ? `${dollars(bal.paid)} received` : ''].filter(Boolean).join(' · ');
}

export function depositWords(bal) {
  if (!bal || bal.void || !bal.refundable) return '';
  return `Damage deposit ${money(bal.refundable)}, refundable${bal.depositOwed > 0 ? ' (not collected yet)' : ' (collected)'}`;
}

export async function paidByInvoice(db, ids = null) {
  const { results } = await db.prepare("SELECT invoice_id, SUM(amount_cents) AS paid FROM payments WHERE voided_at IS NULL AND kind = 'payment' GROUP BY invoice_id").all();
  const out = {};
  for (const r of results || []) if (!ids || ids.includes(r.invoice_id)) out[r.invoice_id] = r.paid || 0;
  return out;
}

export async function linesByInvoice(db) {
  const { results } = await db.prepare('SELECT * FROM invoice_lines ORDER BY invoice_id, position, id').all();
  const out = {};
  for (const l of results || []) (out[l.invoice_id] = out[l.invoice_id] || []).push(l);
  return out;
}

// Balance for every invoice, keyed by id. A draft (never sent) is owed by nobody (owner-approved
// 20 Oct 2026: "Drafts don't count toward owed anywhere until they're sent"): owed reads 0 and
// draft: true, and dueWords / dueCents say nothing for it (remaining and depositOwed stay as they
// are, so nothing reads a draft as "paid in full" or its damage deposit as collected), so the Money tab, Not paid yet, the calendar's "Collect",
// the card, the missed jobs and the 7 AM email never count an unsent auto draft. The invoice's
// own page and editor still show its full numbers (payStepsOf in pay-steps.mjs).
export async function balances(db) {
  const [{ results: invoices }, lines, paid, { results: refunds }] = await Promise.all([db.prepare('SELECT * FROM invoices').all(), linesByInvoice(db), paidByInvoice(db),
    db.prepare("SELECT invoice_id, SUM(amount_cents) AS back FROM payments WHERE voided_at IS NULL AND kind = 'refund' GROUP BY invoice_id").all()]);
  const back = Object.fromEntries((refunds || []).map((r) => [r.invoice_id, r.back || 0]));
  const out = {};
  for (const inv of invoices || []) {
    const b = balanceOf(inv, lines[inv.id] || [], paid[inv.id] || 0);
    out[inv.id] = { invoice: inv, ...b, refunded: back[inv.id] || 0, ...(inv.status === 'draft' ? { draft: true, owed: 0 } : {}) };
  }
  return out;
}

// Every recorded payment per invoice, oldest first: [{ cents, on }] (the "✓ paid Tue 20 Oct" dates).
export async function paymentsByInvoice(db) {
  const { results } = await db.prepare("SELECT invoice_id, amount_cents, received_on FROM payments WHERE voided_at IS NULL AND kind = 'payment' ORDER BY received_on, id").all();
  const out = {};
  for (const r of results || []) (out[r.invoice_id] = out[r.invoice_id] || []).push({ cents: r.amount_cents || 0, on: r.received_on || '' });
  return out;
}

// "Mark deposit received" records the deposit asked for (never more than what is left);
// "Mark paid in full" records whatever is left. Returns the amount recorded.
export async function recordPayment(db, invoice, lines, kind, method = '') {
  const paid = (await paidByInvoice(db, [invoice.id]))[invoice.id] || 0;
  const { total } = splitTotals(lines);
  const left = Math.max(0, total - paid);
  const amount = kind === 'deposit' ? Math.min(left, Math.max(0, invoice.deposit_due_cents || 0)) : left;
  if (amount > 0) {
    await db.prepare("INSERT INTO payments (invoice_id, amount_cents, received_on, method, note, kind) VALUES (?1, ?2, ?3, ?4, ?5, 'payment')")
      .bind(invoice.id, amount, chicagoDate(), method, kind === 'deposit' ? 'deposit' : 'paid in full').run();
  }
  return amount;
}

// "That was a mistake: mark as not paid": the rows stay, voided.
export async function voidPayments(db, invoiceId) {
  await db.prepare("UPDATE payments SET voided_at = datetime('now') WHERE invoice_id = ?1 AND voided_at IS NULL AND kind = 'payment'").bind(invoiceId).run();
}

// What a job has paid, as one SQL sum over payments rows (alias `p`, voided rows already left
// out by the caller): payments less refunds. A damage deposit going back is the one refund that
// does not count against the job: the customer had paid, and got back what was only held.
export const DAMAGE_RETURNED = 'damage deposit refunded';
export const jobPaidSql = (p) => `COALESCE(SUM(CASE WHEN ${p}.kind = 'payment' THEN ${p}.amount_cents WHEN ${p}.kind = 'refund' AND COALESCE(${p}.note, '') NOT LIKE '${DAMAGE_RETURNED}%' THEN -${p}.amount_cents ELSE 0 END), 0)`;

// Damage deposit after the event: refund some or all of it, or keep some for damage. Both are
// their own rows (kind 'refund' / 'deposit_kept'); neither changes what the customer owes.
export async function depositHeld(db, invoiceId) {
  const row = await db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN kind = 'refund' THEN amount_cents END), 0) AS refunded,
      COALESCE(SUM(CASE WHEN kind = 'deposit_kept' THEN amount_cents END), 0) AS kept
    FROM payments WHERE invoice_id = ?1 AND voided_at IS NULL`).bind(invoiceId).first();
  return { refunded: row ? row.refunded : 0, kept: row ? row.kept : 0 };
}

export async function recordDepositOutcome(db, invoice, lines, kind, amountCents, method = '', tag = '') {
  const paid = (await paidByInvoice(db, [invoice.id]))[invoice.id] || 0;
  const bal = balanceOf(invoice, lines, paid);
  const collected = bal.refundable - bal.depositOwed;
  const { refunded, kept } = await depositHeld(db, invoice.id);
  const held = Math.max(0, collected - refunded - kept);
  const amount = Math.max(0, Math.min(held, Math.round(amountCents) || 0));
  if (amount > 0) {
    await db.prepare('INSERT INTO payments (invoice_id, amount_cents, received_on, method, note, kind) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(invoice.id, amount, chicagoDate(), method, `${kind === 'refund' ? DAMAGE_RETURNED : 'damage deposit kept for damage'}${tag}`, kind).run();
  }
  return { amount, held: held - amount };
}

// ---- Three endings (owner, 20 Oct 2026; admin-endings.mjs) ------------------------------------
// The refundable damage deposit still held: collected (balanceOf paidDeposit) less what was
// already refunded or kept (depositOutcomes / depositHeld). The ONE number "✓ Mark as done" asks
// about. out: { refunded, kept }.
// A cancelled invoice in words. Money that came in is never hidden behind "void": it says what
// was received and what went back (out.refunded: the refunds recorded on the invoice).
export function cancelledInvoiceWords(bal) {
  const paid = (bal && bal.paid) || 0;
  if (!paid) return 'Invoice cancelled. Nothing received.';
  const back = Math.min(paid, (bal && bal.refunded) || 0);
  const got = `Invoice cancelled. ${dollars(paid)} received`;
  if (!back) return `${got}, not returned.`;
  if (back === paid) return `${got}, all returned.`;
  return `${got}, ${dollars(back)} returned, ${dollars(paid - back)} not returned.`;
}
export const depositHeldCents = (bal, out = null) => (!bal || bal.void ? 0 : Math.max(0, (bal.paidDeposit || 0) - ((out && out.refunded) || 0) - ((out && out.kept) || 0)));
// Money still held on a job being cancelled: every payment in, less refunds and kept money.
export const cancelHeldCents = (bal, out = null) => (!bal ? 0 : Math.max(0, (bal.paid || 0) - ((out && out.refunded) || 0) - ((out && out.kept) || 0)));
// The rows an ending records carry this tag at the end of their note, so its undo ("Not done
// after all", "Not cancelled after all") takes exactly those rows off again (voided, never deleted).
export const DONE_TAG = ' (on Done)';
export const CANCEL_TAG = ' (on Cancel)';
// Everything still held on an invoice, as SQL (?1 = invoice id): payments less refunds and kept money.
const HELD_SQL = "(SELECT COALESCE(SUM(CASE WHEN kind = 'payment' THEN amount_cents ELSE -amount_cents END), 0) FROM payments WHERE invoice_id = ?1 AND voided_at IS NULL)";
// Cancel with money in: record what happened to it. how: 'refund' (all back), 'keep' (all kept),
// 'part' (refunded partCents, the rest kept). -> { refunded, kept } in cents. It voids the invoice
// in the same batch (D1 runs a batch as one transaction), so the money record and the void save
// together or not at all. Both write only while the money held is still what was just read, so a
// double tap records it once; stale: true when it moved in between (nothing written).
export async function recordCancelMoney(db, invoiceId, how, partCents = 0) {
  const paid = (await paidByInvoice(db, [invoiceId]))[invoiceId] || 0;
  const { refunded, kept } = await depositHeld(db, invoiceId);
  const held = Math.max(0, paid - refunded - kept);
  const back = how === 'refund' ? held : (how === 'part' ? Math.max(0, Math.min(held, Math.round(partCents) || 0)) : 0);
  const keep = how === 'keep' ? held : (how === 'part' ? held - back : 0);
  if (!(back + keep)) return { refunded: 0, kept: 0, stale: false };
  const [, r] = await db.batch([
    db.prepare(`UPDATE invoices SET status='void', updated_at=datetime('now') WHERE id=?1 AND status<>'void' AND ?2 = ${HELD_SQL}`).bind(invoiceId, held),
    db.prepare(`INSERT INTO payments (invoice_id, amount_cents, received_on, method, note, kind)
      SELECT ?1, x.cents, ?2, '', x.note, x.kind FROM (SELECT ?3 AS cents, ?4 AS note, 'refund' AS kind UNION ALL SELECT ?5, ?6, 'deposit_kept') x
      WHERE x.cents > 0 AND ?7 = ${HELD_SQL}`)
      .bind(invoiceId, chicagoDate(), back, `job cancelled: money refunded${CANCEL_TAG}`, keep, `job cancelled: money kept${CANCEL_TAG}`, held),
  ]);
  return r.meta.changes ? { refunded: back, kept: keep, stale: false } : { refunded: 0, kept: 0, stale: true };
}
// Money sent back AFTER an invoice was voided (kept at first, or voided before the question was
// asked). seen: what was still with us when the form was drawn; the row is written only while that
// is still true, so a double tap records it once. -> cents recorded (0: nothing written).
export const RETURN_TAG = ' (after Cancel)';
export async function recordVoidReturn(db, invoiceId, cents, seen) {
  if (!(Number.isInteger(cents) && Number.isInteger(seen) && cents > 0 && cents <= seen)) return 0;
  const r = await db.prepare(`INSERT INTO payments (invoice_id, amount_cents, received_on, method, note, kind)
    SELECT ?1, ?2, ?3, '', ?4, 'refund' WHERE EXISTS (SELECT 1 FROM invoices WHERE id = ?1 AND status = 'void')
      AND ?5 = (SELECT COALESCE(SUM(CASE kind WHEN 'payment' THEN amount_cents WHEN 'refund' THEN -amount_cents ELSE 0 END), 0) FROM payments WHERE invoice_id = ?1 AND voided_at IS NULL)`)
    .bind(invoiceId, cents, chicagoDate(), `money returned${RETURN_TAG}`, seen).run();
  return r.meta.changes ? cents : 0;
}
async function refundsTagged(db, invoiceId, tag) {
  const row = await db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM payments WHERE invoice_id = ?1 AND voided_at IS NULL AND kind = 'refund' AND note LIKE ?2")
    .bind(invoiceId, `%${tag}`).first();
  return row ? row.s : 0;
}
export const returnedAfterCancel = (db, invoiceId) => refundsTagged(db, invoiceId, RETURN_TAG);
// Why a voided invoice with a later return cannot be brought back as it was.
export const returnedWords = (cents, number) => `${dollars(cents)} was returned on invoice ${number} after it was voided, so it stays void. Make a new invoice instead. If the return was recorded by mistake, open the invoice and undo it first.`;
// The refund the Void or Cancel question wrote by hand: its tag, and no method. A refund that
// carries a method (one made through a card system, say) is never offered an undo.
export const UNDONE_TAG = ' (undone)';
export const UNDO_REFUND_LABEL = 'That refund was a mistake: undo it';
export async function voidRefunds(db, invoiceId) {
  const { results } = await db.prepare(`SELECT id, amount_cents, voided_at FROM payments WHERE invoice_id = ?1 AND kind = 'refund' AND method = ''
    AND ((voided_at IS NULL AND note LIKE ?2) OR (voided_at IS NOT NULL AND note LIKE ?3)) ORDER BY id`).bind(invoiceId, `%${CANCEL_TAG}`, `%${CANCEL_TAG}${UNDONE_TAG}`).all();
  const rows = results || [];
  return { open: rows.filter((r) => !r.voided_at), undone: rows.filter((r) => r.voided_at) };
}
// Takes that one record off (kept, marked undone). One statement holds every condition, so a
// second press, a second tab or a made-up row id changes nothing. -> cents undone (0: nothing).
export async function undoVoidRefund(db, invoiceId, paymentId) {
  const r = await db.prepare(`UPDATE payments SET voided_at = datetime('now'), note = note || ?3
    WHERE id = ?1 AND invoice_id = ?2 AND voided_at IS NULL AND kind = 'refund' AND method = '' AND note LIKE ?4
      AND EXISTS (SELECT 1 FROM invoices WHERE id = ?2 AND status = 'void')`)
    .bind(paymentId, invoiceId, UNDONE_TAG, `%${CANCEL_TAG}`).run();
  if (!r.meta.changes) return 0;
  return (await db.prepare('SELECT amount_cents FROM payments WHERE id = ?1').bind(paymentId).first()).amount_cents;
}
// hasEdit: this invoice has a customer card whose Edit page lists its money.
export const refundedWords = (cents, number, { hasEdit = false, canUndo = false } = {}) => {
  const fix = hasEdit ? `open the customer's card, tap Edit, tap Remove this payment under the ${dollars(cents)} refund, then bring it back.`
    : (canUndo ? `open invoice ${number}, tap ${UNDO_REFUND_LABEL}, then bring it back.` : '');
  return `You recorded ${dollars(cents)} sent back when you voided invoice ${number}, so it stays void. Make a new invoice instead.${fix ? ` If you did not send it back, ${fix}` : ''}`;
};
// Every way back from Void asks here first. Bringing back takes the void's money records off, so
// money recorded as sent back would count as received again. -> '' or the sentence to show.
export async function bringBackRefusal(db, invoiceId, number, { hasEdit = false } = {}) {
  const later = await returnedAfterCancel(db, invoiceId);
  if (later) return returnedWords(later, number);
  const atVoid = await refundsTagged(db, invoiceId, CANCEL_TAG);
  if (!atVoid) return '';
  return refundedWords(atVoid, number, { hasEdit, canUndo: (await voidRefunds(db, invoiceId)).open.length > 0 });
}
// The same money on two invoices of one customer, one of them voided and not all returned, is
// counted twice on the Money page. -> [{ number, voided, cents }] for this invoice's page.
export async function twiceRecorded(db, invoiceId) {
  const { results } = await db.prepare(`SELECT DISTINCT o.number AS number, o.status = 'void' AS voided, p.amount_cents AS cents
    FROM invoices me JOIN invoices o ON o.id <> me.id AND (o.status = 'void') <> (me.status = 'void')
      AND (o.request_key = me.request_key OR (TRIM(me.customer_email) <> '' AND LOWER(TRIM(o.customer_email)) = LOWER(TRIM(me.customer_email))))
    JOIN payments p ON p.invoice_id = o.id AND p.voided_at IS NULL AND p.kind = 'payment'
    JOIN payments m ON m.invoice_id = me.id AND m.voided_at IS NULL AND m.kind = 'payment' AND m.amount_cents = p.amount_cents
    WHERE me.id = ?1 AND (SELECT COALESCE(SUM(CASE kind WHEN 'payment' THEN amount_cents WHEN 'refund' THEN -amount_cents ELSE 0 END), 0)
      FROM payments WHERE invoice_id = CASE WHEN o.status = 'void' THEN o.id ELSE me.id END AND voided_at IS NULL) > 0`).bind(invoiceId).all();
  return results || [];
}
// One record on a voided invoice that is the same money as a payment on a live invoice of the same
// customer. Taking it off is not a refund: no money moved, so "Refunds issued" stays as it was.
// Never once a return is recorded here (then money did move), and never more records than the
// live invoices hold. ?1 = this invoice, ?2 = the payment.
const TWICE_TAG = ' (written down twice)';
const SAME_MONEY = `FROM invoices o JOIN payments q ON q.invoice_id = o.id AND q.voided_at IS NULL AND q.kind = 'payment' AND q.amount_cents = p.amount_cents
  WHERE o.id <> me.id AND o.status <> 'void'
    AND ((o.request_key = me.request_key AND me.request_key <> '') OR (TRIM(me.customer_email) <> '' AND LOWER(TRIM(o.customer_email)) = LOWER(TRIM(me.customer_email))))`;
const TWICE_FROM = `FROM payments p JOIN invoices me ON me.id = p.invoice_id
  WHERE me.id = ?1 AND me.status = 'void' AND p.kind = 'payment' AND p.voided_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.invoice_id = me.id AND r.kind = 'refund' AND r.voided_at IS NULL)
    AND (SELECT COUNT(*) ${SAME_MONEY}) > (SELECT COUNT(*) FROM payments d WHERE d.invoice_id = me.id AND d.kind = 'payment'
      AND d.voided_at IS NOT NULL AND d.amount_cents = p.amount_cents AND d.note LIKE '%${TWICE_TAG}')`;
// -> { id, cents, number } (number: the live invoice that also has it) or null.
export async function writtenTwice(db, invoiceId) {
  return (await db.prepare(`SELECT p.id AS id, p.amount_cents AS cents, (SELECT o.number ${SAME_MONEY} LIMIT 1) AS number ${TWICE_FROM} ORDER BY p.id LIMIT 1`)
    .bind(invoiceId).first()) || null;
}
// Takes that one record off (kept, marked undone), with the "money kept" note made at Cancel that
// counted it. Every condition is inside the writes, so a double tap or a made-up id changes
// nothing. -> cents taken off (0: nothing changed).
export async function removeWrittenTwice(db, invoiceId, paymentId) {
  const row = await db.prepare('SELECT amount_cents AS cents FROM payments WHERE id = ?1 AND invoice_id = ?2').bind(paymentId, invoiceId).first();
  if (!row) return 0;
  const eligible = `SELECT p.id ${TWICE_FROM} AND p.id = ?2`;
  const [, r] = await db.batch([
    db.prepare(`UPDATE payments SET voided_at = datetime('now') WHERE invoice_id = ?1 AND voided_at IS NULL AND kind = 'deposit_kept' AND note LIKE '%${CANCEL_TAG}' AND EXISTS (${eligible})`).bind(invoiceId, paymentId),
    db.prepare(`UPDATE payments SET voided_at = datetime('now'), note = note || '${TWICE_TAG}' WHERE id IN (${eligible})`).bind(invoiceId, paymentId),
  ]);
  return r.meta.changes ? row.cents : 0;
}
export async function voidTagged(db, invoiceId, tag) {
  await db.prepare("UPDATE payments SET voided_at = datetime('now') WHERE invoice_id = ?1 AND voided_at IS NULL AND kind IN ('refund','deposit_kept') AND note LIKE ?2")
    .bind(invoiceId, `%${tag}`).run();
}

// The invoice lines as the editor posts them (line_desc / line_qty / line_price / line_note /
// line_refundable, one of each per line). Used by the invoice editor and by "Change anything".
// line_auto ("<kind>:<sig>", util.mjs autoTag) keeps a starting line's kind only while the line is
// exactly as the auto draft wrote it; anything changed by hand saves with auto NULL.
export function linesFromForm(form) {
  const desc = form.getAll('line_desc'); const qty = form.getAll('line_qty');
  const price = form.getAll('line_price'); const note = form.getAll('line_note'); const ref = form.getAll('line_refundable');
  const auto = form.getAll('line_auto');
  const lines = [];
  desc.forEach((d, i) => {
    const description = String(d || '').trim();
    if (!description) return;
    const q = Number(qty[i]);
    const line = { description, qty: Number.isFinite(q) ? q : 1, unit_cents: toCents(price[i]), note: String(note[i] || '').replace(/\r\n?/g, '\n').trim(), refundable: ref[i] === '1' ? 1 : 0 };
    const [kind, sig] = String(auto[i] || '').split(':');
    line.auto = AUTO_KINDS.includes(kind) && sig === lineSig(line) ? kind : null;
    lines.push(line);
  });
  return lines;
}

export async function saveLines(db, invoiceId, lines) {
  const stmts = [db.prepare('DELETE FROM invoice_lines WHERE invoice_id = ?1').bind(invoiceId)];
  lines.forEach((l, i) => stmts.push(db.prepare('INSERT INTO invoice_lines (invoice_id, position, description, qty, unit_cents, note, refundable, auto) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
    .bind(invoiceId, i, l.description, l.qty, l.unit_cents, l.note, l.refundable, AUTO_KINDS.includes(l.auto) ? l.auto : null)));
  await db.batch(stmts);
}

// After a payment or an invoice line is changed by hand: the invoice's money status (and the
// request's, while it sits on a money step) follows the recorded payments, so a removed
// payment or a raised total reads "owes" again. Draft, void and done invoices are left alone.
export const MONEY_STATUS = { sent: 'invoiced', deposit_paid: 'deposit_paid', paid: 'paid' };
export async function syncMoneyStatus(db, invoiceId) {
  const inv = await db.prepare('SELECT * FROM invoices WHERE id = ?1').bind(invoiceId).first();
  if (!inv || !(inv.status in MONEY_STATUS)) return inv ? inv.status : '';
  const { results: lines } = await db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ?1').bind(invoiceId).all();
  const paid = (await paidByInvoice(db, [invoiceId]))[invoiceId] || 0;
  const bal = balanceOf(inv, lines || [], paid);
  // No money left on an invoice that never went out (a payment taken on a draft, then removed):
  // it is a Draft again, not "Sent", so Step 1 comes back on the card (progress.mjs pastFirstCall).
  const next = bal.total > 0 && bal.remaining === 0 ? 'paid' : (bal.paid > 0 ? 'deposit_paid' : (inv.sent_at ? 'sent' : 'draft'));
  if (next !== inv.status) await db.prepare("UPDATE invoices SET status = ?2, updated_at = datetime('now') WHERE id = ?1").bind(invoiceId, next).run();
  if (inv.request_key) {
    await db.prepare("UPDATE request_status SET status = ?2, updated_at = datetime('now') WHERE request_key = ?1 AND status IN ('invoiced','deposit_paid','paid')")
      .bind(inv.request_key, next === 'draft' ? 'new' : MONEY_STATUS[next]).run();
  }
  return next;
}
