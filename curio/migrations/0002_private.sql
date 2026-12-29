-- One owner per desk. Keep identity and webhook secrets outside the database.
CREATE TABLE controls (
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0,1)),
  changed INTEGER NOT NULL DEFAULT 0,
  message_no INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO controls(slot) VALUES(1);

CREATE TABLE handled (
  update_no INTEGER PRIMARY KEY,
  received INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE INDEX handled_age ON handled(received);

CREATE TABLE interests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  topic TEXT NOT NULL UNIQUE,
  expires INTEGER
) STRICT;

CREATE TABLE feedback (
  lead_id INTEGER NOT NULL REFERENCES leads(id),
  version INTEGER NOT NULL,
  dimension TEXT NOT NULL CHECK(dimension IN ('topic','writing','duplicate')),
  rating TEXT NOT NULL,
  changed INTEGER NOT NULL DEFAULT(unixepoch()),
  update_no INTEGER NOT NULL,
  PRIMARY KEY (lead_id,version,dimension)
) STRICT;
