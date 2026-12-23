#!/usr/bin/env node
'use strict';
/**
 * Puts the heading, one paragraph, the button and a picture first on the service pages no
 * generator renders whole, and gives the AI birthday picture its honest description on every
 * page that shows it (scripts/lib/first_screen.js; pictures in data/content/first_screen.json).
 * Runs in build:finish, before the chrome pass. Idempotent. --check exits 1 when a page would change.
 */
const fs = require('fs');
const path = require('path');
const FS1 = require('./lib/first_screen');
const SP = require('./lib/service_pages');
const FP = require('./lib/focus_pages');
const { publishedPages } = require('./install_contact_surface');

const ROOT = path.resolve(__dirname, '..');
// These carry the block from their own renderer.
const RENDERED = new Set([...FP.PAGES, ...FP.HOTEL_PAGES, ...FP.PARTY_PAGES, ...SP.PAGES].map((p) => p.file));

function plan() {
  const out = [];
  const pages = publishedPages();
  if (pages.length < 20) throw new Error(`first-screen: only ${pages.length} published pages read; the read is broken, not the site`);
  for (const rel of pages) {
    const before = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    let after = before;
    if (FS1.DATA.pages[rel] && !RENDERED.has(rel)) after = FS1.apply(after, rel);
    after = FS1.honest(after);
    out.push([rel, before, after]);
  }
  return out;
}

module.exports = { plan, RENDERED };
if (require.main === module) {
  const changed = plan().filter(([, b, a]) => a !== b);
  if (process.argv.includes('--check')) {
    if (changed.length) { console.error(`first-screen: ${changed.map(([r]) => r).join(', ')} would change (run node scripts/install_first_screen.js)`); process.exit(1); }
    console.log('first-screen: up to date');
  } else {
    for (const [rel, , after] of changed) fs.writeFileSync(path.join(ROOT, rel), after);
    console.log(`first-screen: ${changed.length} page(s) written`);
  }
}
