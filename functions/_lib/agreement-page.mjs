// What the customer sees at /agree/<code>. The words are the panel's, shipped as written (24 Dec
// 2026); nothing here reads or writes anything. One self-contained page: no script, no outside file,
// works on a 320px phone with scripts off. The free-text invoice note is never shown (it may hold an
// address), and neither is any phone, email, street, room or surname.
import { cancelLines, agreementSections, shownKey, AGREEMENT_VERSION, CONSENT } from './agreement-terms.mjs';
import { pageSteps, restWhen, firstName } from './agreement.mjs';
import { dollars } from './pay-steps.mjs';
import { cashtag } from './pdf.mjs';
import { esc, shortDate } from './util.mjs';
import { prettyTime } from './calendar.mjs';
import { CONTACT } from './prices.mjs';

const CSS = `:root{--bg:#fbf6ee;--card:#fffdf8;--ink:#2a1a28;--muted:#6a5468;--gold:#f2b01e;--gold-ink:#2a1a28;--link:#2f6866;--line:#e6dccd;--warn:#fff1cc}
@media (prefers-color-scheme:dark){:root{--bg:#1c111b;--card:#2a1a28;--ink:#fbf6ee;--muted:#d6c3d2;--link:#9ed0cd;--line:#4a3547;--warn:#4a3a12}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:400 17px/1.5 "Figtree",system-ui,-apple-system,Arial,sans-serif;overflow-wrap:break-word}
main{max-width:34rem;margin:0 auto;padding:18px 16px 40px}
.brand{font-weight:700;letter-spacing:.12em;font-size:.85rem;color:var(--muted);margin:0 0 14px}
h1,h2,h3{font-family:"Fraunces",Georgia,serif;line-height:1.25}
h1{font-size:1.6rem;margin:0 0 6px}
h2{font-size:.95rem;letter-spacing:.08em;text-transform:uppercase;margin:26px 0 8px}
h3{font-size:1.02rem;margin:12px 0 2px}
p{margin:0 0 8px}
a{color:var(--link)}
.when{font-weight:700;font-size:1.1rem;margin:14px 0 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
ul,ol{list-style:none;margin:0;padding:0}
li{display:flex;justify-content:space-between;gap:12px;align-items:baseline;padding:6px 0}
li b,.total b{white-space:nowrap}
li span{min-width:0}
li small{display:block;color:var(--muted)}
.total{display:flex;justify-content:space-between;gap:12px;border-top:2px solid var(--line);padding-top:8px;margin:4px 0 0;font-weight:700}
.num{font-weight:700;margin-right:8px}
.plans dt{font-weight:700;margin-top:8px}
.plans dd{margin:0}
.plans{margin:0}
.note{background:var(--warn);border-radius:12px;padding:12px 14px;margin:0 0 16px;font-weight:600}
label{display:block;font-weight:700;margin:24px 0 6px}
input[type=text]{width:100%;min-height:52px;font:inherit;font-size:1.1rem;padding:10px 12px;border:2px solid var(--muted);border-radius:10px;background:var(--card);color:var(--ink)}
input[type=file]{display:block;width:100%;max-width:100%;min-height:44px;font:inherit;margin:6px 0}
input[aria-invalid=true]{border-color:#c0392b}
.btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:56px;border:0;border-radius:12px;background:var(--gold);color:var(--gold-ink);font:700 1.15rem "Figtree",system-ui,Arial,sans-serif;text-decoration:none;margin:10px 0;cursor:pointer;padding:8px 12px;text-align:center}
.tap{display:inline-block;min-height:44px;padding:10px 0;font-weight:700}
.pay{font-size:1.25rem;font-weight:700}
.err{color:#c0392b;font-weight:700}
@media (prefers-color-scheme:dark){.err{color:#ffb4a8}}`;

const textUs = (words = 'Text us &gt;') => `<a class="tap" href="${esc(CONTACT.smsHref || '')}">${words}</a>`;

function shell(body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>Your Porch &amp; Party invoice</title><meta property="og:title" content="Your Porch &amp; Party invoice"><style>${CSS}</style></head><body><main><p class="brand">PORCH &amp; PARTY 901</p>${body}</main></body></html>`;
}

// Void, turned off, switched off, wrong or old link: one identical page for all of them.
export const closedPage = () => shell(`<h1>This link is not open.</h1><p>Text us and we will help.</p><p>${textUs()}</p>`);
export const failedPage = () => shell(`<h1>That did not go through, so nothing is agreed yet.</h1><p>Please tap I agree again, or text us.</p><p><a class="tap" href="">Try again</a></p><p>${textUs()}</p>`);
export const unreadPage = () => shell(`<h1>We could not open this just now.</h1><p>Please try again in a few minutes, or text us.</p><p>${textUs()}</p>`);
export const slowPage = () => shell(`<h1>Too many tries.</h1><p>Please wait an hour, or text us.</p><p>${textUs()}</p>`);

const SETUP_PAGES = [['porch', '/services/porch-decorating'], ['party', '/services/party-decor-memphis']];
function setupsHref(d) {
  const services = (d.request && d.request.services) || [];
  if (services.includes('porch')) return SETUP_PAGES[0][1];
  if (d.facts.indoor) return '/services/hotel-room-decor-memphis';
  if (d.facts.rental) return '/rentals/';
  if (services.includes('party')) return SETUP_PAGES[1][1];
  return '/services/';
}

const clock = (t) => (/^\d{2}:\d{2}$/.test(String(t || '')) ? prettyTime(t) : '');

function whenBlock(f) {
  const out = [];
  if (f.date) out.push(`<p class="when">${esc(shortDate(f.date))}</p>`);
  if (f.rental) {
    if (clock(f.pickupTime)) out.push(`<p>Pick up at ${esc(clock(f.pickupTime))}</p>`);
    if (f.returnDate) out.push(`<p>Return by ${esc(shortDate(f.returnDate))}${clock(f.returnTime) ? `, ${esc(clock(f.returnTime))}` : ''}</p>`);
    if (f.pickupPlace) out.push(`<p>Place: ${esc(f.pickupPlace)}</p>`);
    return out.join('');
  }
  if (clock(f.readyBy)) out.push(`<p>Ready by ${esc(clock(f.readyBy))}${clock(f.start) ? ` (setup starts about ${esc(clock(f.start))})` : ''}</p>`);
  else if (clock(f.start)) out.push(`<p>Setup starts about ${esc(clock(f.start))}</p>`);
  if (f.place) out.push(`<p>Place: ${esc(f.place)}</p>`);
  return out.join('');
}

function whatYouGet(d) {
  const rows = d.lines.map((l) => `<li><span>${Number(l.qty) > 1 ? `${esc(l.qty)} &times; ` : ''}${esc(l.description)}${l.note ? `<small>${esc(l.note)}</small>` : ''}</span> <b>${dollars(Number(l.qty) * Number(l.unit_cents))}</b></li>`).join('');
  return `<h2>What you get</h2><div class="card"><ul>${rows}</ul><p class="total"><span>Total</span> <b>${dollars(d.facts.total)}</b></p></div><p><a class="tap" href="${setupsHref(d)}">See our real setups &gt;</a></p>`;
}

const howYouPay = (f) => `<h2>How you pay</h2><div class="card"><ol>${pageSteps(f).map((s, i) => `<li><span><span class="num">${i + 1}</span>${esc(s.label)}</span> <b>${dollars(s.cents)}</b></li>`).join('')}</ol></div>`;

const greet = (d, words) => `Hi${firstName(d.invoice) ? ` ${esc(firstName(d.invoice))}` : ''}, ${words}`;

// The day she saved the change, only when that was after they agreed.
function updatedDay(d) {
  const at = Date.parse(`${String(d.invoice.edited_at || '').replace(' ', 'T')}Z`);
  if (!d.latest || !(at > Date.parse(d.latest.agreed_at))) return '';
  return shortDate(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(at)));
}

export function signPage(d, { code, notice = '', now = Date.now() } = {}) {
  const f = d.facts;
  const banner = [];
  if (notice === 'failed') banner.push('<p class="note" role="alert">That did not go through, so nothing is agreed yet. Please tap I agree again, or text us.</p>');
  // The cut-off passed or the wording changed while the page was open: the invoice itself did not.
  if (notice === 'reread') banner.push('<p class="note" role="status">This page changed while you had it open, so your tap was not saved. Please read it again and tap I agree.</p>');
  if (d.latest) {
    const day = updatedDay(d);
    banner.push(`<p class="note" role="status">We updated your invoice${day ? ` on ${esc(day)}` : ''}. Please read it and agree again. Your earlier copy is still here: <a href="/agree/${esc(code)}?copy=pdf">Save my earlier copy</a>.</p>`);
  } else if (notice === 'changed') {
    banner.push('<p class="note" role="status">Your invoice was just updated. Here is the new one. Please read it and tap I agree.</p>');
  }
  const bad = notice === 'name';
  const sections = agreementSections(f, { version: AGREEMENT_VERSION, at: now }).map((s) => `<h3>${esc(s.title)}</h3><p>${esc(s.text)}</p>`).join('');
  return shell(`${banner.join('')}
<h1>${greet(d, 'here is your invoice.')}</h1><p>Read it, type your name, tap I agree.</p>
${whenBlock(f)}${whatYouGet(d)}${howYouPay(f)}
<h2>If plans change</h2><dl class="plans">${cancelLines(f, now).map(([k, v]) => `${k ? `<dt>${esc(k)}</dt>` : ''}<dd>${esc(v)}</dd>`).join('')}</dl>
<h2>The agreement</h2><div class="card">${sections}</div>
<form method="post" action="/agree/${esc(code)}">
<input type="hidden" name="action" value="agree"><input type="hidden" name="f" value="${esc(shownKey(d.fingerprint, f.cutoff, now))}">
<label for="name">Your full name</label>
<input type="text" id="name" name="name" autocomplete="name" required minlength="2" maxlength="100"${bad ? ' aria-invalid="true" aria-describedby="name-error"' : ''}>
${bad ? '<p class="err" id="name-error" role="alert">Please type your full name, then tap I agree.</p>' : ''}
<p>${esc(CONSENT[AGREEMENT_VERSION])}</p>
<button class="btn" type="submit">I agree</button></form>
<p>Something not right? Text us before you agree and we will fix it.</p><p>${textUs()}</p>`);
}

export function contractPage(d) {
  return shell(`<h1>${greet(d, 'here is your invoice.')}</h1>
<p class="note">This job has its own contract. We will send it to you to sign. Here is your invoice to look over.</p>
${whenBlock(d.facts)}${whatYouGet(d)}${howYouPay(d.facts)}<p>${textUs()}</p>`);
}

// pay: pay-steps.mjs payStepsOf with what has come in.
function payBlock(d, pay, settings) {
  if (pay.paidInFull) return '<p class="pay">Paid in full. Thank you.</p>';
  const owed = pay.stillOwed;
  const out = [];
  if (pay.paid < pay.now) {
    const all = pay.now >= pay.total;
    out.push(`<p class="pay">${all ? 'PAY NOW' : 'PAY YOUR DEPOSIT'}: ${dollars(pay.now - pay.paid)}</p>`);
  } else if (pay.now <= 0 && pay.paid <= 0) {
    out.push(`<p class="pay">Nothing to pay today. ${dollars(owed)} is due ${esc(restWhen(d.facts))}.</p>`);
  } else {
    out.push(`<p class="pay">STILL TO PAY: ${dollars(owed)}, ${esc(restWhen(d.facts))}</p>`);
  }
  const tag = cashtag(settings.cashapp);
  if (settings.zelle) out.push(`<p>Zelle: <b>${esc(settings.zelle)}</b></p>`);
  if (tag) out.push(`<p>Cash App: <b>${esc(tag)}</b></p><p><a class="tap" href="${esc(`https://cash.app/${tag}`)}" rel="noreferrer noopener">Open Cash App &gt;</a></p>`);
  if (!settings.zelle && !tag) out.push('<p>Payment details coming. We will follow up with how to pay.</p>');
  out.push(`<p>Put <b>${esc(d.invoice.number)}</b> in the note.</p>`);
  if (pay.paid < pay.now) out.push(`<p>Your date is held when your ${pay.now >= pay.total ? 'payment' : 'deposit'} arrives.</p>`);
  return out.join('');
}

export function agreedPage(d, { code, pay, settings, when, ask = false, mailed = false, idNote = '' }) {
  const name = firstName(d.invoice);
  const id = [];
  if (idNote === 'ok') id.push('<p class="note" role="status">Got it. Your photo is stored privately.</p>');
  if (idNote === 'no') id.push('<p class="note" role="alert">That photo did not go through. Try again, or text us.</p>');
  if (ask) {
    id.push(`<h2>Add your photo ID</h2><p>It lets us confirm who we are working with. Only Porch &amp; Party sees it. It goes to private storage, never shows on this page, and is deleted 90 days after your job is done and paid, or cancelled. If a payment, return or problem is still open, we may keep it until that is settled.</p>
<form method="post" action="/agree/${esc(code)}" enctype="multipart/form-data"><input type="hidden" name="action" value="id">
<label for="id_photo">Your photo</label><input type="file" id="id_photo" name="id_photo" accept="image/jpeg,image/png" required>
<button class="btn" type="submit">Add a photo</button></form>`);
  }
  return shell(`<h1>Thank you${name ? `, ${esc(name)}` : ''}.</h1><p>You agreed on ${esc(when)}.</p>
<div class="card">${payBlock(d, pay, settings)}</div>
<h2>Save your copy</h2><a class="btn" href="/agree/${esc(code)}?copy=pdf">Save my copy (PDF)</a>${mailed ? '<p>We emailed you a copy too.</p>' : ''}
${id.join('')}<p>${textUs()}</p>`);
}
