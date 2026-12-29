# MSP-25: the contact address on /bot and the privacy page

## What changed

- `src/pages.js`: `CONTACT_EMAIL = 'hi@5pmmsp.com'`, typed once, and one `mailto:` link built from it.
- `/bot`, "How to stop it": "Or write to hi@5pmmsp.com and we will stop reading your site." after the robots.txt block and its sentence.
- `/bot`, "If your listing is wrong": "You can also write to hi@5pmmsp.com." closes the paragraph.
- `/privacy`: closing line "Questions: hi@5pmmsp.com".
- `test/msp-25.test.js`: both pages carry the link in those places, the address appears once in the source, no footer item, no dash in the new copy.
- `test/msp-24.test.js`: two checks loosened, since /bot now has one address and the privacy page no longer ends on the /bot link.

No footer item, no CSS change, no new page or hostname.

## Screenshots (375 px; the site has one theme, dark)

Taken with the brand fonts loaded from local files.

| /bot (full page) | /privacy (end of page) |
|---|---|
| ![](msp-25/bot-375.png) | ![](msp-25/privacy-375.png) |
