// Entirely local: made-up prospects, SQLite in memory, a fake Google (sign-in + Gmail), fake
// Email/forward/R2 bindings. Nothing leaves this process.
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import fs from 'node:fs';
import PostalMime from 'postal-mime';
import { makeDb, makeEnv, mod, ROOT } from './lib/admin_harness.mjs';
import { session } from './lib/admin_scenario.mjs';
const O = await mod('functions/_lib/outreach.mjs');
const I = await mod('functions/_lib/outreach-inbound.mjs');
const G = await mod('functions/_lib/outreach-gmail.mjs');
const { SEASON } = await mod('functions/_lib/outreach-season.mjs');
const worker = (await mod('workers/pnp-mailer/src/index.js')).default;
const token = 'test-only-token-with-at-least-thirty-two-characters';
const now = new Date('2027-01-15T16:00:00Z'); // a Friday
const SENDER_DOMAIN = 'partyandporch.com'; // the one sending domain; Google is faked, nothing leaves
const SENDER = `hello@${SENDER_DOMAIN}`;
const KEYS = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const ADDRESS = '100 Fixture Street, Example City, ZZ 00000';
const input = (i = 0, extra = {}) => ({ prospect_id: `fixture-${i}`, company: `Fixture ${i} Company`, to: `hello@fixture${i}.example.com`, subject: `Spring party help for Fixture ${i}?`, text: 'Hi there,\n\nA plain text fixture.\n\nExample team', ...extra });
const decode = (b64u) => Buffer.from(b64u, 'base64url');

// The fake Google. `g` holds what was asked of it and the switches that break it.
function fakeGoogle(env) {
  const g = { calls: [], tokens: [], inbox: [], sends: 0, token: null, send: null, list: null, readBack: null, pageSize: 100 };
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    g.calls.push(`${init.method || 'GET'} ${u.host}${u.pathname}`);
    assert.ok(init.signal instanceof AbortSignal, `every Google call has a time limit: ${u.pathname}`);
    if (u.href === 'https://oauth2.googleapis.com/token') {
      if (g.token) return g.token();
      const jwt = new URLSearchParams(String(init.body)).get('assertion').split('.');
      assert.ok(createVerify('RSA-SHA256').update(`${jwt[0]}.${jwt[1]}`).verify(KEYS.publicKey, decode(jwt[2])), 'signed with the service account key');
      g.tokens.push(JSON.parse(decode(jwt[1])));
      return Response.json({ access_token: 'fixture-access' });
    }
    assert.equal(u.host, 'gmail.googleapis.com', `only Google is ever called, not ${u.href}`);
    assert.equal(init.headers.authorization, 'Bearer fixture-access');
    const path = u.pathname.replace('/gmail/v1/users/me/messages', '');
    if (path === '/send') {
      g.sends += 1;
      if (g.send) return g.send();
      const body = JSON.parse(init.body);
      const mime = decode(body.raw).toString('utf8');
      const p = await PostalMime.parse(mime);
      const headers = Object.fromEntries(p.headers.map((h) => [h.originalKey, h.value]));
      const n = env.sent.length + 1;
      env.sent.push({ mime, headers, from: p.from, to: p.to.map((t) => t.address), subject: p.subject, text: p.text.trimEnd(), html: p.html.trimEnd(), threadId: body.threadId });
      return Response.json({ id: `out${n}`, threadId: body.threadId || `thread${n}` });
    }
    if (path === '') {
      if (g.list) return g.list();
      g.lastQuery = u.searchParams.get('q');
      assert.equal(u.searchParams.get('includeSpamTrash'), 'true', 'a bounce in Spam still counts');
      const from = Number(u.searchParams.get('pageToken') || 0);
      const page = [...g.inbox].reverse().slice(from, from + g.pageSize);
      return Response.json({ messages: page.map((m) => ({ id: m.id })), ...(from + g.pageSize < g.inbox.length ? { nextPageToken: String(from + g.pageSize) } : {}) });
    }
    const id = path.slice(1);
    if (u.searchParams.get('format') === 'raw') {
      const m = g.inbox.find((x) => x.id === id);
      g.reads = [...(g.reads || []), id];
      return Response.json({ id, internalDate: String(m.at.getTime()), raw: Buffer.from(m.raw).toString('base64url') });
    }
    if (g.readBack) return g.readBack(id);
    return Response.json({ id, payload: { headers: [{ name: 'Message-Id', value: env.sent[Number(id.slice(3)) - 1].headers['Message-ID'] }] } });
  };
  return g;
}

function setup() {
  const db = makeDb(); const env = makeEnv(db); env.PNP_OUTREACH_TOKEN = token;
  db.raw.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('outreach_do_not_contact', '[]');
  db.raw.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('outreach_mailing_address', ADDRESS);
  env.GOOGLE_SA_JSON = JSON.stringify({ client_email: 'sa@fixture-project.example.com', private_key: KEYS.privateKey });
  env.OUTREACH_SEND_FROM = SENDER;
  env.MAILER.fetch = async () => { throw new Error('outreach must never go through pnp-mailer'); };
  const bucket = new Map();
  env.OUTREACH_RAW = { put: async (k, v) => bucket.set(k, new Uint8Array(v)), get: async (k) => (bucket.has(k) ? { arrayBuffer: async () => bucket.get(k).slice().buffer } : null) };
  const google = fakeGoogle(env);
  return { db, env, google, bucket };
}
const mid = (env, i) => env.sent[i].headers['Message-ID'];
const count = (db, where = '1=1') => db.raw.prepare(`SELECT COUNT(*) AS n FROM outreach_messages WHERE ${where}`).get().n;
const api = (env, action, { body, auth = `Bearer ${token}`, method = ['send', 'pause'].includes(action) ? 'POST' : 'GET', query = '', at = now } = {}) => O.handleOutreach({ env, request: new Request(`https://example.com/api/outreach/${action}${query}`, { method, headers: { Authorization: auth }, ...(body ? { body: JSON.stringify(body) } : {}) }) }, action, at);
// A message waiting in the sending mailbox, judged by Google on the way in.
let mailNo = 0;
function deliver(google, text, { from = 'hello@fixture0.example.com', subject = 'Re: Spring party help for Fixture 0?', headers = {}, at = now, mime = null } = {}) {
  mailNo += 1;
  const id = `in${mailNo}`;
  const raw = mime || `Authentication-Results: mx.google.com; dmarc=pass header.from=x\r\nFrom: ${from}\r\nTo: ${SENDER}\r\nSubject: ${subject}\r\n${headers["Content-Type"] ? "" : "Content-Type: text/plain; charset=utf-8\r\n"}${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n${text}`;
  google.inbox.push({ id, raw, at });
  return id;
}
const bounce = (address, action = 'failed') => ['Final-Recipient: rfc822; ' + address + `\r\nAction: ${action}\r\nStatus: 5.1.1`, { from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification', headers: { 'Content-Type': 'multipart/report; report-type=delivery-status' } }];
// Past first emails, one per row, without sending.
function seed(db, n, { day = '2027-01-04', at = null, state = 'sent', domain = SENDER_DOMAIN, tag = 'seed' } = {}) {
  for (let i = 0; i < n; i++) {
    db.raw.prepare("INSERT INTO outreach_messages (id, prospect_id, email, domain, subject, text, kind, day, at, state, sent_from, message_id) VALUES (?,?,?,?,'s','t','first',?,?,?,?,?)")
      .run(`${tag}-${day}-${i}`, `${tag}-${day}-${i}`, `p${i}@${tag}.example.com`, `${tag}.example.com`, day, at || `${day}T16:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z`, state, domain, `<${tag}-${day}-${i}@x.example>`);
  }
}
const bounced = (db, address, at = '2027-01-05T00:00:00.000Z') => db.raw.prepare("INSERT INTO outreach_inbound (id, email, kind, at, raw_key) VALUES (?,?,'bounce',?,'x')").run(`b-${address}-${at}`, address, at);

// WRONG SENDER. Cold mail leaves only from the one sending domain, never the customer domain, a domain
// kept for real mail, any other site or a lookalike: nothing is reserved, Google is never even asked to
// sign in, and status says why.
assert.deepEqual(O.SENDING_DOMAINS, ['partyandporch.com']);
for (const from of [undefined, '', 'not-an-address', 'sequoia@porchandparty901.com', 'Hello@PorchAndParty901.com', 'hello@mail.porchandparty901.com',
  'a@x.y.porchandparty901.com', 'a@spry.vc', 'a@mail.spry.vc', 'a@spryvc.com', 'a@westpeek.ventures', 'a@joinwestpeek.com', 'a@go.westpeek.live', 'a@sequoiataylor.com',
  'a@another-business-main-site.example.com', 'a@mail.partyandporch.com', 'a@partyandporch.co', 'a@notpartyandporch.com', 'a@partyandporch.com.example.org']) {
  const { env, db, google } = setup(); env.OUTREACH_SEND_FROM = from;
  assert.equal((await O.sendOutreach(env, input(), now)).ok, false, `sender ${from} must be refused`);
  assert.equal(env.sent.length, 0); assert.equal(count(db), 0);
  const status = await (await api(env, 'status')).json();
  assert.match(status.stopped, /sending domain|never sends from/, `sender ${from}`); assert.equal(status.first_cap, 0);
  await api(env, 'replies');
  assert.deepEqual(google.calls, [], `no Google call for sender ${from}`);
}
for (const action of ['send', 'status', 'replies', 'pause']) {
  for (const auth of ['', 'Bearer wrong-token', `Basic ${token}`]) assert.equal((await api({}, action, { auth, body: ['send', 'pause'].includes(action) ? input() : null })).status, 401);
  assert.equal((await api({ PNP_OUTREACH_TOKEN: '' }, action)).status, 401);
}
// THE SEND. One Gmail message as the outreach mailbox, and nothing through Resend or pnp-mailer.
{
  const { env, db, google } = setup();
  assert.equal((await api(env, 'send', { method: 'GET' })).status, 405);
  assert.equal((await api(env, 'status', { query: '?since=2027-02-30' })).status, 400);
  assert.equal((await api(env, 'status', { query: '?since=not-a-date' })).status, 400);
  const res = await api(env, 'send', { body: input() }); assert.equal(res.status, 200); assert.equal(res.headers.get('Cache-Control'), 'no-store');
  const sent = await res.json();
  assert.deepEqual(sent, { ok: true, message_id: mid(env, 0) }); assert.match(sent.message_id, /^<outreach-[0-9a-f-]{36}@partyandporch\.com>$/);
  assert.equal(count(db), 1);
  assert.deepEqual({ ...db.raw.prepare('SELECT message_id, thread_id, sent_from, state FROM outreach_messages').get() }, { message_id: sent.message_id, thread_id: 'thread1', sent_from: SENDER_DOMAIN, state: 'sent' });
  assert.equal(google.tokens[0].sub, SENDER, 'signed in as the outreach mailbox');
  assert.equal(google.tokens[0].iss, 'sa@fixture-project.example.com');
  assert.equal(google.tokens[0].aud, 'https://oauth2.googleapis.com/token');
  assert.deepEqual(google.tokens[0].scope.split(' '), ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.readonly']);
  const m = env.sent[0];
  assert.deepEqual(m.from, { name: 'Porch & Party 901', address: SENDER });
  assert.equal(m.headers['Reply-To'], 'sequoia@porchandparty901.com');
  assert.deepEqual(m.to, [input().to]); assert.equal(m.subject, input().subject);
  assert.ok(!/^(Cc|Bcc):/im.test(m.mime) && !/attachment/i.test(m.mime));
  assert.match(m.mime, /^Content-Type: multipart\/alternative;/m);
  const FOOT = `Porch & Party 901 · ${ADDRESS} · Don't want these emails? Reply "remove" and we'll stop.`;
  assert.equal(m.text, `${input().text}\n\n${FOOT}`);
  assert.match(m.html, /<p style="margin:0 0 14px">Hi there,<\/p>/); assert.match(m.html, /A plain text fixture\./);
  const footHtml = /<p style="font-size:11px;color:#888;margin-top:24px">([^<]+)<\/p>\n<\/body><\/html>$/.exec(m.html);
  assert.ok(footHtml, m.html); assert.equal(footHtml[1].replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"'), FOOT);
  assert.ok(!/<img|<script|https?:\/\/(?!porchandparty901)/i.test(m.html), 'html carries no images, scripts or tracking links');
  assert.equal(m.headers['List-Unsubscribe'], '<mailto:sequoia@porchandparty901.com?subject=remove>');
  assert.equal(m.headers['In-Reply-To'], undefined);
  assert.ok(m.mime.split('\r\n').every((line) => line.length <= 998), 'no over-long line');
  assert.equal((await O.sendOutreach(env, input(), now)).ok, false);
  assert.equal((await O.sendOutreach(env, input(1, { to: input().to }), now)).ok, false);
  const status = await (await api(env, 'status', { query: '?since=2027-01-15' })).json();
  assert.deepEqual(Object.keys(status).sort(), ['sent_today', 'followups_today', 'suppressed', 'taken_over', 'replies', 'corporate_booked', 'stopped', 'first_cap', 'ai_line_last'].sort());
  assert.equal(status.ai_line_last, true);
  assert.equal(status.sent_today, 1); assert.equal(status.stopped, null); assert.equal(status.first_cap, 5);
}
// An AI line is the last thing in the message, in text and HTML: the footer goes above it (owner, 1 Jan 2027).
{
  const { env, db } = await setup();
  const LINE = 'Written by an AI assistant for Porch & Party 901.';
  const FOOT = `Porch & Party 901 · ${ADDRESS} · Don't want these emails? Reply "remove" and we'll stop.`;
  for (const bad of [{ ai_line: LINE }, { ai_line: '' }, { ai_line: 7 }, { text: `Hi there,\n\n${LINE}\nSent later.`, ai_line: LINE }, { text: LINE, ai_line: LINE },
    { text: `Hi there,\n\n${'x'.repeat(201)}`, ai_line: 'x'.repeat(201) }, { text: 'Hi there,\nfirst\nsecond', ai_line: 'first\nsecond' }]) {
    assert.equal((await O.sendOutreach(env, input(0, bad), now)).ok, false, `ai_line ${JSON.stringify(bad).slice(0, 60)} must be refused`);
  }
  assert.equal(env.sent.length, 0); assert.equal(count(db), 0);
  assert.equal((await O.sendOutreach(env, input(0, { text: `Hi there,\n\nA plain text fixture.\n\n${LINE}`, ai_line: LINE }), now)).ok, true);
  const m = env.sent[0];
  assert.equal(m.text, `Hi there,\n\nA plain text fixture.\n\n${FOOT}\n\n${LINE}`);
  assert.match(m.html, /<p style="margin:14px 0 0;font-size:10px;line-height:14px;color:#8a8a8a">Written by an AI assistant for Porch &(?:amp;)? Party 901\.<\/p>\n<\/body><\/html>$/);
  assert.equal(m.html.split('Written by an AI').length, 2, 'the line appears once');
  assert.ok(m.html.indexOf('font-size:11px') > 0 && m.html.indexOf('font-size:11px') < m.html.indexOf('Written by an AI'), 'footer above the line');
}

// A subject beyond ASCII arrives as written, in folded encoded words.
{
  const { env } = setup(); const subject = `Spring party help for Café Ménagerie — ${'ü'.repeat(60)}?`;
  assert.equal((await O.sendOutreach(env, input(0, { subject }), now)).ok, true);
  assert.equal(env.sent[0].subject, subject);
  const folded = /^Subject: .*(?:\r\n .*)*/m.exec(env.sent[0].mime)[0].split('\r\n');
  assert.ok(folded.length > 1 && folded.every((line) => line.length <= 76), 'long subjects are folded');
  assert.equal(G.encodeHeader('plain'), 'plain');
  assert.match(G.encodeHeader('a =?UTF-8?B?eA==?= b'), /^=\?UTF-8\?B\?/, 'text that looks encoded is encoded again, never read as encoded');
}
// ABUSE. A caller cannot name a sender, add headers or send HTML.
for (const extra of [{ to: 'bad' }, { to: 'a@example.com\r\nBcc: other@example.com' }, { to: ['a@example.com'] }, { subject: 'Hello\nBcc: x' }, { subject: 'Hello\rBcc: x' }, { text: '<b>html</b>' }, { html: '<p>x</p>' }, { from: 'fake@example.com' }, { reply_to: 'x@example.com' }, { replyTo: 'x@example.com' }, { headers: {} }, { bcc: 'copy@example.com' }, { cc: 'copy@example.com' }, { attachments: [] }, { text: '' }, { prospect_id: '' }, { in_reply_to: '\r\nheader' }, { in_reply_to: '<a@b.example>\r\nBcc: x@example.com' }]) {
  const { env, google } = setup(); assert.equal((await O.sendOutreach(env, input(0, extra), now)).ok, false, JSON.stringify(extra)); assert.equal(env.sent.length, 0);
  assert.deepEqual(google.calls, []);
}
for (const val of [null, {}, [], 'bad']) {
  const { env } = setup(); assert.equal((await O.sendOutreach(env, val, now)).ok, false); assert.equal(env.sent.length, 0);
}
// THE RAMP. 5 a day for the first 5 sending days, then 10, then 12: held by the server, however many ask.
assert.deepEqual([0, 4, 5, 9, 10, 99].map(O.firstCapFor), [5, 5, 10, 10, 12, 12]);
{
  const { env } = setup();
  const results = await Promise.all(Array.from({ length: 25 }, (_, i) => O.sendOutreach(env, input(i), now)));
  assert.equal(results.filter((r) => r.ok).length, 5); assert.equal(env.sent.length, 5);
  assert.equal((await O.outreachStatus(env, '2026-01-01', now)).sent_today, 5);
}
for (const [days, cap] of [[4, 5], [5, 10], [9, 10], [10, 12], [30, 12]]) {
  const { env, db } = setup();
  for (let d = 0; d < days; d++) seed(db, 1, { day: new Date(Date.UTC(2026, 10, 1 + d)).toISOString().slice(0, 10), tag: `ramp${d}` });
  // Neither an unconfirmed send nor another domain's history counts towards this domain's ramp.
  seed(db, 1, { day: '2026-12-20', state: 'uncertain', tag: 'unsure' }); seed(db, 1, { day: '2026-12-21', domain: 'old-sender.example.net', tag: 'other' });
  assert.equal((await O.outreachStatus(env, '2026-01-01', now)).first_cap, cap, `${days} sending days`);
  let ok = 0; for (let i = 0; i < 14; i++) ok += (await O.sendOutreach(env, input(i), now)).ok ? 1 : 0;
  assert.equal(ok, cap, `${days} sending days`);
}
// WEEKDAYS in Memphis, across the clock change.
for (const [at, ok] of [['2027-01-15T16:00:00Z', true], ['2027-01-16T16:00:00Z', false], ['2027-01-18T01:00:00Z', false], ['2027-01-16T05:59:00Z', true],
  ['2027-03-13T05:59:00Z', true], ['2027-03-13T06:00:00Z', false], ['2027-03-15T04:59:00Z', false], ['2027-03-15T05:00:00Z', true]]) {
  const { env } = setup(); assert.equal((await O.sendOutreach(env, input(), new Date(at))).ok, ok, at);
}
assert.equal(O.chicagoDay(new Date('2027-03-15T04:59:59Z')), '2027-03-14');
// FOLLOW-UP: one per first email, at least 3 calendar days later, same thread, 15 a day.
{
  const { env, db, google } = setup();
  const mon = new Date('2027-01-11T16:00:00Z'); const days = [mon, new Date('2027-01-12T16:00:00Z'), new Date('2027-01-13T16:00:00Z'), new Date('2027-01-14T16:00:00Z')];
  for (let i = 0; i < 20; i++) assert.equal((await O.sendOutreach(env, input(i), days[Math.floor(i / 5)])).ok, true);
  const follow = (i) => input(i, { in_reply_to: mid(env, i), subject: `Re: ${input(i).subject}` });
  assert.match((await O.sendOutreach(env, follow(0), new Date('2027-01-13T16:00:00Z'))).reason, /three days/);
  const later = new Date('2027-01-18T16:00:00Z');
  assert.equal((await O.sendOutreach(env, { ...follow(0), in_reply_to: '<unknown@x.example>' }, later)).ok, false);
  assert.equal((await O.sendOutreach(env, { ...follow(0), subject: 'Re: something else' }, later)).ok, false);
  assert.equal((await O.sendOutreach(env, { ...follow(0), prospect_id: 'fixture-1' }, later)).ok, false);
  for (let i = 0; i < 15; i++) {
    assert.equal((await O.sendOutreach(env, follow(i), later)).ok, true, `follow-up ${i}`);
    const fu = env.sent[env.sent.length - 1];
    assert.equal(fu.headers['In-Reply-To'], follow(i).in_reply_to); assert.equal(fu.headers.References, follow(i).in_reply_to);
    assert.equal(fu.threadId, `thread${i + 1}`, 'sent into the same Gmail thread');
    assert.match(fu.text, /\n\nPorch & Party 901 · .+ · Don't want these emails\? Reply "remove" and we'll stop\.$/); assert.match(fu.html, /font-size:11px;color:#888;margin-top:24px/);
    assert.equal(fu.headers['List-Unsubscribe'], '<mailto:sequoia@porchandparty901.com?subject=remove>');
    assert.equal((await O.sendOutreach(env, follow(i), later)).ok, false, 'never a second follow-up');
  }
  assert.equal((await O.sendOutreach(env, follow(15), later)).ok, false, 'the 16th follow-up of a day');
  const status = await O.outreachStatus(env, '2026-01-01', later); assert.equal(status.followups_today, 15); assert.equal(status.sent_today, 0);
  assert.equal((await O.sendOutreach(env, input(90), later)).ok, true); // its own quota
  // A new sending domain never continues the old domain's thread.
  db.raw.prepare("UPDATE outreach_messages SET sent_from = 'old-sending-domain.example.org' WHERE prospect_id = ? AND kind = 'first'").run(follow(16).prospect_id);
  const lost = await O.sendOutreach(env, follow(16), new Date('2027-01-19T16:00:00Z'));
  assert.match(lost.reason, /follow-up needs the original thread/); assert.equal(lost.unsent, undefined, 'it would be refused again tomorrow');
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM outreach_messages WHERE kind = 'followup'").get().n, 15);
  assert.ok(google.sends === env.sent.length);
}
// Gmail may rewrite the Message-ID: the one it used is stored and is the one a follow-up answers.
{
  const { env, db, google } = setup(); google.readBack = () => Response.json({ payload: { headers: [{ name: 'Message-ID', value: '<rewritten@mail.gmail.example>' }] } });
  assert.deepEqual(await O.sendOutreach(env, input(), new Date('2027-01-11T16:00:00Z')), { ok: true, message_id: '<rewritten@mail.gmail.example>' });
  assert.equal(db.raw.prepare('SELECT message_id FROM outreach_messages').get().message_id, '<rewritten@mail.gmail.example>');
  google.readBack = null;
  assert.equal((await O.sendOutreach(env, input(0, { in_reply_to: '<rewritten@mail.gmail.example>', subject: `Re: ${input().subject}` }), now)).ok, true);
}
for (const readBack of [() => { throw new Error('lost'); }, () => new Response('no', { status: 500 }), () => Response.json({ payload: { headers: [{ name: 'Message-ID', value: 'junk' }] } })]) {
  const { env, db, google } = setup(); google.readBack = readBack;
  const r = await O.sendOutreach(env, input(), now);
  assert.equal(r.ok, true); assert.match(r.message_id, /^<outreach-/);
  assert.equal(db.raw.prepare('SELECT state FROM outreach_messages').get().state, 'sent', 'the mail went: a failed read-back is not uncertain');
}
// `unsent` is said only when no mail can have left: a caller gives its claim back on that word.
{
  const { env } = setup();
  assert.equal((await O.sendOutreach(env, input(), new Date('2027-01-16T16:00:00Z'))).unsent, true, 'a weekend');
  assert.equal((await O.sendOutreach(env, input(), now)).ok, true);
  assert.equal((await O.sendOutreach(env, input(), now)).unsent, undefined, 'already written to');
  assert.equal((await O.sendOutreach(env, input(6, { subject: '' }), now)).unsent, undefined, 'a line that can never be sent');
  for (let i = 1; i < 5; i++) assert.equal((await O.sendOutreach(env, input(i), now)).ok, true);
  assert.equal((await O.sendOutreach(env, input(5), now)).unsent, true, 'the daily limit, never written to');
}
// OUTAGE, before the send: no sign-in or no mailbox means nothing is reserved and nothing sends.
for (const [name, break_] of [
  ['sign-in times out', (env, g) => { g.token = () => { throw new DOMException('timed out', 'TimeoutError'); }; }],
  ['sign-in refused', (env, g) => { g.token = () => Response.json({ error: 'unauthorized_client' }, { status: 401 }); }],
  ['sign-in without a token', (env, g) => { g.token = () => Response.json({}); }],
  ['no key', (env) => { delete env.GOOGLE_SA_JSON; }],
  ['unreadable key', (env) => { env.GOOGLE_SA_JSON = 'not json'; }],
  ['mailbox list fails', (env, g) => { g.list = () => new Response('no', { status: 500 }); }],
  ['mailbox list unreadable', (env, g) => { g.list = () => Response.json(null); }],
  ['mailbox too full to read', (env, g) => { g.pageSize = 1; for (let i = 0; i < 6; i++) deliver(g, 'x', { from: `s${i}@stranger.example.net` }); }],
  ['a message cannot be read', (env, g) => { deliver(g, 'x'); g.inbox[0].raw = ''; }],
  ['the reply store is down', (env, g) => { seed({ raw: env.DB.raw }, 1); deliver(g, 'Call me?', { from: 'p0@seed.example.com' }); env.OUTREACH_RAW.put = async () => { throw new Error('R2 down'); }; }],
]) {
  const { env, db, google } = setup(); break_(env, google);
  const before = count(db);
  const r = await O.sendOutreach(env, input(), now);
  assert.equal(r.ok, false, name); assert.equal(google.sends, 0, name); assert.equal(count(db), before, `${name}: nothing reserved`);
  assert.match((await O.outreachStatus(env, '2026-01-01', now)).stopped, /mailbox|key/i, name);
}
// A database that cannot answer refuses (503), never an approval.
{
  const { env, google } = setup(); env.DB.prepare = () => { throw new Error('D1 down'); };
  const res = await api(env, 'send', { body: input() }); assert.equal(res.status, 503); assert.equal((await res.json()).ok, false); assert.equal(google.sends, 0);
  assert.equal((await api(env, 'status')).status, 503);
}
// OUTAGE, at the send: unknown is 'uncertain', the slot is held and it is never sent again.
for (const [name, send] of [['lost answer', () => { throw new Error('lost response'); }], ['refused', () => Response.json({ error: 'x' }, { status: 422 })], ['server error', () => new Response('x', { status: 503 })], ['no id', () => Response.json({})]]) {
  const { env, db, google } = setup(); google.send = send;
  const r = await O.sendOutreach(env, input(), now); assert.equal(r.ok, false, name); assert.match(r.reason, /could not be confirmed/, name);
  assert.equal(r.unsent, undefined, name);
  assert.equal(db.raw.prepare('SELECT state FROM outreach_messages').get().state, 'uncertain', name);
  google.send = null;
  assert.equal((await O.sendOutreach(env, input(), now)).ok, false, name);
  assert.equal((await O.sendOutreach(env, input(0, { prospect_id: 'renamed' }), now)).ok, false, name);
  assert.equal(google.sends, 1, `${name}: never resent`);
  assert.equal((await O.outreachStatus(env, '2026-01-01', now)).sent_today, 0);
}
// THE SEASON: one setting, its last day, and jobs dated inside it.
assert.deepEqual(SEASON, { name: 'spring 2027', sendsFrom: '2026-12-30', lastSendDay: '2027-05-15', jobsFrom: '2027-03-15', jobsTo: '2027-06-30', goal: 4 });
assert.equal(O.stopReason('2027-05-15', 0), null); assert.match(O.stopReason('2027-05-16', 0), /spring 2027 outreach season has ended/);
{
  const { env, google } = setup();
  assert.equal((await O.sendOutreach(env, input(), new Date('2027-05-14T20:00:00Z'))).ok, true);
  assert.match((await O.sendOutreach(env, input(1), new Date('2027-05-17T15:00:00Z'))).reason, /season has ended/);
  assert.equal(google.sends, 1);
  assert.match((await O.outreachStatus(env, '2026-01-01', new Date('2027-05-17T15:00:00Z'))).stopped, /season has ended/);
}
// Count payment truth, not a status flag. Draft invoices with real deposits count too.
{
  const { db, env } = setup();
  const booked = async () => (await O.outreachStatus(env, undefined, now)).corporate_booked;
  const dates = ['2027-03-15', '2027-04-01', '2027-06-30', '2027-05-01', '2027-04-02', '2027-04-03', '2027-03-14', '2027-04-04', '2027-07-01', '2026-12-01'];
  for (let n = 0; n < dates.length; n++) {
    db.raw.prepare('INSERT INTO requests (request_key,source,submitted_at,corporate,is_test,answers) VALUES (?,\'site\',?, ?,?,?)').run(`r${n}`, now.toISOString(), n === 4 ? 0 : 1, n === 5 ? 1 : 0, JSON.stringify([{ label: 'Event date', value: dates[n] }]));
    db.raw.prepare("INSERT INTO invoices (id,number,request_key,issue_date,due_date,deposit_due_cents,status) VALUES (?,?,?,?,?,5000,'draft')").run(n + 1, `FIX-${n}`, `r${n}`, '2027-01-02', '2027-01-09');
    db.raw.prepare('INSERT INTO invoice_lines (invoice_id,position,description,qty,unit_cents) VALUES (?,0,\'Fixture\',1,10000)').run(n + 1);
    db.raw.prepare('INSERT INTO payments (invoice_id,amount_cents,received_on,voided_at) VALUES (?,?,?,?)').run(n + 1, n === 7 ? 4999 : 5000, '2027-01-05', n === 3 ? '2027-01-06' : null);
  }
  // Counted: 0, 1, 2 (both edges of the window). Not: voided, personal, test, short deposit, outside it.
  assert.equal(await booked(), 3);
  assert.equal((await O.sendOutreach(env, input(), now)).ok, true);
  db.raw.exec('UPDATE payments SET voided_at = NULL WHERE invoice_id = 4');
  assert.equal(await booked(), 4);
  assert.match((await O.sendOutreach(env, input(1), now)).reason, /Four corporate jobs/);
  db.raw.exec("UPDATE invoices SET status = 'void' WHERE id = 4");
  assert.equal(await booked(), 3);
  db.raw.exec('UPDATE invoices SET deposit_due_cents = 0 WHERE id = 1');
  assert.equal(await booked(), 2);
}
// BLOCKS, do-not-contact and the footer address: all as before.
for (const [address, kind, target] of [
  ['hello@fixture0.example.com', 'suppressed', input().to], ['example.com', 'suppressed', 'new@sub.example.com'],
  ['old@fixture0.example.com', 'taken_over', 'new@fixture0.example.com'], ['old@fixture0.example.com', 'taken_over', 'new@sub.fixture0.example.com']]) {
  const { env, db } = setup(); db.raw.prepare('INSERT INTO outreach_blocks VALUES (?,?,?,?)').run(address, O.domainOf(address), kind, now.toISOString());
  assert.equal((await O.sendOutreach(env, input(0, { to: target }), now)).ok, false); assert.equal(env.sent.length, 0);
}
for (const value of ['["example.com"]', '["Fixture 0"]', '["fixture0.example.com"]', '["fixture-0"]', 'broken', '{}', '[null]']) {
  const { env, db } = setup(); db.raw.prepare("UPDATE settings SET value = ? WHERE key = 'outreach_do_not_contact'").run(value);
  assert.equal((await O.sendOutreach(env, input(), now)).ok, false, value); assert.equal(env.sent.length, 0);
}
{
  const { env, db } = setup(); db.raw.exec("DELETE FROM settings WHERE key = 'outreach_do_not_contact'"); assert.equal((await O.sendOutreach(env, input(), now)).ok, false); assert.equal(env.sent.length, 0);
}
for (const value of [null, '', '   ']) {
  const { env, db } = setup();
  if (value === null) db.raw.exec("DELETE FROM settings WHERE key = 'outreach_mailing_address'"); else db.raw.prepare("UPDATE settings SET value = ? WHERE key = 'outreach_mailing_address'").run(value);
  const r = await O.sendOutreach(env, input(), now); assert.equal(r.ok, false); assert.match(r.reason, /mailing address/);
  assert.equal(env.sent.length, 0); assert.equal(count(db), 0);
}
// DO-NOT-CONTACT: full addresses and domains both block, whatever the capitals and spaces.
const listOf = (db, ...entries) => db.raw.prepare("UPDATE settings SET value = ? WHERE key = 'outreach_do_not_contact'").run(JSON.stringify(entries));
for (const [entry, to] of [
  ['office@proton.me', 'office@proton.me'], [' Office @ Proton.ME\u00a0', 'OFFICE@proton.me '], ['office@gmail.com', 'office@gmail.com'],
  ['Office@Fixture0.example.com', 'office@fixture0.example.com'], [' fixture0 . Example.COM ', 'any@mail.fixture0.example.com'], ['@example.com', 'any@fixture0.example.com'], [' @ fixture0.example.com', 'any@fixture0.example.com'], [' @ Example.COM ', 'any@mail.fixture0.example.com'],
  // "*@host" is the whole domain; a +tag is the same inbox, in either direction; a web address is its domain.
  ['*@fixture0.example.com', 'office@fixture0.example.com'], [' * @ Fixture0.example.com', 'any@mail.fixture0.example.com'],
  ['office@fixture0.example.com', 'office+events@fixture0.example.com'], ['office+events@fixture0.example.com', 'office@fixture0.example.com'],
  ['www.fixture0.example.com', 'office@fixture0.example.com'], ['https://www.fixture0.example.com/contact?a=1,2', 'any@mail.fixture0.example.com'], ['fixture0.example.com/contact', 'office@fixture0.example.com'],
  // Gmail ignores dots and also answers to googlemail.com.
  ['office.desk@gmail.com', 'officedesk@gmail.com'], ['officedesk@gmail.com', 'office.desk@googlemail.com']]) {
  const { env, db } = setup(); listOf(db, entry);
  const r = await O.sendOutreach(env, input(0, { to }), now);
  assert.equal(r.ok, false, entry); assert.equal(r.skip, true, entry); assert.match(r.reason, /do-not-contact/, entry); assert.equal(env.sent.length, 0, entry); assert.equal(count(db), 0, entry);
}
// A listed address never blocks its host, shared or not: everyone else there can still be written to.
{
  const { env, db } = setup(); listOf(db, 'office@proton.me', 'office@gmail.com', 'office@fixture3.example.com');
  for (const [i, to] of ['other@proton.me', 'other@gmail.com', 'other@fixture3.example.com'].entries()) assert.equal((await O.sendOutreach(env, input(i + 1, { to }), now)).ok, true, to);
}
// Only Gmail ignores dots: on another host they are two people.
{
  const { env, db } = setup(); listOf(db, 'office.desk@fixture3.example.com');
  assert.equal((await O.sendOutreach(env, input(0, { to: 'officedesk@fixture3.example.com' }), now)).ok, true);
}
// A company is its own field: commas, "&", suffixes, a note beside the name and another script all
// match the request's company, which is the only place the name appears here.
for (const [listed, company] of [
  ['Acme Catering', 'Acme Catering'], ['Acme Catering opted out', 'Acme Catering'], ['Acme Catering. Opted out', 'acme catering'], ['do not contact Acme Catering', 'Acme Catering'],
  // Punctuation and legal forms aside, and a shorter listed name blocks the longer one.
  ['Acme, Inc.', 'Acme Incorporated'], ['Acme Catering LLC', 'Acme Catering, Inc.'], ['Acme Catering opted out', 'Acme Catering LLC'],
  ['J.P. Morgan', 'JP Morgan Chase'], ['Post Net', 'PostNet LLC'], ["Jack's", 'Jacks Catering'], ['Acme Catering L.L.C.', 'Acme Catering'], ['Jack\u2019s', "Jack's Catering Co."], ['O\u2019Reilly Automotive, Inc.', 'O Reilly'],
  ['Smith, Jones & Baker', 'Smith Jones and Baker'], ['Acme, P.C.', 'Acme'], ['Acme', 'Acme Catering, Incorporated'], ['J.P. Morgan', 'JP Morgan'], ['Caf\u00e9 Roma', 'CAFE ROMA'], ['田中', '田中 株式会社'],
  // One name spaced, joined or abbreviated differently.
  ['AT&T', 'ATT'], ['ATT', 'AT&T Memphis'], ['Coca-Cola', 'CocaCola Bottling'], ['CocaCola Bottling', 'Coca-Cola'], ['Post Net', 'PostNet Memphis'],
  ['Smith & Sons', 'Smith Sons'], ['St. Jude', 'Saint Jude'], ['Saint Jude', "St. Jude Children's"], ['Beale Street Deli', 'Beale St. Deli'], ['Smith Brothers', 'Smith Bros.'], ['Acme Caterers', 'Acme Catering, LLC'], ["Jack's", "Jack's O'Reilly"], ["O'Reilly", 'Reilly'],
  // The name as written still matches: one side joined, either way round.
  ...[['Saint Jude', 'SaintJude'], ['Smith and Sons', 'SmithandSons'], ['Smith Brothers', 'SmithBrothers'], ['Beale Street Deli', 'BealeStreetDeli'], ['Acme Caterers', 'AcmeCaterers']]
    .flatMap(([a, b]) => [[a, b], [b, a]])]) {
  const { env, db } = setup(); listOf(db, { company: listed, note: 'opted out' });
  const r = await O.sendOutreach(env, input(0, { company }), now);
  assert.equal(r.ok, false, listed); assert.equal(r.skip, true, listed); assert.match(r.reason, /do-not-contact/, listed); assert.equal(env.sent.length, 0, listed);
}
// A listed company's domain and email beside it block too.
for (const [row, to] of [[{ company: 'Elsewhere', domain: 'Fixture0.example.com' }, 'any@mail.fixture0.example.com'], [{ company: 'Elsewhere', email: 'Office@Proton.me' }, 'office@proton.me']]) {
  const { env, db } = setup(); listOf(db, row);
  assert.equal((await O.sendOutreach(env, input(0, { to }), now)).skip, true, to); assert.equal(env.sent.length, 0, to);
}
// Other companies are not blocked by a listed one.
{
  const { env, db } = setup(); listOf(db, { company: 'Elsewhere, Inc.' }, { company: 'Smith, Jones & Baker' }, { company: 'Polka Dot Elsewhere' }, { company: 'Fixture 1 Company' }, { company: 'Fix' });
  assert.equal((await O.sendOutreach(env, input(), now)).ok, true);
}
// A request that does not say which company it is cannot be checked, so nothing is sent.
for (const company of [undefined, '', ' !! ', 5, 'x'.repeat(201)]) {
  const { env } = setup();
  const r = await O.sendOutreach(env, input(0, { company }), now);
  assert.equal(r.ok, false, String(company)); assert.match(r.reason, /company/); assert.equal(env.sent.length, 0);
}
// An address listed after the first email gets no follow-up.
{
  const { env, db } = setup(); const first = await O.sendOutreach(env, input(), now); assert.equal(first.ok, true);
  listOf(db, input().to);
  const r = await O.sendOutreach(env, input(0, { in_reply_to: first.message_id, subject: `Re: ${input().subject}` }), new Date(now.getTime() + 6 * 86_400_000));
  assert.match(r.reason, /do-not-contact/); assert.equal(env.sent.length, 1);
}
// An entry that cannot be read is never skipped over: it stops every send, not only that address.
for (const entry of ['Jane <jane@other.example.com>', 'mailto:jane@other.example.com', 'jane@other.example.com, joe@other.example.com', 'jane@other', '@',
  '@fixture0.example.com,other.example.com', '@fixture0.example.com other.example.com', '@fixture0.example.com;other.example.com', 'jane@other.example.com other2.example.com',
  'fixture0.example.com, other.example.com', 'fixture0.example.com;other.example.com', 'https://fixture0', '*jane@other.example.com', '@other..example.com',
  // A domain or an address among other words is not read in full, so it is never a quiet company name.
  'fixture0.example.com - opted out', 'jane at fixture0.example.com', 'fixture0 . example . com - opted out',
  'fixture0.example.com/ opted out', '(fixture0.example.com)', '*.fixture0.example.com', ' Fix ture0 . Example.COM ',
  // An address spelled out, a note beside a name, or nothing that can be matched.
  'jane at fixture0 dot com', 'jane at fixture0 dot co dot uk', 'Elsewhere Catering - opted out', 'Elsewhere Catering- opted out',
  'Elsewhere Catering — opted out', 'Elsewhere Catering (opted out)', 'Elsewhere Catering, opted out', 'Elsewhere, Inc., opted out',
  'Elsewhere: opted out', 'Elsewhere / opted out', '田中', '*',
  // Free text is never read as a company name, with or without punctuation.
  'Acme Catering', 'Acme Catering opted out', 'do not contact Acme', 'Smith, Jones & Baker', 'St. Jude', 'J.P. Morgan', 'jane at acme dot ai', '',
  // Nor is a row whose fields cannot all be read.
  {}, { compnay: 'Acme' }, { company: 'Acme', phone: '1' }, { company: '' }, { company: '!!' }, { company: 5 }, { domain: 'Acme Catering' }, { domain: 'a@acme.com' },
  { email: 'acme.com' }, { company: 'Acme', domain: '' }, { company: 'Acme', note: 1 }, { note: 'opted out' }, 5, null, ['fixture0.example.com']]) {
  const { env, db } = setup(); listOf(db, entry);
  const r = await O.sendOutreach(env, input(), now);
  const label = JSON.stringify(entry);
  assert.equal(r.ok, false, label); assert.equal(r.skip, undefined, label); assert.match(r.reason, /cannot be read \(row 1\)/, label); assert.equal(env.sent.length, 0, label);
}
// The refusal names the row, never the entry's words.
{
  const { env, db } = setup(); listOf(db, { company: 'Elsewhere, Inc.' }, 'Private Person - opted out', { company: 'Third Co' }, 'nobody at private dot com');
  const r = await O.sendOutreach(env, input(), now);
  assert.match(r.reason, /\(row 2, 4\)/); assert.doesNotMatch(r.reason, /private|person/i);
}
// A COMPANY WRITTEN TO IN AN EARLIER SEASON is never written to cold again, whatever the address.
{
  const { env, db, google } = setup();
  seed(db, 1, { day: '2026-11-10', domain: 'porchandparty901.com', tag: 'fixture7' });
  seed(db, 1, { day: '2026-12-29', state: 'uncertain', domain: 'porchandparty901.com', tag: 'fixture8' }); // unsure counts as written
  db.raw.prepare("INSERT INTO outreach_messages (id, prospect_id, email, domain, subject, text, kind, day, at, state, sent_from) VALUES ('g','g','one@gmail.com','gmail.com','s','t','first','2026-11-10','2026-11-10T16:00:00Z','sent','porchandparty901.com')").run();
  for (const to of ['newperson@fixture7.example.com', 'newperson@mail.fixture7.example.com', 'newperson@fixture8.example.com']) {
    const r = await O.sendOutreach(env, input(1, { prospect_id: to, to }), now);
    assert.equal(r.ok, false, to); assert.equal(r.skip, true, to); assert.match(r.reason, /earlier season/, to);
  }
  assert.equal(google.sends, 0);
  assert.equal((await O.sendOutreach(env, input(2, { to: 'two@gmail.com' }), now)).ok, true, 'one gmail user says nothing about another');
  assert.equal((await O.sendOutreach(env, input(3), now)).ok, true, 'a new company');
  assert.equal((await O.sendOutreach(env, input(4, { to: 'second@fixture3.example.com' }), now)).ok, true, 'this season is not an earlier one');
}
// Proton addresses are personal mail, like Gmail: one person there never blocks another.
{
  const { env, db } = setup();
  for (const [i, host] of ['proton.me', 'protonmail.com', 'pm.me'].entries()) {
    db.raw.prepare("INSERT INTO outreach_messages (id, prospect_id, email, domain, subject, text, kind, day, at, state, sent_from) VALUES (?,?,?,?,'s','t','first','2026-11-10','2026-11-10T16:00:00Z','sent','porchandparty901.com')").run(host, host, `one@${host}`, host);
    assert.equal((await O.sendOutreach(env, input(i, { to: `two@${host}` }), now)).ok, true, `one ${host} user says nothing about another`);
  }
}
// THE PAUSE works within a run: 3 bounces among the first few stop the very next send.
{
  const { env, google } = setup();
  for (let i = 0; i < 3; i++) {
    assert.equal((await O.sendOutreach(env, input(i), now)).ok, true, `send ${i + 1}`);
    deliver(google, ...bounce(`hello@fixture${i}.example.com`));
  }
  assert.match((await O.sendOutreach(env, input(3), now)).reason, /bounced/);
  assert.match((await O.sendOutreach(env, input(4), now)).reason, /bounced/);
  assert.equal(google.sends, 3, 'nothing went after the third bounce');
}
// THE PAUSE: 3 bounces in the last 100 first emails, or any complaint; a person lifts it.
{
  const { env, db, google } = setup();
  seed(db, 101); // p0 is the oldest, outside the last 100
  for (const i of [0, 1, 2]) bounced(db, `p${i}@seed.example.com`);
  assert.equal(await O.pauseReason(db, SENDER_DOMAIN), null, '2 of the last 100 is under 3%');
  assert.equal((await O.sendOutreach(env, input(), now)).ok, true);
  db.raw.exec("DELETE FROM outreach_messages WHERE prospect_id = 'fixture-0'");
  bounced(db, 'p3@seed.example.com');
  assert.match(await O.pauseReason(db, SENDER_DOMAIN), /bounced/);
  assert.equal(await O.pauseReason(db, 'second-fixture.example.org'), null, 'another domain is judged on its own mail');
  assert.match((await O.sendOutreach(env, input(1), now)).reason, /bounced/);
  assert.match((await O.outreachStatus(env, '2026-01-01', now)).stopped, /bounced/);
  assert.equal(google.sends, 1);
  const lifted = await api(env, 'pause', { body: { action: 'lift' } }); assert.deepEqual(await lifted.json(), { ok: true });
  assert.equal((await O.sendOutreach(env, input(2), now)).ok, true, 'a person lifted it');
  // Bounces from before the lift are done with; new ones count again.
  seed(db, 10, { at: '2027-01-20T10:00:00.000Z', day: '2027-01-20', tag: 'after' });
  for (let i = 0; i < 3; i++) db.raw.prepare("INSERT INTO outreach_inbound (id, email, kind, at, raw_key) VALUES (?,?,'bounce','2027-01-20T11:00:00.000Z','x')").run(`a${i}`, `p${i}@after.example.com`);
  assert.match(await O.pauseReason(db, SENDER_DOMAIN), /bounced/);
}
{
  const { env, db, google } = setup();
  assert.equal((await api(env, 'pause', { method: 'GET' })).status, 405);
  assert.equal((await (await api(env, 'pause', { body: { action: 'nonsense' } })).json()).ok, false);
  assert.equal((await (await api(env, 'pause', { body: { action: 'complaint', email: 'Angry@fixture9.example.com' } })).json()).ok, true);
  assert.match((await O.sendOutreach(env, input(), now)).reason, /complained/); assert.equal(google.sends, 0);
  assert.equal(db.raw.prepare('SELECT kind FROM outreach_blocks').get().kind, 'suppressed');
  await O.setPause(db, { action: 'lift' }, new Date(now.getTime() + 1000));
  assert.equal((await O.sendOutreach(env, input(), now)).ok, true);
  const route = await mod('functions/api/outreach/pause.js');
  assert.equal((await route.onRequest({ env, request: new Request('https://example.com/api/outreach/pause', { method: 'POST', body: '{"action":"lift"}' }) })).status, 401);
}
// The same when the address we wrote to is at a public mail host: no company domain covers it there.
for (const inbox of ['mailbox', 'reply inbox']) {
  const s = inbox === 'reply inbox' ? inboundSetup() : setup();
  const { env, google } = s; const what = `opt-out from another address in the ${inbox}, public mail host`;
  assert.equal((await O.sendOutreach(env, input(1, { to: 'small.office@gmail.com' }), now)).ok, true);
  const headers = { 'In-Reply-To': mid(env, 0), References: mid(env, 0) };
  if (inbox === 'reply inbox') await incoming(env, 'Please remove me', { from: 'owner.home@yahoo.com', headers });
  else deliver(google, 'Please remove me', { from: 'owner.home@yahoo.com', headers });
  const status = await O.outreachStatus(env, '2026-01-01', now);
  assert.ok(status.suppressed.includes('small.office@gmail.com'), `${what}: the address we wrote to is suppressed`);
  assert.ok(status.suppressed.includes('owner.home@yahoo.com'), what);
  assert.ok(!status.suppressed.includes('gmail.com'), `${what}: never the whole mail host`);
}
// A reply or opt-out from ANOTHER address still ends it for the address we wrote to, through either
// the sending mailbox or the reply inbox; an opt-out ends it for every address at that company.
for (const inbox of ['mailbox', 'reply inbox']) for (const [text, kind] of [['Please remove me', 'opt_out'], ['We would love a quote', 'reply']]) {
  for (const from of ['colleague@fixture0.example.com', 'someone@gmail.com']) {
    const s = inbox === 'reply inbox' ? inboundSetup() : setup();
    const { env, db, google } = s; const what = `${kind} from ${from} in the ${inbox}`;
    assert.equal((await O.sendOutreach(env, input(), now)).ok, true);
    assert.equal((await O.sendOutreach(env, input(1, { prospect_id: 'second-person', to: 'events@fixture0.example.com' }), now)).ok, true);
    // `from` answers the FIRST message only.
    const headers = { 'In-Reply-To': mid(env, 0), References: mid(env, 0) };
    if (inbox === 'reply inbox') await incoming(env, text, { from, headers });
    else deliver(google, text, { from, headers });
    const status = await O.outreachStatus(env, '2026-01-01', now);
    assert.equal(db.raw.prepare('SELECT kind FROM outreach_inbound').get().kind, kind, what);
    const list = kind === 'opt_out' ? status.suppressed : status.taken_over;
    assert.ok(list.includes('hello@fixture0.example.com'), `${what}: the address we wrote to is blocked`);
    assert.ok(list.includes(from), `${what}: so is the address that wrote`);
    if (kind === 'opt_out') assert.ok(list.includes('events@fixture0.example.com') && list.includes('fixture0.example.com'), `${what}: every address written to at that company, and the company`);
    assert.ok(!list.includes('gmail.com'), what);
    const again = await O.sendOutreach(env, input(2, { to: 'third@fixture0.example.com' }), now);
    assert.match(again.reason, /suppressed|taken over/, `${what}: nobody else at the company is written to`);
    assert.equal(google.sends, 2, what);
  }
}
// THE SENDING MAILBOX is read before anything sends.
{
  const { env, db, google, bucket } = setup();
  const first = new Date('2027-01-11T16:00:00Z');
  for (let i = 0; i < 3; i++) assert.equal((await O.sendOutreach(env, input(i), first)).ok, true);
  const follow = (i) => input(i, { in_reply_to: mid(env, i), subject: `Re: ${input(i).subject}` });
  // A reply from a client that ignored Reply-To: the company is taken over and never followed up.
  deliver(google, 'Yes please, what dates are open?\n\nOn Mon someone wrote:\n> fixture', { from: 'hello@fixture0.example.com' });
  deliver(google, ...bounce('hello@fixture1.example.com'));
  deliver(google, 'No thanks', { from: 'hello@fixture2.example.com' });
  // Mail that has nothing to do with the campaign is never kept.
  const stray = deliver(google, 'Your invoice is ready', { from: 'billing@vendor.example.net', subject: 'Invoice' });
  deliver(google, ...bounce('someone-else@vendor.example.net'));
  for (const i of [0, 1, 2]) assert.match((await O.sendOutreach(env, follow(i), now)).reason, /suppressed or the owner has taken over/, `follow-up ${i}`);
  assert.equal(google.sends, 3);
  const inbound = db.raw.prepare('SELECT id, email, kind, raw_key FROM outreach_inbound ORDER BY email').all();
  assert.deepEqual(inbound.map((r) => [r.email, r.kind]), [['hello@fixture0.example.com', 'reply'], ['hello@fixture1.example.com', 'bounce'], ['hello@fixture2.example.com', 'opt_out']]);
  assert.ok(inbound.every((r) => r.id.startsWith('gmail-') && bucket.has(r.raw_key)));
  assert.equal(bucket.size, 3, 'unrelated mail is not stored');
  assert.match(google.lastQuery, /^-from:me after:\d+$/);
  const reads = google.reads.length;
  await O.outreachStatus(env, '2026-01-01', now);
  assert.equal(google.reads.length, reads, 'nothing is read twice, the unrelated mail included');
  assert.ok(!google.reads.slice(reads).includes(stray));
  assert.equal(Number(db.raw.prepare("SELECT value FROM settings WHERE key = 'outreach_mailbox_cursor'").get().value), Math.floor(now.getTime() / 1000) - 86400);
  await O.outreachStatus(env, '2026-01-01', now);
  assert.equal(google.lastQuery, `-from:me after:${Math.floor(now.getTime() / 1000) - 86400}`);
  const list = await (await api(env, 'replies', { query: '?since=2027-01-01' })).json();
  assert.equal(list.replies.length, 1); assert.equal(list.replies[0].text, 'Yes please, what dates are open?');
  assert.equal(list.replies[0].auth, 'pass', "Google's verdict is read for mailbox mail");
  assert.equal(list.replies[0].forward_handed_at, null); assert.equal(list.mailbox_unchecked, undefined);
  google.list = () => new Response('no', { status: 500 });
  const down = await (await api(env, 'replies', { query: '?since=2027-01-01' })).json();
  assert.equal(down.replies.length, 1); assert.match(down.mailbox_unchecked, /could not be opened/);
}
// Who a mailbox message is about: the contacted person, their company, or the thread. Never a
// stranger who only shares a public mail provider.
{
  const { env, db, google } = setup();
  assert.equal((await O.sendOutreach(env, input(0, { to: 'owner-one@gmail.com' }), now)).ok, true);
  assert.equal((await O.sendOutreach(env, input(1), now)).ok, true);
  deliver(google, 'Hello there', { from: 'stranger@gmail.com', subject: 'hi' });
  deliver(google, 'Can you quote us?', { from: 'colleague@fixture1.example.com', subject: 'party' });
  deliver(google, 'Forwarded this, can you quote?', { from: 'assistant@elsewhere.example.net', subject: 'Re: x', headers: { 'In-Reply-To': mid(env, 0) } });
  await O.outreachStatus(env, '2026-01-01', now);
  assert.deepEqual(db.raw.prepare('SELECT email FROM outreach_inbound ORDER BY email').all().map((r) => r.email), ['assistant@elsewhere.example.net', 'colleague@fixture1.example.com']);
}
// A public mail host is not a company: one person's reply holds them and the address we wrote
// to, and another person at that host can still be written to.
{
  const { env, google } = setup();
  assert.equal((await O.sendOutreach(env, input(0, { to: 'small.office@gmail.com' }), now)).ok, true);
  deliver(google, 'Yes, tell us more', { from: 'jane@gmail.com', headers: { 'In-Reply-To': mid(env, 0), References: mid(env, 0) } });
  // The same inbox written another way is the same opt-out.
  for (const [n, to] of [[1, 'jane@gmail.com'], [2, 'small.office@gmail.com'], [4, 'jane+events@gmail.com'], [5, 'smalloffice@googlemail.com']]) {
    assert.match((await O.sendOutreach(env, input(n, { to }), now)).reason, /suppressed or the owner has taken over/, to);
  }
  const other = await O.sendOutreach(env, input(3, { to: 'another.person@gmail.com' }), now);
  assert.equal(other.ok, true, other.reason);
}
// The reservation itself still refuses a public-host address blocked after the first check read.
{
  const { env, db, google } = setup(); const real = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    if (sql.startsWith('INSERT INTO outreach_messages')) db.raw.prepare('INSERT INTO outreach_blocks VALUES (?,?,?,?)').run('late@gmail.com', 'gmail.com', 'suppressed', now.toISOString());
    return real(sql);
  };
  assert.equal((await O.sendOutreach(env, input(0, { to: 'late@gmail.com' }), now)).ok, false);
  assert.equal(google.sends, 0);
}
// A complaint report pauses; a "still trying" notice does not suppress.
{
  const { env, db, google } = setup();
  assert.equal((await O.sendOutreach(env, input(), now)).ok, true);
  deliver(google, ...bounce('hello@fixture0.example.com', 'delayed'));
  await O.outreachStatus(env, '2026-01-01', now);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM outreach_blocks').get().n, 0); assert.equal(db.raw.prepare('SELECT kind FROM outreach_inbound').get().kind, 'ooo');
  deliver(google, '', { mime: 'From: fbl@provider.example.net\r\nTo: hello@partyandporch.com\r\nContent-Type: multipart/report; report-type=feedback-report; boundary="b"\r\n\r\n--b\r\nContent-Type: message/feedback-report\r\n\r\nFeedback-Type: abuse\r\nOriginal-Rcpt-To: hello@fixture0.example.com\r\n--b--\r\n' });
  assert.match((await O.sendOutreach(env, input(5), now)).reason, /complained/);
  assert.equal(db.raw.prepare('SELECT address FROM outreach_blocks').get().address, input().to);
}
// More new mail than one check reads: nothing sends until it has all been read.
{
  const { env, db, google } = setup();
  seed(db, 1, { tag: 'old' });
  for (let i = 0; i < 20; i++) deliver(google, 'Thanks', { from: `s${i}@stranger.example.net` });
  deliver(google, ...bounce('p0@old.example.com'));
  assert.match((await O.sendOutreach(env, input(), now)).reason, /still being read/); assert.equal(google.sends, 0);
  assert.equal((await O.sendOutreach(env, input(), now)).ok, true);
  assert.equal(db.raw.prepare('SELECT kind FROM outreach_inbound').get().kind, 'bounce', 'the newest one was reached');
}
// Inbound tests exercise the actual Worker email() entry point, MIME parser and original forward.
async function incoming(env, text, { headers = {}, from = 'reply@fictional.example.com', subject = 'Re: spring party', mime = null, failForward = false } = {}) {
  const raw = mime || `From: ${from}\r\nTo: ${O.OUTREACH_FROM}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n${Object.entries(headers).map(([k,v]) => `${k}: ${v}\r\n`).join('')}\r\n${text}`;
  const forwards = [];
  const message = { from, to: O.OUTREACH_FROM, headers: new Headers({ subject, 'content-type': 'text/plain', ...headers }), raw: new Blob([raw]).stream(), forward: async (...args) => { forwards.push(args); if (failForward) throw new Error('temporary failure'); } };
  await worker.email(message, env);
  return { raw, forwards };
}
function inboundSetup() {
  const s = setup(); s.env.PNP_OUTREACH_OWNER = 'owner@example.net'; return { ...s, raw: s.bucket };
}
for (const [text, opts, kind] of [
  ['No thanks',{},'opt_out'], ['Not interested.',{},'opt_out'], ['Remove me',{},'opt_out'], ['unsubscribe',{},'opt_out'],
  ['remove',{},'opt_out'], ['Remove.',{},'opt_out'], ['STOP',{},'opt_out'], ['Please stop emailing me',{},'opt_out'], ['',{ subject:'remove' },'opt_out'],
  ['Sounds lovely, what dates are open\n> Don\'t want these emails? Reply "remove" and we\'ll stop.',{},'reply'],
  ['Can you remove the old tree and put up a new one?',{},'reply'], ['Stop by Tuesday and we can talk',{},'reply'], ['',{},'reply'],
  ['Thanks for your email',{ headers: { 'Auto-Submitted':'auto-replied' } },'ooo'], ['Away',{ headers:{ 'X-Autoreply':'yes' } },'ooo'],
  ['Out of office',{},'ooo'], ['I am out of office until Monday.',{},'ooo'], ['I will return soon',{ subject:'Out of office: leave' },'ooo'],
  ['How much would a lobby tree cost?',{},'reply'], ['Yes, interested',{},'reply'], ['Hmm',{},'reply'],
  ['No thanks, but can you quote our other office?',{},'reply'], ['Can you help?\nUnsubscribe',{},'reply'],
  ['Sounds good\n> no thanks',{},'reply'], ['How much?\nOn Friday someone wrote:\nUnsubscribe',{},'reply'],
  ['I am not out of office. Could you send a quote?',{},'reply'], ['Can you help?',{headers:{'Auto-Submitted':'auto-replied'}},'reply'], ['Please send me a quote',{headers:{'Auto-Submitted':'auto-replied'}},'reply'],
]) {
  const { env, db, raw } = inboundSetup(); const result = await incoming(env,text,opts);
  const row = db.raw.prepare('SELECT * FROM outreach_inbound').get(); assert.equal(row.kind,kind,text);
  assert.equal(raw.size,1); assert.equal(new TextDecoder().decode([...raw.values()][0]),result.raw);
  assert.deepEqual(result.forwards, kind === 'reply' ? [[env.PNP_OUTREACH_OWNER]] : [], text);
  const block = db.raw.prepare('SELECT * FROM outreach_blocks').get();
  assert.equal(block?.kind, kind === 'reply' ? 'taken_over' : kind === 'opt_out' ? 'suppressed' : undefined);
  if (kind === 'reply') assert.ok(row.forwarded_at); else assert.equal(row.forwarded_at,null);
}
{
  const { env,db } = inboundSetup(); await O.sendOutreach(env,input(),now);
  await incoming(env, 'Final-Recipient: rfc822; hello@fixture0.example.com\r\nAction: failed\r\nStatus: 5.1.1', { from:'mailer-daemon@example.net', headers:{'content-type':'multipart/report; report-type=delivery-status'} });
  assert.equal(db.raw.prepare('SELECT kind FROM outreach_inbound').get().kind,'bounce');
  assert.equal(db.raw.prepare('SELECT address FROM outreach_blocks').get().address,input().to);
  const status = await O.outreachStatus(env,'2026-10-30',new Date()); assert.deepEqual(status.suppressed,[input().to]); assert.equal(status.replies.length,1);
  assert.equal((await O.outreachStatus(env,'9999-01-01',now)).replies.length,0);
}
{
  const { env,db } = inboundSetup();
  const r = await incoming(env,'Final-Recipient: rfc822; stranger@example.com',{ headers:{'content-type':'multipart/report; report-type=delivery-status'} });
  assert.equal(r.forwards.length,1); assert.equal(db.raw.prepare('SELECT kind FROM outreach_inbound').get().kind,'reply');
}
{
  const { env,db } = inboundSetup();
  await incoming(env,'', { mime:'From: reply@fictional.example.com\r\nContent-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\nTm8gdGhhbmtz' });
  assert.equal(db.raw.prepare('SELECT kind FROM outreach_inbound').get().kind,'opt_out');
}
{
  const { env,db } = inboundSetup();
  await assert.rejects(incoming(env,'What is your price?',{failForward:true}));
  assert.equal(db.raw.prepare('SELECT kind FROM outreach_blocks').get().kind,'taken_over');
  assert.equal(db.raw.prepare('SELECT forwarded_at FROM outreach_inbound').get().forwarded_at,null);
  assert.equal((await O.sendOutreach(env,input(1,{to:'another@fictional.example.com'}),now)).ok,false);
}
{
  const { env } = inboundSetup(); let forwarded = 0; env.OUTREACH_RAW.put = async () => { throw new Error('archive unavailable'); };
  await assert.rejects(worker.email({from:'x@example.com',to:O.OUTREACH_FROM,raw:new Blob(['hello']).stream(),forward:async () => {forwarded++;}},env)); assert.equal(forwarded,1);
}
// Owner forward address missing (Worker secret): rejected back to the sender, never filed.
{
  const { env, db } = inboundSetup(); delete env.PNP_OUTREACH_OWNER; let rejected = '';
  await assert.rejects(worker.email({ from:'x@example.com', to:O.OUTREACH_FROM, headers:new Headers(), raw:new Blob(['hi']).stream(), forward:async () => {}, setReject:(r) => { rejected = r; } }, env));
  assert.ok(rejected); assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM outreach_inbound').get().n, 0);
}
// pnp-mailer never sends outreach and never allows the sequoia@ sender (contract: Gmail only).
{
  const toml = fs.readFileSync(`${ROOT}/workers/pnp-mailer/wrangler.toml`,'utf8'); const src = fs.readFileSync(`${ROOT}/workers/pnp-mailer/src/index.js`,'utf8');
  assert.ok(!toml.includes('sequoia@') && !/['"]\/outreach['"]|PNP_OUTREACH_FROM|EMAIL\.send\([^)]*sequoia/.test(src), 'pnp-mailer must not send outreach');
  assert.match(toml, /binding = "OUTREACH_RAW"/);
  assert.match(fs.readFileSync(`${ROOT}/package.json`,'utf8'), /"mailer:deploy": "cd workers\/pnp-mailer && npx wrangler@[0-9.]+ deploy"/);
}
// Actual form POST -> corporate storage -> admin card -> owner feed. Home stays untagged.
{
  const s = await session(); const F = await mod('functions/_lib/request-form.mjs');
  const offers = JSON.parse(fs.readFileSync(`${ROOT}/data/offers/services.json`));
  const html = F.renderForm({offers,table:s.PRICE_TABLE,values:{audience:'corporate'}});
  assert.match(html,/<legend>Who is this for\?<\/legend>/);assert.match(html,/value="corporate" checked/);assert.match(html,/>Me \(Personal\)</);assert.match(html,/>Business</);assert.doesNotMatch(html,/name="audience" value="(?!home\b|corporate\b)/);
  const day = new Date(Date.now()+10*86400000).toISOString().slice(0,10);
  const fields = {name:'Avery Example',email:'avery@example.com',phone:'202-555-0100',service:'party',party_event:'Birthday',party_where:'Home',party_takedown:'not_sure',event_date:day,location:'Fictional office',audience:'corporate'};
  const made = await s.siteRequest(fields); assert.equal(made.status,303,made.text);assert.equal(made.row.corporate,1);
  const R = await mod('functions/_lib/requests.mjs'); assert.equal(R.fromRow(made.row).corporate,true);
  const page = await s.get('/admin/');assert.match(page.text,/data-corporate>Business<\/p>/);
  const { buildOwnerFeed } = await mod('functions/_lib/owner-feed.mjs');
  const feed = await buildOwnerFeed(s.env,'day');assert.ok(feed.items.some((it) => it.detail.includes('Business')));
  const home = await s.siteRequest({...fields,email:'home@example.com',audience:'home'});assert.equal(home.status,303,home.text);assert.equal(home.row.corporate,0);
  assert.equal(F.validateSubmission({...fields,audience:'invalid'},{offers,table:s.PRICE_TABLE,today:day}).errors.audience,'Please pick Me (Personal) or Business.');
}
// Signatures change, body text/logo stay. Stored sent invoices are never updated.
{
  const M = await mod('functions/_lib/messages.mjs'); const E = await mod('functions/_lib/email.mjs'); const Q = await mod('functions/_lib/quick-texts.mjs'); const T = await mod('functions/_lib/card-told.mjs');
  const msg = M.render('requestReceived',{name:'Avery Example',services:['party'],rentals:null,pay:{}});
  assert.match(msg.text,/— Valerie, Porch & Party 901$/);assert.match(msg.html,/Porch &amp; Party 901, Memphis/);assert.match(msg.html,/>Porch &amp; Party<\/td>/);
  assert.equal(Q.SIGN_OFF,'— Valerie at Porch & Party 901');assert.equal(T.QUESTIONS_SIGN_OFF,'— Valerie, Porch & Party 901');
  const invoice = {id:1,number:'FIXTURE',customer_name:'Avery Example',issue_date:'2026-10-30',due_date:'2026-11-01',deposit_due_cents:5000};
  const rendered = E.renderInvoiceEmail({invoice,lines:[{description:'Fixture',qty:1,unit_cents:10000}],settings:{business_name:'Porch & Party'},contact:{}});
  assert.match(rendered.text,/Porch & Party 901 - Memphis/);assert.match(rendered.html,/Porch &amp; Party 901 &middot;/);assert.match(rendered.html,/Thank you for booking with Porch &amp; Party\./);
  const {db,env} = setup();db.raw.prepare("INSERT INTO invoices (number,issue_date,due_date) VALUES ('SENT','2026-10-30','2026-11-01')").run();
  db.raw.prepare("INSERT INTO invoice_sent_copies (invoice_id,sent_at,to_email,subject,r2_prefix) VALUES (1,'2026-10-30','fixture@example.com','Fixture','sent-invoices/1/old')").run();
  const before = db.raw.prepare('SELECT * FROM invoice_sent_copies').get();
  await O.outreachStatus(env,undefined,now); assert.deepEqual(db.raw.prepare('SELECT * FROM invoice_sent_copies').get(),before);
}
// GET /api/outreach/replies (owner, 28 Nov 2026): every stored reply with its words, read-only, for
// Boss OS's Decide list. Real path: the Worker's email() files it, then the Pages route reads the copy.
{
  const CF_PASS = 'mx.cloudflare.net; dkim=pass header.d=fictional.example.com header.s=s1; dmarc=pass header.from=fictional.example.com policy.dmarc=quarantine; spf=pass';
  const CF_FAIL = 'mx.cloudflare.net; dkim=fail header.d=fictional.example.com; dmarc=fail header.from=fictional.example.com policy.dmarc=reject; spf=fail';
  const replySetup = inboundSetup;
  const list = async (env, query = '?since=2026-01-01') => { const r = await api(env, 'replies', { query }); assert.equal(r.status, 200); assert.equal(r.headers.get('Cache-Control'), 'no-store'); return r.json(); };
  {
    const { env, db } = replySetup();
    await incoming(env, 'Yes please, what dates are open in December?\n\nOn Mon someone wrote:\n> Christmas decor for Fixture', { headers: { 'Authentication-Results': CF_PASS, 'Message-ID': '<reply-1@fictional.example.com>' }, subject: 'Re: Christmas decor for Fixture 0?' });
    await incoming(env, 'No thanks', { from: 'other@fictional.example.com' });
    await incoming(env, 'Away', { from: 'away@fictional.example.com', headers: { 'X-Autoreply': 'yes' } });
    const before = JSON.stringify([db.raw.prepare('SELECT * FROM outreach_inbound ORDER BY id').all(), db.raw.prepare('SELECT * FROM outreach_blocks ORDER BY address').all()]);
    const got = await list(env);
    assert.equal(got.rows, 1); assert.equal(got.replies.length, 1, 'only real replies, never opt-outs or out-of-office');
    const [r] = got.replies;
    assert.equal(r.text, 'Yes please, what dates are open in December?', 'their new words only, never the quoted campaign');
    assert.equal(r.subject, 'Re: Christmas decor for Fixture 0?'); assert.equal(r.email, 'reply@fictional.example.com');
    assert.equal(r.message_id, '<reply-1@fictional.example.com>'); assert.equal(r.auth, 'pass'); assert.ok(r.forward_handed_at); assert.equal(r.unread, undefined);
    assert.equal(JSON.stringify([db.raw.prepare('SELECT * FROM outreach_inbound ORDER BY id').all(), db.raw.prepare('SELECT * FROM outreach_blocks ORDER BY address').all()]), before, 'reading replies changes no row');
    assert.equal((await list(env, '?since=9999-01-01')).replies.length, 0);
    assert.equal((await api(env, 'replies', { query: '?since=2026-13-01' })).status, 400);
  }
  // A forged verdict below Cloudflare's own is never read; no Cloudflare verdict is "unknown".
  {
    const { env } = replySetup();
    const mime = `Authentication-Results: ${CF_FAIL}\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=fictional.example.com\r\nFrom: reply@fictional.example.com\r\nSubject: Re: decor\r\nContent-Type: text/plain\r\n\r\nPlease call me about a quote`;
    await incoming(env, '', { mime });
    await incoming(env, '', { mime: 'Authentication-Results: evil.example; dmarc=pass\r\nFrom: reply@fictional.example.com\r\nSubject: Re: decor\r\nContent-Type: text/plain\r\n\r\nCan you quote?' });
    assert.deepEqual(Object.fromEntries((await list(env)).replies.map((r) => [r.text, r.auth])), { 'Please call me about a quote': 'fail', 'Can you quote?': 'unknown' });
  }
  assert.equal(I.senderAuth('Authentication-Results: mx.cloudflare.net; dkim=pass header.d=sub.fictional.example.com; dmarc=none header.from=fictional.example.com\r\n\r\nx', 'a@fictional.example.com'), 'pass');
  assert.equal(I.senderAuth('Authentication-Results: mx.cloudflare.net; dkim=pass header.d=mailer-host.example.net; dmarc=none header.from=fictional.example.com\r\n\r\nx', 'a@fictional.example.com'), 'fail');
  assert.equal(I.senderAuth('Authentication-Results: mx.cloudflare.net;\r\n\tdkim=pass header.d=other.example.net;\r\n\tdmarc=fail (policy not aligned) header.from=fictional.example.com policy.dmarc=none\r\n\r\nx', 'a@fictional.example.com'), 'fail');
  assert.equal(I.senderAuth('Authentication-Results: mx.cloudflare.net;\r\n\tdmarc=pass header.from=fictional.example.com\r\n\r\nx', 'a@fictional.example.com'), 'pass', 'a folded header is read whole');
  // A missing or unreadable stored copy is still returned, never dropped.
  {
    const { env, raw } = replySetup();
    await incoming(env, 'What is your price?'); await incoming(env, 'Can you do our lobby?', { from: 'two@fictional.example.com' });
    const [first] = [...raw.keys()]; raw.delete(first);
    const got = await list(env);
    assert.equal(got.replies.length, 2); assert.equal(got.replies.filter((r) => r.text === null && r.unread).length, 1);
    env.OUTREACH_RAW.get = async () => { throw new Error('storage outage'); };
    const down = await list(env); assert.equal(down.replies.length, 2); assert.ok(down.replies.every((r) => r.text === null && r.unread && r.auth === 'unknown'));
  }
  // The Pages route reads the same private bucket the Worker writes, and never anything but a stored reply.
  const bucketOf = (toml, binding) => new RegExp(`binding = "${binding}"\\s*\\nbucket_name = "([^"]+)"`).exec(toml)?.[1];
  assert.equal(bucketOf(fs.readFileSync(`${ROOT}/wrangler.toml`,'utf8'), 'OUTREACH_RAW'), bucketOf(fs.readFileSync(`${ROOT}/workers/pnp-mailer/wrangler.toml`,'utf8'), 'OUTREACH_RAW'));
  {
    const { env, db, raw } = replySetup(); await incoming(env, 'Can you quote?');
    const asked = []; const get = env.OUTREACH_RAW.get; env.OUTREACH_RAW.get = async (k) => { asked.push(k); return get(k); };
    db.raw.prepare("UPDATE outreach_inbound SET raw_key = 'ids/request-photo.jpg'").run();
    const got = await list(env); assert.equal(got.replies.length, 1); assert.equal(got.replies[0].text, null); assert.deepEqual(asked, [], 'an ID photo key is never read');
    assert.equal(raw.size, 1);
  }
}
// Resend's rules forbid cold outreach: nothing in the outreach path may call it or read its key.
for (const file of ['outreach.mjs', 'outreach-gmail.mjs', 'outreach-inbound.mjs', 'outreach-season.mjs']) {
  assert.ok(!/api\.resend\.com|RESEND_/.test(fs.readFileSync(`${ROOT}/functions/_lib/${file}`, 'utf8')), `${file} must not use Resend`);
}
assert.ok(!fs.readFileSync(`${ROOT}/functions/_lib/outreach.mjs`, 'utf8').includes(ADDRESS));
console.log('validate_corporate_outreach: OK (auth, refused senders, Gmail send with footer and List-Unsubscribe, ramp, weekdays, season, payment gate, suppression, takeover, do-not-contact, one threaded follow-up, pause and lift, sending mailbox, sign-in and send outages, MIME classes, original forwarding, form storage, owner labels, signatures, stored replies)');
