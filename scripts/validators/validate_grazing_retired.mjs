#!/usr/bin/env node
/**
 * Grazing tables are retired (owner, 21 Dec 2026: "take away the grazing table option we will no longer
 * offer that") and the new starting prices are in force. Reads the BUILT output and the data, and fails on:
 *   1. any published page, the sitemap or an llms*.txt that still offers grazing (scripts/lib/retire_grazing.js
 *      `leftovers` finds what a person could still read as an offer; `retireGrazing` run on a page must change nothing);
 *   2. an old grazing URL that is not one 301 hop to a real page (with and without .html), or whose target is
 *      itself redirected;
 *   3. data that drifted from the approved prices (party presets, porch tiers) or that lists grazing as a live service;
 *   4. a retired-grazing rule that is not idempotent (a second pass changes a page).
 * Self-test: each check is run on a broken sample first and must fail (rule 0); fewer than 60 pages read fails.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { retireGrazing, leftovers } = require('../lib/retire_grazing.js');
const { publishedPages } = require('../install_contact_surface.js');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const json = (p) => JSON.parse(read(p));

const OLD_URLS = ['/services/grazing-tables-memphis', '/services/grazing-and-event-styling', '/questions/grazing-table-for-birthday-party'];

function parseRedirects(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\/\S*)\s+(\/\S*)\s+(\d{3})$/);
    if (m) map.set(m[1], { to: m[2], status: Number(m[3]) });
  }
  return map;
}
function redirectProblems(map, exists) {
  const out = [];
  for (const base of OLD_URLS) for (const url of [base, `${base}.html`]) {
    const r = map.get(url);
    if (!r) { out.push(`${url} has no redirect`); continue; }
    if (r.status !== 301) out.push(`${url} is a ${r.status}, not a 301`);
    if (map.has(r.to) || map.has(`${r.to}.html`)) out.push(`${url} -> ${r.to} is itself redirected (two hops)`);
    if (!exists(r.to)) out.push(`${url} -> ${r.to} is not a real page`);
  }
  return out;
}
function dataProblems(offers, porch) {
  const out = [];
  const totals = (offers.services.celebration.roomSetupPresets || []).map((p) => Number(p.total));
  if (totals.join() !== '450,750,1500') out.push(`party presets are ${totals.join('/')}, approved 450/750/1500`);
  for (const [id, want] of [['fall', '600,800,1000,1450'], ['christmas', '700,1000,1300,1850']]) {
    const s = porch.seasons.find((x) => x.key === id);
    const got = s ? Object.values(s.tiers).map((t) => Number(t.from)).join() : 'missing';
    if (got !== want) out.push(`porch ${id} tiers are ${got}, approved ${want}`);
  }
  if (Object.keys(offers.services).some((k) => /graz/i.test(k))) out.push('grazing is still a live service in data/offers/services.json');
  if (!offers.retiredServices || !offers.retiredServices.grazing) out.push('retiredServices.grazing is gone: old grazing requests could not be priced');
  return out;
}
function pageProblems(rel, html, offers) {
  const out = [];
  for (const l of leftovers(html)) out.push(`${rel}: still offers grazing: ${String(l.text).slice(0, 80)}`);
  const once = retireGrazing(html, offers);
  if (once !== html) out.push(`${rel}: retire-grazing would still change this page`);
  else if (retireGrazing(once, offers) !== once) out.push(`${rel}: retire-grazing is not idempotent`);
  return out;
}

// ---- self-test: every check must fire on a broken sample
const offers = json('data/offers/services.json');
const porch = json('data/offers/porch_packages.json');
const good = parseRedirects(read('_redirects'));
const real = (to) => fs.existsSync(path.join(ROOT, `${to}.html`));
const selfFails = [];
{
  const m = new Map(good); m.delete(OLD_URLS[0]);
  if (!redirectProblems(m, real).length) selfFails.push('a missing redirect was not caught');
  const two = new Map(good); two.set('/services/party-decor-memphis', { to: '/services/birthday-party-planner-memphis', status: 301 });
  if (!redirectProblems(two, real).length) selfFails.push('a two-hop redirect was not caught');
  const fiveoh = new Map(good); fiveoh.set(OLD_URLS[1], { to: '/services/party-decor-memphis', status: 302 });
  if (!redirectProblems(fiveoh, real).length) selfFails.push('a 302 was not caught');
  if (!redirectProblems(good, () => false).length) selfFails.push('a dead target was not caught');
  const o2 = JSON.parse(JSON.stringify(offers)); o2.services.celebration.roomSetupPresets[0].total = 350;
  if (!dataProblems(o2, porch).length) selfFails.push('an old party price was not caught');
  const p2 = JSON.parse(JSON.stringify(porch)); p2.seasons[0].tiers[Object.keys(p2.seasons[0].tiers)[0]].from = 450;
  if (!dataProblems(offers, p2).length) selfFails.push('an old porch price was not caught');
  const o3 = JSON.parse(JSON.stringify(offers)); o3.services.grazing = { x: 1 };
  if (!dataProblems(o3, porch).length) selfFails.push('a live grazing service was not caught');
  const dirty = '<main><h1>Memphis party decor</h1><p>Add a grazing table to your party.</p></main>';
  if (!pageProblems('sample.html', dirty, offers).length) selfFails.push('a page that still offers grazing was not caught');
}
if (selfFails.length) { console.error(`grazing-retired SELF-TEST FAIL: ${selfFails.join('; ')}`); process.exit(1); }

// ---- the real output
const problems = [...redirectProblems(good, real), ...dataProblems(offers, porch)];
const pages = publishedPages();
if (pages.length < 60) problems.push(`only ${pages.length} published pages read, expected 60 or more`);
for (const rel of pages) problems.push(...pageProblems(rel, read(rel), offers));
for (const f of ['sitemap.xml', ...fs.readdirSync(ROOT).filter((n) => /^llms.*\.txt$/.test(n))]) {
  if (/grazing/i.test(read(f))) problems.push(`${f} mentions grazing`);
}
if (problems.length) {
  console.error(`grazing-retired: FAIL (${problems.length})`);
  for (const p of problems.slice(0, 25)) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`grazing-retired: OK - ${pages.length} pages, sitemap and llms files offer no grazing; ${OLD_URLS.length * 2} old URLs are one 301 hop; prices match the approved list`);
