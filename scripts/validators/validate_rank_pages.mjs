#!/usr/bin/env node
/**
 * validate_rank_pages.mjs: the 22 Dec 2026 ranking review stays true.
 *   1. every folded or retired address, spelled plain, with a slash, with .html or with a query
 *      string, reaches a published page in ONE step (never a chain), and the addresses whose
 *      search has another owner land on the owner;
 *   2. no folded or hidden page is in sitemap.xml, and no page a visitor can reach links one;
 *   3. each hidden page asks not to be indexed and points at a published page;
 *   4. one page owns each search: no other indexed page has its phrase in a title or <h1>;
 *   5. service pages open heading, button, photo, then the advice box, and an example
 *      picture says it is an example;
 *   6. the balloon garland is priced once, from the data, and never under $400;
 *   7. the search loop is off, so it publishes no new question pages;
 *   8. a page about one service opens the form with that service chosen;
 *   9. a hotel answer says permission is the customer's to arrange, takedown is quoted in the
 *      offers file's words, and no page talks to "buyers" about itself.
 *  10. the party page has one bachelorette section, and the room price in it is the current minimum.
 * --self-test breaks each rule on a copy in memory and needs every one to be caught.
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const FS1 = createRequire(import.meta.url)('../lib/first_screen.js');
const OWNERS = [
  { phrase: /(?<!birthday )party planners? (in )?memphis|memphis party planner|party planners near me/i, file: 'index.html' },
  { phrase: /^hotel room (decor|decoration|setups?)/i, file: 'services/hotel-room-decor-memphis.html' },
  { phrase: /baby shower/i, file: 'services/baby-shower-decor-memphis.html' },
  { phrase: /birthday party planner/i, file: 'services/birthday-party-planner-memphis.html' },
  { phrase: /balloon garland/i, file: 'services/party-decor-memphis.html' },
  { phrase: /^party decor (in )?memphis$/i, file: 'services/party-decor-memphis.html', h1Only: true },
  { phrase: /valentine/i, file: 'services/valentines-day-hotel-room-setup-memphis.html' },
  { phrase: /proposal/i, file: 'services/proposal-hotel-room-setup-memphis.html' }
];
const GARLAND_FLOOR = 400;
/** Old addresses whose search has another owner (review of 23 Dec 2026). */
const MOVED = {
  '/answers/party-planner-memphis': '/',
  '/authority/party-planner-memphis': '/',
  '/guides/baby-shower-planning-checklist-memphis': '/services/baby-shower-decor-memphis',
  '/guides/bridal-shower-planning-checklist-memphis': '/services/bridal-shower-decor-memphis',
  '/questions/party-decor-services': '/services/party-decor-memphis',
  '/questions/balloon-party-decorations-near-me': '/services/party-decor-memphis',
  '/services/small-porch-decorating': '/services/porch-decorating',
  '/services/front-door-styling': '/services/porch-decorating',
  '/answers/small-porch-styling-ideas-memphis': '/services/porch-decorating',
  '/questions/party-city-in-memphis-tn': '/services/party-decor-memphis',
  '/questions/party-store-memphis-tn': '/services/party-decor-memphis',
  '/questions/party-stores-in-memphis-tn': '/services/party-decor-memphis',
  '/questions/party-works-memphis-tn': '/services/party-decor-memphis',
  '/questions/party-room-rentals-near-me': '/services/party-decor-memphis',
  '/questions/spa-party-near-me': '/services/party-decor-memphis',
  '/questions/princess-rental-for-birthday-party-near-me': '/services/birthday-party-planner-memphis'
};
/** The spellings a person or crawler may hold. Cloudflare matches the path, so a query string rides along. */
const spellings = (from) => {
  const b = from.replace(/(.)\/$/, '$1');
  return from.endsWith('/') ? [b, `${b}/`, `${b}/index.html`] : [b, `${b}/`, `${b}.html`];
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (s) => s.replace(/^https:\/\/porchandparty901\.com/, '').replace(/[?#].*$/, '').replace(/\.html$/, '').replace(/(.)\/$/, '$1').replace(/\/index$/, '') || '/';
const noindex = (h) => /<meta[^>]*name="robots"[^>]*content="[^"]*noindex/i.test(h);
const text = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").trim();

function load() {
  const pages = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (e.isDirectory()) {
        if (!e.name.startsWith('.') && !['node_modules', 'data', 'templates', 'reports', 'docs', 'admin', 'tests', 'dist', 'drafts'].includes(e.name)) walk(rel);
      } else if (e.name.endsWith('.html')) pages[rel] = read(rel);
    }
  };
  walk('');
  return {
    pages,
    redirects: read('_redirects'),
    sitemap: read('sitemap.xml'),
    folds: JSON.parse(read('data/search_intelligence/hub_consolidation.json')).folds,
    onDisk: (rel) => fs.existsSync(path.join(ROOT, rel)),
    linkPass: (() => {
      const r = spawnSync(process.execPath, ['scripts/normalize_public_urls.js', '--check'], { cwd: ROOT, encoding: 'utf8' });
      return `${r.stdout || ''}${r.stderr || ''}`;
    })(),
    retired: JSON.parse(read('data/search_intelligence/hub_consolidation.json')).retired_sections,
    takedown: JSON.parse(read('data/offers/services.json')).addOns.takedown,
    hidden: JSON.parse(read('data/search_intelligence/hidden_pages.json')).pages,
    roomFrom: JSON.parse(read('data/offers/services.json')).services.celebration.price,
    garland: JSON.parse(read('data/offers/services.json')).services.celebration.garland,
    loop: JSON.parse(read('search-loop.config.json'))
  };
}

function check(s) {
  const bad = [];
  const live = new Set(Object.keys(s.pages).map((f) => strip(`/${f}`)));
  const rules = new Map();
  for (const line of s.redirects.split('\n')) {
    const [from, to, code] = line.trim().split(/\s+/);
    if (from?.startsWith('/') && to && !rules.has(from)) rules.set(from, { to, code });
  }
  const moved = [...s.folds, ...s.retired];
  if (s.folds.length < 40 || s.retired.length < 40) bad.push(`redirect: only ${s.folds.length} folds and ${s.retired.length} retired addresses read`);
  for (const f of moved) {
    for (const from of spellings(f.from)) {
      for (const asked of [from, `${from}?utm_source=x`]) {
        const r = rules.get(asked.replace(/\?.*$/, ''));
        if (!r) { bad.push(`redirect: ${asked} has no rule`); continue; }
        if (r.code !== '301') bad.push(`redirect: ${asked} answers ${r.code}, not 301`);
        if (!live.has(strip(r.to))) bad.push(`redirect: ${asked} goes to ${r.to}, which is not a published page`);
        if (rules.has(r.to) || rules.has(strip(r.to))) bad.push(`redirect: ${asked} takes more than one step (${r.to} redirects again)`);
        if (MOVED[f.from] && strip(r.to) !== MOVED[f.from]) bad.push(`redirect: ${asked} goes to ${r.to}, its search belongs to ${MOVED[f.from]}`);
      }
    }
  }
  for (const from of Object.keys(MOVED)) if (!moved.some((f) => f.from === from)) bad.push(`redirect: ${from} is not folded or retired`);
  const gone = new Set([...moved.map((f) => strip(f.from)), ...s.hidden.map((h) => strip(h.url))]);
  // An older rule that still points at a folded page would bounce a visitor twice.
  for (const [from, r] of rules) if (gone.has(strip(r.to))) bad.push(`redirect: rule ${from} points at the folded page ${r.to}`);
  // Each fold can be undone: the old page is kept under data/ and no longer served.
  for (const f of s.folds) {
    if (!f.kept_at) continue;
    if (!s.onDisk(f.kept_at)) bad.push(`fold: no kept copy at ${f.kept_at}`);
    if (s.onDisk(f.file)) bad.push(`fold: ${f.file} is folded but still on disk`);
  }
  // The build's link pass must leave the kept copies under data/ exactly as they were retired.
  if (!/PUBLIC LINK FORM/.test(s.linkPass)) bad.push('kept copy: the link pass could not be read');
  if (/^- data\//m.test(s.linkPass)) bad.push('kept copy: the link pass would rewrite files under data/');
  const mapped = [...s.sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => strip(m[1]));
  if (mapped.length < 20) bad.push(`sitemap: only ${mapped.length} addresses read`);
  for (const u of mapped) if (gone.has(u)) bad.push(`sitemap: lists ${u}`);
  const hiddenFiles = new Set(s.hidden.map((h) => h.file));
  for (const [file, html] of Object.entries(s.pages)) {
    if (hiddenFiles.has(file)) continue;
    for (const m of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
      if (/^(\/(?!\/)|https:\/\/porchandparty901\.com)/.test(m[1]) && gone.has(strip(m[1]))) bad.push(`link: ${file} links ${m[1]}`);
    }
  }
  for (const h of s.hidden) {
    const html = s.pages[h.file];
    if (!html) { bad.push(`hidden: ${h.file} is not on disk`); continue; }
    if (!noindex(html)) bad.push(`hidden: ${h.file} does not ask to stay out of the index`);
    if (!live.has(strip(h.survivor)) || gone.has(strip(h.survivor))) bad.push(`hidden: ${h.file} points to ${h.survivor}, which is not a kept page`);
    else if (!html.includes(`href="${h.survivor}"`)) bad.push(`hidden: ${h.file} does not link ${h.survivor}`);
  }
  const listed = new Set(mapped);
  for (const o of OWNERS) {
    const hits = Object.entries(s.pages).filter(([f, html]) => {
      if (noindex(html) || !listed.has(strip(`/${f}`)) || !/^(index|services\/|questions\/)/.test(f)) return false;
      const t = text((html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
      const h1 = text((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '');
      return o.phrase.test(h1) || (!o.h1Only && o.phrase.test(t));
    }).map(([f]) => f);
    if (!hits.includes(o.file)) bad.push(`owner: ${o.file} no longer has ${o.phrase} in its title or heading`);
    for (const f of hits) if (f !== o.file) bad.push(`owner: ${f} competes with ${o.file} for ${o.phrase}`);
  }
  for (const [file, p] of Object.entries(FS1.DATA.pages)) {
    const html = s.pages[file] || '';
    const h1 = html.indexOf('<h1');
    const btn = html.indexOf('class="btn-row', h1);
    const pic = html.indexOf(FS1.OPEN);
    const rec = html.indexOf('recommendation-summary"', html.indexOf('<main'));
    if (h1 < 0 || btn < h1 || pic < btn) bad.push(`first screen: ${file} is not heading, button, photo`);
    if (rec > -1 && rec < pic) bad.push(`first screen: ${file} has the advice box above the photo`);
    if (!html.includes(`>${p.real ? FS1.DATA.captions.real : FS1.DATA.captions.example}`)) bad.push(`first screen: ${file} photo has no honest caption`);
  }
  const { file: pic, alt } = FS1.DATA.example_picture;
  for (const [file, html] of Object.entries(s.pages)) {
    for (const m of html.matchAll(/<img\b[^>]*>/g)) if (m[0].includes(pic) && !m[0].includes(`alt="${alt}"`)) bad.push(`picture: ${file} describes the example birthday picture as something else`);
  }
  const g = Number(s.garland?.fromPrice);
  if (!(g >= GARLAND_FLOOR)) bad.push(`garland: price in data is ${g}, floor is ${GARLAND_FLOOR}`);
  const row = /<div class="garland-row"[\s\S]*?<\/div>/g;
  const rows = Object.entries(s.pages).flatMap(([f, h]) => (h.match(row) || []).map((r) => [f, r]));
  if (rows.length !== 1 || rows[0][0] !== 'services/party-decor-memphis.html') bad.push(`garland: ${rows.length} price rows (${rows.map((r) => r[0])}), expected one on the party page`);
  else if (!rows[0][1].includes(`$${g}+`)) bad.push(`garland: the row does not show $${g}+`);
  const bach = (s.pages['services/party-decor-memphis.html'] || '').match(/<div class="info-panel" id="bachelorette-party-decorations">[\s\S]*?<\/div>/g) || [];
  if (bach.length !== 1) bad.push(`bachelorette: ${bach.length} sections on the party page, expected one`);
  else {
    const prices = bach[0].match(/\$\d[\d,]*\+?/g) || [];
    if (!prices.length || prices.some((x) => x !== s.roomFrom)) bad.push(`bachelorette: the section says ${prices.join(', ') || 'no price'}, a room starts at ${s.roomFrom}`);
  }
  if (s.loop.mode !== 'off') bad.push(`search loop: mode is ${s.loop.mode}, expected off`);
  for (const [file, p] of Object.entries(FS1.DATA.pages)) {
    if (!p.service) continue;
    const main = ((s.pages[file] || '').match(/<main\b[\s\S]*<\/main>/) || [''])[0];
    if (main.includes('href="/request"') || !main.includes(`href="/request?service=${p.service}"`)) bad.push(`button: ${file} opens the form without ${p.service} chosen`);
  }
  for (const [file, html] of Object.entries(s.pages)) {
    if (html.includes('coordinate access with the front desk') && !html.includes('yours to arrange with the hotel')) bad.push(`permission: ${file} offers hotel access without saying who gets permission`);
    // Takedown is one flat price (the owner's ruling, 8 Nov and 21 Dec 2026): any other amount, or a plus, is refused.
    const flat = `$${s.takedown.fromPrice}`;
    for (const m of html.matchAll(/Takedown (?:is|starts at) (\$\d[\d,]*\d|\$\d)(\+?)/g)) if (m[1] !== flat || m[2] || m[0].includes('starts')) bad.push(`takedown: ${file} says "${m[0]}", the offers line is "${s.takedown.line}"`);
    if (/This page is for buyers|Buyers who (know|want)/.test(html)) bad.push(`wording: ${file} talks about "buyers" instead of to you`);
  }
  return bad;
}

const state = load();
const bad = check(state);
if (bad.length) {
  console.error(`rank-pages: FAIL (${bad.length})\n${bad.map((b) => `  - ${b}`).join('\n')}`);
  process.exit(1);
}
const party = 'services/party-decor-memphis.html';
const hid = state.hidden[0];
const fold = state.folds[0];
const without = (from) => ({ ...state, redirects: state.redirects.split('\n').filter((l) => l.trim().split(/\s+/)[0] !== from).join('\n') });
const last = state.retired.at(-1);
const withPage = (f, fn) => ({ ...state, pages: { ...state.pages, [f]: fn(state.pages[f]) } });
const probes = {
  'redirect:.*more than one step': { ...state, redirects: `${state.redirects}\n${fold.to} /contact 301` },
  'redirect: rule /old-thing points at the folded page': { ...state, redirects: `${state.redirects}\n/old-thing ${fold.from} 301` },
  'fold: no kept copy': { ...state, onDisk: (rel) => !rel.startsWith('data/retired_pages/') && state.onDisk(rel) },
  'fold:.*still on disk': { ...state, onDisk: () => true },
  'kept copy:.*would rewrite': { ...state, linkPass: 'PUBLIC LINK FORM: 1\n- data/retired_pages/x.html' },
  'kept copy:.*could not be read': { ...state, linkPass: '' },
  'redirect:.*not a published': { ...state, redirects: `${fold.from} /nowhere 301\n${state.redirects}` },
  'sitemap: lists': { ...state, sitemap: state.sitemap.replace('</urlset>', `<url><loc>https://porchandparty901.com${hid.url}</loc></url></urlset>`) },
  'link: index': withPage('index.html', (h) => `${h}<a href="${fold.from}">x</a>`),
  'hidden:.*does not ask': withPage(hid.file, (h) => h.replace(/noindex/g, 'index')),
  'owner:.*competes': withPage('services/luxury-party-decor-memphis.html', (h) => h.replace(/<h1>[^<]*/, '<h1>Birthday party planner in Memphis')),
  'first screen:.*not heading': withPage(party, (h) => h.replace(FS1.BLOCK_RE, '')),
  'picture:': withPage('index.html', (h) => `${h}<img src="/${FS1.DATA.example_picture.file}" alt="Germantown birthday">`),
  'garland: price in data': { ...state, garland: { ...state.garland, fromPrice: 200 } },
  'garland: 2 price rows': withPage('index.html', (h) => `${h}<div class="garland-row">$400+</div>`),
  'bachelorette: 0 sections': withPage(party, (h) => h.replace('id="bachelorette-party-decorations"', '')),
  'bachelorette: the section says \\$400\\+': withPage(party, (h) => h.replace(/(id="bachelorette-party-decorations">[\s\S]*?)\$450\+/, '$1$$400+')),
  'search loop:': { ...state, loop: { ...state.loop, mode: 'on' } },
  'redirect:.*\\.html has no rule': without(`${last.from}.html`),
  'redirect:.*/ has no rule': without(`${last.from}/`),
  'redirect:.*utm_source=x has no rule': without(fold.from),
  'redirect:.*search belongs to': { ...state, redirects: `/questions/party-decor-services /contact 301\n${state.redirects}` },
  'button:': withPage('services/luxury-party-decor-memphis.html', (h) => h.replace(/\?service=party/g, '')),
  'permission:': withPage(party, (h) => h.replace(/yours to arrange with the hotel/g, '')),
  'takedown:.*is \\$85': withPage(party, (h) => `${h}Takedown is $85`),
  'takedown:.*is \\$75\\+': withPage(party, (h) => `${h}Takedown is $75+`),
  'takedown:.*starts at': withPage(party, (h) => `${h}Takedown starts at $75`),
  'wording:': withPage(party, (h) => `${h}Buyers who know`)
};
const missed = Object.entries(probes).filter(([re, s]) => !check(s).some((b) => new RegExp(re).test(b))).map(([re]) => re);
if (missed.length) {
  console.error(`rank-pages: FAIL self-test, not caught: ${missed.join(' | ')}`);
  process.exit(1);
}
console.log(`rank-pages: OK - ${state.folds.length + state.retired.length} folded or retired addresses, in every spelling, each one step from a published page; ${state.hidden.length} hidden pages unlisted and unlinked; ${OWNERS.length} searches with one owner; ${Object.keys(FS1.DATA.pages).length} first screens in order; garland once; search loop off; ${Object.keys(probes).length} self-test probes caught`);
