#!/usr/bin/env node
/**
 * All steps on a card and Change event date (owner, 6 Dec 2026: "i also need to be able to see the
 * full set of steps for a customer (right now it only shows what step im on) ... and i need to be
 * able to change the event date (the custoemr and I may decide on a different date)"; and "i see
 * that we can move people around on the calendar ----that stays that is good. make sure that still
 * works too").
 *
 * Fails when:
 *  1. a card has no folded "See all N steps" list, it opens by itself, or the list is not every
 *     step of deriveSteps (steps.mjs) in order with exactly one "now", the done ones "done" and the
 *     rest "to come"; a finished card shows a "now"; a step is invented;
 *  2. a card or Everything about <name> lacks Change event date, or saving it: does not save the
 *     date, leaves a linked booking (setup, takedown, rental pickup / return) on the old day, keeps
 *     the old day-before reminder mark, sends anything (mailer or a sent copy), writes no history
 *     "old → new (by Valerie)", or the calendar day page does not show the job on the new day;
 *  3. a porch takedown or a booking already done moves; the porch takedown left before the
 *     install is not pointed out; an unsent draft's due date after the new date is not pulled in;
 *     a sent invoice is changed (it is only pointed out);
 *  4. an empty / bad date, the same date, a missing request or a signed-out post changes anything;
 *  5. the calendar move (drag or Move, POST /admin/calendar/bookings/<id>/move) stops working, or
 *     after it the card and the Change event date box disagree with the calendar; a later Change
 *     event date counts from the moved day (the calendar is the source of truth once booked);
 *  6. "What they told us" reads the form's day over the booked one; section 4 of Everything about
 *     stops showing the date as they sent it.
 * Rule 0: fewer than 60 checks, or any list it walks coming back empty, is a failure.
 */
import { mod } from './lib/admin_harness.mjs';
import { session } from './lib/admin_scenario.mjs';

const V = await mod('functions/_lib/views.mjs');
const ST = await mod('functions/_lib/steps.mjs');
const ED = await mod('functions/_lib/event-date.mjs');
const C = await mod('functions/_lib/calendar.mjs');
const { shortDate } = await mod('functions/_lib/util.mjs');

const errors = [];
let checks = 0;
const must = (ok, msg) => { checks += 1; if (!ok) errors.push(msg); };
const nonEmpty = (list, what) => { if (!list || !list.length) errors.push(`Rule 0: ${what} is empty, nothing was checked`); return list || []; };

const s = await session();
const plus = (n) => s.util.todayISO(n);
const cardOf = (html, rk) => { const i = html.indexOf(`id="c-${rk}"`); if (i < 0) return ''; const j = html.indexOf('<article', i + 10); return html.slice(i, j < 0 ? undefined : j); };
const card = async (rk) => cardOf((await s.get('/admin/')).text, rk);
const bookingsOf = async (key) => s.all('SELECT * FROM bookings WHERE request_key = ?1 ORDER BY kind', key);
const bk = async (key, kind) => s.one('SELECT * FROM bookings WHERE request_key = ?1 AND kind = ?2', key, kind);
const events = async (key) => (await s.all('SELECT what FROM request_events WHERE request_key = ?1 ORDER BY id', key)).map((e) => e.what);
const sentCopies = async () => (await s.one('SELECT COUNT(*) AS n FROM invoice_sent_copies')).n;
const change = (rk, date, extra = {}) => s.post('/admin/requests/edit/event-date', { r: rk, date, ...extra });
const msgOf = (loc) => decodeURIComponent(((loc.match(/[?&][me]=([^&#]*)/) || [])[1] || '').replace(/\+/g, ' '));
const allStates = (c) => [...c.matchAll(/data-all-step="([^"]+)" data-state="([^"]+)"/g)].map((m) => [m[1], m[2]]);

// ---- 1. All steps, folded, every step with its state -------------------------------------------
const party = await s.siteRequest({ service: 'party', party_event: 'Birthday', party_where: 'Home', event_date: plus(20), location: 'Bartlett', name: 'Tina Teststeps', phone: '901-555-0701', email: 'tina.steps@example.com' });
must(party.row, 'the party TEST request did not arrive');
const pKey = party.row.request_key; const pRk = s.rk(pKey);
{
  let c = await card(pRk);
  must(c.length > 200, 'the party card is not on the main page');
  must(/<details class="allsteps" data-all-steps><summary data-help="card\.allSteps"[^>]*><span class="t-shut">See all 6 steps ▾<\/span><span class="t-open">Hide the steps ▴<\/span><\/summary>/.test(c), 'the card has no folded "See all 6 steps ▾" (or it opens by itself)');
  const want = ST.stepPlan(['party']).map((k) => ST.stepLabel(k, ['party']));
  const got = [...c.matchAll(/data-all-step="[^"]+" data-state="[^"]+"[^>]*><span class="ck"[^>]*>[^<]*<\/span><span class="t">([^<]+)<\/span>/g)].map((m) => m[1]);
  must(JSON.stringify(got) === JSON.stringify(nonEmpty(want, 'party step plan')), `the all-steps list is not every party step in order (${got.join(' / ')})`);
  let st = allStates(c);
  must(st.length === 6 && st[0][1] === 'now' && st.slice(1).every(([, v]) => v === 'to come'), `a new card's states are not now, then to come (${st.map((x) => x.join(':')).join(' ')})`);
  must(/data-state="now" aria-current="step"/.test(c) && (c.match(/data-state="now"/g) || []).length === 1, 'not exactly one step marked now (aria-current)');
  must(/data-step-count[^>]*>Step 1 of 6: call back</.test(c), 'the short step bar is gone');
  // Tick Called back: step 1 done, step 2 now, the rest to come.
  const called = await s.post('/admin/requests/called', { r: pRk });
  must(called.status === 303, 'Called back did not save');
  c = await card(pRk);
  st = allStates(c);
  must(st.length === 6 && st[0][0] === 'called' && st[0][1] === 'done' && st[1][1] === 'now' && st.slice(2).every(([, v]) => v === 'to come'), `after Called back the states are not done, now, to come (${st.map((x) => x.join(':')).join(' ')})`);
  must(/data-all-step="called" data-state="done"><span class="ck" aria-hidden="true">✓<\/span>/.test(c), 'a done step does not show its ✓');
}
// Pure: a finished card has no "now"; no steps -> nothing drawn; rentals steps are the rentals plan.
{
  const fin = { finished: true, current: 'finished', total: 2, steps: [{ key: 'called', n: 1, label: 'Called back', done: true }, { key: 'paid', n: 2, label: 'Paid in full', done: true }] };
  const h = V.allStepsFold(fin);
  must(!/data-state="now"/.test(h) && (h.match(/data-state="done"/g) || []).length === 2, 'a finished card still shows a step as now');
  must(V.allStepsFold({ steps: [] }) === '' && V.allStepsFold(null) === '', 'an empty step list draws an empty fold');
  const rs = ST.deriveSteps({ r: {}, services: ['rentals'], pr: null, today: plus(0) });
  const rh = V.allStepsFold(rs);
  must((rh.match(/data-all-step=/g) || []).length === nonEmpty(rs.steps, 'rentals steps').length && /See all 6 steps/.test(rh) && /Picked up/.test(rh) && /Deposit given back/.test(rh), 'the rentals card does not list all 6 rentals steps');
}

// ---- 2. Change event date on a booked party: answer + bookings + calendar, nothing sent ----------
await C.saveRequestBooking(s.db, pKey, { kind: 'party_setup', date: plus(20), time: '14:00', customer_name: 'Tina Teststeps', phone: '901-555-0701', email: '', place: 'Bartlett', items: 'Decor' });
await C.saveRequestBooking(s.db, pKey, { kind: 'party_takedown', date: plus(21), time: null, customer_name: 'Tina Teststeps', phone: '901-555-0701', email: '', place: 'Bartlett', items: 'Decor' });
await s.db.prepare("UPDATE bookings SET reminded_at = datetime('now'), email_reminded_at = datetime('now') WHERE request_key = ?1").bind(pKey).run();
{
  const c = await card(pRk);
  must(/<details class="evchg" data-event-date><summary data-help="card\.changeEventDate"[^>]*>Change date<\/summary><form method="post" action="\/admin\/requests\/edit\/event-date">/.test(c), 'the card has no "Change date" beside the date line');
  must(new RegExp(`name="date" type="date" required value="${plus(20)}"`).test(c), 'the card\'s date box does not start at the booked day');
  must(/data-event-date-help>The setup and takedown on the calendar move with it\. Nothing is sent to Tina\.</.test(c), 'the card does not say what moves and that nothing is sent');
  const ed = (await s.get(`/admin/requests/edit?r=${pRk}`)).text;
  must(/data-edit-event-date><h3>Event date · /.test(ed) && /action="\/admin\/requests\/edit\/event-date"/.test(ed) && /data-help="edit\.saveEventDate"/.test(ed), 'Everything about <name> has no Change event date');
}
const mailBefore = s.env.sent.length; const copiesBefore = await sentCopies();
const evBefore = (await events(pKey)).length;
{
  const res = await change(pRk, plus(25), { from: 'card' });
  must(res.status === 303 && res.location.startsWith('/admin/?m=') && res.location.endsWith(`#c-${pRk}`), `the card save does not come back to the card (${res.location})`);
  const m = msgOf(res.location);
  must(m.startsWith(`Event date changed to ${shortDate(plus(25))} ✓`) && /Nothing was sent to Tina\./.test(m) && /party setup/.test(m), `the card flash is not plain ("${m}")`);
  const setup = await bk(pKey, 'party_setup'); const td = await bk(pKey, 'party_takedown');
  must(setup.date === plus(25) && setup.time === '14:00', `the setup did not move to the new day with its time (${setup.date} ${setup.time})`);
  must(td.date === plus(26), `the party takedown did not move by the same days (${td.date})`);
  must(!setup.reminded_at && !setup.email_reminded_at && !td.reminded_at, 'the old day-before reminder mark stayed on a moved booking');
  must(Number(setup.edited_by_hand) === 1, 'a moved booking is not marked as hers (an invoice send could move it back)');
  const row = await s.one('SELECT details_edits FROM requests WHERE request_key = ?1', pKey);
  must(JSON.parse(row.details_edits).event_date === plus(25), 'the new event date is not saved on the request');
  must(s.env.sent.length === mailBefore && (await sentCopies()) === copiesBefore, 'Change event date sent something to the customer');
  const ev = (await events(pKey)).slice(evBefore);
  must(ev.includes(`Event date: ${shortDate(plus(20))} → ${shortDate(plus(25))} (by Valerie)`), `no "Event date: old → new (by Valerie)" history line (${ev.join(' | ')})`);
  must(ev.includes(`Party setup moved with it: ${shortDate(plus(20))} → ${shortDate(plus(25))} (by Valerie)`) && ev.includes(`Party takedown moved with it: ${shortDate(plus(21))} → ${shortDate(plus(26))} (by Valerie)`), 'the moved bookings are not in the history');
  const day = (await s.get(`/admin/day/${plus(25)}`)).text; const oldDay = (await s.get(`/admin/day/${plus(20)}`)).text;
  must(/Tina/.test(day) && !/Tina/.test(oldDay), 'the calendar day page does not show the job on the new day (or still on the old one)');
  const feedB = (await C.listBookings(s.db, plus(25), plus(25))).filter((b) => b.request_key === pKey);
  must(feedB.length === 1 && feedB[0].kind === 'party_setup', 'the calendar list (feed) does not carry the setup on the new day');
  const c = await card(pRk);
  must(new RegExp(`data-when>${shortDate(plus(25))}`).test(c), 'the card date line does not read the new day');
  must(new RegExp(`data-told-item="event">${shortDate(plus(25))}`).test(c), '"What they told us" does not read the new day');
  const ed = (await s.get(`/admin/requests/edit?r=${pRk}`)).text;
  must(new RegExp(`<dt>Event date</dt><dd>[^<]*${Number(plus(20).slice(8))}[^<]*</dd>`).test(ed) || new RegExp(`<dt>Event date</dt><dd>${plus(20)}</dd>`).test(ed), 'section 4 no longer shows the date as they sent it');
  must(new RegExp(`id="evd" name="date" type="date" required value="${plus(25)}"`).test(ed), 'Everything about does not start the date box at the new day');
}

// ---- 3. Draft due date pulled in; a sent invoice only pointed out; porch takedown stays ---------
{
  const inv = await s.one('SELECT * FROM invoices WHERE request_key = ?1', pKey);
  must(inv && inv.status === 'draft', 'the party TEST request has no draft invoice to follow');
  await s.db.prepare('UPDATE invoices SET due_date = ?2 WHERE id = ?1').bind(inv.id, plus(10)).run();
  const res = await change(pRk, plus(4), { from: 'card' });
  const after = await s.one('SELECT due_date FROM invoices WHERE id = ?1', inv.id);
  must(after.due_date === plus(4), `an unsent draft due after the new date was not pulled in (${after.due_date})`);
  must((await events(pKey)).some((e) => /draft due date: .* → .* \(by Valerie\)/.test(e)), 'the draft due date change is not in the history');
  must(res.status === 303, 'the second change did not save');
  await s.db.prepare("UPDATE invoices SET status = 'sent', sent_at = datetime('now'), due_date = ?2 WHERE id = ?1").bind(inv.id, plus(9)).run();
  const res2 = await change(pRk, plus(3), { from: 'card' });
  const sent = await s.one('SELECT due_date FROM invoices WHERE id = ?1', inv.id);
  must(sent.due_date === plus(9), 'a SENT invoice was changed');
  must(/was already sent with the rest due .*after the new date\. Change it on the invoice if you want; nothing was sent\./.test(msgOf(res2.location)), `a sent invoice due after the new date is not pointed out ("${msgOf(res2.location)}")`);
  must(s.env.sent.length === mailBefore, 'a date change emailed the customer');
}
const porch = await s.siteRequest({ service: 'porch', porch_season: 'Fall / Halloween', porch_decor: 'classic', porch_takedown: 'no', event_date: plus(10), location: 'Germantown', name: 'Paula Porchdate', phone: '901-555-0702', email: 'paula.date@example.com' });
must(porch.row, 'the porch TEST request did not arrive');
const qKey = porch.row.request_key; const qRk = s.rk(qKey);
{
  await C.saveRequestBooking(s.db, qKey, { kind: 'porch_install', date: plus(10), time: null, customer_name: 'Paula Porchdate', phone: '901-555-0702', email: '', place: 'Germantown', items: 'Decor' });
  await C.saveRequestBooking(s.db, qKey, { kind: 'porch_takedown', date: plus(14), time: null, customer_name: 'Paula Porchdate', phone: '901-555-0702', email: '', place: 'Germantown', items: 'Decor' });
  must(/The install on the calendar moves with it; the porch takedown keeps its day\. Nothing is sent to Paula\./.test(await card(qRk)), 'the porch card does not say the takedown keeps its day');
  const res = await s.post('/admin/requests/edit/event-date', { r: qRk, date: plus(16) });
  must(res.status === 303 && /\/admin\/requests\/edit\?r=.*&at=bookings#bookings/.test(res.location), `Everything about does not come back to Bookings (${res.location})`);
  must((await bk(qKey, 'porch_install')).date === plus(16) && (await bk(qKey, 'porch_takedown')).date === plus(14), 'the porch install did not move, or the porch takedown moved');
  must(/The porch takedown on .* is now before the install\. Change it under Bookings\./.test(decodeURIComponent((res.location.match(/&w=([^&#]*)/) || [])[1] || '')), 'the porch takedown left before the install is not pointed out');
  // A booking already done keeps its day.
  await s.db.prepare("UPDATE bookings SET done_at = datetime('now') WHERE request_key = ?1 AND kind = 'porch_install'").bind(qKey).run();
  await change(qRk, plus(18));
  must((await bk(qKey, 'porch_install')).date === plus(16), 'a booking already marked done moved');
}

// ---- 2b. Rentals: pickup and return move with the event, the answer shows the new day ------------
const rent = await s.siteRequest({ service: 'rentals', games: ['giant-uno'], duration: 'day', rental_date: plus(30), pickup_when: 'morning', return_when: 'after', name: 'Rory Rentdate', phone: '901-555-0703', email: 'rory.date@example.com' });
must(rent.row, 'the rentals TEST request did not arrive');
const rKey = rent.row.request_key; const rRk = s.rk(rKey);
{
  const before = nonEmpty(await bookingsOf(rKey), 'rental bookings');
  const res = await change(rRk, plus(37), { from: 'card' });
  must(res.status === 303 && /^Event date changed/.test(msgOf(res.location)), `the rentals change did not save (${res.location})`);
  const after = await bookingsOf(rKey);
  for (const b of before) must(after.find((x) => x.id === b.id).date === C.addDays(b.date, 7), `the ${b.kind} did not move 7 days with the event`);
  must(new RegExp(`data-when>Event ${shortDate(plus(37))}`).test(await card(rRk)), 'the rentals card does not read the new event day');
}

// ---- 4. Refusals change nothing -----------------------------------------------------------------
{
  const snap = JSON.stringify(await bookingsOf(pKey)); const n = (await events(pKey)).length;
  const bad = await change(pRk, 'not-a-date', { from: 'card' });
  must(bad.status === 303 && /[?&]e=/.test(bad.location) && /Pick the new event date/.test(msgOf(bad.location)), 'a bad date is not refused in plain words');
  const empty = await change(pRk, '', { from: 'card' });
  must(/[?&]e=/.test(empty.location), 'an empty date is not refused');
  const same = await change(pRk, (await bk(pKey, 'party_setup')).date, { from: 'card' });
  must(/Nothing changed\./.test(msgOf(same.location)), 'the same date is not "Nothing changed"');
  const ghost = await s.post('/admin/requests/edit/event-date', { r: s.rk('no-such-request'), date: plus(9) });
  must(/e=That request was not found/.test(ghost.location), 'a missing request is not refused');
  const out = await s.post('/admin/requests/edit/event-date', { r: pRk, date: plus(40) }, { auth: false });
  must(!/Event date changed/.test(msgOf(out.location)) && !(await bookingsOf(pKey)).some((b) => b.date === plus(40)), `a signed-out post changed the date (${out.status} ${out.location})`);
  must(JSON.stringify(await bookingsOf(pKey)) === snap && (await events(pKey)).length === n, 'a refused change still moved a booking or wrote history');
}

// ---- 5. The calendar move still works, and the card follows it (source of truth) ---------------
{
  const setup = await bk(pKey, 'party_setup');
  const mv = await s.post(`/admin/calendar/bookings/${setup.id}/move`, { date: plus(28) });
  must(mv.status === 303 && mv.location.startsWith(`/admin/day/${plus(28)}?m=`) && /Moved to/.test(msgOf(mv.location)), `the calendar Move did not work (${mv.location})`);
  must((await bk(pKey, 'party_setup')).date === plus(28), 'the calendar Move did not move the booking');
  must(/Tina/.test((await s.get(`/admin/day/${plus(28)}`)).text), 'the moved booking is not on its new calendar day');
  const c = await card(pRk);
  must(new RegExp(`data-when>${shortDate(plus(28))}`).test(c) && new RegExp(`data-told-item="event">${shortDate(plus(28))}`).test(c), 'after a calendar move the card still reads the old event day');
  must(new RegExp(`name="date" type="date" required value="${plus(28)}"`).test(c), 'after a calendar move the Change date box disagrees with the calendar');
  const td0 = (await bk(pKey, 'party_takedown')).date;
  await change(pRk, plus(29), { from: 'card' });
  must((await bk(pKey, 'party_setup')).date === plus(29) && (await bk(pKey, 'party_takedown')).date === C.addDays(td0, 1), 'a Change event date after a calendar move does not count from the moved day');
  must(ED.eventDateOf({ decor: [{ label: 'Event date', value: plus(1) }] }, ['party'], [{ kind: 'party_setup', date: plus(5) }]) === plus(5), 'the booked day does not win over the answer');
  must(ED.eventDateOf({ rentals: [{ label: 'What date is your event?', value: plus(3) }] }, ['rentals'], [{ kind: 'rental_pickup', date: plus(2) }]) === plus(3), 'a rentals event date is not the answer');
  must(ED.planEventDateChange({ r: {}, services: ['party'], bookings: [{ id: 1, kind: 'party_setup', date: plus(5) }], newDate: plus(5) }).moves.length === 0, 'the same day plans a move');
}

if (checks < 60) errors.push(`Rule 0: only ${checks} checks ran`);
if (errors.length) { console.error(`VALIDATION FAIL: admin event date (${errors.length} of ${checks})\n${errors.map((e) => `- ${e}`).join('\n')}`); process.exit(1); }
console.log(`validate_admin_event_date: OK (${checks} checks: See all steps folded with done / now / to come for every step; Change event date on the card and Everything about moves setup, takedown, rental pickup / return with it, reminders follow, logged old → new, nothing sent; porch takedown and done bookings stay; draft due date pulled in, sent invoice untouched; refusals change nothing; calendar Move still works and the card follows it)`);
