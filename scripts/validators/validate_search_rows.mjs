#!/usr/bin/env node
/**
 * validate:search-rows. Faults the site search check found on 23 Dec 2026, kept from returning:
 *   - a question page whose schema carries a question or answer the page does not show;
 *   - an empty answer, or a sentence cut at "Mt." (Mt. Moriah Station);
 *   - a service page whose schema carries a price the page does not show;
 *   - a service page whose title does not name Porch & Party.
 * A page set that reads as empty fails.
 * It also warns, without failing, on a sitemap page whose title is over the 65 characters the search check
 * allows (row b1): adding "| Porch & Party" for the rule above is what pushed two titles over on 23 Dec 2026.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const list = (dir, ext) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f}`);
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'" };
const clean = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&(amp|lt|gt|quot|#39|#x27);/g, (m) => ENTITIES[m]).replace(/\s+/g, ' ').trim();
const visible = (html) => clean(html.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/g, ' '));
const CUT = /\bMt\.$|\bMt\. (?!Moriah)[A-Z]|^Moriah Station|(?<!\bMt)[.!?] Moriah Station/;

function nodes(html, rel, errors) {
  const out = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    out.push(n);
    Object.values(n).forEach(walk);
  };
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { walk(JSON.parse(m[1])); } catch { errors.push(`${rel}: schema is not readable JSON`); }
  }
  return out;
}

const errors = [];

const questions = list('questions', '.html').filter((f) => !f.endsWith('/index.html'));
let answers = 0;
for (const rel of questions) {
  const html = read(rel);
  const body = visible(html);
  for (const node of nodes(html, rel, errors)) {
    if (node['@type'] !== 'Question') continue;
    answers += 1;
    const q = clean(String(node.name || ''));
    const a = clean(String(node.acceptedAnswer?.text || ''));
    if (!a) errors.push(`${rel}: empty answer to "${q}"`);
    else if (!body.includes(q) || !body.includes(a)) errors.push(`${rel}: the schema has a question or answer the page does not show: "${q}"`);
    if (CUT.test(a)) errors.push(`${rel}: answer cut at "Mt.": "${a.slice(-60)}"`);
  }
}

// Only drafts with a built page: an unpublished draft shows nobody anything.
const drafts = list('data/search-loop/drafts', '.json').filter((f) => questions.includes(`questions/${path.basename(f, '.json')}.html`));
for (const rel of drafts) {
  const d = JSON.parse(read(rel));
  const texts = [d.direct_answer, d.meta_description,
    ...(d.sections || []).flatMap((s) => [...(s.paragraphs || []), ...(s.bullets || [])]),
    ...(d.faq || []).map((f) => f.a)].filter((t) => t !== undefined);
  for (const t of texts) {
    if (!t.trim()) errors.push(`${rel}: empty text`);
    else if (CUT.test(t.trim())) errors.push(`${rel}: text cut at "Mt.": "${t.slice(-60)}"`);
  }
}

// The drafting model is told what we do not do, in both places it reads the business from.
const LIMIT = 'Porch & Party does not offer full-service party or wedding planning, book venues, cater or coordinate an event.';
const config = JSON.parse(read('search-loop.config.json'));
if (!String(config.voice).includes(LIMIT)) errors.push('search-loop.config.json: the voice no longer says what we do not offer');
if (!(config.product?.facts || []).includes(LIMIT)) errors.push('search-loop.config.json: the facts no longer say what we do not offer');

const services = list('services', '.html');
let prices = 0;
for (const rel of services) {
  const html = read(rel);
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1] || '';
  if (!clean(title).includes('Porch & Party')) errors.push(`${rel}: the title does not name Porch & Party: "${title}"`);
  const shown = new Set((visible(html).match(/\$\s?\d[\d,]*/g) || []).map((x) => Number(x.replace(/[^0-9]/g, ''))));
  for (const node of nodes(html, rel, errors)) {
    for (const key of ['price', 'minPrice']) {
      if (node[key] === undefined) continue;
      prices += 1;
      if (!shown.has(Number(node[key]))) errors.push(`${rel}: schema ${key} ${node[key]} is not shown on the page`);
    }
  }
}

for (const [, url] of read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)) {
  const p = new URL(url).pathname.slice(1);
  const rel = [p || 'index.html', `${p}.html`, `${p.replace(/\/$/, '')}/index.html`].find((r) => fs.existsSync(path.join(ROOT, r)) && fs.statSync(path.join(ROOT, r)).isFile());
  if (!rel) continue;
  const title = clean(read(rel).match(/<title>([^<]*)<\/title>/)?.[1] || '');
  if (title.length > 65) console.warn(`validate:search-rows WARN: ${rel}: title is ${title.length} characters (the search check allows 65): ${title}`);
}

if (!questions.length || !answers || !drafts.length || !services.length || !prices) {
  errors.push(`read too little: ${questions.length} question pages, ${answers} answers, ${drafts.length} drafts, ${services.length} service pages, ${prices} prices`);
}
if (errors.length) {
  console.error(errors.join('\n'));
  console.error(`validate:search-rows FAIL (${errors.length})`);
  process.exit(1);
}
console.log(`validate:search-rows PASS: ${questions.length} question pages, ${answers} answers, ${drafts.length} drafts, ${services.length} service pages, ${prices} schema prices`);
