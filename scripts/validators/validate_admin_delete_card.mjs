#!/usr/bin/env node
/**
 * Delete a put-away card (owner, 6 Dec 2026: "allow me to delete the test customer cards that are put away
 * or hidden i should be able to delete what i want"). Proves: a put-away card shows "Delete this card…";
 * nothing is deleted without the second tap (confirm=yes); a card that is not put away is refused; the
 * deleted card leaves every list (Requests, Put away) and never comes back on the next read; it is logged.
 * Rule 0: fewer than 8 checks is a failure.
 */
import { session } from './lib/admin_scenario.mjs';
import { mod } from './lib/admin_harness.mjs';
const { b64urlText } = await mod('functions/_lib/admin-calendar.mjs');
const { loadRequests } = await mod('functions/_lib/requests.mjs');

const errors = []; let checks = 0;
const must = (ok, msg) => { checks += 1; if (!ok) errors.push(msg); };
const s = await session();
const r = s.requests.find((x) => x.email === 'test.renter@example.com') || s.requests[0];
const rk = b64urlText(r.key);
const names = async (path) => (await s.get(path)).text;

const notAway = await s.post('/admin/requests/delete', { r: rk, confirm: 'yes' });
must(/Put%20the%20card%20away%20first|Put the card away first/.test(decodeURIComponent(notAway.location || '')), `a card that is not put away was deleted: ${notAway.location}`);
await s.post('/admin/requests/archive', { r: rk });
const away = await names('/admin/?pa=1');
must(away.includes('data-delete-card') && away.includes('Delete this card…') && away.includes('Yes, delete'), 'a put-away card has no "Delete this card…" with its second tap');
const noTap = await s.post('/admin/requests/delete', { r: rk });
must(/Not%20deleted|Not deleted/.test(noTap.location || ''), `a delete with no "Yes, delete" was not refused: ${noTap.location}`);
must((await s.db.prepare('SELECT deleted_at FROM requests WHERE request_key = ?1').bind(r.key).first()).deleted_at == null, 'the card was deleted without the second tap');
const yes = await s.post('/admin/requests/delete', { r: rk, confirm: 'yes' });
must(yes.status === 303 && /Deleted/.test(decodeURIComponent(yes.location || '')), `the confirmed delete did not report back: ${yes.location}`);
must((await s.db.prepare('SELECT deleted_at FROM requests WHERE request_key = ?1').bind(r.key).first()).deleted_at, 'deleted_at was not set');
const after = await names('/admin/?pa=1');
must(!after.includes(r.name) || !after.includes(r.email), 'the deleted card is still listed under Put away');
must(!(await loadRequests(s.env)).some((x) => x.key === r.key), 'the deleted card came back on the next read');
const ev = await s.db.prepare("SELECT what FROM request_events WHERE request_key = ?1 AND what = 'deleted the card'").bind(r.key).first();
must(!!ev, 'the delete was not logged');

if (checks < 8) errors.push(`Rule 0: only ${checks} checks ran`);
if (errors.length) { console.error(`VALIDATION FAIL: delete a card (${errors.length} of ${checks})`); for (const e of errors) console.error(`- ${e}`); process.exit(1); }
console.log(`validate_admin_delete_card: OK (${checks} checks: Delete only on put-away cards, second tap required, gone from every list, logged)`);
