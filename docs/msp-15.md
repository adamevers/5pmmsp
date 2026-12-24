# MSP-15: crawlability, structured data, canonicals

`npm run crawl` (`scripts/crawl.js`) runs the real worker against an in-memory SQLite built from `migrations/` + `seed/bars.json`. No network, no production DB. It crawls the sitemap plus every internal link, then checks status, title/description (present, unique among indexable pages), exactly one non-brand `h1`, one self canonical, OG/Twitter tags and image, JSON-LD, sitemap vs. indexable agreement, thin lists, filter/admin/API/404 `noindex`, trailing-slash canonicals and `rel=nofollow` on filter links. `--json` prints every defect; exit 1 on any. `test/crawl.test.js` runs it in `npm test` (skipped on Node < 22.5, which has no `node:sqlite`).

## Before / after (seed data, 243 venues, 2 closed)

| | before | after |
| --- | --- | --- |
| URLs crawled | 348 | 352 |
| indexable = sitemap URLs | 331 / 331 | 306 / 306 |
| defects | 600 | 0 |

Before (`docs/msp-15/before.json`, taken with the audit's first rules; thin-list, unrendered-markup and nofollow rules were added afterwards, so the real "before" count is higher: 782 + the nofollow finding):

- 330 pages: `<h1>` was the "5PM MSP" wordmark; the page name was an `h2`. After: one h1 per page (home keeps the wordmark as h1 plus hidden "Twin Cities happy hours").
- 241 bar pages: JSON-LD name did not match the h1 (same cause).
- 157 bar pages: JSON-LD asserted street address and Instagram that the page never showed. After: bar pages show the address; `sameAs` is the website only.
- 25 one-bar city/neighborhood pages (including `/como-minneapolis`) were indexable duplicates of the bar page. After: `noindex,follow`, out of the sitemap, still linked. The `/como` chooser stays indexable and lists both Comos.
- `/como?view=open` was indexable; the 404 page and `/api/bars.json` carried no `noindex`.
- 26 bar titles over 70 chars. After: brand suffix dropped when long; 1 remains (78 chars, a long venue name) and is reported as a warning.
- 258 filter links (plan links embed the clock) invited crawling: now `rel="nofollow"`; filtered pages were already `noindex` with a plain canonical.

Structured data: regular hours only in `openingHoursSpecification` (never happy-hour windows); midnight close is `00:00`, not `23:59`; no reviews or ratings; closed venues emit no `BarOrPub` (page stays up, `noindex`); `ItemList` count equals rendered cards; breadcrumb ends on the page.

## Sampled validation

Offline only: the crawler's rules above ran on all 352 pages; I read the JSON-LD for `/bar/como-tap` (also checked: both Como pages, the chooser, a closed venue in `test/crawl.test.js`). Not run: Google Rich Results Test / schema.org validator (external services).

## Not available

- Search Console baseline: no access from this environment. No ownership, sitemap-submission or indexing changes were made.
- Mobile/desktop screenshots: no browser here. Visual changes are small: page heading is now an `h1` with the same CSS, the wordmark is a `div` (same style), and a one-line mono address under the location on bar pages. Check `/`, `/nordeast` and `/bar/como-tap` at ~390px and ~1280px before merging.
- Live-site crawl (redirects, headers from the edge): the audit covers the worker, not Cloudflare config. `workers_dev` is on and the custom domain is not attached (`wrangler.jsonc`), so canonicals point at 5pmmsp.com while the worker may be served from another host.
