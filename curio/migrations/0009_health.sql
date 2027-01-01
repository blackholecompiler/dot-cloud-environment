-- One row per current incident type. Only timestamps and state, no message text.
CREATE TABLE IF NOT EXISTS health_alerts (
  kind TEXT PRIMARY KEY CHECK(kind IN ('editor','reviews','delivery','sources')),
  attempted INTEGER NOT NULL,
  delivered INTEGER NOT NULL DEFAULT 0 CHECK(delivered IN (0,1))
) STRICT;
CREATE INDEX IF NOT EXISTS submission_time ON submissions(created);
