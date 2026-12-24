-- Scheduled venue checks (docs/venue-checks.md). Additive; safe to apply before
-- any trigger exists. Nothing here changes bars or happy_hours.
--
-- Review tasks are ordinary 'report' submissions with payload.origin='check',
-- so they land in the existing admin queue. dedupe_key keeps one pending task
-- per venue ('check:<bar_id>'); resolving the task frees the key.
ALTER TABLE submissions ADD COLUMN dedupe_key TEXT;
CREATE UNIQUE INDEX idx_submissions_pending_dedupe ON submissions(dedupe_key)
  WHERE status = 'pending' AND dedupe_key IS NOT NULL;

-- Kill switch. Ships paused; the job also needs VENUE_CHECKS=dry|on in the env.
CREATE TABLE check_control (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO check_control (key, value) VALUES ('paused', '1');

CREATE TABLE check_runs (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','done')),
  stats TEXT                         -- JSON, written when the run finishes
);

-- One row per venue per run: the resumable batch cursor.
CREATE TABLE check_items (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES check_runs(id),
  bar_id INTEGER NOT NULL REFERENCES bars(id),
  reason TEXT NOT NULL CHECK (reason IN ('reported_change','suspected_closure','hh_outside_hours','near_expiry')),
  priority INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','retry','done','gave_up')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  UNIQUE (run_id, bar_id)
);
CREATE INDEX idx_check_items_due ON check_items(run_id, state, priority);

-- Every attempt leaves a row, including failures: it is the rate-limit ledger
-- and the audit trail. submission_id links to the review task, if any.
CREATE TABLE check_evidence (
  id INTEGER PRIMARY KEY,
  run_id INTEGER REFERENCES check_runs(id),
  bar_id INTEGER NOT NULL REFERENCES bars(id),
  submission_id INTEGER REFERENCES submissions(id),
  source_url TEXT,
  observed_at TEXT NOT NULL,         -- UTC
  status TEXT NOT NULL CHECK (status IN
    ('matches','changed','closure','conflict','stale','no_schedule','blocked','timeout','error')),
  proposed_diff TEXT,                -- JSON {listed, found}
  reason TEXT NOT NULL
);
CREATE INDEX idx_check_evidence_bar ON check_evidence(bar_id, observed_at);
CREATE INDEX idx_check_evidence_sub ON check_evidence(submission_id);
