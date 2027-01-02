# Admin console: porchandparty901.com/admin

Phone-first invoicing console for Valerie (bookings). Owner-approved 14 Oct 2026.

## Grazing is retired (21 Dec 2026)
- Porch & Party no longer offers grazing tables. **Nobody can start a new grazing request**: the
  website form refuses a stale `service=grazing` post kindly (other services offered, typed input kept),
  the "Add a booking" and "What they want" pickers no longer list it, and `/admin/pricing` has no
  Grazing block.
- **Every past grazing request, card, invoice and calendar row still opens, reads and edits.** The
  reading code and stored prices stay under the retired entry `retiredServices.grazing` in
  `data/offers/services.json`. No data was deleted and there is no migration.
- Where this page below says "grazing", it describes how those OLD jobs still behave.

## What it does
- **Requests**: read from D1 (`requests`, migration 0006; `functions/_lib/requests.mjs`), newest
  first. The site form at porchandparty901.com/request writes there; the one real Google Form
  request was imported once (`npm run admin:import-form-request -- --invoice PNP-2026-0002`,
  source `google_form`, raw row kept, request_key unchanged so its status, invoice, payments,
  booking, notes and checklist stay linked, ID still the Drive link). The other Form Responses
  rows were tests: they stay in the sheet only. The Google Sheet is the archive and sync target
  (new tab `Site requests`); `Form Responses 1` is never written. Each card shows contact, DOB,
  the ID (site: a private photo, signed-in view; old form: the Drive link), "Agreed to rules on
  ...", "Referred by ...", every answer and the progress line. "IDs ready to delete" lists requests
  paid in full (rentals: returned) or cancelled; a website-form ID deletes itself 90 days after it
  lands there (see "IDs delete themselves after 90 days" below); "Delete this ID" / "Delete now"
  (asked first, permanent, logged) deletes one sooner; a Google-form ID (Drive) is never deleted
  by itself. The top shows the week banner ("This week: N new · last week M",
  Mon-Sun America/Chicago; see "Main page top" below); Money shows "Requests this month".
- **Walk-through checklist**: `/admin/checklist` prints the four-page checklist (blank, or
  `?r=` pre-filled from a request). `/admin/checklist/online?r=` is the same checklist as a form,
  autosaved to `request_checklist`, with up to 10 photos (`checklist_photos`, ≤ 1.5 MB each after
  the phone shrinks them to 1600 px). Its quote worksheet and "Agreed price / deposit / due date"
  pre-fill the invoice. Source wording: `functions/_lib/assets/walkthrough-checklist.html.txt`.
- **Invoices**: prefilled from the request with live prices from `data/rentals/games.json` and
  `data/offers/services.json` (items and bundles priced at the cheapest mix of the six bundles,
  The Whole Party at its weekend price on a weekend, refundable damage deposit, takedown add-on;
  never a delivery line: rentals v3 has no delivery). A rental invoice (any line from the rentals
  price table, `isRentalInvoice` in `functions/_lib/pricing.mjs`) adds the rental note to the
  email, PDF, text message and invoice page, worded from the invoice's own numbers
  (`functions/_lib/invoice-note.mjs`, see "Rental extras" below). Numbers are
  `PNP-YYYY-NNNN`; pay plan (`pay_plan`: half / full / custom / none, migration 0003) decides what is asked for now;
  half is the default, full ("All now") asks for the whole total now, custom is a typed deposit,
  none ("No deposit", owner-approved 20 Oct 2026) asks nothing now and all of it by the due date.
  Every invoice saved before "No deposit" keeps the plan it had (`util.mjs payPlanOf`).
  "See it before sending" saves the draft and shows the email inline on the invoice page.
  `GET /admin/invoices/:id/invoice.pdf` renders the same invoice as a PDF (functions/_lib/pdf.mjs,
  pdf-lib) for customers reached by text; "Text the invoice (PDF)" shares it from the phone and
  the `texted` status action marks it sent without an email.
- **Itemized lists and notes** (owner, 25 Oct 2026): every surface (invoice page, HTML and text
  email, PDF, text message) reads ONE view model, `functions/_lib/invoice-view.mjs invoiceView`,
  so a field can never be on one and missing from another. A line's note and the invoice's own
  note ("Message to the customer", a full-width box) are multi-line and keep their line breaks
  everywhere; a note row "item<TAB>$price" (or spaces / " - " / "…" before the price) shows as the
  item with its price on the right. The text message lists the lines (with their notes), then the
  total, payments, pickup and the note, in the invoice page's order. **📋 Paste a list** in the
  editor turns each pasted row with a price at its end into its own ordinary line ("$300",
  "300", "$1,250.00"); a Total / Subtotal row is only compared: "Your list said $400. The lines
  add up to $400 ✓" or a yellow "These don't match". Preview, then Save these lines (saves the
  draft, back to the same invoice) or Cancel; optional "Take out the lines already on this
  invoice". The browser runs the same `parsePriceList` source as the server.
- **Room setups** (owner, 25 Oct 2026): a party request whose "Where is it?" names a hotel, motel,
  Airbnb, suite, bedroom or room (not a living / dining / ball / party / event room), or whose event
  type says "hotel room" / "room setup" (`pricing.mjs isRoomSetup`), starts its auto draft at
  "Basic room setup (…)" $300. On an unsent room setup invoice the editor offers **🛏️ Room setup
  presets: Basic $300 · Luxury $500 · Signature $1,500**: tap one, see its lines, notes, what comes
  out and the new total, then Use these lines (saves, back to the same invoice) or Cancel. It swaps
  the room setup lines only; Signature includes takedown, so a separate Takedown line comes out.
  The presets are defined once in `data/offers/services.json` `celebration.roomSetupPresets`; a
  rebuild after a picked preset does not add Basic or Takedown back (`reconcileRoomPreset`).
  Guarded by `validate:admin-room-setup`.
- **Deposit due by** (owner, 25 Oct 2026): with **Other deposit** the editor shows "Deposit due by"
  (a date, default today = due now). A later day is stored in `invoices.deposit_due_date`
  (migration 0025, additive; NULL = due now, every older invoice). `pay-steps.mjs payStepsOf` words
  it once for every surface: "① Deposit · by Fri 30 Oct · holds the date" (admin) / "Deposit, due by
  Fri 30 Oct (holds your date)" (emails, PDF, text); the rest stays by the due date. Not paid yet
  (`notpaid.mjs nextDue`, feeding Money, the 7 AM email and reminders) is never late before that
  day. Guarded by `validate:admin-deposit-due`.
- **What we sent ✉** (owner, 25 Oct 2026): every real invoice email keeps its exact HTML, text and
  the PDF as it read then, with from / to / Bcc / time, in the private R2 bucket pnp-receipts under
  `sent-invoices/<id>/<stamp>/`, listed in D1 `invoice_sent_copies` (migration 0024, additive).
  The invoice shows "What we sent ✉ Sat 25 Oct, 1:43 PM", which opens that copy
  (`/admin/invoices/:id/sent/:copy`). Test sends keep none. Invoices already Bcc hello@ (ownerCopy).
  Proof: `npm run validate:admin-invoice-lists`.
- **Send a copy** (owner, 22 Dec 2026): on the invoice and on each invoice in Find a customer
  (`/admin/invoices/:id/copy`): email on file, another typed email (that copy only), or text the
  PDF. It moves no money, status or sent time. Each tap is kept in D1 `invoice_copy_sends`
  (migration 0035, additive). Paid in full: the email, text and PDF ask for nothing.
  Proof: `node scripts/validators/validate_admin_invoice_copies.mjs`.
- **Main page on a phone** (owner, 24 Oct 2026): list → Done → Cancelled → Put away → tomorrow's
  reminders → "1·2·3 Shortcuts · Tap to open ▾" (closed; always open on a computer, on top) →
  "Delete customer ID photos (N ready) · Tap to open ▾" (closed; `#ids-ready` opens it).
- **Invoice text message** (`textMessage` in `functions/_lib/pdf.mjs`, owner 24 Oct 2026): short lines —
  greeting; invoice for your game rental on <day>; `Total: $170.00 ($120 rental + $50 refundable damage
  deposit)`; the numbered payments; Zelle / Cash App link; the pickup line and `Pickup place: Mt. Moriah
  Station, Memphis Police Department, 2602 Mt. Moriah Rd, Memphis, TN 38115.` (from `data/rentals/games.json`
  pickup); Thank you! Porch & Party. Pinned by `validate:admin-pay-plan`.
- **Send**: HTML email from hello@porchandparty901.com with a copy (Bcc) to hello@; payment block
  from Settings (Zelle, Cash App, QR as an inline CID image, which Gmail renders; Gmail strips
  data: URIs). A test send goes to hello@ only with a `TEST` subject and changes nothing.
- **Valerie's copies** (owner, 19 Oct 2026): only invoices and receipts are copied (Bcc) to hello@.
  Thank-yous, request confirmations, reminders, hold reminders and every other customer email go
  without a copy; each is still logged on the card. One rule decides it: `ownerCopy(kind)` in
  `functions/_lib/util.mjs` (`npm run validate:owner-email`).
- **New-request email**: each website request emails Valerie once, at Settings "My email for my day
  list" (`day_list_email`), subject `New request: <First L.> · <services> · <date>`, every form
  answer labelled, "ID photo uploaded" (never attached) and an "Open this request" button to the
  card. Never for phone-call requests. Claimed by `requests.owner_emailed_at` (migration 0014);
  the card logs "New-request email sent to Valerie" or the failure. `functions/_lib/owner-new-request.mjs`.

## Porch packages (owner-approved 18 Oct 2026)
- **One source**: `data/offers/porch_packages.json` (Stoop / Classic / Grand / Showstopper per
  season, fall and Christmas; inclusions; custom-design line; add-ons named, never priced; the
  10% fall + Christmas bundle). `scripts/lib/porch_packages.js` renders every surface from it.
- **Website**: the full grid + Offer / PriceSpecification schema on every page in the data file's
  `pages` (porch service pages, /pricing, porch articles), stamped by `npm run porch:install`
  (`scripts/install_porch_packages.js`, part of build:all); the FAQ "Price my porch" calculator
  (`/faq/#porch-picker`: season toggle, size hint, "Request this package").
- **/request porch path**: season, "How much decor are you picturing?" (the five owner answers),
  only the from-price and range per season (never a tier price), the final-quote line, "See
  examples and prices" (new tab), "Book both seasons", unpriced add-ons, notes.
  `/request?service=porch&season=fall&decor=classic` preselects both answers.
- **Admin**: the card reads e.g. "Porch: Fall · picturing a full porch (Classic, from $N)"; the
  invoice starts at that tier's minimum, and with both seasons adds the other season's package
  and an editable "-10% fall + Christmas bundle" line; `/admin/packages` still shows the same grid
  for old links, but nothing links to it any more: Requests and the invoice editor link the
  Quick Pricing Summary (`/admin/pricing`) instead (owner, 20 Oct 2026). No migration: answers live in `requests.answers`.
- **Guard**: `npm run validate:porch-packages` (in validate:admin).

## Quick Pricing Summary (owner-approved mock-up, 20 Oct 2026)
- **`/admin/pricing`**, the last menu button: jump chips Rentals · Porch · Party & decor,
  one block per service in its service colour. Every number comes from the files the website
  renders from (`data/rentals/games.json` through the live inventory, `porch_packages.json`,
  `services.json`) via `functions/_lib/price-summary.mjs`; nothing types a price.
- **"Only you see this"** (yellow): business delivery and the extra game (services.json
  `invoiceQuickAdds`), the projector (games.json `adminItems`), the hold length (Settings, default
  `rentalHolds`); porch takedown / setup fee and discount are invoice quick-adds. Shown on the page
  only: never in Text it, Email it or a printout.
- **Text it**: an `sms:` link (her phone, free) with a short list + the public page, at most 300
  characters. **Email it / Email all**: a small "Send to" box (type-ahead from request emails);
  `POST /admin/pricing/email` sends from hello@ through the shared mailer
  (`messages.mjs sendPriceList`), subject "Porch & Party prices: <service>" / "Porch & Party
  prices", at most once a minute per address + section (settings row `pricelist_recent`, no
  migration), and logs "Price list emailed (<service>)" on the newest request with that address.
  **Print** / **Print all**: just that section (print CSS hides the menu, buttons, other blocks and
  the private box).
- **Guard**: `npm run validate:admin-pricing` (in validate:admin): page = data, perturbed data
  moves every number, private facts never in text / email / print, the send path end to end.

## Request cards + admin homepage (JOB B, owner-approved 18 Oct 2026, migration 0008)
- **Main nav**: Customers (main page) (was "Requests" until 20 Oct 2026) · Calendar & Bookings · Money · Inventory · Design Library · Settings · Help · Quick Pricing Summary (Inventory added 19 Oct 2026; Quick Pricing Summary, the last button, 20 Oct 2026; Design Library 22 Oct 2026). Put away and Invoices
  left the nav: Put away is the collapsed "Put away (N)" section at the bottom of Requests ("Show
  put-away requests", `#put-away`, the only whitelisted disclosure in `validate:admin-tooltips`);
  `/admin/archive` redirects to `/admin/?pa=1#put-away` with it open. All invoices are linked from
  Money's steps panel.
- **Steps panel** (`stepsPanel` in `functions/_lib/helptext.mjs`) replaces the sub-nav button row
  and the separate steps box: Requests 1 "See who's asking." (Check for new requests · Find a
  customer; Open responses sheet · Open ID folder), 2 "Send a quote or invoice." (Start a blank
  invoice · Print a blank checklist; Quick Pricing Summary), 3 "Plan your day and get paid." (Today's list
  · Calendar & Bookings). Same pattern on Calendar & Bookings and Money; 3 columns on a computer,
  stacked on a phone.
- **Cards** (`requestCard` in `views.mjs`): large service badge(s) with words in the four service
  colours (`kinds.mjs`) and a coloured left border; name large; ONE key-facts line (event or pickup
  day, where, Call); the compact 1-6 line (it carries "Scheduled Sat 17 Oct" and Paid in full, so no
  status pills repeat it beside the name; a paid card has no Payment box, its undo is one small link
  on the progress line and on the Edit page); the inline Takedown line; ONE big primary button (the
  next step; a "Next: …" wait shows in that same slot); a compact row of small secondary buttons;
  the Payment box; the thank-you as ONE small line at the bottom; everything to read (answers, ID, checklist state, notes, history) behind "Show
  details". The buttons come from ONE rules table, `cardButtons` in `functions/_lib/cards.mjs`
  (service x stage): rentals never show porch, takedown or walk-through buttons; porch and party
  show the walk-through checklist and the inline Takedown line; grazing shows guest count + a rough
  food estimate (`foodPerHead` in `data/offers/services.json`) and the same line for its optional
  pickup; void shows only Bring back + Put away, finished only Put away, put away only
  Bring back. Scheduling buttons pass the booking kind (`/admin/calendar/new?r=…&kind=…`).
- **Filter chips**: All · Porch · Party & decor · Grazing · Rentals · Not paid yet (`?f=`), applied
  to the Put away section too. Weekly counts stay on top.
- **Not paid yet** (`functions/_lib/notpaid.mjs`, top of Money): every SENT, non-void invoice with
  charges still owed, most overdue first (red "N days late", amber within 3 days), with service
  badge, what for, invoice #, total, paid, STILL OWED, Call · Text a reminder (sms: with the amount,
  due date and invoice number; there is no public invoice page, so it names the invoice they were
  sent) · Email a reminder (`POST /admin/money/remind`, one tap, logs `invoices.reminded_at`) · Open
  invoice · Mark paid, and a total line. Drafts are listed apart as "Invoice not sent yet"; the
  refundable damage deposit is never owed. The Requests chip uses the same rule (`notPaidYet`).

- **Contextual scheduling** (migration 0009 adds `requests.takedown_note`): Porch → book the
  install, then takedown; Party & decor → book the setup, then takedown; Grazing → book the setup,
  then pickup (optional); Rentals → pickup + return as a pair (the return day defaults from
  the length, editable; the return is always required, its time may be left empty = not sure yet).
  Booking is the card's inline **Yes, book it** (the job card redo, 25 Oct 2026): there is no
  "Schedule setup / install / pickup + return" button any more (it repeated Yes, book it); a step
  that is still not booked shows the same inline form. To move a booked day: More about <name> ›
  Everything they wrote › "Change the setup / install / pickup day or time" (the booking's edit page).
  The takedown is never required. **Inline takedown row** (owner, 18 Oct 2026, "too many steps";
  `takedownRow` in `views.mjs`, `cards.mjs inlineRowKind`, `POST /admin/requests/takedown-inline`):
  every porch and party & decor card has ONE line "Takedown:" with a date box (the booked day, else
  the form's / owner's takedown date, else the day after the install/setup), an optional time and
  Save · Not sure yet · Customer will handle it. Save books / moves the `<kind>_takedown` booking in
  place (edited_by_hand = 1, takedown_plan = scheduled, one history line) and comes back to the same
  card with "Takedown on the calendar for Tue 20 Oct ✓". Booked: "Booked for Tue 20 Oct" + a one-tap
  **Mark takedown done** (any day; it is the card's one big button after Job done) + Change / Remove
  (Remove also clears the asked-for day, so nothing re-books it). Grazing has the same line for its
  optional pickup (Save / Change / Remove). Rentals never. Only a FIRST booking (install, setup,
  pickup) marks a request Scheduled (`calendar.mjs SECOND_KINDS`, `markScheduled` never moves
  job_done / paid / void back). The older choices: Not sure yet (amber "Takedown: not decided yet" + note, listed in
  "Still to decide" on Calendar & Bookings, and Mark job done asks once) · Customer will handle it
  (no booking, no nagging), each with a note, stored as `requests.takedown_plan` +
  `takedown_note` (`POST /admin/requests/takedown`). Booking a takedown sets the plan to
  `scheduled`. The form's takedown answer maps straight in (yes → scheduled, no →
  customer_handles, not sure → not_sure). Job done never needs a takedown.
- **The takedown gates Finished** (owner, 18 Oct 2026; migration 0010 adds
  `requests.takedown_date` and `bookings.done_at`; `functions/_lib/takedown.mjs`, the one place
  every screen asks). A porch/party request whose customer asked for a takedown (takedown_plan
  scheduled / not_sure, the takedown add-on on the invoice, or a takedown booking) is not Finished,
  gets no "Put it away?", until the takedown booking is marked done ("Mark takedown done" on the
  card's Takedown line and the Day sheet, one tap, any day; `POST /admin/calendar/bookings/:id/takedown-done`,
  `undo=1` takes it back) or takedown_plan = customer_handles. After Job done the next step is the
  Takedown line's Save (not booked) or its Mark takedown done (booked); the progress line reads
  "Job done ✓ · Takedown: Sun 18 Oct" / "Takedown done ✓". The old Google Form's "Need us to take it
  down afterwards?" + "Takedown date" map at source (the import) into takedown_plan +
  takedown_date. **A takedown date on the form is booked by itself** (`takedown.mjs
  autoTakedownRow` / `autoBookTakedown`: porch/party, plan scheduled, a real date, live, and no
  takedown booking of either kind yet; ON CONFLICT DO NOTHING), on arrival (`/request`, the import,
  the local fixture) and again when the install/setup is booked; never over a booking she made or
  edited; Not sure yet / Customer will handle it / no date book nothing. Asked-for, not booked (a
  yes with no day): the amber "Asked for, not booked yet" Takedown line on the card,
  "Takedowns to schedule" at the top of Calendar & Bookings, on that day's Day sheet and in the
  Monday summary's Needs you. Existing rows: `npm run admin:backfill-takedown` (idempotent; maps
  the answers, then books every dated takedown nobody booked yet (`autoBookPlan`); a row
  with any "Takedown…" event is never re-mapped; `--invoice PNP-… --owner-date YYYY-MM-DD`
  records the owner's day). The thank-you email still follows Job done. "IDs ready to delete" is
  the last box on Requests, after Put away. Proof: `npm run validate:admin-takedown` and
  `npm run validate:admin-takedown-inline`.
- **Requested chips** (`functions/_lib/requested.mjs`): every live request (not void, put away or
  test) whose asked-for day (event date; rentals the pickup date) has no booking of that kind shows
  on the month, the day page and Today's list as an OUTLINED chip (border only) in its service
  colour: "Requested · Porch: Ada E."; tap opens the card. Legend: "Filled = booked · Outlined =
  asked for, not booked yet". Requested rentals never count as games out ("N games asked for"
  apart); a held rental is filled and says "Held", an expired hold reverts to Requested. They are
  not bookings: never in the ICS feed or the Sheet's Bookings tab.
- **Projector** (`data/rentals/games.json adminItems`, `admin_only: true`; `prices.mjs TRACK_TABLE`):
  tracked In/Out on the Day sheet, counted for availability and the double-booking warning,
  pickable on the booking form; never priced and never on a public page (the public generators read
  `games` and `extras` only).
- **Day sheet**: when a customer with a balance is booked that day, a line gives the Not paid yet
  count and total, linking to Money. One block per job (owner, 18 Oct 2026: "too busy"): checkbox +
  "Anytime · Game pickup · Ada", items, place, "Still owed $X" only when > 0, notes in italics;
  timed jobs first, Anytime last; no "$0.00" total; "Load these items" only with 2+ pickups; the
  games grid "3 of 8 games out" with OUT tiles light red with a light diagonal X ("Out · back Tue
  20 Oct · Ada") and IN tiles light green ("In"), words always there for a black-and-white print.
  Print hides the banner, nav and buttons; Letter, one page for a normal day.
- **Daily to-do email** (`functions/_lib/todo-email.mjs`, owner-approved mock 19 Oct 2026): every
  day at 7:00 AM America/Chicago from the pnp-mailer hourly cron `0 * * * *`. UTC mapping: the run
  whose Memphis hour is 7 sends, which is 12:00 UTC in daylight time (CDT, UTC-5, mid-March to
  early November) and 13:00 UTC in standard time (CST, UTC-6); `chicagoHour` decides, so daylight
  saving needs no change. To the Settings day-list email. Subject "Your to-do list for <Tue 20 Oct>
  · Porch & Party". Numbered sections, each shown only when it has something: 1 Today's jobs (time
  or "time not set", First L., job, place, what to bring, what to collect or the deposit to give
  back; a confirmed job today with no time carries "No time yet · Text them to pick one" on its own
  line with Call and Text, and is never repeated in Set a time), 2 Call these people back (`callback-list.mjs`: Called back not ticked, never phone or put
  away, oldest first, "Waiting N days", highlighted from 2 days), 3 Set a time (every CONFIRMED booking
  from tomorrow on with no time: a rental only once its deposit is paid and no hold is current, a porch /
  party / grazing job only once confirmed (`isConfirmed`), a hand-typed booking always; soonest first, highlighted within 2 days, Text prefilled from the `setTime`
  message template), 4 Book it or decide (called back with nothing on the calendar; takedowns and
  grazing pickups with no day), 5 Money (balances due today or late, never the damage deposit;
  every unpaid rental hold as "Waiting for deposit · Games reserved until <time>" with the invoice's amount
  due, Reserve their games longer and Open card, unless Money already lists that request; games not returned). The sections shown are numbered 1, 2, 3 ... with no gap for an empty one. Then "Tomorrow, <day>" and the footer.
  Above section 1, only when something of ours is still out (see "Missed jobs" below): a red
  "⚠ CHECK THESE FIRST" box, one question per item with ✓ Yes (opens the confirm screen), 📞 Call
  and Open card, and the subject starts "⚠ N not back yet · " ("⚠ N to check · " when a ✗ No is
  among them). Steps that were simply not ticked go on one quiet "Tidy up: N steps to tick off"
  line at the very bottom and never touch the subject.
  Nothing in 1-5, nothing red, nothing to tidy and nothing tomorrow: only "All clear today". First name + last initial only; a
  phone only inside Call (tel:) / Text (sms:) links; every other link into /admin; HTML (one 600px
  column) plus plain text. Once per Memphis day (claims `settings.todo_email_day`; released if the
  send fails). Settings -> Emails: "Daily to-do email" on/off (`todo_email`, default on) and "Send
  me today's list now".
- **Monday = one email**: on Mondays the to-do email ends with "Your week (Monday summary)": new
  requests last week, jobs done, money in, tips, expenses, jobs in the next 14 days, from
  `weeklyData` (`functions/_lib/weekly.mjs`). There is no separate weekly email any more; the
  Settings switch `weekly_summary` (default on) now means "include Your week on Mondays". Redeploy
  the Worker with `npm run mailer:deploy` after a change; `npx wrangler@4.151.0 deployments list`
  (in workers/pnp-mailer) or the dashboard's Triggers tab shows the cron.

Proof: `npm run validate:admin-todo-email` (7 AM in CDT/CST, each section's rules, order and
highlights, deposits never owed, all clear, Monday merge, once a day, failure release, off switch,
send now, no PII), `npm run validate:admin-weekly` (one Monday email with Your week, windows, the
switch, figures) and `npm run validate:admin-cards` (rules table over every service x stage, colours, key facts,
filters, Put away section, Not paid yet math and the Money list end to end, reminders, contextual
scheduling links).

## Everything about <first name> — the Edit page (owner-approved 18 Oct 2026, migration 0011; regrouped by the owner-approved mock-up of 20 Oct 2026)
- **Edit link** on every request card at every stage (New to Finished, Void and Put away
  included), in the card's "More" row with Add a note and Put away (step cards, 19 Oct 2026; `card.edit`). It opens ONE page,
  `/admin/requests/edit?r=…` (`functions/_lib/admin-edit.mjs`), titled **"Everything about <first name>"**
  (was "Change anything on this request"): "← Back to main page", the name line (Customer N · now:
  step · sent day), a **Jump to:** line (one link per section, History last), then two parts, one
  Save per section. Laptop (≥ 960 px): the parts side by side; phone: one column.
  - **What they sent**: 1 **What they want** (three tick boxes Porch · Party & decor · Game
    rentals, an old grazing request keeps its tick, "The form said: …", Save what they want; at least one tick, checked on the phone and
    on the server). It writes `requests.services` (canonical order) and keeps the form's original
    once in `details_edits.services_sent`. When bookings exist a yellow heads-up shows **before**
    saving; on save a porch install/takedown becomes a party setup/takedown (and back) at the same
    day and time when its service is unticked and the other is ticked; any other booking stays and
    the yellow heads-up after saving says to check it under Bookings. Invoices, payments and the
    form answers are never touched. History: "Changed Porch → Party & decor (by Valerie)".
    2 **Contact details** (name, phone, email, address, their notes, business delivery for rentals;
    stored in `requests.details_edits` and laid over the form by `fromRow`, so the old Google Form
    raw row is never rewritten; bookings and live invoices follow, nothing is sent).
    3 **ID and rules** (the rules line from `views.mjs rulesLine`; 🪪 Open ID photo opens the same
    overlay as the card, ✕ Close; Delete this ID asks first; "ID photo deleted on …" after; a phone
    booking shows "Phone booking, no ID yet" with Add ID photo. Delete and Add come back to section
    3 via `from=edit`). 4 **<first name>'s answers on the form** (read-only, exactly as sent, dates in
    words; "To change the date or the games, use Bookings or the Invoice below."; the takedown plan,
    date and note moved here from Status with their own **Save takedown**).
  - **Your side**: 5 **Bookings** (each booking's day, time, done tick, notes; Remove booking asks first),
    6 **Done dates** (Job done, Returned, Takedown done; empty = take it back through the same undo
    paths, so Finished recomputes; never after today), 7 **Invoice** (lines and amounts even after
    sent or paid; a paid invoice says "Changing this changes what they owe"; nothing is re-sent),
    8 **Payments** (amount, day, how paid; Add a payment; Remove this payment asks first and only
    sets `payments.voided_at`, the row stays and shows as removed), 9 **Status** (any of the six
    steps or Void; the steps follow the facts, so a chosen step writes them: an earlier step clears
    Job done and soft-removes payments, Paid in full records the rest, a booking keeps it at
    Scheduled and the page says so). **History** last.
  - After any save she lands back on the same section (`?at=<section>#<section>`) with the green
    flash (and any yellow heads-up) inside that section.
- **History**: every change is a `logEvent` line "old → new (by Valerie)", who = Valerie.
- **Everything follows**: the sheet sync runs after every admin POST (Bookings / Site requests
  tabs); the ICS feed reads the bookings live; a booking that changes day gets its day-before
  reminder again (`REMIND_AGAIN` in `calendar.mjs`, also for Move and Change this booking; the
  same day keeps "reminded", so nothing sends twice); the thank-you follows `job_done_at`
  (cleared before it went out = it never goes; `thankyou_emailed_at` is never cleared, so it is
  never sent twice); `syncMoneyStatus` (`ledger.mjs`) puts the invoice back to owing when a
  payment is removed or the total goes up.
- Proof: `npm run validate:admin-edit` and `npm run validate:admin-edit-everything` (in validate:admin).

## Phone requests (owner-approved 18 Oct 2026, migration 0012)
Valerie added a phone-call booking with "Add a booking" and it never reached Requests: a
hand-added booking had `request_key` NULL and no request. Now (`functions/_lib/phone-requests.mjs`):
- **Add a booking** (no request) asks **Which service?**: Porch · Party & decor · Game
  rentals (the three service colours, words shown), plus name, phone and email (optional). Saving
  makes a request with `source = 'phone'` (migration 0012 rebuilt the `requests` CHECK to allow
  it, every row and index kept) and books it with `saveRequestBooking`, so it is Scheduled and a
  rental keeps its pickup + return pair. It lands on Requests as a normal card with a **From a
  phone call** chip: steps, invoice, Edit, Not paid yet. History: "Added from a phone call by Valerie".
- **Just a calendar note (no customer)** keeps the old request-less booking, marked
  `bookings.calendar_note = 1` so the backfill never turns it into a request.
- A phone request has **no ID/rules prompts**: "ID: not collected (phone booking)" with an
  optional **Add ID photo** upload (`POST /admin/requests/id/upload`, same private bucket and EXIF
  stripping as the site form, logged); Rules "Not asked (phone booking)". **No hold** (holds are
  made only by the site form) and **no automatic confirmation email** (`autoConfirm` and the
  Email-it twin refuse source 'phone'); a phone card never shows "Confirmation email sent". The
  thank-you and the day-before reminders work as for any request with an email on file.
- **Rental length from the booked days**: a rental card (and a new invoice's lines) with both a
  pickup and a return day says "pickup Sun 18 Oct, back Tue 20 Oct (2 days)", never "for one day".
- **Month on a phone**: under 700 px the month is a day-by-day list with full chips (bookings and
  outlined Requested chips); the 7-column grid stays from 700 px up.
- **Backfill**: `npm run admin:backfill-phone [-- --dry-run]` makes a phone request for every
  request-less booking with a customer name (a rental pickup + return, or an install + its
  takedown, become one request), and converts a request already added by hand as source 'site'
  with "How it came in: Phone call" to 'phone', clearing the `confirm_emailed_at` that was set
  only to stop the automatic email (history line; no email is sent). Idempotent; counts only.
- Proof: `npm run validate:admin-phone` (in validate:admin).

## Calendar & Bookings, Put away, Void (migration 0004, owner-approved 18 Oct 2026)
Built for Valerie on a phone: plain words, 48 px+ buttons, a Back link and a numbered 1-2-3 at
the top of every screen, and a printable guide at `/admin/help`.
- **One map of every button** (`functions/_lib/helptext.mjs`): each `<a>`, `<button>`, toggle and
  upload button carries `data-help` + a `title` sentence from the map; primary actions show a
  visible helper line; `/admin/help` lists every entry by screen (with a warning line on money
  and delete actions) plus "What each status means". `npm run validate:admin-tooltips` renders
  every screen in many states and fails on a control without its map entry, a map entry missing
  from the help page or never rendered, a screen without its steps or Back link, or a "More"
  toggle on Requests (its actions are in the steps panel).
- **Request steps** (`functions/_lib/progress.mjs`), derived from facts, never one stored chip:
  1 New, 2 Invoice sent, 3 Deposit paid, 4 Scheduled, 5 Job done ("Returned" for rentals, set by
  Mark returned), 6 Paid in full; Void off the line. Money (table `payments`) and the job
  (bookings, `request_status.job_done_at`) are separate: a card can read "Scheduled · Paid in full ✓";
  it is Finished only when the job is done AND paid in full, and then offers "Put it away?".
- **Payment box** on each card and invoice: "Mark deposit received" (records the deposit asked
  for) and "Mark paid in full" (records the rest), each with a confirmation and "How did they
  pay?"; "That was a mistake: mark as not paid" voids the payment rows (never deletes); "Void"
  with "Void invoice PNP-… for …? The customer is not told…". With money already received, Void
  asks what happens to it first (all refunded, all kept, part refunded), the same question the
  card's Cancel asks, and refuses without an answer; the edit page's Status picker sends her to
  that button. Money sent back later is recorded on the voided invoice ("I sent money back"),
  once even on a double tap; while any money is recorded as sent back (at Void or later) the invoice cannot be brought back.
  A refund recorded by mistake at Void or Cancel has its own undo on the voided invoice ("That refund was a mistake: undo it",
  asks once, names the amount; `ledger.mjs undoVoidRefund`): it voids that one record, tags its note " (undone)" so it stays
  in the history, and moves no money. It is offered only for a Void or Cancel record, which has no payment method; a refund
  recorded with a method (Card, Cash and so on) gets no undo there. An invoice
  whose payment is also on a voided or live invoice of the same customer says so. A void invoice keeps its number,
  cannot be sent or marked paid, gets a VOID stamp (page and PDF), and the bookings it created
  leave the calendar and the feed (bookings she made by hand stay, unlinked). "More options"
  on an invoice holds only non-money actions. Balances: `balanceOf` in `functions/_lib/ledger.mjs`
  is the ONE source of paid / still owed / paid in full for every surface (see "One balance
  everywhere" below); the refundable damage deposit is shown on its own line.
- **Put away**: "Put away" (any card) sets `request_status.archived_at` (nothing deleted, the sheet
  untouched); a 6-second "Put away. Undo" banner; the Put away section at the bottom of the main
  page has "Bring back" on each. See "Three ways a job ends" below for Done and Cancelled.
- **Bookings** (table `bookings`, kinds per service in `functions/_lib/kinds.mjs`, one colour per
  service: porch orange, party purple, grazing green, rentals blue, always with words). An invoice
  created, sent or marked texted from a request upserts its bookings by (request_key, kind):
  rental pickup on the form's "Pickup date" and return on its "Return date" (older requests:
  One day = next day; Weekend = the next Monday), porch / party / grazing on "Event date", takedown on "Takedown date". A booking she
  made or changed by hand (`edited_by_hand`) keeps her date on every re-send. "Put on the
  calendar" on a card (or drag a request from "Unconfirmed requests" onto a day on a computer)
  opens the pre-filled scheduling screen and marks the request Scheduled; deleting its last
  booking puts the request back to its previous status. Drag a booking to move it (confirm), or
  "Move to another day". Month view (games-out badge, "$ due", "Not returned yet") or List view
  (remembered per device); Upcoming 14 days; double-booking warning when an item is out with
  more people than its stock (bundles expanded from `data/rentals/games.json`).
- **Day sheet** `/admin/day/<date>` (and `/admin/day/today`): bookings in time order with phone,
  items, where, still owed, notes, "Load these items", availability strip, "Still to collect today";
  "Print this list", "Text it to me" (sms: to Settings "My phone number for my day list"),
  "Email it to me" (mailer, to "My email for my day list").
- **Notes** (table `booking_notes`, keyed to the booking and its request, so they survive moves
  and re-scheduling): internal only, shown on the calendar, day sheet and ICS, never in a
  customer email, text, invoice, PDF or reminder.
- **Mark returned** (table `rental_returns`): one tick per item, "Everything came back in good
  shape", note + photo for anything damaged (photos reuse the checklist photo store under key
  `return|…`); sets Job done, or "Returned — check damage" with the damage-deposit reminder; no
  money moves and nothing is sent. "Undo returned" restores the previous status. Overdue returns
  (return day passed in Memphis, not checked in) show at the top of Requests and Calendar.
- **Find a customer**: `/admin/search` (live as she types), accent/case-insensitive on
  `bookings.name_norm`, phone digits and email, plus requests never scheduled; put-away and void
  labelled; newest 50.
- **Tomorrow's reminders** (Memphis date) on Requests and Calendar: "Text reminder" is an
  `sms:<digits>?&body=…` link (marks itself sent), "Mark reminded", or "Email reminder" when
  there is no phone. Wording per kind lives only in `functions/_lib/reminders.mjs` and is
  transactional, as the terms' Text messages clause allows. The private Worker `pnp-mailer`
  emails the same reminder at 10 AM Memphis to customers with an email (cron `0 * * * *` UTC,
  hourly; the daily work runs only in the run that is 10 AM in America/Chicago, which is 15:00 UTC
  in daylight time and 16:00 UTC in standard time, so daylight saving needs no change; every hour
  it also expires unpaid rental holds and sends the hold reminders), Bcc hello@, claiming `email_reminded_at` before sending so it never double-sends;
  void and put-away requests are skipped. Deploy it with `npm run mailer:deploy` (it now holds
  the `pnp-admin` D1 binding).
- **Google Calendar**: `/api/calendar/<64-hex token>.ics` (token in settings `calendar_token`,
  made on first visit to "Link my Google Calendar", replaced by "Make a new private calendar link"
  in Settings). The ONE admin route outside the session guard, because Google fetches it with no
  cookie: a wrong token is 404, every answer is noindex, never in the sitemap or llms files
  (`validate:admin-noindex`). RFC 5545: all-day events unless a time is set, UID
  `booking-<id>@porchandparty901.com`, SUMMARY "Rentals: Rental pickup — Jane Doe", CRLF, folded.
  Google refreshes subscribed calendars on its own schedule (hours); the admin Calendar is live.

Proof: `npm run validate:admin-calendar` runs migration 0004 over sample rows (statuses mapped,
payments backfilled, nothing lost), then the whole flow through the real guard and router on a
local SQLite copy: archive round trip, bookings from an invoice with no duplicates, payments,
void, scheduling and unscheduling, move + ICS, notes kept out of customer outputs, reminders
(Memphis date boundary, sms: encoding, no double email), check-in, games out, search. It needs
Node >= 22.13 (`node:sqlite`); CI runs Node 22.

## Money, taxes, expenses and the Google Sheet (migration 0005, owner-approved 18 Oct 2026)
- **Money tab** `/admin/money?month=YYYY-MM`: "Money received" (payments whose `received_on`,
  a Memphis date, falls in the month), "Still owed for this month's jobs", "Jobs this month",
  income by service (Rentals / Porch decorating / Party & decor / Grazing tables / Other, from
  each invoice's lines through `kinds.mjs`), damage deposits held / refunded / kept, Expenses and
  "Left after expenses" (a simple difference, not profit or tax). Every total opens the rows
  behind it. A 12-month list with a year switcher. Pure sums in `functions/_lib/money.mjs`: a
  payment takes the refundable damage deposit first, then the charges (`ledger.mjs splitPayment`,
  the same split the invoice, card and note use); the deposit part is held (never income); refunds and
  deposits kept for damage are their own `payments.kind` rows. A cancelled (void) invoice is not a
  job and nothing is owed on it, but money received on it stays counted, less what was returned; every
  admin screen and Pearl say it in words ("Invoice cancelled. $90 received, not returned.",
  `ledger.mjs cancelledInvoiceWords`).
- **Damage deposit** box on an invoice: "Refund the damage deposit" / "Keep some for damage"
  (confirmations, amount, method). Records only; no money moves.
- **Year-end summary for taxes** `/admin/money/year?year=`: Porch & Party / Kerseta LLC, money
  received by month, service and payment method, refunds, deposits kept (income), deposits held
  at year end (liability), jobs, expenses by category and month with the itemised list, every
  invoice (number, date, customer, total, paid) and cancelled invoices apart with the money received on each. "Download PDF",
  "Download spreadsheet (CSV)" (UTF-8 with BOM), "Email it to me" (PDF + CSV attached, to the
  day-list email), "Write the Year tab in the Google Sheet", "Download all receipts (zip)". Footer
  on all: "Prepared from Porch & Party's admin records for your tax preparer. This is a summary,
  not tax advice." No tax is computed.
- **Expenses**: "Add a receipt" (camera or files, several at once; photos shrink to 1600 px on the
  phone; PDFs too) stores the original in the private R2 bucket `pnp-receipts` (binding
  `RECEIPTS`, no public URL, served only by the signed-in `/admin/money/expenses/<id>/receipt`).
  Workers AI (binding `AI`, `@cf/meta/llama-3.2-11b-vision-instruct`; PDFs go through
  `AI.toMarkdown` first) reads vendor/date/total/tax/category as strict JSON, parsed defensively;
  every receipt lands as "Needs checking" with low-confidence fields in amber ("Please check
  this"); nothing counts until she taps Save. $0 posture: 25 reads a Memphis day (`ai_usage`),
  well inside the free daily allocation; on failure or the cap the form opens empty with a plain
  message. "Type it in instead" always works. Categories are editable in Settings.
- **Google Sheet sync** (`functions/_lib/sheets-sync.mjs`): tabs "Bookings" (one row per booking,
  upserted by Booking ID), "Monthly totals" (rewritten), "Expenses" (upserted by Expense ID) and
  "Year YYYY" (on demand) in the request sheet, as gsc-bot with the spreadsheets scope. Every
  range passes `rangeFor()`, which refuses any other tab ("Form Responses 1" is never touched).
  After every admin change the sync runs in the background (`waitUntil`); a failure goes to
  `sync_queue`, pages say "Google Sheet will catch up shortly" and retry, Settings has "Update the
  Google Sheet now", and the pnp-mailer cron asks for a full resync daily through
  `POST /api/sync/<settings.sync_token>` (outside the guard like the ICS feed: wrong token 404,
  noindex, POST only; `validate:admin-noindex`). The sheet must be shared with
  `gsc-bot@gsc-automation-493801.iam.gserviceaccount.com` as Editor.

Proof: `npm run validate:admin-money` (Memphis month/year boundaries, deposits apart from income,
void excluded, categories reconcile with the year, CSV/PDF, receipts never auto-saved, AI fallback
and cap, receipts private, zip holds only the year's receipts, sheet sync upsert/idempotent/never
another tab/retry queue, the cron hook).

## Site request form (owner-approved 18 Oct 2026)
- **Page**: `request.html` (built by `scripts/generators/build_request_pages.js`, public and
  indexable) rendered and answered by the Pages Function `functions/request/index.js`
  (`functions/_lib/request-submit.mjs`); markup and validation in `functions/_lib/request-form.mjs`.
  Page 1 asks what they are planning in the canonical service order as **picture tiles** (owner-approved
  mock-up, 20 Oct 2026): each tile is the label around the real radio (same names and values, works
  without JavaScript), a photo (`assets/img/form/<key>-240/480.webp`, `npm run build:form-pictures`),
  one line of what it is and an "e.g." line, no prices (each section shows its own price); "Tap the
  picture that looks like what you want.", "I want more than one of these" reveals tick-box tiles
  ("Go back to one choice"), a green "✓ You picked: …" line (aria-live) and "Not sure? Pick the
  closest one…". Laptop 4 across, phone list rows (`npm run validate:request-form-pictures`). Each service has
  its own questions; every path needs the government photo ID (owner note above the upload) and
  the rules checkbox (`/rules`, `rules.html`, version `RULES_VERSION`; agreed time, version, name
  and IP are stored and logged). Works without JavaScript (server validation, errors listed at the
  top with links); with JavaScript the other sections hide and the phone shrinks the ID photo.
- **ID photos**: private R2 bucket `pnp-ids` (binding `IDS`), JPEG/PNG only, 10 MB max, EXIF and
  other metadata stripped (`functions/_lib/image-clean.mjs`), random object names. Read only by
  the signed-in `/admin/requests/id` route; deleted by "Delete this ID" / "Delete all IDs" /
  "Delete now", or by the pnp-mailer hourly cron 90 days after the ID is ready
  (`functions/_lib/id-auto.mjs`).
- **Never "deleted" when it was not** (24 Dec 2026): a card is marked "ID deleted" only after every
  photo is gone from storage. If storage is not connected or a delete fails, "Delete all IDs" says
  "Couldn't delete those IDs, try again." ("that ID" for one), the card keeps what is left, the hourly
  90-day delete tries it again next hour, and a card being deleted is kept until its IDs go.
- **A deleted card never names a stored ID** (24 Dec 2026): the card is hidden only when none is left
  on it, so a photo added while it was being deleted keeps the card there ("an ID photo is still on
  it"). An upload is written only if the card still reads as it did; one that lands after the card was
  deleted is not added, and the hourly orphan sweep removes the unnamed photo.
- **One ID of several**: a card with more than one stored ID shows one row each ("ID 2: PNG photo,
  added ...", from the file's own upload time) with its own "Delete this ID", which asks first and
  names it; "Delete all IDs" still removes every one. `POST /admin/requests/id/delete-one`
  (signed in; the file's key must be on that card) deletes that file first, then takes it off the
  row (`deleteOneIdNow`). A failed file delete changes nothing; a failed card update says so and
  the same button finishes it. Deleting the last one marks the ID deleted; an old Google Form
  photo in Drive has no per-ID button, and the 90-day clock and Keep stay on the card.
- **Spam ($0; owner, 23 Nov 2026: strangers must not send branded email or hold games, real
  customers are never turned away)**: honeypot, a server-signed render time (under 3 s is refused),
  Cloudflare Turnstile verified at the server once `TURNSTILE_SITEKEY` / `TURNSTILE_SECRET` are set
  (unset = the named note `TURNSTILE_NOT_CONFIGURED` in the logs, and the limits alone apply). A
  request gets the confirmation email and its rental hold only when the robot check passed (or is
  not set up) AND it is under every limit (`RATE` in `request-submit.mjs`): 3 per IP per hour, 3
  per email address per 24 hours, 20 confirmation emails per 24 hours site-wide. Otherwise (no
  token, Cloudflare unreachable or slow past 4 s, an expired token, any limit) it is still KEPT:
  marked "Sent without the robot check", a card note saying why, Valerie's notice and the draft
  invoice, but no email to the typed address, no hold, no bookings; she books it with Schedule once
  she has checked it is real, and the "received" page says Valerie will text. Only a forged token is
  refused (with a retry and the phone number). Past 20 an hour from one IP the form stops storing
  and asks them to call; past 40 owner notices in 24 hours the notice waits on /admin. The
  customer's name in the confirmation email is plain letters only (`first()` in `messages.mjs`).
  Junk lead domains: the Pages setting `BLOCKED_LEAD_DOMAINS` (comma-separated, entries need a dot; production and
  preview; never written in this repo) makes a request from a listed domain or its subdomains get
  the usual "received" answer with nothing stored, sent or held. Unset or empty blocks nobody.
- **Tries that did not go through (9 Dec 2026)**: the honeypot box is `HONEYPOT` in
  `request-form.mjs` (a name no autofill knows, `autocomplete="new-password"`, the password
  managers' ignore marks; it used to be `website`, which autofill could fill, dropping a real
  request with a fake thank-you). Filled with no name, phone or ID photo: answered like a success,
  nothing stored. Filled WITH a person's details: it goes the normal way and, if it passes, is KEPT
  like the held-back requests above ("the hidden spam-trap box was filled in"). Every try that does
  not go through (a field to fix, the page stamp, the robot check, too many from one IP, our own
  save error, a trapped bot) leaves one `form_failures` row (migration 0031,
  `functions/_lib/form-failures.mjs`): time, field names or check keys, browser family, keyed hashes
  of the IP and email, and since 10 Dec 2026 (migration 0034, owner: "it should have the actual
  details of the person") what is needed to call them back, as typed: name, phone, email, event date,
  event type and what they asked for (`detailsOf`); never the date of birth, address, notes or a
  photo. Capped at 10 per IP per hour and 300 per 24 hours; rows older than 30 days are deleted on the
  next form try or /admin load. The main page shows one line, "Tried to send but didn't go through:
  N · M not on the main page · See them →", linking to **/admin/tried**: each try with the person's
  name, Call / Text / Email buttons, the event, what stopped it, "Went through later: <name>" when the
  same email sent a request after, and its own Delete (an inline "Yes, delete it"); "Delete all N
  TEST rows" (only rows whose name had TEST in capitals); and "Check this email" (POST
  `/admin/tried`). A delete removes that row only and writes one `form_failure_deletes` row (which
  row, when, one or all_test; no details). The hourly watch email (`request-watch.mjs`) shows the same
  details with the time in Central; a TEST try is emailed to the owner only, marked TEST. A form that
  did not go through shows "Your request has not been sent yet" at the top, scrolled to, with
  901-355-1518. Guards: `npm run validate:request-lost`, `npm run validate:request-form-watch`.
- **Rentals are a booking**: live availability (`/api/request/availability`, counts only) greys
  booked games; the exact total, due-now (damage deposit + 50%) and at-pickup amounts are shown;
  submitting holds the games 24 hours (`holds`, Settings `hold_hours`, `hold_auto_expire`), puts
  pickup and return on the calendar and drafts the invoice for Valerie to send. An unpaid hold
  expires by itself at its end time (games free again, request stays New, "Hold expired" logged);
  "Mark deposit received" confirms it.
- **After sending**: `/request/received?k=` (noindex) shows the next steps; a confirmation email
  goes from hello@ (`functions/_lib/messages.mjs`, the one templates map and `sendMessage` seam).
- **Referrals**: each request gets a random 8-letter code; `/r/<code>` sets a cookie the form reads
  and the card says "Referred by <name>". No reward, no discount, no review ask.
- **Holds (Valerie's controls)**: on a held rental card, in "Holds ending soon" (top of Requests and
  Calendar & Bookings, threshold in Settings, tab badge "N holds ending soon") and in the
  Calendar's Held view: Reserve their games longer (see "Rental extras": 3 days, or the days she types), Keep
  holding — I'll handle it (no end time), Release now, Mark deposit received, Call, Text a
  reminder / Email them. Settings: hold length, automatic expiry switch, reminder on/off and
  hours before the end. Every change is logged on the request. Holds ending a day are on its Day
  sheet and in "Text it to me".
- **Messages**: one templates map (`functions/_lib/messages.mjs`) and one seam, `sendMessage(channel,
  template, ctx)`: texts are free sms: links from Valerie's phone (no paid SMS provider), every text
  button has an "Email them" twin that sends at once from hello@. Confirmation: emailed by itself
  once when a deposit is marked received, then the "Text them it's confirmed" screen. Thank-you:
  emailed by itself the morning after Job done / Returned (10 AM Memphis cron), once; never for
  void, no email, or "Don't send a thank-you"; undoing Job done first cancels it; the rental
  deposit line only after a clean return. It carries the referral block (four services, Text /
  Email a friend, Share on Facebook, the customer's /r/<code>). No review ask, no discount.
- **Mailer cron** (`workers/pnp-mailer`, `npm run mailer:deploy`): hourly `0 * * * *` UTC: hold
  expiry and hold reminders; at 10 AM Memphis: day-before reminders, thank-yous, sheet resync;
  7 AM Memphis every day: Valerie's to-do email (Your week on Mondays).
- **Guard**: `npm run validate:request-form` and `npm run validate:request-messages` (in `validate:admin`).

## Requests on a phone (owner, 19 Oct 2026)
The request list comes right after the heading and the thin week banner (see "Main page top"). Tomorrow's reminders are one tappable line at the bottom ("3 reminders ▸"). The
three-step panel sits under the list on a phone, on top from 900 px. Each new website request
wears **NEW** until Valerie taps it, opens More / Edit / any button on the card, arrives
from the New-request email link, or acts on it (status, invoice, put away). Opened is stored in
`request_opened` (migration 0016, every older request backfilled as opened); the rule is
`functions/_lib/request-new.mjs` (`npm run validate:admin-requests-phone`).

## Job card redo (owner-approved mock-up "P&P Job Card Redo", 25 Oct 2026)
Every card type (party & decor, porch, grazing, rentals). Guard: `validate:admin-job-card`.
- **Header**: Customer N · service, name, the event line, then **"Asked Sun 25 Oct, 12:06 PM · 2
  hours ago"** (Memphis time; minutes, hours, then days; `card-told.mjs askedWords`). More keeps it.
- **Step bar**: "Step N of M: <what>" plus a green ✓ chip only for steps already settled (undo
  beside the last ✓). Steps still to come are not drawn.
- **Step 1 (call back)**: two big buttons, **📋 Open the walk-through checklist**
  (`/admin/checklist/online?r=`, party / porch / grazing) and **💬 Text <first name> the questions
  (N still to ask)**: a free `sms:` link (body URL-encoded, `quick-texts.mjs smsHref`) with only the
  questions the request did not answer, numbered 1, 2, 3, in Valerie's words ("Hi <name>! 💕 I'd
  love to help you create a beautiful hotel room setup / porch / party for your <occasion>! … —
  Valerie, Porch & Party"). Ten for party & decor (occasion; hotel or address; date and ready-by
  time; guests; decorations; inspiration photos; colors or theme; add-ons; takedown; budget);
  porch, grazing and rentals have their own sets (porch size, food, allergies, games, pickup time,
  return). A tap logs "Texted: the questions still to ask". Then **What they told us** (always
  visible: event, where, ready by, guests, budget, colors & notes, grazing / add-ons, takedown;
  rentals: games, pick up, back; an empty or "Not sure yet" answer never shows), the **Still to
  ask** chips (the same missing list) and **After the call: are you taking this job?**.
  Rules: `functions/_lib/card-told.mjs`.
- **More about <first name>** is ONE section: Contact & ID · Money · Notes (+ Add a note lives
  here; the newest note still shows on the card face) · Everything they wrote (the job lines, the
  calendar link, "Change the … day or time", the other buttons, then every other answer), then
  Edit · Print checklist · Put away.
- **Bottom row**: "📄 Invoice draft: $X · Check and send" and "✕ Cancel this job" on one line;
  Cancel stays apart, labelled, and confirms first.

## Step cards, tentative -> confirmed, invoice quick-adds (owner-approved 19 Oct 2026, migration 0018)
- **Step cards** (`requestCard` in `views.mjs`, rules in `functions/_lib/steps.mjs`): NEW, service,
  name, one date line; the short step bar (see "Job card redo" above) with ONE "undo" beside the last ✓; then ONE "Next step · step N" box (one
  sentence, one big button, small Call / Text where useful). Everything else (answers, phone and
  email, ID, notes, history, Edit, Print checklist, Put away, the Payment box, the other buttons)
  is under "More about <first name>". "✕ Cancel this job" is NOT under More: it is the grey button
  at the very bottom of every card (see "Cancel any job in two taps" below).
  - **Calm card** (owner-approved mock-up, 20 Oct 2026; `validate:admin-card-calm`): always
    visible: name, Call / Text, the when-line, the "🚚 Business delivery" tag, the **Latest note**
    (newest note in full + its day), then the next step. "More about <first
    name>" holds four plain sections (job card redo, 25 Oct 2026): Contact & ID · Money · Notes
    (+ Add a note, all notes, then history newest first, 5 shown + "Show all (N)") · Everything they wrote, then
    a quiet row Edit · Print checklist · Put away. Raw ISO dates and UTC history stamps read as Memphis
    words on screen only; stored rows never change.
  - **One money wording** (`ledger.mjs dueWords`): "$180 due ($130 + $50 refundable deposit)"
    when a refundable deposit is not collected yet, else "$130 due": card, to-do email, invoice
    page, Money's Not paid yet, Edit page and the day list. `balance.owed` still excludes the deposit.
  - Rentals: Called back -> Invoice sent ("Review & send invoice" opens the website's draft in the
    editor) -> Deposit paid ("Games reserved until <time>" + "Reserve their games longer" holding the hold controls)
    -> Picked up ("Mark picked up", with "They paid the rest now" ticked when money is owed) ->
    Returned -> Deposit given back ("Deposit returned, finish" records the refund; "Keep some for
    damage" opens the invoice). A rental picked up with money still owed gets "Paid in full" too.
  - Party & decor / Porch / Grazing: Called back -> Invoice sent ("Create invoice") -> Deposit paid
    -> Setup done (porch: Install done) -> Takedown done (or "Not needed"; grazing: Pickup,
    optional) -> Paid in full.
  - Every step is DERIVED (invoice sent, payments on Money, job_done_at, bookings.done_at, the
    check-in, the takedown, damage-deposit refund/kept rows), so doing it anywhere ticks it. Only
    "Called back" and the "Yes, book it" answer are stored: `request_steps` (migration 0018,
    additive; requests already Scheduled were backfilled as called + confirmed). The next step is
    the first one not done, except on the job's own day (setup / pickup), when the job comes first.
  - **A later step ticks Step 1** (owner, 20 Oct 2026; `progress.mjs pastFirstCall`): once the
    invoice went out (email or Mark as sent by text), a payment is recorded (even on the draft),
    she put the job on the calendar herself (`progress.mjs bookedByHand`: the request is Scheduled,
    or a first booking was made or moved by hand; the website's own pencilled game pickup / return
    never counts), the games were picked up or the job is done, "Call or text <name> back" counts
    as done by itself. Derived on every read, never written: no old row changes, and undoing the
    later fact (Void then Bring back, "Mark as not paid", taking the booking off the calendar,
    Undo job done) brings Step 1 back on the card, the callback list and the 7 AM email's "Call
    these people back". A "Called back" she tapped stays. "Mark as not paid" on an invoice that
    never went out makes it a Draft again (not "Sent"). Guard: `validate:admin-step-tick`.
  - Undo: a tap on the card is taken back there (Called back, Setup done, Takedown / Pickup done or
    not needed, Picked up, Returned via the check-in); a money or invoice step only explains where
    to change it (the invoice / Edit page). Nothing deletes a payment or an invoice.
- **"After the call: are you taking this job?"** (inline on step 1 since 25 Oct 2026, no dropdown):
  **Yes, book it** (the day(s) from the request in words, "change" opens the date box; an optional
  **Ready by** time (games-only rental: pickup time) saved on the booking; books the install / setup or the rental pickup + return as her bookings, books the
  form's takedown day, keeps a held rental held with no end time), **Not yet** (called only; "Not
  booked yet: Book it now" stays on the card), **No, put it away** (puts it away, frees held games).
  Routes: `functions/_lib/admin-steps.mjs` (`/admin/requests/talked`, `/called`, `/note`);
  `/admin/calendar/bookings/:id/done` marks a takedown, grazing pickup or rental pickup done.
- **Tentative -> confirmed** (`steps.mjs isConfirmed`, the one rule): confirmed = "Yes, book it",
  a booking she made from the request (Book it / drag / the booking screen), a phone request, money
  in, or the job done. Until then every date of the request is an OUTLINED "Requested · not
  confirmed" chip (held rentals: "(games held)"; their games still count as out), on the month,
  the phone day list, Upcoming (now with requested days), the list view and the Day sheet. The
  Calendar's **Unconfirmed requests** list (was "Unscheduled requests") shows each with its
  "Asked for <day>" chip (opens that month), Open the request and Book it; the Monday summary has
  "Unconfirmed requests" under Needs you (redeploy the mailer after a change).
- **Dates without a year** (`calendar.mjs parseFormDate`): "11/3", "11-3", "Nov 3", "November
  3rd", "Tue 3 Nov"... read as the next 3 Nov on or after today (Memphis); the engine's Date.parse
  is only used with a four-digit year (it picked 2001). The 19 Oct report ("3 Nov request shows as
  unscheduled, no chip"): the answer was stored right (2026-11-03) and its chip was on November,
  but October's month (grid and phone list) stops at 31 Oct, Upcoming listed only bookings, and the
  old list gave no date; Upcoming and Unconfirmed requests now show it.
- **Invoice quick-adds** (`invoiceEditorPage`, since 20 Oct 2026 the labelled list under ONE
  "＋ Add something to this invoice", see "Calm invoices" below): Delivery fee, Discount (she types it, kept
  negative), Setup / takedown fee, Damage deposit (refundable), A porch package, and on a rental Extra game:
  the games free for the whole pickup -> return span (booked or already-in-the-rental ones
  disabled), "Complimentary (no charge)" -> a $0 line (note `free`) + the invoice note
  "Complimentary Nth game: <game>". Prices: `data/offers/services.json invoiceQuickAdds` only.
  Paid or free, the game is written onto the rental's bookings as "<game> (extra game)"
  (`functions/_lib/extra-games.mjs syncExtraGames`, on every invoice save / send / texted), so
  availability, the calendar, the Day sheet and the clash checks count it; removing the line frees it.
- Proof: `npm run validate:admin-step-cards` (in validate:admin).

## Money tab (calm layout, owner-approved 19 Oct 2026)
- **Order**: the big numbers (Money in, Still owed, Tips, Expenses, Left after expenses; plus
  "Expected if confirmed" when ticked), then **Not paid yet**, then Jobs, Tips, Expenses, and
  "More numbers" (by service, deposits held, requests this month, month by month, taxes).
- **View** (kept in the URL): `By month` (`?month=YYYY-MM`, ‹ ›, this month by default) or
  `All jobs` (`?view=all`: Upcoming nearest first, then Past newest first). A job row shows name,
  service chip, date, total, paid, still owed, tips (`jobRows` / `viewRows` in `money.mjs`).
- **Include unconfirmed jobs** (`unconf=1`, default off): requests not confirmed by the rule in
  `steps.mjs` show dashed, "Not confirmed"; their invoice charges go only into "Expected if
  confirmed", never into Money in or Still owed.
- **Leave out refundable deposits** (default on; `deposits=in` turns it off): Money in = charges
  received + deposits kept for damage; off, everything received, labelled "deposit (given back
  later)". A deposit is never owed.
- **Tips** (table `tips`, migration 0019): "+ Record a tip" (amount, date, Cash / Zelle / Cash App /
  Other, optional recent job, note). Never a payment, never on an invoice or in its balance, never
  owed; on the job row, the request card history and the Monday summary ("· tips: $X").
- **Expenses**: "+ Add an expense" (by hand) and "Upload a receipt" (read by Workers AI, checked
  and saved by her; "Check N receipts" while any wait). Tip and expense changes are kept in
  `money_history` and shown under History. `npm run validate:admin-money-calm` proves all of it.

## Calm calendar: Calendar & Bookings for laptop and phone (owner-approved mock-up, 19 Oct 2026)
- **Computer (900 px and up)**: the month grid comes first and largest (service colours + words;
  not confirmed = a dashed outline reading "? Party: Name", a held one "? (games held) ..."; the
  colour key and "Filled = booked · Outlined = requested" legend above it). The right margin
  column holds the numbered steps in the owner's words (`STEPS.calendar` / `PANELS.calendar` in
  `functions/_lib/helptext.mjs`): 1 See what's coming up (the Find a customer box, submitting to
  `/admin/search` with live results; Every booking as a list; Link my Google Calendar) · 2 Put a
  request on the calendar (Unconfirmed requests, Takedowns to schedule, Still to decide, Add a
  booking; drag a request or a booking onto a day still works) · 3 Plan your day (today's count,
  Today's list) · 4 Check tomorrow's reminders (who, what, time, Text reminder / Email them / Mark
  reminded, sent ✓). Step 5 Look over the next 14 days (the old Upcoming list) sits under the
  month. "Every booking" (the old List view, past bookings one tap away) is a section at the
  bottom; the List button and Step 1's link jump to it. Alerts (holds ending soon, overdue
  returns, double-booked) stay above everything.
- **Phone (under 900 px)**: Step 1's search at the top; a small month with one coloured dot per
  job (hollow = not confirmed); tapping a day shows that day's jobs right under the month (every
  day has a panel, `data-month-day`, one shown; default today). Tapping a job opens its details:
  time, where, games / what to bring, what is left to collect or Paid in full ✓, the deposit, a
  hold or note, with Call, Text and Open their card (Open the day sheet below). Steps 2-5 are
  numbered rows with a chevron, holding the same content as the computer. No dragging on a phone.
- **Yes, book it on the calendar is the Requests card's own action**: `bookYesForm` in
  `functions/_lib/views.mjs` builds the one form (the card's talk box and the calendar both call
  it) and `POST /admin/requests/talked go=yes` books + confirms. On the calendar (Step 2 and an
  unconfirmed job on a phone's day) it opens to the day(s) prefilled with the requested day, then
  "Book it"; `back=/admin/calendar?month=YYYY-MM` (only that shape is followed,
  `admin-steps.mjs calendarBack`) brings her back to "✓ Booked Name: ..." with the chip solid and
  the request off Unconfirmed requests. Takedowns to schedule: "Schedule takedown" -> the day ->
  "Book takedown" (the card's `/admin/requests/takedown-inline`), "Not needed" (the card's
  `/admin/requests/takedown plan=customer_handles`); "More choices" opens the full booking screen.
- Code: `calendarPage` and `CALM_CSS` in `functions/_lib/views-calendar.mjs`; data in
  `functions/_lib/admin-calendar.mjs calendarPage`. Help text for every new control (`cal.stepRow`,
  `cal.pday`, `cal.pjob`, `cal.jobText`, `cal.daySheet`, `cal.yesOpen`, `cal.bookYes`, `cal.tdOpen`,
  `cal.tdBook`, `cal.tdNotNeeded`, `cal.everyBooking`).
- Proof: `npm run validate:admin-calm-calendar` (in validate:admin): month before the steps,
  steps 1-5 in the owner's words, the search in Step 1, the phone month + day panel + job details,
  Yes, book it = the card's form and lands back solid, dashed vs solid, the takedown buttons, and
  everything the page had before (every-booking list, drag, Add a booking, Day sheet links).
## Rental extras (owner, 19 Oct 2026)
- **Rental invoice note** (`functions/_lib/invoice-note.mjs`, one function): money left after the
  amount due now -> "Pay the rest ($R) at pickup. Text or call 901-355-1518 to set your pickup time
  at Mt. Moriah Station unless otherwise agreed upon."; nothing left -> "This covers everything.
  Nothing more to pay at pickup. ..."; paid in full -> "Paid in full. Thank you! ..." on the ONLINE
  invoice page only (no email or extra invoice is ever sent for it). Business delivery (the
  request's tick or a Delivery fee line): "at delivery" and "Text or call ... to set your delivery
  time unless otherwise agreed upon." R = total minus the amount due now (or paid, if more): step
  ② of the pay box, or its "Still owed" once more than the deposit is in. The amount due now takes
  the refundable deposit first; a deposit it does not cover stays in the sum and is said in words
  (20 Oct 2026): "Pay the rest ($20.00 + $50.00 refundable deposit = $70.00) at pickup." Phone
  and place from games.json `pickup`. A note Valerie typed wins (the automatic one is left out);
  the website's old draft note does not count as hers. New website drafts carry no note of their
  own. Nothing stored is rewritten: sent invoices keep their stored notes and lines.
- **Business delivery** (`scripts/lib/business_delivery.js`): "Renting for a business? We can
  deliver to your business for $20." on /rentals/ (Where, the pickup FAQ, How pickup works), the
  FAQ rentals section, /rules and llms.txt; the price is `data/offers/services.json
  invoiceQuickAdds.deliveryFee` (the invoice quick-add's). The /request form does NOT offer it
  (owner, 19 Oct 2026: removed so nobody lies about being a business or gets ideas); the server
  ignores any business_delivery / business_name / delivery_address it is sent. Valerie sets it
  herself: Change anything on this request → Customer details → Business delivery (name +
  address; empty address = pickup), stored in `requests.details_edits` and laid over the answers
  "Business delivery", "Business name", "Delivery address" (`requests.mjs applyEdits`), and adds
  "+ Delivery fee" on the invoice. Or in Step 1 on the card: "How do they get the games?" (They
  pick up at Mt. Moriah Station / Business delivery) writes the same answers, logs a request event,
  and adds ONE "Delivery fee" line at the services.json price to a draft that was never sent (pickup
  takes it off again); a sent invoice is never touched (`delivery.mjs`). An invoice with a Delivery
  fee but no address shows "🚚 Business delivery: add the business name and address" on the card.
  The pickup step reads "Delivery: <date> · Deliver to <business>, <address> · Mark delivered", the
  return "Collect: <date>", the 7 AM email "delivery" / "collect". Set: the card shows "🚚 Business delivery <business>, <address>",
  the pickup / return bookings move to that address (and back when cleared) and read "Delivery" / "Collect" on the
  calendar, Upcoming, the list and the Day sheet (`calendar.mjs deliveryAddress / rentalPlace`).
  Home rentals stay pickup and return at the safe exchange zone. Facebook listings are hand-written:
  add the same sentence there.
- **Holds**: 48 hours from the request by default. "Reserve their games longer" (subtext "Give
  more time to pay", owner-approved sample 20 Oct 2026) opens inline: "Held until <end>", a box
  prefilled 3 + "more days" + Save, a live "New date: <...>" line that follows what she types
  (same Memphis-time rule as the server), and Cancel. Save adds 3 days (or exactly the days typed)
  on top of the CURRENT end time (reserved by hand with no end date: now + N days), repeatable,
  each logged; the card says "Games reserved until Fri 23 Oct, 11:59 PM" and then "✓ Games
  reserved until <new date>". The Hold expired notice carries the same control. No 24 / 48 h menus. Numbers: `data/offers/services.json rentalHolds`
  (`functions/_lib/hold-rules.mjs`); the public pages read the same. Existing holds are untouched.
- **Waiting N days** on step 1 of a card ("Sent today", "Waiting since yesterday", "Waiting N
  days", red from 3): Memphis calendar days (`steps.mjs waitingDays / waitingWords`).
  `functions/_lib/callback-list.mjs callbackRows` lists every request still waiting for a call
  (not phone, not put away), oldest first, for a later daily email (not sent yet).
- **Invoice editor**: superseded by "Calm invoices" below (rows with ✏️ Change, the ＋ Add list,
  the numbered "How <name> pays" summary); still ONE big "Send invoice" (Save draft and See it
  before sending small).
- Proof: `npm run validate:admin-rental-extras` (in validate:admin).

## Calm invoices: auto draft, No deposit, the maths in words (owner-approved mock-up, 20 Oct 2026, migration 0020)
- **Auto draft** (`functions/_lib/auto-draft.mjs makeAutoDraft`): the moment a request arrives (the
  website form, `request-submit.mjs`, and a phone booking, `admin-calendar.mjs createBookingRoute`)
  a DRAFT invoice is made from it with the same prefill as Create invoice (`pricing.mjs
  prefillLines`). It is never sent by itself and never emailed. One per request: a request with any
  invoice gets nothing. A failure never loses the request: it is logged on the card ("The invoice
  draft could not be made by itself… Tap Create invoice.") and the card keeps Create invoice. New
  requests only: nothing is made for a request that came in before this shipped.
- **Starting lines**: game rentals and porch as before; party & decor = "Party decor: <event>" at
  the website's "from" price (`services.json` celebration, `PRICE_TABLE.celebrationFromCents`) with
  where · guests · budget in the line note, shown in the editor as "Starting price from your price
  list"; grazing = "Grazing table styling: <event>" at the grazing "from" price, plus "Food (at
  cost)" (price needed) when they asked us to source the food; Takedown when they said yes (or a
  phone booking with its takedown booked). `invoices.auto_draft = 1` marks the auto draft;
  `invoice_lines.auto` marks each starting line (start / food / takedown / rental / porch /
  deposit) while it is exactly as written (the editor posts `line_auto` = kind:signature,
  `util.mjs autoTag`; a changed line saves with `auto` NULL).
- **Drafts are owed by nobody**: `ledger.mjs balances` gives a draft `owed` 0 and `draft: true`;
  `dueWords` / `dueCents` say nothing for it; Money (`money.mjs`), Not paid yet, the calendar
  ("Invoice not sent yet"), the card and the 7 AM email never count it. Its `remaining` and
  `depositOwed` are unchanged, so nothing reads it as paid or its damage deposit as collected.
- **The card**: on the invoice step the next-step box reads "📄 Invoice draft ready: $X" + "Made
  from <name>'s request. Nothing has been sent. Check the price, then send." with the big "Check and
  send the invoice"; while another step comes first it sits in the card's bottom row as
  "📄 Invoice draft: $X · Check and send", on the same line as ✕ Cancel this job (job card redo,
  25 Oct 2026). Bookings made for the request carry its invoice.
- **What they want changed** (Edit page section 1, `admin-edit.mjs saveWant` → `rebuildAutoDraft`):
  an auto draft that was never sent is rebuilt to match; every line she typed or changed by hand is
  kept; the flash says so. A sent or void invoice, or a hand-made one, is never touched.
- **Editor**: each line at rest = name, note, "qty × price", total and a visible ✏️ Change; one
  line open at a time; ✓ Done with this line; "Remove this line…" apart in red, asking "Remove <line>
  from this invoice?" in the page (no pop-up); "Total so far" live; ONE "＋ Add something to this
  invoice" opens Something else / Delivery fee / Setup / takedown fee / Damage deposit (given back) /
  Discount / A porch package (/ Extra game on a rental); the new line opens with the cursor in its
  price, marked NEW LINE. "See your prices (Quick Pricing Summary)" opens `/admin/pricing` in a new tab.
- **How they pay**: Half now · All now · Other deposit · No deposit, each with its live amounts in grey.
- **The maths in words** (`functions/_lib/pay-steps.mjs payStepsOf`, the same everywhere: invoice
  page, customer email, PDF and its text message, the card's Payment box, the 7 AM email): Total,
  then "How <first name> pays": ① Deposit · now · holds the date $X, ② The rest · by Wed 28 Oct $Y,
  "$X + $Y = $Z total"; All now = ① All of it · now; No deposit = "No deposit. Nothing to pay now."
  + ① All of it · by <date>. With a damage deposit the total also reads "$80 rental + $50
  refundable damage deposit" and its line "Given back after the event". A paid step turns green
  "✓ paid Tue 20 Oct" and "Still owed" shows the rest. The customer's email says "How you pay",
  "① Deposit now (holds your date)", "② The rest, by Wed 28 Oct". The old one-number "$X due now"
  band is gone. The numbers are the ones every invoice always had (`deposit_due_cents`).
- Proof: `npm run validate:admin-invoice-calm` and `validate:admin-pay-plan` (in validate:admin).

## One balance everywhere (20 Oct 2026)
- **One source**: `balanceOf` (`functions/_lib/ledger.mjs`) works out paid, still owed
  (`remaining` = total - paid), charges owed, damage deposit not collected yet and `paidInFull`.
  `payStepsOf` (pay-steps.mjs) and `rentalNote` (invoice-note.mjs) read it; `dueWords` /
  `dueCents` / `owes` / `balanceWords` word it. Money (`money.mjs`) splits each payment with the
  same `splitPayment`.
- **The split**: money received takes the refundable damage deposit first, then the charges
  (what the website promises: due now = damage deposit + 50%). So a customer who has paid less
  than the total always has something due and is never told "Paid in full" (the old
  charges-first split said "Paid in full" with the damage deposit still to pay).
- **Every surface says the same number**: invoice page (box, balance line, note), customer email,
  text, PDF ("✓ paid" steps and "Still owed" now on all three), card, Money job rows (Total - Paid
  = Still owed with deposits left out or counted), Not paid yet (Total / Paid / due words and the
  reminder amount), Day sheet, calendar "Collect at pickup", 7 AM email.
- Proof: `npm run validate:admin-balance-one` (in validate:admin): 12 rental invoices (deposit
  paid, damage deposit + 50% paid, part paid, paid in full, no damage deposit, deposit smaller than
  the damage deposit, No deposit, All now, paid more than the deposit) rendered on every surface;
  fails if any two disagree or anything says "Paid in full" with money left.

## Quote form contract (rentals v3, owner-approved 15 Oct 2026)
Legacy intake: the site's /request form replaced it and takes its choices from the live inventory.
Old answers keep these strings forever, so each must still name an item (available or removed)
or a bundle in games.json (`npm run validate:admin-prices`). The Google Form is rebuilt by hand; the admin prefill maps these exact strings
(`formChoice` in `data/rentals/games.json`). `npm run validate:admin-prices` reads this list and
fails if a string is missing from the data, maps to the wrong price, or names a hidden item.

"Which games?" (checkboxes):
- `Giant Connect Four`
- `Cornhole set`
- `Giant Color Stack`
- `Giant Uno`
- `Grab the Mic`
- `Inflatable movie screen`
- `Card table with cup holders`
- `Pick 3 bundle ($110)`
- `Pick 5 bundle ($175)`
- `Whole Yard, all 6 games ($195)`
- `Movie Night, screen + 2 games ($110)`
- `Game Night, card table + 2 games ($85)`
- `The Whole Party, all 8 items ($235 day / $350 weekend)`

"How long?" (multiple choice):
- `One day (24 hours)`
- `Weekend (Friday pickup, Monday return)`

"Pickup date" replaces "Delivery date". The delivery address, city and pickup-time questions are
gone: pickup and return are at Mt. Moriah Station, time set by text or call after payment.

## Rental dates (owner, 19 Oct 2026)
The website form (`/request`, rentals path) asks "What date is your event?", then "How long?":
`One day` or `The entire weekend (Fri, Sat and Sun)`, then the pickup and return days:
- One day: pickup "The day before" or "The morning of"; return "The day after" or "2 days after".
- The entire weekend (the Fri-Sat-Sun holding the event date; a Monday-Thursday event is refused):
  pickup "Thursday" or "Friday"; return "Monday" or "Tuesday".

Prices never change with the days: one day is the day price, the weekend the weekend price
(`data/rentals/games.json`). The days are computed in ONE place, `rentalSpan` in
`functions/_lib/calendar.mjs`, and stored as the "Pickup date" and "Return date" answers. The
games count as out every day from pickup through return (availability, clash checks, holds).
The calendar shows the pickup chip, a striped "Rental out" chip on each day between, and the
return chip (outlined "Requested" chips for an unpaid request); the Day sheet and the Monday
summary list "Rental out" too. Edit (Bookings) has "Rental dates": both days in one Save, history
old → new, and a plain warning naming the game and dates when the span clashes (it still saves).
`npm run validate:rental-dates`. The Google Form strings above are the one imported old request.

## Inventory (owner-approved 18 Oct 2026; its own page 19 Oct 2026)
Valerie adds, edits, removes and brings back rental items on **/admin/inventory** (main nav
"Inventory", the Settings "Inventory" section's Open Inventory button, the Day sheet games grid).
Old addresses redirect: `/admin/settings/inventory[/new|/<slug>]` -> `/admin/inventory[/new|/<slug>/edit]`
(their saves still work), `/admin/settings#inventory` lands on the page. The page's address is
`INVENTORY_HOME` in `views-inventory.mjs` (moving it is that line plus the nav link in `layout()`).
- **Two separate ideas, never both called "available"** (owner, 19 Oct 2026): **Offered / Not
  offered** is set by hand (Remove / Bring back); **In / Out** is computed from the bookings. Each item
  shows one pill: "In" (solid green) · "Out: <First L.>, back <Tue 20 Oct>" (solid red; "was due back" when
  overdue and not checked in) · "1 of 2 out" (multi-set items, green: some are in) · "Reserved until <Memphis time>"
  (solid red: it is taken today; a website hold not paid yet; "Reserved by hand (no end date)" when held by hand) · a small "Next booked:
  <range>" line · "Not offered" (grey, its own group at the bottom with Bring back, never In / Out).
  Tap an item -> `/admin/inventory/<slug>`: its upcoming bookings (each with Open that day), then
  Edit / Remove / Bring back. Code: `itemStatuses` in `functions/_lib/inventory.mjs`, built on
  `rentalWindows` / `isOut` (calendar.mjs): the whole pickup -> return span, held or confirmed.
- **One matcher.** Booking words are matched to items by `expandItems` (`namesItem`/`matchText` in
  calendar.mjs): the inventory name anywhere in the words, any case, punctuation or spacing, other
  words ignored (the 19 Oct production booking "Giant Uno, Grab the Mic, Inflatable Movie Screen,
  Projector, movie night bundle for $110 + $50 deposit refunded on tuesday"). The /request
  availability answer, the booking picker, the clash checks, the calendar, the Day sheet and
  Inventory all read it, so a customer can book an item only when it is offered AND not out on their
  dates. `npm run validate:admin-inventory-status` (in validate:admin) compares Inventory's Out with
  the availability answer and the clash check for every item over 24 days.

## On a phone: Inventory first, Back everywhere, Call / Text (owner-approved mock-up, 20 Oct 2026)
Guarded by `validate:admin-phone-fixes` (scripts/validators/validate_admin_phone_fixes.mjs).
- **Inventory reads phone-first.** The first thing on `/admin/inventory` is two tiles, **N OUT now**
  (red) and **N IN** (green): units (sets), not rows, from `inventoryTotals` in `inventory.mjs` over the
  same `itemStatuses` (live inventory + bookings); Not offered items count in neither. Then one list:
  Out games (solid red **OUT**, "<First L.> · back <Tue 20 Oct>"), then In (solid green **IN**, "IN 2",
  "1 of 2 IN"), then grey **NOT OFFERED** (`nowRow` in `views-inventory.mjs`). The editing tools (add,
  photo, description, Offered / Not offered, game price) sit below in "Edit games", folded shut unless
  a save message is showing.
- **Games per set** (`perSet`, optional, default 1, 2-10): the owner has ONE Giant Color Stack set of
  2 games (20 Oct 2026). Quantity counts games (2: what a booking, a bundle and the OUT / IN tiles
  count); perSet is the games in one set (2), so the row reads "IN 1 set (2 games)", "1 of 2 games IN",
  "OUT", and invoices say "Giant Color Stack (1 set of 2)" (the older "(2 sets)" still reads as 2).
  Editor field "Games in one set". Cornhole has no perSet: 1 set, 1 game.
- **The top bar** (`layout()` in `views.mjs`): every signed-in screen except the main page opens with
  "← Back" (history back when she came from an admin screen, else the screen's parent) and where she
  is on the right; it reads "← Back to main page" when its target is `/admin/` (`backLabel`).
  A Home Screen icon has no browser Back button.

## Main page top (owner-approved mock-up, 20 Oct 2026)
- **No "← Back" on `/admin/`** (`layout(..., { home: true })`): the bar is the heading
  "Main page: Customers" with "Every request, newest first" under it. The menu item (phone ☰ panel
  and laptop nav, one `<nav>`) is "Customers (main page)", so home is always named.
- **Week banner** (`weekBox`): one thin line, nothing to open, no arrow, no service breakdown.
  "This week: N new · last week M", then this week's requests newest first (short names, " · "
  between), each unopened one with the NEW badge (`data-week-new`; opening the card removes it with
  the card's own NEW). A name jumps to `#c-<key>`. More than 6: the newest 6, then "+K more" to the
  first card not named. Phone: names on the line under the count; from 900 px one line with "|".
  Quiet week: "This week: no new requests · last week M".
- The wording and layout above are copy, set in `views.mjs`; no validator pins them (test cleanup, 1 Nov 2026).
- **Actions land on the card.** A POST that redirects to Requests (`/admin/?m=…`) with no anchor gets
  `#c-<key>` of the card it came from (the form's `r`, else the invoice's or booking's request):
  `cardAnchorFor` / `toRequestsWithoutAnchor` in `admin.mjs`. The "Confirmed" screen's Done goes to the card too.
- **Open ID photo** opens over the card (full-screen viewer, big ✕ Close, Escape, tap outside or swipe
  down; focus goes back to the link). The image is still the private no-store `/admin/requests/id`.
  Without JS the link is a same-tab page, `/admin/requests/id/view`, with the top bar and Back to the card.
- **📞 Call / 💬 Text ▾** sit top right of every request card at every step when a phone number exists
  (`quickContact`): `tel:`, and Text ▾ opens the quick texts below (without the page script, a blank `sms:`). No paid SMS.

## Quick texts behind 💬 Text ▾ (owner-approved mock-up, 20 Oct 2026)
Code: `functions/_lib/quick-texts.mjs` (the words, the stage -> best 3 rule, the filled-in values),
`functions/_lib/views-quick-texts.mjs` (the menu + page script). `validate:admin-quick-texts` proves the menu rules, the `sms:` link and the
"Texted:" log; the words live only in `quick-texts.mjs` and are not pinned.
- **💬 Text ▾** (top right of every card with a phone number) opens the quick texts. Phone: a bottom
  sheet, "Text <first name>" + the number and **✕ Close**. Laptop (900 px and wider): a panel under
  the button, the list left and the chosen text right.
- Order: **✏️ Blank text** ("Hi <first>! " + the sign-off), then **Best right now (<where the job is>)**:
  3 green texts picked by the card's current step (games out: Set return time, Return is today,
  I'm here; porch up: Set takedown time, We're here, Running late), then **All texts for this job ▾**
  (folded on a phone): Game rentals (rentals) or Porch, party and grazing (other jobs), Any job,
  Booking and money (It's confirmed, games-held reminder (rentals only), Payment reminder, Thank you;
  the old buttons in the steps stay where they are).
- Tapping a text shows it filled in from the request (first name, day, return day, amount, deposit,
  items, hold end, invoice number) in a box she can change; anything not on file reads **"__"** and
  the hint says "Fill in the blank before you send." Every text ends on a new line
  "— Valerie at Porch & Party".
- **Open in Messages to send** (phone; laptop: "Open in Messages (Mac linked to iPhone)", with
  **Copy text** first) opens an sms: link built from the words in the box at that moment. Free: she
  presses Send in Messages. The card gets a history line **"Texted: <title>"** (`/admin/msg/tapped`,
  `quick=<id>`; It's confirmed, the hold reminder and Thank you also tick their older "texted" mark)
  and she stays on the same card. No phone number: no Text button, as before.

## Settings (calm layout, owner 19 Oct 2026)
Short sections, each opening with one sentence, folded on a phone and open on a computer
(`SETTINGS_SECTIONS` in views.mjs): Your payment details · Emails & reminders (day list, Monday
summary, rental holds) · Inventory (Open Inventory) · Google Calendar link · Website auto-update
status (the Inventory page's "Website updating… / Live ✓" box) · Google Sheet · Expense categories ·
Password. Every form, field and button that was there is still there and saves the same way
(`validate:admin-inventory-status` lists them).

## Inventory: how it is stored and published Code: `functions/_lib/inventory.mjs`,
`functions/_lib/views-inventory.mjs`; rules: `scripts/lib/inventory.js` (the same `validate()` CI runs).
- **One source of truth.** D1 (`inventory_items`, migration 0013) is the live copy, seeded from
  `data/rentals/games.json` on first use. Every admin page, the /request form, its availability
  answer and the Monday summary read it straight away (`useInventory`). Each save is published back
  into `games.json` by the **Inventory Publish** workflow (apply -> `npm run inventory:regenerate`
  in the regenerate order, refreezing only the frozen pages it changed -> `validate:release` ->
  push), which Cloudflare Pages deploys. Public pages stay pre-rendered.
- **How a save reaches the website.** The **Inventory Poll** workflow (every 5 min) reads
  `GET /api/inventory/pending` and starts Inventory Publish once per change with GitHub's own token.
  Optional Pages secret `PNP_GITHUB_TOKEN` (Actions: write on seq23/p-n-p) starts it instantly.
  `GET /api/inventory/pending` answers inside `PENDING_BUDGET_MS` (5 s): past it, a plain
  503 `{ pending: false, error: 'timeout' }` and the next round tries again; a read failure is 503
  `unavailable`. Nothing waiting is one primary-key read. **The 504s on this path in Cloudflare's
  analytics are not the poll timing out**: they carry user agent `nginx-ssl early hints` (Cloudflare's
  own Early Hints probe, one beside every poll, 143 in the 24 h to 31 Oct 2026) while the poll's
  `curl` requests answered 200 every time. Filter by user agent before calling this endpoint slow.
  The workflow reports back to `POST /api/inventory/report` (HMAC, `PNP_INVENTORY_REPORT_KEY` on both
  GitHub and Pages). Inventory (and Settings) show "Website updating…", then "Live ✓" only when
  porchandparty901.com/rentals/ carries the new `<meta name="pnp-inventory">` version; a failure
  says so in plain words with **Try again**.
- **Remove is soft** (`availableNow: false`, shown as Not offered): off the website, /request, availability and the
  booking picker; old bookings keep it on their Day sheet and edit form; invoices keep their lines.
  Remove says how many future bookings have it. **Show on website** off = admin only (like the
  Projector): tracked, never priced or public.
- **Bundles.** Whole Yard and The Whole Party (`allGames`) take every available public game at its
  quantity and say "All games (available now: N)"; a bundle whose items are gone, or that would cost
  more than the items, comes off by itself (`offBecause`). Every game shares the game price (its own
  form in Inventory); an item may carry its own refundable deposit (one per order, the biggest).
- **Photos** are shrunk to 1200x900 on the phone, EXIF-stripped on the server, kept in
  `inventory_photos`, and converted to `assets/rentals/<slug>.webp` by the workflow.
- Scenario validators run on `scripts/validators/fixtures/games.json` (the seed); the live file is
  held to the rules by `validate:admin-inventory` and `validate:rentals`. Facebook listings are
  hand-written: after an inventory change, `validate:rentals` lists the lines to update on Facebook.

## Missed jobs: yellow "Did this happen?" vs red "not back yet" (owner-approved mock-up, 20 Oct 2026)
Code: `functions/_lib/missed.mjs` (`missedFrom`, `classify`, `tiers`, `subjectWarning`); the
Requests strip, the card, the calendar chip and the 7 AM email all use this one classifier.
A booking dated before today that is not done is one of two things:
- **Yellow, "Did this happen?"**: hand-overs (rental pickup, delivery, setup, install, grazing
  drop-off, hand-typed "other"). Almost always just a step nobody ticked. Requests shows a thin
  yellow strip "Did this happen? · N steps to tick off"; the card gets a yellow tag and the next
  step "Did <first name> … on <day>?" with **✓ Yes, it happened** (marks it done) and **✗ No**.
  ✗ No is stored as a `request_events` row (`not-happened:<booking id>@<date>`, cleared by moving
  the booking) and turns the item red. Never in the email subject; one "Tidy up" line in the email.
- **Red, worded as a question**: our things still out (rental return / collect, porch or party
  takedown, grazing pickup), only from the DAY AFTER the due day, plus any ✗ No. Thin red strip on
  Requests (✕ hides it until the next Memphis morning on every device: `settings.missed_strip_dismissed`
  holds the day and the items shown; a newly missed item brings it back), red card border and tag,
  red calendar chip, and the email's "⚠ CHECK THESE FIRST" box. Clears itself once done, moved to
  today or later, or marked Not needed.
- **Auto-tick**: marking a later step ticks the earlier one (games back -> pickup / delivery;
  takedown done -> setup / install; grazing pickup -> grazing setup), with one history line. Only
  at the moment the later step is marked; nothing is rewritten in bulk.
- **Confirm screen**: the email's ✓ Yes links go to `GET /admin/confirm-done?b=<booking>&r=<card>`,
  which changes nothing (mail scanners open links). It asks "Mark <Name>'s games back?" with the
  items, due day and "Anything damaged or missing?" (default "No, all fine"); the POST marks it,
  auto-ticks, and returns to the card with a green note. Already done: "Already marked back ✓".
Proof: `npm run validate:admin-missed-jobs`.

## Phone menu, filter pull-down, customer numbers (owner-approved mock-up, 20 Oct 2026)
- **Customer numbers**: every active card on Requests is "Customer N" with a numbered circle in its
  service colour on the card's left edge. Numbers count DOWN the page: the oldest active request is
  Customer 1, the newest the highest, by arrival time over all active requests, so a filter never
  renumbers. Put-away cards have no number; putting one away moves everyone newer down by one.
- **Laptop (900px and wider)**: menu and filter bubbles unchanged; a sticky "Customers" spine in its
  own left column ("CUSTOMER N", first name, service), each a link to the card; the card on screen
  is highlighted.
- **Phone (under 900px)**: every admin page opens with one line, "Porch & Party" + "☰ Menu ▾"; the
  panel lists every page as big rows ("✕ Close menu" while open; works without JS). On Requests the
  filter is a labelled pull-down "Filter: tap to choose ▾" starting on "All requests (N)", with
  counts, using the same links as the bubbles; right under it a dark sticky bar
  "‹ Customer N · Name ▾ ›" (‹ › previous / next, the name opens a jump list). The 1·2·3 shortcuts
  panel stays at the bottom on a phone (owner, 20 Oct 2026).
Proof: `npm run validate:admin-customer-nav`.

Screenshots of the live page, 20 Oct 2026 (customer names and notes blurred; the repo is public),
in `docs/admin-screenshots/2026-10-20/`: `phone-requests-top.jpg` (menu button, filter pull-down,
customer bar, Customer 4 card), `phone-menu-open.jpg`, `phone-scrolled-customer-bar.jpg`,
`laptop-requests-top-spine.jpg`, `laptop-scrolled-spine.jpg`.

## Three ways a job ends: Done, Cancelled, Put away (owner-approved mock-up "Done Cards", 20 Oct 2026, migration 0021)

| | What it means | Where the card goes | Money and calendar |
|---|---|---|---|
| **✓ Done** | The job happened and everything is settled | The "✓ Done (N)" group under the active cards, greyed with a large faint green ✓ | Kept as it is. It counts in Money. |
| **✕ Cancelled** | The job is not happening (the existing Void) | The "✕ Cancelled (N)" group under Done, folded, grey ✕ (never red) | Invoice voided, nothing owed, off the calendar. Money already in is recorded as refunded or kept, as she chooses. |
| **Put away** | Put Away (these are cards we want to move out of the way and can be put back at any time) | The Put away section at the bottom | Nothing changes. Works on any card. Bring back returns it to its group. |

- **Order on the main page**: Active, then ✓ Done (newest finished first, open, "Hide done ▴ /
  Show done ▾"), then ✕ Cancelled (folded, "Show cancelled ▾"), then Put away. The open/closed state
  of Done and Cancelled is remembered per viewer in `localStorage` (wrapped in try/catch; the page
  works without it). The filter pull-down adds Everything (active + done), Active only, Done only and
  Cancelled only (`functions/_lib/cards.mjs` FILTERS, `groupOf`).
- **✓ Mark as done** replaces the old put-away button as the ONE big button on a Finished card (job done,
  paid in full, takedown resolved), with a small "Put away" under it. If a refundable damage
  deposit is still held (`ledger.mjs depositHeldCents`: balanceOf `paidDeposit` less refunds and
  kept), it asks first: "Yes, I returned $X (record it and mark done)" / "I kept it (record that,
  and mark done)" / "✕ Not yet, go back", recorded as a `payments` row of kind `refund` /
  `deposit_kept` (note ending " (on Done)"). Then `request_status.done_at` is set.
- **After Done** the page lands on the card she was looking at (the next one down, posted as `at`)
  with a thin green "✓ <First> is done. <First> moved to the Done group. Show me ↓" right above
  it; Show me scrolls to the Done card with a short glow. Nothing jumps.
- **A Done card**: greyed, the ✓ watermark, "✓ DONE · <date>" in place of the step dots, the money
  in words ("Paid $110 · $50 deposit returned", `cards.mjs endedMoneyWords`), Call / Text top right,
  and two small buttons: Put away and "Not done after all (undo)" (clears `done_at` and voids the
  rows Done recorded, so the card is back exactly as it was). More about <name> keeps the
  groups and Edit; "✕ Cancel this job" sits at the very bottom, as on every card.
- **Cancel any job in two taps** (owner, 21 Oct 2026: "all jobs should be able to be cancelled
  with 2 taps - one tap then a confirmation tap"; mock-up "Cancel In Two Taps"; a put-away card had
  no cancel at all). Every card that is not cancelled (new, active, finished, Done and put away)
  has a grey outlined (never red) **"✕ Cancel this job"** button in its own row at the very bottom
  of the card face, visible without opening Show more (`views.mjs cancelRow`; never in the quiet
  More row). Tap 1 opens the confirm on that card (details/summary, no pop-up). Nothing paid:
  "Cancel <First>'s job?" · "Invoice <num> is voided, so nothing is owed. <First> is not told. You
  can undo this." · tap 2 **"Yes, cancel <First>'s job"** · "No, keep it". With money in
  (`ledger.mjs cancelHeldCents`): "They paid $X. What happens to it?" and tap 2 is one of I refunded
  the $X / I'm keeping the $X / I refunded part of it… (an amount; the rest is kept) · "No, keep the
  job", recorded as `refund` / `deposit_kept` rows ending " (on Cancel)". It posts
  `/admin/requests/cancel` (`functions/_lib/admin-endings.mjs`), the same Void underneath (invoice
  void, its bookings off the calendar); the status the request had is kept in `prev_status`, and
  `archived_at` / `done_at` are left alone, so a put-away card stays in Put away and a Done card
  is Cancelled until undone. It lands on the same card (`#c-<rk>`; Put away opened with `pa=1`).
  `request_status.cancelled_at` is the "✕ CANCELLED · <date>" day (requests voided before 0021
  read their `updated_at`). A Cancelled card reads "Nothing owed · invoice voided" (plus what was
  refunded or kept), has Put away, and **"↩ Not cancelled after all"** in the same bottom spot (the
  invoice comes back as a draft, the status back to `prev_status` (`admin-endings.mjs
  restoredStatus`; "scheduled" with an invoice reads as new, since Cancel took its bookings off),
  any kept-money row from Cancel voided; a Done card goes back to Done, a put-away card stays put
  away). **It is refused when money was recorded as sent back** (at Void or Cancel, or later), on
  all three ways back (this undo, Bring back on the invoice page, the edit page's status): the
  invoice stays void and the screen says to make a new invoice, or, if the money was not sent back,
  where to take that refund off first: the customer's card, Edit, "Remove this payment" when the
  invoice has that page, else "That refund was a mistake: undo it" on the voided invoice
  (`ledger.mjs bringBackRefusal`). Guarded
  by `validate:admin-endings` (every stage, real routes for put-away and Done).
- **Quiet**: Done and Cancelled requests are left out of the 7 AM to-do email, the callback list,
  the reminders and the missed-job alarms: ONE test, `util.mjs isEnded` (put away, void or done),
  read by `callback-list.mjs`, `missed.mjs isLiveBooking`, `todo-email.mjs`, `reminders.mjs`,
  `steps.mjs`, `requested.mjs`, `calendar.mjs`, `takedown.mjs` and `admin-calendar.mjs`.
- **Nothing existing changes**: migration 0021 only adds `done_at` and `cancelled_at`; no invoice,
  line, payment, booking or hold is altered by it. Done is a new mark on the card only.
- Guard: `npm run validate:admin-endings` (rules table, money words, the rendered page and its
  order, the real routes with their undos on an in-memory database, the quiet lists, the owner's
  words, migration additive only).

## IDs delete themselves after 90 days (owner decision and approved mock-up "ID Auto Delete", 20 Oct 2026, migration 0022)

Code: `functions/_lib/id-auto.mjs` (the one ready test, the clock, the delete), `views.mjs
idsReadyBox` / `idKeepPage`, the pnp-mailer cron (`workers/pnp-mailer`, R2 binding `IDS`), the 7 AM
email's last box (`todo-email.mjs`). Proof: `npm run validate:admin-id-auto-delete`.

- **Ready** (`readyToDeleteId`, the ONE test the list, the clock and the cron read): an ID still on
  file and the job paid in full (for a rental, the games back), or the job cancelled (void).
- **The clock**: `requests.id_ready_since` is set the first time an ID is seen ready (the hourly
  cron, or the main page). If it stops being ready (a payment undone, a job un-cancelled) the cron
  clears it and the row leaves the list. IDs already ready on go-live started their 90 days that
  day, so nothing was deleted the moment it switched on.
- **The delete**: on the Memphis day 90 days after `id_ready_since` (or the kept-until day, if
  later) the hourly cron deletes each website-form ID through `deleteIdNow`, the same code path as
  the manual delete: the R2 object is deleted, `id_deleted_at` set, `id_object` NULL,
  `id_deleted_auto` = 1, and the history says "ID photo deleted for good automatically (90 days
  after it was ready)". The card then says "ID: deleted automatically on <date>".
- **Google-form IDs** (source `google_form`, a copy in her Drive) are never deleted by the cron:
  the row says "📁 This one is in your Google Drive ID folder. It can't delete itself." with
  Open ID folder and "I deleted it" (asks first).
- **The list rows**: "Deletes itself on <Sat 17 Jan> (in N days)"; within 7 days the line is yellow
  with ⏳; a kept row says "🔒 Kept until <date>, then deletes itself" (or "🔒 Kept until you delete
  it yourself"). Buttons: **Delete now** (asks first: "Delete <first>'s ID for good? The photo is
  gone forever. This can't be undone." Yes, delete it for good / ✕ No, go back) and **Keep this ID
  longer** ("Change how long" on a kept row): Keep 30 more days / Keep 90 more days / Keep until I
  delete it myself / ✕ Close, change nothing (`POST /admin/requests/id/keep`, how=30|90|forever;
  `requests.id_keep_until`, `id_keep_forever`). Every button lands back on the box (`#ids-ready`).
- **The 7 AM email**: a box at the END, after the real jobs, not red: "🪪 IDs that delete themselves
  this week" (name, date, Keep it longer · Open card) and "Nothing to do if that's fine. It happens
  by itself." In the plain text too. Keep it longer opens `GET /admin/requests/id/keep`, a confirm
  screen that changes nothing until a choice is tapped.

## Owner feed for Boss OS and channel source tags (owner-approved 22 Oct 2026, migration 0023)

- **Owner feed:** `GET /api/owner-feed?range=day|week` with `Authorization: Bearer <token>` (Pages
  secret `OWNER_FEED_TOKEN`; vault name `pnp-owner-feed-token`). Read-only JSON for Boss OS
  (Simone's "Porch & Party — To do for Valerie"): `{"generated_at","range","items":[{"kind","title",
  "detail","due","link"}]}`, kinds deadline / money / renewal / id_delete / mark_done / post / other.
  The items are the 7 AM to-do email's own list (`functions/_lib/owner-feed.mjs` maps `todoData()`
  from `todo-email.mjs`, never a second copy); `week` adds the "Your week" figures, the jobs of the
  next 7 days (no Marketplace renew item: Facebook does not offer Renew on these listings, removed
  13 Nov 2026). 401 without the right token (constant-time compare),
  no CORS, never cached. Validator: `validate:owner-feed` (proves the feed and the email match for
  one fixture).
- **Source tags:** `/request?src=<tag>` (mailer-38117, hotel, hoa, school, facebook, instagram,
  tiktok, pinterest, google ...) rides a hidden field into `requests.source_tag`, cleaned to a-z 0-9
  "-", at most 40 characters (`request-form.mjs cleanSrc`). With no `?src=`, the tag comes from
  `?utm_source=` (short spellings like `ig` mapped to `instagram`), then the site that sent the visit
  (Referer host only, never its path; `functions/_lib/source-tag.mjs`, 21 Nov 2026); the privacy policy
  says so. A visitor who lands on another page first is counted too (23 Nov 2026): the header script on
  every page (`scripts/lib/site_chrome.js` FIRST_TOUCH) keeps the last visit that came from outside the site
  in sessionStorage `pnp_src` (gone when the tab closes; a page view inside the site or a direct visit with
  no tag never replaces it, a newer tagged or outside visit does), the form copies it into the hidden
  `first_touch` field, and the server reads that first (`firstTouchOf`, capped and cleaned like `?src=`),
  then the /request visit's own tag. Storage blocked or no JavaScript: tagged as before. Stored only; /admin does not show it yet
  (that waits for an approved mock-up). Checked in `validate:request-form`.

## Agreement page, "Approve & agree" (owner's "yes to all 3", 24 Dec 2026, migration 0038)

A private page per invoice, `/agree/<code>`, where the customer reads the invoice, the dates, the
payment steps and the refund rules, types their name and taps "I agree". It is not a self-serve
invoice page: it only shows an invoice the operator made.

- **Switch:** Settings > Your payment details > "Agreement page" (`agree_page`). OFF by default. Off: the
  text, the email, the PDF and the cards are what they were before, and no link opens. It refuses to
  turn on until migration 0038 is in the database: run `npm run admin:migrate` BEFORE the merge (saving an invoice edit needs the new columns).
- **Before switching it on, once:** run `npm run cloudflare:html-cache` (with the Cloudflare token from
  the vault). It tells Cloudflare never to store `/agree/` pages; until it has run, the live cache rule
  would keep a customer's page for 10 minutes, so a tap would look ignored and a turned-off link would
  still open. Check: `curl -sI https://porchandparty901.com/agree/x | grep -i cf-cache-status` says
  `DYNAMIC`, twice in a row. No merge or deploy runs this for you.
- **The link:** 22 random characters, made when an invoice is texted or emailed. It opens only for an
  invoice that was sent or texted, has priced lines and is not void. "Turn off this link" and Void kill
  that address for good; the next send makes a new one. After the job day nothing new is signed; a
  signed one stays readable for 90 days.
- **Never the button:** $3,000 or more (refundable deposit not counted), or "Needs its own contract"
  ticked under More. Those jobs get an attorney-reviewed contract.
- **What is kept:** one row per "I agree" in `invoice_agreements` (typed name, time, internet address,
  browser, wording version, rules version, a copy of what was on the page). No route changes or deletes
  a row. A changed invoice is flagged on its card and asks again; the new row sits beside the old one.
- **The copy:** a PDF, emailed to the customer when the invoice has an email, with the owner's usual
  copy. A copy that could not be sent is tried again by the daily sheet-resync run for 7 days.
- **Photo ID:** asked on the page after agreeing when the invoice came from a request card with no ID
  on file (or "Ask for a photo ID" is ticked). Two uploads a link; it lands on that card and follows
  the ID rules above.
- **Balance after setup:** "After setup, once they look it over" on the invoice makes the due date the
  setup day, and the date follows the booking when it moves. Saving such an invoice replaces a due
  date typed by hand. Rentals keep "Before we start setting up". Nothing calls it late before the
  next morning.
- **Limits:** 20 "I agree" taps an hour from one address, 10 on one link, 10 ID uploads, 60 wrong links.
- **Code:** `functions/_lib/agreement.mjs` (rules), `agreement-route.mjs` (the page),
  `agreement-terms.mjs` (the approved wording: change it only with the owner's yes, and move
  `AGREEMENT_VERSION` with it), `agreement-view.mjs` / `agreement-pdf.mjs`. Validator:
  `validate:admin-agreement`.

## Where things live
| Piece | Place |
|---|---|
| Routes | `functions/admin/[[path]].js`, `functions/api/admin/[[path]].js`, code in `functions/_lib/` |
| Guard (auth, noindex, same-origin POST) | `functions/_lib/guard.mjs`, run by both `_middleware.js` |
| D1 | `pnp-admin`, binding `DB`, schema in `migrations/`. Pages deploys do NOT apply migrations: after a merge that adds one, run `npm run admin:migrate` (additive migrations only) |
| Receipts | R2 bucket `pnp-receipts` (binding `RECEIPTS`, private), Workers AI binding `AI` (wrangler.toml) |
| Mailer cron | `workers/pnp-mailer` `scheduled` handler, hourly `0 * * * *`; each job gates on the Memphis hour (`chicagoHour`): the 7 AM to-do email, 10 AM reminders, hold expiry; every hour the ID clock and the 90-day ID delete (`id-auto.mjs`). D1 binding `DB`, R2 binding `IDS` (`pnp-ids`). Redeploy with `npm run mailer:deploy` after any change to code it imports |
| Email | Cloudflare Email Service. Pages cannot hold `send_email`, so the private Worker `workers/pnp-mailer` holds it and Pages calls it through the `MAILER` service binding (`npm run mailer:deploy`). Every call carries the shared secret `PNP_MAILER_SECRET` (secret on the Pages project, production and preview, and on the Worker; value in the Boss OS vault) in `x-pnp-mailer-secret` via `functions/_lib/mailer-auth.mjs`; the Worker answers 401 without it and refuses every send if its own copy is missing. Guard: `npm run validate:mailer-auth` |
| Secrets (Pages, production) | `PNP_ADMIN_PASSWORD` (bootstrap password), `PNP_ADMIN_SESSION_KEY` (cookie signing), `GOOGLE_SA_JSON` (service-account key), `PNP_GITHUB_TOKEN` (optional: starts the inventory publish workflow at once) |

## Rules the code enforces
- Live data (owner, 19 Oct 2026): a build never changes existing production invoices, lines,
  payments, requests, bookings or holds, and migrations are additive only. Fixes to one customer's
  data are made by hand, logged as a request event, and only when the owner asks.
- One shared password. Changing it in Settings stores a salted SHA-256 in D1 that overrides the
  secret and signs every device out. Sessions: signed HttpOnly, Secure, SameSite=Lax cookie, 30 days.
  Sign-in: 10 attempts per hour per IP.
- `/admin` and `/api/admin/*` answer `X-Robots-Tag: noindex` and never appear in the sitemap or
  llms files (`npm run validate:admin-noindex`).
- Invoice prices and the checklist's printed prices cannot drift from the data files
  (`npm run validate:admin-prices`); the checklist prints exactly four pages and every online field
  has its printed label (`npm run validate:admin-checklist`).

## Local test
`npm run admin:dev` serves the console on localhost:8788 against a local D1 and the fake request
in `data/admin/fixture-request.json` (password `local-test-pass`). Email sending needs the
deployed site.

## No placeholder drawings (owner, 20 Oct 2026)
`assets/img/party/*.jpg` and three porch files were drawings standing in for photos on 35 live pages
(areas, answers, services, local) and the thank-you email. They were swapped for the site's real
photos and deleted (old image URLs are not redirected: redirects go to pages only). `scripts/lib/placeholder_images.js`
holds each drawing's hash; `npm run validate:no-placeholder-images` fails if any page or source names
one, or any image under `assets/` has those bytes. The frozen pages were refrozen
(`frozen_outputs.mjs prepare-scope … && freeze && clear-scope`).

## Design Library (owner-approved 22 Oct 2026)
- **Where**: `/designs` (menu button "Design Library", after Inventory). Every section, design,
  color set, tips group and collection has its own page: `/designs/<porches|rooms|balloons|grazing>/<slug>`,
  `/designs/colors/<slug>`, `/designs/tips/<slug>`, `/designs/collections/<key>`,
  `/designs/shopping`. Server: `functions/_lib/admin-library.mjs` (shell pages through `layout()`);
  page code: `functions/_lib/assets/design-library.{js,css}.txt`, served as `/designs/app.{js,css}`.
- **Data**: `data/admin/design-library/library.json`, bundled into the Functions and served only as
  `/designs/data.json` behind the guard (`data/` is never published). Refresh from the research
  build with `npm run library:sync` (reads `~/Work/claude-work/design-library/build/index.html`, or
  `LIBRARY_SRC=<dir>`), then `npm run validate:admin-design-library` and a PR.
- **Pictures = real Pinterest pins** (owner, 22 Oct 2026). `data/admin/design-library/pins.json` holds
  3–6 pins per design group (65 groups), found by web search and checked through Pinterest's public
  oEmbed (`npm run library:pins:check` re-checks, drops dead pins, refreshes credits). Cards show the
  pin's oEmbed picture hotlinked from `i.pinimg.com` (never copied) with "Picture: <maker> on
  Pinterest ↗"; design pages lead with Pinterest's official embed widget (`pinit.js`, loaded on design
  pages only) and keep "See more on Pinterest". Nothing is scraped or rehosted.
- **Fallback**: the 51 AI idea pictures (`data/admin/design-library/images/`, published by
  `scripts/assemble_pages_output.js` to `admin/library/img/`, read only through `env.ASSETS` behind the
  guard; one mapping in `scripts/lib/library_assets.js`) show, labelled "Idea picture (AI)", only when a
  design has no pin or its pin picture stops loading; with neither, "Picture coming".
- **Behaviour** (from the approved preview): porch tabs (Fall / Halloween · Winter / Christmas · Other)
  + size pull-down, price / kind / collection pull-downs (kept in the address, so ← Back returns to the
  same filter), collections, Rules to remember (sticky column on a computer, pill + bottom sheet with
  ✕ Close on a phone), balloon map with counts by colour and size, numbered clusters and a recolour
  picker, dot strips on balloon cards, the supply calculator, per-design shopping lists and the trip
  list combined by store (this phone's localStorage; Clear sits apart and confirms).
- **Guard**: `npm run validate:admin-design-library` (in validate:admin): data and pins in step, every
  group ≥ 3 pins, every route signed out → sign-in, pinit.js on design pages only, and the page code
  run in a stand-in DOM for every view.



## Record a deposit from a reminder

The first button on a waiting-for-deposit or money-due item in the morning email,
owner feed, or Today’s list is **✓ They paid the deposit**. Tap it to open the
customer’s confirmation screen. Check the amount and day, choose Zelle, Cash App,
Cash, or Other, then tap **Yes, record it**. Opening the screen saves nothing.
The deposit amount still needed and today’s Memphis date are filled in; the amount
can be changed to the payment actually received. After saving, the same card opens.

This uses the existing Add payment path, `payments` table, and `request_events`
payment history. `money_history` is restricted to tips and expenses by its existing
schema. No schema migration or existing-data backfill is part of this change.
A fully recorded booking deposit removes the waiting item on the next list build;
a partial payment leaves the item with the remaining charges and refundable deposit.
Any later balance that is due remains a separate money reminder. Missing invoices
get a plain instruction to open the card and make the invoice before recording money.

Feed items with the shortcut include an optional `actions` array of `{label, href}`
admin links, with the deposit confirmation first; their `link` also opens that
confirmation for clients that show a single action. Telephone and SMS actions stay
out of the feed. `validate:admin-deposit-paid` covers the local confirmation,
ledger/history, partial balances, list/feed/day parity, duplicate taps, and no email.

## Ask Pearl: what the page keeps and what the model is sent

Code: `functions/_lib/pearl.mjs`, `functions/_lib/pearl-views.mjs`; checks: `npm run validate:pearl`.

- The thread follows her from page to page in the same browser tab. It is stored only as cipher text
  (`sessionStorage` key `pnp_pearl`); the key comes from the sign-in cookie and is never stored beside
  it. Sign out and the sign-in page remove it, and a new sign-in cannot open an old thread. At most the
  last 20 entries are kept.
- A question that gets no answer in 30 seconds says so and puts her words back in the box.
- A text card shows her words whole. A saved text stands in only when she names it, says just how long,
  "on the way" or "she is booked", or says what to write about; a saved text she taps is her choice.
- "Not sure" offers three buttons for the nearest things Pearl can do.
- The model (Cloudflare Workers AI only) is sent the typed words, the date and whether a card is open.
  It is never sent job details; the code reads those from the database. Typed words are also kept 30
  days in `pearl_log`.
