#!/usr/bin/env node
/**
 * No two published pages share a <title> (Ahrefs Site Audit "Duplicate pages without canonical /
 * duplicate title", 21 Dec 2026: four /questions/ pages shared two titles because the shared
 * search-loop engine wrote the same short title lead for different searches).
 * Reads the built .html pages at the repo root and in the public folders, never data/ snapshots,
 * templates or reports. Fewer than 60 pages read, or a page with no <title>, is a failure.
 * Self-test: a broken sample (two pages, one title) must fail before the real run counts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKIP = new Set(['node_modules', 'data', 'templates', 'reports', 'docs', 'workers', 'functions', 'scripts', '.git', '.github', 'config', 'migrations', 'distribution_scripts', 'artifacts']);

export function findDuplicates(pages) {
  const byTitle = new Map();
  const missing = [];
  for (const [file, html] of pages) {
    const m = /<title>([^<]*)<\/title>/i.exec(html);
    const t = m ? m[1].replace(/\s+/g, ' ').trim() : '';
    if (!t) { missing.push(file); continue; }
    if (!byTitle.has(t)) byTitle.set(t, []);
    byTitle.get(t).push(file);
  }
  return { missing, dupes: [...byTitle].filter(([, v]) => v.length > 1) };
}

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(path.join(dir, e.name), out); }
    else if (e.name.endsWith('.html')) out.push(path.join(dir, e.name));
  }
}

function main() {
  const broken = findDuplicates([['a.html', '<title>Same</title>'], ['b.html', '<title>Same</title>']]);
  if (broken.dupes.length !== 1) throw new Error('self-test: two pages with one title were not caught');
  const files = [];
  walk(ROOT, files);
  const pages = files.map((f) => [path.relative(ROOT, f), fs.readFileSync(f, 'utf8')]);
  if (pages.length < 60) throw new Error(`only ${pages.length} pages read: the check saw nothing`);
  const { missing, dupes } = findDuplicates(pages.filter(([f]) => !/^(404|5f1f13a4)/.test(path.basename(f))));
  const bad = [];
  for (const [t, v] of dupes) bad.push(`duplicate title "${t}": ${v.join(', ')}`);
  for (const f of missing) bad.push(`no <title>: ${f}`);
  if (bad.length) { console.error(`UNIQUE_TITLES_FAILED\n${bad.join('\n')}`); process.exit(1); }
  console.log(`unique-titles: ${pages.length} pages, every title unique`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
