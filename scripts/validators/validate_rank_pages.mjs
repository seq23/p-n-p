#!/usr/bin/env node
/**
 * validate_rank_pages.mjs: the 22 Dec 2026 ranking review stays true.
 *   1. every folded address reaches a published page in ONE step (never a chain);
 *   2. no folded or hidden page is in sitemap.xml, and no page a visitor can reach links one;
 *   3. each hidden page asks not to be indexed and points at a published page;
 *   4. one page owns each search: no other indexed page has its phrase in a title or <h1>;
 *   5. service pages open heading, button, photo, then the advice box, and an example
 *      picture says it is an example;
 *   6. the balloon garland is priced once, from the data, and never under $400;
 *   7. the search loop is off, so it publishes no new question pages.
 * --self-test breaks each rule on a copy in memory and needs every one to be caught.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const FS1 = createRequire(import.meta.url)('../lib/first_screen.js');
const OWNERS = [
  { phrase: /birthday party planner/i, file: 'services/birthday-party-planner-memphis.html' },
  { phrase: /balloon garland/i, file: 'services/party-decor-memphis.html' },
  { phrase: /^party decor (in )?memphis$/i, file: 'services/party-decor-memphis.html', h1Only: true },
  { phrase: /valentine/i, file: 'services/valentines-day-hotel-room-setup-memphis.html' },
  { phrase: /proposal/i, file: 'services/proposal-hotel-room-setup-memphis.html' }
];
const GARLAND_FLOOR = 400;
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
    hidden: JSON.parse(read('data/search_intelligence/hidden_pages.json')).pages,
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
  for (const f of s.folds) {
    for (const from of [f.from, `${f.from.replace(/\/$/, '')}.html`]) {
      const r = rules.get(from);
      if (!r) { if (from === f.from) bad.push(`redirect: ${from} has no rule`); continue; }
      if (r.code !== '301') bad.push(`redirect: ${from} answers ${r.code}, not 301`);
      if (!live.has(strip(r.to))) bad.push(`redirect: ${from} goes to ${r.to}, which is not a published page`);
      if (rules.has(r.to) || rules.has(strip(r.to))) bad.push(`redirect: ${from} takes more than one step (${r.to} redirects again)`);
    }
  }
  const gone = new Set([...s.folds.map((f) => strip(f.from)), ...s.hidden.map((h) => strip(h.url))]);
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
  if (s.loop.mode !== 'off') bad.push(`search loop: mode is ${s.loop.mode}, expected off`);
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
const withPage = (f, fn) => ({ ...state, pages: { ...state.pages, [f]: fn(state.pages[f]) } });
const probes = {
  'redirect:.*more than one step': { ...state, redirects: `${state.redirects}\n${fold.to} /contact 301` },
  'redirect:.*not a published': { ...state, redirects: `${fold.from} /nowhere 301\n${state.redirects}` },
  'sitemap: lists': { ...state, sitemap: state.sitemap.replace('</urlset>', `<url><loc>https://porchandparty901.com${hid.url}</loc></url></urlset>`) },
  'link: index': withPage('index.html', (h) => `${h}<a href="${fold.from}">x</a>`),
  'hidden:.*does not ask': withPage(hid.file, (h) => h.replace(/noindex/g, 'index')),
  'owner:.*competes': withPage('services/luxury-party-decor-memphis.html', (h) => h.replace(/<h1>[^<]*/, '<h1>Birthday party planner in Memphis')),
  'first screen:.*not heading': withPage(party, (h) => h.replace(FS1.BLOCK_RE, '')),
  'picture:': withPage('index.html', (h) => `${h}<img src="/${FS1.DATA.example_picture.file}" alt="Germantown birthday">`),
  'garland: price in data': { ...state, garland: { ...state.garland, fromPrice: 200 } },
  'garland: 2 price rows': withPage('index.html', (h) => `${h}<div class="garland-row">$400+</div>`),
  'search loop:': { ...state, loop: { ...state.loop, mode: 'on' } }
};
const missed = Object.entries(probes).filter(([re, s]) => !check(s).some((b) => new RegExp(re).test(b))).map(([re]) => re);
if (missed.length) {
  console.error(`rank-pages: FAIL self-test, not caught: ${missed.join(' | ')}`);
  process.exit(1);
}
console.log(`rank-pages: OK - ${state.folds.length} folded addresses each one step from a published page; ${state.hidden.length} hidden pages unlisted and unlinked; ${OWNERS.length} searches with one owner; ${Object.keys(FS1.DATA.pages).length} first screens in order; garland once; search loop off; ${Object.keys(probes).length} self-test probes caught`);
