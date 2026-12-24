# MSP-19: on-device suggestions ("✦ For you")

Optional panel under the filters on the home, city, neighborhood, day and late-night pages. **Off unless `SUGGESTIONS=on`** (a Worker var, like `OWNER_CLAIMS`). Off renders no markup, loads no script and adds nothing to the privacy page. It touches nothing else: browsing, roulette, ♥ Saved and Near me work the same with it on or off, with no account and no location permission. To try it: `SUGGESTIONS=on` in `.dev.vars`, then `npm run dev`. Not enabled in `wrangler.jsonc`.

## What it does

- Candidates are the cards the current filters, search and Plan Ahead time already show, so chosen time and filters are respected by construction. Bars with no confirmed window (closed, hours unknown) and bars whose deal check is `unknown` are never suggested. `recheck` bars can appear, labelled "Deal needs a recheck" and ranked below fresh ones.
- A bar must be live at the chosen moment or start within 3 hours of it.
- Score (integers, ties by name then slug, so the order is reproducible): live 30, or 20 minus 1 per 12 minutes to start; fresh check +10; saved +16; same venue type as saved bars up to +10 and same price tier +4; chosen price/type +12 each, patio/rooftop +8; distance up to +10 within 5 miles, only when Near me gave a position.
- Every pick lists why (timing, freshness, saved, chosen, distance). Top 5 are shown, with a count when there are more.
- Cold start (no saves, choices or position) ranks by timing and freshness and says so. Sparse or empty results say why and point at the filters.
- **Reset suggestions** clears the chosen preferences. Saved hearts stay (they are their own list).

## Privacy

- Only venue attributes (price tier, venue type, patio, rooftop, distance, timing) are used. Nothing about the visitor is inferred or described.
- Preferences are stored on the device only (`localStorage` key `5pm:suggest`, validated on read). Position is the same in-memory value Near me uses; it is not stored. If storage is blocked, choices last for the visit.
- No fetch, beacon, URL, history, share-link or analytics call in `public/suggest.js` / `suggest-ui.js`; `test/msp-19.test.js` greps for this. The panel state is not in the URL. The existing heart tally (`/api/fav`, a bare count) is unchanged.
- `suggest-ui.js` loads on first open of the panel only. No new hostname, no tracker change.

## Checks

- `test/msp-19.test.js`: ranking determinism and tie-breaks, moment and plan time, hidden/closed/unknown/recheck, saved and preference reasons, distance and permission denial, cold start, cleared/broken storage, sparse results, the switch (off = no markup), privacy source checks, and the panel against a DOM stub.
- **Not done:** no browser here, so the 390px and 1280px layout, focus behaviour and real geolocation were not looked at. Do that pass with `SUGGESTIONS=on` before enabling.
