// SSR building blocks: escape, page layout, bar card.
import { isActive, openingHours, effectiveWindows, windowStatus, fmtWindow, fmtDows } from './time.js';
import { placeLabel, CITIES, HOODS, categoryName, priceLabel } from './data.js';
import { dealDisplay } from '../../public/deals.js';
import { dealCheck } from './verification.js';
import { describe, matches, momentOf, hasOfferFacet, offerSupport } from './filters.js';
import { compile, placeTerms, scoreBar, parseQuery } from './search.js';

/** `main — 5PM MSP`, dropping the brand when that would run past a SERP-friendly length. */
export const fitTitle = (main, max = 65) => {
  const full = `${main} — 5PM MSP`;
  return full.length <= max ? full : main;
};

export const esc = s => String(s ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;');

/** Append attribution UTM params to an outbound bar link. */
export function withUtm(url, campaign = 'bar_listing') {
  if (!url) return url;
  try {
    const u = new URL(url);
    u.searchParams.set('utm_source', '5pmmsp.com');
    u.searchParams.set('utm_medium', 'referral');
    u.searchParams.set('utm_campaign', campaign);
    return u.toString();
  } catch { return url; }
}

const WORDMARK = '5PM MSP'.split('').map(c =>
  `<span class="l">${c === ' ' ? '&nbsp;' : c}</span>`).join('');

/**
 * One or more JSON-LD blocks. `</` is escaped so a stray "</script>" inside a
 * name or deal string can never break out of the tag.
 */
function jsonldTags(jsonld) {
  return [jsonld].flat().filter(Boolean).map(node =>
    `<script type="application/ld+json">${JSON.stringify(node).replaceAll('</', '<\\/')}</script>`
  ).join('\n');
}

export function layout({ title, desc, path = '/', body, jsonld = null, includeAppJs = true, wide = false, ogImage = '/og.png', noindex = false, brandH1 = false, tracker = true, ogUrl = null }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="https://5pmmsp.com${esc(path)}">
${noindex ? '<meta name="robots" content="noindex,follow">' : ''}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="https://5pmmsp.com${esc(ogUrl || path)}">
<meta property="og:type" content="website">
<meta property="og:image" content="https://5pmmsp.com${esc(ogImage)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(title)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://5pmmsp.com${esc(ogImage)}">
<meta name="theme-color" content="#101B2D">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@600;800&family=Archivo:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css?v=23">
${jsonldTags(jsonld)}
</head>
<body>
<div class="wrap${wide ? ' wrap--wide' : ''}">
<header>
  <a class="home" href="/" aria-label="5PM MSP home">
    <div class="cap"><span><i>5PM</i></span></div>
    ${brandH1
      ? `<h1 class="wordmark">${WORDMARK}<span class="vh"> Twin Cities happy hours</span></h1>`
      : `<div class="wordmark" aria-hidden="true">${WORDMARK}</div>`}
  </a>
  <p class="tag"><span>HAPPY HOURS</span> · <b>MPLS + ST PAUL</b></p>
</header>
<main>
${body}
</main>
<footer>
  <form class="news" method="post" action="/api/subscribe">
    <label for="nl-email">New deals + new bars, occasionally:</label>
    <div class="news-row">
      <input id="nl-email" name="email" type="email" required placeholder="you@example.com" autocomplete="email">
      <input type="text" name="website2" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
      <button type="submit">Sign up</button>
    </div>
  </form>
  <p class="fine"><span class="fine-nav"><a href="/minneapolis">MPLS</a> · <a href="/st-paul">STP</a> ·
  <a href="/neighborhoods">HOODS</a> · <a href="/submit">ADD A BAR</a> · <!--digest-link--><a href="/privacy">PRIVACY</a></span><br>
  Free + independent. Deals change — tap the flag on a bar page when one's off.
  Your location never leaves your phone.</p>
</footer>
</div>
${includeAppJs ? '<script type="module" src="/app.js?v=19"></script>' : ''}
${tracker ? `<!-- Our own cookieless counter: no IP stored, visitor id rotates daily. -->
<script defer src="https://data.throughputstudio.com/a.js" data-site="5pmmsp.com"></script>` : ''}
</body>
</html>`;
}

export { fmtLeft } from './time.js';

export function statusText(bar, now) {
  const { cls, text } = windowStatus(effectiveWindows(bar), now);
  return { cls, text };
}

export function schedule(bar, now, moment = now) {
  const windows = effectiveWindows(bar);
  const hours = openingHours(bar);
  const shown = windows.length ? windows : bar.hh;
  const warning = bar.closed ? 'Permanently closed' : !hours.length ? 'Hours unknown'
    : !windows.length && bar.hh.length ? 'Check happy hour times' : '';
  // Bars with no known opening hours have no effective windows; offer filters read the raw ones.
  const raw = windows.length ? '' : ` data-raw="${esc(JSON.stringify(bar.hh.map(({ dow_mask, start_min, end_min, deals, offer_tags }) => ({ dow_mask, start_min, end_min, deals, ...(offer_tags ? { offer_tags } : {}) }))))}"`;
  const attrs = `data-hh="${esc(JSON.stringify(windows))}" data-hours="${esc(JSON.stringify(hours))}"${raw}`;
  const pills = shown.map(h =>
    `<span class="hh-pill${windows.length && isActive(h, moment) ? ' on' : ''}">${fmtDows(h.dow_mask)}: ${fmtWindow(h)}</span>`).join('');
  const open = hours.some(h => isActive(h, now));
  const label = hours.length
    ? `<span data-open class="${open ? 'is-open' : 'is-closed'}">${open ? 'Open' : 'Closed'}</span>` : '';
  return { windows, shown, attrs, pills, warning, label };
}

/** href + data-keep: no-JS gets the full link, app.js re-points it as filters change. */
export const keepAttrs = (path, qs = '') =>
  `data-keep="${esc(path)}" href="${esc(path + qs)}"`;

/** Raw search data for a card: name, place names + aliases, and CONFIRMED deal text only. */
export const barSearchData = bar => ({
  n: bar.name,
  p: placeTerms({
    neighborhood: bar.neighborhood, city: bar.city,
    hood: bar.neighborhood && HOODS[bar.neighborhood], cityLabel: CITIES[bar.city] || bar.city,
  }),
  d: isCurrent(bar) ? bar.hh.map(h => h.deals).filter(Boolean) : [],
});
const compiled = new WeakMap();
export const barSearch = bar => {
  if (!compiled.has(bar)) compiled.set(bar, compile(barSearchData(bar)));
  return compiled.get(bar);
};

/** Does this bar belong in the list for the current filter state? (`saved` is client-only.) */
const offerItem = bar => ({ windows: effectiveWindows(bar), offerWindows: bar.hh });
export const barMatches = (bar, state, now) => matches({
  windows: effectiveWindows(bar), hours: openingHours(bar), price: bar.price,
  category: bar.category, patio: bar.patio, rooftop: bar.rooftop, verified: isCurrent(bar),
  offerWindows: bar.hh,
  search: state.q ? barSearch(bar) : null,
}, state, now);

/**
 * One enamel card. `now` from nowInChicago().
 * `link`  → whole card navigates to the bar page (stretched-link).
 * `dist`  → reserve a distance slot for near-me.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
/** ISO "2026-07-25" → "July 25 2026" (parsed by parts, no TZ shift). */
export function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  return (y && m && d) ? `${MONTHS[m - 1]} ${d} ${y}` : String(iso);
}

export const checkLabel = {
  current: 'Verified HH', recheck: 'Needs recheck', unknown: 'Deal unverified',
};

// Listings carry `check`; bare rows (tests, tools) get it computed the same way.
const checkOf = bar => bar.check || dealCheck(bar);
const isCurrent = bar => checkOf(bar).state === 'current';

export function trustChip(bar) {
  const check = checkOf(bar);
  const cls = check.state === 'current' ? 'verified' : check.state;
  return `<span class="chip ${cls}">${checkLabel[check.state]}</span>`;
}

export function checkDetails(bar) {
  const check = checkOf(bar);
  const parts = [];
  if (check.date) parts.push(`Deal checked <time datetime="${check.date}">${fmtDate(check.date)}</time>`);
  const link = check.source || check.menu;
  if (link) parts.push(`<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${check.source ? 'Deal source' : 'Venue menu'} ↗</a>`);
  return parts.length ? `<p class="deal-check">${parts.join(' · ')}</p>` : '';
}

/** Heart/favorite toggle (client-persisted). */
export const favBtn = (bar, n = 0, text = '') =>
  `<button class="fav" data-fav="${esc(bar.slug)}" aria-label="Save ${esc(bar.name)}" aria-pressed="false">${icon('heart')}${text ? `<span class="act-lbl">${text}</span>` : ''}<span class="fav-n" data-fav-n>${n > 0 ? n : ''}</span></button>`;

/** Category outline chip. */
export function attrChips(bar) {
  const cat = categoryName(bar.category);
  return cat ? `<span class="chip cat">${esc(cat)}</span>` : '';
}

/** Price tier as filled/dim dollar signs: $$·· for a 2-of-4 spot. */
export function priceMarks(n) {
  if (!(n >= 1 && n <= 4)) return '';
  let s = '';
  for (let i = 1; i <= 4; i++) s += `<span class="${i <= n ? 'on' : 'off'}">$</span>`;
  return `<span class="price" role="img" aria-label="Venue price ${n} of 4" title="Venue price tier, not the deal price"><span aria-hidden="true">${s}</span></span>`;
}

/** Patio / rooftop / skyway flags as outline pills (same as the other chips). */
export const barFlags = bar => [
  bar.patio ? '<span class="chip">☀ patio</span>' : '',
  bar.rooftop ? '<span class="chip">rooftop</span>' : '',
  bar.skyway ? '<span class="chip">❄ skyway</span>' : '',
].join('');

/** Full address (or city fallback) for a maps destination; shared by card and detail page. */
export const directionsQuery = bar => encodeURIComponent(bar.address
  ? `${bar.name}, ${bar.address}, ${cityName(bar.city)}, ${bar.state || 'MN'}${bar.zip ? ' ' + bar.zip : ''}`
  : `${bar.name}, ${cityName(bar.city)} ${bar.state || 'MN'}`);

const actionLink = (cls, label, ico, text, attrs) =>
  `<a class="act-btn ${cls}" aria-label="${esc(label)}" ${attrs}>${icon(ico)}<span class="act-lbl">${text}</span></a>`;

/**
 * Card order (MSP-10): name, place + distance, selected/live window, deal,
 * then secondary meta (open, freshness, price, category, amenities), then actions.
 * Full schedules and seating live on the bar page.
 */
export function barCard(bar, now, { showHood = true, dist = true, link = true, state = null, qs = '' } = {}) {
  const moment = state ? momentOf(state, now) : now;
  const { windows, shown, attrs, warning, label } = schedule(bar, now, moment);
  const st = state?.view === 'plan' ? describe(windows, now, state) : windowStatus(windows, now);
  const active = st.cls === 'now';
  const hidden = state && !barMatches(bar, state, now);
  const path = `/bar/${bar.slug}`;
  const title = link
    ? `<a class="card-link" ${keepAttrs(path, qs)}>${esc(bar.name)}</a>`
    : esc(bar.name);
  // Advertised-only times (no confirmed window) stay labelled as unconfirmed.
  const adv = !windows.length && shown[0]
    ? `<span class="hh-none">Advertised ${fmtDows(shown[0].dow_mask)} ${fmtWindow(shown[0])}, unconfirmed</span>`
    : !windows.length ? '<span class="hh-none">Times not on file</span>' : '';
  const more = shown.length > 1 ? `<span class="more">+${shown.length - 1} more on details</span>` : '';
  const deal = windows.length ? st.deal : dealDisplay(shown[0]?.deals);
  const support = state && hasOfferFacet(state) && !hidden ? offerSupport(offerItem(bar, now), state, now) : [];
  const dealHit = state?.q ? scoreBar(barSearch(bar), parseQuery(state.q)).deal : null;
  const dealText = dealHit && dealHit !== deal ? dealHit : '';   // never repeat the deal line
  const check = checkOf(bar);
  const loc = esc(showHood || !bar.neighborhood ? placeLabel(bar, ' · ') : cityName(bar.city));
  const meta = [label, warning && `<span class="warn">${esc(warning)}</span>`, trustChip(bar), priceMarks(bar.price), attrChips(bar), barFlags(bar)].filter(Boolean).join('');
  const dq = directionsQuery(bar);
  const n = esc(bar.name);
  const acts = [
    actionLink('dir', `Directions to ${bar.name}`, 'pin', 'Directions',
      `data-lat="${bar.lat}" data-lng="${bar.lng}" data-q="${dq}" href="https://www.google.com/maps/search/?api=1&query=${dq}" target="_blank" rel="noopener noreferrer"`),
    link ? actionLink('', `Details for ${bar.name}`, 'info', 'Details', keepAttrs(path, qs)) : '',
    favBtn(bar, 0, 'Save'),
    link ? actionLink('', `Share ${bar.name}`, 'share', 'Share', `data-share data-title="${n}" data-keep="${path}" data-hash="#share" href="${path}#share"`) : '',
    link ? actionLink('', `Report a change for ${bar.name}`, 'flag', 'Report', `data-keep="${path}" data-hash="#report" href="${path}#report"`) : '',
  ].join('');
  return `<article class="card${active ? ' active' : ''}${link ? ' card--link' : ''}"${hidden ? ' hidden' : ''} data-check="${check.state}" data-lat="${bar.lat}" data-lng="${bar.lng}" data-slug="${esc(bar.slug)}" data-s="${esc(JSON.stringify(barSearchData(bar)))}" data-price="${bar.price ?? ''}" data-cat="${esc(bar.category ?? '')}"${bar.patio ? ' data-patio' : ''}${bar.rooftop ? ' data-rooftop' : ''}${check.state === 'current' ? ' data-verified' : ''} ${attrs}>
  <h3>${title}</h3>
  <div class="where"><p class="loc">${loc}</p>${dist ? '<span class="dist" data-dist hidden></span>' : ''}</div>
  <p class="when"><span class="${st.cls}" data-status>${esc(st.text)}</span>${adv}${more}</p>
  <p class="deal" data-deal${deal ? '' : ' hidden'}>${esc(deal)}</p>
  <p class="deal deal--offer" data-offer-match${support.length ? '' : ' hidden'}>${support.length ? 'Offer match: ' + esc(support.join(' · ')) : ''}</p>
  <p class="deal deal--match" data-deal-match${dealText ? '' : ' hidden'}>${dealText ? 'Deal match: ' + esc(dealText) : ''}</p>
  <div class="meta">${meta}</div>
  ${checkDetails(bar)}
  <div class="card-acts">${acts}</div>
</article>`;
}

export const cityName = c => CITIES[c] || c;

// Inline line-icons (stroke = currentColor). Default set — alternates live in
// docs/brand.md; swap the path here to change the whole site.
const ICONS = {
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 2.5 15 0 18M12 3c-2.5 2.5-2.5 15 0 18"/>',
  pin: '<path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  heart: '<path d="M12 20s-7-4.5-9.5-9A5 5 0 0 1 12 6a5 5 0 0 1 9.5 5c-2.5 4.5-9.5 9-9.5 9z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8 15.8 6.4M8.2 13.2l7.6 4.4"/>',
  phone: '<path d="M7 3h3l2 5-2.5 1.5a12 12 0 0 0 5 5L16 12l5 2v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4 5.2 2 2 0 0 1 6 3z"/>',
};
export const icon = name =>
  `<svg class="ico" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
