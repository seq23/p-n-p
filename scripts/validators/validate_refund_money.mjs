// A refund never counts as a paid deposit, and the money she reads is payments less refunds.
// Invented rows only, on the real SQL, the real outreach route, the real email and the real pages.
// A damage deposit going back is the one refund that does not un-pay a job: it was only held.
import assert from 'node:assert/strict';
import { makeDb, makeEnv, mod } from './lib/admin_harness.mjs';
import { session } from './lib/admin_scenario.mjs';

const O = await mod('functions/_lib/outreach.mjs');
const L = await mod('functions/_lib/ledger.mjs');
const W = await mod('functions/_lib/weekly.mjs');
const E = await mod('functions/_lib/todo-email.mjs');
const M = await mod('functions/_lib/money.mjs');

let checks = 0;
const check = async (name, fn) => {
  try { await fn(); checks += 1; } catch (error) { console.error(`FAIL: ${name}`); throw error; }
};

// One corporate job in the season with one invoice: `due` is the deposit asked for, `lines` the
// invoice lines, `pays` rows of [cents, kind, note, voided].
const LINE = [{ qty: 1, unit_cents: 10000, refundable: 0 }];
function job(db, n, { due = 5000, lines = LINE, pays = [], status = 'sent', received = '2027-01-05' } = {}) {
  db.raw.prepare("INSERT INTO requests (request_key,source,submitted_at,corporate,is_test,answers) VALUES (?,'site','2027-01-02T12:00:00Z',1,0,?)")
    .run(`r${n}`, JSON.stringify([{ label: 'Event date', value: '2027-04-01' }]));
  db.raw.prepare("INSERT INTO invoices (id,number,request_key,issue_date,due_date,deposit_due_cents,status,customer_name) VALUES (?,?,?,'2027-01-02','2027-01-09',?,?,'Fixture Company')")
    .run(n, `FIX-${n}`, `r${n}`, due, status);
  lines.forEach((l, i) => db.raw.prepare("INSERT INTO invoice_lines (invoice_id,position,description,qty,unit_cents,refundable) VALUES (?,?,'Fixture',?,?,?)").run(n, i, l.qty, l.unit_cents, l.refundable));
  for (const [cents, kind = 'payment', note = '', voided = false] of pays) {
    db.raw.prepare('INSERT INTO payments (invoice_id,amount_cents,received_on,kind,note,voided_at) VALUES (?,?,?,?,?,?)')
      .run(n, cents, received, kind, note, voided ? '2027-01-06' : null);
  }
}
const counted = (db, n) => db.raw.prepare(`${O.CORPORATE_SQL} AND r.request_key = ?`).get(`r${n}`).n;

// 1. The stop: which jobs have paid their deposit.
const CASES = [
  ['a paid deposit counts', { pays: [[5000]] }, 1],
  ['a fully refunded deposit reads as unpaid', { pays: [[5000], [5000, 'refund']] }, 0],
  ['a part refund below the deposit reads as unpaid', { pays: [[5000], [1, 'refund']] }, 0],
  ['a part refund that still covers the deposit counts', { pays: [[10000], [5000, 'refund']] }, 1],
  ['a refund bigger than the payment reads as unpaid', { pays: [[5000], [9000, 'refund']] }, 0],
  ['a refund with no payment reads as unpaid', { pays: [[5000, 'refund']] }, 0],
  ['a voided payment with a refund left behind reads as unpaid', { pays: [[5000, 'payment', '', true], [5000, 'refund']] }, 0],
  ['a voided refund is not taken off', { pays: [[5000], [5000, 'refund', '', true]] }, 1],
  ['damage money kept is neither a payment nor a refund', { pays: [[4000], [1000, 'deposit_kept']] }, 0],
  ['no deposit asked: paid in full then part refunded reads as unpaid', { due: 0, pays: [[10000], [100, 'refund']] }, 0],
  ['no deposit asked: paid in full counts', { due: 0, pays: [[10000]] }, 1],
];
{
  const db = makeDb();
  for (const [i, [name, spec, want]] of CASES.entries()) {
    job(db, i + 1, spec);
    await check(name, () => assert.equal(counted(db, i + 1), want));
  }
}

// 2. The damage deposit going back, recorded the way /admin records it, leaves a paid job paid.
{
  const db = makeDb();
  const lines = [...LINE, { qty: 1, unit_cents: 5000, refundable: 1 }];
  job(db, 1, { due: 0, lines, pays: [[15000]] });
  const invoice = db.raw.prepare('SELECT * FROM invoices WHERE id = 1').get();
  const rows = db.raw.prepare('SELECT * FROM invoice_lines WHERE invoice_id = 1').all();
  await check('the damage deposit going back is recorded as a refund', async () => {
    assert.equal((await L.recordDepositOutcome(db, invoice, rows, 'refund', 5000)).amount, 5000);
    assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM payments WHERE kind = 'refund' AND voided_at IS NULL").get().n, 1);
  });
  await check('a returned damage deposit does not un-pay the job', () => assert.equal(counted(db, 1), 1));
}

// 3. The real route: four paid jobs stop the season; one refunded deposit starts it again.
{
  const db = makeDb(); const env = makeEnv(db); env.PNP_OUTREACH_TOKEN = 'test-only-token-with-at-least-thirty-two-characters';
  for (let n = 1; n <= 4; n++) job(db, n, { pays: [[5000]] });
  const status = async () => {
    const res = await O.handleOutreach({ request: new Request('https://example.com/api/outreach/status', { headers: { Authorization: `Bearer ${env.PNP_OUTREACH_TOKEN}` } }), env }, 'status', new Date('2027-01-08T18:00:00Z'));
    assert.equal(res.status, 200);
    return res.json();
  };
  await check('four paid deposits stop the season', async () => {
    const s = await status();
    assert.equal(s.corporate_booked, 4);
    assert.match(String(s.stopped), /Four corporate jobs/);
  });
  db.raw.prepare("INSERT INTO payments (invoice_id,amount_cents,received_on,kind) VALUES (4,5000,'2027-01-07','refund')").run();
  await check('a refunded deposit no longer counts toward the stop', async () => {
    const s = await status();
    assert.equal(s.corporate_booked, 3);
    assert.doesNotMatch(String(s.stopped), /Four corporate jobs/);
  });
}

// 4. The Monday words: last week's payments less refunds, a week that gave back more than it took included.
{
  const week = async (pays) => {
    const db = makeDb();
    job(db, 1, { pays, received: '2026-12-30' });
    const d = await E.todoData(db, '2027-01-04', Date.parse('2027-01-04T13:00:00Z'), { includeWeek: true });
    return { d, last: await W.weeklyData(db, '2027-01-04', Date.parse('2027-01-04T13:00:00Z')) };
  };
  for (const [name, pays, cents, words] of [
    ['a week with a part refund', [[10000], [2500, 'refund'], [700, 'deposit_kept'], [900, 'refund', '', true]], 7500, '$75'],
    ['a week that gave back more than it took', [[10000], [13000, 'refund']], -3000, '-$30'],
    ['a week whose money all went back', [[10000], [10000, 'refund']], 0, '$0'],
  ]) {
    const { d, last } = await week(pays);
    await check(`${name}: the figure`, () => { assert.equal(last.last.received, cents); assert.equal(d.week.moneyIn, cents); });
    await check(`${name}: the row she reads`, () => {
      const row = E.WEEK_ROWS(d.week).find(([label]) => label.startsWith('Money in'));
      assert.deepEqual(row, ['Money in last week, less refunds', words]);
      assert.ok(E.renderTodo(d).text.includes(`- Money in last week, less refunds: ${words}`));
    });
  }
}

// A tips read that fails is "not read" on Monday and an error on the Money tab, never $0.
{
  const db = makeDb();
  db.raw.exec('DROP TABLE tips');
  await check('a failed tips read is not shown as $0 on Monday', async () => {
    const d = await E.todoData(db, '2027-01-04', Date.parse('2027-01-04T13:00:00Z'), { includeWeek: true });
    assert.deepEqual(E.WEEK_ROWS(d.week).find(([label]) => label === 'Tips'), ['Tips', 'not read']);
  });
  await check('a failed tips read stops the money figures', () => assert.rejects(M.loadMoneyData(db), /tips/));
}

// 5. The Money tab: the headline, the month list and the rows behind the figure agree.
{
  const s = await session();
  const lines = [...LINE, { qty: 1, unit_cents: 5000, refundable: 1 }];
  job(s.db, 1, { due: 0, lines, pays: [[15000]] });
  s.db.raw.prepare("INSERT INTO payments (invoice_id,amount_cents,received_on,kind,note) VALUES (1,5000,'2027-01-08','refund',?)").run(L.DAMAGE_RETURNED);
  // A cancelled job: 100 came in, 30 went back, 70 was kept. Only the 30 comes off, both ways.
  job(s.db, 2, { status: 'void', pays: [[10000], [3000, 'refund', 'job cancelled: money refunded (on Cancel)'], [7000, 'deposit_kept', 'job cancelled: money kept (on Cancel)']] });
  const page = async (p) => { const res = await s.get(p); assert.equal(res.status, 200, p); return res.text; };
  const figure = (html) => (html.match(/data-total="received">([^<]*)</) || [])[1];
  const januaryInList = (html) => (html.match(/data-year-list>[\s\S]*?January[\s\S]*?<td class="amt">([^<]*)</) || [])[1];
  const data = await M.loadMoneyData(s.db);
  const totals = M.periodTotals(data, '2027-01');
  await check('with deposits in, money in is payments less every refund', () => assert.equal(M.moneyInOf(totals, true), 17000));
  await check('with deposits out, the returned damage deposit is not taken off twice', () => assert.equal(M.moneyInOf(totals, false), 17000));
  const inHtml = await page('/admin/money?month=2027-01&deposits=in');
  await check('the deposits-in figure has the refund taken off and says so', () => {
    assert.equal(figure(inHtml), '$170.00');
    assert.match(inHtml, /less \$80\.00 refunded/);
    assert.ok(!inHtml.includes('(given back later)'), 'a deposit already given back is not promised later');
    assert.ok(!inHtml.includes('includes $50.00 deposit'), 'a deposit already given back is not called included');
  });
  await check('the month list shows the same figure', () => assert.equal(januaryInList(inHtml), '$170.00'));
  const outHtml = await page('/admin/money?month=2027-01');
  await check('with deposits out, a cancelled job refund is named under the figure', () => assert.match(outHtml, /less \$30\.00 refunded/));
  await check('the deposits-out figure and month list agree', () => {
    assert.equal(figure(outHtml), '$170.00');
    assert.equal(januaryInList(outHtml), '$170.00');
  });
  const detail = await page('/admin/money/detail?month=2027-01&what=received&deposits=in');
  await check('the rows behind the figure include the refund as a minus', () => {
    assert.match(detail, /-\$50\.00/);
    assert.match(detail, /\$150\.00/);
  });
}

// 6. The words under the figure: a deposit still held, and one kept for damage.
{
  const lines = [...LINE, { qty: 1, unit_cents: 5000, refundable: 1 }];
  const under = async (more, query = '&deposits=in') => {
    const s = await session();
    job(s.db, 1, { due: 0, lines, pays: [[15000], ...more] });
    const res = await s.get(`/admin/money?month=2027-01${query}`);
    assert.equal(res.status, 200);
    return res.text;
  };
  await check('a held deposit is still named, even when a part of the charge was refunded', async () => {
    const html = await under([[700, 'refund']]);
    assert.match(html, /includes \$50\.00 deposit \(given back later\)/);
    assert.match(html, /less \$7\.00 refunded/);
  });
  await check('a deposit kept for damage is not promised later', async () => {
    const html = await under([[5000, 'deposit_kept']]);
    assert.match(html, /includes \$50\.00 deposit kept for damage/);
    assert.ok(!html.includes('(given back later)'));
  });
  await check('with deposits out, a kept one is not called left out', async () => {
    assert.ok(!(await under([[5000, 'deposit_kept']], '')).includes('leaves out'));
  });
}

assert.ok(checks > 0, 'zero checks ran');
console.log(`refund money: ${checks} checks passed`);
