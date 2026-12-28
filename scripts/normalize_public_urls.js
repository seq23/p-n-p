#!/usr/bin/env node
/**
 * Normalize every public link this site emits about itself to the form the
 * origin actually serves with a 200.
 *
 * Two things are normalized, both of them "the form the edge answers":
 *   - self-referential URLs, to the extensionless 200-serving form;
 *   - mailto: anchors, wrapped in Cloudflare's `<!--email_off-->` opt-out so
 *     the edge stops rewriting them into `/cdn-cgi/l/email-protection`, which
 *     answers 404. See scripts/lib/site_url.js for the measurement.
 *
 * WHY THIS IS A BUILD PASS AND NOT A ONE-OFF EDIT
 * ----------------------------------------------
 * Ten different scripts in this repo write a URL or an href into a published
 * page: `templates/page-shell.js`, the section-index builder, the related-nav
 * retrofit, three thin/root/answer-card retrofits, the 404 builder, and the
 * sitemap generator. Chasing the `.html` form out of each of them individually
 * leaves ten independent lists that have to stay in agreement, which is the
 * failure mode this repo has already been bitten by. Instead every emitter is
 * allowed to write whatever it likes and this pass — the last writer before a
 * page is published, alongside `install_clarity.js` and
 * `build_related_navigation.js` — decides the public form, from the single
 * definition in `scripts/lib/site_url.js`.
 *
 * so this pass is guarded rather than trusted.
 *
 * It is idempotent: running it twice changes nothing the second time, which is
 * what makes it safe to leave at the end of `build:all`.
 *
 * It never removes markup, so it cannot strip the Clarity tag or the
 * related-pages block that `validate:retrofit-integrity` protects.
 *
 * Usage:
 *   node scripts/normalize_public_urls.js            # rewrite in place
 *   node scripts/normalize_public_urls.js --check    # report only, exit 1 if work remains
 */

const fs = require('fs');
const path = require('path');
const { normalizeHtmlUrls, normalizeTextUrls } = require('./lib/site_url');
// Public plain-text files at the site root that name site URLs (see normalizeTextUrls).
const TEXT_FILES = ['llms.txt', 'llms-full.txt', 'llms-entities.txt', 'llms-answers.txt', 'llms-services.txt', 'robots.txt'];

const ROOT = path.resolve(__dirname, '..');
// data/ holds kept records, never published pages: retired copies (so a fold can be undone) and
// search-loop snapshots named by their hash. Rewriting their links would change the record.
const SKIP = new Set(['node_modules', '.git', '.pages-output', '.build', 'dist', '.clarity', 'data']);
const CHECK_ONLY = process.argv.includes('--check');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

const files = walk(ROOT);
if (!files.length) {
  console.error('NORMALIZE PUBLIC URLS FAILED: walked the tree and found zero HTML files. The scan is broken, not the site.');
  process.exit(1);
}

const textFiles = TEXT_FILES.map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f));
if (textFiles.length !== TEXT_FILES.length) {
  console.error(`NORMALIZE PUBLIC URLS FAILED: expected ${TEXT_FILES.length} public text files, found ${textFiles.length}.`);
  process.exit(1);
}

const changed = [];
for (const file of [...files, ...textFiles]) {
  const before = fs.readFileSync(file, 'utf8');
  const after = file.endsWith('.txt') ? normalizeTextUrls(before) : normalizeHtmlUrls(before);
  if (after === before) continue;
  changed.push(path.relative(ROOT, file));
  if (!CHECK_ONLY) fs.writeFileSync(file, after);
}

if (CHECK_ONLY) {
  if (changed.length) {
    console.error(`PUBLIC LINK FORM: ${changed.length} of ${files.length} page(s) still emit a redirecting URL form or an unprotected mailto: anchor:`);
    for (const rel of changed.slice(0, 25)) console.error(`- ${rel}`);
    process.exit(1);
  }
  console.log(`PUBLIC LINK FORM: OK (${files.length} page(s) already emit only links the origin serves directly)`);
} else {
  console.log(`PUBLIC LINK FORM: normalized ${changed.length} of ${files.length} page(s) to the 200-serving link form`);
}
