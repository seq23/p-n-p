-- Tries the form_failures caps did not store (reviewer, 9 Dec 2026, PR #260): past 10 rows per
-- connection per hour or 300 a day a try leaves no row, so the hourly request-form watch could not
-- tell a robot flood (each answered "received") from a lost request, and a person's refused try
-- past the cap left no trace. One counter per clock hour (UTC, "YYYY-MM-DD HH") and kind
-- ('robot': nothing typed; 'person'), never any detail of the try. Deleted with form_failures (30 days).
-- Additive: a new table; no existing row changes.
CREATE TABLE IF NOT EXISTS form_failure_skips (
  hour TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('robot', 'person')),
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, kind)
);
