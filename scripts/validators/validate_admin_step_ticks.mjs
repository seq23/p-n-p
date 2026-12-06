#!/usr/bin/env node
/**
 * Steps in any order (owner, 6 Dec 2026: "is there flexibility to check off steps out of order and
 * market them done? id like the propsoed default order but if i want to check something off or work
 * out of order i can"). Drives the real router over a fresh local database. Fails when:
 *  1. "See all steps" on a card or the Edit page's Steps has no "Mark done" on an open step, or a
 *     done step has no way back; returned is a form instead of the check-in link;
 *  2. a later step ticked first ticks an earlier one, or the next step is not the earliest open one
 *     (card data-current-step, the step bar and the Edit page agree);
 *  3. a hand tick of Invoice sent / Deposit paid / Paid in full changes ANY invoice, line, payment,
 *     balance, request status or the confirmed state (byte-identical snapshots), or it is not shown
 *     "marked by hand (no payment recorded)" with a link to the invoice;
 *  4. untick does not restore the step (row gone, the card as before), or no history line is
 *     written for a tick and an untick;
 *  5. a real payment after a hand tick shows the step twice or still "by hand";
 *  6. Setup done ticked here is not request_status.job_done_at (the Day sheet's fact); a takedown /
 *     pickup with a booking does not tick that booking, or ticks the earlier one with it;
 *  7. every step ticked with some by hand says "Finished" or offers ✓ Mark as done;
 *  8. a forged step, an unsigned post, a put-away card, an untick of a step not ticked by hand or a
 *     failed write changes anything or says ✓; a failed read of the hand ticks shows a step done;
 *  9. the calendar Move stops working after ticks.
 * Rule 0: fewer than 70 checks, or a list it walks coming back empty, is a failure.
 */
import { mod } from './lib/admin_harness.mjs';
import { session } from './lib/admin_scenario.mjs';

const ST = await mod('functions/_lib/steps.mjs');
const LG = await mod('functions/_lib/ledger.mjs');
const C = await mod('functions/_lib/calendar.mjs');

const errors = [];
let checks = 0;
const must = (ok, msg) => { checks += 1; if (!ok) errors.push(msg); };
const nonEmpty = (list, what) => { if (!list || !list.length) errors.push(`Rule 0: ${what} is empty, nothing was checked`); return list || []; };

const s = await session();
const plus = (n) => s.util.todayISO(n);
const cardOf = (html, rk) => { const i = html.indexOf(`id="c-${rk}"`); if (i < 0) return ''; const j = html.indexOf('<article', i + 10); return html.slice(i, j < 0 ? undefined : j); };
const card = async (rk) => cardOf((await s.get('/admin/')).text, rk);
const edit = async (rk) => (await s.get(`/admin/requests/edit?r=${encodeURIComponent(rk)}`)).text;
const cur = (c) => (c.match(/data-current-step="([^"]+)"/) || [])[1];
const states = (c) => Object.fromEntries([...c.matchAll(/data-all-step="([^"]+)" data-state="([^"]+)"/g)].map((m) => [m[1], m[2]]));
const tick = (rk, step, extra = {}) => s.post('/admin/requests/step', { r: rk, step, do: 'done', ...extra });
const untick = (rk, step, extra = {}) => s.post('/admin/requests/step', { r: rk, step, do: 'undo', ...extra });
const msgOf = (loc) => decodeURIComponent(((loc.match(/[?&][me]=([^&#]*)/) || [])[1] || '').replace(/\+/g, ' '));
const isErr = (loc) => /[?&]e=/.test(loc);
const events = async (key) => (await s.all('SELECT what FROM request_events WHERE request_key = ?1 ORDER BY id', key)).map((e) => e.what);
const ticks = async (key) => s.all('SELECT step FROM request_step_ticks WHERE request_key = ?1 ORDER BY step', key);
const rowOf = (c, k) => { const i = c.indexOf(`data-all-step="${k}"`); if (i < 0) return ''; const j = c.indexOf('</li>', i); return c.slice(i, j); };
// Everything money or confirmed: invoices, lines, payments, the ledger balance, request_status, request_steps.
async function moneySnap(key) {
  const invs = await s.all('SELECT * FROM invoices WHERE request_key = ?1 ORDER BY id', key);
  const ids = invs.map((i) => i.id);
  const lines = ids.length ? await s.all(`SELECT * FROM invoice_lines WHERE invoice_id IN (${ids.join(',')}) ORDER BY id`) : [];
  const pays = ids.length ? await s.all(`SELECT * FROM payments WHERE invoice_id IN (${ids.join(',')}) ORDER BY id`) : [];
  const bals = await LG.balances(s.db);
  return JSON.stringify({ invs, lines, pays, bal: ids.map((id) => bals[id] || null), st: await s.one('SELECT * FROM request_status WHERE request_key = ?1', key), steps: await s.one('SELECT * FROM request_steps WHERE request_key = ?1', key) });
}

// ---- A party request from the real website form, with its auto draft ---------------------------
const party = await s.siteRequest({ service: 'party', party_event: 'Birthday', party_where: 'Home', event_date: plus(20), location: 'Bartlett', name: 'Tess TEST Tickorder', phone: '901-555-0801', email: 'tess.tick@example.com' });
must(party.row, 'the party TEST request did not arrive');
const pKey = party.row.request_key; const pRk = s.rk(pKey);
const plan = nonEmpty(ST.stepPlan(['party']), 'party plan');

// 1. Controls on the card and the Edit page.
{
  const c = await card(pRk);
  must(c.length > 200, 'the party card is not on the main page');
  must(/data-any-order>Tick any step, in any order\. The next step is the first one still open\./.test(c), 'the fold does not say steps can be ticked in any order');
  for (const k of plan) must(new RegExp(`<form class="tick" method="post" action="/admin/requests/step">[^]*?name="step" value="${k}"[^]*?data-tick="${k}"`).test(rowOf(c, k)), `the open step ${k} has no Mark done on the card`);
  const e = await edit(pRk);
  must(/id="steps" data-edit-section="steps"><h2>Steps<\/h2>/.test(e), 'the Edit page has no Steps section');
  for (const k of plan) must(new RegExp(`name="from" value="edit"[^]*?data-tick="${k}"`).test(rowOf(e, k)), `the Edit page step ${k} has no Mark done (from=edit)`);
  must(cur(c) === 'called', `a new card does not start on Called back (${cur(c)})`);
}

// 2 + 3. A later money step first, by hand: earlier steps stay open, money is byte-identical.
{
  const inv0 = await s.one('SELECT id, status, sent_at FROM invoices WHERE request_key = ?1', pKey);
  must(inv0 && inv0.status === 'draft', 'the party request has no draft invoice to watch');
  const snap = await moneySnap(pKey);
  const conf0 = /data-confirmed="([01])"/.exec(await card(pRk))[1];
  const res = await tick(pRk, 'deposit');
  must(res.status === 303 && !isErr(res.location) && /Deposit paid ✓ Marked by hand \(no payment recorded\)/.test(msgOf(res.location)), `the hand tick of Deposit paid did not say what it is (${msgOf(res.location)})`);
  let c = await card(pRk);
  let st = states(c);
  must(st.deposit === 'done' && st.called === 'now' && st.invoiced === 'to come' && st.setup === 'to come', `ticking Deposit paid first changed the earlier steps (${JSON.stringify(st)})`);
  must(cur(c) === 'called' && /data-step-count[^>]*>Step 1 of 6: call back</.test(c), `after a later tick the next step is not the earliest open (${cur(c)})`);
  must(/data-all-step="deposit" data-state="done" data-by-hand[^]*?data-hand>marked by hand \(no payment recorded\) <a href="\/admin\/invoices\/\d+" data-hand-link/.test(c), 'the hand tick is not shown "marked by hand (no payment recorded)" with the invoice link');
  must(/data-step="deposit" data-step-done data-hand><span class="ck"[^>]*>✓<\/span><span class="t">Deposit paid · by hand/.test(c), 'the step bar chip does not say "by hand"');
  must(await moneySnap(pKey) === snap, 'a hand tick of Deposit paid changed an invoice, payment, balance, status or confirmed row');
  must(/data-confirmed="([01])"/.exec(c)[1] === conf0, 'a hand tick changed the confirmed state on the card');
  // Paid in full and Invoice sent by hand: still nothing about money changes.
  await tick(pRk, 'paid');
  await tick(pRk, 'invoiced');
  c = await card(pRk);
  st = states(c);
  must(st.paid === 'done' && st.invoiced === 'done' && st.called === 'now' && st.setup === 'to come' && st.takedown === 'to come', `three hand ticks moved other steps (${JSON.stringify(st)})`);
  must(/data-all-step="invoiced"[^]*?data-hand>marked by hand \(no invoice recorded as sent\)/.test(c), 'Invoice sent by hand does not say no invoice is recorded as sent');
  must(await moneySnap(pKey) === snap, 'hand ticks of Paid in full / Invoice sent changed money, the invoice or confirmed');
  const inv1 = await s.one('SELECT status, sent_at FROM invoices WHERE id = ?1', inv0.id);
  must(inv1.status === 'draft' && !inv1.sent_at, 'a hand tick sent or changed the invoice');
  must(!/data-finished|Finished ✓/.test(c), 'hand ticks made the card Finished');
  // The callback list still has them (a hand tick never counts as a later fact).
  const CL = await mod('functions/_lib/callback-list.mjs');
  const rows = await CL.callbackRows(s.db, plus(0));
  must(nonEmpty(rows, 'callback list').some((r) => r.key === pKey), 'a hand tick took the request off the callback list');
  const ev = await events(pKey);
  must(ev.includes('Deposit paid: marked by hand (no payment recorded)') && ev.includes('Paid in full: marked by hand (no payment recorded)'), `no history line for the hand ticks (${ev.slice(-3).join(' | ')})`);
  must((await ticks(pKey)).length === 3, 'the three hand ticks are not stored');
  // Edit page agrees.
  const e = await edit(pRk);
  must(/data-all-step="deposit" data-state="done" data-by-hand/.test(e) && /data-all-step="called" data-state="now"/.test(e), 'the Edit page Steps disagree with the card');
}

// 4. Untick restores; history says so; an untick from the Edit page goes back there.
{
  const res = await untick(pRk, 'paid', { from: 'edit' });
  must(res.status === 303 && res.location.startsWith(`/admin/requests/edit?r=${encodeURIComponent(pRk)}&m=`) && /#steps$/.test(res.location), `an untick from the Edit page did not go back to Steps (${res.location})`);
  const c = await card(pRk);
  const st = states(c);
  must(st.paid === 'to come' && !/data-all-step="paid"[^>]*data-by-hand/.test(c), 'untick did not restore Paid in full');
  must(!(await ticks(pKey)).some((t) => t.step === 'paid'), 'untick left the hand tick row');
  must((await events(pKey)).includes('Paid in full: hand tick taken back'), 'no history line for the untick');
  must(/data-row-undo="deposit" data-undo-kind="form"[^]*?name="do" value="undo"/.test(rowOf(c, 'deposit')), 'a hand-ticked step has no untick on the list');
  await untick(pRk, 'invoiced');
  must(states(await card(pRk)).invoiced === 'to come', 'untick did not restore Invoice sent');
}

// 5. A real payment later: the step shows done once, by the payment, not "by hand".
{
  const inv = await s.one('SELECT id FROM invoices WHERE request_key = ?1', pKey);
  await s.post(`/admin/invoices/${inv.id}/status`, { action: 'texted' });
  const r = await s.post(`/admin/invoices/${inv.id}/status`, { action: 'deposit_paid', method: 'cash' });
  must(r.status === 303, 'the real deposit did not save');
  const c = await card(pRk);
  must((c.match(/data-all-step="deposit"/g) || []).length === 1 && states(c).deposit === 'done' && !/data-all-step="deposit"[^>]*data-by-hand/.test(c), 'a real deposit after a hand tick shows twice or still "by hand"');
  must((c.match(/data-step="deposit" data-step-done/g) || []).length === 1 && !/Deposit paid · by hand/.test(c), 'the step bar shows the deposit twice or "by hand" after the real payment');
  must((await s.all("SELECT id FROM payments WHERE invoice_id = ?1 AND voided_at IS NULL AND kind NOT IN ('refund','deposit_kept')", inv.id)).length === 1, 'the hand tick added a payment beside the real one');
}

// 6. Stored steps tick through their own stored facts; booking steps tick only their booking.
{
  const res = await tick(pRk, 'setup');
  must(res.status === 303 && /Setup done ✓/.test(msgOf(res.location)), `Setup done did not tick (${msgOf(res.location)})`);
  const st = await s.one('SELECT job_done_at, status FROM request_status WHERE request_key = ?1', pKey);
  must(Boolean(st.job_done_at) && st.status === 'job_done', 'Setup done from the steps list is not request_status.job_done_at (the Day sheet fact)');
  must(!(await ticks(pKey)).some((t) => t.step === 'setup'), 'Setup done wrote a hand tick instead of the stored fact');
  must((await events(pKey)).includes('Setup done: ticked on the steps list'), 'no history line for Setup done');
}
const party2 = await s.siteRequest({ service: 'party', party_event: 'Birthday', party_where: 'Home', event_date: plus(22), location: 'Bartlett', name: 'Theo TEST Takedown', phone: '901-555-0802', email: 'theo.td@example.com' });
must(party2.row, `the second party TEST request did not arrive (${party2.status} ${party2.text.slice(0, 200)})`);
const p2Key = party2.row.request_key; const p2Rk = s.rk(p2Key);
{
  for (const [kind, date] of [['party_setup', plus(22)], ['party_takedown', plus(23)]]) await C.saveRequestBooking(s.db, p2Key, { kind, date, time: null, customer_name: 'Theo TEST Takedown', phone: '901-555-0802', email: '', place: 'Bartlett', items: 'Decor' });
  const tdB = await s.one("SELECT * FROM bookings WHERE request_key = ?1 AND kind = 'party_takedown'", p2Key);
  const setupB = await s.one("SELECT * FROM bookings WHERE request_key = ?1 AND kind = 'party_setup'", p2Key);
  must(Boolean(tdB) && Boolean(setupB), 'the second party has no setup + takedown booking to tick');
  if (tdB && setupB) {
    const snap = await moneySnap(p2Key);
    const res = await tick(p2Rk, 'takedown');
    must(res.status === 303 && !isErr(res.location), `Takedown done did not tick (${msgOf(res.location)})`);
    must(Boolean((await s.one('SELECT done_at FROM bookings WHERE id = ?1', tdB.id)).done_at), 'Takedown done did not mark its booking done');
    must(!(await s.one('SELECT done_at FROM bookings WHERE id = ?1', setupB.id)).done_at && !(await s.one('SELECT job_done_at FROM request_status WHERE request_key = ?1', p2Key)).job_done_at, 'Takedown done ticked the setup with it (out of order must leave earlier steps open)');
    must(!(await ticks(p2Key)).length, 'a booked takedown wrote a hand tick');
    const c = await card(p2Rk);
    const st = states(c);
    must(st.takedown === 'done' && st.setup !== 'done' && st.invoiced !== 'done', `the takedown tick moved other steps (${JSON.stringify(st)})`);
    must(await moneySnap(p2Key) === snap, 'Takedown done changed money or confirmed');
    // 9. The calendar Move still works after ticks.
    const mv = await s.post(`/admin/calendar/bookings/${setupB.id}/move`, { date: plus(27) });
    must(mv.status === 303 && mv.location.startsWith(`/admin/day/${plus(27)}?m=`), `the calendar Move did not work after ticks (${mv.location})`);
    must((await s.one('SELECT date FROM bookings WHERE id = ?1', setupB.id)).date === plus(27), 'the calendar Move did not move the booking');
    must(states(await card(p2Rk)).takedown === 'done', 'the takedown tick was lost by the calendar Move');
  }
}

// 6b. Rentals: Returned is the check-in link (never a form); Picked up ticks only its booking.
const rent = await s.siteRequest({ service: 'rentals', games: ['giant-uno'], duration: 'day', rental_date: plus(30), pickup_when: 'morning', return_when: 'after', name: 'Remy TEST Rentals', phone: '901-555-0803', email: 'remy.tick@example.com' });
must(rent.row, 'the rentals TEST request did not arrive');
const rKey = rent.row.request_key; const rRk = s.rk(rKey);
{
  let c = await card(rRk);
  must(new RegExp(`<a class="btn ghost tickbtn" href="/admin/returns\\?k=${rRk}" data-tick="returned"`).test(rowOf(c, 'returned')) && !/<form class="tick"/.test(rowOf(c, 'returned')), 'Returned on the list is not the check-in link');
  const pick = await s.one("SELECT * FROM bookings WHERE request_key = ?1 AND kind = 'rental_pickup'", rKey);
  const res = await tick(rRk, 'picked');
  must(res.status === 303 && !isErr(res.location), `Picked up did not tick (${msgOf(res.location)})`);
  if (pick) must(Boolean((await s.one('SELECT done_at FROM bookings WHERE id = ?1', pick.id)).done_at) && !(await ticks(rKey)).length, 'Picked up with a booking did not mark the booking (or wrote a hand tick)');
  else must((await ticks(rKey)).some((t) => t.step === 'picked'), 'Picked up with no booking did not keep a hand tick');
  c = await card(rRk);
  const st = states(c);
  must(st.picked === 'done' && st.returned !== 'done' && st.deposit !== 'done', `Picked up moved other steps (${JSON.stringify(st)})`);
  const ret = await tick(rRk, 'returned');
  must(ret.location.startsWith('/admin/returns?k='), 'a Returned tick did not send her to the check-in');
}

// 7. Every step ticked, some by hand: never Finished, never ✓ Mark as done.
const party3 = await s.siteRequest({ service: 'party', party_event: 'Birthday', party_where: 'Home', event_date: plus(25), location: 'Bartlett', name: 'Tia TEST Alltick', phone: '901-555-0804', email: 'tia.all@example.com' });
const p3Key = party3.row.request_key; const p3Rk = s.rk(p3Key);
{
  const snap = await moneySnap(p3Key);
  for (const k of [...plan].reverse()) await tick(p3Rk, k);
  const c = await card(p3Rk);
  const st = states(c);
  must(plan.every((k) => st[k] === 'done'), `not every step ticked (${JSON.stringify(st)})`);
  must(cur(c) === 'ticked' && /data-next-step="ticked"[^]*?Every step is ticked[^]*?Marked by hand: [^<]*Deposit paid[^<]*No payment or invoice is recorded/.test(c), `all ticked by hand does not say so (${cur(c)})`);
  must(!/data-finished|Finished ✓|data-put-away-prompt/.test(c) && !/data-help="card\.markDone"/.test(c), 'all ticked by hand shows Finished or ✓ Mark as done');
  must(/data-next-step="ticked"[^]*?href="\/admin\/invoices\/\d+"/.test(c), 'the all-ticked box has no link to record the money');
  const stRow = await s.one('SELECT job_done_at, status FROM request_status WHERE request_key = ?1', p3Key);
  must(Boolean(stRow.job_done_at), 'Setup done in the all-ticked run is not stored');
  const after = JSON.parse(await moneySnap(p3Key)); const before = JSON.parse(snap);
  must(JSON.stringify([after.invs, after.lines, after.pays, after.bal]) === JSON.stringify([before.invs, before.lines, before.pays, before.bal]), 'ticking every step changed money');
}

// 8. Refusals change nothing and never say ✓; a failed read or write is never "done".
{
  const snap = JSON.stringify([await ticks(pKey), await moneySnap(pKey), (await events(pKey)).length]);
  const forged = await tick(pRk, 'returned');
  must(isErr(forged.location) && /not on this card/.test(msgOf(forged.location)), 'a forged step (Returned on a party) was not refused');
  const junk = await tick(pRk, 'paid; DROP TABLE x');
  must(isErr(junk.location), 'a junk step was not refused');
  const notHand = await untick(pRk, 'setup');
  must(isErr(notHand.location) && /not marked by hand/.test(msgOf(notHand.location)), 'an untick of a step not ticked by hand was not refused');
  const again = await tick(pRk, 'setup');
  must(/is ticked already\./.test(msgOf(again.location)) && !isErr(again.location), 'a tick of a done step did not say it is ticked already');
  const ghost = await tick(s.rk('no-such-request'), 'deposit');
  must(isErr(ghost.location) && /That request was not found/.test(msgOf(ghost.location)), `a missing request was not refused (${ghost.location})`);
  const outRes = await s.post('/admin/requests/step', { r: pRk, step: 'paid', do: 'done' }, { auth: false });
  must(!/✓/.test(msgOf(outRes.location)), `a signed-out tick said ✓ (${outRes.status} ${outRes.location})`);
  must(JSON.stringify([await ticks(pKey), await moneySnap(pKey), (await events(pKey)).length]) === snap, 'a refused tick still wrote something');
  must(!(await ticks(pKey)).some((t) => t.step === 'paid'), 'a signed-out tick wrote a hand tick');
  // Put away: refused.
  await s.post('/admin/requests/archive', { r: p3Rk });
  const away = await untick(p3Rk, 'deposit');
  must(isErr(away.location) && (await ticks(p3Key)).some((t) => t.step === 'deposit'), 'an untick on a put-away card was not refused');
  // A failed read of the hand ticks: the step shows open, never done; Called back is kept.
  const brokenDb = { prepare: (sql) => ({ all: async () => { if (/request_step_ticks/.test(sql)) throw new Error('TEST outage'); return { results: [{ request_key: 'k1', called_at: '2026-12-01', confirmed_at: null }] }; } }) };
  const log = console.log; console.log = () => {};
  const st = await ST.loadStored(brokenDb);
  console.log = log;
  must(st.k1 && st.k1.called_at && !st.k1.ticks, 'a failed hand-tick read lost Called back or invented ticks');
  const pr = { steps: [], void: false };
  const der = ST.deriveSteps({ r: {}, services: ['party'], pr, stored: st.k1, today: plus(0) });
  must(der.steps.every((x) => x.key === 'called' || !x.done), 'a failed hand-tick read shows a step done');
  // A failed write: says "may not have saved", never ✓.
  await s.db.prepare('DROP TABLE request_step_ticks').run();
  console.log = () => {};
  const fail = await tick(pRk, 'paid');
  console.log = log;
  must(isErr(fail.location) && /may not have saved/.test(msgOf(fail.location)) && !/✓/.test(msgOf(fail.location)), `a failed write said done (${msgOf(fail.location)})`);
  console.log = () => {};
  const c = await card(pRk);
  console.log = log;
  must(c.length > 200 && states(c).paid !== 'done' && !/data-by-hand/.test(c), 'with the hand-tick table gone the card broke or showed Paid in full done');
}

// Pure: a later hand tick never feeds "later" (Called back), confirmed, paidFull or finished.
{
  const der = ST.deriveSteps({ r: {}, services: ['party'], pr: { steps: [] }, stored: { ticks: { deposit: 'x', paid: 'x', invoiced: 'x' } }, today: plus(0) });
  must(!der.called && !der.confirmed && !der.paidFull && !der.depositIn && !der.sent && !der.finished && der.current === 'called', 'a hand tick fed Called back, confirmed or money in the pure rules');
  must(ST.tickHow({ takedownBooking: { id: 9 } }, 'takedown').kind === 'booking' && ST.tickHow({}, 'takedown').kind === 'hand' && ST.tickHow({}, 'setup').kind === 'stored' && ST.tickHow({}, 'returned').kind === 'returns', 'tickHow does not route each step to its own fact');
  const booked = ST.deriveSteps({ r: {}, services: ['party'], pr: { steps: [] }, bookings: [{ id: 3, kind: 'party_takedown', date: plus(5) }], tdS: { status: 'booked', booking: { id: 3 } }, stored: { ticks: { takedown: 'x' } }, today: plus(0) });
  must(!booked.steps.find((x) => x.key === 'takedown').done, 'a hand tick counts over an open takedown booking (the booking must decide)');
}

if (checks < 70) errors.push(`Rule 0: only ${checks} checks ran (need 70+)`);
if (errors.length) {
  console.error(`validate_admin_step_ticks: FAIL (${errors.length} of ${checks})`);
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log(`validate_admin_step_ticks: OK (${checks} checks: any step ticks in any order on the card and the Edit page; later first leaves earlier open, next = earliest open; hand ticks of money/invoice steps leave invoices, payments, balance, status and confirmed byte-identical; untick restores; a real payment later shows once; Setup done = job_done_at; booked takedown / pickup tick only their booking; all ticked by hand is never Finished; refusals and outages never say done; calendar Move still works)`);
