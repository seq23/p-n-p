#!/usr/bin/env node
'use strict';
// The search-loop drafts (data/search-loop/drafts/*.json) are the saved text of pages the engine
// already published. They were written when grazing tables were sold and before the higher
// starting prices, so a re-render from one would bring both back. This pass keeps them in step:
// it drops grazing sentences and fact rows, and moves every old price to the current one with a "+".
// Usage: node scripts/retrofit_drafts_prices.js [--check]
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'data/search-loop/drafts');
const CHECK = process.argv.includes('--check');
const GRAZE = /graz/i;
// The current starting prices come from the data files (never typed here).
const PP = require('./lib/porch_packages.js');
const PK = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/offers/porch_packages.json'), 'utf8'));
const NOW = { stoop: PP.fromMoney(PP.priceOf(PK, 'fall', 'stoop')), showstopper: PP.fromMoney(PP.priceOf(PK, 'fall', 'showstopper')) };

// Old price -> current starting price, only where the sentence says what it is.
const RULES = [
  // party and hotel decor: Basic 450, Luxury 750, Signature 1,500
  [/(start(?:s|ing)? at|from) \$300\b(?!\+)/gi, (m, a) => `${a} $450+`],
  [/\$300 to \$(?:500|750)\b(?!\+)/g, () => '$450+ to $750+'],
  [/(start(?:s|ing)? at|from) \$500\b(?!\+)/gi, (m, a) => `${a} $750+`],
  [/(start(?:s|ing)? at|from) \$1,000\b(?!\+)/gi, (m, a) => `${a} $1,500+`],
  [/\$450 to \$750\b(?!\+)/g, () => '$450+ to $750+'],
  // fall porch: Stoop 600 ... Showstopper 1,450
  [/Stoop package at \$350\b/g, () => `Stoop package at ${NOW.stoop}`],
  [/Showstopper package at \$1,200\b/g, () => `Showstopper package at ${NOW.showstopper}`],
  [/(start(?:s|ing)? at|from) \$350\b(?!\+)/gi, (m, a) => `${a} $600+`],
  [/(start(?:s|ing)? at|from) \$450\b(?!\+)/gi, (m, a) => `${a} $450+`],
];

// A sentence that mentions grazing goes whole; a heading, question or fact row that does goes with its block.
const dropSentences = (v) => (v.match(/[^.!?]+[.!?]+\s*|[^.!?]+$/g) || [v]).filter((x) => !GRAZE.test(x)).join('').trim();

function fix(v) {
  if (typeof v === 'string') {
    let s = GRAZE.test(v) ? dropSentences(v) : v;
    for (const [re, to] of RULES) s = s.replace(re, to);
    return s;
  }
  if (Array.isArray(v)) {
    const keep = v.filter((x) => typeof x !== 'object' || x === null || !GRAZE.test(JSON.stringify(x.heading || x.q || x.claim || '')));
    return keep.map((x) => fix(x, false)).filter((x) => x !== '');
  }
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) o[k] = fix(v[k]);
    return o;
  }
  return v;
}

let changed = 0;
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.json')).sort()) {
  const p = path.join(DIR, f);
  const raw = fs.readFileSync(p, 'utf8');
  const out = JSON.stringify(fix(JSON.parse(raw)), null, raw.includes('\n  "') ? 2 : 0) + (raw.endsWith('\n') ? '\n' : '');
  if (out !== raw) {
    changed++;
    if (!CHECK) fs.writeFileSync(p, out);
  }
}
console.log(`drafts: ${changed} file(s) ${CHECK ? 'would change' : 'written'}`);
process.exit(CHECK && changed ? 1 : 0);
