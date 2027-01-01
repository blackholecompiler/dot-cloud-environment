CREATE TABLE IF NOT EXISTS editor_requests (
  fingerprint TEXT PRIMARY KEY CHECK(length(fingerprint)=64),
  nonce TEXT NOT NULL UNIQUE,
  expires INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS sandbox_once (
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  channel TEXT NOT NULL,
  username TEXT NOT NULL,
  starts INTEGER NOT NULL,
  ends INTEGER NOT NULL CHECK(ends>starts AND ends-starts<=86400),
  after_id INTEGER NOT NULL,
  control_no INTEGER NOT NULL
) STRICT;
