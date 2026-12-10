#!/usr/bin/env node
// Puts the request-form watch's two Worker secrets on pnp-mailer (functions/_lib/request-watch.mjs),
// from the vault, never typed or echoed:
//   CF_ANALYTICS_TOKEN <- vault CLOUDFLARE_ANALYTICS_READ_TOKEN (zone analytics, read only)
//   WATCH_ALERT_TO     <- vault PNP_WATCH_ALERT_TO (the owner's alert inbox, taken from her brain;
//                         never written in this public repo)
// usage (from ~/GitHub/boss-os): npm run -s vault:run -- node <p-n-p>/scripts/ops/set_watch_secrets.mjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'workers', 'pnp-mailer');
const pairs = [['CF_ANALYTICS_TOKEN', 'CLOUDFLARE_ANALYTICS_READ_TOKEN'], ['WATCH_ALERT_TO', 'PNP_WATCH_ALERT_TO']];
const missing = pairs.filter(([, v]) => !String(process.env[v] || '').trim()).map(([, v]) => v);
if (missing.length) { console.error(`NAMED STOP [MISSING_SECRET] not in the vault: ${missing.join(', ')}`); process.exit(2); }
let bad = 0;
for (const [name, from] of pairs) {
  const r = spawnSync('npx', ['wrangler@4.151.0', 'secret', 'put', name], { cwd: dir, input: String(process.env[from]).trim(), encoding: 'utf8' });
  console.log(`${name}: ${r.status === 0 ? 'set' : `FAILED (exit ${r.status})`}`);
  if (r.status !== 0) bad += 1;
}
process.exit(bad ? 1 : 0);
