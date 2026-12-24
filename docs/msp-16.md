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

Indexable and in the sitemap only when ≥ 3 matches **and** ≥ 3 of them have a deal check dated within 180 days **and**
the set differs from the metro-wide page. Otherwise the URL still resolves (200) with `noindex,follow`, shows
“no bars … match” rather than a loose match, and links to related pages. Filtered URLs (`?view=…`) are always noindex
and canonicalise to the plain path. 180 days is deliberately looser than the 90-day “Verified” window (as of this run
no listing in the seed currently clears it; see `audit-2026-12-22.md`); each card still shows its own check chip.
Change `FRESH_DAYS` in `discovery.js` to tighten it.

## Guidance copy

Minneapolis and North Loop pages drop the “We track N happy hours…” statistics sentence for a hand-written blurb plus
**Find by need** links, each with a real example bar and qualifying line. Discovery pages add: specific picks from the
page's own rows, restrictions read from deal copy (“bar only”, “21+”, “excluding…”) under *Before you go*, and
*Nearby and related* links (same intent metro-wide/Minneapolis, neighbouring hoods).

## URL inventory (seed snapshot; regenerate: `node --no-warnings scripts/discovery-inventory.js`)

| URL | Bars | Checked ≤180d | Index | Example (qualifying line) |
| --- | ---: | ---: | --- | --- |
| `/after-6pm` | 78 | 70 | yes, in sitemap | Tom Reid's Hockey City Pub: Mon–Wed 9–11 PM |
| `/rooftop` | 5 | 2 | noindex: only 2 with a check in the last 180 days | Beckett's: Rooftop · Mon–Fri 2–6 PM |
| `/food` | 126 | 110 | yes, in sitemap | 1881 Eating House: “HH pricing on drinks and appetizers” (Wed–Sat 2–6 PM) |
| `/under-5` | 62 | 58 | yes, in sitemap | Gasthaus Bavarian Hunter: “free pretzels with mustard (bar only)” (free, Wed–Fri 2–5 PM) |
| `/minneapolis/saturday` | 27 | 20 | yes, in sitemap | Otter's Saloon: Fri–Sat 8 AM–7 PM |
| `/minneapolis/after-6pm` | 25 | 18 | yes, in sitemap | Barrio Tequila Bar: Mon–Thu 10 PM–1 AM |
| `/minneapolis/rooftop` | 4 | 1 | noindex: only 1 with a check in the last 180 days | Beckett's: Rooftop · Mon–Fri 2–6 PM |
| `/minneapolis/food` | 43 | 29 | yes, in sitemap | Aster Cafe: “$9 sliders” (Tue, Wed, Thu, Sun 4–6 PM) |
| `/minneapolis/under-5` | 18 | 16 | yes, in sitemap | Puttshack Minneapolis: “$1 wings” ($1, Mon–Thu 4–6 PM) |
| `/north-loop/saturday` | 6 | 5 | yes, in sitemap | The Freehouse: every day 2–6 PM |
| `/north-loop/after-6pm` | 3 | 3 | yes, in sitemap | Bricksworth Beer Co.: Thu–Sat 9–11 PM |
| `/north-loop/rooftop` | 0 | 0 | noindex: only 0 match | none |
| `/north-loop/food` | 9 | 6 | yes, in sitemap | Barcelona Wine Bar: “HH pricing on wines, tapas & cocktails” (Mon–Thu 4–6 PM) |
| `/north-loop/under-5` | 1 | 1 | noindex: only 1 match | Puttshack Minneapolis: “$1 wings” ($1, Mon–Thu 4–6 PM) |

Indexable = at least 3 matches, at least 3 with a dated check, and a different set than the metro-wide page.

## Checks

- `npm test` (includes `test/msp-16.test.js`: cards match each page against raw seed rows, sitemap ⇔ indexable,
  self-canonical, noindex for thin/stale/filtered, withheld URLs 404, tracker + JSON-LD present).
- `npm run crawl`: 0 defects with the new pages (canonical, sitemap/noindex agreement, internal links, JSON-LD).
- Privacy: no location is read or sent; pages are server-rendered from listings. The shared head loads the existing
  `a.adamevers.dev` tracker for `5pmmsp.com` (hostname already allowlisted).
