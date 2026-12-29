CREATE TABLE IF NOT EXISTS trial_checks (
  slot INTEGER PRIMARY KEY,
  started INTEGER NOT NULL DEFAULT (unixepoch()),
  finished INTEGER,
  state TEXT NOT NULL CHECK(state IN ('paused','running','ok','partial')),
  results TEXT
) STRICT;
