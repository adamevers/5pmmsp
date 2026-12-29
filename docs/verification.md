# Deal checks

A reviewer confirms every advertised day, time and deal for this location on
the venue’s own site. Record the check date in Chicago and the exact URL of
the page that states them, in `deal_source`. The URL must match the website
host (ignoring www) and be either a page with a recognizable menu, happy hour,
specials, deals, events, drinks or food path (HTTP or HTTPS), or the venue’s
homepage: `https://host/` exactly, with no path, query string or fragment
(MSP-26). Social and listing hosts, off-site PDFs and opaque paths stay
unverified. The source is read only from `deal_source`; a venue whose
`deal_source` is empty needs recheck whatever its `website` is. This is an
editorial check. The Worker validates the fields and never fetches the page.

`FRESH_DAYS` in `src/lib/verification.js` controls expiry. Day 90 counts, day
91 needs recheck. The database flag records the claim. Only a current claim
appears in Verified. A missing or invalid date cannot establish currency.
Regular hours drive Open now independently; a "to close" window (end -1) is valid evidence. A permanent closure takes the
venue off lists and suppresses open status on its archived page.

## Migration and rollback

Apply `migrations/0011_deal_source.sql` once after 0010, before using the new
editor or seed SQL. It adds one nullable column. Leave existing dates and flags
in place. Do not backfill `deal_source` from `website` or reseed to migrate.
The comment in 0011 ("a homepage alone is not deal evidence") predates MSP-26:
a homepage now counts, but only when it is the recorded `deal_source`. Snapshot D1
before ingest as described in [the playbook](ingest.md).

Accepting a report keeps the submission in the existing re-verification queue
and withdraws the claim. For a new check enter the source and actual date,
tick the confirmation box and save. Edits to the deal without confirmation
keep the previous date and URL for reference. Earlier editor snapshots are
in `admin_log`. The existing queue consumer still owns queue completion.

To roll back, restore the previous Worker and assets and leave the nullable
column in place to preserve evidence. The previous Worker trusts raw flags
and can show expired badges again. Avoid older seed/export tools during rollback.

## Local review, December 22, 2026

`node scripts/check-counts.js 2026-12-22` reads only the checked-in fixture.

| Listed | Legacy flagged | Current | Needs recheck | Unknown | Regular hours |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 241 | 202 | 0 | 202 | 39 | 162 |

201 flagged checks were from July or August. The December check lacked a
recorded source too. No venue was reverified from the fixture.

- `npm test` passed 83 tests after merging main (MSP-2, MSP-3, MSP-4).
- Chromium at 375×850 and 1440×850 used local SQLite with one synthetic
  current deal and no regular hours for that venue. Verified showed one card.
  The page fit both widths and the source link was reachable on card and detail.
- Accepting a local report queued it and cleared the flag while retaining the
  date and source. A confirmed editor save restored the badge.
- `node scripts/og-pages.js bars` regenerated the share images without
  time-sensitive badges. Share text and page descriptions carry the live state.
