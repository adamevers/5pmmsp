# MSP-22: finished pages only

## What changed

- **Working notes** (`src/lib/notes.js`, `publicNote`): drops each sentence of `bars.notes` that is about how we checked (confirmed, verified, official site, source, SSL, image-only, listings, "HH exists", "per <site>", domains, ...). Nothing left means nothing shown. Admin still shows the raw note. Data untouched.
- **Missing deal details** (`public/deals.js`): text that only says details are missing shows "Times only. Ask the bar about prices." on cards (server and browser), bar page, share text and meta description. `hasConcreteDeal` (a price, a discount or a named menu item) feeds the next rule. Deal text that has a price and also mentions what is missing is left as written.
- **Indexing** (`barIndexable`, next to `MIN_INDEXABLE_BARS` in `src/pages.js`): open, one concrete deal, `dealCheck(...).state === 'current'`. Otherwise the page is `noindex,follow` and not in `/sitemap.xml`. Evaluated per request. City, neighborhood, day and discovery pages keep their rules.

## Numbers (seed, 241 listed bars)

- Notes: 160 bars have a note; 145 still show something (mostly an address or a descriptor), 15 show nothing.
- Deal text that only says details are missing: 52 distinct strings on 54 bars (the issue counted 40 "not published on site" strings; the rule also catches "not itemized", "no published deal prices", "in HH menu PDF").
- Sitemap: **306 URLs before, 65 after**. Bar URLs: 241 before, 0 after (no seed bar has a current check yet). Every other URL is unchanged.

## 20 real notes

| Bar | Before (`bars.notes`) | After (public) |
|---|---|---|
| black-forest-inn | Official site SSL certificate expired; HH unverifiable. Since 1965. | Since 1965. |
| 1881-eating-house | Inside historic Union Depot. HH exists but details not confirmed on official site. | Inside historic Union Depot. |
| alarys-bar | HH suspended on Wild game nights and special event days. Classic Lowertown dive, 139 E 7th St. | HH suspended on Wild game nights and special event days. Classic Lowertown dive, 139 E 7th St. |
| tom-reids-hockey-city-pub | Happy hour does not apply on Wild game nights or special events. By Xcel Energy Center. | Happy hour does not apply on Wild game nights or special events. By Xcel Energy Center. |
| 8th-street-grill | HH is image-only on the official site, so unconfirmed at source. Mon-Fri 3-7 PM is agreed by Meet Minneapolis and other listings. Those also claim all-day HH Sat-Sun, which thehappyhourfinder contradicts, so the weekend window is deliberately NOT listed pending confirmation with the bar. Reported deals: $1 off beers, $6 wine, $5.75 call drinks. | *(nothing shown)* |
| blarney-pub | Domain does not resolve; HH unconfirmable. | *(nothing shown)* |
| brits-pub | Site references HH but no days, times, or deals published. | *(nothing shown)* |
| bulldog-lowertown | No HH published on official site (thebulldogmn.com). | *(nothing shown)* |
| cuzzys | No HH published on official site. Open Wed-Sat only per site. | *(nothing shown)* |
| kona-grill-eden-prairie | Social hour Tue–Fri 2–6 confirmed on official site (konagrill.com); also all-day Mon + nightly 9–close. 11997 Singletree Ln, Eden Prairie. | 11997 Singletree Ln, Eden Prairie. |
| route-47-pub-fridley | HH Mon–Fri 2–6 confirmed on official site (route47pubngrub.com); +$2 off apps Sun–Wed 8–10. 7820 University Ave NE, Fridley. | 7820 University Ave NE, Fridley. |
| red-cow-st-paul | Cathedral Hill location. Minneapolis location also has HH. | Cathedral Hill location. Minneapolis location also has HH. |
| dustys-bar | Classic dive; Friday meat raffle at 5:30 PM. | Classic dive; Friday meat raffle at 5:30 PM. |
| longfellow-grill | Blue Plate riverfront spot. Afternoon HH daily 2–6 PM + morning HH Mon–Fri 8–10 AM. Dine-in, bar & patio only. 2990 W River Pkwy. | Blue Plate riverfront spot. Afternoon HH daily 2–6 PM + morning HH Mon–Fri 8–10 AM. Dine-in, bar & patio only. 2990 W River Pkwy. |
| b-dale-club-roseville | HH Mon–Fri 4–6 PM confirmed on official site (b-dale.com). 2100 N Dale St, Roseville. | 2100 N Dale St, Roseville. |
| cov-edina | HH Mon–Fri 4–6 PM + Sat 10 AM–4 PM confirmed on official site (covedina.com); dine-in bar only, deal prices on menu. 3155 Galleria. | 3155 Galleria. |
| tony-jaros-river-garden | No HH published on official site; cash-friendly Nordeast institution, home of the Greenie. | *(nothing shown)* |
| sallys-saloon | HH daily 3–6 & 10–midnight confirmed on official site (thesallyssaloon.com); may change on event days. 700 Washington Ave SE. | 700 Washington Ave SE. |
| gnome-craft-pub | Pet-friendly patio. 20+ craft drafts. Sun–Thu 3–6 PM. | Pet-friendly patio. 20+ craft drafts. Sun–Thu 3–6 PM. |
| modist-brewing | HH Sun all day + Mon-Wed 4-6 PM confirmed on official site (modistbrewing.com). Mash-filter brewery in the North Loop. 505 N 3rd St. | Mash-filter brewery in the North Loop. 505 N 3rd St. |

## Screenshots (375 px and 1280 px, full page)

| Case | Bar | Phone | Desktop |
|---|---|---|---|
| Useful note | alarys-bar | ![](msp-22/useful-375.png) | ![](msp-22/useful-desktop.png) |
| Only a working note | blarney-pub | ![](msp-22/working-375.png) | ![](msp-22/working-desktop.png) |
| Missing deal details | b-dale-club-roseville | ![](msp-22/missing-375.png) | ![](msp-22/missing-desktop.png) |
| Closed | palmers-bar | ![](msp-22/closed-375.png) | ![](msp-22/closed-desktop.png) |

Rendered offline from the seed with the real worker; web fonts are not loaded, so the type is a fallback.
