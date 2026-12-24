// Undo each part of the fix in turn and prove validate_admin_id_delete_one goes red. Restores every file.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const TEST = 'scripts/validators/validate_admin_id_delete_one.mjs';
const ADMIN = 'functions/_lib/admin.mjs';
const CAL = 'functions/_lib/admin-calendar.mjs';

// [label, file, [[from, to], ...]]
const M = [
  ['1 the card is hidden whatever it still names (the old behaviour)', CAL, [[" AND id_object IS NULL AND COALESCE(extra_ids, '[]') = '[]'", '']]],
  ['2 only the added photos are ignored when hiding', CAL, [[" AND COALESCE(extra_ids, '[]') = '[]'", '']]],
  ['3 the upload writes onto a card hidden meanwhile', ADMIN, [["'request_key = ?1 AND deleted_at IS NULL AND id_object IS ?2", "'request_key = ?1 AND id_object IS ?2"]]],
  ['4 the upload writes over a card that changed', ADMIN, [['AND id_object IS ?2 AND extra_ids IS ?3 AND id_deleted_at IS ?4', 'AND ?2 IS ?2 AND ?3 IS ?3 AND ?4 IS ?4']]],
  ['5 the upload takes a card already deleted', ADMIN, [["extra_ids FROM requests WHERE request_key = ?1 AND deleted_at IS NULL').bind(key).first();", "extra_ids FROM requests WHERE request_key = ?1').bind(key).first();"]]],
];

const run = () => spawnSync(process.execPath, ['--no-warnings', TEST], { encoding: 'utf8', timeout: 180000 });
const base = run();
if (base.status !== 0) { console.log(`BASE_RED: ${(base.stdout + base.stderr).slice(-1500)}`); process.exit(1); }
console.log(`base green: ${base.stdout.trim().split('\n').pop()}`);
let survived = 0;
for (const [label, file, edits] of M) {
  const was = fs.readFileSync(file, 'utf8');
  let next = was;
  let missing = '';
  for (const [from, to] of edits) {
    if (next.split(from).length !== 2) missing = from;
    next = next.replace(from, () => to);
  }
  if (missing) { console.log(`${label}: NOT_APPLIED (${missing.slice(0, 80)})`); survived += 1; continue; }
  fs.writeFileSync(file, next);
  let res;
  try { res = run(); } finally { fs.writeFileSync(file, was); }
  const out = (res.stdout + res.stderr).split('\n').filter((l) => l && !/ID_DELETE|ID_DATE|ORPHAN|TURNSTILE/.test(l));
  const head = out.find((l) => /FAILED \(\d+\)/.test(l)) || '';
  const said = [head, ...out.filter((l) => l.startsWith('- ')).slice(0, 2)].join(' // ').slice(0, 420) || out.slice(-3).join(' // ').slice(0, 420);
  if (res.status === 0) { survived += 1; console.log(`${label}: SURVIVED (still green)`); } else console.log(`${label}: RED // ${said}`);
}
console.log(`mutations: ${M.length}, survived: ${survived}`);
process.exit(survived ? 1 : 0);
