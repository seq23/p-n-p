# Corporate request and outreach operation

The request form offers Home and Business or lobby. Only the latter stores `corporate=1`;
old requests remain home requests. Admin cards and matching owner-feed entries carry a
Business / lobby label. Already-sent invoice copies remain unchanged.

**Sender (30 Dec 2026):** outreach goes out as a Google Workspace mailbox on its own domain, through the
Gmail API (`functions/_lib/outreach-gmail.mjs`). Nothing sends until the Pages secret `OUTREACH_SEND_FROM`
names a mailbox on partyandporch.com, the only sending domain (`SENDING_DOMAINS` in
`functions/_lib/outreach.mjs`). Every other domain is refused, porchandparty901.com and its subdomains
included. Resend is not used: its acceptable use policy forbids cold outreach.

The private Pages API accepts `Authorization: Bearer <PNP_OUTREACH_TOKEN>`:

- `POST /api/outreach/send`: `prospect_id`, `company`, `to`, `subject`, `text`, optional `in_reply_to`, optional `ai_line`.
- `GET /api/outreach/status?since=YYYY-MM-DD`: today's first sends and follow-ups, today's first-send cap
  (`first_cap`), suppression and takeover addresses, reply classifications, paid corporate count and the
  stop reason. It reads the sending mailbox first.
- `GET /api/outreach/replies?since=YYYY-MM-DD`: stored replies with their words (below).
- `POST /api/outreach/pause`: `{"action":"lift"}` or `{"action":"complaint","email":"…"}`. Meant for a
  person, and no scheduled job calls it. That is not a lock: it takes the same token as sending, so anything
  holding `PNP_OUTREACH_TOKEN` can lift a pause.

**Season** (one setting, `functions/_lib/outreach-season.mjs`): spring 2027. Sends stop after
15 May 2027 (Memphis time), or at four distinct corporate requests with an event from 15 March to 30 June
2027 and actual, non-voided payments covering the invoice deposit. Test requests and void invoices do not
count. Zero-deposit invoices count only when fully paid. Event dates can come from the form or a
scheduled setup/install/pickup. Weekdays only. Christmas 2026 data stays as history.

**Ramp.** First emails per weekday from one sending domain: 5 on its first five sending days, then 10 on
the next five, then 12. Follow-ups have their own cap of 15. Atomic D1 reservations count against each cap
until a delivery is confirmed. An uncertain send keeps its slot and prospect lock and is never resent:
look in the mailbox's Sent folder before any manual recovery. A follow-up requires the first message's
returned ID, the same recipient and prospect, `Re: <original subject>`, the same sending domain and at
least three calendar days. Only one follow-up is possible.

**Earlier seasons.** A first email to a company that was sent (or may have been sent) one before the season's
`sendsFrom` day is refused, at any address or subdomain there. Addresses at public mail hosts (gmail.com and
the like) are judged one by one. The refusal carries `skip: true`: that prospect only, not the run.

**Pause.** Every send stops when 3 of the last 100 first emails from the domain have bounced (3%), or
on any complaint. It is checked before every send, after the sending mailbox is read, so a bounce that has
arrived stops the very next one. A bounce that has not arrived yet cannot. A complaint report that
arrives in the mailbox is picked up by itself. A complaint
written in words is not detected: a person records it with `{"action":"complaint"}`. A pause is lifted with
`{"action":"lift"}` (see the endpoint above), and the bounce count then starts afresh.

The D1 `settings` key `outreach_do_not_contact` holds a JSON array. Each row is one of:

- a full email address (`"jane@acme.com"`): that one mailbox, whatever `+tag` either side carries
  (on Gmail, dots and `googlemail.com` are ignored too), never its host;
- a domain (`"acme.com"`, `"@acme.com"`, `"*@acme.com"`, `"www.acme.com"` or a web address), with
  its subdomains;
- a company, as its own field: `{"company": "Smith, Jones & Baker"}`, with `"domain"`, `"email"` and
  `"note"` beside it if wanted.

A plain string is never read as a company name. Every send request carries the prospect's `company`,
and it is compared with the listed one as words (capitals, accents, punctuation and legal forms aside,
`&` read as `and`), both as written and with "and" left out, Saint and Street read as "St", Brothers as
"Bros" and Caterer as "Catering". It is a match when the letters of one name are a run of whole words in
the other, however they are spaced ("AT&T" and "ATT", "Coca-Cola" and "CocaCola Bottling"), and also
when the listed name appears in the subject or text. A spelling that differs in any other way does not
match, so list the company's domain as well. A reply opt-out is matched the same way as an address.
Keep real entries in deployment data only.

Missing or invalid configuration refuses sends, and so does any row that cannot be read in full (a
plain name, an address among other words, an unknown or empty field) and a request with no company.
The refusal names the row's number (1 is the first), never its words.
A listed prospect is skipped and the rest of the run goes on. Suppressed addresses/domains and
taken-over companies are also refused. Company
names are compared with the supplied prospect, subject, message and domain. The caller
must retain the company name in the approved subject and supply only the approved copy.

Inbound mail enters the mailer's `email()` handler. It archives the original MIME in
private R2 (`OUTREACH_RAW`, the existing private bucket, prefix `outreach/raw/`) and records
`outreach_inbound`. Confirmed DSNs suppress contacted failed recipients, rather than the
mail server. Clear opt-outs suppress the sender. A reply or opt-out that answers one of our messages
(`In-Reply-To` or `References`) also ends it for the address written to, when it comes from another one. An
opt-out suppresses every address written to at that company and the company's domain. Clear automatic replies are filed.
Questions, interest, unclear replies, HTML-only responses and uncorrelated DSNs forward
unchanged to the configured owner. Takeover is recorded before forwarding to prevent a
send while a failed forward is retried. A storage outage attempts forwarding and surfaces
the failure. No inbound record is added to the admin's customer-request or task lists.

Replies reach the owner through Boss OS, not only the forward (owner, 28 Nov 2026: three office
replies were "forwarded" and never seen). `GET /api/outreach/replies?since=YYYY-MM-DD` (same Bearer
token) returns every stored `reply` row with its new words (quoted campaign text removed, at most
2,000 characters), subject, sender name, Message-ID and `auth`: Cloudflare's own verdict on arrival,
read from the FIRST `Authentication-Results` header (the one mx.cloudflare.net prepends; a forged one
lower down is never read). `pass` is DMARC pass, or no DMARC policy with an aligned DKIM pass; `fail`
is anything else Cloudflare judged; `unknown` is no Cloudflare verdict. The Pages route reads the copy
through its `IDS` binding, the same private bucket the mailer writes as `OUTREACH_RAW`. Read-only: no
row or copy is changed. A missing or unreadable copy is still returned with `text: null` and `unread`.
Boss OS's Simone reads it on every tick and puts each reply in Decide and the morning email. The
forward stays as a spare copy. `forward_handed_at` (column `forwarded_at`) is when Cloudflare accepted
the forward, never proof it arrived: Boss OS's arrival check decides that.

**The sending mailbox** is read before every send, status and replies call. Mail about the campaign (from
someone contacted, their company, a bounce or complaint naming them, or an answer in one of our threads) is
stored with an id starting `gmail-` and handled exactly like mail that reached the mailer; everything else
in the mailbox is left alone. If the mailbox cannot be opened, or holds more new mail than one call reads
(15), nothing sends. `auth` for these rows is Google's own verdict (`mx.google.com`). They are not
forwarded: they stay in the mailbox and reach the owner through Boss OS.

Sending: one multipart text + HTML message per call, `From: Porch & Party 901 <OUTREACH_SEND_FROM>`, with
Reply-To `sequoia@porchandparty901.com`, so a person's answer lands on the existing inbound path above. The
Message-ID Gmail used is read back and returned as `message_id`; a follow-up passes it as `in_reply_to` and
goes into the same Gmail thread with `In-Reply-To`/`References`. Each message carries
`List-Unsubscribe: <mailto:…?subject=remove>` and the owner's footer in a small grey line:
`Porch & Party 901 · {mailing_address} · Don't want these emails? Reply "remove" and we'll stop.` The
mailing address is the D1 setting `outreach_mailing_address`; without it every send is refused.

**The AI line is last** (owner, 1 Jan 2027). A caller whose email was written by an AI puts that one line at the
end of `text` and sends the same line as `ai_line`. The footer then goes above it, and the line is the last thing
in the message, in 10px grey. An `ai_line` that is not the last line of `text` is refused. `status` answers
`ai_line_last: true`, so a caller can hold its sends against a copy of this site that does not do this yet. Replies of
"remove", "unsubscribe" or "stop" (or an empty reply with that subject, from the List-Unsubscribe mailto)
are opt-outs.

Secrets and variables: Pages `PNP_OUTREACH_TOKEN` (shared with Boss OS; local copy
`~/.boss-os/pnp-outreach-token`, mode 600), `GOOGLE_SA_JSON` (the service account the search reporting
already uses) and `OUTREACH_SEND_FROM` (a secret too); Worker `pnp-mailer` secret `PNP_OUTREACH_OWNER` (the owner's
forward address). Without `PNP_OUTREACH_OWNER` inbound mail is rejected back to the sender, never filed.
Deploy the Worker with `npm run mailer:deploy`, never a bare wrangler deploy.

## Turning it on (the owner's steps)

1. Add partyandporch.com (already owned, no domain to buy) to a new Google Workspace account with one
   mailbox user. The mailbox is a paid Workspace seat.
2. Publish SPF, DKIM and DMARC for partyandporch.com, whose records refuse all mail today (Google's sender
   guidelines: <https://support.google.com/mail/answer/81126>). Never change porchandparty901.com DNS for this.
3. In the service account's Google Cloud project, enable the Gmail API.
4. In the Workspace Admin console: Security, API controls, Domain wide delegation, add the service
   account's numeric client ID with exactly
   `https://www.googleapis.com/auth/gmail.send,https://www.googleapis.com/auth/gmail.readonly`.
   This lets that key act as any mailbox in the Workspace it is granted in; the code signs in only as
   `OUTREACH_SEND_FROM` (<https://developers.google.com/identity/protocols/oauth2/service-account>).
5. Apply the migrations (`npm run admin:migrate`, which includes 0039) before this code is merged.
6. After the merge, run `npm run mailer:deploy`: a merge does not deploy the reply-inbox Worker, and without
   this an opt-out or reply to it is handled by the old code.
7. Set `OUTREACH_SEND_FROM` to the mailbox as a Pages **secret**, then redeploy:
   `npx wrangler pages secret put OUTREACH_SEND_FROM --project-name p-n-p`. Not a plain variable:
   `wrangler.toml` is the source of truth for those, so one set in the dashboard does not last.
8. Approve the wording in the Boss OS contract file.

The old Pages secret `RESEND_OUTREACH_KEY` is no longer read and can be removed.

Before activation, apply the additive migrations and configure the production do-not-contact
setting only with explicit authorization to write production D1. Verify the owner's Email
Routing destination and create a literal `to` routing rule to Worker `pnp-mailer`. This needs
Cloudflare `email_routing:write`. If the destination is unverified, register it through
Cloudflare and have the owner click the verification link.

Validation: `npm run validate:corporate-outreach` uses in-memory SQLite, a fake Google (sign-in and
Gmail) and fake mail, R2 and forward bindings. It runs within `npm run validate:release`. A production smoke check may
POST an empty unauthenticated request and must receive 401; never POST a recipient.
