-- More than one ID on a card (owner, 6 Dec 2026: "i need to be able to upload an additional piece of
-- identification on a customer afer the card has been made"). JSON list of {o: R2 key, t: type}, in the
-- same private bucket as id_object; deleted with it (id-auto.mjs deleteIdNow). Additive only.
ALTER TABLE requests ADD COLUMN extra_ids TEXT;
