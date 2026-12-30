-- Metadata belongs to the exact draft revision that was evaluated.
CREATE TABLE IF NOT EXISTS draft_rank (
  lead_id INTEGER NOT NULL REFERENCES leads(id),
  version INTEGER NOT NULL,
  details TEXT NOT NULL CHECK(json_valid(details)),
  PRIMARY KEY (lead_id,version)
) STRICT;
CREATE INDEX IF NOT EXISTS daily_drafts ON leads(state,reviewed);
