# MSP-14: share a filtered list or one bar

**Share this list** (Filters row on home, city, neighbourhood, day and late-night pages) opens a preview with the
summary, anything left out, an *Include my search* checkbox (only shown when a search is active; on by default
because the list on screen depends on it), the link, **Copy link** and, where the browser has it, **Share…**.

## What a link carries

`https://5pmmsp.com<area path>?[q]&view&day&time&price&cat&offer&deal&patio&rooftop&verified` in the canonical order
`filtersQuery` already writes, so one state is one URL. Built by `public/share.js` (worker and `app.js` share it).

- **Left out, always:** `saved` (device-local, noted in the preview), location, distances, near-me order, share tags, any
  unknown param.
- **Happy Hour Now** is frozen to Plan Ahead at the Chicago half-hour it was shared, and the preview says so.
  **Open Now** cannot be frozen; the preview says it follows the clock for whoever opens it.
- Invalid values never reach a link (they are dropped by the parser). `path` must match `^/[a-z0-9-]*$` or the link
  falls back to `/`.

## What a link opens

The page renders the same state server-side (no JS needed). Filtered pages stay `noindex,follow`, keep
`rel=canonical` on the clean path and stay out of the sitemap. Only the preview changes: title
(`Nordeast happy hours · Tuesday 5:30 PM`), description (`12 bars · $$ · Chicago time. Opens with the same filters.`) and
`og:url` (the shared URL, so scrapers keep the filters).

## Bar share

The text and link are about one moment: the planned slot (`?view=plan&day=tue&time=1730`), Happy Hour Now (frozen), or the
window live now / next to start. Only windows live at that moment are featured, with the deal copy unedited as the
conditions; offer filters add a `Matching offer:` line. Tuesday for Modist is `Tuesday 5:30 PM: Mon–Wed 4–6 PM · $5 Dreamyard…`,
never Sunday's all-day deal. With nothing live: `Nothing listed for Tuesday 10 PM.` and the next window.
The link keeps `utm_*` and `s=` and adds the moment; `/bar/<slug>` without a query is unchanged (indexable, clean).
Card **Share** on the native sheet uses the same moment.

## Failure handling

Cancelling the native sheet is silent. No Web Share → no button. Clipboard denied → `execCommand`, then the field is
left selected with instructions. Tests: `test/msp-14.test.js` (pure link building, Chicago midnight, malformed input, private
state, clipboard/share fakes, SSR round trips against the real seed).

**Not done:** real-browser mobile/desktop screenshots and a manual native-share check (no browser available here).
Check `/?view=plan&day=tue&time=1730&offer=beer` at ~390 px and ~1280 px: Filters → **Share this list** is 44 px tall and the dialog fits.
