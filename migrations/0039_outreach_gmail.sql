-- Outreach sends from a Google mailbox on its own domain (docs/corporate-outreach.md).
-- sent_from: the domain that sent the row (the ramp, the pause and follow-ups are per sending domain;
-- rows from before this migration stay NULL: history, never followed up).
-- thread_id: Gmail's thread, so a follow-up lands in the same conversation in the mailbox.
ALTER TABLE outreach_messages ADD COLUMN sent_from TEXT;
ALTER TABLE outreach_messages ADD COLUMN thread_id TEXT;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0039_outreach_gmail');
