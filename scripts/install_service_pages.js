#!/usr/bin/env node
'use strict';
/**
 * The two hand-maintained service pages (owner ruling 21 Oct 2026: one strong page per service; grazing tables were retired 21 Dec 2026; the fourth, /rentals/, is rendered by scripts/generators/build_rentals_page.js).
 *
 * For services/porch-decorating, and services/party-decor-memphis (rendered by build_focus_pages.js):
 *   - the hero (eyebrow + h1) moves above the recommendation summary, and its intro becomes the
 *     direct answer (price + what you get) with the big "Book online" button
 *     (<!--service-hero-->, scripts/lib/service_pages.js heroBlock);
 *   - before the closing call-to-action band: the named sub-sections (#hotel-room-setups on the
 *     party page), the registered AI pictures, the FAQ and "Book online" again
 *     (<!--service-page-->, bodyBlock);
 *   - the FAQPage JSON-LD is the visible FAQ, question for question;
 *   - the title / h1 the page targets, where the registry sets one.
 * And the home page's first quote button becomes "Book online" (scripts/lib/book_online.js).
 *
 * Idempotent: a second run writes nothing. Every substitution is asserted, so a page whose
 * shape changed fails loudly. Checked by scripts/validators/validate_service_pages.js.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const SP = require(path.join(ROOT, 'scripts/lib/service_pages.js'));
const BO = require(path.join(ROOT, 'scripts/lib/book_online.js'));

const HEADS = {};
const SERVICE_NAMES = {};

const HERO_RE = /<p class="service-answer"[^>]*>[\s\S]*?<!--\/service-hero-->/;
const BODY_RE = /<!--service-page-->[\s\S]*?<!--\/service-page-->/;
const REC_RE = /<div class="info-panel recommendation-summary"[^>]*>[\s\S]*?<\/div>/;
const HERO_DIV_RE = /<div><span class="eyebrow">[^<]*<\/span><h1>[\s\S]*?<\/h1>[\s\S]*?<\/div><\/div>/;
const FAQ_LD_RE = /<script type="application\/ld\+json">\{"@context":"https:\/\/schema.org","@type":"FAQPage"[\s\S]*?<\/script>/;
const CTA = '<section class="section cta-band">';
const DATES_RE = /<p class="page-dates" data-page-dates>[\s\S]*?<\/p>/;
// The link to a folded answer at the top of a hub (scripts/install_hub_folds.js). It sits inside
// what HERO_RE replaces, so it is carried across like the date line.
const JUMP_RE = /<!--hub-jump-->[\s\S]*?<!--\/hub-jump-->/;

function must(cond, msg) { if (!cond) throw new Error(msg); }

function servicePage(p, html) {
  const rel = p.file;
  // 1. Title and h1 the page targets.
  if (p.title) {
    const cur = html.match(/<title>([^<]*)<\/title>/)[1];
    if (cur !== p.title) {
      const head = html.slice(0, html.indexOf('</head>'));
      const rest = html.slice(head.length);
      html = head.split(`content="${cur}"`).join(`content="${p.title}"`).replace(`<title>${cur}</title>`, `<title>${p.title}</title>`) + rest;
    }
  }
  const hd = HEADS[p.key];
  if (hd && html.includes(hd.from)) html = html.split(hd.from).join(hd.h1);
  const sn = SERVICE_NAMES[p.key];
  if (sn) html = html.split(`"name":"${sn[0]}"`).join(`"name":"${sn[1]}"`);
  // 2. Hero: direct answer + Book online, above the recommendation summary.
  // The visible date line sits between the answer paragraph and the button row
  // (scripts/install_page_dates.js puts it after the lead), inside what HERO_RE
  // replaces. It is written after this pass in build:all, so carry it across -
  // otherwise re-installing a committed page drops it and
  // validate:service-pages reads the page as drifted from a fresh install.
  const dates = html.match(DATES_RE);
  const jump = html.match(JUMP_RE);
  if (HERO_RE.test(html)) html = html.replace(HERO_RE, () => SP.heroBlock(p));
  else {
    const m = html.match(HERO_DIV_RE);
    must(m, `${rel}: no hero (eyebrow + h1) block`);
    const inner = m[0].replace(/(<\/h1>)[\s\S]*?(<\/div><\/div>)$/, (_, a) => `${a}${SP.heroBlock(p)}</div>`);
    must(inner !== m[0], `${rel}: hero intro + button row not found`);
    html = html.replace(m[0], () => inner);
  }
  if (dates && !DATES_RE.test(html)) {
    html = html.replace(/(<p class="service-answer"[^>]*>[\s\S]*?<\/p>)/, (_, lead) => `${lead}${dates[0]}`);
    must(DATES_RE.test(html), `${rel}: the date line could not be put back after the answer paragraph`);
  }
  const rec = html.match(REC_RE);
  const hero = html.match(/<div><span class="eyebrow">[^<]*<\/span><h1>[\s\S]*?<!--\/service-hero--><\/div>/);
  must(hero, `${rel}: hero not found after install`);
  if (rec && html.indexOf(rec[0]) < html.indexOf(hero[0])) {
    html = html.replace(hero[0], '');
    html = html.replace(rec[0], () => hero[0] + rec[0]);
  }
  // 3. Sub-sections, pictures, FAQ and Book online again, before the closing CTA band.
  const body = SP.bodyBlock(p);
  if (BODY_RE.test(html)) html = html.replace(BODY_RE, () => body);
  else {
    must(html.includes(CTA), `${rel}: no cta-band to put the service block before`);
    html = html.replace(CTA, () => `${body}\n${CTA}`);
  }
  // 4. FAQPage JSON-LD = the visible FAQ.
  must(FAQ_LD_RE.test(html), `${rel}: no FAQPage JSON-LD to replace`);
  html = html.replace(FAQ_LD_RE, () => `<script type="application/ld+json">${JSON.stringify(SP.faqJsonLd(p))}</script>`);
  if (jump && !JUMP_RE.test(html)) {
    must(html.includes('<!--first-photo-->'), `${rel}: the jump link could not be put back before the first photo`);
    html = html.replace('<!--first-photo-->', () => `${jump[0]}<!--first-photo-->`);
  }
  // 5. The price-tool line under the hero buttons (scripts/lib/site_chrome.js), which the hero
  // re-render above drops; the chrome pass puts it in the same place.
  return require('./lib/site_chrome').withPriceTools(html, rel);
}

function main() {
  let written = 0;
  const write = (rel, after) => {
    const abs = path.join(ROOT, rel);
    if (fs.readFileSync(abs, 'utf8') !== after) { fs.writeFileSync(abs, after); written += 1; }
  };
  for (const p of SP.PAGES.filter((x) => !x.generated)) write(p.file, servicePage(p, fs.readFileSync(path.join(ROOT, p.file), 'utf8')));
  write('index.html', BO.applyBookOnline(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), null, 'index.html'));
  console.log(`service pages: ${SP.PAGES.length} pages (${SP.PAGES.filter((x) => !x.generated).length} installed here + home), ${written} file(s) written`);
}

module.exports = { servicePage };
if (require.main === module) main();
