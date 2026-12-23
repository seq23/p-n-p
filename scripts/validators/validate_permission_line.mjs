// The hotel or host permission line (owner, 22 Dec 2026: "For Porch & Party quotes, can we add "you arrange
// permission with the hotel or host"?" -> "yes"). Real request form, real admin router, fake mailer.
// Made-up people only.
import { session } from './lib/admin_scenario.mjs';
import { mod, call } from './lib/admin_harness.mjs';
import { pdfTextItems } from './lib/pdf_streams.mjs';

const s = await session();
const { env } = s;
const { todayISO } = s.util;
const N = await mod('functions/_lib/invoice-note.mjs');
const LINE = 'You arrange permission with the hotel or host.';
let checks = 0;
const fails = [];
const must = (ok, what) => { checks += 1; if (!ok) fails.push(what); };
const has = (text) => String(text || '').replace(/&#39;/g, "'").includes(LINE);
must(N.PERMISSION_LINE === LINE, `the approved sentence changed: ${N.PERMISSION_LINE}`);

let n = 0;
async function job(fields) {
  n += 1;
  const r = await s.siteRequest({ service: 'party', party_event: 'Birthday', party_guests: 'Under 15', party_budget: '$450–$750', party_takedown: 'no', event_date: todayISO(20), location: 'Memphis',
    name: `Perm Example${n}`, phone: `901-555-02${String(n).padStart(2, '0')}`, email: `perm${n}@example.com`, ...fields });
  if (!r.row) throw new Error(`request ${n} did not go through: ${r.status} ${r.text.slice(0, 200)}`);
  const request = (await (await mod('functions/_lib/requests.mjs')).loadRequests(env)).find((x) => x.key === r.row.request_key);
  const { id } = await s.invoiceFor(request);
  if (!id) throw new Error(`no invoice for request ${n}`);
  return { id, request, rk: s.rk(request.key) };
}
const row = (id) => s.one('SELECT * FROM invoices WHERE id = ?1', id);
// What a person gets: the invoice page (with its email preview and text words) and the PDF.
async function shown(id) {
  const page = (await s.get(`/admin/invoices/${id}`)).text;
  const res = await call(s.routed, env, 'GET', `/admin/invoices/${id}/invoice.pdf`, { headers: { Cookie: s.cookie } });
  const pdf = pdfTextItems(new Uint8Array(await res.arrayBuffer())).join(' ');
  return { page: has(page.split('<iframe')[0]), email: has((page.match(/srcdoc="([^"]*)"/) || [])[1]), pdf: has(pdf), sms: has((page.match(/<textarea id="sms"[^>]*>([\s\S]*?)<\/textarea>/) || [])[1]), html: page };
}
const none = (v) => !v.page && !v.email && !v.pdf && !has(v.html);
async function send(id) {
  const before = env.sent.length;
  const res = await s.post(`/admin/invoices/${id}/send`, { confirm: 'yes' });
  return { res, mail: env.sent.length > before ? env.sent[env.sent.length - 1] : null };
}

// ---- 1. A hotel room: the screen, the email, the text and the PDF all say it --------------------
const hotel = await job({ party_where: 'Hotel room' });
{
  const v = await shown(hotel.id);
  must(v.page && v.email && v.pdf && v.sms, `hotel room draft: page ${v.page}, email preview ${v.email}, pdf ${v.pdf}, text message ${v.sms}`);
  must(!has((await row(hotel.id)).notes), 'reading a draft wrote to it');
  const { mail } = await send(hotel.id);
  must(mail && has(mail.html) && has(mail.text), 'the sent email does not carry the line (html and text)');
  const after = await row(hotel.id);
  must(after.sent_at && after.notes === LINE, `the sent invoice did not keep the line: ${JSON.stringify(after.notes)}`);
  const again = await shown(hotel.id);
  must(again.page && again.pdf && again.html.split(LINE).length > 1, 'after sending, the page or PDF lost the line');
}

// ---- 2. Marked sent by text, and marked invoiced by the status edit, keep it too ----------------
{
  const t = await job({ party_where: 'Hotel room' });
  await s.post(`/admin/invoices/${t.id}/status`, { action: 'texted', confirm: 'yes' });
  const after = await row(t.id);
  must(after.sent_at && after.notes === LINE, `marked sent by text: ${JSON.stringify([after.status, after.notes])}`);
  const e = await job({ party_where: 'Hotel room' });
  await s.post('/admin/requests/edit/status', { r: e.rk, step: 'invoiced', confirm: 'yes' });
  const moved = await row(e.id);
  must(moved.sent_at && moved.notes === LINE, `status edit to Invoiced: ${JSON.stringify([moved.status, moved.sent_at, moved.notes])}`);
}

// ---- 3. A quote already sent is never changed ----------------------------------------------------
{
  const old = await job({ party_where: 'Hotel room' });
  await s.db.prepare("UPDATE invoices SET status = 'sent', sent_at = '2026-12-01 15:00:00', notes = 'Old words.' WHERE id = ?1").bind(old.id).run();
  const v = await shown(old.id);
  must(none(v), `an already-sent invoice gained the line: page ${v.page}, email ${v.email}, pdf ${v.pdf}`);
  await s.post(`/admin/invoices/${old.id}/status`, { action: 'deposit_paid', confirm: 'yes' });
  must((await row(old.id)).notes === 'Old words.', 'an already-sent invoice was rewritten');
}

// ---- 4. A home: never guessed; Valerie's answer adds it -----------------------------------------
{
  const home = await job({ party_where: 'Home' });
  must(none(await shown(home.id)), 'a customer home got the line without anyone saying it is someone else’s');
  const edit = (await s.get(`/admin/requests/edit?r=${home.rk}`)).text;
  must(edit.includes('name="others_place"'), 'Contact details has no "someone else’s home or rental" answer');
  await s.post('/admin/requests/edit/customer', { r: home.rk, name: home.request.name, phone: home.request.phone, email: home.request.email, address: 'Memphis', notes: '', others_place: 'Yes' });
  const v = await shown(home.id);
  must(v.page && v.email && v.pdf, `someone else's home: page ${v.page}, email ${v.email}, pdf ${v.pdf}`);
  await s.post('/admin/requests/edit/customer', { r: home.rk, name: home.request.name, phone: home.request.phone, email: home.request.email, address: 'Memphis', notes: '', others_place: '' });
  must(none(await shown(home.id)), 'answering No did not take the line off the draft');
}

// ---- 5. Jobs where permission is not relevant ----------------------------------------------------
{
  for (const where of ['Backyard or outdoors', 'Event space or venue', 'Not sure yet']) {
    const j = await job({ party_where: where });
    must(none(await shown(j.id)), `${where}: got the line`);
  }
  const porch = await job({ service: 'porch', party_where: undefined, party_event: undefined, party_guests: undefined, party_budget: undefined, party_takedown: undefined, porch_season: 'Fall / Halloween', porch_takedown: 'yes', location: 'Germantown' });
  must(none(await shown(porch.id)), "a customer's own porch got the line");
  const P = s.PRICE_TABLE;
  const hotelReq = { decor: [{ label: 'Where is it?', value: 'Hotel room' }] };
  const games = [{ description: `${P.items[0].name} rental` }, { description: 'Damage deposit' }, { description: 'Delivery fee' }];
  must(N.withPermission({ notes: '' }, games, hotelReq, P).notes === '', 'a games-only invoice got the line');
  must(N.withPermission({ notes: '' }, [...games, { description: 'Balloon garland' }], hotelReq, P).notes === LINE, 'decor with games lost the line');
  must(N.withPermission({ notes: 'See you Friday.' }, [], hotelReq, P).notes === `See you Friday.\n${LINE}`, 'her own note was replaced');
  must(N.withPermission({ notes: `${LINE}` }, [], hotelReq, P).notes === LINE, 'the line was added twice');
  must(N.handTyped({ notes: LINE }) === false && N.handTyped({ notes: `Hi.\n${LINE}` }) === true, 'the line alone counts as her own note, which would drop the rental pickup words');
}

// ---- 6. The request cannot be read: she stays on the invoice, told nothing changed ---------------
const UNREAD = 'Not sent. We could not read the request. Nothing was changed; please try again in a minute.';
const realPrepare = s.db.prepare.bind(s.db);
async function readDown(run) {
  s.db.prepare = (sql) => { if (/FROM requests WHERE deleted_at IS NULL/.test(sql)) throw new Error('D1_ERROR: requests read down'); return realPrepare(sql); };
  try { return await run(); } catch (e) { return { status: 500, location: '', text: String(e && e.message) }; } finally { s.db.prepare = realPrepare; }
}
const told = (res) => decodeURIComponent(res.location || '').includes(UNREAD);
{
  const j = await job({ party_where: 'Hotel room' });
  const snap = async () => JSON.stringify(await row(j.id));
  const was = await snap();
  const before = env.sent.length;
  const sent = await readDown(() => s.post(`/admin/invoices/${j.id}/send`, { confirm: 'yes' }));
  must(env.sent.length === before && told(sent), `send with the request unreadable: status ${sent.status}, ${sent.location || sent.text.slice(0, 120)}, ${env.sent.length - before} emails`);
  const texted = await readDown(() => s.post(`/admin/invoices/${j.id}/status`, { action: 'texted', confirm: 'yes' }));
  must(told(texted), `marking it texted: status ${texted.status}, ${texted.location || texted.text.slice(0, 120)}`);
  must(await snap() === was, 'a failed read changed the invoice');
  const view = await readDown(() => s.get(`/admin/invoices/${j.id}`));
  must(view.status === 200 && view.text.includes(UNREAD), `opening the invoice: status ${view.status}, ${view.text.slice(0, 120)}`);
  must(!view.text.includes(`/admin/invoices/${j.id}/send`) && !view.text.includes('value="texted"') && !view.text.includes('id="sms"') && !view.text.includes('invoice.pdf') && !view.text.includes('srcdoc='),
    'the unreadable invoice still offers send, mark as texted, the text, the PDF or the email');
  for (const path of ['invoice.pdf', 'preview']) {
    const r = await readDown(() => s.get(`/admin/invoices/${j.id}/${path}`));
    must(told(r), `opening /${path}: status ${r.status}, ${r.location || r.text.slice(0, 120)}`);
  }
}

// ---- 7. Read once, before the email: a later read failing never leaves it unsent and re-sendable -
{
  // Count the reads a good send makes after the email has gone, then fail each one in turn.
  const readsAfterMail = async (failAt) => {
    const j = await job({ party_where: 'Hotel room' });
    const before = env.sent.length;
    let reads = 0;
    s.db.prepare = (sql) => {
      if (env.sent.length > before && /^\s*(SELECT|WITH)\b/i.test(sql)) { reads += 1; if (reads === failAt) throw new Error('D1_ERROR: read down'); }
      return realPrepare(sql);
    };
    try { await s.post(`/admin/invoices/${j.id}/send`, { confirm: 'yes' }); } catch { /* judged below */ } finally { s.db.prepare = realPrepare; }
    const total = reads;
    const after = await row(j.id);
    // the second tap
    await s.post(`/admin/invoices/${j.id}/send`, { confirm: 'yes' });
    return { total, sent: Boolean(after.sent_at), notes: after.notes, mails: env.sent.length - before };
  };
  const good = await readsAfterMail(0);
  must(good.sent && good.mails === 1 && good.notes === LINE, `a good send: ${JSON.stringify(good)}`);
  for (let k = 1; k <= good.total; k += 1) {
    const r = await readsAfterMail(k);
    must(r.sent && r.mails === 1 && r.notes === LINE, `read ${k} of ${good.total} after the email failed: sent ${r.sent}, ${r.mails} emails after a second tap`);
  }
}

// ---- 8. Typed by her, without the stop or with a small "y": printed once, not twice --------------
{
  const times = (s2) => (String(s2 || '').replace(/&#39;/g, "'").match(/arrange\s+permission/gi) || []).length;
  for (const typed of ['You arrange permission with the hotel or host', 'you arrange permission with the hotel or host.', 'See you Friday. You arrange  permission with the hotel or host']) {
    const j = await job({ party_where: 'Hotel room' });
    await s.db.prepare('UPDATE invoices SET notes = ?1 WHERE id = ?2').bind(typed, j.id).run();
    const page = (await s.get(`/admin/invoices/${j.id}`)).text;
    const email = (page.match(/srcdoc="([^"]*)"/) || [])[1];
    const sms = (page.match(/<textarea id="sms"[^>]*>([\s\S]*?)<\/textarea>/) || [])[1];
    const res = await call(s.routed, env, 'GET', `/admin/invoices/${j.id}/invoice.pdf`, { headers: { Cookie: s.cookie } });
    const pdf = pdfTextItems(new Uint8Array(await res.arrayBuffer())).join(' ');
    const counts = [times(page.split('<iframe')[0]), times(email), times(pdf), times(sms)];
    must(counts.every((c) => c === 1), `"${typed}": page, email, pdf, text printed it ${counts.join(', ')} times`);
  }
  must(N.handTyped({ notes: 'you arrange permission with the hotel or host' }) === false, 'her own typing of the line alone would drop the rental pickup words');
}

if (fails.length) { console.error(`validate_permission_line FAILED ${fails.length}/${checks}\n- ${fails.join('\n- ')}`); process.exit(1); }
console.log(`validate_permission_line ok (${checks} checks)`);
