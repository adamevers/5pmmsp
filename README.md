# 5PM MSP

Twin Cities happy hour finder — [5pmmsp.com](https://5pmmsp.com).
Free, no ads, location-aware, built for Minneapolis–St Paul.

- **Stack:** Cloudflare Worker (plain JS, zero npm deps) + D1 + static assets.
  List / Map switch: `public/map.js` (no library) loads on first Map tap, see [map](docs/msp-13.md).
- **Design:** "Bottle Cap" — incandescent sign-craft after the Grain Belt sign.
  Tokens + rationale in `docs/plans/2026-07-13-build.md`.
- **Privacy:** geolocation and distance math are 100% client-side; location is
  never sent to the server.

## Develop

```
npm test           # smoke + unit tests (node:test)
npm run crawl      # offline SEO/crawl audit, see docs/msp-15.md
npm run dev        # wrangler dev (local D1)
npm run seed:sql   # regenerate seed/seed.sql from seed/bars.json
```

Local DB: `wrangler d1 migrations apply 5pmmsp --local` then
`wrangler d1 execute 5pmmsp --local --file seed/seed.sql`.

`npm test` runs the smoke tests; the build runs them first (`build.command`
in `wrangler.jsonc`), so a failing test turns "Workers Builds: 5pmmsp" red.
The tests use fixtures only: no network, no secrets, no production DB.

## Deploy

`wrangler deploy` (needs CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID).
Remote DB: same two d1 commands with `--remote`.

## Data

`seed/bars.json` is the reviewable source of truth for the dataset.
`verified: 1` only when the deal is confirmed on the bar's own website
with a dated, venue-specific source. See [deal checks](docs/verification.md) for expiry and migration, [venue checks](docs/venue-checks.md) for the (inactive) scheduled re-check job, and
[offer filters](docs/msp-12.md) for how deal copy becomes food/drink/price facets, and [discovery pages](docs/msp-16.md) for place × intent landing pages and their index gate.

[Sharing](docs/msp-14.md): list and bar share links, previews and what they leave out.

Journey regression checks (find, compare, share; clock, privacy, manual viewport list): see [MSP-20](docs/msp-20.md).

On-device suggestions (off until `SUGGESTIONS=on`): see [suggestions](docs/msp-19.md).

Weekly neighborhood digest (off; nothing can send): see [digest](docs/msp-18.md).

Owner listing-access requests (off until `OWNER_CLAIMS=on`): see [owner claims](docs/owner-claims.md).

`seed/skiplist.json` tracks venues we've already evaluated and intentionally
did **not** add — `closed` / `no-happy-hour` / `out-of-scope` / `duplicate` —
so repeat ingests don't re-fetch and re-reject them. It's ingest-time reference
only; the worker never loads it.

To add venues from listicles, follow `docs/ingest.md` — the repeatable ingest
playbook (extract → dedupe against bars.json **and** skiplist.json → verify on
official site → seed/test/ship). It also documents the curl + `__NEXT_DATA__`
workaround for hosts that block the fetch tools.
