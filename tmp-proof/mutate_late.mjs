// The two fixes made after the first mutation list: undo each in the private copy and see the check go red.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const W = process.cwd();
const MUT = [
  ['a saved text that states an untrue fact is picked for her', 'functions/_lib/pearl-actions.mjs', 'const notYet = q && !ctx.tapped && NOT_YET[q.id];', 'const notYet = null;'],
  ['the model is left to count the date of a named day', 'functions/_lib/pearl.mjs', 'The days from today: ${daysFrom(today)}.', ''],
];
let red = 0;
for (const [name, file, from, to] of MUT) {
  const at = `${W}/${file}`;
  const was = fs.readFileSync(at, 'utf8');
  if (was.split(from).length !== 2) { console.log('BAD ANCHOR |', name, '|', was.split(from).length - 1); continue; }
  try {
    fs.writeFileSync(at, was.replace(from, () => to));
    const r = spawnSync('node', ['--no-warnings', 'scripts/validators/validate_pearl_actions.mjs'], { cwd: W, encoding: 'utf8', timeout: 500000 });
    const out = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => l.trim() && !/TURNSTILE/.test(l));
    const first = out.find((l) => l.startsWith('- ')) || out.find((l) => /Error|FAIL/.test(l)) || out[0] || '';
    if (r.status !== 0) red += 1;
    console.log(r.status === 0 ? 'STILL GREEN' : 'red', '|', name, '|', first.slice(0, 170));
  } finally { fs.writeFileSync(at, was); }
}
console.log(`${red}/${MUT.length} red`);
process.exit(red === MUT.length ? 0 : 1);
