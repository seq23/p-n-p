-- Ask Pearl (22 Dec 2026). Additive only; Pearl changes no record of hers.
-- pearl_usage: the free-model meter. lane = a Workers AI lane (n = neurons on that UTC day,
--   Cloudflare's reset), 'questions' (day = a UTC hour; n = model questions in it) or 'no_model'.
--   Counts only, no customer details. Kept 13 months.
CREATE TABLE IF NOT EXISTS pearl_usage (
  day TEXT NOT NULL,
  lane TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, lane)
);
-- pearl_log: the typed question and what answered it. Deleted after 30 days.
CREATE TABLE IF NOT EXISTS pearl_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  device TEXT NOT NULL DEFAULT '',
  question TEXT NOT NULL,
  tool TEXT NOT NULL,
  lane TEXT NOT NULL DEFAULT '',
  ms INTEGER NOT NULL DEFAULT 0
);
-- pearl_last: the one job each device was just shown, so "her" means something for 10 minutes.
CREATE TABLE IF NOT EXISTS pearl_last (
  device TEXT PRIMARY KEY,
  request_key TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0036_pearl');
