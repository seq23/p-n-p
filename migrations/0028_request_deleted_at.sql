-- Delete a put-away card (owner, 6 Dec 2026: "allow me to delete the test customer cards that are put away
-- or hidden i should be able to delete what i want"). A soft delete: the card leaves every list, and its
-- invoices and payments stay on Money. The Google Form import (INSERT OR IGNORE) can never bring it back.
-- Additive only.
ALTER TABLE requests ADD COLUMN deleted_at TEXT;
