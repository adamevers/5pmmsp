# MSP-16: discovery pages from verified inventory

Place × intent landing pages, generated from the same listing rows the cards use. Code: `src/lib/discovery.js`
(membership, index gate), `src/discoverypage.js` (render), tests `test/msp-16.test.js`.

## Existing URLs reviewed first (nothing duplicated)

`/`, `/:city` (49 cities, e.g. `/minneapolis`), `/:hood` (28 neighborhoods, e.g. `/north-loop`), `/como`,
`/monday`…`/sunday`, `/late-night`, `/neighborhoods`, `/bar/:slug`. **`/saturday` already exists** and is not re-created;
`/minneapolis/saturday` and `/north-loop/saturday` are the new narrower sets. A sub-place page whose bars equal the
metro-wide page is `noindex` (so it never competes with it). Test: `no discovery URL collides with an existing page`.

## Intents and what qualifies (source = listing fields, shown on each card as “Why it's here”)

| Intent | A bar qualifies when | Field |
| --- | --- | --- |
| `saturday` | a happy hour window includes Saturday (trimmed by regular hours when known) | `happy_hours.dow_mask` |
| `after-6pm` | a window still runs after 6:00 PM (ends after 6, to close, or past midnight; ends exactly 6 PM = no) | `end_min` |
| `rooftop` | `bars.rooftop` is set and a window exists (flag does not prove winter or HH availability on the roof) | `bars.rooftop` |
| `food` | deal copy names food (MSP-12 parser; “HH pricing” alone does not count) | `deals` via `parseOffers` |
| `under-5` | an offer with a stated price under $5 (`$4.99` yes, `$5` no; “$2 off”, minimums, unpriced copy never) | `deals` via `parseOffers` |

City/time filters really match: Minneapolis = `bars.city`, North Loop = `bars.neighborhood`; windows use the same
`effectiveWindows`/`browseWindows` the cards render.

## Withheld

- **LGBTQ+**: no route, no sitemap entry. The data has no venue self-identification or editorial-source field, and
  inference from visitors is not allowed. To add it: a `bars` field holding the venue's own statement URL (or a dated
  editorial source), populated per venue, then an intent whose predicate reads only that field. `WITHHELD` in
  `discovery.js` and a test keep the URL 404 until then.
- “Best of” titles: not used. Every page has a *How we choose* section (criteria, ordering, freshness count).

## Index gate (empty / noindex / fallback)

One freshness definition sitewide: the 90-day **Verified** state a card shows (`FRESH_DAYS` in `verification.js`: verified
flag, sourced deal link, complete windows, checked ≤ 90 days). A page is indexable and in the sitemap only when
**≥ `MIN_RESULTS` (3) matches**, **≥ `MIN_VERIFIED` (3) of them Verified**, and its set differs from the metro-wide page.
`MIN_VERIFIED` is the single threshold constant (`src/lib/discovery.js`). The gate is computed per request, so a page flips to
indexable on its own as listings are re-verified; no list to maintain. Otherwise the URL still resolves (200) with
`noindex,follow`, shows “no bars … match” rather than a loose match, and links to related pages. Filtered URLs (`?view=…`)
are always noindex and canonicalise to the plain path.

**Today (2026-12-25) no discovery page indexes**: no seed listing is Verified inside 90 days (`audit-2026-12-22.md`), so
every page is 3 re-verifications short; the two thin North Loop pages also lack matches (rooftop 0, under-5 1), which
re-verifying cannot fix. This is the honest outcome, not a bug. Tests cover the flip with a re-verified seed copy.

## Guidance copy

Minneapolis and North Loop pages drop the “We track N happy hours…” statistics sentence for a hand-written blurb plus
**Find by need** links, each with a real example bar and qualifying line. Discovery pages add: specific picks from the
page's own rows, restrictions read from deal copy (“bar only”, “21+”, “excluding…”) under *Before you go*, and
*Nearby and related* links (same intent metro-wide/Minneapolis, neighbouring hoods).

## URL inventory (seed snapshot at 2026-12-25; regenerate: `node --no-warnings scripts/discovery-inventory.js`)

| URL | Bars | Verified (≤90d) | Re-verifications short | Index | Example (qualifying line) |
| --- | ---: | ---: | ---: | --- | --- |
| `/after-6pm` | 78 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | Tom Reid's Hockey City Pub: Mon–Wed 9–11 PM |
| `/rooftop` | 5 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | Beckett's: Rooftop · Mon–Fri 2–6 PM |
| `/food` | 126 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | 1881 Eating House: “HH pricing on drinks and appetizers” (Wed–Sat 2–6 PM) |
| `/under-5` | 62 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | Gasthaus Bavarian Hunter: “free pretzels with mustard (bar only)” (free, Wed–Fri 2–5 PM) |
| `/minneapolis/saturday` | 27 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | Otter's Saloon: Fri–Sat 8 AM–7 PM |
| `/minneapolis/after-6pm` | 25 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | Barrio Tequila Bar: Mon–Thu 10 PM–1 AM |
| `/minneapolis/rooftop` | 4 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | Beckett's: Rooftop · Mon–Fri 2–6 PM |
| `/minneapolis/food` | 43 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | Aster Cafe: “$9 sliders” (Tue, Wed, Thu, Sun 4–6 PM) |
| `/minneapolis/under-5` | 18 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | Puttshack Minneapolis: “$1 wings” ($1, Mon–Thu 4–6 PM) |
| `/north-loop/saturday` | 6 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | The Freehouse: every day 2–6 PM |
| `/north-loop/after-6pm` | 3 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | Bricksworth Beer Co.: Thu–Sat 9–11 PM |
| `/north-loop/rooftop` | 0 | 0 | n/a (too few listings) | noindex: only 0 match | none |
| `/north-loop/food` | 9 | 0 | 3 | noindex: only 0 Verified (checked in the last 90 days) | Barcelona Wine Bar: “HH pricing on wines, tapas & cocktails” (Mon–Thu 4–6 PM) |
| `/north-loop/under-5` | 1 | 0 | n/a (too few listings) | noindex: only 1 match | Puttshack Minneapolis: “$1 wings” ($1, Mon–Thu 4–6 PM) |

Indexable = at least 3 matches, at least 3 Verified (MIN_VERIFIED), and a different set than the metro-wide page.

## Checks

- `npm test` (includes `test/msp-16.test.js`: cards match each page against raw seed rows, sitemap ⇔ indexable,
  self-canonical, noindex for thin/stale/filtered, 89- vs 91-day boundary, flip at exactly `MIN_VERIFIED`, withheld URLs
  404, tracker + JSON-LD present). Gate tests use re-verified copies of the seed, so they do not depend on today's date.
- `npm run crawl`: 0 defects with the new pages (canonical, sitemap/noindex agreement, internal links, JSON-LD).
- Privacy: no location is read or sent; pages are server-rendered from listings. Discovery pages use the shared head
  unchanged (this branch adds no analytics host; the tracker host comes from `src/lib/html.js` on main).
- Not done: mobile/desktop screenshots (no browser in the run environment). The new CSS is a few list/text rules only.
