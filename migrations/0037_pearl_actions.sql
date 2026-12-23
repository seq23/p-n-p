-- Pearl's actions (22 Dec 2026, panel Pearl B). Additive only; no existing row is changed.
-- pearl_actions: one row per card Pearl showed. It is what the tap acts on (the page sends only
--   its id) and the record of who confirmed what, with the values before and after. Deleted after
--   30 days. No full phone number is stored.
CREATE TABLE IF NOT EXISTS pearl_actions (
  id TEXT PRIMARY KEY,
  device TEXT NOT NULL,
  who TEXT NOT NULL,
  tool TEXT NOT NULL,
  request_key TEXT NOT NULL,
  payload TEXT NOT NULL,
  card TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  claimed_at TEXT,
  done_at TEXT,
  before_json TEXT,
  after_json TEXT,
  after_fingerprint TEXT,
  confirmed_by TEXT,
  undone_by TEXT,
  undone_at TEXT
);
CREATE INDEX IF NOT EXISTS pearl_actions_job ON pearl_actions (request_key, status);
-- A note Pearl added and then took back is hidden, never deleted.
ALTER TABLE booking_notes ADD COLUMN hidden_at TEXT;
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0037_pearl_actions');
