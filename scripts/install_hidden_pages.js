#!/usr/bin/env node
'use strict';
/**
 * Hidden pages (22 Dec 2026 ranking panel): off-topic question pages that stay on disk and answer
 * at their address, but carry noindex, point to the page a Memphis reader wants, and are linked
 * from nowhere. The list is data/search_intelligence/hidden_pages.json; take a row out, rerun
 * build:finish and build:sitemap, and the page is back.
 *
 * Also drops links to hidden or folded pages from the search engine's own "Related questions"
 * block (<!-- search-loop:related -->), which no other pass owns while the engine is switched off.
 * Idempotent. --check exits 1 when a page would change.
 */
const fs = require('fs');
const path = require('path');
const HC = require('./lib/hub_consolidation');

const ROOT = path.resolve(__dirname, '..');
const DATA = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/search_intelligence/hidden_pages.json'), 'utf8'));
const { EXCLUDE } = require('./lib/unpublished');
const HIDDEN = new Set(DATA.pages.map((p) => p.url));
const ROBOTS_RE = /<meta\b[^>]*name="robots"[^>]*>/i;
const NOTE_RE = /<p class="muted" data-hidden-survivor>[\s\S]*?<\/p>/;
const RELATED_RE = /<!-- search-loop:related -->[\s\S]*?<!-- \/search-loop:related -->/g;

function hide(html, survivor, rel) {
  if (!ROBOTS_RE.test(html)) throw new Error(`${rel}: no robots meta to set`);
  const note = `<p class="muted" data-hidden-survivor>Planning a party in Memphis? <a href="${survivor}">See what Porch &amp; Party sets up</a>.</p>`;
  let out = html.replace(ROBOTS_RE, '<meta content="noindex,follow" name="robots"/>').replace(NOTE_RE, '');
  if (!/<\/h1>/.test(out)) throw new Error(`${rel}: no heading to put the link under`);
  return out.replace('</h1>', () => `</h1>${note}`);
}

function dropRelated(html) {
  return html.replace(RELATED_RE, (blk) => {
    const next = blk.replace(/<li>\s*<a\b[^>]*href="([^"]+)"[^>]*>[\s\S]*?<\/a>\s*<\/li>/g, (li, href) => {
      const p = href.replace(/^https:\/\/porchandparty901\.com/, '').replace(/[?#].*$/, '');
      return HIDDEN.has(p) || HC.isRetiredUrl(p) ? '' : li;
    });
    return /<li>/.test(next) ? next : '';
  });
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || (dir === ROOT && EXCLUDE.has(e.name)) || (dir === ROOT && e.name === 'templates')) continue;
    if (e.isDirectory()) walk(path.join(dir, e.name), out);
    else if (e.name.endsWith('.html')) out.push(path.relative(ROOT, path.join(dir, e.name)));
  }
  return out;
}

function plan() {
  if (!DATA.pages.length) return [];
  const byFile = new Map(DATA.pages.map((p) => [p.file, p]));
  for (const f of byFile.keys()) if (!fs.existsSync(path.join(ROOT, f))) throw new Error(`hidden-pages: ${f} is listed but not on disk`);
  return walk(ROOT).map((rel) => {
    const before = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    let after = dropRelated(before);
    if (byFile.has(rel)) after = hide(after, byFile.get(rel).survivor, rel);
    return [rel, before, after];
  });
}

module.exports = { DATA, HIDDEN, hide, dropRelated, plan, walk };
if (require.main === module) {
  const changed = plan().filter(([, b, a]) => a !== b);
  if (process.argv.includes('--check')) {
    if (changed.length) { console.error(`hidden-pages: ${changed.map(([r]) => r).join(', ')} would change (run node scripts/install_hidden_pages.js)`); process.exit(1); }
    console.log('hidden-pages: up to date');
  } else {
    for (const [rel, , after] of changed) fs.writeFileSync(path.join(ROOT, rel), after);
    console.log(`hidden-pages: ${DATA.pages.length} hidden, ${changed.length} page(s) written`);
  }
}
