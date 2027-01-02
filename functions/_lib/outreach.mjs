// Private outreach API (docs/corporate-outreach.md). All gates run here, server-side, before
// Gmail is called. Sends never go through pnp-mailer (docs/email-setup.md).
import { tokenMatches } from './owner-feed.mjs';
import { esc, putSetting } from './util.mjs';
import { outreachReplies, syncMailbox, suppress, PUBLIC_MAIL } from './outreach-inbound.mjs';
import { gmailSession, buildMime, encodeHeader } from './outreach-gmail.mjs';
import { SEASON } from './outreach-season.mjs';
import { jobPaidSql } from './ledger.mjs';

export const OUTREACH_FROM = 'sequoia@porchandparty901.com';
// Cold mail never sends from the customer domain (owner's yes, 30 Dec 2026): after 201 cold emails in
// Nov-Dec 2026 Gmail filed even plain hello@/sequoia@ notes as spam. OUTREACH_FROM stays the reply
// inbox only; the sender is OUTREACH_SEND_FROM, a mailbox on a separate domain. Unset = no sends.
// The ONE domain outreach sends from. An allowlist: every other domain is refused, the customer domain
// and its subdomains, any business's main site and any domain kept for real mail included, without
// naming them in this public repo. A new sending domain is a reviewed change here.
export const SENDING_DOMAINS = ['partyandporch.com'];
export const LIST_UNSUBSCRIBE = `<mailto:${OUTREACH_FROM}?subject=remove>`;
// Owner, 30 Oct 2026: "add an opt out and a mailing address very small at bottom".
// The mailing address is D1 data (settings.outreach_mailing_address), never code.
export const footerText = (address) => `Porch & Party 901 · ${address} · Don't want these emails? Reply "remove" and we'll stop.`;
// `aiLine` is the caller's own closing line saying an AI wrote the email. It is the last line of `text`, and the
// footer goes above it, not below (owner, 1 Jan 2027: the AI line sits at the very end, small and plain).
const endsWithLine = (text, line) => {
  const lines = text.replace(/\r\n/g, '\n').trim().split('\n');
  return lines.length > 1 && lines[lines.length - 1] === line;
};
export function composeOutreach(text, address, aiLine = '') {
  let body = text.replace(/\r\n/g, '\n').trim();
  if (aiLine) body = body.split('\n').slice(0, -1).join('\n').trim();
  const foot = footerText(address);
  const lastText = aiLine ? `\n\n${aiLine}` : '';
  const lastHtml = aiLine ? `\n<p style="margin:14px 0 0;font-size:10px;line-height:14px;color:#8a8a8a">${esc(aiLine)}</p>` : '';
  const paras = body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n');
  return {
    text: `${body}\n\n${foot}${lastText}`,
    html: `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#222">\n${paras}\n<p style="font-size:11px;color:#888;margin-top:24px">${esc(foot)}</p>${lastHtml}\n</body></html>`,
  };
}

export const chicagoDay = (now) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
export const emailOf = (v) => typeof v === 'string' && /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(v.trim()) ? v.trim().toLowerCase() : '';
export const domainOf = (email) => email.slice(email.lastIndexOf('@') + 1);
const within = (domain, root) => domain === root || domain.endsWith(`.${root}`);
export function outreachSender(env) {
  const from = emailOf(env?.OUTREACH_SEND_FROM);
  if (!from) return { stop: 'Outreach has no sending domain of its own yet, so nothing is sent.' };
  const domain = domainOf(from);
  if (!SENDING_DOMAINS.includes(domain)) return { stop: `Outreach never sends from ${domain}: its only sending domain is ${SENDING_DOMAINS.join(', ')}.` };
  return { from, domain };
}
// A name as words: capitals, accents and punctuation aside, "&" is "and", in any script.
const norm = (v) => String(v || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
// One inbox, however it is written: a +tag is dropped, and Gmail also ignores dots and answers to googlemail.com.
const mailboxOf = (email) => email.replace(/(?<=.)\+[^@]*(?=@)/, '')
  .replace(/^([^@]*)@(?:gmail|googlemail)\.com$/, (_, local) => `${local.replaceAll('.', '')}@gmail.com`);
// The domain of "acme.com" or a web address, without "www."; '' for anything else.
const hostOf = (v) => {
  let host;
  try { host = new URL(v.includes('://') ? v : `https://${v}`).hostname.replace(/^www\./, ''); } catch { return ''; }
  return /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(host) ? host : '';
};
// One mailbox or one domain ("acme.com", "@acme.com", "*@acme.com" or a web address), or null.
function addressOf(text) {
  // Spaces at the ends or beside the "@" are typing.
  const typed = text.replace(/\s*@\s*/g, '@').trim().toLowerCase().replace(/^\*@/, '@');
  if (typed.includes('@')) {
    const wholeDomain = typed.startsWith('@');
    const email = emailOf(wholeDomain ? `x${typed}` : typed);
    if (!email || email.includes('*')) return null;
    if (!wholeDomain) return { mailbox: mailboxOf(email) };
    const domain = hostOf(domainOf(email));
    return domain ? { domain } : null;
  }
  // Spaces on both sides of a dot are typing ("acme . com"); "St. Jude" is a name, not a domain.
  const joined = typed.replace(/[\s,;.]+$/, '').replace(/\s+\.\s+/g, '.');
  const domain = /\s/.test(joined) ? '' : hostOf(joined);
  return domain ? { domain } : null;
}
// One do-not-contact row. A plain string is one address or one domain and nothing else. A company is
// its own field, {"company": "Acme Catering"}, with "domain", "email" and "note" beside it if wanted.
// null stops every send, because a row that quietly matches nobody emails the very person it was
// meant to protect. Free text is never read as a company name.
export function dncEntry(row) {
  if (typeof row === 'string') {
    const found = addressOf(row);
    return found?.domain ? { ...found, typed: row } : found;
  }
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const { company, domain, email, note, ...other } = row;
  if (Object.keys(other).length || (note !== undefined && typeof note !== 'string')) return null;
  const entry = {};
  if (company !== undefined) {
    if (typeof company !== 'string' || !norm(company)) return null;
    entry.company = company;
  }
  if (domain !== undefined) {
    entry.domain = typeof domain === 'string' ? addressOf(domain)?.domain : undefined;
    if (!entry.domain) return null;
  }
  if (email !== undefined) {
    entry.mailbox = typeof email === 'string' ? addressOf(email)?.mailbox : undefined;
    if (!entry.mailbox) return null;
  }
  return Object.keys(entry).length ? entry : null;
}
// A company's name as words, without its legal form. Initials are joined, so "L.L.C." is "llc".
const LEGAL = new Set(['inc', 'incorporated', 'llc', 'llp', 'lp', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'pc', 'pllc', 'plc']);
// Words written more than one way are read as one.
const SAME_WORD = new Map([['saint', 'st'], ['street', 'st'], ['brothers', 'bros'], ['caterer', 'catering'], ['caterers', 'catering']]);
const nameOf = (v) => {
  const words = norm(v).replace(/(?<=(?:^| )\p{L}) (?=\p{L}(?: |$))/gu, '').split(' ');
  while (words.length > 1 && LEGAL.has(words[words.length - 1])) words.pop();
  return words;
};
// The listed company against the request's own company: the letters of one are a run of whole words in
// the other, however they are spaced. "Acme" blocks "Acme Catering", "Coca-Cola" blocks "CocaCola
// Bottling" and "AT&T" is "ATT". Part of a word never matches.
// An apostrophe is read both ways, dropped ("Jack's" is "Jacks") and as a space ("O'Reilly" is "O Reilly").
// Each is read as written, and again without "and" and with the words above made one.
const oneWay = (words) => words.filter((word) => word !== 'and').map((word) => SAME_WORD.get(word) || word);
const spellings = (v) => [String(v || '').replace(/['\u2019]/g, ''), v].map(nameOf).flatMap((words) => [words, oneWay(words)]);
const holds = (words, name) => words.some((_, from) => words.slice(from).some((__, more) => words.slice(from, from + more + 1).join('') === name));
const sameCompany = (listed, company) => spellings(listed).some((a) => spellings(company).some((b) => holds(a, b.join('')) || holds(b, a.join(''))));
const rows = async (stmt) => (await stmt.all()).results || [];
const setting = async (db, key) => String((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first())?.value || '');

// Same money truth as depositReceived(): actual, non-voided payments cover the deposit,
// or the whole invoice when the deposit is zero. Count distinct requests, not invoices.
const JOBS_BEFORE = new Date((dayNumber(SEASON.jobsTo) + 1) * 86_400_000).toISOString().slice(0, 10);
export const CORPORATE_SQL = `SELECT COUNT(*) AS n FROM requests r WHERE r.corporate = 1 AND r.is_test = 0
 AND (EXISTS (SELECT 1 FROM bookings b WHERE b.request_key = r.request_key
   AND b.kind IN ('porch_install','party_setup','grazing_setup','rental_pickup','other') AND b.date >= '${SEASON.jobsFrom}' AND b.date < '${JOBS_BEFORE}')
 OR EXISTS (SELECT 1 FROM json_each(r.answers) a WHERE lower(json_extract(a.value,'$.label')) IN ('event date','what date is your event?')
   AND json_extract(a.value,'$.value') >= '${SEASON.jobsFrom}' AND json_extract(a.value,'$.value') < '${JOBS_BEFORE}'))
 AND EXISTS (SELECT 1 FROM invoices i WHERE i.request_key = r.request_key AND i.status <> 'void'
   AND (SELECT ${jobPaidSql('p')} FROM payments p WHERE p.invoice_id = i.id AND p.voided_at IS NULL) > 0
   AND (SELECT ${jobPaidSql('p')} FROM payments p WHERE p.invoice_id = i.id AND p.voided_at IS NULL)
      >= CASE WHEN i.deposit_due_cents > 0 THEN i.deposit_due_cents ELSE
        (SELECT COALESCE(SUM(ROUND(l.qty * l.unit_cents)),0) FROM invoice_lines l WHERE l.invoice_id = i.id) END)`;
export const stopReason = (day, count) => day > SEASON.lastSendDay ? `The ${SEASON.name} outreach season has ended.` : count >= SEASON.goal ? 'Four corporate jobs have paid their deposits.' : null;

// THE RAMP, for a new sending domain: 5 first emails a day for its first 5 sending days, then 10 for
// the next 5, then 12. Days are days this domain really sent on, so a gap never jumps the ramp.
export const firstCapFor = (sendingDays) => (sendingDays < 5 ? 5 : sendingDays < 10 ? 10 : 12);
const FOLLOWUP_CAP = 15;
async function firstCap(db, domain, day) {
  const row = await db.prepare("SELECT COUNT(DISTINCT day) AS n FROM outreach_messages WHERE kind = 'first' AND state = 'sent' AND sent_from = ? AND day < ?").bind(domain, day).first();
  return firstCapFor(row.n);
}

// THE PAUSE. A complaint, or 3 bounces among the last 100 first emails from this domain, stops every
// send until it is lifted (3 of 100 is 3%, so the count never loosens as volume grows). It is checked
// before every send, after the sending mailbox is read. Lifting starts the bounce count afresh.
export const PAUSE_BOUNCES = 3;
export async function pauseReason(db, domain) {
  const lifted = await setting(db, 'outreach_pause_lifted_at');
  if ((await setting(db, 'outreach_complaint_at')) > lifted) return 'Paused: a recipient complained. A person has to lift the pause.';
  const bounced = (await db.prepare(`SELECT COUNT(*) AS n FROM (SELECT email, at FROM outreach_messages WHERE kind = 'first' AND state <> 'reserved' AND sent_from = ? AND at > ? ORDER BY at DESC LIMIT 100) m
    WHERE EXISTS (SELECT 1 FROM outreach_inbound i WHERE i.email = m.email AND i.kind = 'bounce' AND i.at >= m.at)`).bind(domain, lifted).first()).n;
  return bounced >= PAUSE_BOUNCES ? `Paused: ${PAUSE_BOUNCES} or more of the last 100 first emails bounced. A person has to lift the pause.` : null;
}

// Sign in and read what has arrived at the sending mailbox. Never throws: `stop` says why not.
async function openMailbox(env, sender, now) {
  if (!env.GOOGLE_SA_JSON) return { stop: 'The outreach mailbox key is not configured.' };
  try {
    const session = await gmailSession(env, sender.from);
    if (!(await syncMailbox(env, session, now))) return { stop: 'The sending mailbox is still being read. Nothing sends until it has all been checked.' };
    return { session };
  } catch {
    return { stop: 'The sending mailbox could not be opened or checked, so nothing is sent.' };
  }
}

export async function outreachStatus(env, since = '2026-01-01', now = new Date()) {
  const db = env.DB;
  const day = chicagoDay(now);
  const sender = outreachSender(env);
  // Read the mailbox first, so a bounce or reply that just arrived is in the lists below.
  const mailbox = sender.stop ? sender : await openMailbox(env, sender, now);
  const count = (await db.prepare(CORPORATE_SQL).first()).n;
  const counts = await rows(db.prepare("SELECT kind, COUNT(*) AS n FROM outreach_messages WHERE day = ? AND state = 'sent' GROUP BY kind").bind(day));
  const blocks = await rows(db.prepare('SELECT address, kind FROM outreach_blocks ORDER BY address'));
  return { sent_today: counts.find((x) => x.kind === 'first')?.n || 0, followups_today: counts.find((x) => x.kind === 'followup')?.n || 0,
    suppressed: blocks.filter((x) => x.kind === 'suppressed').map((x) => x.address), taken_over: blocks.filter((x) => x.kind === 'taken_over').map((x) => x.address),
    replies: await rows(db.prepare('SELECT email, kind, at FROM outreach_inbound WHERE at >= ? ORDER BY at, id').bind(since)), corporate_booked: count,
    first_cap: sender.stop ? 0 : await firstCap(db, sender.domain, day),
    // A send with `ai_line` puts that line under the footer. A caller that needs it there reads this first.
    ai_line_last: true,
    stopped: stopReason(day, count) || mailbox.stop || (await pauseReason(db, sender.domain)) || null };
}

export async function sendOutreach(env, input, now = new Date()) {
  // `unsent` says for certain that no mail left this call, so the caller may give its claim back.
  const no = (reason) => ({ ok: false, unsent: true, reason });
  // A refusal this one prospect would meet every day does not say it: the claim stays, so the next run gets past it.
  const held = (reason) => ({ ok: false, reason });
  const to = emailOf(input?.to);
  if (!to || typeof input.prospect_id !== 'string' || !input.prospect_id.trim() || input.prospect_id.length > 200
    || typeof input.company !== 'string' || !norm(input.company) || input.company.length > 200
    || typeof input.subject !== 'string' || !input.subject.trim() || input.subject.length > 300 || /[\r\n]/.test(input.subject)
    || typeof input.text !== 'string' || !input.text.trim() || input.text.length > 20000 || /<\/?[a-z][^>]*>/i.test(input.text)
    || (input.in_reply_to !== undefined && (typeof input.in_reply_to !== 'string' || !input.in_reply_to || input.in_reply_to.length > 998 || /[\r\n]/.test(input.in_reply_to)))) return held('Please supply a valid recipient, prospect, company, subject and plain-text message.');
  if (['html','from','replyTo','reply_to','cc','bcc','attachments','headers'].some((k) => Object.hasOwn(input, k))) return no('Only a plain-text outreach message is allowed.');
  const aiLine = input.ai_line ?? '';
  if (input.ai_line !== undefined && (typeof aiLine !== 'string' || !aiLine.trim() || aiLine.length > 200 || aiLine.includes('\n') || !endsWithLine(input.text, aiLine)))
    return held('The AI line must be one short line and the last line of the message.');
  const sender = outreachSender(env);
  if (sender.stop) return no(sender.stop);
  const db = env.DB; const day = chicagoDay(now); const domain = domainOf(to);
  if ([0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())) return no('Outreach sends on weekdays only.');
  const stopped = stopReason(day, (await db.prepare(CORPORATE_SQL).first()).n);
  if (stopped) return no(stopped);
  let dnc;
  try { dnc = JSON.parse(await setting(db, 'outreach_do_not_contact')); } catch { return no('The do-not-contact list is not configured.'); }
  if (!Array.isArray(dnc)) return no('The do-not-contact list is not configured.');
  const words = ` ${norm(`${input.company} ${input.prospect_id} ${input.subject} ${input.text} ${domain}`)} `;
  const named = (name) => words.includes(` ${norm(name)} `);
  const entries = dnc.map(dncEntry);
  // The row (1 is the first entry) is named, never its text: this reason reaches logs.
  const unreadable = entries.flatMap((e, i) => (e ? [] : [i + 1]));
  if (unreadable.length) return no(`The do-not-contact list has an entry that cannot be read (row ${unreadable.join(', ')}), so nothing is sent. A row is one email address, one domain, or {"company": "Acme Catering"}.`);
  // A full address blocks that one mailbox, never its host. `skip`: the rest of the run goes on.
  const skip = (reason) => ({ ok: false, skip: true, reason });
  if (entries.some((e) => e.mailbox === mailboxOf(to))) return skip('This address is on the do-not-contact list.');
  if (entries.some((e) => (e.domain && within(domain, e.domain)) || (e.typed && named(e.typed)) || (e.company && (named(e.company) || sameCompany(e.company, input.company))))) return skip('This company is on the do-not-contact list.');
  const address = (await setting(db, 'outreach_mailing_address')).replace(/\s+/g, ' ').trim();
  if (address.length < 10) return no('The mailing address for the footer is not configured.');
  const mailbox = await openMailbox(env, sender, now);
  if (mailbox.stop) return no(mailbox.stop);
  // Read after the mailbox, so a bounce or reply that just arrived blocks this send.
  const blocked = await rows(db.prepare('SELECT address, domain, kind FROM outreach_blocks'));
  // A public mail host is not a company: there only the exact address is blocked.
  const company = PUBLIC_MAIL.has(domain) ? null : domain;
  if (blocked.some((x) => mailboxOf(x.address) === mailboxOf(to) || (company && (within(company, x.address) || (x.kind === 'taken_over' && within(company, x.domain)))))) return no('This address or company is suppressed or the owner has taken over.');
  const kind = input.in_reply_to ? 'followup' : 'first';
  // A company written to in an earlier season is not written to cold again, at any of its addresses.
  // `skip`: only this prospect is refused, the rest of the run goes on.
  if (kind === 'first' && !PUBLIC_MAIL.has(domain)) {
    const before = await rows(db.prepare("SELECT DISTINCT domain FROM outreach_messages WHERE kind = 'first' AND day < ?").bind(SEASON.sendsFrom));
    if (before.some((x) => within(domain, x.domain) || within(x.domain, domain))) return { ok: false, skip: true, reason: 'This company was already emailed in an earlier season.' };
  }
  let first = null;
  if (kind === 'followup') {
    // Only from the mailbox that wrote first: a thread from an earlier sending address is never continued.
    first = await db.prepare("SELECT * FROM outreach_messages WHERE prospect_id = ? AND email = ? AND kind = 'first' AND state = 'sent' AND message_id = ? AND sent_from = ?").bind(input.prospect_id, to, input.in_reply_to, sender.domain).first();
    if (!first || dayNumber(day) - dayNumber(chicagoDay(new Date(first.at))) < 3 || input.subject !== `Re: ${first.subject}`) return held('A follow-up needs the original thread and at least three days since the first message.');
  }
  const paused = await pauseReason(db, sender.domain);
  if (paused) return no(paused);
  const cap = kind === 'first' ? await firstCap(db, sender.domain, day) : FOLLOWUP_CAP;
  const id = crypto.randomUUID();
  const messageId = `<outreach-${id}@${sender.domain}>`;
  // INSERT…SELECT is one serialized SQLite statement: concurrent callers cannot overbook
  // the quota or repeat a prospect. Reserved/uncertain deliveries keep their slot on failure.
  const reserved = await db.prepare(`INSERT INTO outreach_messages (id, prospect_id, email, domain, subject, text, in_reply_to, kind, day, at, sent_from)
    SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM outreach_messages WHERE day = ? AND kind = ?) < ?
    AND (${CORPORATE_SQL}) < ${SEASON.goal}
    AND NOT EXISTS (SELECT 1 FROM outreach_messages WHERE kind = ? AND (prospect_id = ? OR email = ?))
    AND NOT EXISTS (SELECT 1 FROM outreach_blocks WHERE address = ? OR address = ? OR (kind = 'taken_over' AND domain = ?))`)
    .bind(id, input.prospect_id, to, domain, input.subject, input.text, input.in_reply_to || null, kind, day, now.toISOString(), sender.domain, day, kind, cap, kind, input.prospect_id, to, to, company, company).run();
  if (!reserved.meta.changes) {
    const had = await db.prepare('SELECT 1 FROM outreach_messages WHERE kind = ? AND (prospect_id = ? OR email = ?)').bind(kind, input.prospect_id, to).first();
    const reason = 'The daily limit was reached, this prospect was already contacted, or outreach is stopped.';
    return had ? { ok: false, reason } : no(reason); // an earlier row may be a sent mail
  }
  const { text, html } = composeOutreach(input.text, address, aiLine);
  const mime = buildMime({ subject: input.subject, text, html, headers: {
    From: `${encodeHeader('Porch & Party 901')} <${sender.from}>`, To: to, 'Reply-To': OUTREACH_FROM, 'Message-ID': messageId,
    'List-Unsubscribe': LIST_UNSUBSCRIBE, ...(input.in_reply_to ? { 'In-Reply-To': input.in_reply_to, References: input.in_reply_to } : {}) } });
  let sent;
  try {
    sent = await mailbox.session.send(mime, first?.thread_id);
  } catch {
    await db.prepare("UPDATE outreach_messages SET state = 'uncertain' WHERE id = ?").bind(id).run();
    return { ok: false, reason: 'Delivery could not be confirmed. The slot is held to prevent a duplicate; ask the owner to check.' };
  }
  // The mail has gone. A failed read-back only means the follow-up answers our own id.
  let used = null;
  try { used = await mailbox.session.messageId(sent.id); } catch { /* keeps ours */ }
  await db.prepare("UPDATE outreach_messages SET state = 'sent', message_id = ?, thread_id = ? WHERE id = ?").bind(used || messageId, sent.threadId || null, id).run();
  return { ok: true, message_id: used || messageId };
}

// What only a person does: lift a pause, or record a complaint that came in as words.
export async function setPause(db, input, now = new Date()) {
  if (input?.action === 'lift') await putSetting(db, 'outreach_pause_lifted_at', now.toISOString());
  else if (input?.action === 'complaint') {
    await putSetting(db, 'outreach_complaint_at', now.toISOString());
    if (emailOf(input.email)) await suppress(db, emailOf(input.email), now.toISOString());
  } else return { ok: false, reason: 'action must be lift or complaint.' };
  return { ok: true };
}

export async function handleOutreach({ request, env }, action, now = new Date()) {
  const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
  const reply = (body, status = 200) => Response.json(body, { status, headers });
  const token = /^Bearer\s+(\S+)\s*$/.exec(request.headers.get('Authorization') || '');
  if (!token || !(await tokenMatches(token[1], env.PNP_OUTREACH_TOKEN))) return reply({ ok: false, reason: 'Unauthorized.' }, 401);
  const posts = action === 'send' || action === 'pause';
  if (request.method !== (posts ? 'POST' : 'GET')) return reply({ ok: false, reason: 'Method not allowed.' }, 405);
  try {
    if (posts) {
      let input; try { input = await request.json(); } catch { return reply({ ok: false, reason: 'Please send a JSON message.' }, 400); }
      return reply(action === 'send' ? await sendOutreach(env, input, now) : await setPause(env.DB, input, now));
    }
    const since = new URL(request.url).searchParams.get('since') || '2026-01-01';
    const sinceDay = new Date(`${since}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || Number.isNaN(sinceDay.getTime()) || sinceDay.toISOString().slice(0,10) !== since) return reply({ ok: false, reason: 'since must be a real YYYY-MM-DD date.' }, 400);
    if (action === 'replies') {
      // Stored replies are always returned; a mailbox that cannot be read is said, never hidden.
      const sender = outreachSender(env);
      const mailbox = sender.stop ? {} : await openMailbox(env, sender, now);
      return reply({ ...(await outreachReplies(env, since)), ...(mailbox.stop ? { mailbox_unchecked: mailbox.stop } : {}) });
    }
    return reply(await outreachStatus(env, since, now));
  } catch { return reply({ ok: false, reason: 'Outreach is unavailable. No retry should be sent until the owner checks.' }, 503); }
}
