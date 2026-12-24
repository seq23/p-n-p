// Every step of validate:release, one at a time, so all reds show at once (the npm chain stops at the first).
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const { scripts } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const steps = [];
const expand = (name) => {
  for (const p of scripts[name].split('&&').map((x) => x.trim())) {
    const m = p.match(/^npm run (?:-s |--silent )?([\w:.-]+)$/);
    if (m) expand(m[1]); else steps.push(p);
  }
};
expand('validate:release');
let red = 0;
for (const name of steps) {
  const res = spawnSync('bash', ['-c', `export PATH="$PWD/node_modules/.bin:$PATH"; ${name}`], { encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) {
    red += 1;
    console.log(`RED ${name}: ${(res.stdout + res.stderr).split('\n').filter((l) => l && !/TURNSTILE_NOT|cancel money not saved/.test(l)).slice(-10).join(' // ').slice(0, 900)}`);
  } else if (/delete|phone|calm|edit-everything|orphan|request-form|help/.test(name)) console.log(`green ${name}`);
}
console.log(`release steps: ${steps.length}, red: ${red}`);
process.exit(red || steps.length < 20 ? 1 : 0);
