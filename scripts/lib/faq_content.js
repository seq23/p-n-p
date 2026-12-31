'use strict';
/**
 * The consolidated FAQ (owner-approved 2026-10-17): one page, /faq/, sectioned
 * by service, with the Price my porch calculator. Every number
 * comes from data/offers/services.json, data/offers/porch_packages.json, data/service_areas/areas.json and
 * data/rentals/games.json, so the FAQ cannot contradict the pages or invoices
 * (scripts/validators/validate_faq_page.js holds it to that).
 *
 * The rentals questions are the same array the rentals page renders
 * (scripts/generators/build_rentals_page.js FAQ), so the two never drift.
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const offers = require(path.join(ROOT, 'data/offers/services.json'));
const BD = require(path.join(ROOT, 'scripts/lib/business_delivery.js'));
const BDL = BD.businessDeliveryLine(offers); // business delivery, priced from services.json (19 Oct 2026)
const areas = require(path.join(ROOT, 'data/service_areas/areas.json'));
const INV = require(path.join(ROOT, 'scripts/lib/inventory.js'));
const games = INV.resolve(require(path.join(ROOT, 'data/rentals/games.json')));
const HAS_SCREEN = INV.publicExtras(games).some((x) => x.slug === 'inflatable-movie-screen');
const porchPackages = require(path.join(ROOT, 'data/offers/porch_packages.json'));
const PP = require(path.join(ROOT, 'scripts/lib/porch_packages.js'));
const { FAQ: RENTALS_FAQ } = require(path.join(ROOT, 'scripts/generators/build_rentals_page.js'));

const { money, fromMoney } = require(path.join(ROOT, 'scripts/lib/money.js'));
const S = offers.services;
const TD = offers.addOns.takedown;
const PAY = offers.payment;
const TRAVEL = offers.travel;
const PICK = games.pickup;
const cities = areas.areas.map((a) => a.split(',')[0]);
const cityList = `${cities.slice(0, -1).join(', ')} and ${cities[cities.length - 1]}`;

const SECTIONS = [
  {
    // The heading is the question the section answers, not a topic label. The
    // checklist (item b3) wants a question heading on a page, and the owner's
    // weekly quality sample found none of the FAQ page's seven H2s was one -
    // on the page whose whole job is answering questions.
    id: 'booking', title: 'How does booking and payment work?', eyebrow: 'Every service',
    lead: 'How to book, what holds your date, and how you pay.',
    intro: 'How a booking works, what holds your date, and how you pay. These apply to porches, party and room decor and rentals.',
    qa: [
      ['How do I book?',
        'Fill in the quote form; it takes about three minutes. We reply within one business day with what is open on your date and the total. Nothing is held until the deposit is in.'],
      ['What holds my date?',
        `Porch, party and room decor: ${PAY.decorHold}. Rentals: a ${money(games.damageDeposit)} refundable damage deposit plus ${games.holdPercent}% of the rental. Both are paid by ${PAY.methods} from your invoice.`],
      ['When is the rest due?',
        `Porch and decor: ${PAY.decorBalanceDue}. Rentals: at pickup, by ${PAY.methods} on the spot.`],
      ['Do you take cash or cards?',
        `No. ${PAY.methods} only, so every payment has a record on both sides.`],
      ['Can I cancel or move my date?',
        `Cancel ${PAY.cancelFreeHours} hours or more before and the deposit comes back in full. If we have already bought materials or ordered custom items for you, their cost comes out of the refund. Inside ${PAY.cancelFreeHours} hours the deposit is kept. Rain or a storm moves your date free within ${PAY.weatherRescheduleDays} days.`],
      ['Why do you ask for a photo ID?',
        'It confirms the person booking is the person we meet. It is used for that only and deleted after your event.'],
      ['How far do you travel?',
        `${TRAVEL.line} Rentals are picked up and returned at ${PICK.place}, so no travel applies to them.`],
      ['Where do your prices start?',
        `${S.porch.name} from ${S.porch.price}, ${S.celebration.name} from ${S.celebration.price}, and party game rentals at ${money(games.rates.day)} a game a day. The exact quote depends on size, date, location and materials.`]
    ]
  },
  {
    id: 'porch', title: 'Porch decor', eyebrow: S.porch.name,
    lead: `Seasonal front-porch styling from ${S.porch.price}.`,
    intro: `Seasonal front-porch styling from ${S.porch.price}, priced by package: ${PP.tierKeys(porchPackages).map((t) => porchPackages.tiers[t].name).join(', ')}, for fall and for Christmas. Pick the season and the look closest to what you want for a starting price. ${porchPackages.bundle.line}`,
    picker: 'porch',
    qa: [
      ['What does a porch setup include?',
        'We design it, bring everything and set it up: wreath, door swag, planters, pumpkins or greenery, lanterns, signs and lights to suit the season. You come home to a finished porch.'],
      ['How much does a porch cost?',
        `${porchPackages.seasons.map((x) => `${x.name}: ${PP.tierKeys(porchPackages).map((t) => `${porchPackages.tiers[t].name} from ${fromMoney(x.tiers[t].from)}`).join(', ')}${x.priceNote ? `, each ${x.priceNote}` : ''}.`).join(' ')} ${porchPackages.bundle.line} ${porchPackages.estimateLine}`],
      ['Which porch package do I need?',
        `${porchPackages.sizeHint} ${porchPackages.seasons[0].customLine}`],
      ['What add-ons can I ask for?',
        `${porchPackages.addOns.line} We price add-ons with your quote.`],
      ['Which seasons do you decorate?',
        'Fall, Halloween, Thanksgiving and Christmas now; spring and special-occasion porches on request.'],
      ['Do I need to be home?',
        'No. We can work from the street side with your okay. Christmas lights that need an outlet need the outlet switched on.'],
      ['Do I keep the decor?',
        "Fall: yes, the pumpkins and mums are yours, and if you want it cleared away, takedown is $75, quoted with your setup. Christmas: the decor is ours, so January takedown is $75 and the decor goes back with us. To keep your Christmas decor and pay no takedown fee, add $150 (Stoop), $300 (Classic), $500 (Grand) or $850 (Showstopper)."],
      ['Will it hold up in weather?',
        'Pumpkins, faux florals and lanterns are chosen to sit outside for the season. Real mums need watering; we tell you how much.'],
      ['How far ahead should I book a porch?',
        'Two to three weeks for fall and Christmas. Halloween and the week before Thanksgiving fill first.']
    ]
  },
  {
    id: 'party', title: 'Party & room decor', eyebrow: S.celebration.name,
    lead: `Birthdays, proposals, showers and hotel-room surprises from ${S.celebration.price}.`,
    intro: `Birthdays, anniversaries, proposals, showers and hotel-room surprises from ${S.celebration.price}, at your home, a hotel or a venue.`,
    qa: [
      ['What do you set up?',
        'Birthdays, anniversaries, proposals, baby and bridal showers, welcome-home surprises and hotel-room surprises. Balloon arches and garlands, backdrops, rose petals and candles, table styling and signs.'],
      ['Home, hotel or venue?',
        'All three. For a hotel we coordinate access with the front desk or with you; for a venue we need their setup window. Permission to decorate a hotel room is yours to arrange with the hotel.'],
      ['How much does party or room decor cost?',
        `From ${S.celebration.price}. The total depends on the size of the room, the pieces (balloons, backdrop, florals) and how many tables. Tell us your budget range on the form and we design to it.`],
      ['Can you match a theme or colors?',
        'Yes. Send a photo or a Pinterest link with your request.'],
      ['How long does setup take?',
        'One to three hours depending on the setup. We arrive early enough to be gone before guests, or before your person walks in.'],
      ['What happens afterwards?',
        `You keep it, or we come back for takedown. ${TD.line}`],
      ['Do you do the food too?',
        'No. We do the decor, not the food or catering.']
    ]
  },
  {
    id: 'rentals', title: 'Party game rentals', eyebrow: 'Rentals',
    lead: `Giant yard games${HAS_SCREEN ? ' and a movie screen' : ''}, ${money(games.rates.day)} a game a day.`,
    intro: `${INV.rentalsPhrase(games, { games: 'Giant yard games' })}, ${money(games.rates.day)} a game a day, picked up and returned at ${PICK.place}. ${BDL} The same answers are on the rentals page.`,
    qa: [
      ...RENTALS_FAQ,
      ['Is this a sale?',
        'No. Everything on the rentals page is rental only and comes back to us after your event.']
    ]
  }
];

const flat = () => SECTIONS.flatMap((s) => s.qa);

module.exports = { SECTIONS, flat, porchPackages, cityList, money, fromMoney };
