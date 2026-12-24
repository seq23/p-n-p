// Approve & agree (owner's "yes to all 3", 24 Dec 2026): the customer's private page /agree/<code>,
// the record of a tap on "I agree", the copy and the optional photo ID. The real route, router and
// guard over a fresh local database with a fake mailer and buckets. Made-up people only.
import { session } from './lib/admin_scenario.mjs';
import { mod } from './lib/admin_harness.mjs';
import { pdfTextItems } from './lib/pdf_streams.mjs';

const s = await session();
const { env } = s;
const R = await mod('functions/_lib/agreement-route.mjs');
const G = await mod('functions/_lib/agreement.mjs');
const U = await mod('functions/_lib/util.mjs');
let checks = 0;
const fails = [];
const must = (ok, what) => { checks += 1; if (!ok) fails.push(what); };
const count = async (sql, ...args) => (await s.one(sql, ...args)).n;
const rows = (id) => count('SELECT COUNT(*) AS n FROM invoice_agreements WHERE invoice_id = ?1', id);

await U.putSetting(s.db, 'qr_png', 'iVBORw0KGgo=');
await U.putSetting(s.db, 'qr_type', 'image/png');
await U.putSetting(s.db, 'zelle', 'pay@example.com');
await U.putSetting(s.db, 'agree_page', 'on');

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const NOTE = 'Gate code 4411 at 9 Made Up Lane';

async function invoice(name, { price = '260.00', send = true, due = day(20), email = `${name.split(' ')[1].toLowerCase()}@example.com`, plan = 'half', desc = 'Porch refresh' } = {}) {
  const res = await s.post('/admin/invoices', {
    customer_name: name, customer_email: email, customer_phone: '(901) 555-0111', issue_date: day(0), due_date: due,
    pay_plan: plan, deposit: '', notes: NOTE, go: 'save',
    line_desc: [desc], line_qty: ['1'], line_price: [price], line_note: [''], line_refundable: ['0'],
  });
  const id = Number((res.location.match(/\/admin\/invoices\/(\d+)/) || [])[1]);
  if (!id) throw new Error(`could not create an invoice: ${res.status} ${res.location}`);
  if (send) await s.post(`/admin/invoices/${id}/send`, { confirm: 'yes' });
  const code = await G.ensureCode(s.db, id);
  return { id, code };
}

// The day of the job, as the calendar holds it.
const book = (id, date) => s.db.prepare("INSERT INTO bookings (kind, date, invoice_id) VALUES ('party_setup', ?2, ?1)").bind(id, date).run();

let ipN = 0;
// One visit to the customer's page, from its own address unless one is given.
async function visit(code, { method = 'GET', query = '', form = null, headers = {}, ip = '', e = env } = {}) {
  ipN += 1;
  let body;
  if (form) { body = new FormData(); for (const [k, v] of Object.entries(form)) body.append(k, v); }
  const request = new Request(`https://porchandparty901.com/agree/${code}${query}`, {
    method, body, headers: { 'CF-Connecting-IP': ip || `198.51.100.${ipN % 250}.${ipN}`, ...(method === 'POST' ? { Origin: 'https://porchandparty901.com' } : {}), ...headers },
  });
  const res = await R.handleAgree({ request, env: e, params: { code } });
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, location: res.headers.get('Location') || '', bytes, text: new TextDecoder().decode(bytes) };
}
const fingerprintOn = (html) => (html.match(/name="f" value="([0-9a-f]+)"/) || [])[1] || '';
async function agree(inv, name = 'Testa Person', extra = {}) {
  const page = await visit(inv.code);
  return visit(inv.code, { method: 'POST', form: { action: 'agree', f: fingerprintOn(page.text), name }, ...extra });
}
async function snapshot() {
  const out = {};
  for (const t of ['invoices', 'invoice_lines', 'bookings', 'requests', 'invoice_agreements']) out[t] = JSON.stringify(await s.all(`SELECT * FROM ${t}`));
  return JSON.stringify(out);
}
const headed = (r) => r.headers.get('Cache-Control') === 'no-store' && r.headers.get('Referrer-Policy') === 'no-referrer'
  && r.headers.get('X-Frame-Options') === 'DENY' && /noindex/.test(r.headers.get('X-Robots-Tag') || '')
  && /default-src 'none'.*frame-ancestors 'none'/.test(r.headers.get('Content-Security-Policy') || '');

// ---- 1. One closed page for every reason --------------------------------------------------------
{
  const good = await invoice('Testa Open');
  const draft = await invoice('Testa Draft', { send: false });
  const voided = await invoice('Testa Voided');
  const off = await invoice('Testa Turnedoff');
  const gone = await invoice('Testa Pastday');
  await book(gone.id, day(-3));
  const free = await invoice('Testa Noprice', { price: '0' });
  await s.db.prepare("UPDATE invoices SET status = 'void' WHERE id = ?1").bind(voided.id).run();
  await G.closeLink(s.db, off.id);
  const closed = {
    unknown: await visit('A'.repeat(22)), malformed: await visit('nope'), draft: await visit(draft.code),
    voided: await visit(voided.code), turnedOff: await visit(off.code), pastDay: await visit(gone.code), noPrice: await visit(free.code),
  };
  await U.putSetting(s.db, 'agree_page', 'off');
  closed.switchedOff = await visit(good.code);
  closed.switchedOffPost = await visit(good.code, { method: 'POST', form: { action: 'agree', f: 'x', name: 'Testa Person' } });
  closed.switchedOffPdf = await visit(good.code, { query: '?copy=pdf' });
  await U.putSetting(s.db, 'agree_page', 'on');
  const one = closed.unknown.text;
  must(/This link is not open/.test(one), 'closed page does not say the link is not open');
  for (const [why, r] of Object.entries(closed)) must(r.status === 404 && r.text === one && headed(r), `${why}: not the one closed page (${r.status})`);
  must((await visit(good.code)).status === 200, 'the good link does not open');
  must(await rows(good.id) === 0, 'a row was written while the switch was off');
  await G.markOpened(s.db, draft.id);
  must((await visit(draft.code)).status === 200, 'a texted draft does not open');
}

// ---- 2. What the page shows, and that looking changes nothing -----------------------------------
const main = await invoice('Testa Person');
{
  const before = await snapshot();
  const r = await visit(main.code);
  must(r.status === 200 && headed(r), `page headers (${r.status})`);
  for (const want of ['Hi Testa', 'Porch refresh', '$260', '$130', 'The agreement', 'If plans change', 'name="name"', 'autocomplete="name"', '>I agree</button>']) {
    must(r.text.includes(want), `page is missing: ${want}`);
  }
  for (const never of [NOTE, 'person@example.com', '555-0111', 'insured', 'guaranteed', 'risk free', 'non-refundable', 'legally binding contract', '<script']) {
    must(!r.text.toLowerCase().includes(never.toLowerCase()), `page shows: ${never}`);
  }
  must(await snapshot() === before, 'looking at the page changed a record');
  const head = await visit(main.code, { method: 'HEAD' });
  must(head.status === 200, 'HEAD is not answered');
  const put = await visit(main.code, { method: 'PUT' });
  must(put.status === 405 && headed(put), 'PUT is not refused');
  must(await snapshot() === before, 'HEAD or PUT changed a record');
}

// ---- 3. Refused taps record nothing --------------------------------------------------------------
{
  const inv = await invoice('Testa Refused');
  const page = await visit(inv.code);
  const f = fingerprintOn(page.text);
  const noName = await visit(inv.code, { method: 'POST', form: { action: 'agree', f, name: '  ' } });
  const marks = await visit(inv.code, { method: 'POST', form: { action: 'agree', f, name: '.. 22 ..' } });
  must(noName.status === 303 && noName.location.endsWith('?n=name') && marks.location.endsWith('?n=name'), 'an empty name is not sent back');
  must((await visit(inv.code, { query: '?n=name' })).text.includes('Please type your full name'), 'the name message is not shown');
  const forged = await visit(inv.code, { method: 'POST', form: { action: 'agree', f: 'f'.repeat(64), name: 'Testa Person' } });
  must(forged.location.endsWith('?n=changed'), 'a forged fingerprint was not refused');
  const cross = await visit(inv.code, { method: 'POST', form: { action: 'agree', f, name: 'Testa Person' }, headers: { Origin: 'https://evil.example' } });
  must(cross.status === 403 && headed(cross), 'a cross-site post was not refused');
  // She changes the price while the page is open on the phone.
  await s.db.prepare('UPDATE invoice_lines SET unit_cents = 40000 WHERE invoice_id = ?1').bind(inv.id).run();
  const stale = await visit(inv.code, { method: 'POST', form: { action: 'agree', f, name: 'Testa Person' } });
  must(stale.location.endsWith('?n=changed'), 'a tap on the old price was not sent back');
  const fresh = await visit(inv.code, { query: '?n=changed' });
  must(fresh.text.includes('Your invoice was just updated') && fresh.text.includes('$400'), 'the new price is not shown after an edit');
  must(await rows(inv.id) === 0, 'a refused tap wrote a row');
}

// ---- 4. An edit that lands between the read and the write records nothing -------------------------
{
  const inv = await invoice('Testa Racing');
  const f = fingerprintOn((await visit(inv.code)).text);
  const racing = { ...env, DB: {
    prepare: (sql) => {
      if (!sql.startsWith('INSERT INTO invoice_agreements')) return s.db.prepare(sql);
      return { bind: (...a) => ({ run: async () => {
        await s.db.prepare('UPDATE invoice_lines SET unit_cents = 99900 WHERE invoice_id = ?1').bind(inv.id).run();
        return s.db.prepare(sql).bind(...a).run();
      } }) };
    },
  } };
  const r = await visit(inv.code, { method: 'POST', form: { action: 'agree', f, name: 'Testa Person' }, e: racing });
  must(r.location.endsWith('?n=changed') && await rows(inv.id) === 0, `an edit during the tap still recorded (${r.status} ${r.location})`);
}

// ---- 5. The tap: one row, frozen, mailed once ----------------------------------------------------
{
  const before = JSON.stringify(await s.all('SELECT * FROM invoices WHERE id = ?1', main.id));
  const mailsBefore = env.sent.length;
  const r = await agree(main, 'Testa Person');
  must(r.status === 303 && r.location === `/agree/${main.code}`, `agree did not come back to the page (${r.status} ${r.location})`);
  const row = await G.latestAgreement(s.db, main.id);
  must(row && row.typed_name === 'Testa Person' && row.version === '2026-12-24' && row.ip && /Z$/.test(row.agreed_at), 'the row does not hold name, version, time and address');
  const snap = JSON.parse(row.snapshot);
  must(snap.lines[0].description === 'Porch refresh' && snap.sections.length > 2 && snap.consent, 'the snapshot does not hold what was shown');
  must(!row.snapshot.includes('Gate code'), 'the snapshot holds the invoice note');
  must(JSON.stringify(await s.all('SELECT * FROM invoices WHERE id = ?1', main.id)) === before, 'agreeing changed the invoice');
  const mails = env.sent.slice(mailsBefore);
  must(mails.length === 1 && JSON.stringify(mails[0]).includes('person@example.com'), `the copy was not mailed once to the invoice address (${mails.length})`);
  const again = await agree(main, 'Testa Person');
  const page = await visit(main.code);
  must(await rows(main.id) === 1, 'a second tap wrote a second row');
  must(page.text.includes('Thank you, Testa.') && page.text.includes('You agreed on') && page.text.includes('PAY YOUR DEPOSIT: $130') && page.text.includes('We emailed you a copy too.'), 'the agreed page is missing its lines');
  must(!page.text.includes('name="name"') && again.status === 303, 'the agreed page still asks for a name');
  await G.sendMissingCopies(env);
  await G.sendMissingCopies(env);
  must(env.sent.length === mailsBefore + 1, `the hourly run mailed the copy again (${env.sent.length - mailsBefore})`);
  const pdf = await visit(main.code, { query: '?copy=pdf' });
  const words = pdfTextItems(pdf.bytes).join(' ');
  must(pdf.status === 200 && pdf.headers.get('Content-Type') === 'application/pdf' && headed(pdf), `the copy is not a PDF (${pdf.status})`);
  must(words.includes('Testa Person') && words.includes('$260') && words.includes('Porch refresh') && !words.includes('Gate code'), 'the PDF does not hold what was agreed');
}

// ---- 6. Changed after agreeing -------------------------------------------------------------------
{
  const keptBytes = (await visit(main.code, { query: '?copy=pdf' })).bytes;
  const was = JSON.stringify(await G.latestAgreement(s.db, main.id));
  await s.db.prepare("UPDATE invoice_lines SET unit_cents = 30000 WHERE invoice_id = ?1").bind(main.id).run();
  const page = await visit(main.code);
  must(page.text.includes('We updated your invoice') && page.text.includes('Save my earlier copy') && page.text.includes('$300') && page.text.includes('name="name"'), 'a changed invoice does not ask again');
  const earlier = await visit(main.code, { query: '?copy=pdf' });
  must(Buffer.from(earlier.bytes).equals(Buffer.from(keptBytes)), 'the earlier copy changed with the invoice');
  await agree(main, 'Testa Person');
  must(await rows(main.id) === 2 && JSON.stringify(await s.all('SELECT * FROM invoice_agreements WHERE invoice_id = ?1 ORDER BY id LIMIT 1', main.id)) === `[${was}]`, 'agreeing again did not keep the earlier row as it was');
}

// ---- 7. Its own contract -------------------------------------------------------------------------
{
  const big = await invoice('Testa Bigjob', { price: '3000.00' });
  const flagged = await invoice('Testa Flagged');
  await s.db.prepare('UPDATE invoices SET own_contract = 1 WHERE id = ?1').bind(flagged.id).run();
  for (const inv of [big, flagged]) {
    const r = await visit(inv.code);
    must(r.status === 200 && r.text.includes('This job has its own contract') && !r.text.includes('I agree</button>'), 'an own-contract job offers the button');
    const tap = await visit(inv.code, { method: 'POST', form: { action: 'agree', f: 'x', name: 'Testa Person' } });
    must(tap.status === 303 && await rows(inv.id) === 0, 'an own-contract job was agreed by a forged tap');
  }
}

// ---- 8. After the job ----------------------------------------------------------------------------
{
  const inv = await invoice('Testa Later');
  await book(inv.id, day(20));
  await agree(inv);
  const at = async (n) => G.pageState(await G.loadAgreement(env, inv.id), await U.getSettings(s.db), Date.now() + n * 86400000);
  must(await at(20) === 'agreed' && await at(60) === 'agreed', 'the agreed page closes too early');
  must(await at(20 + 92) === 'closed', 'the page stays open past 90 days after the job');
}

// ---- 9. Trying too often -------------------------------------------------------------------------
{
  const inv = await invoice('Testa Hammer');
  let last = null;
  for (let i = 0; i < 11; i += 1) last = await visit(inv.code, { method: 'POST', form: { action: 'agree', f: 'x', name: 'Testa Person' } });
  must(last.status === 429 && headed(last), `an eleventh try on one link was taken (${last.status})`);
  for (let i = 0; i < 61; i += 1) last = await visit(`B${String(i).padStart(21, '0')}`, { ip: '203.0.113.9' });
  must(last.status === 429, `guessing codes is not slowed (${last.status})`);
  must((await visit(inv.code, { ip: '203.0.113.9' })).status === 200, 'the real link is shut for a slowed address');
}

// ---- 10. When something is down ------------------------------------------------------------------
{
  const inv = await invoice('Testa Outage');
  const f = fingerprintOn((await visit(inv.code)).text);
  const tap = { method: 'POST', form: { action: 'agree', f, name: 'Testa Person' } };
  const dead = { ...env, DB: { prepare: () => { throw new Error('D1 down'); } } };
  const quiet = console.error; console.error = () => {};
  const down = await visit(inv.code, { e: dead });
  must(down.status === 503 && down.text.includes('We could not open this just now') && headed(down), `a dead database does not say so (${down.status})`);
  const lost = await visit(inv.code, { ...tap, e: dead });
  must(lost.status === 500 && lost.text.includes('nothing is agreed yet'), `a failed tap does not say nothing is agreed (${lost.status})`);
  const readOnly = { ...env, DB: { prepare: (sql) => { if (sql.startsWith('INSERT INTO invoice_agreements')) throw new Error('write refused'); return s.db.prepare(sql); } } };
  const unwritten = await visit(inv.code, { ...tap, e: readOnly });
  must(unwritten.status === 500 && unwritten.text.includes('nothing is agreed yet') && await rows(inv.id) === 0, 'a failed write reads as agreed');
  // The mailer is down: the agreement stands, no "we emailed you", and the hourly run sends it.
  const mailDown = { ...env, MAILER: { fetch: async () => Response.json({ ok: false, error: 'down' }, { status: 502 }) } };
  const kept = await visit(inv.code, { ...tap, e: mailDown });
  must(kept.status === 303 && await rows(inv.id) === 1, `a dead mailer lost the agreement (${kept.status})`);
  must(!(await visit(inv.code)).text.includes('We emailed you'), 'the page says it emailed a copy that never went');
  const n = env.sent.length;
  await G.sendMissingCopies(env);
  must(env.sent.length === n + 1, `the hourly run did not send the missed copy (${env.sent.length - n})`);
  // The private bucket is down: the copy is still made from the record.
  const noBucket = { ...env, RECEIPTS: { get: async () => { throw new Error('R2 down'); }, put: async () => { throw new Error('R2 down'); } } };
  const made = await visit(inv.code, { query: '?copy=pdf', e: noBucket });
  must(made.status === 200 && pdfTextItems(made.bytes).join(' ').includes('Testa Person'), 'no copy without the bucket');
  console.error = quiet;
}

// ---- 11. The optional photo ID --------------------------------------------------------------------
{
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
  const sent = await s.siteRequest({ service: 'rentals', name: 'Testa Photo', phone: '901-555-0100', email: 'photo@example.com', games: ['giant-uno'], duration: 'day', rental_date: day(20), pickup_when: 'morning', return_when: 'after' });
  if (!sent.row) throw new Error(`no request made: ${sent.status} ${(sent.text.match(/id="err-[^>]*>[^<]*/g) || []).join(' ')}`);
  const req = (await mod('functions/_lib/requests.mjs'));
  const request = (await req.loadRequests(env)).find((r) => r.key === sent.row.request_key);
  const made = await s.invoiceFor(request);
  await s.db.prepare('UPDATE invoices SET due_date = ?2 WHERE id = ?1').bind(made.id, day(20)).run();
  await s.post(`/admin/invoices/${made.id}/send`, { confirm: 'yes' });
  const inv = { id: made.id, code: await G.ensureCode(s.db, made.id) };
  const photo = () => new File([jpeg], 'id.jpg', { type: 'image/jpeg' });
  const up = (file = photo(), extra = {}) => visit(inv.code, { method: 'POST', form: { action: 'id', id_photo: file }, ...extra });
  const stored = () => env.idObjects.size;
  await agree(main, 'Testa Person');
  must(!(await visit(main.code)).text.includes('Add your photo ID'), 'a photo is asked for with no card to put it on');
  await agree(inv, 'Testa Photo');
  must(!(await visit(inv.code)).text.includes('Add your photo ID'), 'a photo is asked for when the card already has one');
  await s.db.prepare('UPDATE invoices SET agree_code = agree_code WHERE id = ?1').bind(inv.id).run();
  await s.db.prepare("UPDATE requests SET id_object = NULL, id_file = '', extra_ids = NULL WHERE request_key = ?1").bind(sent.row.request_key).run();
  await s.db.prepare('DELETE FROM invoice_agreements WHERE invoice_id = ?1').bind(inv.id).run();
  const held = stored();
  await up();
  must(stored() === held, 'a photo was taken before the customer agreed');
  await agree(inv, 'Testa Photo');
  must((await visit(inv.code)).text.includes('Add your photo ID'), 'the agreed page does not offer the photo');
  const bad = await up(new File(['<svg/>'], 'id.svg', { type: 'image/svg+xml' }));
  must(bad.location.endsWith('?id=no') && stored() === held, 'a file that is not a photo was stored');
  const huge = await up(photo(), { headers: { 'Content-Length': String(50 * 1024 * 1024) } });
  must(huge.location.endsWith('?id=no') && stored() === held, 'an oversize post was read');
  const ok = await up();
  must(ok.location.endsWith('?id=ok') && stored() === held + 1, `the photo was not stored (${ok.status} ${ok.location})`);
  const page = await visit(inv.code, { query: '?id=ok' });
  must(page.text.includes('Got it. Your photo is stored privately.'), 'no thank-you for the photo');
  must(!page.text.includes(`/admin`) && ![...env.idObjects.keys()].some((k) => page.text.includes(k)), 'the page names the stored photo');
  // Asked for again by the operator: two photos from one link, never a third.
  await s.db.prepare('UPDATE invoices SET ask_id = 1 WHERE id = ?1').bind(inv.id).run();
  await up(); await up(); await up();
  must(stored() === held + 2, `the link took more than two photos (${stored() - held})`);
  await s.db.prepare('UPDATE invoices SET ask_id = 0, id_uploads = 0 WHERE id = ?1').bind(inv.id).run();
  await up();
  must(stored() === held + 2 && !(await visit(inv.code)).text.includes('Add your photo ID'), 'a photo was taken with asking switched off');
}

if (fails.length) {
  console.error(`validate_admin_agreement FAILED (${fails.length} of ${checks})`);
  for (const f of fails) console.error(` - ${f}`);
  process.exit(1);
}
console.log(`validate_admin_agreement OK (${checks} checks)`);
