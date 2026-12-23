'use strict';
/**
 * The one definition of the site header (desktop row + mobile menu panel), the
 * footer Rentals link and the nav stylesheet link, for every published page.
 *
 * Owner ruling 2026-10-13: the nav is Porch · Celebrations (Grazing Tables was in it from the
 * four-services ruling of 2026-10-21 until the owner retired grazing on 21 Dec 2026) ·
 * Rentals · Pricing · How It Works · FAQ (FAQ added by owner ruling 2026-10-17), then "Book online" (was
 * "Request a Quote" until 2026-10-21; also visible beside the menu button on phones) and
 * "Call or text 901-355-1518", identical on EVERY page, frozen ones included.
 *
 * Owner ruling 2026-10-15, retargeted 2026-10-18: every quote call-to-action opens the quote form
 * (services.json quoteUrl, the site's own /request page, same tab) directly - the header
 * button and every in-body "Request a Quote" / "Start Your Request" / "Check
 * My Date" link. /contact stays (email, phone, the form button) and is linked
 * only as "Contact". retargetQuoteCtas() moves any quote CTA still pointing at
 * /contact onto the form; it runs inside applySiteChrome(), so it reaches the
 * frozen pages the same chrome-only way the header does.
 * "Party Planning" is not in the header; the planner page keeps its footer link
 * (scripts/lib/contact_surface.js) and its links from the services index/hubs.
 *
 * Who uses it:
 *   - templates/page-shell.js (and through it the section indexes and the
 *     rentals page) renders header() natively, so a fresh render already
 *     carries the canonical chrome;
 *   - scripts/install_site_chrome.js applies applySiteChrome() to every
 *     published page (root pages, retrofitted pages and the 110 frozen
 *     authority pages that are never re-rendered), then refreezes only the
 *     frozen routes whose change is chrome-only;
 *   - scripts/validators/validate_site_chrome.js fails when any page's header
 *     or footer differs from what this module renders.
 *
 * No JS: the hamburger is an <a href="#site-menu"> and the panel opens with
 * :target; the inline script swaps in a real <button> (aria-expanded,
 * aria-controls) and adds Esc / backdrop close and the body scroll lock.
 */
const path = require('path');
const offers = require(path.join(__dirname, '../../data/offers/services.json'));
const brand = require('./brand');
const FIRST_SCREEN = require('./first_screen');
const { footerWithoutGrazing } = require('./retire_grazing');

const C = offers.contact;

const NAV_ITEMS = Object.freeze([
  { href: '/services/porch-decorating', label: 'Porch' },
  { href: '/services/party-decor-memphis', label: 'Celebrations' },
  { href: '/rentals/', label: 'Rentals' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/how-it-works', label: 'How It Works' },
  { href: '/faq/', label: 'FAQ' }
]);
// /request is the site's own page, so it opens in the same tab (no target/rel).
// Owner ruling 2026-10-21: the header button reads "Book online" (the /request form books every
// service) and shows at every width, phone included, never only inside the menu.
const QUOTE = Object.freeze({ href: offers.quoteUrl, label: 'Book online', attrs: '' });
/** QUOTE.attrs with its leading space ('' when none), for `<a href="..." class="x"${QUOTE_ATTRS}>`. */
const QUOTE_ATTRS = QUOTE.attrs ? ` ${QUOTE.attrs}` : '';
/** The first word of QUOTE.label: all a phone under 400 px shows of the header's phone-row button. */
const QUOTE_SHORT = QUOTE.label.split(' ')[0];
// The retired Google Form (owner, 2026-10-18): kept as the owner's fallback, linked nowhere.
const RETIRED_FORM_RE = /^https:\/\/(?:forms\.gle\/vHjfKtRRAnGV3HxFA|docs\.google\.com\/forms\/d\/e\/1FAIpQLSfI4EWhRQaR1xYs0QLBIilqyfqn9mvvMkDLybczfFVvhu5gjA\/viewform[^"]*)$/;
const CONTACT_HREF_RE = /^\/contact(?:\.html)?\/?(?:[?#].*)?$/;
// A link whose words ask for a quote, a request or a date check is a quote CTA.
const QUOTE_CTA_LABEL_RE = /\b(?:quote|request|check my date|book)\b/i;
const ANCHOR_RE = /<a\b([^>]*)>([\s\S]*?)<\/a>/g;
const anchorText = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const hrefOf = (attrs) => (attrs.match(/\bhref="([^"]*)"/) || [])[1];
const CALL_LABEL = `Call or text ${C.telephoneDisplay}`;

const MARK = Object.freeze({
  header: 'data-site-chrome="header"',
  css: 'data-site-chrome="css"',
  fonts: 'data-site-chrome="fonts"',
  footerRentals: 'data-footer-link="rentals"',
  footerFaq: 'data-footer-link="faq"',
  footerAboutPage: 'data-footer-link="about"',
  footerAbout: 'data-site-chrome="footer-about"',
  footerCity: 'data-site-chrome="footer-city"',
  legal: 'data-site-chrome="legal"',
  brand: 'data-site-chrome="brand"',
  guides: 'data-site-chrome="footer-guides"',
  priceTools: 'data-site-chrome="price-tools"'
});

/*
 * Memphis guides (owner, 6 Nov 2026 preview review): the hotels guide is a GUIDE, not a service,
 * so it lives in a "Memphis guides" footer column on every page (and the home page's guides
 * section and the hotel-surprise service pages), not in the service pages' related lists
 * (scripts/build_related_navigation.js GUIDE_PAGES). Its URL, canonical and page are unchanged.
 */
const GUIDES = Object.freeze([
  { href: '/hotels', label: 'Romantic hotel rooms in Memphis' },
  { href: '/guides/graduation-party-decorations-at-home-memphis', label: 'Graduation party decorations at home' }
]);
const footerGuides = () => `<div ${MARK.guides}><div class="footer-title">Memphis guides</div><div class="footer-list">${GUIDES.map((g) => `<a href="${g.href}">${g.label}</a>`).join('')}</div></div>`;
const FOOTER_GUIDES_RE = /<div data-site-chrome="footer-guides"><div class="footer-title">Memphis guides<\/div><div class="footer-list">[\s\S]*?<\/div><\/div>/g;

/*
 * The two price tools on /pricing (owner, 6 Nov 2026: "the modules that help people the most"),
 * linked from every page where a person is thinking about price: the home page, the services
 * index and every service page, the FAQ and the request form intro. Porch pages link the porch
 * tool, party and hotel pages the party-room block, the rest both. One line under the page's first
 * call-to-action row (or its dates line when it has none).
 */
const PRICE_TOOLS = Object.freeze({
  porch: { href: '/pricing#price-my-porch', label: 'Price my porch' },
  party: { href: '/request?service=party#request-form', label: 'Request a quote' }
});
function priceToolsFor(rel) {
  const r = String(rel).replace(/\\/g, '/');
  // The home page carries its own quiet "Price my porch" link in the hero (21 Dec 2026, "feels
  // jumbled"): a second "want a price first?" row under it was part of the clutter.
  if (r === 'index.html') return [];
  const home = ['faq/index.html', 'request.html', 'services/index.html'];
  if (!home.includes(r) && !r.startsWith('services/')) return [];
  if (/porch|front-door/.test(r)) return ['porch'];
  if (r.startsWith('services/') && r !== 'services/index.html') return ['party'];
  return ['porch', 'party'];
}
const priceToolsLine = (keys) => `<p class="price-tools-line" ${MARK.priceTools}><span>Want a price first?</span> ${keys.map((k) => `<a class="price-tool-link" href="${PRICE_TOOLS[k].href}">${PRICE_TOOLS[k].label} &rsaquo;</a>`).join(' ')}</p>`;
const PRICE_TOOLS_RE = /<p class="price-tools-line" data-site-chrome="price-tools">[\s\S]*?<\/p>/g;
// The hotels guide, linked in context from the services that fit a hotel-room surprise.
const HOTEL_GUIDE_PAGES = new Set(['services/hotel-room-decor-memphis.html', 'services/party-decor-memphis.html']);
const guideLine = () => `<p class="guide-line" data-site-chrome="guide-link">Planning a hotel surprise? Our guide: <a href="/hotels">Romantic hotel rooms in Memphis &rsaquo;</a></p>`;
const GUIDE_LINE_RE = /<p class="guide-line" data-site-chrome="guide-link">[\s\S]*?<\/p>/g;
function withPriceTools(html, rel) {
  let out = html.replace(PRICE_TOOLS_RE, '').replace(GUIDE_LINE_RE, '');
  const keys = priceToolsFor(rel);
  if (!keys.length) return out;
  const main = out.indexOf('<main');
  const h1 = out.indexOf('<h1', main < 0 ? 0 : main);
  if (h1 < 0) return out;
  let at = -1;
  const row = /<(div|p) class="btn-row[^"]*"[^>]*>/g; row.lastIndex = h1;
  const m = row.exec(out);
  const dates = out.indexOf('data-page-dates', h1);
  // The home page shows it straight under its answer and dates, so it sits on the first screen.
  if (rel === 'index.html' && dates >= 0) at = out.indexOf('</p>', dates) + 4;
  else if (m && (dates < 0 || m.index - dates < 1500)) at = out.indexOf(`</${m[1]}>`, m.index) + m[1].length + 3;
  else if (dates >= 0) at = out.indexOf('</p>', dates) + 4;
  if (at < 4) return out;
  // The first-screen picture comes straight after the button row (scripts/lib/first_screen.js).
  if (out.startsWith(FIRST_SCREEN.OPEN, at)) at = out.indexOf(FIRST_SCREEN.CLOSE, at) + FIRST_SCREEN.CLOSE.length;
  const guide = HOTEL_GUIDE_PAGES.has(String(rel).replace(/\\/g, '/')) ? guideLine() : '';
  return out.slice(0, at) + priceToolsLine(keys) + guide + out.slice(at);
}

const CSS_HREF = '/assets/css/site-nav.css';
// Brand approved 6 Nov 2026 (design system https://claude.ai/artifact/CQE2ok8Mha6jq21LaAqXiu):
// Fraunces 800 (SOFT 100, WONK 1) for the wordmark and every heading, Figtree for everything
// else. Replaces Cormorant Garamond, Great Vibes (retired: no script faces) and Inter.
const FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght,SOFT,WONK@9..144,700..800,0..100,0..1&family=Figtree:wght@400;600;700;800&display=swap';
// The brand layer, linked LAST in <head> so it wins over styles.css, site-nav.css and every
// page's own inline <style> (assets/css/brand.css).
const BRAND_CSS_HREF = '/assets/css/brand.css';
// Any Google Fonts stylesheet link a page carries (the old Cormorant/Great Vibes/Inter one, or
// this module's own): the chrome replaces it with exactly one fontsLink().
const ANY_FONTS_LINK_RE = /<link\b[^>]*href="https:\/\/fonts\.googleapis\.com\/css2\?[^"]*"[^>]*>/g;
const BRAND_LINK_RE = /<link\b[^>]*data-site-chrome="brand"[^>]*>/g;
const RENTALS_FOOTER = `<a href="/rentals/" ${MARK.footerRentals}>Party Game Rentals</a>`;
// Owner ruling 2026-10-17: the consolidated FAQ page is in the header and the footer of every page.
const FAQ_FOOTER = `<a href="/faq/" ${MARK.footerFaq}>FAQ</a>`;
// Her Search Readiness Checklist item c6 (2026-10-25) wants a real About page that the homepage
// links to: an unnamed page with no About is the last thing an answer engine cites. Putting it in
// the Explore list puts it in the footer of every page, the homepage included.
const ABOUT_FOOTER = `<a href="/about" ${MARK.footerAboutPage}>About</a>`;

/*
 * Footer identity and legal row (owner-approved 2026-10-18, professional
 * service-site standard): the description line is brand.SERVICE_SENTENCE, a
 * city line (no hours were given, so none are shown), then the copyright and
 * the legal links. The legal entity (Kerseta LLC) is named only in the Terms
 * and the Privacy Policy, never in the footer. scripts/validation/validate.js
 * pins this on every page.
 */
const LEGAL_YEAR = 2026;
const LEGAL_LINKS = Object.freeze([
  { href: '/privacy-policy', label: 'Privacy Policy' },
  { href: '/terms-and-conditions', label: 'Terms &amp; Conditions' },
  { href: '/terms-and-conditions#rental-cancellation', label: 'Rental &amp; Cancellation Policy' },
  { href: '/rules', label: 'Rules &amp; Responsibilities' },
  { href: '/accessibility', label: 'Accessibility' },
  { href: '/sitemap', label: 'Sitemap' },
  { href: '/privacy-policy#privacy-choices', label: 'Privacy Choices' }
]);
const footerAbout = () => `<p class="muted" ${MARK.footerAbout}>${brand.esc(brand.SERVICE_SENTENCE)}</p><p class="muted" ${MARK.footerCity}>${brand.esc(brand.CITY_LINE)}</p>`;
const legal = () => `<div class="legal" ${MARK.legal}>© ${LEGAL_YEAR} Porch &amp; Party. All rights reserved.`
  + `<nav class="legal-links" aria-label="Legal">${LEGAL_LINKS.map((l) => `<a href="${l.href}">${l.label}</a>`).join('')}</nav></div>`;
const FOOTER_ABOUT_RE = /(<div class="footer-title">Porch &amp; Party<\/div>)<p class="muted"[^>]*>[^<]*<\/p>(?:<p class="muted" data-site-chrome="footer-city">[^<]*<\/p>)?/;
const LEGAL_RE = /<div class="legal"[^>]*>[\s\S]*?<\/div>/;
// Privacy and Terms moved from the Explore list to the legal row.
const EXPLORE_LEGAL_RE = /<a href="\/(?:privacy-policy|terms-and-conditions)(?:\.html)?">(?:Privacy Policy|Terms &amp; Conditions)<\/a>/g;

const PHONE_SVG = '<svg class="pnp-ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path fill="currentColor" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25c1.1.37 2.3.57 3.6.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>';
const BURGER_SVG = '<svg class="pnp-burger" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path class="pnp-burger-open" d="M4 7h16M4 12h16M4 17h16"/><path class="pnp-burger-close" d="M6 6l12 12M18 6L6 18"/></svg>';

// Where a visitor came from, remembered for the request form (owner's Open Loops row, 23 Nov 2026:
// "A booking request is credited to Instagram or Facebook even when the visitor first landed on
// another page"). Rule: a visit that arrives from OUTSIDE the site (another site's referrer, or none)
// and carries a source (?src=, ?utm_source=, or that other site's host name) replaces what is kept;
// a page view inside the site, a reload from inside or a direct visit with no tag never does, so an
// Instagram landing survives browsing and a later bookmark visit, while a newer tagged or outside
// visit (the last touch that brought them back) wins. Kept in sessionStorage "pnp_src": first-party,
// gone when the tab closes, never sent anywhere by itself (the form copies it into a hidden field,
// request-form.mjs FIRST_TOUCH_FILL), and only channel names, never a page path or anything personal.
// Storage blocked (private mode) -> the try swallows it and the request is tagged as before.
const FIRST_TOUCH = '(function(){try{var w=function(x){return String(x||"").toLowerCase().replace(/^www\\./,"");},r="";'
  + 'try{r=document.referrer?new URL(document.referrer).hostname:"";}catch(e){}'
  + 'if(r&&w(r)===w(location.hostname))return;'
  + 'var q=new URLSearchParams(location.search),s=q.get("src")||"",u=q.get("utm_source")||"";'
  + 'if(s||u||r)sessionStorage.setItem("pnp_src",JSON.stringify({s:s.slice(0,60),u:u.slice(0,60),r:r.slice(0,120)}));'
  + '}catch(e){}})();';

// Kept small and dependency-free; it ships inside <header>, so the chrome pass
// carries it to every page exactly as it carries the markup.
const SCRIPT = FIRST_TOUCH + '(function(){var h=document.currentScript&&document.currentScript.parentNode;if(!h)return;'
  + 'var b=h.querySelector("button.pnp-toggle"),a=h.querySelector("a.pnp-toggle"),p=h.querySelector("#site-menu"),k=h.querySelector(".pnp-backdrop"),r=document.documentElement;'
  + 'if(!b||!p)return;b.hidden=false;if(a)a.parentNode.removeChild(a);h.classList.add("pnp-js");'
  + 'function s(o){h.classList.toggle("is-open",o);r.classList.toggle("pnp-lock",o);b.setAttribute("aria-expanded",o?"true":"false");b.setAttribute("aria-label",o?"Close menu":"Open menu");}'
  + 'b.addEventListener("click",function(){s(b.getAttribute("aria-expanded")!=="true");});'
  + 'if(k)k.addEventListener("click",function(){s(false);});'
  + 'p.addEventListener("click",function(e){if(e.target.closest&&e.target.closest("a"))s(false);});'
  + 'document.addEventListener("keydown",function(e){if(e.key==="Escape"&&h.classList.contains("is-open")){s(false);b.focus();}});'
  + 'if(window.matchMedia){var m=window.matchMedia("(min-width: 1024px)");var f=function(){if(m.matches)s(false);};if(m.addEventListener)m.addEventListener("change",f);else if(m.addListener)m.addListener(f);}'
  + '})();';

const norm = (href) => String(href || '').replace(/\.html$/, '').replace(/\/index$/, '/').replace(/(.)\/$/, '$1');

/** The nav item (or the quote button) that names the page at `currentPath`. */
function isCurrent(href, currentPath) {
  return currentPath != null && currentPath !== '' && norm(href) === norm(currentPath);
}

const cur = (href, currentPath) => (isCurrent(href, currentPath) ? ' aria-current="page"' : '');

/** The service a service page is about ('porch' or 'party'), '' on every other page. */
function serviceOf(path) {
  const m = /^\/services\/([a-z0-9-]+)$/.exec(String(path || ''));
  if (!m) return '';
  return /porch|front-door/.test(m[1]) ? 'porch' : 'party';
}
// A service page carries its service on <body> too: brand.css keys its phone first screen on it.
const BODY_SERVICE_RE = /(<body\b[^>]*?)\s+data-service="(?:porch|party)"/;
function withBodyService(html, service) {
  const out = html.replace(BODY_SERVICE_RE, '$1');
  return service ? out.replace(/<body\b/, `<body data-service="${service}"`) : out;
}

function header(currentPath) {
  const items = NAV_ITEMS.map((i) => `<a href="${i.href}"${cur(i.href, currentPath)}>${i.label}</a>`).join('');
  // On a service page every Book button opens the form with that service already chosen.
  const service = serviceOf(currentPath);
  const bookHref = service ? `${QUOTE.href}?service=${service}#request-form` : QUOTE.href;
  const quote = (cls) => `<a href="${bookHref}" class="${cls}"${QUOTE_ATTRS}>${QUOTE.label}</a>`;
  return `<header class="site-header pnp-header" ${MARK.header}><div class="pnp-header-inner">`
    + `<a class="pnp-logo" href="/" aria-label="Porch &amp; Party home"><span class="pp-wordmark" aria-hidden="true">Porch <i>&amp;</i> Party <span class="pp-plaque">901</span></span></a>`
    + `<nav class="site-nav pnp-nav" aria-label="Primary navigation">${items}</nav>`
    + `<div class="pnp-actions">${quote('btn-primary pnp-quote')}`
    + `<a href="${C.telHref}" class="header-call pnp-call" data-contact="header-call">${PHONE_SVG}<span class="pnp-call-lead">Call or text </span><span class="pnp-call-num">${C.telephoneDisplay}</span></a></div>`
    // Under 400 px the phone-row button shows "Book" (the CSS hides " online"); the aria-label keeps
    // its spoken name "Book online", and the link is the same /request (24 Nov 2026, header fit at 320 px).
    // The outer <span> is one flex item: as two items of the inline-flex button, the space before
    // "online" was dropped ("Bookonline", caught by the 414/768 px pixel comparison).
    + `<a href="${bookHref}" class="pnp-book-m" aria-label="${QUOTE.label}"${QUOTE_ATTRS}><span>${QUOTE_SHORT}<span class="pnp-book-rest">${QUOTE.label.slice(QUOTE_SHORT.length)}</span></span></a>`
    + `<a href="${C.telHref}" class="pnp-icon-call" aria-label="${CALL_LABEL}">${PHONE_SVG}</a>`
    + `<a href="#site-menu" class="pnp-toggle" aria-controls="site-menu" aria-label="Open menu">${BURGER_SVG}</a>`
    + `<button type="button" class="pnp-toggle" aria-expanded="false" aria-controls="site-menu" aria-label="Open menu" hidden>${BURGER_SVG}</button>`
    + `</div>`
    + `<div class="pnp-panel" id="site-menu"><nav class="pnp-panel-nav" aria-label="Menu">${items}</nav>`
    + `<p class="pnp-panel-prices">${Object.values(PRICE_TOOLS).map((t) => `<a href="${t.href}">${t.label} &rsaquo;</a>`).join('')}</p>`
    + `${quote('btn-primary pnp-panel-quote')}`
    + `<a href="${C.telHref}" class="pnp-panel-call">${PHONE_SVG}${CALL_LABEL}</a>`
    + `<a href="#" class="pnp-panel-close">Close menu</a></div>`
    + `<div class="pnp-backdrop" aria-hidden="true"></div>`
    + `<script>${SCRIPT}</script></header>`;
}

const cssLink = () => `<link rel="stylesheet" href="${CSS_HREF}" ${MARK.css} />`;
const fontsLink = () => `<link href="${FONTS_HREF.replace(/&/g, '&amp;')}" rel="stylesheet" ${MARK.fonts} />`;
const brandLink = () => `<link rel="stylesheet" href="${BRAND_CSS_HREF}" ${MARK.brand} />`;

/**
 * The brand's <head>: exactly one Google Fonts link (Fraunces + Figtree), where the page's
 * first fonts link was, and exactly one brand.css link straight after the page's last
 * stylesheet (a <link rel="stylesheet"> or an inline <style>), so it wins over all of them.
 * Generators call it on their own output, so a fresh render equals the chrome pass. Idempotent.
 */
function brandHead(html) {
  const end = html.indexOf('</head>');
  if (end < 0) return html;
  let head = html.slice(0, end).replace(BRAND_LINK_RE, '');
  const first = head.search(ANY_FONTS_LINK_RE);
  const stripped = head.replace(ANY_FONTS_LINK_RE, '');
  const at = first < 0 ? stripped.length : first;
  head = stripped.slice(0, at) + fontsLink() + stripped.slice(at);
  let last = -1;
  const STYLE_RE = /<link\b[^>]*rel="stylesheet"[^>]*>|<\/style>/g;
  let m;
  while ((m = STYLE_RE.exec(head))) if (!m[0].includes(MARK.fonts)) last = m.index + m[0].length;
  const put = last < 0 ? head.length : last;
  return head.slice(0, put) + brandLink() + head.slice(put) + html.slice(end);
}

/** The site path a published file serves at: index.html -> /, rentals/index.html -> /rentals/. */
function sitePathOf(rel) {
  const r = rel.replace(/\\/g, '/');
  if (r === 'index.html') return '/';
  if (r.endsWith('/index.html')) return `/${r.slice(0, -'index.html'.length)}`;
  return `/${r.replace(/\.html$/, '')}`;
}

const HEADER_RE = /<header\b[^>]*class="site-header[^"]*"[^>]*>[\s\S]*?<\/header>/;
const EXPLORE_RE = /(<div class="footer-title">Explore<\/div>\s*<div class="footer-list">)([\s\S]*?)(<\/div>)/;
const RENTALS_ANY_RE = /<a\b[^>]*href="\/rentals\/?"[^>]*>[^<]*<\/a>/g;
const FAQ_ANY_RE = /<a\b[^>]*href="\/faq\/?(?:index\.html)?"[^>]*>[^<]*<\/a>/g;
const ABOUT_ANY_RE = /<a\b[^>]*href="\/about(?:\.html|\/)?"[^>]*>[^<]*<\/a>/g;

/** True when an anchor (its attribute string and inner HTML) is a quote call-to-action. */
function isQuoteCta(attrs, inner) {
  const href = hrefOf(attrs);
  const formHref = href === QUOTE.href || /^\/request\?service=[a-z]+$/.test(href || '') || RETIRED_FORM_RE.test(href || '');
  if (!formHref && !CONTACT_HREF_RE.test(href || '')) return false;
  return QUOTE_CTA_LABEL_RE.test(anchorText(inner));
}

/**
 * Points every quote CTA that still links /contact at the quote form, in a new
 * tab. Keeps every other attribute (class, data-quote-cta) where it was; any
 * old target/rel is replaced. Idempotent.
 */
function retargetQuoteCtas(html) {
  return html.replace(ANCHOR_RE, (whole, attrs, inner) => {
    const href = hrefOf(attrs) || '';
    // Every link to the retired Google Form, whatever its words, goes to /request (rental
    // CTAs to its rentals path); a quote CTA still pointing at /contact too.
    const retired = RETIRED_FORM_RE.test(href);
    if (!retired && !(CONTACT_HREF_RE.test(href) && isQuoteCta(attrs, inner))) return whole;
    const rentals = retired && /data-quote-cta="rentals-/.test(attrs);
    const rest = attrs.replace(/\s+(?:target|rel)="[^"]*"/g, '').replace(/\bhref="[^"]*"/, `href="${rentals ? `${QUOTE.href}?service=rentals` : QUOTE.href}"`);
    return `<a${rest}${QUOTE.attrs ? ` ${QUOTE.attrs}` : ''}>${inner}</a>`;
  });
}

/**
 * Applies the canonical chrome to one page. Idempotent; throws when a page has
 * no place for a block, so a new page shape fails loudly.
 */
function applySiteChrome(html, rel) {
  let out = retargetQuoteCtas(html);
  const want = header(sitePathOf(rel));
  if (HEADER_RE.test(out)) out = out.replace(HEADER_RE, () => want);
  else {
    const body = /<body\b[^>]*>/.exec(out);
    if (!body) throw new Error(`${rel}: no <body> to carry the site header`);
    out = out.slice(0, body.index + body[0].length) + want + out.slice(body.index + body[0].length);
  }
  const headEnd = out.indexOf('</head>');
  if (headEnd < 0) throw new Error(`${rel}: no </head>`);
  if (!out.includes(MARK.css)) out = out.slice(0, headEnd) + cssLink() + out.slice(headEnd);
  out = withBodyService(brandHead(out), serviceOf(sitePathOf(rel)));
  const ex = EXPLORE_RE.exec(out);
  if (!ex) throw new Error(`${rel}: footer has no Explore list for the Rentals link`);
  const list = ex[2];
  if (!list.includes(RENTALS_FOOTER) || (list.match(RENTALS_ANY_RE) || []).length !== 1) {
    let next = list.replace(RENTALS_ANY_RE, '');
    const anchor = /<a\b[^>]*href="\/pricing"[^>]*>/.exec(next);
    if (!anchor) throw new Error(`${rel}: footer Explore list has no Pricing link to anchor Rentals`);
    next = next.slice(0, anchor.index) + RENTALS_FOOTER + next.slice(anchor.index);
    out = out.slice(0, ex.index) + ex[1] + next + ex[3] + out.slice(ex.index + ex[0].length);
  }
  const ex2 = EXPLORE_RE.exec(out);
  const list2 = ex2[2];
  if (!list2.includes(FAQ_FOOTER) || (list2.match(FAQ_ANY_RE) || []).length !== 1) {
    let next = list2.replace(FAQ_ANY_RE, '');
    const pricing = /<a\b[^>]*href="\/pricing"[^>]*>[^<]*<\/a>/.exec(next);
    if (!pricing) throw new Error(`${rel}: footer Explore list has no Pricing link to anchor FAQ`);
    const at = pricing.index + pricing[0].length;
    next = next.slice(0, at) + FAQ_FOOTER + next.slice(at);
    out = out.slice(0, ex2.index) + ex2[1] + next + ex2[3] + out.slice(ex2.index + ex2[0].length);
  }
  const exA = EXPLORE_RE.exec(out);
  const listA = exA[2];
  if (!listA.includes(ABOUT_FOOTER) || (listA.match(ABOUT_ANY_RE) || []).length !== 1) {
    let next = listA.replace(ABOUT_ANY_RE, '');
    // Anchored on the FAQ link, which the block above has just guaranteed is in this list
    // exactly once (404.html, for one, has no How It Works link in its Explore list).
    const faq = next.indexOf(FAQ_FOOTER);
    if (faq < 0) throw new Error(`${rel}: footer Explore list has no FAQ link to anchor About`);
    const at = faq + FAQ_FOOTER.length;
    next = next.slice(0, at) + ABOUT_FOOTER + next.slice(at);
    out = out.slice(0, exA.index) + exA[1] + next + exA[3] + out.slice(exA.index + exA[0].length);
  }
  out = out.replace(FOOTER_GUIDES_RE, '');
  {
    const exG = EXPLORE_RE.exec(out);
    const col = out.indexOf('</div>', exG.index + exG[0].length);
    if (col < 0) throw new Error(`${rel}: footer Explore column has no end for the Memphis guides column`);
    out = out.slice(0, col + 6) + footerGuides() + out.slice(col + 6);
  }
  out = withPriceTools(out, rel);
  const ex3 = EXPLORE_RE.exec(out);
  if (EXPLORE_LEGAL_RE.test(ex3[2])) {
    out = out.slice(0, ex3.index) + ex3[1] + ex3[2].replace(EXPLORE_LEGAL_RE, '') + ex3[3] + out.slice(ex3.index + ex3[0].length);
  }
  EXPLORE_LEGAL_RE.lastIndex = 0;
  if (!FOOTER_ABOUT_RE.test(out)) throw new Error(`${rel}: footer has no Porch & Party description line`);
  out = out.replace(FOOTER_ABOUT_RE, (w, title) => title + footerAbout());
  if (!LEGAL_RE.test(out)) throw new Error(`${rel}: footer has no legal row`);
  out = out.replace(LEGAL_RE, () => legal());
  return footerWithoutGrazing(out);
}

/** Strips everything this module owns, so a validator can prove a change was chrome-only. */
function withoutChrome(html) {
  return footerWithoutGrazing(html)
    .replace(HEADER_RE, '')
    .replace(BODY_SERVICE_RE, '$1')
    .replace(/<link\b[^>]*data-site-chrome="(?:css|fonts|brand)"[^>]*>/g, '')
    .replace(ANY_FONTS_LINK_RE, '')
    .replace(FOOTER_GUIDES_RE, '')
    .replace(PRICE_TOOLS_RE, '')
    .replace(GUIDE_LINE_RE, '')
    .replace(RENTALS_ANY_RE, '')
    .replace(FAQ_ANY_RE, '')
    .replace(ABOUT_ANY_RE, '')
    .replace(FOOTER_ABOUT_RE, '$1')
    .replace(LEGAL_RE, '')
    .replace(EXPLORE_LEGAL_RE, '')
    .replace(ANCHOR_RE, (whole, attrs, inner) => (isQuoteCta(attrs, inner)
      ? `<a${attrs.replace(/\s+(?:href|target|rel)="[^"]*"/g, '')} data-quote-target>${inner}</a>` : whole));
}

module.exports = {
  FIRST_TOUCH, NAV_ITEMS, QUOTE, QUOTE_ATTRS, RETIRED_FORM_RE, CALL_LABEL, MARK, LEGAL_LINKS, LEGAL_YEAR, footerAbout, legal, CSS_HREF, RENTALS_FOOTER, FAQ_FOOTER, ABOUT_FOOTER, HEADER_RE, EXPLORE_RE,
  header, serviceOf, cssLink, fontsLink, brandLink, brandHead, GUIDES, PRICE_TOOLS, priceToolsFor, footerGuides, withPriceTools, FONTS_HREF, BRAND_CSS_HREF, sitePathOf, isCurrent, applySiteChrome, withoutChrome,
  isQuoteCta, retargetQuoteCtas
};
