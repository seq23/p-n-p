#!/usr/bin/env node
// Remove ONE marked TEST website request from production after a test submission (the post-land
// form proof, the request-form e2e). It can never touch a real customer's request: testGate()
// refuses any row that is not plainly a test, and every write re-checks the TEST mark in SQL.
//
// A row passes the gate only when ALL of these hold:
//   - the receipt id given on the command line is that row's receipt (one exact row, never a sweep);
//   - its name holds the word TEST in capitals;
//   - its email is a test address (example.com/.org/.net or our own porchandparty901.com);
//   - no payment is recorded against any of its invoices, and every invoice is a draft or void.
// What it does (the same as /admin's "Delete this card", plus what a test leaves behind):
//   deletes its ID photo(s) and inspiration photos from the private bucket, voids its draft
//   invoices, removes its rental bookings and hold, soft-deletes the card (deleted_at: hidden
//   everywhere; the hourly watch still counts it as saved) and writes a line in its History.
//
// usage: node scripts/ops/delete_test_request.mjs <receipt_id> [--yes]
//        without --yes it only prints what it would do. Runs on her Mac with her wrangler login.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const TEST_DOMAINS = ['example.com', 'example.org', 'example.net', 'porchandparty901.com'];
const TEST_SQL = "instr(name, 'TEST') > 0";

// Pure: null when the row may be deleted, else the reason it is refused.
export function testGate(row, { receipt, invoices = [], payments = 0 } = {}) {
  if (!row) return 'no request has that receipt id';
  if (!receipt || row.receipt_id !== receipt) return 'the receipt id does not match the row';
  if (!/\bTEST\b/.test(String(row.name || ''))) return 'the name is not marked TEST in capitals';
  const domain = String(row.email || '').toLowerCase().split('@')[1] || '';
  if (!TEST_DOMAINS.includes(domain)) return `the email is not a test address (${domain || 'none'})`;
  if (payments > 0) return 'a payment is recorded against it';
  const live = invoices.filter((i) => !['draft', 'void'].includes(i.status));
  if (live.length) return `an invoice was sent or paid (${live.map((i) => i.status).join(', ')})`;
  return null;
}

const list = (json) => { try { const v = JSON.parse(json || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

// env: { DB (D1-shaped), IDS ({ delete(key) }) }. Returns { done, refused?, objects, voided }.
export async function deleteTestRequest(env, receipt, { apply = false, log = console.log } = {}) {
  const row = await env.DB.prepare('SELECT request_key, name, email, receipt_id, deleted_at, id_object, extra_ids, inspo_objects FROM requests WHERE receipt_id = ?1').bind(String(receipt || '')).first();
  const invoices = row ? ((await env.DB.prepare('SELECT id, status FROM invoices WHERE request_key = ?1').bind(row.request_key).all()).results || []) : [];
  const pay = row ? await env.DB.prepare('SELECT COUNT(*) AS n FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.request_key = ?1').bind(row.request_key).first() : null;
  const refused = testGate(row, { receipt, invoices, payments: Number((pay && pay.n) || 0) });
  if (refused) { log(`REFUSED: ${refused}. Nothing was changed.`); return { done: false, refused }; }
  const objects = [row.id_object, ...list(row.extra_ids).map((x) => x && x.o), ...list(row.inspo_objects)].filter(Boolean);
  const drafts = invoices.filter((i) => i.status === 'draft').map((i) => i.id);
  log(`${apply ? 'Deleting' : 'Would delete'} TEST request ${receipt}: ${objects.length} private photo(s), ${drafts.length} draft invoice(s) to void, bookings and hold, card ${row.deleted_at ? 'already deleted' : 'soft-deleted'}.`);
  if (!apply) return { done: false, objects: objects.length, voided: 0 };
  for (const o of objects) await env.IDS.delete(o);
  const key = row.request_key;
  const mark = `request_key = ?1 AND request_key IN (SELECT request_key FROM requests WHERE ${TEST_SQL})`;
  await env.DB.prepare(`UPDATE invoices SET status = 'void' WHERE status = 'draft' AND ${mark}`).bind(key).run();
  await env.DB.prepare(`DELETE FROM bookings WHERE ${mark}`).bind(key).run();
  await env.DB.prepare(`DELETE FROM holds WHERE ${mark}`).bind(key).run();
  await env.DB.prepare(`UPDATE requests SET deleted_at = COALESCE(deleted_at, datetime('now')), id_object = NULL, extra_ids = NULL, inspo_objects = NULL, id_deleted_at = COALESCE(id_deleted_at, datetime('now')) WHERE request_key = ?1 AND ${TEST_SQL}`).bind(key).run();
  await env.DB.prepare(`INSERT INTO request_events (request_key, who, what) SELECT ?1, 'test cleanup', 'TEST request deleted (scripts/ops/delete_test_request.mjs): photos, bookings and hold removed, draft invoice voided' WHERE EXISTS (SELECT 1 FROM requests WHERE request_key = ?1 AND ${TEST_SQL})`).bind(key).run();
  log(`DONE: TEST request ${receipt} deleted (${objects.length} photo(s), ${drafts.length} invoice(s) voided).`);
  return { done: true, objects: objects.length, voided: drafts.length };
}

// ---- production adapter (wrangler, her login) -------------------------------------------------------
// D1's CLI takes no bound parameters, so each ?N becomes a quoted SQL literal ('' doubles a quote).
export function inline(sql, args) {
  return sql.replace(/\?(\d+)/g, (_, n) => {
    const v = args[Number(n) - 1];
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    return `'${String(v).replace(/'/g, "''")}'`;
  });
}
function prodEnv() {
  const wr = (args) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 24 });
  const exec = (sql) => JSON.parse(wr(['d1', 'execute', 'pnp-admin', '--remote', '--json', '--command', sql]))[0];
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => (exec(inline(sql, args)).results || [])[0] || null,
    all: async () => ({ results: exec(inline(sql, args)).results || [] }),
    run: async () => exec(inline(sql, args)),
  });
  return { DB: { prepare: (sql) => stmt(sql) }, IDS: { delete: async (k) => { wr(['r2', 'object', 'delete', `pnp-ids/${k}`, '--remote']); } } };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const receipt = process.argv[2];
  if (!receipt || !/^[0-9a-f]{16,64}$/.test(receipt)) { console.log('usage: delete_test_request.mjs <receipt_id> [--yes]'); process.exitCode = 2; } else {
    const out = await deleteTestRequest(prodEnv(), receipt, { apply: process.argv.includes('--yes') });
    process.exitCode = out.refused ? 1 : 0;
  }
}
