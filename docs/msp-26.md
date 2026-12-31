> Superseded by MSP-27: the path-word rule below is gone; `dealSource` now accepts any https page on the bar's own host. The `menu` reader link still uses path words.

# MSP-26: a bar's own homepage counts as deal evidence when it is the recorded deal source

## The rule

All of it lives in `ownPage` in `src/lib/verification.js`; `dealSource(bar)` is the only caller that allows a homepage.

```js
const PATH_WORDS = /(?:^|[^a-z])(menus?|happy[-_]?hours?|hh|specials?|deals?|events?|drinks?|food)(?:[^a-z]|$)/i;
const LISTING_HOSTS = /(^|\.)(facebook|instagram|google|yelp|tripadvisor|linktr|tiktok)\.[^.]+$/;
// The https root of a host and nothing after it: no path, query or fragment.
const isHomepage = url => url.href === `https://${url.hostname}/`;
```

A `deal_source` is accepted when, in order:

1. `deal_source` is not empty. `website` is never used in its place.
2. Both `website` and `deal_source` parse as http(s) URLs with no user, password, port, whitespace or backslash, and a dotted hostname (`webUrl`).
3. Their hostnames are equal after dropping a leading `www.`.
4. Either the parsed `deal_source` is the homepage (`isHomepage`: after URL normalisation it is exactly `https://<hostname>/`), or its path matches `PATH_WORDS`.
5. The host does not match `LISTING_HOSTS`.

The returned value is the normalised URL (`new URL(deal_source).href`), so `https://example-bar.com` becomes `https://example-bar.com/` and `www.` is kept as recorded.

Two things for the recheck tool to mirror exactly:

- The homepage check refuses a fragment as well as a query string (`https://bar.com/#hours`, `https://bar.com/?`, `https://bar.com//` and `/index.html` are all refused).
- https is required for the homepage only. A path-word page on http is still accepted here, as it was before this change. The ticket describes the rule as "https only"; that was not true of path-word pages and this PR leaves it alone so that no bar can change state.

## Where the rule is applied

| Place | What it does with it |
|---|---|
| `src/lib/verification.js` `dealSource` | The rule. |
| `src/lib/verification.js` `dealCheck` | `source` (and so "current") comes from `dealSource`. The separate `menu` reader link (a `website` that is itself a menu page) is path words only; a homepage `website` is never offered as a menu link. |
| `src/lib/data.js` | Attaches `bar.check = dealCheck(bar)` to every bar the site renders. |
| `src/lib/html.js` `trustChip`, `checkDetails` | The Verified chip and the "Deal source ↗" link. No change needed: a homepage source renders the same as a menu page (tested). |
| `src/pages.js` bar share text | Appends `check.source`. No change needed. |
| `src/lib/digest.js` | "Venue's page" link in the weekly email. No change needed. |
| `src/lib/adminform.js`, `src/admin.js` | The editor refuses a confirmed check without a valid `dealSource`. It now takes a homepage too; label and error text updated. |
| `scripts/audit.js` | `claim-no-source` warning and `menu_link` column; rule text updated. |
| `scripts/check-counts.js` | Counts by `dealCheck` state. |

JSON-LD does not carry the deal source. `src/lib/venuecheck.js` and `venuefetch.js` choose which pages to fetch with their own `safeUrl`; they do not use this rule.

## Nothing changes on deploy

`node scripts/check-counts.js 2026-12-29` on the checked-in fixture, before and after: 241 listed, 0 current, 202 need recheck, 39 unknown. `dealCheck` output for all 243 fixture bars (state, date, source, menu link) is byte-identical before and after.

The fixture has no `deal_source` values. The live D1 was not queried from this worktree. The only inputs whose result changes are `deal_source` values that are exactly the bar's https homepage, and the ticket states there are none.

## Tests

`test/verification.test.js`, three new tests: the accepted and refused homepage forms, `deal_source` null never current whatever `website` is, and the homepage link rendering the same as a menu link. `npm test`: 333 pass.
