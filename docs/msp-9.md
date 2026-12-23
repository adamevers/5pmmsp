# MSP-9: listing filter state

One state object (`public/filters.js`, shared by the worker and `app.js`) lives in the URL
of every listing page (`/`, city, neighborhood, day, late-night) and is carried by links to
neighborhoods, cities and bar pages, so reload, Back/Forward and sharing keep it.

| param | values |
| --- | --- |
| `view` | `all` (default), `open`, `now`, `plan` |
| `day`, `time` | Plan Ahead only: `mon`…`sun`, `HHMM` on the half hour (`1730`, `0000` = midnight starting that day), Chicago time |
| `price` | `1`–`4`, comma list |
| `cat` | `cocktail-bar`, `bar-restaurant`, `dive-bar`, `lounge` |
| `patio`, `rooftop`, `verified`, `saved` | `1` |

- Unknown/invalid values are ignored (notice shown); no location or saved-bar IDs are ever written to a URL. `app.js` rebuilds the URL from scratch on every change.
- The server renders the filtered list, so rail links, the GET form (Apply / Clear all) and detail links work with JS off. `saved` lives in localStorage and needs JS.
- Plan Ahead describes only the planned slot (matching offer + its days/times); real Open/Closed stays in the Hours row. A window belongs to the day it starts on, so Tue 12:30 AM matches Mon 10 PM–1 AM.
- Filtered URLs are `noindex`; canonical stays the plain path.

## Checks

- `npm test`: 94 pass / 0 fail (`test/filters.test.js` is new: Tuesday/Modist, 5:30, midnight, mornings, invalid params, no-JS markup, empty results, privacy).
- Client behaviour (rail, select/checkbox changes, reset, history.back, normalising bad URLs, saved) exercised in jsdom against the real worker output.
- Not done: real-browser mobile/desktop screenshots (no browser in this environment). Run `npm run dev` and check `/?view=plan&day=tue&time=1730` at ~390px and ~1280px before merging.
