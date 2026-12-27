CREATE TABLE IF NOT EXISTS paired_browser (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64 AND fingerprint NOT GLOB '*[^a-f0-9]*'),
  expires INTEGER NOT NULL DEFAULT (unixepoch() + 172800)
) STRICT;
