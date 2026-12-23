# MSP-2 listing review · 2026-12-22

Checked the sources below on 2026-12-22. No approved D1 export was available
in this worktree. The comparisons are against the branch snapshot only.
The patch prints a plan and never connects to D1. No production data, queue
status, seed snapshot or share cards were changed.

## Evidence and decisions

- **kims-uptown** — The [Star Tribune](https://www.startribune.com/award-winning-chef-ann-kim-to-closes-kims-in-minneapolis/601128168)
  reports an August 30, 2024 closure at 1432 W. 31st St.
  [Eater](https://twincities.eater.com/venue/101295/kim-s) marks it permanently closed.
  Use the existing closed flag and dated notice. Keep the row and historical
  windows for the noindex archive. Added one closed skiplist entry.
- **centro-nicollet** — [Nicollet specials](https://centrompls.com/locations/centro-nicollet/)
  list Sun–Fri 4–6 PM, $10 Quincy Marg (branch $8 margaritas), $5 Pacifico
  draft, $7 red or white wine and $6 wells. The [chain page](https://centrompls.com/)
  matches the branch's 3 PM start and advertises Sun–Thu 8:30 PM to close.
  Nicollet lists no late special. Use only the location window, refresh
  verification and remove the old late claim. The branch's 2 AM end also
  exceeds its Sunday–Thursday 9 PM closing.
- **groveland-tap** — [Home](https://www.grovelandtap.com/) agrees on daily
  2–6 PM but shows both 10 and 11 PM Monday closing. The
  [menu](https://www.grovelandtap.com/food-and-drink) confirms $2 off glasses
  of wine and $1 off tap beer, plus Mon–Sat 9 PM to close for beer and wine.
  Keep that late offer in notes only. Remove the branch's 2 AM end.
  **Review** actual closing times before restoring a timed late window.
- **tom-reids-hockey-city-pub** — [Happy Hour and Hours](https://tomreids.com/)
  agree on twofers, 4–6 and 9–11 PM on non-event days, with Monday closing
  at 11 PM. One section says weekdays and another says every day. Retain
  the existing weekday mask on both, explicitly qualify both deals and
  change the late end from 2 AM to 11 PM. **Review** weekend eligibility.
  The app cannot automatically exclude event dates.

Clear verification and its date for both unresolved listings. Leave regular
business hours untouched. Tom Reid’s Thu–Sat closing is unspecified and
Groveland’s repeated hours disagree, so review those separately.

## Operator checklist

1. Follow [ingest](ingest.md) for a fresh approved D1 export and the queued
   reports check. Preserve raw before rows for the four slugs and their
   happy hours, including IDs, nullable fields and notes. Confirm identities,
   opening hours and any newer admin evidence. Never apply seed SQL.
2. Print both plans with `node scripts/msp-2.js` and
   `node scripts/msp-2.js --undo`. Compare the reviewed before values in
   `changes` to the raw snapshot. Kim's expected closed_note is an empty
   string, which the export cannot distinguish from NULL. Stop on differences,
   including NULL, and review the preconditions and inverse together.
3. Rehearse on a disposable copy. For any separately authorized application,
   submit the whole ordered plan in **one transactional D1 batch**, using
   `db.batch(plan.map(({sql, args}) => db.prepare(sql).bind(...args)))`.
   Never run statements individually. The first guard requires all four
   reviewed states or all four corrected states. The last checks the target.
   A malformed JSON error signals drift and aborts the batch. Inspect fresh
   rows before retrying. Record whether the forward run actually changed data.
4. Compare the resulting rows with the saved copy. Verify Kim's absence from
   cards (search and roulette), API, neighborhood counts and sitemap, plus
   its noindex archive. Check Monday at 3:59, 4, 9 and 11 PM Chicago time
   and Tuesday at 1 AM. Allow for cached responses. Leave unresolved
   reports queued. Refresh the export and regenerate affected share cards
   with `node scripts/og-pages.js` after approved changes, then review diffs.
5. To reverse an applied change, compare with the saved before and after
   records and use the guarded undo plan in one batch. Restored windows may
   receive new IDs. Recheck rows, export and previews. Remove the skiplist
   entry only if the closure itself was incorrect.

Local verification on Node 22.24.0 passed all four focused SQLite/router
tests (`node --test test/msp-2.test.js`) and all 64 tests (`npm test`).
No UI, location handling or brand changes.
