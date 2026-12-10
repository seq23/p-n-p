-- The hourly request-form watch moved onto the pnp-mailer Worker's Cloudflare cron (10 Dec 2026,
-- functions/_lib/request-watch.mjs): GitHub's hourly schedule skipped hours on this account.
-- form_watch_alerts: every alert key it has emailed (try:<id>, 5xx:<hour>, gap:<hour>, skip:<hour>,
--   stop:<reason>:<Central day>), so nothing is emailed twice; emailed_at is the email that covered
--   it (an outage running on in the next hour carries the same time, so it is emailed once a day).
-- form_watch_runs: one row per run (UTC hour), the census and the stop if any: the proof it ran.
-- Times are milliseconds since 1970 (UTC). Counts and keys only, never what a customer typed.
-- form_failures.went_through_at: set by the site when a request from the same email is saved at or
--   after the try (form-failures.mjs markWentThrough); the Worker holds no hash key, so it reads this.
-- Both new tables are cleared after 30 days by the watch itself. Additive: new tables and one new nullable column; no existing row changes.
CREATE TABLE IF NOT EXISTS form_watch_alerts (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  hour TEXT,
  first_at INTEGER NOT NULL,
  emailed_at INTEGER
);
CREATE TABLE IF NOT EXISTS form_watch_runs (
  run_hour TEXT PRIMARY KEY,
  ran_at INTEGER NOT NULL,
  census TEXT,
  alerts INTEGER NOT NULL DEFAULT 0,
  emailed INTEGER NOT NULL DEFAULT 0,
  stop TEXT
);
ALTER TABLE form_failures ADD COLUMN went_through_at TEXT;
