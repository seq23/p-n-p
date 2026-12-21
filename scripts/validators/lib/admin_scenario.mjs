// A signed-in admin session over a fresh local database (validators only). Drives the real
// router (functions/_lib/admin.mjs) and the real guard; never touches production.
import { mod, makeDb, makeEnv, call } from './admin_harness.mjs';

export async function session({ db = makeDb() } = {}) {
  const A = await mod('functions/_lib/admin.mjs');
  const LIB = await mod('functions/_lib/admin-library.mjs');
  const { guard } = await mod('functions/_lib/guard.mjs');
  const { issueCookie } = await mod('functions/_lib/auth.mjs');
  const { PRICE_TABLE } = await mod('functions/_lib/prices.mjs');
  const { prefillLines } = await mod('functions/_lib/pricing.mjs');
  const { loadRequests } = await mod('functions/_lib/requests.mjs');
  const util = await mod('functions/_lib/util.mjs');
  const env = makeEnv(db);
  const cookie = (await issueCookie(env)).split(';')[0];
  // Through the guard, like production: guard -> router.
  const routed = (ctx) => guard({ ...ctx, next: () => (new URL(ctx.request.url).pathname.startsWith('/api/admin') ? A.handleApi(ctx) : new URL(ctx.request.url).pathname.startsWith('/designs') ? LIB.handleDesigns(ctx) : A.handleAdmin(ctx)) });
  const get = async (p, { auth = true, headers = {} } = {}) => {
    const r = await call(routed, env, 'GET', p, { headers: { ...(auth ? { Cookie: cookie } : {}), ...headers } });
    return { status: r.status, location: r.headers.get('Location') || '', headers: r.headers, text: await r.text() };
  };
  const post = async (p, form = {}, { auth = true, headers = {} } = {}) => {
    const r = await call(routed, env, 'POST', p, { form, headers: { ...(auth ? { Cookie: cookie } : {}), ...headers } });
    return { status: r.status, location: r.headers.get('Location') || '', text: await r.text() };
  };
  const upload = async (bytes, type) => {
    const r = await call(routed, env, 'POST', '/api/admin/receipts', { raw: bytes, headers: { Cookie: cookie, 'Content-Type': type } });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  const requests = await loadRequests(env);
  const rk = (key) => util.b64urlText(key);
  // Create an invoice from a fixture request the way the editor posts it.
  async function invoiceFor(request, { plan = 'half', go = 'save', deposit = '', email = request.email } = {}) {
    const lines = prefillLines(request, PRICE_TABLE).map((l) => (l.unit_cents === 0 && !l.refundable ? { ...l, unit_cents: 25000 } : l));
    const form = {
      r: rk(request.key), customer_name: request.name, customer_email: email, customer_phone: request.phone, issue_date: '2026-10-18', due_date: '2026-10-22',
      pay_plan: plan, deposit, notes: '', go,
      line_desc: lines.map((l) => l.description), line_qty: lines.map((l) => String(l.qty)), line_price: lines.map((l) => (l.unit_cents / 100).toFixed(2)),
      line_note: lines.map((l) => l.note), line_refundable: lines.map((l) => (l.refundable ? '1' : '0')),
    };
    const res = await post('/admin/invoices', form);
    const id = Number((res.location.match(/\/admin\/invoices\/(\d+)/) || [])[1]);
    return { id, res, lines };
  }
  const one = async (sql, ...args) => db.prepare(sql).bind(...args).first();
  const all = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
  // A request sent through the real public form handler (porchandparty901.com/request).
  const RS = await mod('functions/_lib/request-submit.mjs');
  let ipN = 0;
  // Grazing is retired (21 Dec 2026): the public form refuses it. The old records are still in the database and must still open in
  // /admin, so a scenario that needs one asks for service 'grazing' (or grazing inside multi) and the harness stores the OLD shape:
  // a real party submission through the real handler, then the row is rewritten to what the form used to save (services + answers).
  // This lives in the test harness only; production has no such door.
  const GRAZING_DROP = ['Where is it?', 'Budget', 'Want us to take it down afterwards?', 'What should we decorate?'];
  async function siteRequest(fields, opts = {}) {
    const wantsGraz = fields.service === 'grazing' || (fields.service === 'multi' && [].concat(fields.multi || []).includes('grazing'));
    if (!wantsGraz) return siteRequestLive(fields, opts);
    const pure = fields.service === 'grazing';
    const f = { ...fields };
    if (pure) { f.service = 'party'; f.party_event = fields.grazing_event; f.party_where = 'Home'; f.party_guests = fields.grazing_guests; }
    else { const m = [].concat(fields.multi).filter((x) => x !== 'grazing'); if (!m.includes('party')) m.push('party'); f.multi = m; if (fields.grazing_event && !f.party_event) f.party_event = fields.grazing_event; if (!f.party_where) f.party_where = 'Home'; }
    for (const k of Object.keys(f)) if (k.startsWith('grazing_')) delete f[k];
    const r = await siteRequestLive(f, opts);
    if (!r.row) return r;
    let answers = JSON.parse(r.row.answers || '[]');
    let services = JSON.parse(r.row.services || '[]');
    if (pure) {
      answers = answers.filter((a) => !GRAZING_DROP.includes(a.label));
      const gi = answers.findIndex((a) => a.label === 'How many guests?');
      const extra = [{ group: 'decor', label: 'Should we source the food?', value: fields.grazing_food || 'Yes, include food in my quote' }];
      if (fields.grazing_budget) extra.unshift({ group: 'decor', label: 'Budget', value: fields.grazing_budget });
      answers.splice(gi < 0 ? answers.length : gi + 1, 0, ...extra);
      services = ['grazing'];
    } else {
      const order = [].concat(fields.multi);
      services = order.filter((x) => services.includes(x) || x === 'grazing');
      answers.push({ group: 'decor', label: 'Should we source the food?', value: fields.grazing_food || 'Yes, include food in my quote' });
    }
    await db.prepare('UPDATE requests SET services = ?1, answers = ?2 WHERE request_key = ?3').bind(JSON.stringify(services), JSON.stringify(answers), r.row.request_key).run();
    // The draft the old form would have made is the grazing one: drop the party draft made above and draft again from the old shape.
    const AD = await mod('functions/_lib/auto-draft.mjs');
    for (const inv of await all('SELECT id FROM invoices WHERE request_key = ?1', r.row.request_key)) {
      await db.prepare('DELETE FROM invoice_lines WHERE invoice_id = ?1').bind(inv.id).run();
      await db.prepare('DELETE FROM invoices WHERE id = ?1').bind(inv.id).run();
    }
    await db.prepare('UPDATE request_status SET invoice_id = NULL WHERE request_key = ?1').bind(r.row.request_key).run();
    await AD.makeAutoDraft(env, r.row.request_key);
    return { ...r, row: await db.prepare('SELECT * FROM requests WHERE request_key = ?1').bind(r.row.request_key).first() };
  }
  async function siteRequestLive(fields, { file = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9]), cookie: c = '' } = {}) {
    const fd = new FormData();
    // A porch request carries the porch questions the form requires (owner, 16 Nov 2026); a scenario may override any of them.
    const porchy = fields.service === 'porch' || (fields.service === 'multi' && [].concat(fields.multi || []).includes('porch'));
    const porchDefaults = porchy ? { porch_decor: 'not_sure', porch_address: fields.location || '123 Test Lane, Germantown, TN 38138', porch_size: 'A standard front porch', porch_steps: '1 to 3' } : {};
    const all = { ts: await RS.signTs(env, Date.now() - 10000), agree: 'yes', dob: '1990-02-03', ...porchDefaults, ...fields };
    for (const [k, v] of Object.entries(all)) (Array.isArray(v) ? v : [v]).forEach((x) => { if (x !== undefined && x !== null) fd.append(k, x); });
    if (file) fd.append('id_photo', new File([file], 'id.jpg', { type: 'image/jpeg' }));
    ipN += 1;
    const request = new Request('https://porchandparty901.com/request', { method: 'POST', body: fd, headers: { 'CF-Connecting-IP': `192.0.2.${ipN}`, ...(c ? { Cookie: c } : {}) } });
    const res = await RS.handleRequestPage({ request, env, params: {} });
    const row = fields.email ? await db.prepare('SELECT * FROM requests WHERE email = ?1').bind(fields.email).first() : null;
    return { status: res.status, location: res.headers.get('Location') || '', row, text: res.status === 303 ? '' : await res.text() };
  }
  return { env, db, A, get, post, upload, routed, requests, rk, invoiceFor, one, all, PRICE_TABLE, util, cookie, siteRequest, RS };
}
