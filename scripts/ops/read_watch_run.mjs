#!/usr/bin/env node
// Reads the request-form watch's newest run from production D1 (form_watch_runs, migration 0033) and
// appends one line to ~/Library/Logs/pnp-watch-runs.log, the read-only proof the Worker cron ran:
//   WATCH_RUN <UTC hour> stop=<reason|none> answers=<n> received=<n> saved=<n> alerts=<n> emailed=<n>
// Counts only, never what a customer typed. --wait waits (at most 70 minutes) for the next :24 UTC,
// so the :20 cron has run. Exit 0 = a run with no stop in the last 2 hours; 2 = NAMED STOP
// [NO_WATCH_RUN] or [WATCH_STOPPED]; it never passes having read nothing.
// usage (a signed-in wrangler): node scripts/ops/read_watch_run.mjs [--wait]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LOG = path.join(os.homedir(), 'Library', 'Logs', 'pnp-watch-runs.log');
if (process.argv.includes('--wait')) {
  const now = Date.now(); const hour = Math.floor(now / 3600000) * 3600000;
  let at = hour + 24 * 60000; if (at <= now) at += 3600000;
  await new Promise((r) => setTimeout(r, Math.min(at - now, 70 * 60000)));
}
const say = (line, code) => { fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`); console.log(line); process.exit(code); };
let rows;
try {
  const out = execFileSync('npx', ['wrangler@4.151.0', 'd1', 'execute', 'pnp-admin', '--remote', '--json', '--command', 'SELECT run_hour, ran_at, census, alerts, emailed, stop FROM form_watch_runs ORDER BY run_hour DESC LIMIT 1'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  rows = JSON.parse(out)[0].results;
} catch (e) { say(`NAMED STOP [NO_WATCH_RUN] could not read form_watch_runs: ${String((e && e.message) || e).slice(0, 120)}`, 2); }
const r = rows && rows[0];
if (!r || Date.now() - Number(r.ran_at) > 2 * 3600000) say(`NAMED STOP [NO_WATCH_RUN] newest run ${r ? r.run_hour : 'none'}: the :20 cron has not run in 2 hours`, 2);
const c = JSON.parse(r.census || 'null') || {};
say(`WATCH_RUN ${r.run_hour} stop=${r.stop || 'none'} answers=${c.answers ?? '?'} received=${c.received ?? '?'} saved=${c.saved ?? '?'} alerts=${r.alerts} emailed=${r.emailed}`, r.stop ? 2 : 0);
