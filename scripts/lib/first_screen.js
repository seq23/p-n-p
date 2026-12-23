'use strict';
/**
 * The first screen of every service page (22 Dec 2026 ranking panel): heading, one paragraph,
 * price, button, then a picture. On a phone the old service template opened with a box of advice
 * above its own heading, and the first picture was about six screens down.
 *
 * data/content/first_screen.json names each page's picture and caption. A real job (touched up or
 * not) is captioned "Our real setup"; an AI picture "What we can set up for you", never a city or
 * an event as if it happened (owner, 24 Nov 2026). The caption is body text under the picture.
 *
 *   block(rel)     the picture block a generator puts straight after its button row
 *                  (scripts/lib/service_pages.js heroBlock, scripts/generators/build_focus_pages.js);
 *   apply(html)    the same for the older service pages, plus the box of advice moved below it
 *                  (scripts/install_first_screen.js, in build:finish);
 *   honest(html)   the AI birthday picture's true description, wherever it is shown.
 */
const path = require('path');
const DATA = require(path.join(__dirname, '../../data/content/first_screen.json'));

const OPEN = '<!--first-photo-->';
const CLOSE = '<!--/first-photo-->';
const BLOCK_RE = /<!--first-photo-->[\s\S]*?<!--\/first-photo-->/;
const REC_RE = /<div class="info-panel recommendation-summary"[^>]*>[\s\S]*?<\/div>/;
const attr = (s) => String(s).replace(/&(?!#?[a-z0-9]+;)/gi, '&amp;').replace(/"/g, '&quot;');

function block(rel) {
  const p = DATA.pages[rel];
  if (!p) throw new Error(`first_screen: data/content/first_screen.json names no picture for ${rel}`);
  const lead = p.real ? DATA.captions.real : DATA.captions.example;
  const note = p.note ? `${lead}: ${p.note}` : lead;
  return `${OPEN}<div class="first-photo" data-first-photo="${p.real ? 'real' : 'example'}"><img src="/${p.file}" alt="${attr(p.alt)}" width="${p.width}" height="${p.height}" fetchpriority="high" decoding="async"/><p class="photo-note">${attr(note)}.</p></div>${CLOSE}`;
}

/** Where the end of the first button row after the page's <h1> is, or -1. */
function afterButtonRow(html) {
  const h1 = html.indexOf('<h1', Math.max(0, html.indexOf('<main')));
  const row = /<div class="btn-row[^"]*"[^>]*>/g;
  row.lastIndex = h1;
  const m = h1 < 0 ? null : row.exec(html);
  return m ? html.indexOf('</div>', m.index) + 6 : -1;
}

function apply(html, rel) {
  let out = html.replace(BLOCK_RE, '');
  const at = afterButtonRow(out);
  if (at < 6) throw new Error(`first_screen: ${rel} has no button row under its heading`);
  out = out.slice(0, at) + block(rel) + out.slice(at);
  // The advice box goes under the heading block, when the template put it above.
  const rec = out.match(REC_RE);
  const h1 = out.indexOf('<h1');
  if (rec && rec.index < h1) {
    const hero = /<div><span class="eyebrow">[^<]*<\/span><h1>/.exec(out);
    if (!hero) throw new Error(`first_screen: ${rel} has its advice box above a heading block of an unknown shape`);
    let depth = 0;
    const tag = /<div\b|<\/div>/g;
    tag.lastIndex = hero.index;
    let end = -1;
    for (let m = tag.exec(out); m; m = tag.exec(out)) {
      depth += m[0] === '</div>' ? -1 : 1;
      if (!depth) { end = m.index + 6; break; }
    }
    if (end < 0) throw new Error(`first_screen: ${rel} heading block does not close`);
    out = out.slice(0, rec.index) + out.slice(rec.index + rec[0].length, end) + rec[0] + out.slice(end);
  }
  // A page about one service opens the form with that service already chosen.
  const { service } = DATA.pages[rel];
  if (service) {
    out = out.replace(/<main\b[\s\S]*<\/main>/, (main) => main.replace(/href="\/request"/g, `href="/request?service=${service}"`));
  }
  return out;
}

/** The AI birthday picture never reads as a job in a named city. */
function honest(html) {
  const { file, alt } = DATA.example_picture;
  if (!html.includes(file)) return html;
  const f = file.replace(/[.]/g, '\\.');
  const note = `<p class="photo-note">${DATA.captions.example}.</p>`;
  let out = html.replace(new RegExp(`(<img src="/${f}" alt=")[^"]*("[^>]*>)(?:<p class="photo-note">[^<]*</p>)?`, 'g'), (_, a, b) => `${a}${attr(alt)}${b}${note}`);
  // The share picture's description, when this is the share picture.
  if (new RegExp(`property="og:image" content="[^"]*${f}"`).test(out)) {
    out = out.replace(/((?:property="og:image:alt"|name="twitter:image:alt") content=")[^"]*(")/g, (_, a, b) => `${a}${attr(alt)}${b}`);
  }
  return out;
}

module.exports = { DATA, OPEN, CLOSE, BLOCK_RE, block, apply, honest };
