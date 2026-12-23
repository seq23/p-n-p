// Send a copy (22 Dec 2026, "making sure we can send copies of invoices easily and quickly when the
// customer lost their oringial email"): the real router and guard over a fresh local database, with a
// fake mailer. Made-up people only.
import { session } from './lib/admin_scenario.mjs';
import { mod } from './lib/admin_harness.mjs';

const s = await session();
const { env } = s;
const A = await mod('functions/_lib/admin.mjs');
const U = await mod('functions/_lib/util.mjs');
let checks = 0;
const fails = [];
const must = (ok, what) => { checks += 1; if (!ok) fails.push(what); };

await U.putSetting(s.db, 'qr_png', 'iVBORw0KGgo=');
await U.putSetting(s.db, 'qr_type', 'image/png');

async function invoice(name, email, phone, { send = true, pay = '' } = {}) {
  const res = await s.post('/admin/invoices', {
    customer_name: name, customer_email: email, customer_phone: phone, issue_date: '2026-10-18', due_date: '2026-10-22',
    pay_plan: 'half', deposit: '', notes: '', go: 'save',
    line_desc: ['Porch refresh'], line_qty: ['1'], line_price: ['260.00'], line_note: [''], line_refundable: ['0'],
  });
  const id = Number((res.location.match(/\/admin\/invoices\/(\d+)/) || [])[1]);
  if (!id) throw new Error(`could not create an invoice: ${res.status} ${res.location}`);
  if (send) await s.post(`/admin/invoices/${id}/send`, { confirm: 'yes' });
  if (send && !email) await s.post(`/admin/invoices/${id}/status`, { action: 'texted', confirm: 'yes' });
  if (pay) await s.post(`/admin/invoices/${id}/status`, { action: pay, confirm: 'yes' });
  return { ...(await s.one('SELECT * FROM invoices WHERE id = ?1', id)), id };
}
const decode = (h) => String(h).replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const confirmKey = (html) => (html.match(/name="key" value="([^"]+)"/) || [])[1] || '';
// The two taps a person makes: pick the address, then "Yes, send it".
async function sendCopy(id, to) {
  const ask = await s.post(`/admin/invoices/${id}/copy`, { to });
  const key = confirmKey(ask.text);
  const res = await s.post(`/admin/invoices/${id}/copy`, { to, confirm: 'yes', key });
  return { ask, key, res };
}
const said = (res) => decodeURIComponent((res.location.split(/[?&][me]=/)[1] || ''));
// Every table but the two logs, row for row.
async function snapshot() {
  const tables = await s.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('invoice_copy_sends', 'invoice_sent_copies') ORDER BY name");
  const out = {};
  for (const t of tables) out[t.name] = JSON.stringify(await s.all(`SELECT * FROM "${t.name}"`));
  return out;
}
const changed = (a, b) => Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]);
const count = async (sql, ...args) => (await s.one(sql, ...args)).n;

const unpaid = await invoice('Testa Unpaid', 'unpaid@example.com', '(901) 555-0101');
const part = await invoice('Testa Partpaid', 'part@example.com', '(901) 555-0102', { pay: 'deposit_paid' });
const paid = await invoice('Testa Fullpaid', 'full@example.com', '(901) 555-0103', { pay: 'paid' });
const nomail = await invoice('Testa Nomail', '', '(901) 555-0104');
const draft = await invoice('Testa Draft', 'draft@example.com', '(901) 555-0105', { send: false });
const voided = await invoice('Testa Voided', 'void@example.com', '(901) 555-0106');
await s.post(`/admin/invoices/${voided.id}/status`, { action: 'void', confirm: 'yes' });
must(unpaid.status === 'sent' && part.status === 'deposit_paid' && paid.status === 'paid' && draft.status === 'draft', `fixtures: ${[unpaid, part, paid, draft].map((i) => i.status)}`);
must((await s.one('SELECT status FROM invoices WHERE id = ?1', voided.id)).status === 'void', 'fixtures: void');
// An old send, so a moved sent_at would show.
await s.db.prepare("UPDATE invoices SET sent_at = '2025-01-02 15:00:00', issue_date = '2025-01-02'").run();

// ---- 1. Where the action is ------------------------------------------------------------------
{
  const view = (await s.get(`/admin/invoices/${unpaid.id}`)).text;
  must(view.includes(`href="/admin/invoices/${unpaid.id}/copy"`) && view.includes('>Send a copy</a>'), 'sent invoice page has no Send a copy');
  must(!/>Resend</.test(view), 'the old Resend button is still on the invoice page');
  must(view.includes(`data-log="/admin/invoices/${unpaid.id}/copy"`), 'the invoice page text button does not log a copy');
  const d = (await s.get(`/admin/invoices/${draft.id}`)).text;
  must(!d.includes(`/admin/invoices/${draft.id}/copy`), 'a draft invoice page offers a copy');
  const page = (await s.get(`/admin/invoices/${unpaid.id}/copy`)).text;
  must(page.includes('Email it to unpaid@example.com') && page.includes('name="to" type="email"') && page.includes('data-share-pdf'), 'copy page is missing one of the three ways');
  must(page.includes(`data-log="/admin/invoices/${unpaid.id}/copy"`), 'copy page text button does not log');
  must(page.includes('data-steps="invoiceCopy"') && !page.includes('use the Payment box'), 'copy page shows the invoice screen steps');
  must(!view.includes('last sent'), 'the invoice page says "last sent" though a copy leaves that date alone');
}

// ---- 2. Unpaid, part paid, paid in full: confirm, then subject, amounts, recipient ------------
const owedWords = {};
for (const [inv, want, not] of [
  [unpaid, ['$260 due'], ['received', 'Paid in full']],
  [part, ['$130 due', '$130 received'], ['Paid in full']],
  [paid, ['Paid in full ✓', '$260 received'], ['$130 due', '$260 due']],
]) {
  const before = await snapshot();
  const n = env.sent.length;
  const ask = await s.post(`/admin/invoices/${inv.id}/copy`, { to: inv.customer_email });
  must(ask.status === 200 && ask.text.includes('data-copy-confirm') && ask.text.includes(`data-copy-to>${inv.customer_email}<`), `${inv.number}: no confirm screen with the exact address`);
  must(env.sent.length === n, `${inv.number}: sent before "Yes, send it"`);
  const res = await s.post(`/admin/invoices/${inv.id}/copy`, { to: inv.customer_email, confirm: 'yes', key: confirmKey(ask.text) });
  must(res.status === 303 && said(res) === `Copy sent ✓ to ${inv.customer_email}`, `${inv.number}: answer was ${res.status} ${said(res)}`);
  must(env.sent.length === n + 1, `${inv.number}: ${env.sent.length - n} emails`);
  // The answer must be seen without scrolling past a growing list of copies.
  const after = (await s.get(res.location)).text;
  must(after.indexOf('notice ok') > 0 && after.indexOf('notice ok') < after.indexOf('data-sent-copies'), `${inv.number}: "Copy sent" sits below the sent list`);
  const m = env.sent[env.sent.length - 1] || {};
  owedWords[inv.id] = want;
  must(m.to === inv.customer_email, `${inv.number}: went to ${m.to}`);
  must(m.subject === `Copy of your invoice ${inv.number}`, `${inv.number}: subject "${m.subject}"`);
  for (const [kind, body] of [['html', decode(m.html)], ['text', String(m.text)]]) {
    must(body.includes('Here is a copy of your invoice'), `${inv.number} ${kind}: does not say it is a copy`);
    for (const w of want) must(body.includes(w), `${inv.number} ${kind}: missing "${w}"`);
    for (const w of not) must(!body.includes(w), `${inv.number} ${kind}: wrongly says "${w}"`);
  }
  must(String(m.text).includes('Porch refresh') && decode(m.html).includes('Porch refresh'), `${inv.number}: the invoice lines are not in the email`);
  const qr = (m.attachments || []).some((a) => a.contentId === 'pnp-payment-qr');
  must(inv === paid ? !qr && !String(m.text).includes('How to pay') : qr, `${inv.number}: how to pay / QR is wrong for what is owed (qr ${qr})`);
  must(!changed(before, await snapshot()).length, `${inv.number}: a copy changed ${changed(before, await snapshot())}`);
  const list = (await s.get(`/admin/invoices/${inv.id}`)).text;
  must(new RegExp(`data-sent-copies[\\s\\S]*copy to ${inv.customer_email.replace('.', '\\.')}`).test(list), `${inv.number}: the copy is not marked in What we sent`);
  const row = await s.one("SELECT * FROM invoice_copy_sends WHERE invoice_id = ?1 AND channel = 'email'", inv.id);
  must(row && row.state === 'sent' && row.to_email === inv.customer_email && /^\d{4}-\d\d-\d\dT/.test(row.at) && row.sent_copy_id, `${inv.number}: log row ${JSON.stringify(row)}`);
}

// ---- 3. Another email, for this copy only ----------------------------------------------------
{
  const before = await snapshot();
  const { ask, res } = await sendCopy(unpaid.id, '  other.person@example.org ');
  must(ask.text.includes('data-this-copy-only') && ask.text.includes('stays unpaid@example.com'), 'confirm does not say the saved email stays');
  must(res.status === 303 && env.sent[env.sent.length - 1].to === 'other.person@example.org', 'typed address did not get the copy');
  must(!changed(before, await snapshot()).length, `typed address changed ${changed(before, await snapshot())}`);
  must((await s.one('SELECT customer_email FROM invoices WHERE id = ?1', unpaid.id)).customer_email === 'unpaid@example.com', 'customer email was changed');
  const none = (await s.get(`/admin/invoices/${nomail.id}/copy`)).text;
  must(none.includes('data-no-email') && !none.includes('Email it to'), 'no-email invoice offers an email on file');
  const typed = await sendCopy(nomail.id, 'found@example.com');
  must(typed.ask.text.includes('stays empty') && env.sent[env.sent.length - 1].to === 'found@example.com', 'no-email invoice: typed copy failed');
  // Two addresses saved on the record: say so, never "no email", and offer no one-tap send to it.
  await s.db.prepare('UPDATE invoices SET customer_email = ?1 WHERE id = ?2').bind('one@example.com, two@example.com', nomail.id).run();
  const two = (await s.get(`/admin/invoices/${nomail.id}/copy`)).text;
  must(two.includes('(one@example.com, two@example.com) is not one address') && !two.includes('No email on this invoice') && !two.includes('Email it to'), 'a saved value that is two addresses is called "no email" or offered');
  await s.db.prepare("UPDATE invoices SET customer_email = '' WHERE id = ?1").bind(nomail.id).run();
}

// ---- 4. One yes, one email -------------------------------------------------------------------
{
  const n = env.sent.length;
  const { key } = await sendCopy(part.id, 'part@example.com');
  const again = await s.post(`/admin/invoices/${part.id}/copy`, { to: 'part@example.com', confirm: 'yes', key });
  must(env.sent.length === n + 1 && again.status === 303, `second tap sent again (${env.sent.length - n} emails)`);
  const ask = await s.post(`/admin/invoices/${part.id}/copy`, { to: 'part@example.com' });
  const form = { to: 'part@example.com', confirm: 'yes', key: confirmKey(ask.text) };
  await Promise.all([s.post(`/admin/invoices/${part.id}/copy`, form), s.post(`/admin/invoices/${part.id}/copy`, form)]);
  must(env.sent.length === n + 2, `two taps at once sent ${env.sent.length - n - 1} emails`);
  const m = env.sent.length;
  const other = await s.post(`/admin/invoices/${part.id}/copy`, { ...form, to: 'someone@example.com' });
  must(env.sent.length === m && other.location.includes('?e='), 'a used key sent to a different address');
  const nokey = await s.post(`/admin/invoices/${part.id}/copy`, { to: 'part@example.com', confirm: 'yes' });
  must(env.sent.length === m && nokey.location.includes('?e='), 'sent without a key');
}

// ---- 5. Mail provider down -------------------------------------------------------------------
{
  const good = env.MAILER;
  const logged = async () => [await count('SELECT COUNT(*) AS n FROM invoice_copy_sends'), await count('SELECT COUNT(*) AS n FROM invoice_sent_copies')].join();
  const ask = await s.post(`/admin/invoices/${unpaid.id}/copy`, { to: 'unpaid@example.com' });
  const form = { to: 'unpaid@example.com', confirm: 'yes', key: confirmKey(ask.text) };
  env.MAILER = { fetch: async () => Response.json({ ok: false, error: 'provider down' }, { status: 502 }) };
  let was = await logged();
  const down = await s.post(`/admin/invoices/${unpaid.id}/copy`, form);
  must(down.location.includes('/copy?e=') && /did not send/.test(said(down)), `provider down said: ${said(down)}`);
  must(await logged() === was, 'a failed copy was logged');
  env.MAILER = good;
  const n = env.sent.length;
  const retry = await s.post(`/admin/invoices/${unpaid.id}/copy`, form);
  must(env.sent.length === n + 1 && /Copy sent/.test(said(retry)), 'cannot try again after a clear failure');

  const ask2 = await s.post(`/admin/invoices/${unpaid.id}/copy`, { to: 'lost@example.com' });
  const form2 = { to: 'lost@example.com', confirm: 'yes', key: confirmKey(ask2.text) };
  env.MAILER = { fetch: async () => { throw new Error('connection lost'); } };
  was = await count('SELECT COUNT(*) AS n FROM invoice_sent_copies');
  const lost = await s.post(`/admin/invoices/${unpaid.id}/copy`, form2);
  must(/could not tell/.test(said(lost)) && !/Copy sent/.test(said(lost)), `no answer said: ${said(lost)}`);
  must(await count("SELECT COUNT(*) AS n FROM invoice_copy_sends WHERE to_email = 'lost@example.com' AND state = 'sending'") === 1, 'unconfirmed copy is not on record');
  must(await count('SELECT COUNT(*) AS n FROM invoice_sent_copies') === was, 'unconfirmed copy was kept as sent');
  env.MAILER = good;
  const m = env.sent.length;
  await s.post(`/admin/invoices/${unpaid.id}/copy`, form2);
  must(env.sent.length === m, 'the same yes sent again after an unconfirmed send');
  must((await s.get(`/admin/invoices/${unpaid.id}`)).text.includes('not confirmed as sent'), 'the list does not say it is unconfirmed');

  // The copy log cannot be written (migration not run, database busy): nothing goes to the mailer.
  const ask3 = await s.post(`/admin/invoices/${unpaid.id}/copy`, { to: 'unpaid@example.com' });
  const form3 = { to: 'unpaid@example.com', confirm: 'yes', key: confirmKey(ask3.text) };
  await s.db.prepare('ALTER TABLE invoice_copy_sends RENAME TO invoice_copy_sends_away').run();
  const sentBefore = env.sent.length;
  const noLog = await s.post(`/admin/invoices/${unpaid.id}/copy`, form3);
  must(env.sent.length === sentBefore && /did not send/.test(said(noLog)), `no log table: sent ${env.sent.length - sentBefore}, said ${said(noLog)}`);
  await s.db.prepare('ALTER TABLE invoice_copy_sends_away RENAME TO invoice_copy_sends').run();
  // A copy goes with the same owner copy as the invoice's first send.
  const first = env.sent.find((m) => m.to === 'unpaid@example.com' && /^Invoice /.test(m.subject));
  const again = env.sent.find((m) => m.to === 'unpaid@example.com' && /^Copy of /.test(m.subject));
  must(first && again && again.bcc === first.bcc && again.replyTo === first.replyTo && Boolean(again.bcc), `owner copy: first ${first && first.bcc}, copy ${again && again.bcc}`);
}

// ---- 6. Void, draft, unknown -----------------------------------------------------------------
for (const inv of [draft, voided]) {
  const n = env.sent.length;
  const page = (await s.get(`/admin/invoices/${inv.id}/copy`)).text;
  must(page.includes('data-copy-blocked') && !page.includes('name="to"') && !page.includes('data-share-pdf="'), `${inv.status}: copy page offers a send`);
  await s.post(`/admin/invoices/${inv.id}/copy`, { to: inv.customer_email, confirm: 'yes', key: 'blockedkey-0123456789' });
  const direct = await A.sendInvoiceCopy(env, { invoiceId: inv.id, to: inv.customer_email, key: 'blockedkey-9876543210' });
  must(env.sent.length === n && !direct.ok, `${inv.status}: a copy went out`);
  must((await s.post(`/admin/invoices/${inv.id}/copy`, { channel: 'text' })).status === 409, `${inv.status}: a text copy was logged`);
}
must((await s.get('/admin/invoices/999999/copy')).status === 404, 'unknown invoice is not a 404');

// ---- 7. Header injection and lists of addresses ----------------------------------------------
for (const bad of ['a@example.com\r\nBcc: x@example.net', 'a@example.com\nx@example.net', 'a@example.com, x@example.net', 'a@example.com;x@example.net', 'Ann <a@example.com>', 'a b@example.com', 'a@example', '']) {
  const n = env.sent.length;
  const res = await s.post(`/admin/invoices/${unpaid.id}/copy`, { to: bad, confirm: 'yes', key: 'injectkey-0123456789' });
  const direct = await A.sendInvoiceCopy(env, { invoiceId: unpaid.id, to: bad, key: 'injectkey-9876543210' });
  must(env.sent.length === n && res.location.includes('?e=') && !direct.ok, `bad address accepted: ${JSON.stringify(bad)}`);
}

// ---- 8. Only her, only from this site --------------------------------------------------------
{
  const n = env.sent.length;
  const form = { to: 'unpaid@example.com', confirm: 'yes', key: 'strangerkey-0123456789' };
  const anonGet = await s.get(`/admin/invoices/${unpaid.id}/copy`, { auth: false });
  const anonPost = await s.post(`/admin/invoices/${unpaid.id}/copy`, form, { auth: false });
  must(anonGet.status === 303 && !anonGet.text.includes('example.com') && anonPost.status === 303 && anonPost.location === '/admin', `signed-out: ${anonGet.status} ${anonPost.status} ${anonPost.location}`);
  const cross = await s.post(`/admin/invoices/${unpaid.id}/copy`, form, { headers: { Origin: 'https://evil.example' } });
  must(cross.status === 403, `cross-site post answered ${cross.status}`);
  must(env.sent.length === n, 'an outsider sent a copy');
}

// ---- 9. The old send route cannot move sent_at -----------------------------------------------
{
  const before = await snapshot();
  const n = env.sent.length;
  const res = await s.post(`/admin/invoices/${unpaid.id}/send`, { confirm: 'yes' });
  must(res.location === `/admin/invoices/${unpaid.id}/copy` && env.sent.length === n, 'sending a sent invoice again did not go to Send a copy');
  must(!changed(before, await snapshot()).length, `it changed ${changed(before, await snapshot())}`);
}

// ---- 10. A text: only what we know -----------------------------------------------------------
{
  const before = await snapshot();
  const n = env.sent.length;
  const res = await s.post(`/admin/invoices/${nomail.id}/copy`, { channel: 'text' });
  must(res.status === 204 && env.sent.length === n, `text log answered ${res.status}`);
  const row = await s.one("SELECT * FROM invoice_copy_sends WHERE invoice_id = ?1 AND channel = 'text'", nomail.id);
  must(row && row.state === 'opened' && !row.to_email, `text log row ${JSON.stringify(row)}`);
  const list = (await s.get(`/admin/invoices/${nomail.id}`)).text;
  const line = (list.match(/<li data-copy-text>[\s\S]*?<\/li>/) || [''])[0];
  must(/Copy by text: opened/.test(line) && /cannot see/.test(line) && !/delivered|Sent ✉/.test(line), `text copy line: ${line}`);
  must(!changed(before, await snapshot()).length, `a text changed ${changed(before, await snapshot())}`);
}

// ---- 11. Find a customer ---------------------------------------------------------------------
{
  const find = async (q) => (await s.get(`/admin/search?partial=1&q=${encodeURIComponent(q)}`)).text;
  const all = await find('Testa');
  for (const inv of [unpaid, part, paid, nomail]) must(all.includes(`href="/admin/invoices/${inv.id}/copy"`), `search: no Send a copy for ${inv.number}`);
  for (const inv of [draft, voided]) {
    must(all.includes(`data-found-invoice="${inv.id}"`) && !all.includes(`/admin/invoices/${inv.id}/copy`), `search: ${inv.status} invoice ${inv.number}`);
  }
  for (const q of ['part@example', '555-0102']) {
    const got = await find(q);
    must(got.includes(`/admin/invoices/${part.id}/copy`) && !got.includes(`/admin/invoices/${paid.id}/copy`), `search by ${q}`);
  }
  for (const inv of [unpaid, part, paid, nomail]) must(new RegExp(`href="/admin/invoices/${inv.id}/copy"[^>]*>Send a copy</a>`).test(all), `search: the ${inv.number} button does not read Send a copy`);
  must((await find('part@example')).includes('$130 due · $130 received'), 'search row does not show what is paid and owed');
  must(!(await find('Zzyzx')).includes('data-found-invoice'), 'search shows invoices for a name nobody has');
}

if (fails.length) {
  console.error(`validate_admin_invoice_copies: FAIL (${fails.length} of ${checks})`);
  for (const f of fails) console.error(` - ${f}`);
  process.exit(1);
}
console.log(`validate_admin_invoice_copies: OK (${checks} checks: action on invoice page and search; unpaid, part paid, paid; confirm first; one yes one email; provider down; void and draft; bad addresses; signed out and cross-site; invoice untouched; copies logged)`);
