-- One version of a hold or skip. No default vote or implicit preference.
CREATE TABLE IF NOT EXISTS decisions (
  lead_id INTEGER NOT NULL REFERENCES leads(id),
  version INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('hold','skip')),
  reason TEXT NOT NULL,
  headline TEXT,
  verdict TEXT CHECK(verdict IN ('agree','worth')),
  note TEXT,
  requested INTEGER NOT NULL DEFAULT 0 CHECK(requested IN (0,1)),
  changed INTEGER NOT NULL DEFAULT 0,
  update_no INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (lead_id,version)
) STRICT;
