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
must(/Only%20a%20put-away%20or%20cancelled|Only a put-away or cancelled/.test(decodeURIComponent(notAway.location || '')), `a card that is not put away was deleted: ${notAway.location}`);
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
// Cancelled cards (owner, 6 Dec 2026: "what bout cancelled section?"): Delete this card… on the card
// itself, without putting it away first; a Done card still has none.
{
  const c = s.requests.find((x) => x.key !== r.key && x.email !== r.email) || s.requests[1];
  const crk = b64urlText(c.key);
  await s.db.prepare("INSERT INTO request_status (request_key, status, updated_at) VALUES (?1, 'void', datetime('now')) ON CONFLICT(request_key) DO UPDATE SET status = 'void', archived_at = NULL").bind(c.key).run();
  const main = (await s.get('/admin/')).text;
  const at = main.indexOf(`data-card="${crk}"`);
  const card = at >= 0 ? main.slice(at, main.indexOf('</article>', at)) : '';
  must(/data-ended="cancelled"/.test(main.slice(Math.max(0, at - 400), at + 400)) && card.includes('data-delete-card'), 'a cancelled card has no "Delete this card…"');
  must(!/data-ended="done"[^>]*>[\s\S]*?data-delete-card/.test(main.split('</article>').filter((x) => x.includes('data-ended="done"')).join('</article>')), 'a Done card offers Delete this card…');
  const cy = await s.post('/admin/requests/delete', { r: crk, confirm: 'yes' });
  must(cy.status === 303 && /Deleted/.test(decodeURIComponent(cy.location || '')), `a cancelled card was not deleted: ${cy.location}`);
  must(!(await loadRequests(s.env)).some((x) => x.key === c.key), 'the deleted cancelled card came back on the next read');
}
// Delete all (owner, 6 Dec 2026: "make sure there is a delete all option! for cancelled and for the put away").
{
  const mk = async (n) => { const key = `delall-${n}`; await s.db.prepare(`INSERT INTO requests (request_key, source, submitted_at, services, name, email, phone, answers) VALUES (?1, 'site', datetime('now'), '["porch"]', ?2, ?3, '9015550000', '[]')`).bind(key, `Del All ${n}`, `delall${n}@example.com`).run(); return { key }; };
  const [a, b, c, d] = [await mk(1), await mk(2), await mk(3), await mk(4)];
  for (const x of [a, b]) await s.post('/admin/requests/archive', { r: b64urlText(x.key) });
  await s.db.prepare("INSERT INTO request_status (request_key, status, updated_at) VALUES (?1, 'void', datetime('now')) ON CONFLICT(request_key) DO UPDATE SET status = 'void', archived_at = NULL").bind(c.key).run();
  const pa = (await s.get('/admin/?pa=1')).text;
  const nPut = Number((pa.match(/data-delete-all="putaway"[^>]*>[\s\S]*?Delete all (\d+) put-away card/) || [])[1]);
  const nCx = Number((pa.match(/data-delete-all="cancelled"[^>]*>[\s\S]*?Delete all (\d+) cancelled card/) || [])[1]);
  must(nPut >= 2 && nCx >= 1, `Delete all is missing on Put away (${nPut}) or Cancelled (${nCx})`);
  const keys = async () => new Set((await loadRequests(s.env)).map((x) => x.key));
  const noTap = await s.post('/admin/requests/delete-all', { group: 'putaway', n: String(nPut) });
  must(/Not%20deleted|Not deleted/.test(noTap.location || '') && (await keys()).has(a.key), 'Delete all ran without the second tap');
  const stale = await s.post('/admin/requests/delete-all', { group: 'putaway', n: String(nPut + 1), confirm: 'yes' });
  must(/list%20changed|list changed/.test(stale.location || '') && (await keys()).has(a.key), 'Delete all ran on a count she did not see');
  const yesPut = await s.post('/admin/requests/delete-all', { group: 'putaway', n: String(nPut), confirm: 'yes' });
  let k = await keys();
  must(yesPut.status === 303 && !k.has(a.key) && !k.has(b.key) && k.has(c.key) && k.has(d.key), 'Delete all (put away) did not delete exactly the put-away cards');
  const yesCx = await s.post('/admin/requests/delete-all', { group: 'cancelled', n: String(nCx), confirm: 'yes' });
  k = await keys();
  must(yesCx.status === 303 && !k.has(c.key) && k.has(d.key), 'Delete all (cancelled) did not delete the cancelled cards, or deleted active ones');
}
// A deleted card takes its ID photo with it (review 6 Dec 2026), single and Delete all.
{
  const put = async (n) => { const o = `ids/delid-${n}.jpg`; await s.env.IDS.put(o, new Uint8Array([0xff, 0xd8, 0xff, 0xd9])); const key = `delid-${n}`;
    await s.db.prepare(`INSERT INTO requests (request_key, source, submitted_at, services, name, email, phone, answers, id_object, id_type, extra_ids) VALUES (?1, 'site', datetime('now'), '["porch"]', ?2, ?3, '9015550000', '[]', ?4, 'image/jpeg', ?5)`).bind(key, `Del Id ${n}`, `delid${n}@example.com`, o, JSON.stringify([{ o: `${o}.x`, t: 'image/jpeg' }])).run();
    await s.env.IDS.put(`${o}.x`, new Uint8Array([0xff, 0xd8, 0xff, 0xd9])); return { key, o }; };
  const has = async (o) => Boolean(await s.env.IDS.get(o));
  const one1 = await put(1); const two2 = await put(2);
  await s.post('/admin/requests/archive', { r: b64urlText(one1.key) });
  await s.post('/admin/requests/delete', { r: b64urlText(one1.key), confirm: 'yes' });
  must(!(await has(one1.o)) && !(await has(`${one1.o}.x`)), 'Delete this card left the customer ID photo (or an extra ID) in private storage');
  await s.post('/admin/requests/archive', { r: b64urlText(two2.key) });
  const n = Number(((await s.get('/admin/?pa=1')).text.match(/Delete all (\d+) put-away card/) || [])[1]);
  await s.post('/admin/requests/delete-all', { group: 'putaway', n: String(n), confirm: 'yes' });
  must(!(await has(two2.o)) && !(await has(`${two2.o}.x`)), 'Delete all left a customer ID photo in private storage');
}
// With a filter on, Delete all is not offered (it would act on cards she cannot see).
must(!(await s.get('/admin/?pa=1&f=porch')).text.includes('data-delete-all='), 'Delete all is offered under a filter');
if (errors.length) { console.error(`VALIDATION FAIL: delete a card (${errors.length} of ${checks})`); for (const e of errors) console.error(`- ${e}`); process.exit(1); }
console.log(`validate_admin_delete_card: OK (${checks} checks: Delete on put-away and cancelled cards, second tap required, gone from every list, logged)`);
