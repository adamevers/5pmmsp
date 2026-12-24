-- Owner claims (docs/owner-claims.md). Additive; nothing here touches bars or
-- happy_hours. The public form and owner page stay off until OWNER_CLAIMS=on.
--
-- A claim is ownership only. It never marks a deal verified.
CREATE TABLE claims (
  id INTEGER PRIMARY KEY,
  bar_id INTEGER NOT NULL REFERENCES bars(id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','revoked')),
  contact_name TEXT,                 -- NULLed by the retention purge
  role TEXT,
  email TEXT,
  phone TEXT,
  evidence_url TEXT,
  evidence_note TEXT,
  email_host_match INTEGER NOT NULL DEFAULT 0,  -- email domain == venue site host, at submit
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT,
  resolution TEXT,                   -- admin note
  verify_method TEXT,                -- how admin confirmed ownership (approvals)
  key_hash TEXT,                     -- sha256 of the owner key; NULL unless approved
  purged_at TEXT
);
CREATE INDEX idx_claims_bar ON claims(bar_id, status);
-- One live owner per venue, and one open claim per person per venue.
CREATE UNIQUE INDEX idx_claims_one_owner ON claims(bar_id) WHERE status = 'approved';
CREATE UNIQUE INDEX idx_claims_one_open ON claims(bar_id, email) WHERE status IN ('pending','approved');
CREATE UNIQUE INDEX idx_claims_key ON claims(key_hash) WHERE key_hash IS NOT NULL;

-- Owner edit proposals. bar_id is copied from the claim, never from the request.
-- before/after hold the touched fields when applied, so revert is exact.
CREATE TABLE claim_proposals (
  id INTEGER PRIMARY KEY,
  claim_id INTEGER NOT NULL REFERENCES claims(id),
  bar_id INTEGER NOT NULL REFERENCES bars(id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','applied','rejected','reverted')),
  changes TEXT NOT NULL,             -- JSON
  before TEXT,
  after TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT,
  resolution TEXT
);
CREATE INDEX idx_proposals_bar ON claim_proposals(bar_id, status);
