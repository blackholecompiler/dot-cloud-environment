-- Apply only to the separate editorial database.
CREATE TABLE editors (
  fingerprint TEXT PRIMARY KEY CHECK(length(fingerprint) = 64),
  expires INTEGER NOT NULL
) STRICT;

CREATE TABLE sources (
  name TEXT PRIMARY KEY,
  attempted INTEGER NOT NULL,
  succeeded INTEGER,
  state TEXT NOT NULL,
  added INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE leads (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  published INTEGER,
  discovered INTEGER NOT NULL DEFAULT (unixepoch()),
  state TEXT NOT NULL DEFAULT 'new' CHECK(state IN ('new','hold','skip','draft')),
  version INTEGER NOT NULL DEFAULT 0 CHECK(version >= 0),
  reason TEXT,
  event TEXT,
  evidence TEXT,
  body TEXT,
  media TEXT,
  handbook TEXT,
  reviewed INTEGER
) STRICT;
CREATE INDEX inbox ON leads(state, discovered DESC, id DESC);
CREATE UNIQUE INDEX one_draft ON leads(event) WHERE state='draft';

CREATE TABLE submissions (
  digest TEXT PRIMARY KEY,
  handbook TEXT NOT NULL,
  count INTEGER NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
