#!/usr/bin/env node
/**
 * The calm home page (owner, 21 Dec 2026: "it looks a bit too cluttered ... it feels jumbled").
 * Reads the BUILT index.html and fails when the first screen goes back to clutter or when the
 * search shape it must keep (the Memphis words, the definition, the FAQ, the schema, every internal
 * link of the sections that were merged) is lost.
 *
 *   FIRST SCREEN: one <h1> (the brand line), one sentence, a list of exactly three links each with its
 *     price ("from $600+", "from $450+", "$40 a game"), ONE marigold button (the Book online button) and
 *     one quiet "Price my porch" link; none of the retired clutter (second price row, "Want a price
 *     first?" row, brand line, long subtle paragraph, secondary button, "Quick Answer", "Who This Is
 *     For", the Starting Pricing grid).
 *   FOOT: the published/updated date line sits beside the byline, not under the headline.
 *   SEARCH-SAFE: the eyebrow's Memphis words, the definition paragraph id, the services h2, the FAQ
 *     (visible and FAQPage JSON-LD) and every link the three merged link sections carried.
 * Self-test: each check runs first on a broken copy of the page and must fail (rule 0); the clean page must pass.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const main = (html) => { const a = html.indexOf('<main'); const b = html.lastIndexOf('</main>'); return a < 0 || b < 0 ? '' : html.slice(a, b); };

// every link the old "Planning Resources", "Memphis Guides" and "Browse The Site" sections carried
const MERGED_LINKS = [
  '/services/birthday-party-planner-memphis#more-questions', '/services/hotel-room-decor-memphis#more-questions',
  '/services/birthday-party-decor-memphis#more-questions', '/hotels', '/guides/graduation-party-decorations-at-home-memphis',
  '/areas/', '/faq/', '/rentals/'
];
const OFFERS = [
  ['/services/porch-decorating', 'Porch decorating', 'from $600+'],
  ['/services/celebration-setups', 'Party &amp; hotel room decor', 'from $450+'],
  ['/rentals/', 'Party game rentals', '$40 a game']
];
const GONE = [
  [/Quick Answer/, 'the "Quick Answer" label is back'],
  [/Who This Is For/, 'the "Who This Is For" section is back'],
  [/class="pricing-grid|id="pricing"|Starting Pricing/, 'the second price row (Starting Pricing) is back'],
  [/price-tools-line|Want a price first/, 'the "Want a price first?" row is back on the first screen'],
  [/hero-brandline|hero-subtle|hero-definition[^>]*>[^<]*<\/p><p class="page-dates"/, 'the repeated hero intro is back'],
  [/data-book-online-line|Explore Services/, 'the extra book-online line or the second hero button is back'],
  [/graz/i, 'grazing is offered again']
];

export function problems(html) {
  const out = [];
  const m = main(html);
  if (!m) return ['index.html has no <main>'];
  const hero = (/<section class="hero-minimal">[\s\S]*?<\/section>/.exec(m) || [''])[0];
  if (!hero) return ['the hero section is missing'];

  const h1s = html.match(/<h1\b/g) || [];
  if (h1s.length !== 1) out.push(`${h1s.length} <h1> on the page, expected exactly one`);
  if (!/<h1 class="hero-lead">Memphis porches &amp; parties, set up for you\.<\/h1>/.test(hero)) out.push('the hero <h1> is not "Memphis porches & parties, set up for you."');
  if (!/<span class="eyebrow">Memphis Party Planning, Party Game Rentals, Decor &amp; Porch Styling<\/span>/.test(hero)) out.push('the eyebrow above the headline lost the Memphis search words');
  if (!/<p class="hero-sentence">You give us the date and the place\. We design it, bring everything and set it up\.<\/p>/.test(hero)) out.push('the one sentence under the headline is missing or reworded');

  const list = (/<ul class="hero-offers"[^>]*>([\s\S]*?)<\/ul>/.exec(hero) || [])[1];
  if (!list) out.push('the hero has no list of what we do');
  else {
    const items = [...list.matchAll(/<li><a href="([^"]+)"><span class="offer-name">([^<]*)<\/span><span class="offer-price">([^<]*)<\/span><\/a><\/li>/g)];
    if (items.length !== OFFERS.length || (list.match(/<li>/g) || []).length !== OFFERS.length) out.push(`the hero list has ${(list.match(/<li>/g) || []).length} item(s), expected ${OFFERS.length}, each a link with its price`);
    OFFERS.forEach(([href, name, price], i) => {
      const it = items[i];
      if (!it || it[1] !== href || it[2] !== name || it[3] !== price) out.push(`hero list item ${i + 1} is not "${name.replace('&amp;', '&')} ${price}" linking ${href}`);
    });
  }
  const buttons = hero.match(/class="[^"]*\bbtn-(?:primary|secondary)\b[^"]*"/g) || [];
  if (buttons.length !== 1 || !/<a href="\/request" class="btn-primary btn-book" data-book-online="hero">Book online<\/a>/.test(hero)) out.push(`the first screen has ${buttons.length} button(s); it must be exactly one marigold "Book online"`);
  if (!/<p class="hero-quiet"><a href="\/pricing#price-my-porch">Price my porch<\/a><\/p>/.test(hero)) out.push('the quiet "Price my porch" link is missing');

  for (const [re, why] of GONE) if (re.test(m)) out.push(why);

  // the date line moved to the foot, beside the byline
  const dates = m.indexOf('data-page-dates');
  const byline = m.indexOf('data-page-byline');
  if (dates < 0) out.push('the page shows no date line (its JSON-LD states dates)');
  else if (hero.includes('data-page-dates')) out.push('the date line is back in the hero');
  else if (byline < 0 || !/<p class="page-dates"[^>]*data-page-dates[^>]*>[\s\S]*?<\/p>\s*<p class="page-byline/.test(m)) out.push('the date line is not directly beside the byline at the foot');

  // search-safe: what stays word for word
  if (!/<p class="hero-definition" id="what-is-porch-and-party">Porch &amp; Party is a Memphis-based company for [^<]*\./.test(m)) out.push('the definition paragraph (id what-is-porch-and-party) is gone');
  if (!/<h2>Memphis porch decorating, hotel decor and party decor, with clear starting prices\.<\/h2>/.test(m)) out.push('the services heading changed');
  if (!/id="faq"/.test(m) || !/"@type":\s*"FAQPage"/.test(html)) out.push('the FAQ (visible or FAQPage JSON-LD) is gone');
  if (!/data-home-know/.test(m)) out.push('the "What to know before booking" folds are gone');
  if (!/id="how-it-works"/.test(m)) out.push('the How It Works section is gone');
  if (!/Serving the Memphis metro area/.test(m)) out.push('the Service Area section is gone');
  const more = (/<section class="section" id="more-to-read"[\s\S]*?<\/section>/.exec(m) || [''])[0];
  if (!more) out.push('the merged "More to read" section is missing');
  for (const href of MERGED_LINKS) if (!more.includes(`href="${href}"`)) out.push(`"More to read" lost the link ${href}`);
  for (const gone of ['Planning Resources', 'Memphis Guides', 'Browse The Site']) if (m.includes(`>${gone}<`)) out.push(`the separate "${gone}" section is back`);

  // prices carry their plus
  if (/\$(?:450|600)(?![\d+,])/.test(m.replace(/<script[\s\S]*?<\/script>/g, ''))) out.push('a starting price on the page has no "+"');
  return out;
}

function selfTest(html) {
  const clean = problems(html);
  if (clean.length) return [`the real page fails first: ${clean[0]}`];
  const cases = [
    ['a second <h1>', (h) => h.replace('</h1>', '</h1><h1>x</h1>'), /<h1>/],
    ['the old long headline', (h) => h.replace('Memphis porches &amp; parties, set up for you.</h1>', 'Memphis porch decorating, party planning &amp; decor, and party game rentals for homes, hotels and porches.</h1>'), /not "Memphis porches/],
    ['a missing plus on the porch price', (h) => h.replace('<span class="offer-price">from $600+', '<span class="offer-price">from $600'), /hero list item 1/],
    ['a fourth list item', (h) => h.replace('</ul><div class="btn-row hero-centered-cta">', '<li><a href="/faq/"><span class="offer-name">x</span><span class="offer-price">y</span></a></li></ul><div class="btn-row hero-centered-cta">'), /item\(s\)/],
    ['a second button', (h) => h.replace('Book online</a></div>', 'Book online</a><a class="btn-secondary" href="#services">Explore Services</a></div>'), /button/],
    ['the Quick Answer label back', (h) => h.replace('<div class="answer-block"><h2>Memphis porch', '<div class="answer-block"><span class="eyebrow">Quick Answer</span><h2>Memphis porch'), /Quick Answer/],
    ['the second price row back', (h) => h.replace('<section class="section" id="faq">', '<section class="section" id="pricing"><div class="pricing-grid"></div></section><section class="section" id="faq">'), /second price row/],
    ['the price-tools row back', (h) => h.replace('<p class="hero-quiet">', '<p class="price-tools-line" data-site-chrome="price-tools">x</p><p class="hero-quiet">'), /Want a price first/],
    ['the date line under the headline', (h) => h.replace(/<p class="page-dates" data-page-dates>[\s\S]*?<\/p>/, (d) => '').replace('<p class="hero-sentence">', '<p class="page-dates" data-page-dates>Published</p><p class="hero-sentence">'), /date line/],
    ['a lost merged link', (h) => h.replace(/(id="more-to-read"[\s\S]*?)href="\/hotels"/, '$1href="/hotels-x"'), /lost the link \/hotels/],
    ['the definition paragraph gone', (h) => h.replace('id="what-is-porch-and-party"', ''), /definition paragraph/],
    ['grazing offered again', (h) => h.replace('<p class="hero-quiet">', '<p class="hero-quiet">grazing table '), /grazing/]
  ];
  const bad = [];
  for (const [name, mutate, expect] of cases) {
    const got = problems(mutate(html));
    if (!got.some((p) => expect.test(p))) bad.push(`self-test: "${name}" was not caught (got ${got.length ? got[0] : 'nothing'})`);
  }
  return bad;
}

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const bad = [...selfTest(html), ...problems(html)];
if (bad.length) {
  console.error(`HOME CALM FAILED: ${bad.length} problem(s)`);
  for (const b of bad.slice(0, 30)) console.error(`- ${b}`);
  process.exit(1);
}
console.log('home calm OK: one h1, a three-link price list, one marigold button, date line at the foot, search shape and merged links kept; 12 self-test mutations all caught');
