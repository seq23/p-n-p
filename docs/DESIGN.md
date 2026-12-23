# DESIGN.md — Porch & Party

Read this before changing a public page or component. The approved brand evokes a Memphis front porch with a haint-blue ceiling and a marigold door sign. Use **Porch & Party** as the name and keep **901** on the logo plaque and domain. See the company brain (`~/Brains/porch-and-party.md`, Voice and Settled decisions › Site, photos and brand) and the [approved design system](https://claude.ai/artifact/CQE2ok8Mha6jq21LaAqXiu).

## 1. Tokens

### Colour

The public site uses the light palette in [`assets/css/brand.css`](../assets/css/brand.css#L10-L26). The approved design also includes a dark theme. Use the CSS variables when styling shared components.

| Colour | Token | Value | Use |
| --- | --- | --- | --- |
| Cotton | `--cotton`, `--cotton-deep`, `--card` | `#FBF6EE`, `#F3EADB`, `#FFFDF8` | Page ground, softer sections and footer, card and field surfaces |
| Porch-step plum | `--plum`, `--plum-muted` | `#2A1A28`, `#6A5468` | Main and supporting text. Main plum also supplies `--on-marigold`, `--edge`, and `--focus`. |
| Marigold | `--marigold` | `#F2B01E` | Primary action with a plum label, 2px plum edge, and 3px drop |
| Haint blue | `--haint`, `--haint-deep` | `#CFE8E6`, `#2F6866` | Plaque, prices, tags, and selected surfaces. Deep haint marks links and control accents. |
| Borders | `--line`, `--line-strong` | `rgba(42, 26, 40, 0.12)`, `#8A7787` | Hairlines for cards, stronger outlines for controls |
| Brick | `--brick` | `#B3261E` | Form errors and required markers |

### Type

| Role | Typeface and scale | Source |
| --- | --- | --- |
| Wordmark and display | Fraunces with `SOFT` 100 and `WONK` 1. Wordmark, H1, and H2 use weight 800. H3 and H4 use 700 at 20px and 18px. H1 and H2 start at 28px and 26px and rise to 56px and 38px from 1024px. The desktop home hero uses 46px. | [`brand.css`](../assets/css/brand.css#L30-L42), [wordmark](../assets/css/brand.css#L53-L69), [home hero](../assets/css/brand.css#L137-L145) |
| Body, controls, and labels | Figtree 400, 600, 700, and 800. Body is 16px at 1.55 line height. Primary and secondary content buttons use 18px at weight 700. | [`brand.css`](../assets/css/brand.css#L18-L28), [buttons](../assets/css/brand.css#L108-L123), [font loader](../scripts/lib/site_chrome.js#L147-L152) |

### Spacing, radius, and focus

- Cap the standard container at 1080px with 18px side gutters on narrow screens. Sections use 40px vertical padding, rising to 72px from 1024px. Common card padding and the pricing-tool grid gap are 18px. [Sections and cards](../assets/css/brand.css#L147-L157), [pricing tools](../assets/css/brand.css#L227-L233).
- Use `--radius-sm` (10px) for text fields, `--radius-md` (14px) for buttons, and `--radius-lg` (18px) for cards. The plaque, photo tag, and price chips use 999px pill corners. [Token definitions](../assets/css/brand.css#L10-L26), [plaque](../assets/css/brand.css#L59-L63), [photo tag](../assets/css/brand.css#L129-L135), [prices](../assets/css/brand.css#L157-L162), [fields](../assets/css/brand.css#L183-L196).
- Keep controls easy to tap. Shared phone header actions and FAQ summaries target 44px, request text inputs use 48px, and primary content buttons use 52px. Shared keyboard focus uses a 3px plum outline with a 2px offset. [Header](../assets/css/brand.css#L64-L90), [buttons and focus](../assets/css/brand.css#L108-L123), [FAQ and fields](../assets/css/brand.css#L173-L196).

## 2. Components in use

- **Header and footer.** Reuse the shared chrome with the Fraunces wordmark, haint-blue 901 plaque, call control, and mobile menu. The header action goes to `/request`; on a service page it opens the form with that service already chosen (`/request?service=porch` or `=party`). Its visible label is “Book online,” shortened to “Book” below 400px with the full accessible label intact. [Shared chrome](../scripts/lib/site_chrome.js#L232-L255), [phone layout](../assets/css/brand.css#L97-L106).
- **Buttons and text links.** Use `.btn-primary` for the main action and `.btn-secondary` for a quieter outlined action. Use plum links with deep-haint underlines in copy. The live header and the page body can both contain booking actions. Keep one marigold action per screen when composing new content. [Buttons](../assets/css/brand.css#L108-L127), [links](../assets/css/brand.css#L46-L49), [homepage](../index.html).
- **Hero and service cards.** The homepage leads with the real birthday-room setup and the haint-blue “Our real setup” tag. The hero stacks on phones and uses a photo-and-copy grid on desktop. Service cards use the shared card surface, and the linked photo and title both open the service. [Homepage](../index.html), [hero](../assets/css/brand.css#L129-L145), [card links](../assets/css/brand.css#L256-L261).
- **Pricing and FAQ.** Reuse the “Price my porch” and “Price my party or room” tools at the top of `/pricing`. Their results and selected options use haint blue. The FAQ uses a service map, jump links, and native expanders. Link price questions to the corresponding calculator. [Pricing page](../pricing.html), [pricing tools](../assets/css/brand.css#L227-L255), [FAQ](../faq/index.html).
- **Request form.** Reuse `.rq-section` cards, haint-blue selected tiles, and brick error text and outlines. Keep the full-width “Send my request” action and the existing field labels. [Request page](../request.html), [form styles](../assets/css/brand.css#L183-L208).

## 3. Voice

Sound like a friendly Memphis neighbor. Say what we bring, what it starts at, and what to do next in clear, upbeat, practical language. See Voice in `~/Brains/porch-and-party.md`.

## 4. Do / don’t

### Do

- Keep the existing headings, answer-first copy, FAQ, city names, and internal link text. Use published starting prices and link to the relevant pricing tool where visitors are working out cost.
- Keep the existing photo selection and order. Lead with real work where available and use “Our real setup” for real jobs. Keep the credited Memphis bridge photo where it shows the service area.
- Use the shared classes and visible focus styles. Check the header at 320px so the wordmark, booking action, call control, and menu all fit. [Header-fit validator](../scripts/validators/validate_header_fit.mjs).

### Don’t

- Add script type, a pastel balloon-garland palette, or a second marigold emphasis in the same view.
- Add stock imagery beyond the credited bridge, decorative photo frames, or collages. Keep customer names, faces, and house numbers out of public imagery. Keep AI imagery distinct from past jobs.
- Put “Book now” on a quote form or add “insured,” “licensed,” guarantees, or unpublished prices.

## 5. Where to look

- **Approved intent and voice** live in `~/Brains/porch-and-party.md` under Voice and Settled decisions › Site, photos and brand. See the [approved design system](https://claude.ai/artifact/CQE2ok8Mha6jq21LaAqXiu).
- **Public CSS and shared markup** live in [`brand.css`](../assets/css/brand.css), [`site-nav.css`](../assets/css/site-nav.css), and [`site_chrome.js`](../scripts/lib/site_chrome.js#L261-L281). The shared loader puts the brand layer last. Update the generator or template when changing generated pages. [Repo operations](OPERATIONS.md).
- **Live examples** include the [homepage](https://porchandparty901.com/), [pricing](https://porchandparty901.com/pricing), [FAQ](https://porchandparty901.com/faq/), and [request form](https://porchandparty901.com/request).
- **Owner-facing `/admin`** follows its existing [console guide](admin-console.md) and the [working rules in CLAUDE.md](../CLAUDE.md#working-here). Use plain words and one decision per screen.
