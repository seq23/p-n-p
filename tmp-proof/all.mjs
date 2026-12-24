// Every step of validate:release, one at a time, so all reds show at once (the npm chain stops at the first).
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const { scripts } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const steps = [];
const expand = (name) => {
  const parts = scripts[name].split('&&').map((x) => x.trim());
  if (parts.every((p) => /^npm run [\w:.-]+$/.test(p))) for (const p of parts) expand(p.slice(8));
  else steps.push(name);
};
expand('validate:release');
let red = 0;
for (const name of steps) {
  const res = spawnSync('npm', ['run', '-s', name], { encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) {
    red += 1;
    console.log(`RED ${name}: ${(res.stdout + res.stderr).split('\n').filter(Boolean).slice(-10).join(' // ').slice(0, 900)}`);
  } else if (/delete|phone|calm|edit-everything|orphan|request-form|help/.test(name)) console.log(`green ${name}`);
}
console.log(`release steps: ${steps.length}, red: ${red}`);
process.exit(red || steps.length < 20 ? 1 : 0);
