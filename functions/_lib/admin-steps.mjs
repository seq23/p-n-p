// The step-card actions on Requests (owner-approved 19 Oct 2026; steps.mjs has the rules):
//   POST /admin/requests/talked   "After the call: are you taking this job?" (inline on the card)
//        go=yes   Yes, book it: called + confirmed; the date(s) she sees (editable right there)
//                 become solid bookings (porch install / party or grazing setup, or the rental
//                 pickup + return pair), the form's takedown day books itself, a held rental is
//                 kept held for them (no expiry). The calendar and Bookings follow by themselves.
//        go=later Not yet: called only; the date stays a tentative "Requested · not confirmed".
//        go=no    No, put it away: called, games released, put away (Bring back undoes it).
//   POST /admin/requests/called   undo=1: takes back "Called back" (and the Yes) only; bookings stay.
//   POST /admin/requests/step     Any step, in any order (owner, 6 Dec 2026), from "See all steps" or
//                 the Edit page: step=<key> do=done|undo from=card|edit. Every fact is read again
//                 here (steps.mjs deriveSteps); the form only names the step. done writes the step's
//                 own stored fact (steps.mjs tickHow) or a hand tick (a note: never money, an invoice
//                 or confirmed); undo takes back only a hand tick (other undos keep their own routes).
//   POST /admin/requests/note     Add a note (internal, only Valerie sees it).
//   POST /admin/requests/delivery "How do they get the games?" (Step 1, rentals): pickup at the
//                 safe exchange zone, or business delivery to a business name + address
//                 (delivery.mjs setDelivery: the same answers Edit -> Customer details writes).
import { redirect, b64urlText, fromB64urlText, shortDate } from './util.mjs';
import { loadRequests, logEvent } from './requests.mjs';
import { TRACK_TABLE as PRICE_TABLE } from './prices.mjs';
import { autoBookTakedown } from './takedown.mjs';
import { servicesOf, SCHEDULE_FIRST } from './cards.mjs';
import * as C from './calendar.mjs';
import { getHold, keepHolding, releaseHold } from './holds.mjs';
import { markCalled, markConfirmed, undoCalled, markJobDone, tickHow, setHandTick, handWords } from './steps.mjs';
import { loadEdit } from './admin-edit.mjs';
import { markOpened } from './request-new.mjs';
import { syncExtraGames } from './extra-games.mjs';
import { setDelivery, deliveryFeeCents } from './delivery.mjs';

const decodeKey = (v) => { try { return fromB64urlText(v); } catch { return ''; } };
const toCard = (key, m, e = false) => redirect(`/admin/?${e ? 'e' : 'm'}=${encodeURIComponent(m)}#c-${b64urlText(key)}`);
// Calendar & Bookings posts the same "Yes, book it" form with back=/admin/calendar?month=...
// (owner-approved calm calendar, 19 Oct 2026): the answer lands back on the calendar, where the
// chip has turned solid. Only a /admin/calendar path is ever followed.
export const calendarBack = (v) => (/^\/admin\/calendar(\?month=\d{4}-\d{2})?(#[A-Za-z0-9_-]+)?$/.test(String(v || '')) ? String(v) : '');
const backOr = (back, key, m, e = false) => {
  if (!back) return toCard(key, m, e);
  const [path, hash] = back.split('#');
  return redirect(`${path}${path.includes('?') ? '&' : '?'}${e ? 'e' : 'm'}=${encodeURIComponent(m)}${hash ? `#${hash}` : ''}`);
};

// time (optional "HH:MM"): the ready-by time of the setup / install, or the pickup time of a
// games-only rental (the card's Yes, book it, owner-approved mock-up 25 Oct 2026). Empty keeps
// whatever time the booking already had.
export const bookTime = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '').trim()) ? String(v).trim() : '');
export async function bookIt(env, req, { date, returnDate = '', eventDate = '', time = '' }) {
  const key = req.key;
  const services = servicesOf(req);
  const base = C.bookingFromRequest(req, PRICE_TABLE);
  const { results } = await env.DB.prepare('SELECT * FROM bookings WHERE request_key = ?1').bind(key).all();
  const have = (kind) => (results || []).find((b) => b.kind === kind) || null;
  const booked = [];
  if (services.includes('rentals')) {
    const p = have('rental_pickup');
    const items = (p && p.items) || base.items;
    const decorToo = services.some((k) => k !== 'rentals');
    const pick = { ...base, kind: 'rental_pickup', date, time: (!decorToo && time) || (p ? p.time : null), place: C.rentalPlace(req, PRICE_TABLE) || base.place, items };
    await C.saveRequestBooking(env.DB, key, pick);
    const r = have('rental_return');
    await C.saveRequestBooking(env.DB, key, { ...pick, kind: 'rental_return', date: returnDate, time: r ? r.time : null });
    booked.push(`pickup ${shortDate(date)}, return ${shortDate(returnDate)}`);
    // A held rental stays held for them now that the job is taken: no end time.
    const h = await getHold(env.DB, key);
    if (h && h.state === 'held') await keepHolding(env.DB, key, 'Valerie');
    await syncExtraGames(env.DB, key);
  }
  const day = services.includes('rentals') ? eventDate : date;
  for (const svc of services.filter((k) => k !== 'rentals')) {
    const kind = SCHEDULE_FIRST[svc][1];
    const b = have(kind);
    await C.saveRequestBooking(env.DB, key, { ...base, kind, date: day, time: time || (b ? b.time : null), items: (b && b.items) || base.items });
    booked.push(`${svc === 'porch' ? 'install' : 'setup'} ${shortDate(day)}`);
  }
  if (services.some((k) => k === 'porch' || k === 'party')) await autoBookTakedown(env.DB, req);
  return booked;
}

export async function talkedRoute(env, request) {
  const form = await request.formData();
  const key = decodeKey(form.get('r'));
  const go = String(form.get('go') || '');
  if (!key || !['yes', 'later', 'no'].includes(go)) return redirect('/admin/');
  const req = (await loadRequests(env)).find((r) => r.key === key);
  if (!req) return redirect(`/admin/?e=${encodeURIComponent('That request was not found.')}`);
  await markOpened(env.DB, key, 'card');
  const rk = b64urlText(key);
  if (go === 'later') {
    await markCalled(env.DB, key, { how: 'not yet' });
    await logEvent(env.DB, key, 'Called back: not booked yet (Not yet)', 'Valerie');
    return toCard(key, 'Called back ✓ The date stays pencilled in (not confirmed).');
  }
  if (go === 'no') {
    await markCalled(env.DB, key, { how: 'not taking it' });
    await releaseHold(env.DB, key, 'Valerie');
    await env.DB.prepare(`INSERT INTO request_status (request_key, status, archived_at, updated_at) VALUES (?1, 'new', datetime('now'), datetime('now'))
      ON CONFLICT(request_key) DO UPDATE SET archived_at = datetime('now'), updated_at = datetime('now')`).bind(key).run();
    await logEvent(env.DB, key, 'Called back: not taking this job. Put away.', 'Valerie');
    return redirect(`/admin/?put=${encodeURIComponent(rk)}`);
  }
  const services = servicesOf(req);
  const back = calendarBack(form.get('back'));
  const date = C.parseFormDate(form.get('date'));
  const rentals = services.includes('rentals');
  const returnDate = rentals ? C.parseFormDate(form.get('return_date')) : '';
  const eventDate = rentals && services.some((k) => k !== 'rentals') ? C.parseFormDate(form.get('event_date')) : '';
  if (!date) return backOr(back, key, 'Pick the day first, then tap Yes, book it.', true);
  if (rentals && !(returnDate && returnDate > date)) return backOr(back, key, 'Pick a return day after the pickup day, then tap Yes, book it.', true);
  if (rentals && services.some((k) => k !== 'rentals') && !eventDate) return backOr(back, key, 'Pick the setup day too, then tap Yes, book it.', true);
  await markConfirmed(env.DB, key, 'yes, book it');
  const booked = await bookIt(env, req, { date, returnDate, eventDate, time: bookTime(form.get('time')) });
  await logEvent(env.DB, key, `Called back: taking this job. Booked (${booked.join('; ')})`, 'Valerie');
  if (back) return backOr(back, key, `✓ Booked ${req.name || 'them'}: ${booked.join(' · ')}. It is solid on the calendar now.`);
  return toCard(key, `Booked ✓ ${booked.join(' · ')} is on the calendar, confirmed.`);
}

export async function calledRoute(env, request) {
  const form = await request.formData();
  const key = decodeKey(form.get('r'));
  if (!key) return redirect('/admin/');
  if (form.get('undo') === '1') {
    await undoCalled(env.DB, key);
    await logEvent(env.DB, key, 'Called back taken back (bookings kept, marked not confirmed)', 'Valerie');
    return toCard(key, '"Called back" taken back.');
  }
  await markCalled(env.DB, key, { how: 'called' });
  return toCard(key, 'Called back ✓');
}

export async function noteRoute(env, request) {
  const form = await request.formData();
  const key = decodeKey(form.get('r'));
  const body = String(form.get('body') || '').trim().slice(0, 2000);
  if (!key || !body) return key ? toCard(key, 'Type the note first.', true) : redirect('/admin/');
  await env.DB.prepare('INSERT INTO booking_notes (booking_id, request_key, body) VALUES (NULL, ?1, ?2)').bind(key, body).run();
  return toCard(key, 'Note saved ✓ Only you see it.');
}

export async function deliveryRoute(env, request) {
  const form = await request.formData();
  const key = decodeKey(form.get('r'));
  if (!key) return redirect('/admin/');
  const how = String(form.get('how') || '');
  if (!['pickup', 'delivery'].includes(how)) return toCard(key, 'Pick how they get the games first.', true);
  const req = (await loadRequests(env)).find((r) => r.key === key);
  if (!req) return redirect(`/admin/?e=${encodeURIComponent('That request was not found.')}`);
  if (!servicesOf(req).includes('rentals')) return toCard(key, 'Business delivery is for game rentals only.', true);
  const name = String(form.get('delivery_name') || '').trim();
  const address = String(form.get('delivery_address') || '').trim();
  if (how === 'delivery' && !address) return toCard(key, 'Type the delivery address first, then tap Save.', true);
  await markOpened(env.DB, key, 'card');
  const out = await setDelivery(env.DB, req, how === 'delivery' ? { name, address } : { name: '', address: '' });
  if (!out.changed) return toCard(key, 'Nothing changed.');
  const fee = out.words.some((w) => /^Delivery fee added/.test(w)) ? ` The $${deliveryFeeCents() / 100} delivery fee is on the draft invoice.` : '';
  return toCard(key, how === 'delivery' ? `Saved ✓ Business delivery to ${[name, address].filter(Boolean).join(', ')}.${fee} Nothing was sent to them.` : `Saved ✓ They pick up at ${PRICE_TABLE.pickupPlace}. Nothing was sent to them.`);
}

// Steps in any order (see the header). One history line per tick and untick, by Valerie.
export async function stepTickRoute(env, request) {
  const form = await request.formData();
  const key = decodeKey(form.get('r'));
  const step = String(form.get('step') || '');
  const undo = form.get('do') === 'undo';
  if (!key) return redirect('/admin/');
  const back = (m, e = false) => (form.get('from') === 'edit'
    ? redirect(`/admin/requests/edit?r=${encodeURIComponent(b64urlText(key))}&${e ? 'e' : 'm'}=${encodeURIComponent(m)}&at=steps#steps`) : toCard(key, m, e));
  const d = await loadEdit(env, key);
  if (!d) return redirect(`/admin/?e=${encodeURIComponent('That request was not found.')}`);
  if (d.st.archived_at) return back('This card is put away. Bring it back first.', true);
  if (d.pr.void || (d.inv && d.inv.status === 'void')) return back('This job is cancelled. Bring it back first.', true);
  const x = d.s.steps.find((k) => k.key === step);
  if (!x) return back('That step is not on this card.', true);
  const db = env.DB;
  try {
    if (undo) {
      if (!x.hand) return back(`"${x.label}" was not marked by hand, so it is taken back with the undo beside it.`, true);
      await setHandTick(db, key, step, false);
      await logEvent(db, key, `${x.label}: hand tick taken back`, 'Valerie');
      return back(`"${x.label}" unticked.`);
    }
    if (x.done) return back(`"${x.label}" is ticked already.`);
    const how = tickHow(d.s, step);
    if (how.kind === 'returns') return redirect(`/admin/returns?k=${encodeURIComponent(b64urlText(key))}`);
    if (how.kind === 'none') return back('That step ticks itself. Nothing to tick here.', true);
    if (how.kind === 'stored' && step === 'called') await markCalled(db, key, { how: 'steps list' });
    else if (how.kind === 'stored') await markJobDone(db, key);
    else if (how.kind === 'booking') await db.prepare("UPDATE bookings SET done_at = COALESCE(done_at, datetime('now')) WHERE id = ?1 AND request_key = ?2").bind(how.bookingId, key).run();
    else await setHandTick(db, key, step, true);
    const hand = how.kind === 'hand';
    await logEvent(db, key, hand ? `${x.label}: ${handWords(step)}` : `${x.label}: ticked on the steps list`, 'Valerie');
    return back(hand ? `${x.label} ✓ ${handWords(step).replace(/^m/, 'M')}.` : `${x.label} ✓`);
  } catch (e) {
    console.log(`step tick: ${e && e.message ? e.message : e}`);
    return back('That tick may not have saved. Look at the step and try again.', true);
  }
}
