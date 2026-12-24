-- The agreement page (owner's "yes to all 3", 24 Dec 2026): a private /agree/<code> link per invoice
-- where the customer types their name and taps "I agree". Additive only; every older invoice keeps
-- the defaults and reads as before.
--   balance_when    'before' (default) or 'after' (the rest is paid the day of setup, once looked over)
--   setup_start     optional 'HH:MM'; ready_by optional 'HH:MM' (else the setup booking's time)
--   own_contract    1 = this job signs its own contract, never the button
--   ask_id          NULL = ask for a photo ID when none is on file; 1 ask; 0 do not ask
--   agree_code      the link's secret; NULL = no link (never made, turned off, or voided)
--   agree_opened_at when she texted or sent it, so a texted draft's link opens
--   id_uploads      ID photos added through the link (2 in all)
ALTER TABLE invoices ADD COLUMN balance_when TEXT NOT NULL DEFAULT 'before';
ALTER TABLE invoices ADD COLUMN setup_start TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN ready_by TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN own_contract INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN ask_id INTEGER;
ALTER TABLE invoices ADD COLUMN agree_code TEXT;
ALTER TABLE invoices ADD COLUMN agree_opened_at TEXT;
ALTER TABLE invoices ADD COLUMN id_uploads INTEGER NOT NULL DEFAULT 0;
-- When the operator last saved a change to the invoice (the customer's page says 'updated on').
ALTER TABLE invoices ADD COLUMN edited_at TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS invoices_agree_code ON invoices (agree_code) WHERE agree_code IS NOT NULL;

-- One row per "I agree". Rows are never updated or deleted by any route: a changed invoice gets a
-- new row beside the old one.
CREATE TABLE IF NOT EXISTS invoice_agreements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL,
  typed_name TEXT NOT NULL,
  agreed_at TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL,
  terms_version TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  snapshot TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invoice_agreements_invoice ON invoice_agreements (invoice_id, id);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0038_invoice_agreements');
