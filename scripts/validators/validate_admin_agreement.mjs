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
// The Settings switch: off until she turns it on, and it refuses before the database update is run.
{
  const shown = async () => (await s.get('/admin/settings')).text;
  const stored = async () => (await s.db.prepare("SELECT value FROM settings WHERE key = 'agree_page'").first())?.value;
  must((await stored()) === undefined && (await shown()).includes('Turn the agreement page on'), 'the agreement page is not off by default');
  await s.db.prepare('ALTER TABLE invoice_agreements RENAME TO invoice_agreements_away').run();
  const early = await s.post('/admin/settings/agree', { agree_page: 'on' });
  must(/not ready/.test(decodeURIComponent(early.location || '')) && (await stored()) === undefined, 'the switch turns on before the database update');
  await s.db.prepare('ALTER TABLE invoice_agreements_away RENAME TO invoice_agreements').run();
  await s.post('/admin/settings/agree', { agree_page: 'on' });
  must((await stored()) === 'on' && (await shown()).includes('Turn the agreement page off'), 'the switch does not turn on');
  await s.post('/admin/settings/agree', { agree_page: 'off' });
  must((await stored()) === 'off', 'the switch does not turn off');
  await s.post('/admin/settings/agree', {});
  must((await stored()) === 'off', 'an empty post turns the agreement page on');
}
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

// An invoice with no job day saved still shows the due day the invoice itself gives.
{
  const f = { date: '', dueDate: '2027-01-20', after: false, rental: false };
  must(G.restWhen(f) === 'by Wed 20 Jan', `no job day: the due day is dropped (${G.restWhen(f)})`);
  must(G.restWhen({ ...f, dueDate: '' }) === 'before we start setting up', 'no job day and no due day: wrong words');
  must(!/by Wed 20 Jan/.test(G.restWhen({ ...f, after: true })), 'paid after setup: a due day is shown instead');
  must(/before we start setting up/.test(G.restWhen({ ...f, date: '2027-01-20' })), 'due on the job day: wrong words');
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
const fingerprintOn = (html) => (html.match(/name="f" value="([^"]+)"/) || [])[1] || '';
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

// ---- 3b. What was on screen is what is recorded: the 48-hour line and the wording's date ----------
{
  const T = await mod('functions/_lib/agreement-terms.mjs');
  const clock = async (ms, run) => {
    const real = Date.now;
    Date.now = () => ms;
    try { return await run(); } finally { Date.now = real; }
  };
  const job = async (name) => {
    const inv = await invoice(name, { due: day(5) });
    await book(inv.id, day(5));
    const { cutoff } = (await G.loadAgreement(env, inv.id)).facts;
    return { inv, cut: T.memphisInstant(cutoff.date, cutoff.time) };
  };
  const send = (inv, f) => visit(inv.code, { method: 'POST', form: { action: 'agree', f, name: 'Testa Person' } });
  const saved = async (id) => (await G.latestAgreement(s.db, id));

  // Loaded an hour before the line, tapped an hour after it.
  const { inv, cut } = await job('Testa Cutoff');
  const early = await clock(cut - 3600000, () => visit(inv.code));
  must(!early.text.includes(T.LATE_CANCEL), 'the page before the cut-off already shows the late words');
  const late = await clock(cut + 3600000, () => send(inv, fingerprintOn(early.text)));
  must(late.location.endsWith('?n=reread'), 'a tap after the cut-off on the earlier page was not sent back');
  must(await rows(inv.id) === 0, 'a tap after the cut-off recorded words the customer never saw');
  const again = await clock(cut + 3600000, () => visit(inv.code, { query: '?n=reread' }));
  must(again.text.includes(T.LATE_CANCEL), 'the page sent back to after the cut-off does not show the late words');
  must(again.text.includes('your tap was not saved') && !again.text.includes('just updated'), 'the page says the invoice changed when only the cut-off passed');
  const second = await clock(cut + 3600000, () => send(inv, fingerprintOn(again.text)));
  must(!second.location.includes('?') && await rows(inv.id) === 1, 'the second tap on the late page was not recorded');
  const d = await G.loadAgreement(env, inv.id);
  const frozen = JSON.stringify(JSON.parse((await saved(inv.id)).snapshot).sections);
  must(frozen === JSON.stringify(T.agreementSections(d.facts, { at: cut + 3600000 })) && frozen !== JSON.stringify(T.agreementSections(d.facts, { at: cut - 3600000 })), 'the saved copy does not hold the late words');

  // Agreed before the line: still agreed after it, on the page and on her card.
  const kept = await job('Testa Stands');
  await clock(kept.cut - 3600000, async () => send(kept.inv, fingerprintOn((await visit(kept.inv.code)).text)));
  must(await rows(kept.inv.id) === 1, 'the tap before the cut-off was not recorded');
  const after = await G.loadAgreement(env, kept.inv.id);
  must((await saved(kept.inv.id)).fingerprint === after.fingerprint, 'the saved fingerprint holds more than the invoice facts');
  must(G.pageState(after, await U.getSettings(s.db), kept.cut + 3600000) === 'agreed', 'an agreement made before the cut-off no longer reads Agreed after it');
  must(G.cardState(after).kind === 'agreed', 'the card flips after the cut-off');

  // A page from an older wording is refused.
  const old = await job('Testa Oldwords');
  const f = fingerprintOn((await visit(old.inv.code)).text);
  const before = f.replace(T.AGREEMENT_VERSION, '2025-01-01');
  must(before !== f, 'the form does not carry the wording version');
  must((await send(old.inv, before)).location.endsWith('?n=reread') && await rows(old.inv.id) === 0, 'a tap on an older wording was recorded');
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
  must(row && row.typed_name === 'Testa Person' && row.version === (await mod('functions/_lib/agreement-terms.mjs')).AGREEMENT_VERSION && row.ip && /Z$/.test(row.agreed_at), 'the row does not hold name, version, time and address');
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
  must(env.sent.length === mailsBefore + 1, `the daily run mailed the copy again (${env.sent.length - mailsBefore})`);
  must((await s.get(`/admin/invoices/${main.id}`)).text.includes('signed copy to person@example.com'), 'the sent list does not name the signed copy');
  const pdf = await visit(main.code, { query: '?copy=pdf' });
  const words = pdfTextItems(pdf.bytes).join(' ');
  must(pdf.status === 200 && pdf.headers.get('Content-Type') === 'application/pdf' && headed(pdf), `the copy is not a PDF (${pdf.status})`);
  must(words.includes('Testa Person') && words.includes('$260') && words.includes('Porch refresh') && !words.includes('Gate code'), 'the PDF does not hold what was agreed');
}

// Two taps in flight together (both read the invoice before either writes) still make one row.
{
  const inv = await invoice('Testa Twice');
  const f = fingerprintOn((await visit(inv.code)).text);
  const waiting = [];
  const together = { ...env, DB: {
    prepare: (sql) => {
      if (!sql.startsWith('INSERT INTO invoice_agreements')) return s.db.prepare(sql);
      return { bind: (...a) => ({ run: async () => {
        await new Promise((go) => { waiting.push(go); if (waiting.length === 2) waiting.forEach((done) => done()); else setTimeout(go, 2000); });
        return s.db.prepare(sql).bind(...a).run();
      } }) };
    },
  } };
  const tap = () => visit(inv.code, { method: 'POST', form: { action: 'agree', f, name: 'Testa Person' }, e: together });
  const both = await Promise.all([tap(), tap()]);
  must(waiting.length === 2, 'the two taps were not in flight together');
  must(both.every((r) => r.status === 303 && r.location === `/agree/${inv.code}`), `a doubled tap did not land on the page (${both.map((r) => r.location)})`);
  must(await rows(inv.id) === 1, `two taps at once made ${await rows(inv.id)} rows`);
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
  // One cent under the line keeps the button, and a refundable deposit does not count toward it.
  const under = await invoice('Testa Under', { price: '2999.99' });
  must((await visit(under.code)).text.includes('I agree</button>'), 'a $2,999.99 job has no button');
  const held = await invoice('Testa Held', { price: '2900.00' });
  await s.db.prepare("INSERT INTO invoice_lines (invoice_id, position, description, qty, unit_cents, note, refundable) VALUES (?1, 9, 'Refundable deposit', 1, 20000, '', 1)").bind(held.id).run();
  must((await visit(held.code)).text.includes('I agree</button>'), 'a refundable deposit counted toward the $3,000 line');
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
  const { handleSync } = await mod('functions/_lib/sync-route.mjs');
  const token = (await s.one("SELECT value FROM settings WHERE key = 'sync_token'")).value;
  const hook = (e) => handleSync({ request: new Request(`https://porchandparty901.com/api/sync/${token}`, { method: 'POST' }), env: e, params: { token } });
  const unread = { ...env, DB: { prepare: (sql) => { if (sql.includes('invoice_agreements')) throw new Error('D1 down'); return s.db.prepare(sql); } } };
  const broken = await hook(unread);
  must(broken.status === 200 && (await broken.json()).copies.error === 'not read' && env.sent.length === n, 'unread agreements break the sheet resync, or read as sent');
  await hook(env);
  must(env.sent.length === n + 1, `the daily run did not send the missed copy (${env.sent.length - n})`);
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
  // Two photos sent at once both stay on the card.
  await s.db.prepare("UPDATE requests SET id_object = NULL, id_file = '', extra_ids = NULL WHERE request_key = ?1").bind(sent.row.request_key).run();
  await s.db.prepare('UPDATE invoices SET ask_id = 1, id_uploads = 0 WHERE id = ?1').bind(inv.id).run();
  // Both have read the card before either writes: the photo stores wait for each other.
  const put = env.IDS.put;
  const arrived = [];
  env.IDS.put = async (...args) => {
    await new Promise((go) => { arrived.push(go); if (arrived.length >= 2) arrived.forEach((f) => f()); else setTimeout(go, 2000); });
    return put.apply(env.IDS, args);
  };
  // Three posts at once: two stay on the card, and the third is over the link's limit.
  const atOnce = stored();
  await Promise.all([up(), up(), up()]);
  env.IDS.put = put;
  must(arrived.length >= 2, 'the photos were not in flight together');
  const card = await s.one('SELECT id_object, extra_ids FROM requests WHERE request_key = ?1', sent.row.request_key);
  const onCard = (card.id_object ? 1 : 0) + JSON.parse(card.extra_ids || '[]').length;
  must(onCard === 2 && stored() === atOnce + 2, `three photos at once left ${onCard} on the card and stored ${stored() - atOnce}`);
}

// ---- 11b. A typed name that holds HTML stays plain text -------------------------------------------
{
  const inv = await invoice('Testa Markup', { email: 'markup@example.com' });
  const before = env.sent.length;
  await agree(inv, '<img src=x onerror=alert(1)> Person');
  const shown = [(await visit(inv.code)).text, (await s.get(`/admin/invoices/${inv.id}`)).text, ...env.sent.slice(before).map((m) => String(m.html || ''))];
  must(await rows(inv.id) === 1 && env.sent.length === before + 1 && shown[2], 'the markup-name tap was not recorded and mailed');
  must(shown.every((h) => !h.includes('<img src=x')), 'a typed name reaches the page, card or email as HTML');
  must(shown[1].includes('&lt;img src=x'), 'the card does not show the typed name');
}

// ---- 12. Her side: the switch, the words that carry the link, the card -----------------------------
const view = async (id) => (await s.get(`/admin/invoices/${id}`)).text;
const invoiceRow = (id) => s.one('SELECT * FROM invoices WHERE id = ?1', id);
const mailed = () => { const m = env.sent[env.sent.length - 1] || {}; return `${m.html || ''}\n${m.text || ''}`; };
const manual = async (name, over = {}) => {
  const res = await s.post('/admin/invoices', { customer_name: name, customer_email: '', customer_phone: '(901) 555-0111', issue_date: day(0), due_date: day(20), pay_plan: 'half', deposit: '', notes: '', go: 'save', line_desc: ['Porch refresh'], line_qty: ['1'], line_price: ['260.00'], line_note: [''], line_refundable: ['0'], ...over });
  return Number((res.location.match(/\/admin\/invoices\/(\d+)/) || [])[1]);
};
const edit = (id, over = {}) => s.post(`/admin/invoices/${id}`, { customer_name: 'Testa Editor', customer_email: '', customer_phone: '(901) 555-0111', issue_date: day(0), due_date: day(20), pay_plan: 'half', deposit: '', notes: '', go: 'save', line_desc: ['Porch refresh'], line_qty: ['1'], line_price: ['260.00'], line_note: [''], line_refundable: ['0'], ...over });
{
  await U.putSetting(s.db, 'agree_page', 'off');
  const inv = await invoice('Testa Switchoff');
  must(env.sent.length > 0 && !mailed().includes('/agree/') && !mailed().includes('data-agree-button'), 'switch off: the email carries the link');
  const html = await view(inv.id);
  must(!html.includes('/agree/') && !html.includes('data-agreement='), 'switch off: the invoice page speaks of the agreement');
  const editor = (await s.get(`/admin/invoices/${inv.id}/edit`)).text;
  must(editor.includes('name="due_date"') && !editor.includes('name="agree_fields"'), 'switch off: the editor shows agreement choices');
  await U.putSetting(s.db, 'agree_page', 'on');
}
{
  const inv = await invoice('Testa Carrier');
  const url = `/agree/${inv.code}`;
  must(mailed().includes(url) && mailed().includes('data-agree-button') && mailed().includes('Read and agree'), 'the email does not carry the link by itself');
  must((await invoiceRow(inv.id)).agree_opened_at, 'sending did not open the page');
  const html = await view(inv.id);
  must(html.includes(url) && html.includes('data-agreement="waiting"'), 'the invoice page has no link in its text, or no waiting line');
  await agree(inv, 'Other Name');
  const signed = await view(inv.id);
  must(signed.includes('data-agreement="agreed"') && signed.includes('signed as Other Name'), 'the card does not say Agreed, and who signed');
  const aid = (await s.one('SELECT id FROM invoice_agreements WHERE invoice_id = ?1', inv.id)).id;
  const pdf = await s.get(`/admin/invoices/${inv.id}/agreement/${aid}.pdf`);
  must(pdf.status === 200 && pdf.headers.get('Content-Type') === 'application/pdf' && pdf.headers.get('Cache-Control') === 'no-store', `her copy does not open (${pdf.status})`);
  const other = await invoice('Testa Neighbor');
  const wrong = await s.get(`/admin/invoices/${other.id}/agreement/${aid}.pdf`);
  must(wrong.status === 404 && !wrong.text.startsWith('%PDF'), 'another invoice opens the signed copy');
  const anon = await s.get(`/admin/invoices/${inv.id}/agreement/${aid}.pdf`, { auth: false });
  must(anon.status !== 200 && !anon.text.startsWith('%PDF'), 'the signed copy opens without signing in');
  await s.db.prepare('UPDATE invoice_lines SET unit_cents = 40000 WHERE invoice_id = ?1').bind(inv.id).run();
  const changed = await view(inv.id);
  must(changed.includes('data-agreement="changed"') && changed.includes('I updated your invoice'), 'a change after agreeing is not said, on the card and in the text');
  await s.post(`/admin/invoices/${inv.id}/status`, { action: 'void' });
  must((await invoiceRow(inv.id)).agree_code === null && (await visit(inv.code)).status === 404, 'Void leaves the link open');
  await s.post(`/admin/invoices/${inv.id}/status`, { action: 'unvoid' });
  must((await visit(inv.code)).status === 404 && await rows(inv.id) === 1, 'the old address came back, or the record was lost');
}
{
  // A draft with no email: she texts it. Opening the share menu is what opens the page.
  const id = await manual('Testa Textonly');
  const code = await G.ensureCode(s.db, id);
  must((await visit(code)).status === 404, 'a draft nobody was sent is open');
  const html = await view(id);
  must(html.includes(`/agree/${code}`) && html.includes(`data-log="/admin/invoices/${id}/copy"`), 'the draft text button does not tell the server');
  const tap = await s.post(`/admin/invoices/${id}/copy`, { channel: 'text' });
  must(tap.status === 204 && (await visit(code)).status === 200, `the texted draft does not open (${tap.status})`);
  must(await count('SELECT COUNT(*) AS n FROM invoice_copy_sends WHERE invoice_id = ?1', id) === 0, 'a draft text is logged as a copy sent');
  const marked = await manual('Testa Marked');
  const second = await G.ensureCode(s.db, marked);
  await s.post(`/admin/invoices/${marked}/status`, { action: 'texted' });
  must((await visit(second)).status === 200, 'Mark as sent does not open the page');
}
{
  // Paid after setup: the due day is the setup day, so nothing calls it late before the next morning.
  const N = await mod('functions/_lib/notpaid.mjs');
  const got = await s.siteRequest({ service: 'party', party_event: 'Birthday', party_where: 'Home', event_date: day(6), location: 'Bartlett', name: 'Testa Afterpay', phone: '901-555-0142', email: 'testa.afterpay@example.com' });
  must(got.row, 'the TEST request did not arrive');
  const key = got.row.request_key;
  const id = (await s.one('SELECT id FROM invoices WHERE request_key = ?1', key)).id;
  await s.db.prepare('DELETE FROM bookings WHERE request_key = ?1').bind(key).run();
  const dueDay = async () => (await invoiceRow(id)).due_date;
  const after = { r: s.rk(key), customer_name: 'Testa Afterpay', customer_email: 'testa.afterpay@example.com', due_date: day(2), line_desc: ['Party setup'], line_qty: ['1'], line_price: ['260.00'], line_note: [''], line_refundable: ['0'], agree_fields: '1', balance_when: 'after' };
  const newDay = (date) => s.post('/admin/requests/edit/event-date', { r: s.rk(key), date });
  await edit(id, after);
  must(await dueDay() === day(6), `after setup, saved with no booking yet: due ${await dueDay()}, the job is ${day(6)}`);
  await newDay(day(8));
  must(await dueDay() === day(8), `a later new date leaves an after-setup draft due early (${await dueDay()})`);
  await s.post(`/admin/invoices/${id}/send`, { confirm: 'yes' });
  must(await dueDay() === day(8), `sending moved the due day (${await dueDay()})`);
  const row = await invoiceRow(id);
  must(N.nextDue(row, 0, day(8)).words === 'Due today' && N.nextDue(row, 0, day(9)).words === '1 day late', 'called late on the wrong morning');
  await newDay(day(11));
  must(await dueDay() === day(11), `a later new date leaves a sent after-setup invoice due early (${await dueDay()})`);
  const setup = await s.one("SELECT id FROM bookings WHERE request_key = ?1 AND kind = 'party_setup'", key);
  await s.post(`/admin/calendar/bookings/${setup.id}/move`, { date: day(13) });
  must(await dueDay() === day(13), `moving the setup booking leaves the due day behind (${await dueDay()})`);
  // Saved with a typed earlier due date: the setup day wins again.
  await edit(id, after);
  must(await dueDay() === day(13), `an earlier typed due date stands on an after-setup invoice (${await dueDay()})`);
  await edit(id, { ...after, balance_when: 'before' });
  must(await dueDay() === day(2), 'paid before setup: her due date is changed');
  await s.post(`/admin/calendar/bookings/${setup.id}/move`, { date: day(14) });
  must(await dueDay() === day(2), `paid before setup: a moved booking changes the due date (${await dueDay()})`);
}
{
  const id = await manual('Testa Editor');
  const shown = (await s.get(`/admin/invoices/${id}/edit`)).text;
  must(['agree_fields', 'balance_when', 'setup_start', 'ready_by', 'own_contract'].every((n) => shown.includes(`name="${n}"`)), 'the editor lacks a choice');
  must(!shown.includes('name="link_off"') && !shown.includes('name="ask_id"'), 'the editor offers a link or ID choice with none to act on');
  await edit(id, { agree_fields: '1', balance_when: 'after', setup_start: '10:00', ready_by: '13:00', ready_by_from: '', own_contract: '1' });
  let row = await invoiceRow(id);
  must(row.balance_when === 'after' && row.setup_start === '10:00' && row.ready_by === '13:00' && row.own_contract === 1 && row.ask_id === null, 'the editor choices are not saved');
  await edit(id);
  row = await invoiceRow(id);
  must(row.balance_when === 'after' && row.ready_by === '13:00' && row.own_contract === 1, 'a save without the choices wiped them');
  await edit(id, { agree_fields: '1', balance_when: 'x<y', setup_start: '99:99', ready_by: '15:00', ready_by_from: '15:00' });
  row = await invoiceRow(id);
  must(row.balance_when === 'before' && row.setup_start === '' && row.ready_by === '' && row.own_contract === 0, 'forged or untouched values were stored');
  const code = await G.ensureCode(s.db, id);
  await G.markOpened(s.db, id);
  must((await s.get(`/admin/invoices/${id}/edit`)).text.includes('name="link_off"'), 'no way to turn the link off');
  await edit(id, { agree_fields: '1', link_off: '1' });
  must((await invoiceRow(id)).agree_code === null && (await visit(code)).status === 404, 'Turn off this link does not close it');
}
{
  // The home page card for a request.
  const sent = await s.siteRequest({ service: 'rentals', name: 'Testa Card', phone: '901-555-0100', email: 'card@example.com', games: ['giant-uno'], duration: 'day', rental_date: day(33), pickup_when: 'morning', return_when: 'after' });
  const req = (await mod('functions/_lib/requests.mjs'));
  const request = (await req.loadRequests(env)).find((r) => r.key === sent.row.request_key);
  const made = await s.invoiceFor(request);
  await s.db.prepare('UPDATE invoices SET due_date = ?2 WHERE id = ?1').bind(made.id, day(20)).run();
  await s.post(`/admin/invoices/${made.id}/send`, { confirm: 'yes' });
  must((await s.get('/admin/')).text.includes('data-agreement="waiting"'), 'the home card has no waiting line');
  await agree({ code: await G.ensureCode(s.db, made.id) }, 'Testa Card');
  must((await s.get('/admin/')).text.includes('data-agreement="agreed"'), 'the home card does not say Agreed');
}
{
  // The agreement records cannot be read: the invoice still goes, without a link, and the card says so.
  const id = await manual('Testa Broken', { customer_email: 'broken@example.com' });
  const real = env.DB.prepare;
  const quiet = console.error;
  console.error = () => {};
  env.DB.prepare = (sql) => { if (/invoice_agreements/.test(sql)) throw new Error('D1 down'); return real.call(env.DB, sql); };
  const before = env.sent.length;
  let res; let page;
  try {
    res = await s.post(`/admin/invoices/${id}/send`, { confirm: 'yes' });
    page = await s.get(`/admin/invoices/${id}`);
  } finally { env.DB.prepare = real; console.error = quiet; }
  must(env.sent.length === before + 1 && !mailed().includes('/agree/'), `a failed read stopped the send, or sent a link (${res.status})`);
  must(page.status === 200 && !page.text.includes('data-agreement="agreed"'), 'a failed read breaks the invoice page or claims Agreed');
  must((await view(id)).includes('data-agreement="nolink"'), 'the card does not say the link is missing');
}

// The public lines the owner said yes to (24 Dec 2026) stay on the pages, word for word.
{
  const { readFileSync } = await import('node:fs');
  const text = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').replace(/&#39;|&apos;/g, "'");
  const says = {
    'terms-and-conditions.html': [
      'If we cancel your booking or do not show up, we refund everything you paid within 2 business days and you owe nothing more.',
      'The rest is due by the time we arrive to set up, unless your invoice says it is due after setup.',
      'If you agree to an invoice on our agreement page, that page is part of your agreement with us. If it says something different from these Terms, that page wins.',
    ],
    'privacy-policy.html': [
      'We delete your photo ID 90 days after your job is done and paid, or cancelled. If a payment, return or problem is still open, we may keep it until that is settled. Want it deleted sooner? Just ask.',
      'When you agree to an invoice online, we keep the name you typed, the time, the agreement you saw, and the internet address and browser it came from, as our record of the agreement.',
    ],
    'rules.html': ['We delete your photo ID 90 days after your job is done and paid, or cancelled. If a payment, return or problem is still open, we may keep it until that is settled. Want it deleted sooner? Just ask.'],
  };
  for (const [file, lines] of Object.entries(says)) for (const line of lines) must(text(file).includes(line), `${file} no longer says: ${line}`);
  for (const file of Object.keys(says)) must(!/by hand|after your final payment/i.test(text(file)), `${file} still says IDs are deleted by hand or after the final payment`);
}

if (fails.length) {
  console.error(`validate_admin_agreement FAILED (${fails.length} of ${checks})`);
  for (const f of fails) console.error(` - ${f}`);
  process.exit(1);
}
console.log(`validate_admin_agreement OK (${checks} checks)`);
