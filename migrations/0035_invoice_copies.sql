-- "Send a copy" (22 Dec 2026): every copy of an invoice she sends again, by email or by text,
-- with when and to whom. Additive only. The invoice's own row (sent_at, status, reminded_at)
-- is never touched by a copy. send_key is made by the confirm screen: the second tap of a
-- double tap carries the same key, finds this row and sends nothing.
-- state: 'sending' (claimed, not finished), 'sent' (the mailer accepted it), 'opened' (a text:
-- we only know the share menu or the PDF was opened on her phone, never that it was delivered).
CREATE TABLE IF NOT EXISTS invoice_copy_sends (
  send_key TEXT PRIMARY KEY,
  invoice_id INTEGER NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email','text')),
  to_email TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL CHECK (state IN ('sending','sent','opened')),
  sent_copy_id INTEGER,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invoice_copy_sends_invoice ON invoice_copy_sends (invoice_id);
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0035_invoice_copies');
