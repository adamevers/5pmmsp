# MSP-20: regression checks for find → compare → share

`test/msp-20.test.js` (23 tests, runs in `npm test`, ~5 s) drives the real worker over the full seed (241 live venues, 2 closed) in an in-memory SQLite. The clock is mocked to **Wed 2026-12-23 17:30 America/Chicago**, so results do not depend on when it runs. It needs `node:sqlite` (Node ≥ 22.5) and is skipped otherwise. No network, no browser, no real submissions.

## What is checked

| Journey step | Check |
| --- | --- |
| Central city / suburb search | `/lowertown`, `/edina` counts equal the seed; `?q=edina` finds every Edina bar; one-bar suburb is 200 + `noindex`; no-match search says so |
| Open / closed | Open badge compared with an independent reading of raw opening hours at three Chicago moments; closed venues are off lists, page says "Permanently closed" |
| Live → planned | Happy Hour Now equals an independent oracle at 5:30 PM, and again at 7:30 PM |
| Half-hour / overnight | Plan Ahead compared with the oracle on all 241 bars at 13 times × 7 days (91 pages), including window ends and carry-over past midnight; "9 PM–close" windows run to closing; Thu 10 PM–1 AM is live Fri 12:30 AM and not Sat 12:30 AM; 5:30 PM end is exclusive |
| Matching deal terms | Every card in `offer=beer&deal=lt5` quotes text that exists in that bar's own deal copy and is live at the planned time |
| Near me, location denied | Button hidden until geolocation exists, "Browse neighborhoods" fallback works, the denied handler stores and sends nothing |
| Filters / Back | Any ordering or duplication of a filter URL is canonical, idempotent and renders identically; junk values give 200; `popstate` re-reads the URL |
| List / map parity | Pins come from visible cards (same filter, directions link); every visible card has valid coordinates; clustering loses no pin |
| Saving | Save is device-local; `/api/fav` takes only `{slug,on}`, rejects bad JSON/slug/unknown bar; `saved` never reaches a share link |
| Roulette | Prefers live visible bars, falls back to any visible; names set with `textContent`; all 241 `/bar/<slug>` pages return 200 |
| Directions | All 241 cards: Google Maps URL with name + address, fully encoded `data-q`, `noopener`; iOS rewrite builds Apple Maps from the same data |
| Reporting | Form, hidden `bar_id`, honeypot writes nothing, missing detail / token / unknown bar → 400, valid report writes one row to the in-memory DB only; the only outbound call (stubbed) is Turnstile |
| Share into a clean session | A shared "now" list is frozen to Plan Ahead 5:30 PM; a request with no cookies shows the same bars, `og:url` keeps the filters, canonical stays clean, no `Set-Cookie`; shared bar link opens at the shared moment |
| Location privacy (network) | `app.js` has exactly one `fetch` (`/api/fav`, body `{slug,on}`); `userPos` is used only for sorting, the on-map dot and on-device suggestions; map tile URLs are built from bars only; share/filter URLs drop `lat`/`lng`/`near`/`dist`; no response sets a cookie; pages reference only fonts, analytics, Turnstile (forms), tiles (map) |
| Responsive / keyboard / motion / contrast | Viewport meta; no fixed width > 320 px outside `min-width` queries; names wrap; native controls, focus rings, 44 px action targets, `aria-label` on every icon action, `<dialog>`; every animation has a reduced-motion override; WCAG AA for the text pairs in use |
| No-JS smoke | Search, deal, directions, Share/Report links, report form and filter form all work as plain HTML; JS-only controls start `hidden` |

The oracle (`inWin`, `hhWinLive` in the test) is written separately from `public/time.js`; the one rule it shares is how "H–close" copy pairs with a start time (`advertisedToClose`). Sanity check: changing `<` to `<=` on the overnight end in `time.js` makes the suite fail.

## Findings

1. **79 of 241 bars (33%) have no opening hours**, so by MSP-10 design they never appear in Happy Hour Now or Plan Ahead; the card says "Hours unknown / Advertised … unconfirmed". At Wed 5:30 PM Happy Hour Now lists 125 bars; a visitor who plans around a bar in the 79 will not find it there (it is still in All and search). A data task, not a code bug. Not changed.
2. `--cap-red` on enamel is 4.43:1 (just under AA 4.5). It is used only for borders on cards, which is the right use; the test pins that it is not used as card text. `--dim` on enamel is 2.2:1 and is not used there.
3. No functional failures were found in the journey. Test failures while writing were my oracle (hours-less bars, "close" windows), not app defects.

## Not automated: do before release (no browser in this environment)

Check `/`, `/lowertown`, `/bar/modist-brewing` at **320, 390, 768 and 1280 px**:

- no horizontal scroll; card actions (Directions / Details / Save / Share / Report) wrap without clipping at 320 px; long names wrap
- Tab order through search → filters → cards → actions; Esc closes Share/Report; focus visible on the enamel and night surfaces
- DevTools "prefers-reduced-motion: reduce": no wordmark flicker, no dice tumble, no confetti
- Near me: deny the permission prompt → "location unavailable", list unchanged; allow → sorted, devtools Network shows no request carrying coordinates (only `tile.openstreetmap.org/z/x/y.png` after opening Map)
- JS disabled: home, search via the filter form, bar page, report form
- iOS Safari: Directions opens Apple Maps

## Time to find and share (15-second goal): human measurement, separate from the automated timing

**Not measured.** It needs a person on a phone; I did not make one up. Protocol: cold load of `/` on a phone on LTE, stopwatch from "page requested" to "link copied". Task: *find the deal at one named bar* (Modist Brewing, then Fulton Brewing), then *copy a share link for it*. 5 runs each from 3 people who have not seen the site; report median and worst. Goal: ≤ 15 s.

Interaction cost on the current build (counted from the markup, not timed): find = tap search, type the name (results filter as you type; the deal is on the card, no extra tap); share = tap Share on the card (opens the bar page with the dialog), tap Copy link. That is 2 taps + typing to find, 2 more to share.

Automated, for regression only (in-memory SQLite, not Workers/D1/network, so not user-perceived): server render of `/` 21 ms, `/?view=now` 21 ms, `/?q=modist` 24 ms, `/lowertown` 6 ms, `/bar/modist-brewing` 1 ms (one run, each test asserts < 2 s).
