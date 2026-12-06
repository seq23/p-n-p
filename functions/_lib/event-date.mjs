// Change event date (owner, 6 Dec 2026: "i need to be able to change the event date (the customer
// and I may decide on a different date)"). Pure planning only; admin-edit.mjs saveEventDate writes.
//
// Which date is THE event date (one rule, every screen):
//   booked    the earliest FIRST decor booking (porch install, party setup, grazing setup) - the
//             same rule as cards.mjs cardDates, views.mjs whenLine and card-told.mjs. A calendar
//             move (calendar.mjs moveBooking, drag or Move) moves that booking, so the event day
//             follows the calendar by itself; the calendar is the source of truth once booked.
//   unbooked  the form's "Event date" / "What date is your event?" answer, laid over by
//             requests.details_edits.event_date (requests.mjs applyEdits) once she changes it.
// Changing the date saves the answer AND moves every linked booking by the same number of days,
// through calendar.mjs editBookingWhen (the day-before reminder follows the new day), so the card
// and the calendar never disagree. Never moved: a booking already marked done, and a porch
// takedown (it is the end of the season, not tied to the install day). Nothing is sent.
import { isISODate, addDays, parseFormDate } from './calendar.mjs';

export const EVENT_RE = /^event date$|what date is your event/i;
export const FIRST_DECOR = ['porch_install', 'party_setup', 'grazing_setup'];
export const STAYS = { porch_takedown: 'porch takedown' };

const answerOf = (r, re) => {
  for (const g of ['decor', 'rentals', 'other']) { const hit = ((r && r[g]) || []).find((x) => re.test(String(x.label || ''))); if (hit) return hit.value; }
  return '';
};

export function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
}

// The event date as every screen shows it ('' when nothing says).
export function eventDateOf(r, services = [], bookings = []) {
  if ((services || []).some((k) => k !== 'rentals')) {
    const booked = (bookings || []).filter((b) => FIRST_DECOR.includes(b.kind) && isISODate(b.date)).map((b) => b.date).sort()[0];
    if (booked) return booked;
  }
  return parseFormDate(answerOf(r, EVENT_RE)) || '';
}

// -> { from, to, delta, moves: [{ booking, to }], stays: [{ booking, why }] }
// delta is null when there was no date before: then nothing on the calendar moves.
export function planEventDateChange({ r, services = [], bookings = [], newDate }) {
  const from = eventDateOf(r, services, bookings);
  const delta = from ? daysBetween(from, newDate) : null;
  const moves = []; const stays = [];
  for (const b of bookings || []) {
    if (!isISODate(b.date)) continue;
    if (b.done_at) stays.push({ booking: b, why: 'done' });
    else if (STAYS[b.kind]) stays.push({ booking: b, why: STAYS[b.kind] });
    else if (delta === null || delta === 0) stays.push({ booking: b, why: 'no date before' });
    else moves.push({ booking: b, to: addDays(b.date, delta) });
  }
  return { from, to: newDate, delta, moves, stays };
}
