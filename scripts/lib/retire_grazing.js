'use strict';
/**
 * Grazing tables are retired (owner, 21 Dec 2026: "take away the grazing table option we will
 * no longer offer that"). This module is the ONE place that knows how to take the old words out
 * of a page that an earlier build stamped them into, so a rebuild can never bring them back:
 *
 *  - footerWithoutGrazing(html): the Explore-column links, run by applySiteChrome();
 *  - retireGrazing(html, offers): everything else (related lists, FAQ items, sections, schema
 *    offers and questions, sentences, list items), run by scripts/retrofit_retire_grazing.js.
 *
 * Both are idempotent (a page with no grazing comes back byte-identical). Anything the rules
 * cannot read safely is left in place and listed by leftovers(), so a person fixes it by hand
 * and validate:grazing-retired fails the build until nothing is left.
 *
 * The retired price card (data/offers/services.json retiredServices.grazing) and the admin's
 * code that reads old grazing requests are NOT touched here: they live outside the public pages.
 */

const G = /graz/i;
const GA = /graz/ig;

// A footer or menu link whose text is about grazing: <a ...>Grazing &amp; Styled Events</a>.
const ANCHOR_RE = /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*<\/a>/g;
function footerWithoutGrazing(html) {
  return html.replace(/(<div class="footer-title">Explore<\/div>\s*<div class="footer-list">)([\s\S]*?)(<\/div>)/, (w, a, list, z) => {
    const kept = list.replace(ANCHOR_RE, (m) => (G.test(m) ? '' : m));
    return a + kept + z;
  });
}

// One grazing noun phrase, whatever the person or the model called it.
const NOUN = '(?:(?:professional|styled|custom|beautiful)\\s+)?grazing(?:[- ]tables?)?(?:\\s+(?:styling|setups?|arrangements?|presentation|services?))?(?:\\s+and\\s+styled\\s+event\\s+(?:decor|presentation|setups?))?(?:\\s+and\\s+charcuterie\\s+tables?)?';
const RULES = [
  // "A, B, and grazing tables" -> "A and B"
  [new RegExp(`, ([^,;.<>"]+?), and ${NOUN}`, 'ig'), ' and $1'],
  // "A, grazing tables, B" and "A, grazing tables and B" -> "A, B" / "A and B"
  [new RegExp(`, ${NOUN}(?=[ ,])`, 'ig'), ''],
  // "A and grazing tables" -> "A"
  [new RegExp(` and ${NOUN}(?![a-z])`, 'ig'), ''],
  // "grazing tables and A" / "grazing tables, A" at the start of a list
  [new RegExp(`\\b${NOUN}(?:,| and) `, 'ig'), ''],
  // "from decor to grazing tables" -> "from decor"
  [new RegExp(` to ${NOUN}(?![a-z])`, 'ig'), '']
];

function scrubList(s) {
  let out = s;
  for (const [re, to] of RULES) out = out.replace(re, to);
  return out;
}

// Drops every sentence that still mentions grazing, when something else is left in the text.
function dropSentences(s) {
  if (!G.test(s)) return s;
  const parts = s.split(/(?<=[.!?])\s+(?=[A-Z<(])/);
  const kept = parts.filter((p) => !G.test(p));
  if (!kept.length) return s;
  return kept.join(' ');
}

const scrubText = (s) => dropSentences(scrubList(s));

// ---- structural pieces -------------------------------------------------------------------

const SECTION_RE = /<section\b[^>]*>(?:(?!<section\b|<\/section>)[\s\S])*?<\/section>/g;
const FAQ_ITEM_RE = /<(div|article)\b[^>]*class="[^"]*\bfaq-item\b[^"]*"[^>]*>(?:(?!<\/\1>)[\s\S])*<\/\1>/g;
const QA_RE = /<h3\b[^>]*>(?:(?!<\/h3>)[\s\S])*<\/h3>(?:\s*<p\b[^>]*>(?:(?!<\/p>)[\s\S])*<\/p>)+/g;
const LI_RE = /<li\b[^>]*>(?:(?!<li\b|<\/li>)[\s\S])*<\/li>/g;
const NOTE_CARD_RE = /<div class="card"><div class="card-body"><h3>[^<]*<\/h3>(?:(?!<\/div>)[\s\S])*<\/div><\/div>/g;
const P_RE = /(<p\b[^>]*>)((?:(?!<\/p>)[\s\S])*)(<\/p>)/g;
const META_RE = /(<meta\b[^>]*\bcontent=")([^"]*)(")/g;
const JSON_LD_RE = /(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/g;

function sectionHeadHasGrazing(section) {
  const h = /<h2\b[^>]*>([\s\S]*?)<\/h2>/.exec(section);
  // A section that carries the page's cards, price grid or a form is never dropped whole for what its
  // heading says: its grazing card/item goes, the rest stays (the heading is left for a person).
  if (/class="(?:cards-grid|pricing-grid)\b|<form\b/.test(section)) return false;
  return !!h && G.test(h[1]);
}

// ---- schema.org ---------------------------------------------------------------------------

function offerFor(s, domain) {
  return {
    '@type': 'Offer',
    name: s.name,
    url: `${domain}${String(s.slug).replace(/\.html$/, "")}`,
    description: s.summary,
    priceSpecification: {
      '@type': 'PriceSpecification',
      priceCurrency: 'USD',
      minPrice: Number(String(s.price).replace(/[^0-9]/g, '')),
      valueAddedTaxIncluded: false
    }
  };
}

function cleanJson(node, offers, domain) {
  if (Array.isArray(node)) {
    return node
      .filter((x) => !(x && typeof x === 'object' && typeof x.name === 'string' && G.test(x.name)))
      .map((x) => cleanJson(x, offers, domain));
  }
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === 'makesOffer' && Array.isArray(v) && offers) out[k] = Object.values(offers.services).map((s) => offerFor(s, domain));
      else out[k] = cleanJson(v, offers, domain);
    }
    return out;
  }
  if (typeof node === 'string' && G.test(node) && !/^https?:\/\//.test(node)) return scrubText(node);
  return node;
}

function cleanJsonLd(html, offers, domain) {
  return html.replace(JSON_LD_RE, (w, a, body, z) => {
    if (!G.test(body) && !(offers && /"makesOffer"/.test(body))) return w;
    let data;
    try { data = JSON.parse(body); } catch { return w; }
    const next = JSON.stringify(cleanJson(data, offers, domain));
    return next === body ? w : a + next + z;
  });
}

// ---- the whole page -------------------------------------------------------------------------

function retireGrazing(html, offers, domain = 'https://porchandparty901.com') {
  let out = footerWithoutGrazing(html);
  out = cleanJsonLd(out, offers, domain);
  out = out.replace(SECTION_RE, (m) => (sectionHeadHasGrazing(m) ? '' : m));
  out = out.replace(FAQ_ITEM_RE, (m) => (G.test(m) ? '' : m));
  out = out.replace(NOTE_CARD_RE, (m) => (G.test(m) ? '' : m));
  out = out.replace(QA_RE, (m) => (G.test(m) ? '' : m));
  out = out.replace(/(<h2\b[^>]*>)More on grazing tables and styled events(<\/h2>)/g, '$1More on party decor in Memphis$2');
  out = out.replace(LI_RE, (m) => (G.test(m) ? '' : m));
  out = out.replace(P_RE, (w, a, inner, z) => (G.test(inner) ? a + scrubText(inner) + z : w));
  out = out.replace(META_RE, (w, a, v, z) => (G.test(v) && !/^https?:/.test(v) ? a + scrubText(v) + z : w));
  return out;
}

// What a rule could not read safely: [{ line, text }] for each place that still says grazing.
function leftovers(html) {
  const out = [];
  let m;
  const re = new RegExp(GA.source, 'gi');
  let last = -1000;
  while ((m = re.exec(html))) {
    if (m.index - last < 120) continue;
    last = m.index;
    out.push({ at: m.index, text: html.slice(Math.max(0, m.index - 60), m.index + 90).replace(/\s+/g, ' ') });
  }
  return out;
}

module.exports = { retireGrazing, footerWithoutGrazing, leftovers, scrubText, GRAZING_RE: G };
