// Pearl's look-ups (22 Dec 2026). Read only. The model (pearl-model.mjs) picks one of these and
// its inputs; THIS code finds the customer, does every sum and writes every word of the answer,
// so no name, amount or date on the screen ever comes from a model. Customer text is returned as
// plain strings and the page shows it with textContent: it is never read as an instruction.
// Never imported here: corporate outreach, or anything that writes a payment, a booking, a price
// or a password (validate:pearl keeps it that way).
import { requestFacts, serviceWords } from './callback-list.mjs';
import { todoData } from './todo-email.mjs';
import { listBookings, loadReturns, addDays, daySort, rentalWindows, deliveryAddress } from './calendar.mjs';
import { isLiveBooking, JOB_WORDS } from './missed.mjs';
import { currentHolds } from './holds.mjs';
import { balances, linesByInvoice, dueWords, owes, cancelledInvoiceWords } from './ledger.mjs';
import { notPaidRows } from './notpaid.mjs';
import { depositReceived } from './deposit-paid.mjs';
import { loadMoneyData, periodTotals } from './money.mjs';
import { loadRequestsFromDb, idOnFile } from './requests.mjs';
import { servicesOf } from './cards.mjs';
import { shortName, askedDate } from './requested.mjs';
import { serviceOfKind } from './kinds.mjs';
import { chicagoDate, dayWords, timeWords, smsLink, normalizePhone } from './reminders.mjs';
import { render as renderMessage } from './messages.mjs';
import { money, b64urlText, isEnded } from './util.mjs';
import { TRACK_TABLE as PRICE_TABLE } from './prices.mjs';

export const SAY = {
  notSure: "I'm not sure what you mean. Try one of these.",
  notAllowed: "I can't do that one. You can do it here.",
  onePerson: 'I do one person at a time, so I made no card. Type it for one person, then the next.',
  noList: "I don't keep a to-do list, so nothing was saved. I can put a note on a customer's card: type add a note, their name, then the note.",
  dontHave: "I don't have that.",
  noModel: "I can't reach Pearl right now. Nothing was changed. The buttons still work.",
  whichCustomer: 'Which customer?',
  twoPeople: 'That is two people. I do one at a time and have done neither yet. Tap one.',
  heldOff: 'You said not to, so I did nothing.',
};
export const PAGES = {
  home: ['/admin/', 'Home'], calendar: ['/admin/calendar', 'Calendar & Bookings'], invoices: ['/admin/invoices', 'Invoices'],
  money: ['/admin/money', 'Money'], settings: ['/admin/settings', 'Settings'], search: ['/admin/search', 'Search'],
};
export const LOOKUPS = ['day_list', 'find_job', 'job_status', 'job_money', 'who_owes', 'money_in', 'call_backs', 'not_done', 'games_out', 'open_page', 'today'];
const JOB_TOOLS = ['find_job', 'job_status', 'job_money'];
const SERVICES = ['porch', 'party', 'grazing', 'rentals'];
// The words that name each service. A service the question never said is the model's guess: "Miller takedown" read
// as "party" would drop her porch job without asking.
const SAID_AS = { porch: ['porch', 'decor'], party: ['party', 'parties'], grazing: ['grazing', 'graze'], rentals: ['rental', 'rentals', 'game', 'games'] };
export const LAST_MINUTES = 10;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (d) => ISO.test(d || '') && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
// The days asked about, or null. At most 31, never backwards.
export function range(inputs = {}) {
  const from = String(inputs.from || '');
  if (!isDay(from)) return null;
  let to = isDay(String(inputs.to || '')) ? String(inputs.to) : from;
  if (to < from) to = from;
  return { from, to: to > addDays(from, 30) ? addDays(from, 30) : to };
}
export function weekend(today) {
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  if (dow === 0) return { from: today, to: today };
  const sat = addDays(today, 6 - dow);
  return { from: sat, to: addDays(sat, 1) };
}
const spanWords = ({ from, to }) => (from === to ? dayWords(from) : `${dayWords(from)} to ${dayWords(to)}`);
const card = (key) => `/admin/#c-${b64urlText(key)}`;
const cardButton = (key) => ({ label: 'Open card', href: card(key) });

// ---- names -----------------------------------------------------------------------------------
export const words = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]s\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
export const same = (asked, have) => asked === have || asked === `${have}s` || (/(s|x|z|ch|sh)$/.test(have) && asked === `${have}es`); // Millers, Joneses
// One letter wrong, missing, extra or swapped.
export function near(a, b) {
  if (a.length < 3 || b.length < 3 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  return s.slice(i) === l.slice(i + 1);
}
export const POINTING = new Set(['her', 'him', 'them', 'she', 'he', 'they', 'his', 'hers', 'their', 'theirs', 'that', 'this', 'one', 'it']);

// ---- the jobs ----------------------------------------------------------------------------------
async function loadJobs(db, ctx) {
  const [requests, facts, bals, returns, bookings] = await Promise.all([
    loadRequestsFromDb(db), requestFacts(db, ctx.today), balances(db), loadReturns(db), listBookings(db),
  ]);
  const { results: st } = await db.prepare('SELECT * FROM request_status').all();
  const statuses = Object.fromEntries((st || []).map((x) => [x.request_key, x]));
  const factsBy = Object.fromEntries(facts.map((f) => [f.r.key, f]));
  return requests.filter((r) => ctx.testMode || !r.isTest).map((r) => {
    const status = statuses[r.key] || {};
    const f = factsBy[r.key] || null;
    const mine = bookings.filter((b) => b.request_key === r.key).sort((a, b) => String(a.date).localeCompare(String(b.date)) || daySort(a, b));
    const bal = status.invoice_id ? bals[status.invoice_id] || null : null;
    // No call-back facts for a finished, cancelled or TEST job: the request itself says what it was.
    const services = f ? f.services : [...new Set([...servicesOf(r), ...mine.map((b) => serviceOfKind(b.kind))])];
    const next = mine.find((b) => b.date >= ctx.today) || mine[mine.length - 1];
    const day = next ? next.date : (services[0] ? askedDate(r, services[0]) : '');
    const state = status.status === 'void' || (bal && bal.void) ? 'cancelled' : status.done_at ? 'done' : status.archived_at ? 'put away' : '';
    return { r, key: r.key, f, bal, mine, services, day, state, ret: returns[r.key] || null, ended: Boolean(state) || isEnded(status) };
  });
}
const tags = (j) => [j.state, j.r.isTest ? 'TEST' : ''].filter(Boolean).map((x) => ` (${x})`).join('');
const heading = (j) => `${j.r.name || 'No name'} · ${serviceWords(j.services)}${j.day ? ` · ${dayWords(j.day)}` : ''}${tags(j)}`;
const last4 = (p) => { const d = normalizePhone(p).replace(/\D/g, ''); return d.length >= 4 ? ` · …${d.slice(-4)}` : ''; };
const choices = (tool, list) => [...list.slice(0, 5).map((j) => ({ label: `${heading(j)}${last4(j.r.phone)}`, tool, inputs: { pick: b64urlText(j.key) } })), { label: 'None of these', tool: 'today', inputs: {} }];

// "her", "them", "that one": she is pointing at somebody she already has in mind.
const SOMEONE = /(?<![\p{L}\p{N}])(?:her|him|them|she|he|they|his|hers|their|theirs|(?:that|this) one)(?![\p{L}\p{N}])/iu;
const whoFor = () => ({ answer: { say: SAY.whichCustomer, again: true } });

// One job, or what to say instead. Pearl never picks between two and never takes a near spelling.
// A finished, put-away or cancelled job with that name is still a choice: money is often owed on it.
export async function findJob(db, tool, inputs, ctx) {
  const jobs = await loadJobs(db, ctx);
  if (inputs.pick) {
    const job = jobs.find((j) => b64urlText(j.key) === inputs.pick);
    return job ? { job } : { answer: { say: SAY.dontHave } };
  }
  const who = words(inputs.who).filter((w) => w.length > 1);
  if (who.length > 1 && who[0] === 'the') who.shift(); // "the Millers" is the Miller family
  if (!who.length || who.every((w) => POINTING.has(w))) {
    // The page she is on is one customer's own: that one.
    const here = ctx.pageKey && jobs.find((j) => j.key === ctx.pageKey);
    if (here) return { job: here };
    // Something that changes a record never lands on whoever was opened last unless she points.
    if (ctx.changing && !SOMEONE.test(ctx.question)) return whoFor();
    // A phone that has not said who it is has no memory: it would share it with every other such phone.
    const row = ctx.device ? await db.prepare(`SELECT request_key FROM pearl_last WHERE device = ?1 AND at >= datetime(?2, '-${LAST_MINUTES} minutes')`).bind(ctx.device, new Date(ctx.nowMs).toISOString()).first() : null;
    const job = row && jobs.find((j) => j.key === row.request_key);
    return job ? { job } : whoFor();
  }
  // A name the question never said is the model's invention.
  const said = words(ctx.question);
  if (!who.every((w) => said.some((s) => same(s, w) || same(w, s)))) return whoFor();
  const asked = who.join(' ').replace(/\b\w/g, (c) => c.toUpperCase());
  let hits = jobs.filter((j) => { const n = words(j.r.name); return who.every((w) => n.some((x) => same(w, x))); });
  if (!hits.length) {
    const close = jobs.filter((j) => { const n = words(j.r.name); return who.every((w) => n.some((x) => same(w, x) || near(w, x))); });
    if (!close.length) return { answer: { say: `I can't find anyone called ${asked}.`, again: true } };
    return { answer: { say: 'Did you mean…?', buttons: choices(tool, close) } };
  }
  hits.sort((a, b) => Number(a.ended) - Number(b.ended)); // live jobs first, none dropped
  const service = SERVICES.includes(inputs.service) && SAID_AS[inputs.service].some((w) => said.some((x) => same(x, w))) ? inputs.service : '';
  if (service && hits.some((j) => j.services.includes(service))) hits = hits.filter((j) => j.services.includes(service));
  const span = range(inputs);
  const within = (d) => Boolean(d) && d >= span.from && d <= span.to;
  // A cancelled job has no bookings left: the day asked for still finds it.
  const onDay = span ? hits.filter((j) => (j.mine.length ? j.mine.some((b) => within(b.date)) : within(j.day))) : [];
  if (onDay.length) hits = onDay;
  if (hits.length === 1) return { job: hits[0] };
  const more = hits.length > 5 ? ' Here are 5. Type the day or the last name for the others.' : '';
  return { answer: { say: `I found ${hits.length} jobs for ${asked}. Which one?${more}`, buttons: choices(tool, hits) } };
}

const sentDay = (at) => (at ? chicagoDate(new Date(`${String(at).replace(' ', 'T').replace(/Z$/, '')}Z`)) : '');

// Each visit with its day and time, then what is owed: said the same way on every job card.
function visitLines(j) {
  if (!j.mine.length) return [`Nothing on the calendar${j.state ? '' : ' yet'}.${j.day ? ` Asked for ${dayWords(j.day)}.` : ''}`];
  return j.mine.map((b) => `${JOB_WORDS[b.kind] || 'job'} · ${dayWords(b.date)} · ${b.done_at ? 'done ✓' : (timeWords(b.time) || 'time not set')}`);
}
function owedLines(bal) {
  if (!bal) return ['No invoice.'];
  if (bal.void) return [cancelledInvoiceWords(bal)];
  if (bal.draft) return ['Invoice not sent yet.'];
  return [dueWords(bal, money) || (bal.paidInFull ? 'Paid in full ✓' : 'Nothing due.'), bal.paid ? `${money(bal.paid)} received.` : 'Nothing paid yet.'];
}

function jobAnswer(tool, j) {
  const lines = [];
  const buttons = [cardButton(j.key)];
  if (tool === 'find_job') {
    lines.push(...visitLines(j));
  } else if (tool === 'job_status') {
    const steps = j.f ? j.f.s.steps : [];
    const open = steps.find((s) => !s.done);
    if (open) lines.push(`Next: ${open.label}`);
    const done = steps.filter((s) => s.done).map((s) => s.label);
    if (done.length) lines.push(`Done: ${done.join(', ')}`);
    if (!steps.length) lines.push(`This job is ${j.state || 'closed'}.`);
    lines.push(idOnFile(j.r) ? 'ID: on file ✓' : (j.r.idDeletedAt ? 'ID: deleted' : 'ID: none on file'));
    // A takedown time or a balance asked for in words the model reads as "status" is answered here too.
    lines.push(...visitLines(j), ...owedLines(j.bal));
  } else {
    const bal = j.bal;
    lines.push(...owedLines(bal));
    if (bal && !bal.void && !bal.draft) {
      // A damage deposit (rentals) or a booking deposit (a porch): either one is "the deposit".
      if (bal.refundable > 0 || bal.invoice.deposit_due_cents > 0) lines.push(depositReceived(bal.invoice, bal) ? 'Deposit paid ✓' : 'Deposit not paid yet.');
      const sent = sentDay(bal.invoice.sent_at);
      lines.push(sent ? `Invoice ${bal.invoice.number} sent ${dayWords(sent)}.` : `Invoice ${bal.invoice.number}: no send date on file.`);
      if (owes(bal) && normalizePhone(j.r.phone)) {
        const text = renderMessage('paymentReminder', { name: j.r.name, amount: dueWords(bal, money).replace(/ due.*$/, ''), due: '', late: false, number: bal.invoice.number }).text;
        buttons.push({ label: 'Text a reminder', href: smsLink(j.r.phone, text) });
      }
    }
    if (bal) buttons.push({ label: 'Open invoice', href: `/admin/invoices/${bal.invoice.id}` });
  }
  return { say: heading(j), items: lines.map((t) => ({ t })), buttons };
}

// ---- lists -------------------------------------------------------------------------------------
const item = (x) => ({ t: x.t, ...(x.d ? { d: x.d } : {}), ...(x.key ? { href: card(x.key) } : (x.date ? { href: `/admin/day/${x.date}` } : {})) });
const block = (title, list, empty = 'Nothing.') => ({ title, items: list.length ? list.map(item) : [{ t: empty }] });

async function dayList(db, span, ctx) {
  const [bookings, bals, { results: reqs }, { results: st }] = await Promise.all([
    listBookings(db, span.from, span.to), balances(db),
    db.prepare('SELECT request_key, name, is_test FROM requests').all(), db.prepare('SELECT * FROM request_status').all(),
  ]);
  const reqBy = Object.fromEntries((reqs || []).map((x) => [x.request_key, x]));
  const statuses = Object.fromEntries((st || []).map((x) => [x.request_key, x]));
  const test = (b) => Boolean(reqBy[b.request_key] && reqBy[b.request_key].is_test);
  const live = bookings.filter((b) => isLiveBooking(b, { statuses, reqBy: ctx.testMode ? {} : reqBy, bals }))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || daySort(a, b));
  const items = live.map((b) => item({
    t: `${span.from === span.to ? '' : `${dayWords(b.date)} · `}${timeWords(b.time) || 'time not set'} · ${shortName(b.customer_name || (reqBy[b.request_key] && reqBy[b.request_key].name))} · ${JOB_WORDS[b.kind] || 'job'}${test(b) ? ' (TEST)' : ''}`,
    key: b.request_key, date: b.date,
  }));
  return { say: spanWords(span), items: items.length ? items : [{ t: 'Nothing on the calendar.' }] };
}

async function whoOwes(db, inputs, ctx) {
  const [bals, linesBy, requests, bookings] = await Promise.all([balances(db), linesByInvoice(db), loadRequestsFromDb(db), listBookings(db)]);
  const byKey = Object.fromEntries(requests.map((r) => [r.key, r]));
  const np = notPaidRows(bals, linesBy, byKey, ctx.today);
  const shown = (row) => ctx.testMode || !(byKey[row.requestKey] && byKey[row.requestKey].isTest);
  const span = range(inputs);
  const onDays = span ? new Set(bookings.filter((b) => b.date >= span.from && b.date <= span.to && b.request_key).map((b) => b.request_key)) : null;
  const owed = np.owed.filter((row) => shown(row) && (!onDays || onDays.has(row.requestKey)));
  const total = owed.reduce((s, row) => s + row.remaining, 0);
  const forDays = span ? ` for ${spanWords(span)}` : '';
  const isTest = (key) => Boolean(byKey[key] && byKey[key].isTest);
  const mark = (key) => (isTest(key) ? ' (TEST)' : '');
  const testTotal = owed.filter((row) => isTest(row.requestKey)).reduce((s, row) => s + row.remaining, 0);
  const items = owed.map((row) => ({
    t: `${shortName(row.name)}${mark(row.requestKey)} · ${dueWords(bals[row.id], money) || `${money(row.remaining)} due`}`,
    ...(row.due ? { d: `Due ${dayWords(row.due)}` } : {}),
    href: row.requestKey ? card(row.requestKey) : `/admin/invoices/${row.id}`,
  }));
  // A job on those days with nothing sent is money too: said, never counted.
  if (onDays) {
    const sent = new Set(Object.values(bals).filter((b) => b.invoice && !b.void && !b.draft).map((b) => b.invoice.request_key));
    for (const key of onDays) {
      const r = byKey[key];
      if (r && (ctx.testMode || !r.isTest) && !sent.has(key)) items.push({ t: `${shortName(r.name)}${mark(key)} · no invoice sent`, href: card(key) });
    }
  }
  const say = owed.length ? `${owed.length === 1 ? '1 invoice is' : `${owed.length} invoices are`} not paid${forDays}: ${money(total)} in all.` : `No sent invoice is waiting for money${forDays}.`;
  return { say: testTotal ? `${say} ${money(testTotal)} of that is TEST.` : say, items };
}

async function moneyIn(db, inputs, ctx) {
  const asked = range(inputs);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(inputs.month || '') ? inputs.month : (asked ? asked.from : ctx.today).slice(0, 7);
  // A day or part of a month was asked for. "This month so far" is the month.
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const part = Boolean(asked) && !(asked.from === `${month}-01` && asked.to >= (ctx.today.startsWith(month) ? ctx.today : lastDay) && asked.to <= lastDay);
  const data = await loadMoneyData(db);
  const { results } = await db.prepare('SELECT request_key FROM requests WHERE is_test = 1').all();
  const testKeys = new Set((results || []).map((x) => x.request_key));
  const isTest = (p) => Boolean(data.byInv[p.invoice_id] && testKeys.has(data.byInv[p.invoice_id].inv.request_key));
  if (!ctx.testMode) data.payments = data.payments.filter((p) => !isTest(p));
  const t = periodTotals(data, month);
  const test = periodTotals({ ...data, payments: data.payments.filter(isTest) }, month);
  const ofIt = (cents) => (cents ? ` (${money(cents)} TEST)` : '');
  const name = new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const items = [];
  if (t.depositsIn) items.push({ t: `${money(t.depositsIn)} of it is refundable deposits${ofIt(test.depositsIn)}.` });
  if (t.refunds) items.push({ t: `${money(t.refunds)} was refunded${ofIt(test.refunds)}.` });
  const say = `${part ? 'I can only do whole months. ' : ''}${money(t.received)} came in in ${name}.${test.received ? ` ${money(test.received)} of that is TEST.` : ''}`;
  return { say, items, buttons: [{ label: 'Open Money', href: '/admin/money' }] };
}

// When the games go out: a business delivery is taken to them, everyone else picks up.
const outAt = (b, delivered) => `${delivered ? 'Delivery' : 'Pickup'} ${dayWords(b.date)}, ${timeWords(b.time) || 'time not set'}`;

async function gamesOut(db, inputs, ctx) {
  const day = (range(inputs) || { from: ctx.today }).from;
  const [jobs, holds] = await Promise.all([loadJobs(db, ctx), currentHolds(db)]);
  const out = jobs.filter((j) => {
    if (j.ended || !j.services.includes('rentals') || (j.ret && j.ret.returned_at)) return false;
    const pickup = j.mine.find((b) => b.kind === 'rental_pickup');
    const back = j.mine.filter((b) => b.kind === 'rental_return').pop();
    if (!pickup || pickup.date > day) return false;
    // Late games are still out today.
    return !back || back.date >= day || (day <= ctx.today && back.date < ctx.today);
  });
  const items = out.map((j) => {
    const pickup = j.mine.find((b) => b.kind === 'rental_pickup');
    const back = j.mine.filter((b) => b.kind === 'rental_return').pop();
    const held = holds.some((h) => h.request_key === j.key);
    return { t: `${shortName(j.r.name)}${tags(j)} · ${String(pickup.items || 'games').replace(/\s+/g, ' ').slice(0, 120)}`,
      d: `${outAt(pickup, deliveryAddress(j.r))} · ${back ? `Back ${dayWords(back.date)}${back.date < ctx.today ? ' — late' : ''}` : 'No return day yet'}${held ? ' · deposit not paid yet' : ''}`, href: card(j.key) };
  });
  // A rental typed in by hand has no request, so it is not among the jobs above.
  const [bookings, returns] = await Promise.all([listBookings(db), loadReturns(db)]);
  const byHand = bookings.filter((b) => !b.request_key);
  for (const w of rentalWindows(byHand, returns, PRICE_TABLE)) {
    if (w.returnedDay || w.start > day || (w.end < day && day > ctx.today)) continue;
    const pickup = byHand.find((b) => b.kind === 'rental_pickup' && b.date === w.start && `m:${String(b.customer_name).toLowerCase()}|${String(b.items).toLowerCase()}` === w.key);
    items.push({ t: `${shortName(w.name)} · ${w.names.join(', ') || 'games'}`, d: `${pickup ? `${outAt(pickup)} · ` : ''}Back ${dayWords(w.end)}${w.end < ctx.today ? ' — late' : ''}`, href: `/admin/day/${w.end}` });
  }
  return { say: `Games out ${dayWords(day)}`, items: items.length ? items : [{ t: 'No games out.' }] };
}

// Until 5 PM Memphis the 7 AM email's list; from 5 PM tomorrow, what is not ticked, money due.
async function todayList(db, ctx) {
  const d = await todoData(db, ctx.today, ctx.nowMs, { includeWeek: false });
  // `more` blocks sit behind "See the whole list" (panel screen 2); Saturday's late games do not.
  const later = (title, list) => ({ ...block(title, list), more: true });
  const count = (n) => (n === 1 ? '1 job' : `${n || 'no'} jobs`);
  if (ctx.hour >= 17) {
    return { say: `Good evening. Tomorrow: ${count(d.tomorrowJobs.length)}.`, blocks: [block('Tomorrow', d.tomorrowJobs), later('Not ticked off today', d.sections[1]), later('Money still due', d.sections[5])] };
  }
  const rest = [['Call these people back', d.sections[2]], ['Set a time', d.sections[3]], ['Book it or decide', d.sections[4]], ['Money', d.sections[5]], ['Tick off', d.tidy]];
  const blocks = [...(d.missed.length ? [block('⚠ Check these first', d.missed)] : []), block("Today's jobs", d.sections[1]),
    ...rest.filter(([, l]) => l.length).map(([title, l]) => later(title, l))];
  return { say: `Good ${ctx.hour < 12 ? 'morning' : 'afternoon'}. Today: ${count(d.sections[1].length)}.`, blocks };
}

// The one door: an allow-listed tool and its inputs in, an answer out.
export async function runTool(db, tool, inputs, ctx) {
  if (!LOOKUPS.includes(tool)) return { say: SAY.notSure };
  if (JOB_TOOLS.includes(tool)) {
    const found = await findJob(db, tool, inputs, ctx);
    if (!found.job) return found.answer;
    if (ctx.device) {
      await db.prepare('INSERT INTO pearl_last (device, request_key, at) VALUES (?1, ?2, datetime(?3)) ON CONFLICT(device) DO UPDATE SET request_key = excluded.request_key, at = excluded.at')
        .bind(ctx.device, found.job.key, new Date(ctx.nowMs).toISOString()).run();
    }
    return { ...jobAnswer(tool, found.job), notThis: true };
  }
  if (tool === 'day_list') return dayList(db, range(inputs) || { from: ctx.today, to: ctx.today }, ctx);
  if (tool === 'who_owes') return whoOwes(db, inputs, ctx);
  if (tool === 'money_in') return moneyIn(db, inputs, ctx);
  if (tool === 'games_out') return gamesOut(db, inputs, ctx);
  if (tool === 'today') {
    // Days were named and they are not just today: list those days, never today's list instead.
    const span = range(inputs);
    return span && !(span.from === ctx.today && span.to === ctx.today) ? dayList(db, span, ctx) : todayList(db, ctx);
  }
  if (tool === 'open_page') {
    const page = Object.hasOwn(PAGES, inputs.page) ? PAGES[inputs.page] : null;
    return page ? { say: `Here is ${page[1]}.`, buttons: [{ label: `Open ${page[1]}`, href: page[0] }] } : { say: SAY.dontHave };
  }
  const d = await todoData(db, ctx.today, ctx.nowMs, { includeWeek: false });
  if (tool === 'call_backs') return { say: d.sections[2].length ? `${d.sections[2].length} to call back` : 'Nobody is waiting for a call.', items: d.sections[2].map(item) };
  const forgot = [...d.missed, ...d.tidy];
  return { say: forgot.length ? 'Not ticked off' : 'Nothing forgotten.', items: forgot.map(item) };
}
