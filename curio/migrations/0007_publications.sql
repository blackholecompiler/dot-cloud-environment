-- Only the owner webhook can issue a ten-minute approval card.
CREATE TABLE IF NOT EXISTS post_cards (
  nonce TEXT PRIMARY KEY,
  lead_id INTEGER NOT NULL REFERENCES leads(id),
  version INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  changed INTEGER NOT NULL,
  message_no INTEGER NOT NULL,
  expires INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS card_expiry ON post_cards(expires);

-- An interrupted send stays reserved. Never release it on a timer.
CREATE TABLE IF NOT EXISTS publications (
  event TEXT PRIMARY KEY,
  lead_id INTEGER NOT NULL UNIQUE REFERENCES leads(id),
  version INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  reserved INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('sending','sent','unknown','rejected')),
  message_id INTEGER,
  finished INTEGER,
  CHECK((status='sent' AND message_id IS NOT NULL AND message_id>0)
     OR (status!='sent' AND message_id IS NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS publication_times ON publications(status,finished);
