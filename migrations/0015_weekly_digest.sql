-- MSP-18 weekly neighborhood digest. Separate from `subscribers` (occasional
-- news): nothing here is copied from or into that table.
CREATE TABLE digest_subscribers (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  hoods TEXT NOT NULL,                       -- comma list of neighborhood slugs
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','unsubscribed')),
  consent_at TEXT NOT NULL DEFAULT (datetime('now')),
  confirmed_at TEXT,
  unsubscribed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Addresses we must never mail (bounce, complaint, staff). Beats any status.
CREATE TABLE digest_suppressions (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- One row per subscriber per week (Monday, Chicago). The row is the send claim.
CREATE TABLE digest_sends (
  week TEXT NOT NULL,
  subscriber_id INTEGER NOT NULL REFERENCES digest_subscribers(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (week, subscriber_id)
);
