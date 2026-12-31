// The porchandparty901.com/request form (owner-approved 18 Oct 2026; spec: the request-form
// audit plus every owner correction). Pure: no JSON imports and no bindings, so the page
// generator (scripts/generators/build_request_pages.js, Node) and the Pages Function
// (functions/_lib/request-submit.mjs) render the SAME markup, and validators can load it.
//
// One page, phone-first, no framework. Every path asks only what it needs: page-1 service
// question in the canonical order (scripts/lib/brand.js SERVICES), then that service's
// questions, then contact, the photo ID (required for every customer on every path), and the
// rules checkbox. Without JavaScript every section shows, each headed by the choice it
// belongs to, and the server validates only the chosen path; with JavaScript the other
// sections hide, the ID photo is shrunk and re-encoded on the phone (which also drops its
// EXIF), and rentals show live availability and the exact total.
import { esc } from './util.mjs';
import { prefillLines } from './pricing.mjs';
import PP from '../../scripts/lib/porch_packages.js';
// Party & hotel decor guidance: one definition with the /pricing page (scripts/lib/party_pricing.js).
import PARTY from '../../scripts/lib/party_pricing.js';
export const { HOTEL_WINDOW, LOCATION_LATER, LOBBY_CHOICES, BUDGET_HELP, PARTY_BUDGETS } = PARTY;
import { isISODate, RENTAL_LENGTHS, PICKUP_CHOICES, RETURN_CHOICES, rentalSpan } from './calendar.mjs';

export const RULES_VERSION = '2026-12-31';
export const RULES_PATH = '/rules';
export const PRIVACY_PATH = '/privacy-policy';
export const TERMS_PATH = '/terms-and-conditions';
// Owner wording, 18 Oct 2026, right above the ID upload on every path.
export const ID_NOTE = 'Your photo ID is for our safety and security. We never share it. We delete your photo ID 90 days after your job is done and paid, or cancelled. If a payment, return or problem is still open, we may keep it until that is settled. Want it deleted sooner? Just ask.';
export const AGREE_LABEL = "I have read and agree to Porch & Party's Rules & Responsibilities, Terms & Conditions and Privacy Policy";
// Matches the Terms' text-message section (transactional texts only); shown right above the tick box.
export const SMS_NOTE = 'By giving us your mobile number you agree we may text you about this request, your quote, booking or rental. Message frequency varies. Message and data rates may apply. Reply STOP to opt out at any time.';
export const PARTY_PARENTHETICAL = '(hotel-room surprises, home celebrations, showers, event spaces — big or small)';
export const MAX_ID_BYTES = 10 * 1024 * 1024;
// The hidden spam-trap box (9 Dec 2026). It was name="website" with autocomplete="off", which a
// browser or password manager may still fill, so a real customer was answered "thank you" and her
// request was dropped. Now a name no autofill knows, autocomplete="new-password" (browsers do not
// fill saved data into it) and the password managers' own ignore marks. Server: request-submit.mjs.
export const HONEYPOT = 'rq_hush_9';
export const CALL_TEXT = '901-355-1518';
export const ID_TYPES = ['image/jpeg', 'image/png'];

const dollars = (p) => Number(String(p).replace(/[^0-9.]/g, ''));

// Page-1 choices, canonical order: picture tiles (owner-approved mock-up, 20 Oct 2026). No prices
// on this question (they made the lines long and hid what each one is); each section below shows
// its own price, read from the data files (price). The words are the approved wording. Pictures
// are the site's own photos as small web copies (npm run build:form-pictures); never a
// placeholder drawing (validate:no-placeholder-images). The rentals "e.g." names the first three
// games available now, by their site names (the mock-up's "Giant Jenga, Cornhole, Connect 4" named
// an item that is not offered; validate:admin-inventory and validate:rentals keep anything not
// available off this form, so the line follows the inventory).
export const rentalsExample = (table) => `e.g. ${rentalItems(table).slice(0, 3).map((i) => String(i.name).replace(/ Set$/, '')).join(', ')}`;
export const TILE_IMG = (key) => ({ src: `/assets/img/form/${key}-240.webp`, srcset: `/assets/img/form/${key}-240.webp 240w, /assets/img/form/${key}-480.webp 480w` });
export function serviceChoices(offers, table) {
  return [
    { key: 'porch', label: 'Porch decorating', whatHtml: 'We decorate the <b>outside</b> of your home.', eg: 'e.g. fall pumpkins, Christmas front door',
      alt: 'A front porch decorated for fall with pumpkins, mums and a wreath', echo: "We'll decorate the outside of your home.", price: dollars(offers.services.porch.price) },
    { key: 'party', label: 'Party & Hotel Decor', whatHtml: 'We decorate <b>for an event</b>: a room, a hall or a backyard.', eg: 'e.g. birthday balloons, a baby shower, a proposal',
      alt: 'A birthday balloon arch, and a hotel room decorated with red heart balloons and candles', echo: "We'll decorate for your event.", price: dollars(offers.services.celebration.price) },
    { key: 'rentals', label: 'Game rentals', whatHtml: 'Giant yard games to <b>borrow</b>.', eg: rentalsExample(table),
      alt: 'A giant Connect 4 game set up in a backyard', echo: "You'll borrow giant yard games.", price: table.dayCents / 100 },
  ];
}
export const SERVICE_HELP = 'Tap the picture that looks like what you want.';
export const MULTI_LABEL = 'I want more than one of these';
export const UNSURE_LINE = "Not sure? Pick the closest one. We'll talk it through with you before anything is booked.";
// The services a NEW request can ask for. Grazing tables were retired on 21 Dec 2026: past
// grazing requests still open in /admin (functions/_lib/requests.mjs keeps reading them), but
// nothing new can start one (RETIRED_SERVICE_KEYS answers a stale tab with a kind sentence).
export const SERVICE_KEYS = ['porch', 'party', 'rentals'];
export const RETIRED_SERVICE_KEYS = ['grazing'];
export const RETIRED_SERVICE_MESSAGE = 'We no longer offer grazing tables. We do porch decorating, party and hotel decor, and game rentals. Your answers are kept below: pick one of those and send again.';

const EVENT_TYPES = ['Birthday', 'Anniversary', 'Proposal', 'Baby or bridal shower', 'Graduation', 'Holiday or other'];
const TAKEDOWN = (price) => [['yes', `Yes, take it down ($${price})`], ['no', "No, I'll handle it"], ['not_sure', 'Not sure yet']];
export const TAKEDOWN_PLAN = { yes: 'scheduled', no: 'customer_handles', not_sure: 'not_sure' };
// Hotel setups happen around check-in (owner, 5 Nov 2026).
// Inspiration photos (owner, 5 Nov 2026): optional, up to 5, each cleaned like the ID photo.
export const MAX_INSPO = 5;
export const INSPO_TYPES = ['image/jpeg', 'image/png'];
// A business picking party & hotel decor (owner, 5 Nov 2026): ask if it is just the lobby.
export const DECOR_STYLES = [['picked', 'I have colors and accents in mind'], ['freestyle', 'Freestyle: you pick the look']];
// What each budget buys (owner, 5 Nov 2026): the lowest is simple decor, $1,000+ is very heavy
// decor that fills the whole room. The hint is on the form only; the saved answer stays the plain range.
export const HEARD = ['Facebook', 'Google', 'Instagram', 'Friend or family', 'Saw your work', 'Other'];
// Rental length and the pickup/return choices (owner, 19 Oct 2026; calendar.mjs rentalSpan).
export const DURATIONS = RENTAL_LENGTHS;
export const RENTAL_DATE_LABEL = 'What date is your event?';
export const PICKUP_LABEL = 'When do you pick up the games?';
export const RETURN_LABEL = 'When do you bring them back?';

// The porch path (owner, 18 Oct 2026; data/offers/porch_packages.json): the season, then
// "How much decor are you picturing?" with the package names and NO tier prices (only the
// from-price and range per season, the final-quote line and a "See examples and prices"
// link to the calculator), "Book both seasons", the unpriced add-ons and notes.
export function porchQuestions(pk, td) {
  const seasons = pk.seasons.map((x) => x.formChoice);
  const decorHelp = `<span class="rq-range">${PP.formRangeLines(pk).map((l) => esc(l)).join('<br>')}</span><br>${esc(pk.finalQuoteLine)} <a href="${esc(pk.form.examplesHref)}" target="_blank" rel="noopener" data-porch-examples>${esc(pk.form.examplesLink)}</a>`;
  return [
    { name: 'porch_season', label: 'What season or occasion?', type: 'radio', required: true, group: 'decor', choices: [...seasons, 'Spring / Easter', 'Birthday or special moment', 'Other'] },
    { name: 'porch_decor', label: pk.form.question, type: 'radio', required: true, group: 'decor', helpHtml: decorHelp, choices: PP.decorChoices(pk) },
    // Owner, 16 Nov 2026: the porch form asks for the address and enough about the porch to size the decor.
    // No group: the address is saved as the request's Location answer, the one every card, calendar and edit reads.
    { name: 'porch_address', label: 'Street address of the home', type: 'text', required: true, help: 'Where we decorate. Street, city and ZIP.' },
    { name: 'porch_size', label: 'How big is your porch?', type: 'radio', required: true, group: 'decor', choices: ['A small stoop by the door', 'A standard front porch', 'A wide or wraparound porch', 'Not sure'] },
    { name: 'porch_steps', label: 'How many steps up to the door?', type: 'radio', required: true, group: 'decor', choices: ['None', '1 to 3', '4 or more'] },
    { name: 'porch_features', label: 'What else is there? (tick all that apply)', type: 'checks', group: 'decor', choices: ['Columns or railings', 'A double front door', 'A walkway we can decorate', 'A yard or lawn we can decorate'] },
    { name: 'porch_both', label: pk.bundle.checkbox, type: 'check', group: 'decor', help: pk.form.bothSeasonsHelp },
    { name: 'porch_addons', label: 'Add-ons', type: 'checks', group: 'decor', help: 'Want more? Tick anything you would like us to add. We price add-ons with your quote.', choices: pk.addOns.formItems },
    { name: 'porch_takedown', label: 'Want us to take it down afterwards?', type: 'radio', group: 'decor', help: `Christmas porches: our decor goes back with us, so a $${td} January takedown applies unless you buy the decor to keep. Other seasons: only if you want it.`, choices: TAKEDOWN(td) },
    { name: 'porch_notes', label: 'Notes about your porch or the look you want', type: 'textarea', group: 'decor', help: 'Colors, the look you want, anything we should know. A photo of your porch helps us most: add one under Inspiration photos below. We don\'t put up Christmas lights.' },
  ];
}

// Every question, by section. group decides where the admin card shows the answer.
export function questions(offers, table) {
  const td = offers.addOns && offers.addOns.takedown ? offers.addOns.takedown.fromPrice : 75;
  return {
    porch: porchQuestions(table.porchPackages, td),
    party: [
      { name: 'party_lobby', label: 'What should we decorate?', type: 'radio', group: 'decor', companyOnly: true, help: 'Just your lobby, or an event room or space too.', choices: LOBBY_CHOICES },
      { name: 'party_event', label: "What's the event type?", type: 'radio', required: true, group: 'decor', choices: EVENT_TYPES },
      { name: 'party_where', label: 'Where is it?', type: 'radio', required: true, group: 'decor', help: HOTEL_WINDOW, choices: ['Hotel room', 'Home', 'Event space or venue', 'Backyard or outdoors', 'Not sure yet'] },
      { name: 'party_guests', label: 'How many guests?', type: 'radio', group: 'decor', choices: ['Just the two of us', 'Under 15', '15–40', '40+'] },
      { name: 'party_takedown', label: 'Want us to take it down afterwards?', type: 'radio', group: 'decor', choices: TAKEDOWN(td) },
      { name: 'party_budget', label: 'Budget', type: 'radio', group: 'decor', help: BUDGET_HELP, choices: PARTY_BUDGETS, saveValue: true },
    ],
    rentals: [
      { name: 'games', label: 'Which games?', type: 'games', required: true, group: 'rentals' },
      { name: 'rental_date', label: RENTAL_DATE_LABEL, type: 'date', required: true, group: 'rentals', help: `Pickup and return at ${table.pickupPlace}.` },
      { name: 'duration', label: 'How long?', type: 'radio', required: true, group: 'rentals', choices: DURATIONS },
      { name: 'pickup_when', label: PICKUP_LABEL, type: 'radio', required: true, group: 'rentals', byLength: PICKUP_CHOICES, choices: [...PICKUP_CHOICES.day, ...PICKUP_CHOICES.weekend] },
      { name: 'return_when', label: RETURN_LABEL, type: 'radio', required: true, group: 'rentals', byLength: RETURN_CHOICES, choices: [...RETURN_CHOICES.day, ...RETURN_CHOICES.weekend] },
      { name: 'occasion', label: "What's the occasion?", type: 'text', group: 'rentals', optionalNote: true },
      { name: 'rental_notes', label: 'Anything else about your rental?', type: 'textarea', group: 'other' },
    ],
    event: [
      { name: 'event_date', label: 'Event date', type: 'date', required: true, group: 'decor', help: 'Best guess is fine.' },
      // Optional (owner, 5 Nov 2026: "sometimes people do not have their hotel booked yet").
      // A request without it still saves; the admin card asks "Which hotel (or address)?" (card-told.mjs).
      { name: 'location', label: 'Location (hotel name, address or neighborhood)', type: 'text', group: 'decor', help: [LOCATION_LATER, offers.travel ? offers.travel.line : ''].filter(Boolean).join(' ') },
      // The look (owner, 5 Nov 2026): freestyle or not, then one notes box for colors and accents
      // (owner: "just let that all be described in the notes"), and inspiration photos.
      { name: 'decor_style', label: 'How should we style it?', type: 'radio', group: 'decor', choices: DECOR_STYLES },
      { name: 'decor_notes', label: 'Notes about the decor you want', type: 'textarea', group: 'decor', help: 'Colors, accents (balloons, flowers, candles, a banner), a theme, a name or age to show, or the vibe. Picked freestyle? Tell us anything we should know.' },
      { name: 'inspo_photos', label: 'Inspiration photos', type: 'photos', group: 'decor', help: `Have a look you love? Add up to ${MAX_INSPO} photos or screenshots.` },
      // Last in the section, after the style and accent questions (owner, 5 Nov 2026).
      { name: 'notes', label: 'Anything else? Surprise details, timing or questions', type: 'textarea', group: 'other' },
    ],
    contact: [
      { name: 'name', label: 'Your full name', type: 'text', required: true, autocomplete: 'name' },
      { name: 'phone', label: 'Mobile number (we text your quote)', type: 'tel', required: true, autocomplete: 'tel' },
      { name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' },
      { name: 'dob', label: 'Date of birth', type: 'date', required: true, autocomplete: 'bday' },
      { name: 'social', label: 'Social media link', type: 'text', help: 'Optional. Helps us confirm who we are working with.' },
      { name: 'heard', label: 'How did you hear about us?', type: 'radio', choices: HEARD },
    ],
  };
}

// The projector ask (owner, 18 Oct 2026: "we can include a projector but they must ask for
// that"). Offered only beside the movie screen; it is a request, never a line item: it does
// not add the admin-only Projector, change the price or touch availability. Valerie decides.
export const SCREEN_SLUG = 'inflatable-movie-screen';
export const PROJECTOR_ASK = 'Please include a projector (just ask, one available)';
export const PROJECTOR_ANSWER = 'Asked for a projector';

// The rental items a customer can pick (available now), with their bundle-friendly names.
export const rentalItems = (table) => table.items.map((i) => ({ slug: i.slug, name: i.name, choice: i.choice, quantity: i.quantity }));

// Exact rental money for a pick: the cheapest bundle mix (pricing.mjs prefillLines), the
// refundable damage deposit, what is due now (damage deposit + holdPercent of the rental) and
// what is left for pickup.
export function rentalQuote(slugs, duration, table, holdPercent = 50) {
  const picked = rentalItems(table).filter((i) => slugs.includes(i.slug));
  if (!picked.length) return null;
  const lines = prefillLines({ wantsRentals: true, gamesAnswer: picked.map((i) => i.choice).join(', '), durationAnswer: duration === 'weekend' ? 'Weekend' : 'One day' }, table);
  const rental = lines.filter((l) => !l.refundable).reduce((s, l) => s + Math.round(l.qty * l.unit_cents), 0);
  const damage = lines.filter((l) => l.refundable).reduce((s, l) => s + Math.round(l.qty * l.unit_cents), 0);
  const holdPart = Math.round((rental * holdPercent) / 100);
  return { lines, picked, rental, damage, total: rental + damage, dueNow: damage + holdPart, atPickup: rental - holdPart };
}
export const money = (c) => `$${(Math.round(c) / 100).toFixed(2).replace(/\.00$/, '')}`;

export function chicagoToday(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

export const digits = (s) => { let d = String(s || '').replace(/\D/g, ''); if (d.length === 11 && d.startsWith('1')) d = d.slice(1); return d; };
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// The services a submission asks for: the page-1 answer, or the "More than one" boxes.
export function chosenServices(fields) {
  const one = String(fields.service || '');
  if (one === 'multi') return SERVICE_KEYS.filter((k) => (fields.multi || []).includes(k));
  return SERVICE_KEYS.includes(one) ? [one] : [];
}

const choiceValue = (q, raw) => {
  const v = String(raw || '').trim();
  if (!v) return '';
  for (const c of q.choices || []) { const [val, label] = Array.isArray(c) ? c : [c, c]; if (v === val) return label; }
  return null; // not one of the choices
};

// Server-side validation of a whole submission. fields: plain object (arrays for multi/games).
// Returns { errors: {name: message}, answers: [{group,label,value}], clean }.
export function validateSubmission(fields, { offers, table, today, file = null }) {
  const Q = questions(offers, table);
  const errors = {};
  const answers = [];
  const services = chosenServices(fields);
  const stale = RETIRED_SERVICE_KEYS.includes(String(fields.service || '')) || (fields.service === 'multi' && [].concat(fields.multi || []).some((k) => RETIRED_SERVICE_KEYS.includes(String(k))));
  if (stale) errors.service = RETIRED_SERVICE_MESSAGE;
  else if (!fields.service) errors.service = 'Pick what you are planning.';
  else if (fields.service === 'multi' && !services.length) errors.multi = 'Tick the services you want.';
  else if (!services.length) errors.service = 'Pick what you are planning.';
  const ask = (q) => {
    const raw = fields[q.name];
    if (q.type === 'games' || q.type === 'photos') return;
    if (q.type === 'checks') {
      const picked = (Array.isArray(raw) ? raw : [raw]).filter(Boolean).map(String).filter((v) => q.choices.includes(v));
      const value = picked.join(', ');
      if (value && q.group) answers.push({ group: q.group, label: q.label, value });
      return value;
    }
    let value = String(raw == null ? '' : raw).trim().slice(0, 2000);
    if (q.type === 'check') value = value === 'yes' ? 'Yes' : '';
    if (q.type === 'radio') {
      const v = choiceValue(q, value);
      if (v === null) { errors[q.name] = 'Please pick one of the choices.'; return; }
      // saveValue: the hint in the label is for the customer; the request, card and invoice keep the plain value.
      if (!q.saveValue) value = v;
    }
    if (q.required && !value) { errors[q.name] = `Please answer "${q.label.replace(/\?$/, '')}".`; return; }
    if (q.type === 'date' && value) {
      if (!isISODate(value)) { errors[q.name] = 'Please pick a date.'; return; }
      if (q.name !== 'dob' && value < today) { errors[q.name] = 'That date has passed. Please pick a future date.'; return; }
      if (q.name === 'dob' && value >= today) { errors[q.name] = 'Please check your date of birth.'; return; }
    }
    if (value && q.group) answers.push({ group: q.group, label: q.label, value });
    return value;
  };
  if (fields.audience && !['home', 'corporate'].includes(fields.audience)) errors.audience = 'Please pick Me (Personal) or Business.';
  const clean = { services, corporate: fields.audience === 'corporate' };
  answers.push({ group: 'other', label: 'Who is this for?', value: clean.corporate ? 'Business' : 'Personal' });
  for (const k of services.filter((s) => s !== 'rentals')) for (const q of Q[k]) if (!q.companyOnly || clean.corporate) clean[q.name] = ask(q);
  if (services.some((s) => s !== 'rentals')) for (const q of Q.event) clean[q.name] = ask(q);
  if (clean.porch_address) {
    clean.location = clean.porch_address;
    const locQ = Q.event.find((q) => q.name === 'location');
    const i = answers.findIndex((x) => x.label === locQ.label);
    const loc = { group: locQ.group, label: locQ.label, value: clean.porch_address };
    if (i >= 0) answers[i] = loc; else answers.push(loc);
  }
  if (services.includes('rentals')) {
    const items = rentalItems(table);
    const games = (Array.isArray(fields.games) ? fields.games : [fields.games]).filter(Boolean).map(String).filter((g) => items.some((i) => i.slug === g));
    if (!games.length) errors.games = 'Tick at least one game.';
    clean.games = games;
    for (const q of Q.rentals.filter((x) => x.type !== 'games')) clean[q.name] = ask(q);
    clean.duration = String(fields.duration || '');
    // Event date + length + pickup/return choices -> the pickup and return days (owner, 19 Oct 2026).
    const len = clean.duration === 'weekend' ? 'weekend' : 'day';
    const pw = String(fields.pickup_when || ''); const rw = String(fields.return_when || '');
    if (pw && !errors.pickup_when && !PICKUP_CHOICES[len].some(([k]) => k === pw)) errors.pickup_when = `Please pick ${PICKUP_CHOICES[len].map(([, l]) => `"${l}"`).join(' or ')}.`;
    if (rw && !errors.return_when && !RETURN_CHOICES[len].some(([k]) => k === rw)) errors.return_when = `Please pick ${RETURN_CHOICES[len].map(([, l]) => `"${l}"`).join(' or ')}.`;
    if (clean.rental_date && clean.duration && !errors.rental_date && !errors.pickup_when && !errors.return_when && pw && rw) {
      const span = rentalSpan({ event: clean.rental_date, length: len, pickup: pw, ret: rw });
      if (span.error) errors.rental_date = span.error;
      else if (span.pickup < today) errors.pickup_when = 'That pickup day has already passed. Pick "The morning of", or another event date.';
      else {
        clean.pickup_date = span.pickup; clean.return_date = span.ret;
        answers.push({ group: 'rentals', label: 'Pickup date', value: span.pickup }, { group: 'rentals', label: 'Return date', value: span.ret });
      }
    }
    if (games.includes(SCREEN_SLUG) && String(fields.projector || '') === 'yes') {
      clean.projector = true;
      answers.push({ group: 'rentals', label: PROJECTOR_ANSWER, value: 'Yes' });
    }
    if (games.length) answers.unshift({ group: 'rentals', label: 'Which games?', value: items.filter((i) => games.includes(i.slug)).map((i) => i.choice).join(', ') });
  }
  for (const q of Q.contact) clean[q.name] = ask(q);
  if (clean.phone !== undefined && !errors.phone && digits(clean.phone).length !== 10) errors.phone = 'Please type a 10-digit mobile number.';
  if (clean.email !== undefined && !errors.email && !EMAIL_RE.test(clean.email)) errors.email = 'Please check your email address.';
  if (clean.social && !/^(https?:\/\/)?[\w.-]+\.[a-z]{2,}(\/\S*)?$|^@[\w.]+$/i.test(clean.social)) errors.social = 'Please paste a link to your profile (or leave it blank).';
  if (!file || !file.size) errors.id_photo = 'Please add a photo of your government photo ID.';
  else if (!ID_TYPES.includes(file.type)) errors.id_photo = 'That file is not a photo we can use. Take a photo with your phone camera, or upload a JPG or PNG.';
  else if (file.size > MAX_ID_BYTES) errors.id_photo = 'That photo is too large (over 10 MB). Please take it again.';
  if (String(fields.agree || '') !== 'yes') errors.agree = 'Please tick the box to agree to our Rules & Responsibilities, Terms & Conditions and Privacy Policy.';
  for (const k of ['porch_takedown', 'party_takedown']) if (fields[k]) clean.takedown_plan = TAKEDOWN_PLAN[String(fields[k])] || clean.takedown_plan;
  // A Christmas porch's takedown is ours to do whatever the radio said: the decor goes back with us.
  if (clean.porch_season && PP.takedownRequired(table.porchPackages, { season: clean.porch_season, both: Boolean(clean.porch_both) })) {
    clean.takedown_plan = 'scheduled';
    answers.push({ group: 'decor', label: PP.TAKEDOWN_TOLD_LABEL, value: 'Shown on the request form' });
  }
  return { errors, answers, clean };
}

// ---- Markup -------------------------------------------------------------------------------

const req = '<span class="rq-req" aria-hidden="true">*</span>';
function fieldError(name, errors) {
  return errors[name] ? `<p class="rq-error" id="err-${esc(name)}">${esc(errors[name])}</p>` : '';
}
function describedBy(name, q, errors) {
  const ids = [q.help || q.helpHtml ? `help-${name}` : '', errors[name] ? `err-${name}` : ''].filter(Boolean);
  return ids.length ? ` aria-describedby="${ids.join(' ')}"` : '';
}

function renderQuestion(q, values, errors) {
  const v = values[q.name];
  const help = q.helpHtml ? `<p class="rq-help" id="help-${esc(q.name)}">${q.helpHtml}</p>` : q.help ? `<p class="rq-help" id="help-${esc(q.name)}">${esc(q.help)}</p>` : '';
  const invalid = errors[q.name] ? ' aria-invalid="true"' : '';
  const opt = q.required ? '' : ' <span class="rq-opt">(optional)</span>';
  if (q.type === 'radio') {
    const radios = q.choices.map((c) => {
      const [val, label] = Array.isArray(c) ? c : [c, c];
      const len = q.byLength ? Object.keys(q.byLength).find((k) => q.byLength[k].some(([x]) => x === val)) : '';
      if (len) return `<label class="rq-choice" data-length="${esc(len)}"><input type="radio" name="${esc(q.name)}" value="${esc(val)}"${String(v) === String(val) ? ' checked' : ''}${q.required ? ' required' : ''}> <span>${esc(label)} <span class="rq-len">(${len === 'weekend' ? 'entire weekend' : 'one day'})</span></span></label>`;
      return `<label class="rq-choice"><input type="radio" name="${esc(q.name)}" value="${esc(val)}"${String(v) === String(val) ? ' checked' : ''}${q.required ? ' required' : ''}> <span>${esc(label)}</span></label>`;
    }).join('');
    return `<fieldset class="rq-q${errors[q.name] ? ' rq-bad' : ''}" id="q-${esc(q.name)}" data-q="${esc(q.name)}"${describedBy(q.name, q, errors)}><legend>${esc(q.label)}${q.required ? req : opt}</legend>${help}${fieldError(q.name, errors)}${radios}</fieldset>`;
  }
  if (q.type === 'check') {
    return `<div class="rq-q" id="q-${esc(q.name)}" data-q="${esc(q.name)}"><label class="rq-choice"><input type="checkbox" name="${esc(q.name)}" value="yes"${v === 'yes' ? ' checked' : ''}${describedBy(q.name, q, errors)}> <span><strong>${esc(q.label)}</strong></span></label>${help}</div>`;
  }
  if (q.type === 'photos') {
    return `<div class="rq-q${errors[q.name] ? ' rq-bad' : ''}" id="q-${esc(q.name)}" data-q="${esc(q.name)}"><label for="f-${esc(q.name)}">${esc(q.label)}${opt}</label>${help}${fieldError(q.name, errors)}<input type="file" id="f-${esc(q.name)}" name="${esc(q.name)}" accept="image/jpeg,image/png,image/*" multiple${describedBy(q.name, q, errors)}><p class="rq-help" data-inspo-status aria-live="polite"></p></div>`;
  }
  if (q.type === 'checks') {
    const picked = Array.isArray(v) ? v : (v ? [v] : []);
    const boxes = q.choices.map((c) => `<label class="rq-choice"><input type="checkbox" name="${esc(q.name)}" value="${esc(c)}"${picked.includes(c) ? ' checked' : ''}> <span>${esc(c)}</span></label>`).join('');
    return `<fieldset class="rq-q" id="q-${esc(q.name)}" data-q="${esc(q.name)}"${describedBy(q.name, q, errors)}><legend>${esc(q.label)}${opt}</legend>${help}${boxes}</fieldset>`;
  }
  const id = `f-${q.name}`;
  const common = `id="${esc(id)}" name="${esc(q.name)}"${q.required ? ' required' : ''}${q.autocomplete ? ` autocomplete="${esc(q.autocomplete)}"` : ''}${invalid}${describedBy(q.name, q, errors)}`;
  const input = q.type === 'textarea'
    ? `<textarea ${common} rows="4" maxlength="2000">${esc(v || '')}</textarea>`
    : `<input type="${q.type === 'tel' ? 'tel' : q.type === 'email' ? 'email' : q.type === 'date' ? 'date' : 'text'}" ${common} value="${esc(v || '')}"${q.type === 'tel' ? ' inputmode="tel"' : ''}${q.type === 'text' ? ' maxlength="300"' : ''}>`;
  return `<div class="rq-q${errors[q.name] ? ' rq-bad' : ''}" id="q-${esc(q.name)}" data-q="${esc(q.name)}"><label for="${esc(id)}">${esc(q.label)}${q.required ? req : opt}</label>${help}${fieldError(q.name, errors)}${input}</div>`;
}

function renderGames(table, values, errors) {
  const picked = Array.isArray(values.games) ? values.games : [];
  const boxes = rentalItems(table).map((i) => `<label class="rq-choice rq-game" data-game="${esc(i.slug)}"><input type="checkbox" name="games" value="${esc(i.slug)}"${picked.includes(i.slug) ? ' checked' : ''}> <span>${esc(i.name)}</span> <span class="rq-left" data-left="${esc(i.slug)}"></span></label>`).join('');
  const screen = rentalItems(table).some((i) => i.slug === SCREEN_SLUG);
  const projector = screen ? `<label class="rq-choice rq-projector${picked.includes(SCREEN_SLUG) ? '' : ' rq-hide'}" data-projector><input type="checkbox" name="projector" value="yes"${values.projector === 'yes' ? ' checked' : ''}> <span>${esc(PROJECTOR_ASK)}</span></label>` : '';
  return `<fieldset class="rq-q${errors.games ? ' rq-bad' : ''}" id="q-games" data-q="games"${errors.games ? ' aria-describedby="err-games"' : ''}><legend>Which games?${req}</legend>
    <p class="rq-help">$${table.dayCents / 100} a game for a day, $${table.weekendCents / 100} for a weekend. We apply the best bundle price for you. Greyed out = already booked for your dates.</p>${fieldError('games', errors)}${boxes}${projector}</fieldset>`;
}

function section(key, title, body, { hidden = false } = {}) {
  return `<section class="rq-section" data-section="${esc(key)}"${hidden ? ' data-start-hidden' : ''}><h2>${title}</h2>${body}</section>`;
}

// The whole form. values/errors after a failed POST; ts = the server-signed render time.
// Channel source tag (owner, 22 Oct 2026; 21 Nov 2026: also ?utm_source= and the sending site, see
// source-tag.mjs): /request?src=<tag> says where a request came from
// (mailer-38117, hotel, hoa, school, facebook, instagram, tiktok, pinterest, google ...). Lower
// case, only a-z 0-9 and "-", at most 40 characters; anything else is dropped. Carried in a hidden
// field and stored on the request (requests.source_tag, migration 0023). Not shown in /admin yet.
// A visitor who landed on another page first (23 Nov 2026): the header script remembered that visit
// in this tab (sessionStorage "pnp_src", scripts/lib/site_chrome.js FIRST_TOUCH); FIRST_TOUCH_FILL
// copies it into the hidden first_touch field, which the server reads as hostile (source-tag.mjs
// firstTouchOf). Never echoed back: the field is always rendered empty. Storage blocked -> it stays
// empty and the request is tagged from src as before.
export const FIRST_TOUCH_FILL = 'try{document.getElementById("rq-ft").value=sessionStorage.getItem("pnp_src")||""}catch(e){}';
export const SRC_MAX = 40;
export function cleanSrc(raw) {
  return String(raw == null ? '' : raw).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, SRC_MAX);
}

export function renderForm({ offers, table, values = {}, errors = {}, ts = '', sitekey = '', referral = '', today = '' }) {
  const Q = questions(offers, table);
  const choices = serviceChoices(offers, table);
  const errList = Object.entries(errors);
  // Anything that blocks the send is said at the top of the form, scrolled to and focused (FORM_JS),
  // never only by one field: what to fix, the photo to add again, and the number to call or text.
  const summary = errList.length ? `<div class="rq-summary" role="alert" tabindex="-1" id="rq-errors" data-not-sent><h2>Your request has not been sent yet</h2><p class="rq-sum-lead">Please fix ${errList.length === 1 ? 'one thing' : `${errList.length} things`}, then tap Send my request again:</p><ul>${errList.map(([k, m]) => `<li><a href="#q-${esc(k)}">${esc(m)}</a></li>`).join('')}</ul><p>If you added your ID photo, please add it again: we never keep a photo from a form that did not go through.</p><p class="rq-sum-call">Stuck? Call or text <a href="tel:+19013551518">${CALL_TEXT}</a> and we will take your request by phone.</p></div>` : '';
  const svc = String(values.service || '');
  const multi = Array.isArray(values.multi) ? values.multi : [];
  // Whole tile = the label around a real radio (or tick box): works without JavaScript, same
  // field names and values, so submissions, /admin and the emails do not change.
  const pic = (c, lazy = true) => { const im = TILE_IMG(c.key); return `<img src="${im.src}" srcset="${im.srcset}" sizes="(min-width: 700px) 160px, 96px" width="240" height="180" alt="${esc(c.alt)}"${lazy ? ' loading="lazy"' : ''} decoding="async">`; };
  const tile = (c, type) => {
    const on = type === 'radio' ? svc === c.key : multi.includes(c.key);
    const input = type === 'radio'
      ? `<input type="radio" name="service" value="${c.key}"${on ? ' checked' : ''} required aria-describedby="help-service">`
      : `<input type="checkbox" name="multi" value="${c.key}"${on ? ' checked' : ''}>`;
    return `<label class="rq-tile${type === 'radio' ? ' rq-service' : ' rq-sq'}${on ? ' rq-on' : ''}" data-tile="${c.key}" data-label="${esc(c.label)}" data-says="${esc(c.echo)}">${input}${pic(c, type !== 'radio')}<span class="rq-tile-text"><strong>${esc(c.label)}</strong><span class="rq-what">${c.whatHtml}</span><span class="rq-eg">${esc(c.eg)}</span></span></label>`;
  };
  const audience = `<fieldset class="rq-q" id="q-audience"><legend>Who is this for?</legend>
    ${fieldError('audience', errors)}<label class="rq-choice"><input type="radio" name="audience" value="home"${values.audience !== 'corporate' ? ' checked' : ''}> <span>Me (Personal)</span></label>
    <label class="rq-choice"><input type="radio" name="audience" value="corporate"${values.audience === 'corporate' ? ' checked' : ''}> <span>Business</span></label></fieldset>`;
  const page1 = `${audience}<fieldset class="rq-q rq-services${errors.service ? ' rq-bad' : ''}" id="q-service" data-q="service"><legend>What are you planning?${req}</legend>
    <p class="rq-help" id="help-service">${esc(SERVICE_HELP)}</p>${fieldError('service', errors)}
    <div class="rq-tiles" data-tiles>${choices.map((c) => tile(c, 'radio')).join('')}</div>
    <label class="rq-more rq-service${svc === 'multi' ? ' rq-on' : ''}"><input type="radio" name="service" value="multi"${svc === 'multi' ? ' checked' : ''} required> <strong>${esc(MULTI_LABEL)}</strong></label>
    <div class="rq-multi" data-multi id="q-multi"><p class="rq-help">Tick every picture you want.</p>${fieldError('multi', errors)}<div class="rq-tiles">${choices.map((c) => tile(c, 'check')).join('')}</div><button type="button" class="rq-back1" data-one>Go back to one choice</button></div>
    <p class="rq-echo" data-echo aria-live="polite" hidden></p>
    <p class="rq-unsure">${esc(UNSURE_LINE)}</p>
  </fieldset>`;
  const sections = [
    section('porch', 'Your porch <span class="rq-for">(if you picked porch decorating)</span>', Q.porch.map((q) => renderQuestion(q, values, errors)).join('')),
    section('party', 'Your celebration <span class="rq-for">(if you picked party &amp; hotel decor)</span>', `<p class="rq-help" data-section-price="party">${esc(PARTY_PARENTHETICAL.slice(1, -1))[0].toUpperCase()}${esc(PARTY_PARENTHETICAL.slice(2, -1))}. Party decor starts at $${choices[1].price}+; your quote shows the exact price.</p>${Q.party.map((q) => q.companyOnly ? `<div data-lobby-q${values.audience === 'corporate' ? '' : ' hidden'}>${renderQuestion(q, values, errors)}</div>` : renderQuestion(q, values, errors)).join('')}`),
    section('event', 'Date and place <span class="rq-for">(porch, party &amp; hotel decor)</span>', Q.event.map((q) => renderQuestion(q, values, errors)).join('')),
    section('rentals', 'Your games <span class="rq-for">(if you picked game rentals)</span>', `<p class="rq-help">Booking, not a quote: we hold your games for ${esc(String(offers.rentalHolds.defaultHours))} hours while you pay the deposit.</p>${renderGames(table, values, errors)}${Q.rentals.filter((q) => q.type !== 'games').map((q) => renderQuestion(q, values, errors)).join('')}
      <div class="rq-total" data-total aria-live="polite"><noscript><p class="rq-help">Your exact total is shown on the next screen.</p></noscript></div>`),
  ].join('');
  const contact = section('contact', 'About you', Q.contact.map((q) => renderQuestion(q, values, errors)).join(''));
  const id = section('id', 'Your photo ID', `<p class="rq-idnote" id="help-id_photo">${esc(ID_NOTE)}</p>
    <div class="rq-q${errors.id_photo ? ' rq-bad' : ''}" id="q-id_photo" data-q="id_photo"><label for="f-id_photo">Government photo ID${req}</label><p class="rq-help">Take a photo of the front of your ID.</p>${fieldError('id_photo', errors)}
    <input type="file" id="f-id_photo" name="id_photo" accept="image/jpeg,image/png,image/*" required aria-describedby="help-id_photo${errors.id_photo ? ' err-id_photo' : ''}"><p class="rq-help" data-id-status aria-live="polite"></p></div>`);
  const agree = section('agree', 'Last step', `<div class="rq-q${errors.agree ? ' rq-bad' : ''}" id="q-agree" data-q="agree">${fieldError('agree', errors)}
    <p class="rq-legal" data-legal-links>Please read all three before you tick the box. Each opens in a new tab.</p>
    <ul class="rq-legal-links"><li><a href="${RULES_PATH}" target="_blank" rel="noopener">Rules &amp; Responsibilities<span class="rq-newtab" aria-hidden="true"> ↗</span><span class="rq-sr"> (opens in a new tab)</span></a></li><li><a href="${TERMS_PATH}" target="_blank" rel="noopener">Terms &amp; Conditions<span class="rq-newtab" aria-hidden="true"> ↗</span><span class="rq-sr"> (opens in a new tab)</span></a></li><li><a href="${PRIVACY_PATH}" target="_blank" rel="noopener">Privacy Policy<span class="rq-newtab" aria-hidden="true"> ↗</span><span class="rq-sr"> (opens in a new tab)</span></a></li></ul>
    <p class="rq-help" data-sms-consent>${esc(SMS_NOTE)}</p>
    <label class="rq-choice rq-agree"><input type="checkbox" name="agree" value="yes" required${values.agree === 'yes' ? ' checked' : ''}> <span>I have read and agree to Porch &amp; Party's Rules &amp; Responsibilities, Terms &amp; Conditions and Privacy Policy${req}</span></label>
    <input type="hidden" name="rules_version" value="${RULES_VERSION}"></div>
    ${sitekey ? `<div class="cf-turnstile" data-sitekey="${esc(sitekey)}" data-size="flexible" data-theme="light"></div>` : ''}
    <button type="submit" class="btn-primary rq-submit" data-quote-cta="request-form">Send my request</button>
    <p class="rq-help">Takes about 3 minutes. No account needed. We usually reply within a day. Questions? Call or text <a href="tel:+19013551518">901-355-1518</a>.</p>`);
  return `<!--request-form--><div class="rq-wrap" id="request-form">${summary}
  <form class="rq-form" method="post" action="/request" enctype="multipart/form-data" novalidate data-today="${esc(today)}">
    <div class="rq-hp" aria-hidden="true"><label for="f-${HONEYPOT}">Leave this empty</label><input type="text" id="f-${HONEYPOT}" name="${HONEYPOT}" value="" tabindex="-1" autocomplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other"></div>
    <input type="hidden" name="ts" value="${esc(ts)}"><input type="hidden" name="ref" value="${esc(referral)}"><input type="hidden" name="src" value="${esc(cleanSrc(values.src))}"><input type="hidden" name="first_touch" id="rq-ft" value=""><script>${FIRST_TOUCH_FILL}</script>
    ${page1}${sections}${contact}${id}${agree}
  </form></div>
  ${sitekey ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>' : ''}
  <style>${FORM_CSS}</style><script>${FORM_JS}</script><!--/request-form-->`;
}

const FORM_CSS = `.rq-range{font-weight:600;color:#3b302a}.rq-wrap{max-width:680px;margin:0 auto}.rq-form{display:block}#q-games{scroll-margin-top:100px}.rq-section{background:#fff;border:1px solid #e8dfd4;border-radius:16px;padding:18px 16px;margin:16px 0}
.rq-section h2{font-size:1.5rem;margin:0 0 8px}.rq-for{font-size:.95rem;font-weight:400;color:#6b5c52}.rq-q{border:0;margin:0 0 18px;padding:0;min-width:0}
.rq-q legend,.rq-q>label{display:block;font-weight:600;font-size:1.05rem;margin-bottom:6px;padding:0}.rq-req{color:#a8442b;margin-left:3px}.rq-opt{font-weight:400;color:#6b5c52;font-size:.95rem}
.rq-legal{margin:0 0 6px;color:#5f5148}.rq-legal-links{list-style:none;padding:0;margin:0 0 12px;display:flex;flex-direction:column;gap:6px}.rq-legal-links a{display:inline-flex;align-items:center;min-height:44px;color:#7a4b1f;font-weight:600;text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:2px}.rq-legal-links a:hover,.rq-legal-links a:focus{color:#5a3412}.rq-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}.rq-help{margin:2px 0 8px;color:#5f5148;font-size:.95rem}.rq-note{font-weight:400;color:#5f5148}.rq-choice{display:flex;gap:10px;align-items:flex-start;min-height:44px;padding:8px 10px;border:1px solid #e8dfd4;border-radius:10px;margin:0 0 8px;cursor:pointer;font-size:1rem;line-height:1.35}
.rq-choice input{width:22px;height:22px;margin:2px 0 0;flex:none;accent-color:#a8442b}.rq-q input[type=text],.rq-q input[type=tel],.rq-q input[type=email],.rq-q input[type=date],.rq-q textarea{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:12px;border:1px solid #c9b8a8;border-radius:10px;background:#fff;color:#3b302a}
.rq-q input[type=file]{font-size:16px;width:100%}.rq-bad input,.rq-bad textarea,.rq-bad .rq-choice{border-color:#a8442b}.rq-error{color:#a8442b;font-weight:600;margin:4px 0 8px}
.rq-summary{border:3px solid #a8442b;border-radius:14px;padding:16px;background:#fff6f3;color:#2a1a28;margin:12px 0;scroll-margin-top:90px;font-size:1.05rem}.rq-summary h2{font-size:1.4rem;margin:0 0 6px;color:#a8442b}.rq-summary ul{margin:6px 0 10px;padding-left:20px}.rq-summary li{margin:0 0 6px}.rq-summary a{color:#a8442b;font-weight:600}.rq-sum-lead{margin:0;font-weight:600}.rq-sum-call{margin:8px 0 0;font-weight:600}.rq-sum-call a{padding:10px 0;white-space:nowrap}
.rq-idnote{background:#faf7f2;border-left:4px solid #b85f40;padding:10px 12px;border-radius:8px;font-weight:600}.rq-hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.rq-game.rq-off{opacity:.45}.rq-left{margin-left:auto;font-size:.9rem;color:#6b5c52}.rq-total{background:#faf7f2;border-radius:12px;padding:4px 14px}.rq-total table{width:100%;border-collapse:collapse}.rq-total td{padding:4px 0}.rq-total td+td{text-align:right}
.rq-submit{width:100%;min-height:52px;font-size:1.1rem;margin-top:8px;border:0;cursor:pointer}.rq-multi{margin:6px 0 0}
.rq-tiles{display:grid;grid-template-columns:1fr;gap:10px;margin:0 0 10px}.rq-tile{position:relative;display:grid;grid-template-columns:96px 1fr;gap:12px;align-items:center;border:2px solid #e8dfd4;border-radius:12px;background:#fff;padding:8px 44px 8px 8px;cursor:pointer;min-height:44px}
.rq-tile img{width:96px;height:96px;object-fit:cover;border-radius:8px;display:block}.rq-tile-text{display:grid;gap:2px;line-height:1.3}.rq-tile strong{font-size:1.05rem}.rq-what{font-size:.95rem}.rq-eg{font-size:.88rem;color:#6b5c52}
.rq-tile input,.rq-more input{position:absolute;top:10px;right:10px;width:26px;height:26px;margin:0;accent-color:#a8442b}.rq-tile:focus-within,.rq-more:focus-within{outline:3px solid #b85f40;outline-offset:2px}
.rq-tile.rq-on,.rq-tile:has(input:checked){border-color:#a8442b;background:#f6e6dc}.rq-more,.rq-q>.rq-more{position:relative;display:flex;align-items:center;min-height:52px;border:2px dashed #e8dfd4;border-radius:12px;padding:10px 48px 10px 14px;margin:0 0 10px;cursor:pointer;font-weight:400}
.rq-more.rq-on,.rq-more:has(input:checked){border-style:solid;border-color:#a8442b;background:#f6e6dc}.rq-echo{background:#e3f3e8;border:1px solid #2f7a46;border-radius:10px;padding:10px 12px;margin:0 0 10px}.rq-echo b{color:#2f7a46}.rq-unsure{color:#5f5148;font-size:.95rem;margin:0}
@media(min-width:700px){.rq-tiles{grid-template-columns:repeat(4,1fr)}.rq-tile{grid-template-columns:1fr;align-items:start;align-content:start;padding:0 0 10px;overflow:hidden}.rq-tile img{width:100%;height:auto;aspect-ratio:4/3;border-radius:0}.rq-tile-text{padding:0 10px}.rq-tile input{background:#fff}.rq-more{max-width:340px}}
.rq-js .rq-tiles.rq-hide{display:none}.rq-back1{display:none}.rq-js .rq-back1{display:inline-flex;align-items:center;min-height:44px;margin:0 0 6px;padding:0 14px;border:2px solid #c9b8a8;border-radius:10px;background:#fff;font:inherit;color:#3b302a;cursor:pointer}.rq-js .rq-section[hidden]{display:none}.rq-projector{margin-left:30px}.rq-js .rq-projector.rq-hide{display:none}.rq-js .rq-len{display:none}.rq-js .rq-choice[data-length].rq-hide{display:none}`;

// Progressive enhancement only: the form works without any of this.
const FORM_JS = `(function(){var f=document.querySelector('.rq-form');if(!f)return;document.documentElement.classList.add('rq-js');
var show={porch:['porch','event'],party:['party','event'],rentals:['rentals']};
function picked(){var s=f.querySelector('input[name=service]:checked');if(!s)return[];if(s.value!=='multi')return[s.value];return[].slice.call(f.querySelectorAll('input[name=multi]:checked')).map(function(x){return x.value;});}
function echo(){var e=f.querySelector('p[data-echo]');[].slice.call(f.querySelectorAll('.rq-tile,.rq-more')).forEach(function(l){var i=l.querySelector('input');l.classList.toggle('rq-on',!!(i&&i.checked));});
var s=f.querySelector('input[name=service]:checked'),m=s&&s.value==='multi',t=f.querySelector('[data-tiles]');if(t)t.classList.toggle('rq-hide',!!m);if(!e)return;
var lab=function(k){var l=f.querySelector('.rq-service[data-tile='+k+']');return l?l.getAttribute('data-label'):k;};var p=picked();if(!p.length){e.hidden=true;e.textContent='';return;}
e.innerHTML='';var b=document.createElement('b');b.textContent='\u2713 You picked: '+p.map(lab).join(' + ')+'.';e.appendChild(b);if(!m){var l=f.querySelector('.rq-service[data-tile='+p[0]+']');e.appendChild(document.createTextNode(' '+(l?l.getAttribute('data-says'):'')+' Not right? Tap a different picture.'));}e.hidden=false;}
f.addEventListener('click',function(e){if(!e.target.closest||!e.target.closest('[data-one]'))return;var m=f.querySelector('input[name=service][value=multi]');if(m)m.checked=false;sync();var t=f.querySelector('[data-tiles] input');if(t)t.focus();});
function sync(){echo();var p=picked(),on={};p.forEach(function(k){(show[k]||[]).forEach(function(s){on[s]=1;});});var m=f.querySelector('input[name=service][value=multi]');var box=f.querySelector('[data-multi]');if(box)box.hidden=!(m&&m.checked);
['porch','party','event','rentals'].forEach(function(k){var s=f.querySelector('[data-section='+k+']');if(!s)return;s.hidden=!on[k];[].slice.call(s.querySelectorAll('input,textarea')).forEach(function(i){if(i.hasAttribute('required')||i.dataset.req){i.dataset.req=1;i.required=!!on[k];}});});
['contact','id','agree'].forEach(function(k){var s=f.querySelector('[data-section='+k+']');if(s)s.hidden=!p.length;});proj();quote();}
function proj(){var l=f.querySelector('[data-projector]');if(!l)return;var s=f.querySelector('input[name=games][value=inflatable-movie-screen]'),on=!!(s&&s.checked);l.classList.toggle('rq-hide',!on);if(!on){var i=l.querySelector('input');if(i)i.checked=false;}}

f.addEventListener('change',function(e){if(e.target.name==='service'||e.target.name==='multi')sync();if(e.target.name==='games')proj();if(e.target.name==='duration')lens();if(/^(games|duration|rental_date|pickup_when|return_when)$/.test(e.target.name))quote();});
f.addEventListener('input',function(e){if(e.target.name==='rental_date')quote();});
function lens(){var d=f.querySelector('input[name=duration]:checked'),len=d?d.value:'';[].slice.call(f.querySelectorAll('[data-length]')).forEach(function(l){var off=!len||l.getAttribute('data-length')!==len;l.classList.toggle('rq-hide',off);var i=l.querySelector('input');if(off&&i&&i.checked)i.checked=false;});}
var t;function quote(){clearTimeout(t);t=setTimeout(function(){var box=f.querySelector('[data-total]');if(!box||picked().indexOf('rentals')<0)return;var d=f.querySelector('input[name=duration]:checked'),ev=f.querySelector('input[name=rental_date]'),pw=f.querySelector('input[name=pickup_when]:checked'),rw=f.querySelector('input[name=return_when]:checked');
var g=[].slice.call(f.querySelectorAll('input[name=games]:checked')).map(function(x){return x.value;});var q='/api/request/availability?event='+encodeURIComponent(ev&&ev.value||'')+'&pickup_when='+encodeURIComponent(pw?pw.value:'')+'&return_when='+encodeURIComponent(rw?rw.value:'')+'&duration='+encodeURIComponent(d&&d.value||'day')+'&games='+encodeURIComponent(g.join(','));
fetch(q).then(function(r){return r.json();}).then(function(j){if(!j||!j.ok)return;[].slice.call(f.querySelectorAll('[data-game]')).forEach(function(l){var s=l.getAttribute('data-game'),left=j.left?j.left[s]:null,inp=l.querySelector('input'),tag=l.querySelector('[data-left]');var off=left!==null&&left!==undefined&&left<=0&&!inp.checked;l.classList.toggle('rq-off',off);inp.disabled=off;if(tag)tag.textContent=off?'Booked those dates':'';});
box.innerHTML=j.html||'';}).catch(function(){});},250);}
var file=f.querySelector('input[name=id_photo]'),st=f.querySelector('[data-id-status]');
if(file&&window.DataTransfer&&window.HTMLCanvasElement)file.addEventListener('change',function(){var src=file.files&&file.files[0];if(!src||!/^image\\//.test(src.type))return;st.textContent='Getting your photo ready…';var url=URL.createObjectURL(src),img=new Image();
img.onload=function(){var max=1600,w=img.naturalWidth,h=img.naturalHeight,k=Math.min(1,max/Math.max(w,h));var c=document.createElement('canvas');c.width=Math.round(w*k);c.height=Math.round(h*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);
c.toBlob(function(b){if(!b){st.textContent='';return;}var dt=new DataTransfer();dt.items.add(new File([b],'id-photo.jpg',{type:'image/jpeg'}));file.files=dt.files;st.textContent='Photo ready ✓';},'image/jpeg',0.85);};img.onerror=function(){st.textContent='';URL.revokeObjectURL(url);};img.src=url;});
var ins=f.querySelector('input[name=inspo_photos]'),ist=f.querySelector('[data-inspo-status]');
if(ins&&window.DataTransfer&&window.HTMLCanvasElement)ins.addEventListener('change',function(){var src=[].slice.call(ins.files||[]).filter(function(x){return String(x.type||"").indexOf("image/")===0;});if(src.length>${MAX_INSPO}){ist.textContent='Only the first ${MAX_INSPO} photos will be sent.';src=src.slice(0,${MAX_INSPO});}if(!src.length)return;ist.textContent='Getting your photos ready…';var out=[],n=0;
src.forEach(function(s,ix){var url=URL.createObjectURL(s),img=new Image();img.onload=function(){var max=1600,w=img.naturalWidth,h=img.naturalHeight,k=Math.min(1,max/Math.max(w,h));var c=document.createElement('canvas');c.width=Math.round(w*k);c.height=Math.round(h*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);c.toBlob(function(b){out[ix]=b?new File([b],'inspiration-'+(ix+1)+'.jpg',{type:'image/jpeg'}):s;done();},'image/jpeg',0.85);};img.onerror=function(){URL.revokeObjectURL(url);out[ix]=s;done();};img.src=url;});
function done(){n+=1;if(n<src.length)return;var dt=new DataTransfer();out.forEach(function(x){if(x)dt.items.add(x);});ins.files=dt.files;ist.textContent=out.length+(out.length===1?' photo':' photos')+' ready ✓';}});
f.addEventListener('submit',function(e){var bad=null;[].slice.call(f.querySelectorAll('[required]')).forEach(function(i){if(bad)return;var s=i.closest('[data-section]');if(s&&s.hidden)return;if(i.type==='radio'||i.type==='checkbox'){if(i.type==='radio'&&!f.querySelector('input[name='+i.name+']:checked'))bad=i;if(i.type==='checkbox'&&!i.checked)bad=i;}else if(!i.value)bad=i;});
if(picked().indexOf('rentals')>=0&&!f.querySelector('input[name=games]:checked'))bad=bad||f.querySelector('input[name=games]');if(bad){e.preventDefault();var q=bad.closest('.rq-q');if(q){q.classList.add('rq-bad');q.scrollIntoView({block:'center'});}try{bad.focus({preventScroll:true});}catch(x){}return;}
var b=f.querySelector('.rq-submit');
if(f.querySelector('.cf-turnstile')&&!tok()&&!f.hasAttribute('data-waited')){e.preventDefault();f.setAttribute('data-waited','1');if(b){b.disabled=true;b.textContent='Checking…';}var t0=Date.now();(function w(){if(tok()||Date.now()-t0>8000){if(b)b.textContent='Sending…';HTMLFormElement.prototype.submit.call(f);}else setTimeout(w,250);})();return;}
if(b){b.disabled=true;b.textContent='Sending…';}});
function tok(){var t=f.querySelector('input[name="cf-turnstile-response"]');return !!(t&&t.value);}
function biz(){var c=f.querySelector('input[name=audience][value=corporate]');var on=!!(c&&c.checked);[].slice.call(f.querySelectorAll('[data-lobby-q]')).forEach(function(d){d.hidden=!on;if(!on)[].slice.call(d.querySelectorAll('input')).forEach(function(i){i.checked=false;});});}
[].slice.call(f.querySelectorAll('input[name=audience]')).forEach(function(i){i.addEventListener('change',biz);});biz();
lens();sync();
/* Back/Forward (e2e 9 Dec 2026): the browser puts ticked answers back after this script ran, or brings the page back with Send still off and a used robot-check token; show the picked questions again, turn Send back on and get a fresh token. */
var sendText=(f.querySelector('.rq-submit')||{}).textContent;window.addEventListener('pageshow',function(e){biz();lens();sync();proj();var b=f.querySelector('.rq-submit');if(b&&b.disabled){b.disabled=false;b.textContent=sendText;}f.removeAttribute('data-waited');var nav=(window.performance&&performance.getEntriesByType&&performance.getEntriesByType('navigation')[0])||{};if((e.persisted||nav.type==='back_forward')&&f.querySelector('.cf-turnstile'))setTimeout(function(){if(!tok()&&window.turnstile){try{window.turnstile.reset();}catch(x){}}},2500);});
var es=document.getElementById('rq-errors');if(es){try{es.scrollIntoView({block:'start'});}catch(x){es.scrollIntoView();}try{es.focus({preventScroll:true});}catch(x){es.focus();}}})();`;
