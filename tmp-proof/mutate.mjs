// Undo each guard in turn and prove validate_admin_id_delete_one goes red. Restores every file.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const TEST = 'scripts/validators/validate_admin_id_delete_one.mjs';
const AUTO = 'functions/_lib/id-auto.mjs';
const ADMIN = 'functions/_lib/admin.mjs';
const VIEWS = 'functions/_lib/views.mjs';
const GUARD = 'functions/_lib/guard.mjs';

const M = [
  ['1 the card check: any key is accepted', AUTO, 'row.id_object === object || asList(row.extra_ids).some((x) => x && x.o === object)', 'true'],
  ['2 a failed file delete is swallowed', AUTO, "console.error(`ID_DELETE_FAILED: ${String((e && e.message) || e).slice(0, 160)}`); return 'file-failed';", ''],
  ['3 no storage binding marks it deleted', AUTO, "if (!env.IDS) return 'file-failed';\n  try { await env.IDS.delete(object); }", 'try { await env.IDS?.delete(object); }'],
  ['4 the row update is unconditional', AUTO, ' AND id_object IS ?7 AND extra_ids IS ?8', ' AND ?7 IS ?7 AND ?8 IS ?8'],
  ['5 the next ID does not move up', AUTO, 'if (promoted) { const next = extras.shift(); first = next ? next.o : null; type = next ? next.t : null; }', 'if (promoted) { first = null; }'],
  ['6 a Drive photo is forgotten by the last delete', AUTO, ' && !(!row.id_object && row.id_file)', ''],
  ['7 delete-all trusts a stale copy of the card', AUTO, '[row.id_object, ex && ex.id_object, ', '[row.id_object, '],
  ['8 no row per ID', AUTO, 'export const manyIds = (r) => !r.idDeletedAt && ', 'export const manyIds = (r) => false && '],
  ['9 the photo route opens any key', ADMIN, 'row.id_object === o ? { o, t: row.id_type } : extraIds(row).find((e) => e && e.o === o)', '{ o, t: row.id_type }'],
  ['10 the confirm does not name the ID', VIEWS, "'s ID ${n} (${about}) for good?", "'s ID for good?"],
  ['11 storage down reads as deleted', ADMIN, "'file-failed': ['e', \"Couldn't delete that ID, try again.\"],", "'file-failed': ['m', 'That one ID is deleted for good'],"],
  ['12 a failed card update reads as deleted', AUTO, "return 'card-failed';\n}", "return 'deleted';\n}"],
  ['13 the route is open without sign-in', GUARD, 'const open = PUBLIC.some(', "const open = url.pathname.endsWith('/delete-one') || PUBLIC.some("],
  ['14 the admin route deletes the file itself', ADMIN, 'if (key) state = await IA.deleteOneIdNow(', "if (key) await env.IDS.delete(String(form.get('o') || ''));\n    if (key) state = await IA.deleteOneIdNow(", 'scripts/validators/validate_request_form.mjs'],
];

const run = (test = TEST) => spawnSync(process.execPath, ['--no-warnings', test], { encoding: 'utf8', timeout: 180000 });
const base = run();
if (base.status !== 0) { console.log(`BASE_RED: ${(base.stdout + base.stderr).slice(-1500)}`); process.exit(1); }
console.log('base: green');

let survived = 0;
for (const [name, file, from, to, test] of M) {
  const was = fs.readFileSync(file, 'utf8');
  const count = was.split(from).length - 1;
  if (count !== 1) { console.log(`${name} | MUTATION_NOT_APPLIED (${count} matches in ${file})`); survived += 1; continue; }
  fs.writeFileSync(file, was.replace(from, () => to));
  let res;
  try { res = run(test); } finally { fs.writeFileSync(file, was); }
  const lines = (res.stdout + res.stderr).split('\n').map((l) => l.trim()).filter(Boolean);
  const why = lines.filter((l) => /^(-|✗|x )|FAIL|Error/.test(l)).slice(0, 3);
  if (res.status === 0) survived += 1;
  console.log(`${name} | ${res.status === 0 ? 'STAYED GREEN' : 'red'} | ${(why.length ? why : lines.slice(0, 3)).join(' // ').slice(0, 400)}`);
}
console.log(`mutations: ${M.length}, survived: ${survived}`);
process.exit(survived ? 1 : 0);
