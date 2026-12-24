# MSP-12: offer and deal-price filters

Venue price tier (`bars.price`, `$`–`$$$$`, param `price`, labelled **Venue price**) is separate from
**deal price** (what a happy-hour item costs, param `deal`). Both sit in the Filters panel in their own groups.

| param | values |
| --- | --- |
| `offer` | comma list of `food`, `drink`, `beer`, `wine`, `cocktail`, `na` (any of the chosen kinds) |
| `deal` | `lt5` = **Under $5**, `le5` = **$5 or less** (one value; both together are contradictory, ignored with a notice) |

## How copy becomes offers (`public/offers.js`, shared by worker, `app.js` and admin)

`deals` text is never rewritten. `parseOffers` finds each price/discount mention and reads the words that
follow it (or precede it, for item-first copy like `oysters half dozen $15`), giving `{ text, kinds, price }`.

- `price`: `fixed` ($3), `from` (`starting at $3`, ranges use the low end), `upto` (`up to $7`, `under $5`), `approx` (`~$2`),
  `free`, and the non-prices `discount` (`$2 off`, BOGO, 2-for-1, half-price, %), `condition` (`$10 minimum`),
  `free-with-purchase`, `none` (food/drink named, no amount). Only `fixed`, `from`, `upto` and plain `free` can satisfy a deal-price filter.
- Under $5 means `< $5` ($4.99 yes, $5 no); $5 or less means `<= $5`. `up to $5` only satisfies $5 or less; `under $5` satisfies both.
- The price must belong to an offer of the chosen kind: `$2 tacos, $6 taps` is not a $2 beer. A price with no food or drink word never matches a budget filter.
- Copy with no recognised offer (`Happy hour pricing`, `deal specifics not published`) matches nothing: missing data is not a cheap deal.

## Which window counts

Plan Ahead: only windows active at the planned day/time. Happy Hour Now: only live windows. All / Open Now: any listed window
(no time was chosen). Overlapping windows pool their offers; the price limit is checked on the same offer as the kind.
Bars with no opening hours use their listed windows. Offer facets combine (AND) with text search, view/day/time, neighbourhood or city
page, venue price/type, patio, rooftop, verified and saved. Unverified listings are included (the card shows its check state); use Verified to restrict.

## Cards and admin

A matching card shows `Offer match:` with the original clause(s) and the window (and the parsed price when a deal limit is set).
Ambiguous words (`bottles`, `cans`, `tea`, `seltzer`, `pitchers`…) with nothing definite beside them become generic *drink*
and are flagged. **Admin → Review offer tags** (`/admin/offers`) lists those windows plus copy with no recognised offer or an
unclassified price; set *Offer tags* on the window in the bar editor (`migrations/0014_offer_tags.sql`, `happy_hours.offer_tags`).
Tags only settle ambiguity; they do not touch deal text, sources or verification. Run `wrangler d1 migrations apply` before deploying.

## Checks

- `npm test`: `test/offers.test.js` (parsing, $5 boundary, discount/BOGO/minimum/free-with-purchase, window scoping, multi-window,
  contradictory/empty, URL state, SSR against the real seed, admin).
- Client behaviour (radios/chips, URL, Clear all, Back, empty state, SSR parity) run in jsdom against real worker output.
- **Not done:** real-browser mobile/desktop screenshots (no browser available). Check `/?view=plan&day=tue&time=1730&offer=beer&deal=lt5`
  at ~390 px and ~1280 px: five labelled groups in Filters wrap cleanly, 44 px chips, `Offer match:` line under the deal.
