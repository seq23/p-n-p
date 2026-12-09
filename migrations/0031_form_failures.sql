-- Website request tries that did not go through (owner, 9 Dec 2026: a customer said she sent a
-- request and it was not on /admin). Every refused, paused, broken or spam-trapped POST /request
-- leaves one row here, so /admin can show "Tried to send but didn't go through".
-- Private by design: no answers, no name, no phone, no ID photo, no date of birth. Only the time,
-- the field names or check keys that stopped it, the browser family, and keyed hashes of the IP
-- and the typed email (functions/_lib/form-failures.mjs). Rows older than 30 days are deleted.
-- Additive: a new table; no existing row changes.
CREATE TABLE IF NOT EXISTS form_failures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  outcome TEXT NOT NULL,
  reasons TEXT NOT NULL,
  browser TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  email_hash TEXT,
  is_test INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_form_failures_at ON form_failures(at);
CREATE INDEX IF NOT EXISTS idx_form_failures_ip ON form_failures(ip_hash, at);
