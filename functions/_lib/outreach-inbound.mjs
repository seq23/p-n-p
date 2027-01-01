import PostalMime from 'postal-mime';
import { emailOf, domainOf, OUTREACH_FROM } from './outreach.mjs';
import { putSetting } from './util.mjs';

// Only the new reply is considered. Quoted campaign text or an unsubscribe footer is
// never evidence that the person opted out. Anything more than an unambiguous refusal
// goes to the owner, including a refusal with a question or a suggested alternative.
export function replyText(text) {
  return String(text || '').split(/\r?\n/).filter((line) => !/^\s*>/.test(line)).join('\n')
    .split(/\n(?:On .+wrote:|From:|--\s*$)/im)[0].trim();
}
export function classifyInbound(headers, parsed) {
  const type = headers.get('content-type') || '';
  if (/multipart\/report.*report-type\s*=\s*"?delivery-status|message\/delivery-status/i.test(type)) return 'bounce';
  const text = replyText(parsed.text || '');
  const refusal = /^(?:(?:hi|hello)[,!]?\s*)?(?:no thanks|no thank you|not interested|(?:please )?remove(?: me)?(?: from (?:your|the|this) (?:list|mailing list|emails?))?|(?:please )?unsubscribe(?: me)?|(?:please )?stop(?: emailing(?: me)?)?)[.!\s]*(?:(?:thank you|thanks)[.!\s]*)?$/i;
  if (refusal.test(text)) return 'opt_out';
  // The List-Unsubscribe mailto: subject "remove" with an empty body.
  const subj = String(parsed.subject || headers.get('subject') || '').trim();
  if (!text && /^(?:re:\s*)?(?:remove|unsubscribe|stop)$/i.test(subj)) return 'opt_out';
  // Human questions, interest and mixed refusals override automatic-response labels.
  if (/[?]/.test(text) || /\b(?:price|pricing|quote|interested|send me|call me|could you|can you|no thanks|remove|unsubscribe|stop)\b/i.test(text)) return 'reply';
  const auto = headers.get('auto-submitted');
  if ((auto && /^auto-(replied|generated)$/i.test(auto.trim())) || headers.has('x-autoreply') || headers.has('x-autorespond')) return 'ooo';
  const subject = parsed.subject || headers.get('subject') || '';
  if (/^(?:automatic reply:\s*)?out of office\b/i.test(subject)) return 'ooo';
  if (/^(?:i(?:'m| am) (?:currently )?out of (?:the )?office|out of office)\b/i.test(text)) return 'ooo';
  return 'reply';
}

// WHO REALLY SENT IT (owner, 28 Nov 2026: office replies must reach her, and a forged one must not
// look real). Read from Cloudflare's own verdict on arrival: the FIRST Authentication-Results header,
// which mx.cloudflare.net prepends above everything the sender wrote, so a forged "dmarc=pass" further
// down is never read. 'pass' = DMARC passed, or no DMARC policy and an aligned DKIM pass; 'fail' =
// Cloudflare judged it and it did not pass; 'unknown' = no Cloudflare verdict in the copy. Pure.
// `judge` is whoever received it: Google (mx.google.com) for mail read from the sending mailbox.
export function senderAuth(rawText, fromAddress, judge = 'mx.cloudflare.net') {
  const head = String(rawText || '').split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ');
  const first = /^Authentication-Results:[ \t]*([^\r\n]*)$/im.exec(head);
  if (!first || first[1].split(';')[0].trim().toLowerCase() !== judge) return 'unknown';
  const verdict = first[1];
  if (/\bdmarc=pass\b/i.test(verdict)) return 'pass';
  const domain = emailOf(fromAddress) ? domainOf(emailOf(fromAddress)) : '';
  const aligned = (d) => d === domain || domain.endsWith(`.${d}`) || d.endsWith(`.${domain}`);
  const signed = [...verdict.matchAll(/\bdkim=pass\b[^;]*?\bheader\.d=([a-z0-9.-]+)/gi)].map((m) => m[1].toLowerCase());
  if (domain && /\bdmarc=none\b/i.test(verdict) && signed.some(aligned)) return 'pass';
  return 'fail';
}

const MAX_REPLY_CHARS = 2000;
const htmlText = (html) => String(html || '').replace(/<(?:style|script|head)[\s\S]*?<\/(?:style|script|head)>/gi, ' ')
  .replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ');

// EVERY STORED REPLY, WITH ITS WORDS (owner, 28 Nov 2026: "P&P office replies never arrived").
// Boss OS reads this (GET /api/outreach/replies) and puts each one in her Decide list and morning
// email; the forward stays a spare copy. Read-only: rows and stored copies are never changed. A copy
// that is missing or cannot be read is still returned, with text null and `unread` saying why, so
// no reply is ever dropped on the way. `forward_handed_at` is when Cloudflare accepted the forward,
// never proof that it arrived anywhere.
export async function outreachReplies(env, since = '2026-01-01') {
  const rows = (await env.DB.prepare("SELECT id, email, kind, at, forwarded_at, raw_key FROM outreach_inbound WHERE kind = 'reply' AND at >= ? ORDER BY at, id LIMIT 200").bind(since).all()).results || [];
  const replies = [];
  for (const row of rows) {
    const base = { id: row.id, email: row.email, kind: row.kind, at: row.at, forward_handed_at: row.forwarded_at || null };
    try {
      // Only a stored reply is ever read through this binding, never another object in the bucket.
      const obj = /^outreach\/raw\/[0-9a-f-]{36}\.eml$/.test(String(row.raw_key || '')) ? await env.OUTREACH_RAW.get(row.raw_key) : null;
      if (!obj) { replies.push({ ...base, text: null, subject: null, from_name: null, message_id: null, auth: 'unknown', unread: 'The stored copy is missing.' }); continue; }
      const raw = await obj.arrayBuffer();
      const parsed = await PostalMime.parse(raw);
      const text = replyText(parsed.text || htmlText(parsed.html));
      replies.push({ ...base, subject: String(parsed.subject || '').slice(0, 300), from_name: String(parsed.from?.name || '').slice(0, 120) || null,
        message_id: parsed.messageId || null, text: text.length > MAX_REPLY_CHARS ? `${text.slice(0, MAX_REPLY_CHARS).trimEnd()}…` : text,
        auth: senderAuth(new TextDecoder().decode(raw), parsed.from?.address || row.email, row.id.startsWith('gmail-') ? 'mx.google.com' : undefined) });
    } catch {
      replies.push({ ...base, text: null, subject: null, from_name: null, message_id: null, auth: 'unknown', unread: 'The stored copy could not be read.' });
    }
  }
  return { replies, rows: rows.length };
}

// Addresses at these are strangers to each other: one of them being contacted says nothing about the rest.
export const PUBLIC_MAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me']);

// What one message is and whose address it is about: the same reading for the reply inbox and the
// sending mailbox. `report` = a delivery or complaint report from a mail system, not a person.
async function readInbound(db, raw, headers, parsed, envelopeFrom) {
  const sender = emailOf(parsed.from?.address) || emailOf(envelopeFrom);
  const complaint = /report-type\s*=\s*"?feedback-report/i.test(headers.get('content-type') || '');
  let kind = complaint ? 'reply' : classifyInbound(headers, parsed);
  const report = complaint || kind === 'bounce';
  const known = [];
  let email = sender;
  if (report) {
    // Suppress the person the report names, never the mail server sending it. Only a
    // recipient actually contacted by this campaign counts.
    const source = new TextDecoder().decode(raw);
    const field = complaint ? /(?:Original-Rcpt-To:|^To:)[ \t]*(?:rfc822;)?[^\r\n<]*?<?([^\s;<>"]+@[^\s;<>"]+)/gim
      : /(?:Final|Original)-Recipient:\s*rfc822;\s*([^\s;<>]+)/gi;
    for (const address of new Set([...source.matchAll(field)].map((m) => emailOf(m[1])).filter(Boolean))) {
      if (await db.prepare('SELECT id FROM outreach_messages WHERE email = ? LIMIT 1').bind(address).first()) known.push(address);
    }
    if (known.length) email = known[0];
    // A "still trying" notice is not a bounce: nobody is suppressed for it.
    if (!complaint && known.length && /^Action:\s*delayed/im.test(source) && !/^Action:\s*failed/im.test(source)) kind = 'ooo';
    else if (!complaint && !known.length) kind = 'reply'; // uncorrelated DSN: the owner should check
  }
  // The messages this one answers: how a reply from another address is matched to the person written to.
  const thread = `${headers.get('in-reply-to') || ''} ${headers.get('references') || ''}`.match(/<[^<>\s]+>/g) || [];
  return { kind, sender, email, report, known, thread, complaint: complaint && known.length > 0 };
}

async function fileInbound(db, seen, { id, at, rawKey, envelopeFrom, now }) {
  if (seen.kind === 'bounce' || seen.complaint) for (const address of seen.known) await suppress(db, address, at);
  // Stamped with the time it was read: a complaint found after a lift still pauses.
  if (seen.complaint) await putSetting(db, 'outreach_complaint_at', now.toISOString());
  await db.prepare('INSERT OR IGNORE INTO outreach_inbound (id, email, kind, at, raw_key) VALUES (?,?,?,?,?)').bind(id, seen.email, seen.kind, at, rawKey).run();
  // Who we wrote to, when this answers one of our messages: they may answer from another address.
  const wrote = seen.report || !['opt_out', 'reply'].includes(seen.kind) ? [] : (await db.prepare('SELECT DISTINCT email, domain FROM outreach_messages WHERE message_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(seen.thread)).all()).results || [];
  if (seen.kind === 'opt_out') {
    for (const address of new Set([seen.sender, ...wrote.map((r) => r.email)].filter(Boolean))) await suppress(db, address, at);
    // An opt-out speaks for the company: every address written to there, and its domain, so no
    // colleague is written to afterwards.
    const companies = new Set([seen.sender && domainOf(seen.sender), ...wrote.map((r) => r.domain)].filter((d) => d && !PUBLIC_MAIL.has(d)));
    for (const domain of companies) {
      const there = (await db.prepare('SELECT DISTINCT email FROM outreach_messages WHERE domain = ?').bind(domain).all()).results || [];
      for (const address of there.length ? [...there.map((r) => r.email), domain] : []) await suppress(db, address, at);
    }
  }
  if (seen.kind === 'reply' && !seen.complaint) {
    for (const row of wrote) await block(db, row.email, 'taken_over', at);
    // Claim takeover first, including when forwarding subsequently fails. Retry of a
    // failed forward stays safe: the company remains unavailable to the sender.
    if (seen.sender) await block(db, seen.sender, 'taken_over', at);
    const envelope = emailOf(envelopeFrom);
    if (envelope && envelope !== seen.sender) await block(db, envelope, 'taken_over', at);
  }
}

export async function receiveOutreach(message, env, now = new Date()) {
  // The owner's forward address is a Worker secret (PNP_OUTREACH_OWNER), never in this public repo.
  // Without it nothing could be forwarded, so the message is rejected back to the sender (never filed).
  if (!emailOf(env.PNP_OUTREACH_OWNER)) { message.setReject?.('Mailbox temporarily unavailable'); throw new Error('PNP_OUTREACH_OWNER is not configured.'); }
  if (String(message.to || '').toLowerCase() !== OUTREACH_FROM) { await message.forward(env.PNP_OUTREACH_OWNER); return { kind: 'not_outreach', forwarded: true }; }
  const raw = await new Response(message.raw).arrayBuffer();
  const id = crypto.randomUUID(); const at = now.toISOString(); const rawKey = `outreach/raw/${id}.eml`;
  let forwarded = false;
  const forward = async () => { await message.forward(env.PNP_OUTREACH_OWNER); forwarded = true; };
  try {
    await env.OUTREACH_RAW.put(rawKey, raw, { httpMetadata: { contentType: 'message/rfc822' } });
    let parsed;
    try { parsed = await PostalMime.parse(raw); } catch { parsed = {}; }
    const seen = await readInbound(env.DB, raw, message.headers, parsed, message.from);
    await fileInbound(env.DB, seen, { id, at, rawKey, envelopeFrom: message.from, now });
    if (seen.kind === 'reply') {
      await forward();
      await env.DB.prepare('UPDATE outreach_inbound SET forwarded_at = ? WHERE id = ?').bind(at, id).run();
    }
    return { kind: seen.kind, forwarded };
  } catch (error) {
    // A storage/parser/database outage must never silently file a real reply.
    if (!forwarded) await forward();
    throw error;
  }
}

// THE SENDING MAILBOX. Bounces, out-of-office notes and replies from clients that ignore Reply-To land
// there, not at the reply inbox, so it is read before every send. Only mail about this campaign is kept.
const SYNC_BATCH = 15;
async function aboutCampaign(db, seen) {
  if (seen.report) return seen.known.length > 0;
  if (!seen.sender) return false;
  const domain = domainOf(seen.sender);
  return !!(await db.prepare('SELECT 1 AS n FROM outreach_messages WHERE email = ? OR (domain = ? AND ? = 1) OR message_id IN (SELECT value FROM json_each(?)) LIMIT 1')
    .bind(seen.sender, domain, PUBLIC_MAIL.has(domain) ? 0 : 1, JSON.stringify(seen.thread)).first());
}

async function fileFromMailbox(env, session, gmailId, now) {
  const { raw, at } = await session.read(gmailId);
  let parsed;
  try { parsed = await PostalMime.parse(raw); } catch { parsed = {}; }
  const value = (name) => parsed.headers?.find((h) => h.key === name)?.value ?? null;
  const headers = { get: value, has: (name) => value(name) !== null };
  const seen = await readInbound(env.DB, raw, headers, parsed, '');
  if (!(await aboutCampaign(env.DB, seen))) return false;
  const rawKey = `outreach/raw/${crypto.randomUUID()}.eml`;
  await env.OUTREACH_RAW.put(rawKey, raw, { httpMetadata: { contentType: 'message/rfc822' } });
  await fileInbound(env.DB, seen, { id: `gmail-${gmailId}`, at: (at || now).toISOString(), rawKey, envelopeFrom: '', now });
  return true;
}

// Reads what arrived since the last full check. Returns false when more is waiting than one call may
// read; throws when the mailbox, the database or the store fails. Either way nothing sends.
export async function syncMailbox(env, session, now = new Date()) {
  const db = env.DB;
  const read = async (key) => (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first())?.value;
  const seconds = Math.floor(now.getTime() / 1000);
  const since = Number(await read('outreach_mailbox_cursor')) || seconds - 30 * 86400;
  let skipped;
  try { skipped = JSON.parse(await read('outreach_mailbox_skipped')); } catch { skipped = []; }
  if (!Array.isArray(skipped)) skipped = [];
  const listed = (await session.list(`-from:me after:${since}`)).reverse(); // oldest first
  const fresh = ((await db.prepare("SELECT value AS id FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM outreach_inbound WHERE outreach_inbound.id = 'gmail-' || json_each.value)")
    .bind(JSON.stringify(listed)).all()).results || []).map((r) => r.id).filter((id) => !skipped.includes(id));
  for (const id of fresh.slice(0, SYNC_BATCH)) {
    if (!(await fileFromMailbox(env, session, id, now))) skipped.push(id);
  }
  await putSetting(db, 'outreach_mailbox_skipped', JSON.stringify(skipped.slice(-600)));
  if (fresh.length > SYNC_BATCH) return false;
  // A day of overlap: nothing is missed at the edge, and what was already read is not read again.
  await putSetting(db, 'outreach_mailbox_cursor', String(seconds - 86400));
  return true;
}

export const suppress = (db, address, at) => block(db, address, 'suppressed', at);

async function block(db, address, kind, at) {
  await db.prepare(`INSERT INTO outreach_blocks (address, domain, kind, at) VALUES (?,?,?,?)
    ON CONFLICT(address, kind) DO UPDATE SET at = excluded.at`)
    .bind(address, domainOf(address), kind, at).run();
}
