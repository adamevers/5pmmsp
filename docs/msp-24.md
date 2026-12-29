# MSP-24: /bot, about our checker

## What changed

- `/bot` (`botPage` in `src/pages.js`, route in `src/worker.js`): the issue's wording in the normal layout, `includeAppJs: false`, `noindex,follow`, not in the sitemap, no footer item.
- The privacy page ends with "How we check listings: about our checker."
- `public/style.css`: `.prose` gets `h2`, lists, inline code and a code block. The block scrolls sideways if it must and uses `user-select: all`, so one tap or long-press picks up both lines. Stylesheet cache bumped to `v=24`.
- `test/msp-24.test.js`: 200, title, one h1, noindex, absent from the sitemap and footer, the two lines exactly, the privacy link, the wording, no em dash or contact details in the page body, same scripts as the privacy page.

## Not changed, worth knowing

- The fetcher in this repo (`src/lib/venuefetch.js`) still sends `5pmmsp-venue-check/1.0 (+https://5pmmsp.com/privacy)`. Its robots.txt matcher honors any agent name containing `5pmmsp`, so the two lines on the page stop it (tested). Renaming it to `5pmmsp-recheck` and pointing it at `/bot` is a separate change.
- The shared footer line "Deals change — tap the flag" has an em dash. It is on every page and was left alone; the page's own copy has none.

## Screenshots (375 px and 1280 px; the site has one theme, dark)

Taken with the brand fonts loaded from local files.

| Page | Phone 375 | Desktop |
|---|---|---|
| /bot (full page) | ![](msp-24/bot-375.png) | ![](msp-24/bot-desktop.png) |
| /privacy (last line) | ![](msp-24/privacy-375.png) | ![](msp-24/privacy-desktop.png) |
