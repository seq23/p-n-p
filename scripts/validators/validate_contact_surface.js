#!/usr/bin/env node
'use strict';
/**
 * Asserts the direct-contact surface on every published page (owner-approved
 * 2026-10-10; see scripts/lib/contact_surface.js for why it exists):
 *
 *   - every page: footer carries the tel: link and the Google Business Profile
 *     link; every page with a site header carries the header call link;
 *   - every page: the footer links the primary route; the header never does
 *     (owner ruling 2026-10-13);
 *   - every LocalBusiness JSON-LD node, nested ones included: telephone,
 *     hasMap = the GBP link, sameAs containing the GBP link;
 *   - contact.html: tel:, sms: and the GBP link in the page body;
 *   - index.html and contact.html link every page in data/ops/priority_pages.json,
 *     and each of those pages exists and carries the tel: link;
 *   - the data itself: the GBP link is the decimal cid of the listing's Maps
 *     feature id, and tel:/sms: carry the same digits as the telephone.
 *   - contact.html: the renter-safety line (owner-approved 2026-10-14, text in
 *     services.json renterSafety) sits right after the quote-form note;
 *   - the takedown add-on (owner-approved 2026-10-14, $75, services.json
 *     addOns.takedown): every page and llms file that quotes porch or event
 *     decor takedown quotes the priced line, the FAQ data carries it, no page
 *     keeps the unpriced "available for an additional fee" wording, and the
 *     rentals page never offers it (rentals have no takedown; the renter returns them).
 *
 *   - owner rulings 2026-10-15 / 2026-10-18 / 2026-10-21: every page's header Book online (was Request a Quote) links
 *     services.json quoteUrl (/request, the site's own form, same tab), never /contact;
 *     no quote CTA on any page links /contact (it is linked only as "Contact");
 *     contact.html keeps its own form button.
 *
 * Hard-fails on zero pages or zero LocalBusiness nodes, so it cannot pass by
 * having checked nothing. Repair: npm run contact:install.
 */
const fs = require('fs');
const path = require('path');
const { CONTACT: C, MARK, PRIORITY_PAGES, BUSINESS_TYPES, PRIMARY_ROUTE } = require('../lib/contact_surface');
const { publishedPages } = require('../install_contact_surface');
const QUOTE_URL = require('../../data/offers/services.json').quoteUrl;

const ROOT = path.resolve(__dirname, '../..');
const FEATURE_ID = '0x13f19dc04f9ce33a';
const errors = [];
const fail = (m) => errors.push(m);

const digits = (s) => String(s).replace(/\D/g, '');
const expectedGbp = `https://www.google.com/maps?cid=${BigInt(FEATURE_ID).toString()}`;
if (C.googleBusinessProfileUrl !== expectedGbp) fail(`services.json contact.googleBusinessProfileUrl is ${C.googleBusinessProfileUrl}, expected ${expectedGbp} (cid of Maps feature ${FEATURE_ID})`);
if (digits(C.telephone) !== '19013551518') fail(`services.json contact.telephone ${C.telephone} is not +1-901-355-1518`);
for (const k of ['telHref', 'smsHref']) if (digits(C[k]) !== digits(C.telephone)) fail(`services.json contact.${k} ${C[k]} does not match telephone ${C.telephone}`);

const TEL = `href="${C.telHref}"`;
const SMS = `href="${C.smsHref}"`;
const GBP = `href="${C.googleBusinessProfileUrl}"`;

const pages = publishedPages();
if (!pages.length) fail('found 0 published pages');
let lbNodes = 0;
// A service page's header Book buttons open the form with that service chosen (23 Dec 2026).
// Written out here, not read from site_chrome: the check must not agree with a wrong rule.
const serviceFor = (rel) => (/^services\/(?!index\.html$)[^/]+\.html$/.test(rel) ? (/porch|front-door/.test(rel) ? 'porch' : 'party') : '');
const servicesSeen = { porch: 0, party: 0 };

function walk(node, rel) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, rel));
  if (!node || typeof node !== 'object') return;
  if ([].concat(node['@type'] || []).includes('LocalBusiness')) {
    lbNodes += 1;
    if (node.telephone !== C.telephone) fail(`${rel}: LocalBusiness telephone is ${JSON.stringify(node.telephone)}`);
    if (node.hasMap !== C.googleBusinessProfileUrl) fail(`${rel}: LocalBusiness hasMap is ${JSON.stringify(node.hasMap)}`);
    if (![].concat(node.sameAs || []).includes(C.googleBusinessProfileUrl)) fail(`${rel}: LocalBusiness sameAs lacks the Google listing`);
    for (const t of BUSINESS_TYPES) if (![].concat(node.additionalType || []).includes(t)) fail(`${rel}: LocalBusiness additionalType lacks ${t}`);
  }
  Object.values(node).forEach((v) => walk(v, rel));
}

for (const rel of pages) {
  const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const footer = html.slice(html.indexOf('<footer'));
  if (html.indexOf('<footer') < 0 || !footer.includes(MARK.footer) || !footer.includes(TEL) || !footer.includes(GBP)) fail(`${rel}: footer lacks the tel: link or the Google listing link`);
  const header = (html.match(/<header[\s\S]*?<\/header>/) || [''])[0];
  if (header && !(header.includes(MARK.header) && header.includes(TEL))) fail(`${rel}: header lacks the call/text link`);
  const routeHref = `href="${PRIMARY_ROUTE.href}"`;
  const siteNav = (html.match(/<nav\b[^>]*class="site-nav[^"]*"[^>]*>[\s\S]*?<\/nav>/) || [''])[0];
  // Owner ruling 2026-10-13: the planner page is a footer link, never a header
  // nav item; the whole header (desktop row and mobile panel) must not carry it.
  if (header && (header.includes(routeHref) || header.includes('data-nav-link="primary-route"'))) fail(`${rel}: header still links ${PRIMARY_ROUTE.href} (Party Planning was removed from the nav 2026-10-13)`);
  if (header && !siteNav) fail(`${rel}: header has no primary site-nav`);
  if (!(footer.includes(MARK.footerRoute) && footer.includes(routeHref))) fail(`${rel}: footer lacks the ${PRIMARY_ROUTE.footerLabel} link`);
  // Quote CTAs open the form directly (owner ruling 2026-10-15).
  if (header) {
    // The phone-row button carries "Book<span class=\"pnp-book-rest\"> online</span>" with
    // aria-label="Book online" (24 Nov 2026: it reads "Book" under 400 px), so the words are read
    // with their tags stripped; the phone-row one must keep its spoken name "Book online".
    const quotes = [...header.matchAll(/<a\b([^>]*)>((?:(?!<\/a>)[\s\S])*)<\/a>/g)].filter((m) => m[2].replace(/<[^>]+>/g, '') === 'Book online');
    const q = quotes.map((m) => m[1]);
    const phone = quotes.filter((m) => /\bclass="pnp-book-m"/.test(m[1]));
    if (phone.length !== 1 || !/\baria-label="Book online"/.test(phone[0][1])) fail(`${rel}: header phone-row Book button is missing or has no aria-label "Book online"`);
    if (QUOTE_URL !== '/request') fail(`services.json quoteUrl is ${QUOTE_URL}, expected /request (owner ruling 2026-10-18)`);
    const service = serviceFor(rel);
    const bookHref = service ? `${QUOTE_URL}?service=${service}#request-form` : QUOTE_URL;
    if (q.length !== 3 || !q.every((a) => a.includes(`href="${bookHref}"`) && !a.includes('target="_blank"'))) fail(`${rel}: header Book online (desktop + phone row + menu, ${q.length} found) does not open ${bookHref} in the same tab`);
    const chosen = (/<body\b[^>]*?\sdata-service="([^"]*)"/.exec(html) || [, ''])[1];
    if (chosen !== service) fail(`${rel}: <body> data-service is "${chosen}", expected "${service}" (brand.css keys the phone first screen on it)`);
    if (service) servicesSeen[service] += 1;
  }
  for (const m of html.matchAll(/<a\b[^>]*href="\/contact(?:\.html)?"[^>]*>([\s\S]*?)<\/a>/g)) {
    if (m[1].replace(/<[^>]+>/g, '').trim() !== 'Contact') fail(`${rel}: quote CTA "${m[1].replace(/<[^>]+>/g, '').trim()}" links /contact instead of ${QUOTE_URL}`);
  }
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { walk(JSON.parse(m[1]), rel); } catch (e) { fail(`${rel}: unparseable JSON-LD (${e.message})`); }
  }
}
if (!lbNodes) fail('found 0 LocalBusiness JSON-LD nodes');
if (!servicesSeen.porch || !servicesSeen.party) fail(`header Book check saw ${servicesSeen.porch} porch and ${servicesSeen.party} party service pages; it must see both`);

const read = (rel) => (fs.existsSync(path.join(ROOT, rel)) ? fs.readFileSync(path.join(ROOT, rel), 'utf8') : '');
const contact = read('contact.html');
const main = contact.slice(contact.indexOf('<main'), contact.indexOf('</main>'));
for (const [what, needle] of [['tel:', TEL], ['sms:', SMS], ['Google listing', GBP]]) if (!main.includes(needle)) fail(`contact.html: page body lacks the ${what} link`);

if (!PRIORITY_PAGES.length) fail('data/ops/priority_pages.json lists 0 pages');
for (const p of PRIORITY_PAGES) {
  for (const from of ['index.html', 'contact.html']) if (!read(from).includes(`href="${p.href}"`)) fail(`${from}: no link to priority page ${p.href}`);
  const html = read(`${p.href.replace(/^\//, '').replace(/#.*$/, '')}.html`);
  // A priority question folded into a hub (26 Oct 2026) must land on its own question there.
  const frag = p.href.includes('#') ? p.href.split('#')[1] : null;
  if (frag && html && !html.includes(`id="${frag}"`)) fail(`priority page ${p.href}: the hub has no id="${frag}" to land on`);
  if (!html) fail(`priority page ${p.href} has no published file`);
  else if (!html.includes(TEL)) fail(`priority page ${p.href} lacks the tel: link`);
}

// Renter-safety line on contact.html, next to the quote form.
const offers = require(path.join(ROOT, 'data/offers/services.json'));
const SAFE = (offers.renterSafety || {}).line || '';
// Owner ruling 2026-10-15: the photo ID stays required; the social media link is
// optional and described only on the form itself - the site never mentions it.
const SAFE_LEAD = 'We ask every renter for a government photo ID.';
if (!SAFE.startsWith(SAFE_LEAD) || /social/i.test(SAFE)) fail(`services.json renterSafety.line does not start "${SAFE_LEAD}"`);
for (const rel of ['contact.html', 'rentals/index.html', 'llms.txt', 'llms-services.txt', 'llms-full.txt']) {
  const t = read(rel);
  if (!t.includes(SAFE_LEAD)) fail(`${rel} lacks the renter-safety line "${SAFE_LEAD}"`);
  if (/social media/i.test(t)) fail(`${rel} mentions a social media link (owner ruling 2026-10-15: only the form itself asks for it)`);
}
{
  const c = read('contact.html') || '';
  const at = c.indexOf(`<p class="muted" ${MARK.safety}>${SAFE}</p>`);
  // The page body's form button: the header Request a Quote also links the form.
  const form = c.indexOf('<main') < 0 ? -1 : c.indexOf(`href="${QUOTE_URL}"`, c.indexOf('<main'));
  if (at < 0) fail('contact.html lacks the renter-safety line from services.json renterSafety');
  else if (form < 0 || at < form || at - form > 600) fail('contact.html renter-safety line is not next to the quote form link');
}

// Takedown add-on: one price, one line, everywhere it is quoted.
const TD = (offers.addOns || {}).takedown || {};
const TD_PRICE = 75; // owner-approved 2026-10-14 (corrected from $95 the same day); change with services.json, never alone
if (TD.fromPrice !== TD_PRICE || TD.line !== `Takedown is $${TD_PRICE}, quoted with your setup.`) fail(`services.json addOns.takedown is not the owner-approved $${TD_PRICE} line`);
if (JSON.stringify(TD.appliesTo) !== JSON.stringify(['porch', 'celebration'])) fail('services.json addOns.takedown.appliesTo is not porch + celebration (rentals have no takedown)');
if (offers.services.porch.notes[0] !== TD.line) fail('services.json porch notes[0] is not the takedown line');
const faqTd = require(path.join(ROOT, 'data/faqs/faqs.json')).find((q) => /take-?down/i.test(q.question));
if (!faqTd || !faqTd.answer.includes(TD.line)) fail('data/faqs/faqs.json takedown answer does not quote the takedown line');
const TD_PAGES = ['pricing.html', 'how-it-works.html', 'contact.html', 'index.html', 'terms-and-conditions.html', 'services/index.html',
  'services/porch-decorating.html', 'services/fall-porch-decorating.html',
  'services/small-porch-decorating.html', 'services/front-door-styling.html',
  'llms.txt', 'llms-full.txt', 'llms-services.txt', 'llms-answers.txt'];
const TD_QUOTE = new RegExp(`(Takedown starts at|takedown, from|takedown for seasonal porch installs and event decor starts at) \\$${TD_PRICE}\\+`);
for (const rel of TD_PAGES) {
  const t = read(rel);
  if (!t) { fail(`${rel} is missing`); continue; }
  if (!TD_QUOTE.test(t)) fail(`${rel} does not quote takedown from $${TD_PRICE}`);
}
// The Christmas page says January takedown is included instead (owner, 16 Nov 2026: Christmas decor
// is ours and reused; data/offers/porch_packages.json christmas customLine).
for (const rel of ['services/christmas-porch-decorating.html']) {
  const t = read(rel) || '';
  if (!/January takedown is included/.test(t)) fail(`${rel} does not say January takedown is included`);
  if (TD_QUOTE.test(t)) fail(`${rel} still quotes Christmas takedown from $${TD_PRICE}`);
}
// No $75 takedown line in a Christmas block without the Christmas line beside it, and the Christmas
// line said once per block (owner, 16 Nov 2026: January takedown is included in every Christmas
// package). A block is the smallest panel, card, FAQ item, list item group or <details> around the
// line (else its <section>), a FAQPage Question node, or one line of an llms*.txt file.
if (!/January takedown is included/.test(TD.christmasLine || '')) fail('services.json addOns.takedown.christmasLine does not say January takedown is included');
const TD_ANY = new RegExp(`(Takedown is|takedown,|Optional takedown,) \\$${TD_PRICE}\\b`, 'g');
const BLOCK_RES = [/<details\b[\s\S]*?<\/details>/g, /<article\b[\s\S]*?<\/article>/g, /<div class="(?:info-panel|pricing-card|faq-item|card-body)[^"]*">[\s\S]*?<\/div>/g, /<section\b[\s\S]*?<\/section>/g, /\{"@type":"Question"[\s\S]*?\}\}/g];
function blockAt(src, at) {
  let best = null;
  for (const re of BLOCK_RES) for (const m of src.matchAll(re)) if (m.index <= at && at < m.index + m[0].length && (!best || m[0].length < best.length)) best = m[0];
  return best;
}
const sectionsOf = (src, rel) => (rel.endsWith('.txt') ? src.split('\n') : [...new Set([...src.matchAll(TD_ANY)].map((m) => blockAt(src, m.index)).filter(Boolean))]);
// A block offers porches for the holiday season when it names the porch service, links a porch
// page, or names a porch season, what it covers or its package grid, all read from the data
// (services.json porch, porch_packages.json seasons, pages and tiers), not a hand-kept word list.
const PORCH_PK = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/offers/porch_packages.json'), 'utf8'));
const stem = (w) => w.toLowerCase().replace(/s$/, '');
const PORCH_TERMS = [...new Set([
  // the porch service by its name and by its key in services.json ("porch and event decor")
  offers.services.porch.name, ...Object.keys(offers.services).filter((k) => offers.addOns.takedown.appliesTo.includes(k) && offers.services[k].packages),
  ...PORCH_PK.seasons.flatMap((x) => [x.name, x.short, x.rangeNoun, ...x.covers.split(/[^A-Za-z]+/).filter((w) => w.length > 4)]),
  ...PORCH_PK.tierOrder.map((k) => `${PORCH_PK.tiers[k].name} package`),
].map(stem))];
const PORCH_HREFS = PORCH_PK.pages.map((rel) => `href="/${rel.replace(/\.html$/, '')}"`);
// The brand ("Porch & Party", config/entity.json) is not a porch offer, so it is taken out first.
const BRAND = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/entity.json'), 'utf8')).name.toLowerCase();
const PORCH_PAGES = new Set(PORCH_PK.pages);
const offersPorches = (block, rel = '') => {
  if (PORCH_PAGES.has(rel)) return true; // every takedown block on a porch package page is about porches
  const t = block.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').toLowerCase().split(BRAND).join(' ');
  return PORCH_TERMS.some((w) => new RegExp(`(?<![-/\\w])${w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`).test(t)) || PORCH_HREFS.some((h) => block.includes(h));
};
function christmasTakedownErrors(src, rel) {
  const bad = [];
  const said = TD.christmasLine.replace(/\.$/, '');
  for (const sec of sectionsOf(src, rel)) {
    if (sec.split(said).length > 2) bad.push(`the Christmas takedown line twice: ${sec.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)}`);
    if (!offersPorches(sec.split(said).join(''), rel)) continue;
    for (const m of sec.matchAll(TD_ANY)) if (!sec.slice(m.index, m.index + 300).includes(said)) bad.push(sec.slice(Math.max(0, m.index - 80), m.index + 60).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  }
  return bad;
}
let xmasTdSections = 0;
// Terms and conditions are legal copy, changed only with the owner (her ruling on legal work).
for (const rel of [...pages, 'llms.txt', 'llms-full.txt', 'llms-services.txt', 'llms-answers.txt'].filter((r) => r !== 'terms-and-conditions.html')) {
  const t = read(rel);
  if (!t) continue;
  xmasTdSections += sectionsOf(t, rel).filter((x) => offersPorches(x, rel) && TD_ANY.test(x)).length; TD_ANY.lastIndex = 0;
  for (const b of christmasTakedownErrors(t, rel)) fail(`${rel}: a Christmas section quotes takedown from $${TD_PRICE} without "${TD.christmasLine}": "${b}"`);
}
if (xmasTdSections < 3) fail(`Rule 0: only ${xmasTdSections} Christmas sections with a takedown line were read`);
{
  const before = errors.length;
  const caught = christmasTakedownErrors('<section><p>Custom porch installs for fall, Halloween, Christmas. Starting at $600+. Takedown is $75, quoted with your setup.</p></section>', 'probe.html').length > 0
    && christmasTakedownErrors('- Christmas porches. Takedown is $75, quoted with your setup.', 'probe.txt').length > 0
    && christmasTakedownErrors(`<section><p>Christmas porches. Takedown is $75, quoted with your setup. ${TD.christmasLine}</p></section>`, 'probe.html').length === 0
    && christmasTakedownErrors(`<section><details><p>Christmas porches.</p></details><details><p>Party decor. Takedown is $75, quoted with your setup.</p></details></section>`, 'probe.html').length === 0
    && christmasTakedownErrors(`<section><p>Christmas. Takedown is $75, quoted with your setup. ${TD.christmasLine}</p><p>${TD.christmasLine}</p></section>`, 'probe.html').length > 0
    && christmasTakedownErrors('<div class="info-panel"><h2>What is included in the setup?</h2><ul><li>Front-entry visual styling</li><li>Optional takedown, $75, quoted with your setup</li></ul></div>', PORCH_PK.pages[0]).length > 0
    && christmasTakedownErrors('<section><details><p>Party decor from Porch &amp; Party. Takedown is $75, quoted with your setup.</p></details></section>', 'probe.html').length === 0
    && christmasTakedownErrors('<div class="faq-item"><h3>Do you offer take-down for seasonal porch decorating?</h3><p>Yes. Takedown is $75, quoted with your setup.</p></div>', 'probe.html').length > 0
    && christmasTakedownErrors(`<div class="info-panel"><h3>Materials and add-ons</h3><p class="muted">Takedown is $75, quoted with your setup. It applies to ${offers.services.porch.name} and ${offers.services.celebration.name}.</p></div>`, 'probe.html').length > 0;
  errors.length = before;
  if (!caught) fail('self-test: the Christmas takedown check passed a Christmas section with the $75 line alone, or failed a fixed one');
}
for (const rel of ['pricing.html', 'how-it-works.html']) if (!(read(rel) || '').includes(TD.line)) fail(`${rel} lacks the exact takedown line`);
const UNPRICED = /take-?down (service )?(is )?available for an additional fee|take-?down when quoted separately|take-?down for seasonal porch installs is available/i;
let tdScanned = 0;
for (const rel of [...pages, 'llms.txt', 'llms-full.txt', 'llms-services.txt', 'llms-answers.txt']) {
  const t = read(rel);
  if (!t) continue;
  tdScanned += 1;
  if (UNPRICED.test(t)) fail(`${rel} still quotes takedown without the $${TD_PRICE} price`);
}
if (!tdScanned) fail('takedown scan read 0 files');
// The takedown price is a flat $75 (owner, 8 Nov and 21 Dec 2026): never "$75+", "from $75" or
// "starts at $75". Read sentence by sentence; "$75 travel" is the travel fee.
function takedownPrices(src) {
  const text = src.replace(/<meta\b[^>]*\bcontent="([^"]*)"[^>]*>/gi, '\n$1\n')
    .replace(/<\/?(?:p|li|h\d|div|section|td|th|tr|ul|ol|details|summary|br|title|a)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/"\s*[,}\]]/g, '\n');
  const out = { read: 0, bad: [] };
  for (const s of text.split(/\n|(?<=[.!?])\s+(?=[A-Z])/)) {
    if (!/take-?down|taken down|take (?:it|them|everything) down/i.test(s)) continue;
    for (const m of s.matchAll(new RegExp(`\\$${TD_PRICE}(?!\\d|,\\d)(?!\\+? travel)`, 'g'))) {
      out.read += 1;
      const starting = /(?:starts? at|starting at|starting from|from) $/i.test(s.slice(0, m.index))
        || /^(?:\+| and up| or more)/i.test(s.slice(m.index + m[0].length));
      if (starting) out.bad.push(s.replace(/\s+/g, ' ').trim().slice(0, 160));
    }
  }
  return out;
}
{
  const wrong = ['<p>Takedown is $75+.</p>', '<li>Optional takedown, from $75</li>', '<p>Takedown starts at $75, quoted with your setup.</p>',
    '<p>Takedown is optional, starting at $75 for a hotel room.</p>', '<meta name="description" content="Takedown is $75 and up.">',
    '{"text":"For a hotel room takedown is optional: from $75+."}'];
  const right = ['<p>Takedown is $75, quoted with your setup.</p>', '<li>Optional takedown, $75</li>', '<label>Yes, take it down ($75)</label>',
    '<p>Takedown is optional: $75 for a hotel room.</p>', '<p>Packages start at $450+, with optional takedown for $75.</p>'];
  const missed = wrong.filter((p) => !takedownPrices(p).bad.length);
  const refused = right.filter((p) => takedownPrices(p).bad.length);
  if (missed.length || refused.length) fail(`self-test: takedown price wording check passed ${JSON.stringify(missed)} or refused ${JSON.stringify(refused)}`);
}
// Pages, llms files, and the sources that reach a person without being a page.
const TD_SOURCES = ['data/offers/services.json', 'data/offers/porch_packages.json', 'functions/_lib/assets/walkthrough-checklist.html.txt', 'docs/listings/facebook-marketplace.md'];
let tdPricesRead = 0;
for (const rel of [...pages, 'llms.txt', 'llms-full.txt', 'llms-services.txt', 'llms-answers.txt', ...TD_SOURCES]) {
  const found = takedownPrices(read(rel) || '');
  if (TD_SOURCES.includes(rel) && !found.read) fail(`${rel}: takedown price wording check read no price there`);
  tdPricesRead += found.read;
  for (const b of found.bad) fail(`${rel}: takedown is a flat $${TD_PRICE}, not "${b}"`);
}
if (tdPricesRead < 10) fail(`takedown price wording check read only ${tdPricesRead} prices`);
if (/takedown (starts|is \$|is optional)|optional takedown/i.test(read('rentals/index.html') || '')) fail('rentals/index.html offers the takedown add-on; rentals have no takedown, the renter returns them');

if (!read(`${PRIMARY_ROUTE.href.replace(/^\//, '')}.html`)) fail(`primary route ${PRIMARY_ROUTE.href} has no published file`);
if (errors.length) {
  console.error(`contact-surface: FAIL (${errors.length})`);
  errors.slice(0, 25).forEach((e) => console.error(`  - ${e}`));
  console.error('  repair: npm run contact:install');
  process.exit(1);
}
console.log(`contact-surface: OK - ${pages.length} pages carry tel: + Google listing + the ${PRIMARY_ROUTE.href} footer link (absent from every header); ${lbNodes} LocalBusiness nodes carry telephone/hasMap/sameAs/additionalType; ${PRIORITY_PAGES.length} priority pages linked from home and contact; renter-safety line on contact; takedown $${TD_PRICE} quoted on ${TD_PAGES.length} surfaces, unpriced wording absent from ${tdScanned} files`);
