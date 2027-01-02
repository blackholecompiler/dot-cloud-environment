-- Private, immutable PNG for a single draft version. No public media URL.
CREATE TABLE IF NOT EXISTS captures (
  lead_id INTEGER NOT NULL,
  version INTEGER NOT NULL,
  digest TEXT NOT NULL CHECK(length(digest)=64),
  png TEXT NOT NULL CHECK(length(png) BETWEEN 1 AND 1048576),
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (lead_id,version),
  FOREIGN KEY (lead_id,version) REFERENCES draft_rank(lead_id,version)
) STRICT;
