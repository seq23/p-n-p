'use strict';
/**
 * Takes the retired grazing tables out of every published page (rules in scripts/lib/retire_grazing.js).
 * Idempotent: a second run changes nothing. Prints what it changed and what it could not read.
 *   node scripts/retrofit_retire_grazing.js            write
 *   node scripts/retrofit_retire_grazing.js --check    write nothing, exit 1 if any page would change
 */
const fs = require('fs');
const path = require('path');
const { publishedPages } = require('./install_contact_surface');
const { retireGrazing, leftovers } = require('./lib/retire_grazing');

const ROOT = path.resolve(__dirname, '..');
const offers = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/offers/services.json'), 'utf8'));
const check = process.argv.includes('--check');

const changed = [];
const left = [];
for (const rel of publishedPages()) {
  const abs = path.join(ROOT, rel);
  const html = fs.readFileSync(abs, 'utf8');
  const out = retireGrazing(html, offers);
  if (out !== html) { changed.push(rel); if (!check) fs.writeFileSync(abs, out); }
  for (const l of leftovers(out)) left.push(`${rel}: ${l.text}`);
}
console.log(`retire-grazing: ${changed.length} page(s) ${check ? 'would change' : 'changed'}, ${left.length} place(s) left to read by hand`);
if (process.env.LEFT) fs.writeFileSync(process.env.LEFT, left.join('\n') + '\n');
if (check) for (const rel of changed.slice(0, 20)) console.log(`  would change: ${rel}`);
if (check && changed.length) process.exit(1);
