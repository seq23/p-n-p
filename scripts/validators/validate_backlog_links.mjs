#!/usr/bin/env node
// The daily authority cycle refuses when a backlog row points at a page that is gone. That check
// ran only in the scheduled job, so retiring a service (#279) merged green and broke the job that
// night. This runs the same reading on every pull request.
import { backlogState } from '../authority_scale/backlog_state.mjs';

const today = process.env.AUTHORITY_RUN_DATE || new Date().toISOString().slice(0, 10);
const { rows, errors } = backlogState(process.cwd(), today);
if (!rows.length) errors.push('the validated backlog is empty, so nothing was checked');
if (errors.length) {
  console.error(`backlog-links: FAIL (${errors.length}); the daily authority cycle would refuse to run`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`backlog-links: OK - ${rows.length} rows, every covering page and draft exists (${rows.filter((r) => r.state === 'retired').length} retired)`);
