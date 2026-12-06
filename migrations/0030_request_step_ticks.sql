-- Steps in any order (owner, 6 Dec 2026: "id like the propsoed default order but if i want to check
-- something off or work out of order i can"). A step she ticks by hand on "See all steps" or the
-- Edit page, when nothing else on file can say it is done: the money and invoice steps (Invoice
-- sent, Deposit paid, Paid in full, Deposit given back) and a takedown / pickup with no booking.
-- A hand tick is a NOTE only (functions/_lib/steps.mjs): it never records a payment, never changes
-- an invoice, its balance or its status, and never confirms a request. Untick deletes the row (the
-- card's History keeps the line). Additive: a new table; no existing row changes.
CREATE TABLE IF NOT EXISTS request_step_ticks (
  request_key TEXT NOT NULL,
  step TEXT NOT NULL,
  done_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (request_key, step)
);
