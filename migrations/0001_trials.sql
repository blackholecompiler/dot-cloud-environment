CREATE TABLE IF NOT EXISTS trials (
  label TEXT PRIMARY KEY NOT NULL CHECK (label IN ('A','B','C','D')),
  previous TEXT NOT NULL,
  receipt TEXT NOT NULL UNIQUE,
  created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
) STRICT;
