// The agreement a customer types their name to on /agree/<code> (owner's "yes to all 3", 24 Dec
// 2026: wording 2026-12-24, matching Terms/Rules/Privacy lines, $3,000 and up or full planning
// signs its own attorney-reviewed contract). Dated versions like RULES_VERSION: a version that has
// shipped is never edited or removed, a change is a new date beside it.
//
// The words are fixed; only the bracketed facts come from the invoice. Every fact has a plain
// sentence for when it is missing, so no blank or bracket can reach a customer.
import { money, shortDate, amountDueNow } from './util.mjs';
import { prettyTime } from './calendar.mjs';

export const AGREEMENT_VERSION = '2026-12-31';
// A job at this much or more (the refundable damage deposit not counted) gets its own contract.
export const OWN_CONTRACT_CENTS = 300000;

export const CONSENT = {
  '2026-12-31': 'By typing my name and tapping I agree, I am signing this agreement electronically. I am 18 or older.',
  '2026-12-24': 'By typing my name and tapping I agree, I am signing this agreement electronically. I am 18 or older.',
};

// ---- The refund cut-off -------------------------------------------------------------------------
// 48 hours before setup start (rentals: pickup); else before ready-by; else the end of the day two
// days before. Memphis time, counted in real hours, so a clock change never moves it by one.
const CHICAGO = 'America/Chicago';
const wallFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: CHICAGO, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
// The Memphis wall clock at an instant: { date: 'YYYY-MM-DD', time: 'HH:MM' }.
export function memphisWall(ms) {
  const p = Object.fromEntries(wallFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
const asUtc = (date, time) => Date.parse(`${date}T${time}:00Z`);
// The instant at which the Memphis wall clock reads date + time.
export function memphisInstant(date, time) {
  const want = asUtc(date, time);
  let ms = want;
  for (let i = 0; i < 2; i += 1) {
    const w = memphisWall(ms);
    ms += want - asUtc(w.date, w.time);
  }
  return ms;
}

const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const isClock = (s) => /^\d{2}:\d{2}$/.test(String(s || ''));

// -> { date, time } or null (the job has no date yet).
export function refundCutoff(date, start, readyBy) {
  if (!isDay(date)) return null;
  const at = [start, readyBy].find(isClock);
  if (!at) {
    return { date: new Date(asUtc(date, '12:00') - 2 * 86400000).toISOString().slice(0, 10), time: '23:59' };
  }
  return memphisWall(memphisInstant(date, at) - 48 * 3600000);
}
export const cutoffPassed = (cut, now = Date.now()) => Boolean(cut) && now > memphisInstant(cut.date, cut.time) + 59999;
// What the sign form says was on screen: the invoice's facts, the wording's date and whether the
// 48-hour line had passed. Only the form carries it; a saved agreement keeps the facts fingerprint
// alone, so it still stands after the cut-off.
export const shownKey = (fingerprint, cut, at, version = AGREEMENT_VERSION) => `${fingerprint}.${version}.${cutoffPassed(cut, at) ? 'late' : 'open'}`;
// "Thu 14 Jan, 3:00 PM"
export const cutoffWords = (cut) => `${shortDate(cut.date)}, ${prettyTime(cut.time)}`;

export const LATE_CANCEL = 'Your date is less than 48 hours away, so the deposit is kept if you cancel.';

// The deposit that is kept after the cut-off: what is paid now, and for "All now" the usual deposit
// (half, plus the whole refundable damage deposit on a rental), never the whole payment.
export function keptDeposit({ plan, now, total, refundable = 0 }) {
  if (plan !== 'full') return now;
  return refundable + amountDueNow('half', total - refundable);
}

// ---- The words --------------------------------------------------------------------------------
const dayAndTime = (date, time) => (isDay(date)
  ? `${shortDate(date)} at ${isClock(time) ? prettyTime(time) : 'the time we agree with you by text'}`
  : 'the day and time we agree with you by text');

function setupPaying({ now, total, rest, plan, after }) {
  const when = after ? 'the same day, once we tell you it is ready and you have looked it over' : 'before we start setting up';
  if (now <= 0) return `${money(total)} is due ${when}.`;
  if (rest <= 0) return `Your payment of ${money(total)} holds your date.`;
  return `${plan === 'full' ? 'Your payment' : 'The deposit'} of ${money(now)} holds your date. The rest, ${money(rest)}, is due ${when}.`;
}

function rentalPaying({ now, total, rest, refundable }) {
  if (now <= 0) return `The full amount, ${money(total)}, is paid at pickup.`;
  const damage = Math.min(now, refundable);
  const held = damage <= 0 ? `${money(now)} now holds your games.`
    : (now - damage <= 0 ? `${money(damage)} refundable damage deposit now holds your games.`
      : `${money(damage)} refundable damage deposit plus ${money(now - damage)} now holds your games.`);
  return rest <= 0 ? `${held} Nothing more is due at pickup.` : `${held} The rest, ${money(rest)}, is paid at pickup.`;
}

function cancelWords(f, { late, cut }) {
  // Nothing paid up front means there is no deposit to keep or give back.
  if (f.now <= 0) return '';
  if (late) return LATE_CANCEL;
  const by = f.cutoff ? `by ${cut}` : `48 hours or more before your ${f.rental ? 'pickup' : 'setup'} time`;
  if (f.plan === 'full' && keptDeposit(f) < f.total) {
    return `Cancel ${by} and you get back everything you paid. After that, ${money(keptDeposit(f))} of it, your deposit, is kept.`;
  }
  return `Cancel ${by} and your deposit is refunded in full. After that, the deposit is kept.`;
}

// The page's short version of the same promises: [[when, what]].
export function cancelLines(f, at = Date.now()) {
  const we = ['We cancel or do not show up:', 'you get everything you paid back.'];
  if (f.now <= 0) return [['You cancel:', 'tell us by text, call or email.'], we];
  const mat = f.rental ? [] : [['Materials already bought:', 'their cost comes out of any refund; custom orders are not refundable once ordered.']];
  if (cutoffPassed(f.cutoff, at)) return [['', LATE_CANCEL], ...mat, we];
  const by = f.cutoff ? `by ${cutoffWords(f.cutoff)}` : `48 hours or more before your ${f.rental ? 'pickup' : 'setup'} time`;
  if (f.plan === 'full' && keptDeposit(f) < f.total) {
    return [[`You cancel ${by}:`, 'you get back everything you paid.'], ['You cancel after that:', `${money(keptDeposit(f))}, your deposit, is kept.`], ...mat, we];
  }
  return [[`You cancel ${by}:`, 'your deposit is refunded in full.'], ['You cancel after that:', 'the deposit is kept.'], ...mat, we];
}

const who = ['Who this is between.', 'You and Kerseta LLC, which does business as Porch & Party ("we", "us").'];
const whatYouGet = ['What you get.', 'Everything listed on this invoice. If something is not on the list, it is not included. Where the list leaves the look to us, we choose the arrangement and use the colors and theme you gave us.'];
const changes = ['Changes.', 'Changes are made in writing, and a text is fine. If the items, price, date or time change, we send you the updated invoice to agree to again. Until you agree, this version stands.'];
const wrong = ['If something goes wrong.', 'If it is our fault, we make it right or refund you, up to the amount you paid us for this job. We do not cover other costs, such as travel or the room itself. This does not limit any right the law says cannot be limited.'];
const rules = ['The rest of the rules.', 'Our Terms & Conditions and Rules & Responsibilities on porchandparty901.com, as they read today, are part of this agreement. If they say something different from this page, this page wins. Tennessee law applies.'];
const yours = ['Your agreement.', 'You are agreeing for yourself, or you are allowed to agree for the person or business on this invoice. You can save a copy of this page.'];
const ourCancel = 'You get back everything you paid, within 2 business days, and you owe nothing more.';

const v20261224 = (f, state) => {
    const cancel = cancelWords(f, state);
    const tell = 'Tell us by text, call or email.';
    if (f.rental) {
      return [
        who,
        whatYouGet,
        ['Pickup and return.', `Pick up on ${dayAndTime(f.date, f.pickupTime)} and return by ${dayAndTime(f.returnDate, f.returnTime)} at ${f.pickupPlace}.`],
        ['Paying.', rentalPaying(f)],
        ['While you have them.', 'Set the games up on flat ground, and have an adult watch over children playing.'],
        ['At return.', 'We check everything with you. A missing bag, ring, card or piece is $5 each. A broken board, frame or screen is charged at replacement cost. A late return is charged as quoted. Your damage deposit comes back when everything comes back complete.'],
        ['If you cancel.', cancel || tell],
        ['If we cancel.', ourCancel],
        changes, wrong, rules, yours,
      ];
    }
    const day = isDay(f.date) ? shortDate(f.date) : 'the day we agree with you by text';
    const ready = isClock(f.readyBy) ? `by ${prettyTime(f.readyBy)}` : 'at the time we agree with you by text';
    return [
      who,
      whatYouGet,
      ['When.', `We set up on ${day} and have it ready ${ready}. Please stay out of the space until we tell you it is ready, so you see it finished.`],
      ['Getting in.', 'You get the hotel\'s, venue\'s or owner\'s permission for the setup, and you give us the reservation name, address and way in before the day. If we are let in late, the ready time moves by the same amount. If we cannot get in at all, it counts as a cancellation on that day. The place\'s rules come first: if it does not allow an item, we swap it for something similar or take its price off.'],
      ['Paying.', setupPaying(f)],
      ['Looking it over.', 'Check the setup against this list when we tell you it is ready, and tell us that same day if anything is missing or not right. We fix it, or we take its price off. If it has no price of its own, we take off a fair share.'],
      ['If you cancel.', cancel ? `${tell} ${cancel}` : tell],
      ['If we cancel or do not show up.', ourCancel],
      ...(f.indoor ? [] : [['Weather.', 'For outdoor setups, if rain or a storm is forecast, we move your setup to a new date free within 30 days.']]),
      ['After setup.', 'The decor, props and stands stay ours until takedown, unless this invoice says a piece is yours to keep. Please leave them in place. Takedown is included only if it is on the list.'],
      changes, wrong, rules, yours,
    ];
};

// 2026-12-31 (owner, 31 Dec 2026: materials come out of a refund): the 2026-12-24 wording, and on a
// setup job with money paid up front the cancel section also says bought materials and custom
// orders are kept. Rentals have no materials, so they read as before.
export const MATERIALS_CANCEL = 'If we have already bought materials or ordered custom items for this job, their cost is taken out of any refund, and custom or personalized orders are not refundable once ordered. We tell you when materials are bought, and show receipts on request.';
const v20261231 = (f, state) => v20261224(f, state).map(([title, text]) => (
  title === 'If you cancel.' && !f.rental && f.now > 0 ? [title, `${text} ${MATERIALS_CANCEL}`] : [title, text]));

const VERSIONS = { '2026-12-24': v20261224, '2026-12-31': v20261231 };

export const AGREEMENT_VERSIONS = Object.keys(VERSIONS);

// f: { rental, indoor, date, readyBy, pickupTime, returnDate, returnTime, pickupPlace, plan, now,
// rest, total, refundable, after, cutoff }. -> [{ title, text }]
export function agreementSections(f, { version = AGREEMENT_VERSION, at = Date.now() } = {}) {
  const make = VERSIONS[version];
  if (!make) throw new Error(`no agreement wording dated ${version}`);
  const state = { late: cutoffPassed(f.cutoff, at), cut: f.cutoff ? cutoffWords(f.cutoff) : '' };
  return make(f, state).map(([title, text]) => ({ title, text }));
}
