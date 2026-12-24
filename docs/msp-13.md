# MSP-13: List / Map switch

A **List | Map** toggle (`data-viewswitch`) sits under the filters on the home, city, neighborhood and day pages, on mobile and desktop.

## How it works

- **Same data as the list.** Pins are read from the visible cards in the DOM (`mapItems()` in `public/app.js`), so filters, search, Saved, plan day/time and Near me can't drift: the map always shows exactly the cards that aren't `hidden`. Status, deal, Directions (iOS → Apple Maps) and Details (filters kept) are the cards' own text and links.
- **State.** Map mode is `#map` in the URL (reload, Back and deep links work; the hash never carries filters or location). Filters stay live in both modes. Switching to the list restores the scroll position it had; switching back to the map refits only if the set of mapped bars changed.
- **Fit, overlap, missing data.** The view fits the matching venues (never the user). Pins within ~48px merge into a numbered cluster; activating one zooms to its members, or, when they sit on the same spot or max zoom is reached, lists them in the panel. Bars with no valid coordinates are listed under "Not on the map" with Details and address-based Directions. Zero results: the map says so and the list's empty-state (clear filters, next up) is shown as usual.
- **Selecting.** A pin opens a panel with name, status/time, deal, **Directions** and **Details**. Pin labels (`aria-label`) are "name, status, deal"; names are drawn when ≤14 pins show, and on hover/focus/selection.
- **Keyboard / AT.** The map region is focusable. Arrow keys jump to the nearest pin in that direction, Shift+arrows pan, `+` `-` zoom, `0` fits all, Esc clears the selection. Zoom/Fit/Street-tiles are real buttons (≥44px); drag, two-finger pinch, double-click and Ctrl/⌘+wheel also work. Selected/live pins differ by shape and size, not colour alone; focus rings are 3px.
- **No JS / failures.** Without JS the switch stays hidden and the list is the whole page (`<noscript>` says so). If `map.js` fails to load, a note appears and the list stays. Denied/unavailable location only means there's no "you" dot. Tiles failing leaves pins on the plain board.

## Privacy and licensing

- **Default: zero third-party requests.** No basemap and no library; pins are our own coordinates, so there is no map data to license or attribute.
- **Street tiles are opt-in** (button, off every visit). They come from `tile.openstreetmap.org` (© OpenStreetMap contributors, ODbL; attribution + link shown whenever tiles are on). OSM sees the visitor's IP and the viewport (a Twin Cities area fitted to the *listed bars*). No coordinate from the visitor's position can reach a URL: `tilesFor(view, w, h)` takes only the view, `getPosition()` is read once, to draw the dot, and the view is never fitted to it. If this site ever needs more than light use, OSM's tile policy asks for a self-hosted or paid provider; swap `TILE_URL` (no paid service was activated here).
- Near me still runs fully on-device (`userPos` is a closure variable in `app.js`). It isn't stored, sent or put in the URL. `/privacy` explains this.
- `test/msp-13.test.js` pins this: the only hosts in `map.js` are OSM's, it has no `fetch`/beacon/storage/geolocation, and `app.js` imports it dynamically.

## Cost

| | raw | gzip |
|---|---|---|
| `map.js` (loaded on first Map tap only) | 19.2 KB | 6.8 KB |
| `app.js` growth (switch + glue) | +2.9 KB | +0.8 KB |
| `style.css` growth | +5.1 KB | +1.0 KB |

No library. Initial page load adds only the switch markup (~0.5 KB) and the CSS/JS growth above; no map request is made until Map is tapped. Clustering 243 venues takes ~0.15 ms per zoom step (Node); pins are rebuilt on zoom/filter change only. Panning moves one layer with a CSS transform. Tiles (opt-in): about a dozen PNGs at 390×500 for the current viewport only (count from `tilesFor`; byte size is an estimate, not measured). The map area uses `touch-action:none`, so a swipe that starts on it pans the map; scroll the page from the controls or panel.

## Checks

- `npm test`: 201 pass / 0 fail (`test/msp-13.test.js` is new).
- Behaviour checked against the real seed (243 bars, plus 1 with no coordinates, 1 at 0,0, 2 stacked) in jsdom with the real worker HTML and `app.js`/`map.js`: switch reveal, lazy load (no request before the first tap), 241 pins ↔ 243 cards − 2 unmapped, cluster zoom, panel link parity with the card, arrow/`+`/`0` keys, Shift+arrow and drag pan, zoom limits, filter change refit and URL (`?price=2#map`), empty results, scroll restore on return to the list, `#map` deep link, failed `map.js` load, and tiles only after opt-in.
- **Not done:** no real mobile/desktop browser screenshots (no browser in this environment), so layout, touch pinch and tile rendering are untested visually. Do a pass at 390px and 1280px before shipping.
