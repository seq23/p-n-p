// Undo each money fix in turn and run its test: every row must go red. The file is always restored.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const W = process.cwd();
const L = 'functions/_lib/ledger.mjs';
const MUT = [
  ['R2: the batch run as two separate saves', L, 'const [, r] = await db.batch([\n    db.prepare(`UPDATE invoices', 'const [, r] = await ((a) => a.reduce(async (p, st) => [...(await p), await st.run()], Promise.resolve([])))([\n    db.prepare(`UPDATE invoices'],
  ['R2: no plain words when the save fails', 'functions/_lib/admin-endings.mjs', "catch (err) { console.error('cancel money not saved', err && err.message); return {", "catch (err) { throw err; return {"],
  ['R2: the void left out of the batch', L, "db.prepare(`UPDATE invoices SET status='void', updated_at=datetime('now') WHERE id=?1 AND status<>'void' AND ?2 = ${HELD_SQL}`)", "db.prepare(`UPDATE invoices SET updated_at=updated_at WHERE id=?1 AND ?2 = ${HELD_SQL}`)"],
  ['R1: offered after a return is recorded', L, "AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.invoice_id = me.id AND r.kind = 'refund' AND r.voided_at IS NULL)", ''],
  ['R1: live invoice, only the database condition removed (the route still refuses)', L, "WHERE me.id = ?1 AND me.status = 'void' AND p.kind", 'WHERE me.id = ?1 AND p.kind', null, true],
  ['R1: live invoice, only the route check removed (the database still refuses)', 'functions/_lib/admin-money.mjs', "if (!inv || inv.status !== 'void') return redirect(`/admin/invoices/${id}`);\n  const cents = await removeWrittenTwice", "if (!inv) return redirect(`/admin/invoices/${id}`);\n  const cents = await removeWrittenTwice", null, true],
  ['R1: offered on a live invoice, both guards removed', L, "WHERE me.id = ?1 AND me.status = 'void' AND p.kind", 'WHERE me.id = ?1 AND p.kind', ['functions/_lib/admin-money.mjs', "if (!inv || inv.status !== 'void') return redirect(`/admin/invoices/${id}`);\n  const cents = await removeWrittenTwice", "if (!inv) return redirect(`/admin/invoices/${id}`);\n  const cents = await removeWrittenTwice"]],
  ['R1: more records off than the live invoices hold', L, 'AND (SELECT COUNT(*) ${SAME_MONEY}) > (', 'AND (SELECT COUNT(*) ${SAME_MONEY}) * 99 > ('],
  ['R1: any amount counts as the same money', L, ' AND q.amount_cents = p.amount_cents\n  WHERE o.id', '\n  WHERE o.id'],
  ['R1: any customer counts', L, "AND ((o.request_key = me.request_key AND me.request_key <> '') OR", "AND (1 OR (o.request_key = me.request_key AND me.request_key <> '') OR"],
  ['R1: the kept row left counting', L, "AND kind = 'deposit_kept' AND note LIKE '%${CANCEL_TAG}'", "AND kind = 'none' AND note LIKE '%${CANCEL_TAG}'"],
  ['R1: taking it off recorded as a refund', 'functions/_lib/admin-money.mjs', "const cents = await removeWrittenTwice(env.DB, id, Number(form.get('payment')));", "const cents = await recordVoidReturn(env.DB, id, 16000, 16000);"],
  ['R1: no button on the page', 'functions/_lib/views.mjs', "${copy ? confirmStep({ key: 'void.twice'", "${false ? confirmStep({ key: 'void.twice'"],
  ['R1: return question silent on the tax year', 'functions/_lib/views.mjs', ' It shows as a refund on your tax year.`', '`'],
];
// A row marked `held` removes one of two guards: the test must stay green, because the other one
// refuses. Every other row must go red.
let wrong = 0;
for (const [name, file, from, to, also, held] of MUT) {
  const edits = [[file, from, to], ...(also ? [also] : [])].map(([f, a, b]) => ({ at: `${W}/${f}`, a, b }));
  const bad = edits.find((e) => fs.readFileSync(e.at, 'utf8').split(e.a).length !== 2);
  if (bad) { console.log('BAD ANCHOR', name, bad.at); wrong += 1; continue; }
  const was = edits.map((e) => fs.readFileSync(e.at, 'utf8'));
  try {
    for (const e of edits) fs.writeFileSync(e.at, fs.readFileSync(e.at, 'utf8').replace(e.a, () => e.b));
    const r = spawnSync('node', ['--no-warnings', 'scripts/validators/validate_admin_endings.mjs'], { cwd: W, encoding: 'utf8', timeout: 500000 });
    const out = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => !/TURNSTILE|cancel money not saved/.test(l) && l.trim());
    const first = out.find((l) => l.startsWith('- ')) || out.find((l) => /Error/.test(l)) || out[0] || '';
    const green = r.status === 0;
    if (green !== Boolean(held)) wrong += 1;
    console.log(green ? (held ? 'held by the other guard' : 'STILL GREEN') : 'red', '|', name, '|', (out[0] || '').slice(0, 40), '|', first.slice(0, 130));
  } finally { edits.forEach((e, i) => fs.writeFileSync(e.at, was[i])); }
}
console.log(`${MUT.length - wrong}/${MUT.length} rows as expected`);
process.exit(wrong ? 1 : 0);
