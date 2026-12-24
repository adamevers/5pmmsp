# MSP-11: listing search

A labeled **Search venues, neighborhoods, cities or deals** field sits above the status rail on every
listing page (home, city, neighborhood, day, late-night). `q` is part of the MSP-9 filter state
(`public/filters.js`), so it is in the URL, carried to bar pages/neighborhoods/Back, and combined (AND)
with Open Now / Happy Hour Now / Plan Ahead, price, category, flags and Saved.

## Matching (`public/search.js`, shared by the worker and `app.js`)

- Normalised: case, diacritics (`Lucé`, `Rincón`, `CōV`), punctuation (`St.`, `Gianni's`), `&`, `saint`→`st`, trailing plural `s`.
- Searched: venue name; neighborhood, city and aliases (`ALIASES`: Northeast/Nordeast/NE, Saint Paul/STP, MPLS, …); **deal text of verified listings only** (unverified deals are not "confirmed").
- Every word must hit the name, place or a confirmed deal; words match word starts, 1–2 letter words (`ne`, `st`) match whole words only.
- Ranking (best first, ties keep the normal live/planned order): exact/leading name > name phrase > exact place (`North Loop`) > place phrase > words across name+place > deal. A card that matched only through a deal shows a `Deal match:` line.
- Scope is the page's own list (a neighborhood page searches that neighborhood); an empty result offers *Search all bars*.

## Behaviour

- Count in the headline (`3 bars`) plus a polite status line (`3 bars match “red cow”`), debounced 500 ms while typing so screen readers are not flooded. Empty results say what failed and offer *Clear search*, *Clear filters, keep search*, *Search all bars*.
- Keyboard: Tab to the field, type, Enter submits, Esc clears; native `type=search`, 16 px text (no iOS zoom), 44 px targets.
- Typing updates the URL with `replaceState` (no Back-button pile-up); Enter / Clear push history.
- **Without JavaScript** the field is part of the GET filter form (`form="hh-filterform"`), so Search/Enter reloads the page with `?q=…` and every other filter kept; the server filters, sorts and counts identically. Saved remains JS-only (localStorage).
- Privacy: matching is entirely on the page's own data. No `fetch`, beacon or event is sent on input, and location is untouched (`test/search.test.js` guards this). The cookieless page-view counter in the layout still loads as before and may see a `?q=` URL on a full page load; filtered URLs are `noindex`.

## Checks

- `npm test`: all pass; `test/search.test.js` runs against the real seed (241 open cards): Red Cow, North Loop, Northeast/Nordeast/NE, St. Paul, margaritas, oysters, unmatched, clear, diacritics, view/filter combinations, SSR + no-JS markup, escaping, privacy.
- Typing latency, 241 cards, "north loop margaritas" typed char by char: matching + ranking median 0.04 ms, p95 0.1 ms (Node). Full handler incl. DOM updates in jsdom (no layout/paint): median ~7 ms, max ~15 ms per keystroke.
- Client flow exercised in jsdom against real worker output: typing, debounce, URL, Plan Ahead + search, Clear, Esc, saved, order restore after clearing, hood-page empty state.
- **Not done:** real-browser mobile/desktop screenshots (no browser available here). Check `/` at ~390 px and ~1280 px: field wraps above the rail, Search button only without JS.
