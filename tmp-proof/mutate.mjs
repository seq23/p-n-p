// Undo each guard in turn and prove validate_admin_id_delete_one goes red. Restores every file.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const TEST = 'scripts/validators/validate_admin_id_delete_one.mjs';
const AUTO = 'functions/_lib/id-auto.mjs';
const ADMIN = 'functions/_lib/admin.mjs';
const CAL = 'functions/_lib/admin-calendar.mjs';

// [label, file, [[from, to], ...]]
const M = [
  ['1 storage not connected marks IDs deleted', AUTO, [
    ["if (objects.length && !env.IDS) { console.error('ID_DELETE_FAILED: storage is not connected'); return 'file-failed'; }", ''],
    ['await env.IDS.delete(o); gone.push(o);', 'await env.IDS?.delete(o); gone.push(o);'],
  ]],
  ['2 a failed file delete counts as gone', AUTO, [['await env.IDS.delete(o); gone.push(o);', 'gone.push(o); await env.IDS.delete(o);']]],
  ['3 the files that went stay on the card', AUTO, [['if (gone.length && await takeOffCard(env, key, gone, { now })', 'if (false && await takeOffCard(env, key, gone, { now })']]],
  ['4 a card write failure reads as deleted', AUTO, [["return 'card-failed';\n}", "return 'deleted';\n}"]]],
  ['5 marked deleted while an ID is still on the card', AUTO, [['const last = !first && !extras.length && (all || !(!card.id_object && card.id_file));', 'const last = all || (!first && !extras.length);']]],
  ['6 the card write is unconditional', AUTO, [[' AND id_object IS ?8 AND extra_ids IS ?9 AND id_deleted_at IS NULL', ' AND ?8 IS ?8 AND ?9 IS ?9']]],
  ['7 Delete all IDs shows success on a failure', ADMIN, [["if (state !== 'deleted') {\n    const many", "if (state === 'never') {\n    const many"]]],
  ['8 a deleted card ignores a failed ID delete', CAL, [['if (!await dropIdWithCard(env, key))', 'if (!(await dropIdWithCard(env, key), true))']]],
  ['9 delete all cards ignores a failed ID delete', CAL, [['if (!await dropIdWithCard(env, row.request_key)) { kept += 1; continue; }', 'await dropIdWithCard(env, row.request_key);']]],
  ['10 the cron reports a failed card as deleted', AUTO, [["{ auto: true, now }) !== 'deleted') failed += 1; }", "{ auto: true, now }) === 'never') failed += 1; }"]]],
  ['11 one stuck card stops the cron', AUTO, [["{ auto: true, now }) !== 'deleted') failed += 1; }", "{ auto: true, now }) !== 'deleted') { failed += 1; break; } }"]]],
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
  const said = out.filter((l) => /FAIL|not ok|✗|Error|assert/i.test(l)).slice(0, 3).join(' // ').slice(0, 420) || out.slice(-3).join(' // ').slice(0, 420);
  if (res.status === 0) { survived += 1; console.log(`${label}: SURVIVED (still green)`); } else console.log(`${label}: RED // ${said}`);
}
console.log(`mutations: ${M.length}, survived: ${survived}`);
process.exit(survived ? 1 : 0);
