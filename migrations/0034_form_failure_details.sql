-- A try that did not go through keeps what the person typed to reach them (owner, 10 Dec 2026:
-- "it should have the actual details of the person in the email for me to quickly view"). Replaces
-- the hash-only design of 0031: name, phone, email, event date, event type and what they asked for,
-- as typed (trimmed and capped), so the alert email and /admin/tried can show who to call back.
-- Never the date of birth, address, notes or a photo. Still deleted with the row at 30 days
-- (functions/_lib/form-failures.mjs purgeOld).
-- form_failure_deletes: one row per try Valerie deletes on /admin/tried (which row, when, how);
-- never a detail of the try. Deleted after 30 days too.
-- schema_version: which migration the database has reached (pinned by validate:schema-version).
-- Additive: new columns (NULL on old rows) and new tables; no existing row changes.
ALTER TABLE form_failures ADD COLUMN name TEXT;
ALTER TABLE form_failures ADD COLUMN phone TEXT;
ALTER TABLE form_failures ADD COLUMN email TEXT;
ALTER TABLE form_failures ADD COLUMN event_date TEXT;
ALTER TABLE form_failures ADD COLUMN event_type TEXT;
ALTER TABLE form_failures ADD COLUMN asked TEXT;
CREATE TABLE IF NOT EXISTS form_failure_deletes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  failure_id INTEGER NOT NULL,
  failure_at TEXT NOT NULL,
  was_test INTEGER NOT NULL DEFAULT 0,
  how TEXT NOT NULL CHECK (how IN ('one', 'all_test')),
  deleted_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_form_failure_deletes_at ON form_failure_deletes(deleted_at);
CREATE TABLE IF NOT EXISTS schema_version (
  migration TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0034_form_failure_details');
