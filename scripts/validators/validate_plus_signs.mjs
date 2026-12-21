#!/usr/bin/env node
/**
 * Every STARTING price a customer can read carries a "+" (owner, 21 Dec 2026: "when u put prices
 * u need to add a + sign like $450+"). This reads the BUILT output, not the generators that make it:
 * every .html page (visible text, meta descriptions, JSON-LD text, attributes) and every llms*.txt.
 * It fails on:
 *   1. "from / starts at / starting at / start at / begins at $N" with no "+" after N;
 *   2. a package label (Basic, Luxury, Signature, Stoop, Classic, Grand, Showstopper) followed by
 *      one of our starting prices with no "+" ("Basic $450 / Luxury $750", "Basic starts at $450");
 *   3. a table cell that is only one of our starting prices with no "+" (<td>$750</td>).
 * Left alone on purpose: fixed prices (a game, the weekend rate, the $75 flat travel fee),
 * and hotels.html, whose "from $246" lines are the hotels' own nightly rates, not ours.
 * Starting prices are read from data/offers, never typed here.
 * Self-test: each check runs on a broken sample and must fail (rule 0); fewer than 60 pages read or
 * no priced text found at all is a failure.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const OTHERS_RATES = new Set(['hotels.html']);

const porch = read('data/offers/porch_packages.json');
const services = read('data/offers/services.json');
const START = new Set();
for (const s of porch.seasons) for (const t of Object.values(s.tiers)) START.add(Number(t.from));
for (const p of services.services.celebration.roomSetupPresets) START.add(Number(p.total));
const fmt = (n) => `$${Number(n).toLocaleString('en-US')}`;
const STARTING = [...START].filter(Number.isFinite).map(fmt);
const esc = (s) => s.replace(/[$+.*?()|[\]{}\\]/g, '\\$&');
const ANY_AMOUNT = '\\$\\d[\\d,]*(?![\\d,]*\\d)(?!\\+)(?!\\.\\d)';
const LABELS = 'Basic|Luxury|Signature|Stoop|Classic|Grand|Showstopper';
const NUM = `(?:${STARTING.map(esc).join('|')})(?![\\d,]*\\d)(?!\\+)`;

const RULES = [
  ['from / starts at a price with no plus', new RegExp(`\\b(?:from|starts? at|starting at|start at|starts from|begins? at)\\s+${ANY_AMOUNT}`, 'gi'), true],
  ['a package named beside its starting price with no plus', new RegExp(`\\b(?:${LABELS})\\b[^<$.]{0,40}${NUM}`, 'g'), false],
  ['a table cell that is only a starting price, no plus', new RegExp(`<t[dh][^>]*>\\s*${NUM}\\s*</t[dh]>`, 'g'), false],
];

function problems(text, file) {
  const out = [];
  for (const [name, re, skipHotelRates] of RULES) {
    if (skipHotelRates && OTHERS_RATES.has(file)) continue;
    for (const m of text.matchAll(re)) out.push(`${file}: ${name}: "${m[0].replace(/\s+/g, ' ').slice(0, 90)}"`);
  }
  return out;
}

function listFiles(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'reports', 'data', 'docs', 'scripts', 'functions', 'templates', 'tests'].includes(e.name) || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(p, acc);
    else if (e.name.endsWith('.html') || /^llms.*\.txt$/.test(e.name)) acc.push(p);
  }
  return acc;
}

const failures = [];
const files = listFiles(ROOT);
let pages = 0;
let plusSeen = 0;
for (const f of files) {
  const rel = path.relative(ROOT, f).split(path.sep).join('/');
  const text = fs.readFileSync(f, 'utf8');
  if (rel.endsWith('.html')) pages++;
  plusSeen += (text.match(/\$\d[\d,]*\+/g) || []).length;
  failures.push(...problems(text, rel));
}
if (pages < 60) failures.push(`rule 0: only ${pages} pages read; the check saw almost nothing`);
if (plusSeen < 100) failures.push(`rule 0: only ${plusSeen} priced "+" figures found; the check read pages with no prices`);
if (STARTING.length < 8) failures.push(`rule 0: only ${STARTING.length} starting prices read from data/offers`);

// ---- self-test: each check goes red on a broken sample, green on the fixed one -------------------
const top = fmt(Math.max(...START));
const low = fmt(services.services.celebration.roomSetupPresets[0].total);
const mid = fmt(services.services.celebration.roomSetupPresets[1].total);
const samples = [
  ['from, no plus', `<p>Setups from ${low}.</p>`, `<p>Setups from ${low}+.</p>`],
  ['meta description, no plus', `<meta name="description" content="Hotel room setups from ${low} in Memphis">`, `<meta name="description" content="Hotel room setups from ${low}+ in Memphis">`],
  ['JSON-LD text, no plus', `{"description":"Basic starts at ${low}, Luxury at ${mid}"}`, `{"description":"Basic starts at ${low}+, Luxury at ${mid}+"}`],
  ['package row, no plus', `<p>Basic ${low} / Luxury ${mid}</p>`, `<p>Basic ${low}+ / Luxury ${mid}+</p>`],
  ['table cell, no plus', `<tr><td>${mid}</td></tr>`, `<tr><td>${mid}+</td></tr>`],
  ['llms line, no plus', `- setups start at ${low}.`, `- setups start at ${low}+.`],
  ['bundles, no plus', `bundles from $85.`, `bundles from $85+.`],
];
for (const [name, bad, good] of samples) {
  if (problems(bad, 'x.html').length === 0) failures.push(`self-test: "${name}" was not caught`);
  if (problems(good, 'x.html').length !== 0) failures.push(`self-test: "${name}" flagged although it has the plus`);
}
if (problems(`<p>from $246 a night</p>`, 'hotels.html').length !== 0) failures.push('self-test: hotels.html own rates must be left alone');
if (problems(`<p>from $246 a night</p>`, 'index.html').length === 0) failures.push('self-test: the same text on another page must be caught');
if (problems(`<p>$75 flat travel fee, $40 a game, $${top.slice(1)}+</p>`, 'x.html').length !== 0) failures.push('self-test: fixed prices must be left alone');

if (failures.length) {
  console.error(`plus-signs: ${failures.length} problem(s)`);
  for (const f of failures.slice(0, 60)) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`plus-signs: OK - ${pages} pages + ${files.length - pages} llms files read, ${plusSeen} starting prices carry the plus, ${samples.length + 3} self-test cases red-then-green`);
