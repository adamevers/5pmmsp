# MSP-10: listing card order

Card (`barCard` in `src/lib/html.js`), top to bottom: name → place (+ distance after Near me) → selected / live / next window → deal →
secondary meta (Open/Closed, freshness chip, price tier, category, amenities) → deal-check date + source → actions.

- Full schedules, seating and food moved to the bar page; the card shows `+N more on details` when there are more windows.
- No confirmed window (hours unknown, stale): shows `Advertised … unconfirmed`, never a live status. Unverified/stale deals get a dashed rule and keep their chip.
- The "Deal match" line is hidden when it repeats the deal line (SSR and `app.js`).
- Price tier is one `role="img"` label ("Price tier 2 of 4"); the `$` glyphs are `aria-hidden`.
- Actions: Directions (maps link, iOS → Apple Maps), Details, Save (local), Share, Report. Share/Report link to `/bar/<slug>#share|#report`, which opens that dialog; with `navigator.share` the card shares the plain bar URL. No location leaves the device.
- Targets are ≥44px (the title link is covered by the card's stretched link; the source link has a 44px hit area). Focus: 3px cap-red ring on buttons and around the whole card for the title link.
- Card text on enamel is ≥4.5:1 (tested in `test/msp-10.test.js`).

## Checks

- `npm test`: 123 pass / 0 fail (`test/msp-10.test.js` new; two older assertions updated for the new card).
- Headless Chromium against the real seed, `/?view=plan&day=tue&time=1730`: `docs/msp-10/{before,after}-{320,390,768,1280}.png`; `after-390-focus.png` shows the focus ring.
  No horizontal overflow at any width. Interactive elements under 44px on the first 30 cards: before 75–87, after 25–30 (only the stretched title links).
  At 390px the first deal starts ~270px down before, ~130px after.
- Keyboard (390px): Tab reaches title → Directions → Details → Save → Share → Report; Enter/Space toggle Save and persist `5pm:favs`; card Share opens the bar page with filters kept and the dialog open; Report opens its dialog; roulette still lands; no page errors.
- Fonts were the repo's @fontsource files; the ◷ ◆ ☀ ↗ glyphs render as boxes in this headless build (same before and after).
- Not screenshotted: closed / stale / long-name cards (covered by `test/msp-10.test.js` markup tests only).
