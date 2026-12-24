// Undo each fix of PR 322 in turn, in a private copy of the worktree, and see its validator go red.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const W = process.cwd();
const P = 'functions/_lib/pearl-views.mjs';
const PEARL = 'validate_pearl.mjs';
const WATCH = 'validate_request_form_watch.mjs';
const JOBS = 'validate_admin_missed_jobs.mjs';
const MUT = [
  ['banner: the sentence shares the line with the buttons again', 'functions/_lib/views.mjs', '.mstrip .mrow .st,.ystrip .yrow .st{flex:1 0 100%}', '', JOBS],
  ['item 7: the thread is also kept as plain text', P, "store.setItem(STORE,base(iv)+'.'+base(new Uint8Array(c)))", "(store.setItem(STORE,base(iv)+'.'+base(new Uint8Array(c))),store.setItem(STORE+'_plain',JSON.stringify(kept)))", PEARL],
  ['item 7: sign-out does not wipe', P, "f.getAttribute('action')==='/admin/logout')wipe();", "f.getAttribute('action')==='/admin/nowhere')wipe();", PEARL],
  ['item 7: the sign-in page does not remove the thread', 'functions/_lib/views.mjs', "<script>try{sessionStorage.removeItem('pnp_pearl')}catch(e){}</script>", '', PEARL],
  ['item 7: the key does not depend on the sign-in cookie', 'functions/_lib/auth.mjs', '`pearl-thread:${value}`', "'pearl-thread:'", PEARL],
  ['item 7: a settled card comes back tappable', P, 'if(c.entry){c.entry.done=text;save();}', '', PEARL],
  ['item 7: a lost question says nothing after a reload', P, "say('pearlher',[el('p',null,'No answer came back. Ask again.')]);", '', PEARL],
  ['item 8: waits ten times longer before saying so', P, "ko(new Error('slow'));},30000)", "ko(new Error('slow'));},300000)", PEARL],
  ['item 10: the note is not on the panel', P, '<p class="pearlnote">${PEARL_NOTE}</p>', '', PEARL],
  ['item 9: not sure offers no buttons', 'functions/_lib/pearl.mjs', ', buttons: await nearest(db, reply, ctx) };', ' };', PEARL],
  ['item 9: days with no model never signal', 'functions/_lib/pearl.mjs', 'down >= 3 ||', 'down >= 99 ||', WATCH],
  ['item 9: many not sure never signals', 'functions/_lib/pearl.mjs', 'unsure * 4 > asked', 'unsure * 4 > asked * 99', WATCH],
  ['item 9: the watch never sends the Pearl email', 'functions/_lib/request-watch.mjs', 'await pearlAlert(env.DB, { nowMs, owner, send, log });', 'void 0;', WATCH],
];
let red = 0;
for (const [name, file, from, to, validator] of MUT) {
  const at = `${W}/${file}`;
  const was = fs.readFileSync(at, 'utf8');
  if (was.split(from).length !== 2) { console.log('BAD ANCHOR |', name, '|', was.split(from).length - 1); continue; }
  try {
    fs.writeFileSync(at, was.replace(from, () => to));
    const r = spawnSync('node', ['--no-warnings', `scripts/validators/${validator}`], { cwd: W, encoding: 'utf8', timeout: 500000 });
    const out = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => l.trim() && !/TURNSTILE/.test(l));
    const first = out.find((l) => l.startsWith('- ')) || out.find((l) => /Error|FAIL/.test(l)) || out[0] || '';
    if (r.status !== 0) red += 1;
    console.log(r.status === 0 ? 'STILL GREEN' : 'red', '|', name, '|', validator, '|', first.slice(0, 150));
  } finally { fs.writeFileSync(at, was); }
}
console.log(`${red}/${MUT.length} red`);
process.exit(red === MUT.length ? 0 : 1);
