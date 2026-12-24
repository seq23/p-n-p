'use strict';
/**
 * The two party pages that own the party searches (22 Dec 2026 ranking panel), rendered by
 * scripts/generators/build_focus_pages.js:
 *
 *   planner  /services/birthday-party-planner-memphis   every birthday party planner and birthday
 *                                                       decorator search
 *   party    /services/party-decor-memphis              party decor, balloon garland; this is also
 *                                                       the party service page (service_pages.js)
 *
 * birthday-party-decor-memphis, celebration-setups and celebration-setups-memphis 301 into them
 * (data/search_intelligence/hub_consolidation.json) and their questions sit in the "More answers"
 * section (data/content/hub_folds.json).
 *
 * "Planner" always appears on the same page as the limit: we do the decor and setup; we do not
 * cater, book venues or run the event. The balloon garland is one row under the three room prices
 * on the party page (owner, 22 Dec 2026: "an offering inside room decor, neatly"); other pages link
 * to that row and never repeat its price. Every price comes from data/offers/services.json.
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const SP = require(path.join(ROOT, 'scripts/lib/service_pages.js'));
const HP = require(path.join(ROOT, 'scripts/lib/hotel_pages.js'));
const offers = require(path.join(ROOT, 'data/offers/services.json'));
const { fromMoney } = require(path.join(ROOT, 'scripts/lib/money.js'));

const [BASIC, LUXURY, SIGNATURE] = HP.PRESETS;
const PAY = offers.payment;
const GARLAND = offers.services.celebration.garland;
if (!GARLAND || GARLAND.fromPrice < 400) throw new Error('party_pages: data/offers/services.json services.celebration.garland is missing or under the approved $400 floor');
const GARLAND_HREF = '/services/party-decor-memphis#balloon-garland';
const LIMIT = 'We do the decor and the setup. We do not cater, book venues or run the event.';
const basicIncludes = BASIC.lines[0].description.replace(/^Basic room setup \(/, '').replace(/\)$/, '');

const FS1 = require(path.join(ROOT, 'scripts/lib/first_screen.js'));
const EX = FS1.DATA.example_picture;
/** The example birthday picture, always with its caption (never a past job). */
const examplePhoto = `<div class="first-photo"><img src="/${EX.file}" alt="${EX.alt}" width="1066" height="1600" loading="lazy" decoding="async"/><p class="photo-note">${FS1.DATA.captions.example}.</p></div>`;
const BEDROOM = SP.AI.images.find((i) => i.file.endsWith('/owner-birthday-bedroom.webp'));
const bedroomPhoto = `<div class="first-photo"><img src="/${BEDROOM.file}" alt="${SP.esc(BEDROOM.alt)}" width="${BEDROOM.width}" height="${BEDROOM.height}" loading="lazy" decoding="async"/><p class="photo-note">${FS1.DATA.captions.real}: a 32nd birthday, with LED candles.</p></div>`;
const PLANNER_URL = '/services/birthday-party-planner-memphis';

/** One price card: name, starting price, what it looks like. */
const card = (preset, looks) => `<li class="price-card"><h3>${preset.name}</h3><p class="price-card-from">From ${fromMoney(preset.total)}</p><p>${looks}</p></li>`;
const cards = (a, b, c) => `<ul class="price-cards">${card(BASIC, a)}${card(LUXURY, b)}${card(SIGNATURE, c)}</ul>`;
const feeLine = `Takedown is included with ${SIGNATURE.name}; otherwise it is quoted with your setup. ${offers.travel.line}`;

const garlandRow = () => `<div class="garland-row" id="balloon-garland"><h3>Just the balloon garland, <span>from ${fromMoney(GARLAND.fromPrice)}</span></h3>`
  + `<p>One garland, up to ${GARLAND.maxFeet} feet, in your colors, delivered and put up in one spot: a doorway, a mantel or a photo wall. It is one piece, not a room. Ask us about takedown.</p>`
  + `<p><strong>Want the whole room? From ${fromMoney(BASIC.total)}</strong> you get ceiling balloons, a banner, a petal walkway, the bed design and LED lights. If you want both, we price them together in your quote.</p></div>`;

const PLANNER = {
  key: 'planner', file: 'services/birthday-party-planner-memphis.html', url: PLANNER_URL, parent: 'party', party: true,
  request: 'party', from: BASIC.total,
  title: `Birthday Party Planner in Memphis | From ${fromMoney(BASIC.total)} | Porch &amp; Party`,
  description: `Birthday party planner in Memphis for kids, teens and adults. Tell us the date, the age and the colors; we bring everything and set it up. From ${fromMoney(BASIC.total)}.`,
  eyebrow: 'Birthday Party Planning', h1: 'Birthday party planner in Memphis', crumb: 'Birthday Party Planner',
  targets: ['birthday party planner memphis', 'birthday party planner near me', 'birthday decorator memphis'],
  // The 32nd birthday bedroom is shown only in the hotel section: it is the wrong first picture for
  // the parent of a 16-year-old.
  images: ['assets/img/celebrations/owner-baby-shower-boxes.webp', 'assets/img/celebrations/owner-teddy-centerpiece.webp'],
  // The hero button is the quiet style and says what the header's marigold "Book online" does not.
  heroCta: `<div class="btn-row hero-centered-cta"><a href="/request?service=party" class="btn-primary" data-hero-quote>Request a Quote</a></div>`,
  answer: `Tell us the date, the age and the colors. We plan the look, bring everything and set it up before your guests arrive. From ${fromMoney(BASIC.total)}. ${LIMIT}`,
  faqH2: 'What do people ask about birthday party planning?',
  serviceName: 'Birthday party planning and decor in Memphis', serviceType: 'Birthday party planning and decor',
  sections: () => [
    { id: 'birthday-prices', h2: `What does a ${fromMoney(BASIC.total)}, ${fromMoney(LUXURY.total)} or ${fromMoney(SIGNATURE.total)} birthday look like?`,
      body: `${cards(
        `${basicIncludes.replace(/^15/, 'Fifteen')}. Right for one room and one photo spot.`,
        'A styled balloon display, floating ceiling balloons, LED candles and a sign or lettering with the name or the age.',
        'A grand balloon installation, a full balloon ceiling, flowers, 40 or more LED candles and takedown, so the whole room changes.')}`
        + `<p>At home, the petal walkway and bed design become the entry and the cake table. The quote depends on the date, the city, the room and how full you want it. ${feeLine}</p>` },
    { id: 'birthday-at-home', h2: 'Birthdays at home',
      body: '<p>We start with the wall behind the cake, because that is where the photos happen. Then we carry the same two or three colors to the entry and the table. Balloons stay clear of the walkways. Tell us which room, and send one photo of it if you can.</p>' + examplePhoto },
    { id: 'teen-and-sweet-16', h2: 'Teen birthdays and sweet 16s',
      body: `<p>A 13th, a 16th or an 18th needs a spot worth posting: big number balloons, the name on a backdrop and enough room for five friends to stand in the picture. Colors matter more than a theme, so let them choose. A <a href="${GARLAND_HREF}">balloon garland</a> along the photo wall is the piece most people build around.</p>` },
    { id: 'kids-birthdays', h2: 'Kids birthdays',
      body: '<p>Pick one idea the child will know the second they walk in:</p><ul><li>A favorite color</li><li>Dinosaurs</li><li>Space</li><li>A garden</li><li>Just a very large 5</li></ul><p>We put the effort into one corner with the dessert table and leave the floor open to play.</p>' },
    { id: 'adult-birthdays', h2: 'Adult and milestone birthdays',
      body: '<p>A 30th, 40th or 50th leans on mood: two colors, the number, LED candles on the table and a backdrop for the group photo. For a surprise, tell us when the guest of honor leaves and who will let us in.</p>' },
    { id: 'hotel-room-birthdays', h2: 'Hotel-room birthdays',
      body: `<p>We set the bed, the entry and one photo spot while you are out. You arrange permission with the hotel; most setups happen between 3 and 6 PM. See <a href="${SP.FOCUS.hotel}">hotel room setups</a>, or the rooms we do <a href="/services/birthday-hotel-room-decorations-for-him-memphis">for him</a> and <a href="/services/birthday-hotel-room-decorations-for-her-memphis">for her</a>.</p>${bedroomPhoto}` },
    { id: 'add-a-garland', h2: 'Can I add or choose only a balloon garland?',
      body: `<p>Yes. Add one to any birthday, or book the garland alone. <a href="${GARLAND_HREF}">See the balloon garland, its size and its price</a>.</p>` },
    { id: 'how-it-works', h2: 'How does it work?',
      body: '<ol><li><strong>Send the details.</strong> The date, the city, the age, the colors and the room, on the request form or by text to 901-355-1518.</li><li><strong>Get a plan and a price.</strong> We reply within one business day with what we would do and what it costs.</li><li><strong>Hold the date.</strong> Half of the quote holds it. The rest is due by the time we arrive.</li><li><strong>Walk in.</strong> We set up in one to three hours and leave before your guests arrive.</li></ol>' },
    { id: 'how-soon', h2: 'How soon can you do it?',
      body: '<p>Tell us your date and we will say yes or no when we reply. Two to three weeks ahead is comfortable for most birthdays.</p>' },
    { id: 'where-we-go', h2: 'Where do you go?',
      body: `<p>${offers.travel.line} We come to homes, hotel rooms and venues.</p>` },
    { id: 'more-for-parties', h2: 'What else can you set up?',
      body: `<ul><li><a href="/services/party-decor-memphis">Party decor in Memphis: rooms, prices and the balloon garland</a></li><li><a href="/services/baby-shower-decor-memphis">Baby shower decor</a></li><li><a href="/guides/graduation-party-decorations-at-home-memphis">Graduation decorations at home</a></li><li><a href="/pricing">Every starting price</a></li></ul>` },
  ],
  faq: () => [
    ['Are you a full-service party planner?', `No. We plan the look of the party and build it: colors, layout, balloons, backdrop, tables and setup. ${LIMIT.replace(/^We do the decor and the setup\. /, '')} If you need a cake, a DJ or a caterer, you book them and we plan the decor around them.`],
    ['How much does a birthday party planner cost in Memphis?', `Our birthday setups start at ${fromMoney(BASIC.total)} for ${BASIC.name}, ${fromMoney(LUXURY.total)} for ${LUXURY.name} and ${fromMoney(SIGNATURE.total)} for ${SIGNATURE.name}. That covers the planning, the decor, delivery and setup. You get the total before you book.`],
    ['Can you decorate for a sweet 16 or another teen birthday?', 'Yes. Send the age, the colors and a photo of a look they like. We plan one strong photo spot first, then the entry and the cake table.'],
    ['Will the colors match my picture exactly?', 'We match your colors as closely as balloons come. Exact shades vary by brand and by light, so tell us which color matters most.'],
    ['How far ahead should I book a birthday setup?', 'Two to three weeks ahead is comfortable for most birthdays, and earlier for weekends in spring and December. If your date is sooner, ask anyway.'],
    ['How do I pay?', `Your date is held by ${PAY.decorHold}, paid by ${PAY.methods} from your invoice. The rest is due ${PAY.decorBalanceDue}. ${PAY.methods} only; we do not take cash or cards.`],
  ],
};

const partyEntry = SP.PAGES.find((p) => p.key === 'party');
const PARTY = {
  ...partyEntry, parent: 'services', party: true, first: 'assets/img/celebrations/owner-baby-shower-boxes.webp',
  description: `Party decor in Memphis for birthdays, showers and surprises: rooms from ${fromMoney(BASIC.total)}, or one balloon garland from ${fromMoney(GARLAND.fromPrice)}. We bring it and set it up.`,
  eyebrow: 'Party Decor', h1: 'Party decor in Memphis', crumb: 'Party Decor',
  serviceName: 'Party decor in Memphis', serviceType: 'Party decoration',
  faqH2: 'Party planning and decor questions',
  // Said under the garland row; the three prices come first.
  extraOffers: [{ name: GARLAND.name, price: GARLAND.fromPrice, description: `One balloon garland, up to ${GARLAND.maxFeet} feet, delivered and put up in one spot, from ${fromMoney(GARLAND.fromPrice)}.` }],
  sections: () => [
    { id: 'party-prices', h2: 'What does party decor cost?',
      body: `${cards(
        `${basicIncludes.replace(/^15/, 'Fifteen')}.`,
        'A styled balloon display, floating ceiling balloons, LED candles, petals and a sign or lettering.',
        'A grand balloon installation, a full balloon ceiling, flowers, 40 or more LED candles and takedown.')}`
        + `${garlandRow()}<p>These are starting prices for a home, a hotel room or a venue. ${feeLine}</p>` },
    ...partyEntry.sections(),
    // The one place the site answers bachelorette searches: no page of its own (23 Dec 2026 search review).
    { id: 'bachelorette-party-decorations', h2: 'Bachelorette party decorations in Memphis',
      body: `<p>Planning a bachelorette? We bring the balloons, backdrop and table styling to your home or hotel room and set it up before the group arrives. A whole room starts at ${fromMoney(BASIC.total)}. If you only need one photo spot, <a href="#balloon-garland">book just the balloon garland</a>.</p><p>For a hotel room, you arrange permission with the hotel. <a href="/request?service=party">Send your date and budget on the form</a> and we reply within one business day.</p>` },
    { id: 'more-party-pages', h2: 'Pages for your occasion',
      body: `<ul><li><a href="${PLANNER_URL}">Birthday party planner in Memphis</a></li><li><a href="/services/baby-shower-decor-memphis">Baby shower decor in Memphis</a></li><li><a href="/services/bridal-shower-decor-memphis">Bridal shower decor in Memphis</a></li><li><a href="/services/proposal-hotel-room-setup-memphis">Proposal room setup in Memphis</a></li><li><a href="/services/budget-party-decor-memphis">Party decor on a budget</a></li><li><a href="/services/luxury-party-decor-memphis">Luxury party decor</a></li></ul>` },
  ],
};

module.exports = { PAGES: [PLANNER, PARTY], PLANNER, PARTY, GARLAND, GARLAND_HREF, LIMIT };
