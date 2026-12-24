# Scheduled venue checks (MSP-6)

A bounded job re-reads each venue's own site and queues anything a person
should look at. It never edits a listing. **Not activated:** there is no cron
trigger, `VENUE_CHECKS` is unset, and the D1 kill switch ships paused.

## What it does

1. **Plan** (read-only). Candidates, highest priority first:
   1. reported change (pending or queued report on the venue),
   2. suspected closure (a report that mentions closing),
   3. happy hour outside the venue's regular hours (`outsideHours`),
   4. near expiry (checked 76+ days ago, or expired; see `FRESH_DAYS`).
   Venues checked in the last 7 days are skipped unless a newer report exists.
   Venues without a safe website are skipped.
2. **Fetch** the venue's deal URL and website (max two pages), then
   **classify** (`src/lib/venueanalyze.js`): `matches`, `changed`, `closure`,
   `conflict`, `stale`, `no_schedule`, or a failure (`blocked`, `timeout`,
   `error`).
3. **Record** one `check_evidence` row per attempt: source URL, observed
   time (UTC), status, proposed diff (listed vs found) and reason.
4. **Route.** `changed`, `closure`, `conflict` and `matches` become one review
   task in the existing admin queue (a `report` submission with
   `payload.origin = "check"`). `stale`, `no_schedule` and failures are only
   recorded, except for priority 1-2 venues, which still get a task.

## Guarantees

- The job writes only `check_*` tables, `admin_log` and review tasks. It never
  updates `bars` or `happy_hours`; a test compares both tables before and after.
- `last_verified`, `verified`, `deal_source` and `closed` change only through
  the admin editor, as before. A URL that responds, a `matches` result, a
  timeout, a stale page or a chain-wide promotion cannot certify or close.
- A page that says "closed" is `closure` evidence for a person. If the page also
  covers several locations it is a `conflict` instead.
- One pending task per venue (`dedupe_key = check:<bar_id>`, unique while
  pending). Later runs attach evidence to the open task, never a second task and
  never rewriting the task text. Resolving frees the key.
- Task resolution uses the existing buttons (Review → edit bar, Dismiss) and
  `admin_log` records the submission and evidence ids. Reviewing a check task
  does not queue the CoS re-verify and does not withdraw the claim; the editor
  does that if deals change without confirmation.

## Outbound safety (`src/lib/venuefetch.js`)

HTTPS only, hostname must equal the venue website's host (ignoring `www`),
no IP literals, ports, credentials, or `localhost`/`.local`/`.internal`-style
names. Redirects are followed manually (max 3) and each hop must pass the same
check, so an off-host or metadata-address redirect is dropped. `robots.txt` is
read once per host per invocation; disallowed or unreadable means no fetch.
8 s timeout, 512 KB cap, HTML or text only, no cookies, identifying
`User-Agent`.

## Limits (`CONFIG` in `src/lib/venuecheck.js`)

| Limit | Value |
| --- | --- |
| venues per invocation | 8 |
| venues per host per invocation | 2 |
| checks per rolling 24 h | 40 |
| attempts per venue per run | 3 (backoff 1 h, 6 h, 24 h) |
| gap between run starts | 20 h |
| open tasks before only P1-2 proceed | 25 |
| open run expires after | 3 days |

Permanent failures (robots disallow, off-host redirect, 404/410, non-HTML,
oversize) are not retried. Each item is claimed before the fetch, so a crash
counts the attempt and backs off. Runs resume: every invocation continues the
open run's remaining items (`check_items`). A newer report on a venue the run
already checked is re-queued at once.

## Kill switch and modes

- `VENUE_CHECKS` env var: unset/`off` = nothing, `dry` = fetch and report,
  write nothing, `on` = live.
- `/admin/checks` → "Pause all checks" sets `check_control.paused = 1`. Checked
  before every fetch, so it stops a batch in progress. Applies to dry runs too.
- Dry run: set `VENUE_CHECKS=dry` and release the switch; the scheduled
  handler logs the would-be results. Offline demo:
  `node scripts/venue-checks.js` (fixtures only, in-memory DB).

## Schedule (documented, not enabled)

Every two hours, so one run is spread over several small batches:

```jsonc
"triggers": { "crons": ["17 */2 * * *"] }   // wrangler.jsonc
```

The new-run gap and daily cap, not the cron, bound the work. Activation needs
Adam's go-ahead: apply `migrations/0012_venue_checks.sql`, snapshot D1, set
`VENUE_CHECKS=dry`, deploy, resume at `/admin/checks`, review one dry run in
the logs, then `on` and the cron trigger.

## Queue metrics

`/admin/checks` shows open review tasks, oldest open task (days), checks in 24 h
against the cap, evidence counts by status for 7 days, current run items by
state and the last run. Each finished run writes its stats to `check_runs.stats`
and `admin_log` (`checks.run`). Watch for: open tasks near 25 (reviewers behind),
many `blocked`/`timeout` (a host or our egress is being refused), and `changed`
tasks that are always dismissed (parser too eager).

## Rollback

1. Pause at `/admin/checks` and unset `VENUE_CHECKS`; remove the cron trigger.
   This alone stops all outbound fetches.
2. Optional cleanup of open tasks (listings are untouched either way):
   `UPDATE submissions SET status='rejected', resolution='rollback', resolved_at=datetime('now') WHERE dedupe_key LIKE 'check:%' AND status='pending';`
3. Leave `0012` in place; it is additive and holds the evidence. Restoring the
   previous Worker is safe: its admin shows pending check tasks as ordinary
   reports.

## Demonstration (`node scripts/venue-checks.js`, fixtures)

Fixtures cover a changed schedule, a closure notice, conflicting pages, a
chain-wide promotion, a 403 that clears, a timeout that never does, a robots
disallow, an off-host redirect and a stale page. Highlights:

```

== dry run (writes nothing) ==
mode=dry run=null stopped=null finished=false
  P1 moved-tap      changed     done     task=new  Page lists a different happy hour schedule than the site does.
  P2 closing-grill  closure     done     task=new  Official page says the venue has closed. Needs a person to confirm before anything changes.
  P3 night-owl      matches     done     task=new  Page matches the listing. A person must still confirm and date the check.
  P4 aging-pub      matches     done     task=new  Page matches the listing. A person must still confirm and date the check.
  P4 chain-house    conflict    done     task=new  Chain-wide or multi-location page; the schedule is not tied to this address.
  P4 split-brain    conflict    done     task=new  Official pages disagree with each other.

== tick 1 (T+0h) ==
mode=live run=1 stopped=null finished=false
  P1 moved-tap      changed     done     task=new  Page lists a different happy hour schedule than the site does.
  P2 closing-grill  closure     done     task=new  Official page says the venue has closed. Needs a person to confirm before anything changes.
  P3 night-owl      matches     done     task=new  Page matches the listing. A person must still confirm and date the check.
  P4 aging-pub      matches     done     task=new  Page matches the listing. A person must still confirm and date the check.
  P4 chain-house    conflict    done     task=new  Chain-wide or multi-location page; the schedule is not tied to this address.
  P4 split-brain    conflict    done     task=new  Official pages disagree with each other.

== tick 2 (T+0.5h, next batch) ==
mode=live run=1 stopped=null finished=false
  P4 blocked-bar    blocked     retry    task=-  Could not read the page: blocked.
  P4 down-bar       timeout     retry    task=-  Could not read the page: timeout.
  P4 robots-bar     blocked     gave_up  task=-  Could not read the page: robots-disallow.
  P4 stale-bar      stale       done     task=-  Page looks out of date (Last-Modified Mon, 01 Mar 2021 00:00:00 GMT); cannot confirm anything.
  P4 hop-bar        error       gave_up  task=-  Could not read the page: redirect-offsite.

== tick 3 (T+2h, first retries) ==
mode=live run=1 stopped=null finished=false
  P4 blocked-bar    blocked     retry    task=-  Could not read the page: blocked.
  P4 down-bar       timeout     retry    task=-  Could not read the page: timeout.

== tick 4 (T+3h, backoff not elapsed) ==
mode=live run=1 stopped=null finished=false

== tick 5 (T+10h, retries come due) ==
mode=live run=1 stopped=null finished=true
  P4 blocked-bar    matches     done     task=new  Page matches the listing. A person must still confirm and date the check.
  P4 down-bar       timeout     gave_up  task=-  Could not read the page: timeout.

== tick 6 (T+12h, new run too soon) ==
skipped: too-soon

== tick 7 (T+26h, new run, cooldown) ==
mode=live run=2 stopped=null finished=true

== metrics ==
{
 "paused": false,
 "pending": 7,
 "oldestPendingDays": 1,
 "checks24h": 2,
 "perDay": 40,
 "evidence7d": {
  "blocked": 3,
  "changed": 1,
  "closure": 1,
  "conflict": 2,
  "error": 1,
  "matches": 3,
```
