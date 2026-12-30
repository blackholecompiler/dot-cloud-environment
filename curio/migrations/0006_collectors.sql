-- Store validators only after a successful metadata import.
CREATE TABLE IF NOT EXISTS source_cache (
  name TEXT PRIMARY KEY REFERENCES sources(name),
  etag TEXT NOT NULL CHECK(length(etag) BETWEEN 2 AND 200)
) STRICT;

-- A quota warning from one GitHub project also applies to the others.
CREATE TABLE IF NOT EXISTS source_delays (
  provider TEXT PRIMARY KEY,
  retry_at INTEGER NOT NULL,
  streak INTEGER NOT NULL CHECK(streak >= 0)
) STRICT;
