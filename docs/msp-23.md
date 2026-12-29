# MSP-23: city and neighborhood pages

## What changed

- `src/lib/placepage.js` builds the table, the sentences, the nearby links and the index rule. `src/pages.js` and `src/seo.js` use it.
- **Table** above the filters: bar (linked), days, times, deal in a few words, last checked. Bars with a concrete deal first, freshest check first, then name. 12 rows, then "See all N" (jumps to the cards). One row per bar: the earliest window with a concrete deal, "+N more" for other windows. A check older than 90 days, or without a deal source, shows its date plus "recheck"; no date shows "Not checked yet". At 375 px each row stacks, so there is no sideways scroll (measured: page width 375 at 375).
- **Sentences** replace "We track N happy hours here": earliest start and latest finish, lowest final price (a `$3` price, not `$1 off`) with its bar and check date, bars with a Saturday or Sunday window, patio count. A fact the data does not support is left out. Hand-written neighborhood blurbs stay.
- **Nearby**: the 4 nearest cities (for a city) or neighborhoods and suburbs (for a neighborhood), by the middle of their bars, with bar counts.
- **Title and heading**: `Edina happy hour: times and deals at 4 bars` (title adds `— 5PM MSP`, dropped when over 65 characters). Como pages use `Como, St Paul`. Titles stay unique (test).
- **Index rule**: `MIN_DEAL_BARS = 3` bars with a concrete deal (`hasConcreteDeal`, from MSP-22), else `noindex,follow` and not in the sitemap. The check date does not count; the table shows it. `MIN_INDEXABLE_BARS` is gone: only these pages used it. Filtered URLs stay noindex.
- Filters, search, map, planned times and shared links are untouched; the table links use the same `data-keep` as the cards. No data write, no migration. Stylesheet cache bumped to `v=23`.

## Sitemap (seed): 65 URLs before, 37 after

Leave (28): /blaine /bloomington /burnsville /chanhassen /chaska /como-st-paul /coon-rapids /dinkytown /downtown-st-paul /eat-street /eden-prairie /edina /excelsior /golden-valley /hamline-midway /highland-park /kingfield /linden-hills /loring-park /maplewood /payne-phalen /rosemount /savage /shakopee /shoreview /standish /west-bank /woodbury

Join: none

All of the leavers have fewer than 3 bars that state a concrete deal today (for example Edina has 4 bars but 2 with a stated price). They come back by themselves as deals are added.

## Generated text (seed)

Full table rows for each page are in `msp-23/pages.txt`.

### /minneapolis
- Title: Minneapolis happy hour: times and deals at 82 bars — 5PM MSP
- Heading: Minneapolis happy hour: times and deals at 82 bars
- Robots: index,follow
- Text: Happy hours here start as early as 8 AM at Longfellow Grill and Otter's Saloon and run as late as 2 AM at Centro. The lowest price listed is $1 (“$1 wings”) at Puttshack Minneapolis, last checked August 18 2026, needs a recheck. On the weekend: Aster Cafe (Sunday), Bina's Bar (Sunday), Blarney Pub & Grill (Saturday and Sunday) and 40 more. 38 of 82 bars have patios.
- Nearby St Louis Park 5 bars Columbia Heights 1 bar Golden Valley 2 bars Roseville 6 bars

### /st-paul
- Title: St Paul happy hour: times and deals at 38 bars — 5PM MSP
- Heading: St Paul happy hour: times and deals at 38 bars
- Robots: index,follow
- Text: Happy hours here start as early as 11 AM at Half Time Rec and run as late as 2 AM at Groveland Tap and Tom Reid's Hockey City Pub. The lowest price listed is $1.75 (“$1.75 tacos (dine-in)”) at Sweeney's Saloon, last checked August 18 2026, needs a recheck. On the weekend: 1881 Eating House (Saturday), Alary's Bar (Saturday and Sunday), Bar + Cart (Saturday and Sunday) and 14 more. 19 of 38 bars have patios.
- Nearby West St Paul 3 bars Mendota Heights 1 bar South St Paul 1 bar Roseville 6 bars

### /edina
- Title: Edina happy hour: times and deals at 4 bars — 5PM MSP
- Heading: Edina happy hour: times and deals at 4 bars
- Robots: noindex,follow
- Text: Happy hours here start as early as 10 AM at CōV Edina and run as late as 12 AM at Tavern on France (The Tavern Grill). The lowest price listed is $4 at Tavern23, last checked August 19 2026, needs a recheck. On the weekend: CōV Edina (Saturday), Starling (Saturday and Sunday), Tavern on France (The Tavern Grill) (Saturday and Sunday). 3 of 4 bars have patios.
- Nearby Richfield 3 bars Bloomington 5 bars St Louis Park 5 bars Hopkins 4 bars

### /north-loop
- Title: North Loop happy hour: times and deals at 14 bars — 5PM MSP
- Heading: North Loop happy hour: times and deals at 14 bars
- Robots: index,follow
- Text: Happy hours here start as early as 12 PM at Modist Brewing and run as late as 11 PM at Bricksworth Beer Co. The lowest price listed is $1 (“$1 wings”) at Puttshack Minneapolis, last checked August 18 2026, needs a recheck. On the weekend: Bricksworth Beer Co. (Saturday), Butcher & the Boar (Saturday and Sunday), Modist Brewing (Sunday) and 4 more. 5 of 14 bars have patios.
- Nearby Downtown 11 bars Loring Park 2 bars Marcy-Holmes 5 bars Nordeast 16 bars

### /nordeast
- Title: Nordeast happy hour: times and deals at 16 bars — 5PM MSP
- Heading: Nordeast happy hour: times and deals at 16 bars
- Robots: index,follow
- Text: Happy hours here start as early as 12 PM at Mayslack's and run as late as 1 AM at Vegas Lounge. The lowest price listed is $2 (“$2 oysters”) at Earl Giles, not checked yet. On the weekend: Aster Cafe (Sunday), Bina's Bar (Sunday), Elsie's Restaurant, Bar & Bowling (Sunday) and 3 more. 9 of 16 bars have patios.
- Nearby Marcy-Holmes 5 bars North Loop 14 bars Dinkytown 2 bars Como 1 bar

### /downtown
- Title: Downtown happy hour: times and deals at 11 bars — 5PM MSP
- Heading: Downtown happy hour: times and deals at 11 bars
- Robots: index,follow
- Text: Happy hours here start as early as 11 AM at Day Block Brewing and run as late as 1 AM at Barrio Tequila Bar. The lowest price listed is $3 (“$3 shooters Fri-Sat”) at Lyon's Pub, last checked July 13 2026, needs a recheck. On the weekend: CRAVE (Downtown) (Sunday), Day Block Brewing (Sunday), Lyon's Pub (Saturday and Sunday) and 2 more. 5 of 11 bars have patios.
- Nearby Loring Park 2 bars North Loop 14 bars Marcy-Holmes 5 bars West Bank 3 bars

### /maple-grove
- Title: Maple Grove happy hour: times and deals at 1 bar — 5PM MSP
- Heading: Maple Grove happy hour: times and deals at 1 bar
- Robots: noindex,follow
- Text: Happy hours here start as early as 3 PM and run as late as 6 PM at Maple Tavern. The lowest price listed is $3.50 at Maple Tavern, last checked July 14 2026, needs a recheck. 1 of 1 bar has a patio.
- Nearby Osseo 1 bar Brooklyn Park 1 bar Anoka 1 bar Crystal 1 bar

## Screenshots (375 px and 1280 px, top of page)

| Page | Phone | Desktop |
|---|---|---|
| /minneapolis | ![](msp-23/minneapolis-375.png) | ![](msp-23/minneapolis-desktop.png) |
| /edina | ![](msp-23/edina-375.png) | ![](msp-23/edina-desktop.png) |
| /maple-grove (1 bar, noindex) | ![](msp-23/few-bars-375.png) | ![](msp-23/few-bars-desktop.png) |

Rendered with headless Chromium against the real worker and the seed; web fonts are not loaded, so the type is a fallback.
