import { webUrl, dealCheck } from './lib/verification.js';
import { dealDisplay, dealMissing, MISSING_DEAL_TEXT } from '../public/deals.js';
import { publicNote } from './lib/notes.js';
// SSR pages: home, neighborhood, city, bar detail, submit, map, 404.
import { layout, barCard, schedule, esc, cityName, icon, trustChip, attrChips, favBtn, withUtm, priceMarks, barFlags, fmtDate, keepAttrs, barMatches, barSearch, checkDetails, checkLabel, directionsQuery, fitTitle } from './lib/html.js';
import { allBarsWithHH, barBySlug, hoodCounts, hoodName, placeLabel, CITIES, HOODS, COMO_CITIES } from './lib/data.js';
import { nowInChicago, openingHours, effectiveWindows, rankBars, fmtWindow, fmtDows, fmtTime, hasDow, nextStart } from './lib/time.js';
import { barJsonLd, listJsonLd, breadcrumbJsonLd } from './lib/schema.js';
import { HOOD_BLURBS, CITY_BLURBS } from './lib/hoods.js';
import { placeIndexable, placeFacts, placeTable, placeHeading, placeTitle, relatedPlaces, relatedNav, barsWord, concreteBar } from './lib/placepage.js';
import { browseWindows, intentNav, PLACES } from './lib/discovery.js';
import { parseQuery, byRelevance, searchStatus } from './lib/search.js';
import {
  parseFilters, filtersQuery, hasFacets, isDefault, momentOf, planLabel, describe, nextUp, emptyText,
  VIEWS, VIEW_LABELS, DAY_KEYS, DAY_NAMES, TIME_CHOICES, timeParam, CATEGORIES,
} from './lib/filters.js';
import { listPreview, listShareUrl, barShareMoment, barShareQuery, barShareFeature, windowLine, momentLabel, SHARE_ORIGIN } from './lib/share.js';
import { OFFER_KINDS, OFFER_LABELS, DEAL_LIMITS, DEAL_LABELS } from './lib/offers.js';

import { claimsOpen } from './lib/claims.js';

// The one contact address (MSP-25). Change it here, not in the copy.
export const CONTACT_EMAIL = 'hi@5pmmsp.com';
const contactLink = `<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>`;
import { digestOpen } from './lib/digest.js';
import { suggestionsOn } from './lib/suggest.js';
export const html = body => new Response(body, {
  headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate' },
});

const hoodChips = (hoods, qs = '') => `<div class="hoods">${hoods.map(h =>
  `<a class="hood" ${keepAttrs('/' + h.slug, qs)}>${esc(h.name)} <small>${h.count}</small></a>`).join('')}</div>`;

export const clock = now => {
  const h = Math.floor(now.minutes / 60) % 12 || 12;
  const m = String(now.minutes % 60).padStart(2, '0');
  return `${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][now.dow]} ${h}:${m} ${now.minutes < 720 ? 'AM' : 'PM'}`;
};

// Filter controls. Everything is a plain link or GET form, so it works with
// JS off; app.js upgrades it in place and keeps the same URL state.
const timeLabel = m => { const h = Math.floor(m / 60), ap = h < 12 ? 'AM' : 'PM';
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${ap}`; };
const TIME_OPTS = (sel) => TIME_CHOICES.map(m =>
  `<option value="${timeParam(m)}"${m === sel ? ' selected' : ''}>${timeLabel(m)}</option>`).join('');
const DAY_OPTS = sel => DAY_NAMES.map((d, i) =>
  `<option value="${DAY_KEYS[i]}"${i === sel ? ' selected' : ''}>${d}</option>`).join('');
// Venue price tier ($–$$$$) and deal price (Under $5 / $5 or less) are different filters.
const FACETS = [
  ['Venue price', 'price', [['1', '$'], ['2', '$$'], ['3', '$$$'], ['4', '$$$$']]],
  ['Venue type', 'cat', [['cocktail-bar', 'Cocktail'], ['bar-restaurant', 'Bar &amp; Rest.'], ['dive-bar', 'Dive'], ['lounge', 'Lounge']]],
  ['Offer', 'offer', OFFER_KINDS.map(k => [k, OFFER_LABELS[k]])],
  ['Deal price', 'deal', [['', 'Any'], ...DEAL_LIMITS.map(k => [k, DEAL_LABELS[k]])]],
  ['Features', 'flag', [['patio', '☀ Patio'], ['rooftop', 'Rooftop'], ['verified', '◆ Verified']]],
];

// Labeled search field. It sits outside the filter form but belongs to it (form=...), so a
// plain GET submit keeps every other filter and the page works with JS off.
const clearSearchHref = (s, path) => path + filtersQuery({ ...s, q: '' });
function searchBar(s, path, n) {
  return `<div class="searchbar" role="search">
  <label class="search-label" for="hh-q">Search venues, neighborhoods, cities or deals</label>
  <div class="search-row">
    <input id="hh-q" class="search-input" type="search" name="q" form="hh-filterform" value="${esc(s.q)}" maxlength="80" placeholder="Red Cow, North Loop, oysters…" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-describedby="hh-q-status" data-q>
    <button type="submit" form="hh-filterform" class="search-btn" data-apply>Search</button>
    <a class="search-clear" href="${esc(clearSearchHref(s, path))}" data-q-clear${s.q ? '' : ' hidden'}>Clear search</a>
  </div>
  <p class="search-status" id="hh-q-status" data-search-status role="status"${s.q ? '' : ' hidden'}>${s.q ? esc(searchStatus(s.q, n)) : ''}</p>
</div>`;
}

function filterControls(s, path, now, n, area, env) {
  const rail = VIEWS.map(v => {
    const href = path + filtersQuery({ ...s, view: v });
    return `<a href="${esc(href)}" rel="nofollow" data-st="${v}"${s.view === v ? ' aria-current="true"' : ''}>${VIEW_LABELS[v]}</a>`;
  }).join('');
  const check = (name, value, label, on, extra = '') =>
    `<label class="fchip"><input type="checkbox" name="${name}" value="${value}"${on ? ' checked' : ''}${extra}><span>${label}</span></label>`;
  const radio = (v, label) =>
    `<label class="fchip"><input type="radio" name="deal" value="${v}"${s.deal === v ? ' checked' : ''}><span>${label}</span></label>`;
  const on = (key, v) => key === 'price' ? s.price.includes(+v) : key === 'cat' ? s.cat.includes(v) : s.offer.includes(v);
  const groups = FACETS.map(([title, key, opts], i) => `<div class="fgroup" role="group" aria-labelledby="fg-${i}"><span class="fgroup-k" id="fg-${i}">${title}</span>${opts.map(([v, label]) =>
    key === 'flag' ? check(v, '1', label, s[v])
      : key === 'deal' ? radio(v, label) : check(key, v, label, on(key, v))).join('')}</div>`).join('');
  return `${searchBar(s, path, n)}
<nav class="status-rail" data-status-rail aria-label="Which happy hours to show">${rail}</nav>
<form class="filterform" method="get" action="${esc(path)}" id="hh-filterform" data-filterform>
  <input type="hidden" name="view" value="${s.view}">
  <div class="timerow" data-timerow${s.view === 'plan' ? '' : ' hidden'}>
    <label for="hh-day">Day</label><select id="hh-day" name="day" data-hh-day>${DAY_OPTS(s.day)}</select>
    <label for="hh-time">Time</label><select id="hh-time" name="time" data-hh-time>${TIME_OPTS(s.time)}</select>
    <span class="tz">Chicago time</span>
  </div>
  <div class="frow">
    ${check('saved', '1', '♥ Saved', s.saved, ' data-f-saved')}
    <details class="filters-wrap" data-filters${hasFacets({ ...s, saved: false }) ? ' open' : ''}>
      <summary class="filters-btn">Filters</summary>
      <div class="filters">${groups}</div>
    </details>
    <button type="submit" class="apply" data-apply>Apply</button>
    <a class="reset" href="${esc(path)}" data-reset${isDefault(s) ? ' hidden' : ''}>Clear all</a>
    <button type="button" class="share-list" data-share-list data-area="${esc(area)}" aria-haspopup="dialog" hidden>${icon('share')}<span>Share this list</span></button>
  </div>
</form>
${shareDialog()}
<p class="hint" data-invalid${s.invalid.length ? '' : ' hidden'}>Some options in that link weren't recognised, so they were ignored.</p>
<noscript><p class="hint">Saved bars live on this device and need JavaScript to filter. The map needs JavaScript too; the list below has every deal, time and directions link.</p></noscript>
${viewSwitch()}${suggestions(env)}`;
}

// List / Map switch + the (empty) map region. Hidden until app.js runs, so with JS off
// the list is the whole page. The map itself is a separate script loaded on first use.
const viewSwitch = () => `<div class="viewswitch" data-viewswitch role="group" aria-label="Results view" hidden>
  <button type="button" data-view-btn="list" aria-pressed="true">List</button>
  <button type="button" data-view-btn="map" aria-pressed="false">Map</button>
</div>
<p class="mp-note" data-map-note role="status" hidden></p>
<section class="mp" data-map aria-label="Map of matching bars" hidden></section>`;

// Optional on-device suggestions (MSP-19). Nothing is rendered unless SUGGESTIONS=on.
const suggestions = env => !suggestionsOn(env) ? '' : `
<div class="sg-bar"><button type="button" class="sg-btn" data-suggest-btn aria-expanded="false" aria-controls="sg-panel" hidden>✦ For you</button></div>
<section class="sg" id="sg-panel" data-suggest aria-labelledby="sg-h" hidden></section>`;

/** Share dialog shell. Hidden until app.js fills it from the live filter state (nothing here is personal). */
const shareDialog = () => `<dialog id="list-share-dialog" class="modal" data-list-share aria-labelledby="ls-h">
  <div class="panel">
    <div class="modal-head"><h3 id="ls-h">Share this list</h3><button type="button" class="modal-x" data-ls-close aria-label="Close">✕</button></div>
    <p class="ls-title" data-ls-title></p>
    <p class="modal-sub" data-ls-facts></p>
    <ul class="ls-notes" data-ls-notes></ul>
    <label class="ls-q" data-ls-qrow hidden><input type="checkbox" data-ls-q checked> <span>Include my search <b data-ls-qtext></b></span></label>
    <label for="ls-url">Link (Chicago time, public filters only)</label>
    <input id="ls-url" type="text" readonly data-ls-url>
    <div class="ls-acts"><button type="button" data-ls-copy>Copy link</button><button type="button" class="ghost" data-ls-native hidden>Share…</button></div>
    <p class="modal-sub" role="status" aria-live="polite" data-ls-status></p>
  </div>
</dialog>`;

/**
 * Link preview for a filtered list: title/description say what the link shows, and og:url is the shared
 * URL so scrapers keep the filters. rel=canonical stays the clean path and the page stays noindex.
 */
function listMeta(state, path, area, now, count) {
  if (isDefault(state)) return {};
  const pv = listPreview(area, state, now, { count });
  return {
    title: fitTitle(pv.title),
    desc: `${[...pv.facts, 'Chicago time'].join(' · ')}. Opens with the same filters.`.slice(0, 200),
    ogUrl: listShareUrl(path, state, now).slice(SHARE_ORIGIN.length),
  };
}

/** Controls + the empty-results block, given the bars that survived the filter. */
export function filterBlock(s, path, now, bars, area = 'Twin Cities', env) {
  const visible = bars.filter(b => barMatches(b, s, now));
  const up = visible.length || s.q ? null : nextUp(bars.map(b => ({ b, name: b.name, windows: schedule(b, now).windows })), momentOf(s, now));
  const empty = `<div class="empty" data-empty${visible.length ? ' hidden' : ''}><p data-empty-text>${esc(emptyText(s))}</p>
  <p data-upcoming aria-live="polite">${up ? `Next up: <a ${keepAttrs('/bar/' + up.item.b.slug, filtersQuery(s))}>${esc(up.item.b.name)}</a> · ${DAY_NAMES[up.dow].slice(0, 3)} ${esc(fmtWindow(up.hh))}` : ''}</p>
  <p class="empty-actions">
    <a class="reset" href="${esc(clearSearchHref(s, path))}" data-q-clear${s.q ? '' : ' hidden'}>Clear search</a>
    <a class="reset" href="${esc(path + filtersQuery({ ...parseFilters(''), q: s.q }))}" data-q-only${s.q && !isDefault({ ...s, q: '' }) ? '' : ' hidden'}>Clear filters, keep search</a>
    <a class="reset" ${keepAttrs('/', filtersQuery(s))} data-q-all${s.q && path !== '/' ? '' : ' hidden'}>Search all bars</a>
    <a class="reset" href="${esc(path)}" data-reset-empty>Clear all filters</a></p></div>`;
  return { controls: filterControls(s, path, now, visible.length, area, env), empty, count: visible.length };
}

/**
 * A bar page is offered to Google only when it is finished: open, at least one
 * concrete deal, and a current check. Other pages still work and are linked.
 */
export const barIndexable = bar => !bar.closed
  && concreteBar(bar)
  && (bar.check || dealCheck(bar)).state === 'current';
// Meta description: the bar count, plus the first fact sentence when it fits.
const placeDesc = (name, bars, facts) => {
  const base = `${name} happy hours: ${barsWord(bars.length)} with times, deals and the date we last checked.`;
  return facts[0] && base.length + facts[0].length < 200 ? `${base} ${facts[0]}` : base;
};
const sorted = (bars, state) => byRelevance(bars, parseQuery(state.q), barSearch);
export const plural = n => `${n} bar${n === 1 ? '' : 's'}`;

export async function home({ env, url }) {
  const subscribed = url.searchParams.get('subscribed');
  const now = nowInChicago();
  const bars = await allBarsWithHH(env.DB);

  // Show ALL bars — happy-hour-active first, then soonest upcoming, then the rest.
  const state = parseFilters(url.searchParams, now), qs = filtersQuery(state);
  const q = parseQuery(state.q);
  const ranked = rankBars(bars.map(b => ({ b, name: b.name, windows: effectiveWindows(b) })), momentOf(state, now));
  const fb = filterBlock(state, '/', now, bars, 'Twin Cities', env);
  const rail = ranked.length
    ? byRelevance(ranked.map(x => x.b), q, barSearch).map(b => barCard(b, now, { state, qs })).join('')
    : '<div class="empty">No bars on file yet.</div>';

  return html(layout({
    title: '5PM MSP — Twin Cities happy hour finder',
    desc: `Happy hours across Minneapolis + St Paul — ${bars.length} bars, filterable by neighborhood, time, and what's pouring right now.`,
    path: '/',
    wide: true,
    brandH1: true,
    noindex: !isDefault(state),
    ...listMeta(state, '/', 'Twin Cities', now, fb.count),
    body: `
${subscribed ? '<div class="ok-note">You\'re on the list. New deals + new bars, occasionally — never spam.</div>' : ''}
<div class="actions">
  <button class="btn primary" data-nearme hidden>◉ Near me</button>
  <a class="btn primary" data-nearme-fallback ${keepAttrs('/neighborhoods', qs)}>Browse neighborhoods</a>
</div>
<p class="hint">location stays on your phone — we never see it</p>
<div class="countline"><b data-count aria-live="polite">${plural(fb.count)}</b><i></i><span data-clock>${clock(now)}</span></div>
${fb.controls}
<div data-cards data-ranked>${rail}</div>
${fb.empty}
<p class="hint" style="margin-top:20px"><a ${keepAttrs('/neighborhoods', qs)} style="color:var(--filament)">Browse all neighborhoods →</a></p>
<button class="dice-fab" data-roulette aria-label="Bar roulette — jump to a random open bar" title="Bar roulette">🎲</button>`,
    jsonld: {
      '@context': 'https://schema.org', '@type': 'WebSite', name: '5PM MSP',
      url: 'https://5pmmsp.com', description: 'Twin Cities happy hour finder',
    },
  }));
}

export async function hoodPage({ env, params, url }) {
  if (params.hood === 'como') {
    const counts = await hoodCounts(env.DB);
    const qs = filtersQuery(parseFilters(url.searchParams, nowInChicago()));
    const choices = Object.entries(COMO_CITIES).map(([slug, city]) => ({
      slug, name: placeLabel({ city, neighborhood: slug }),
      count: counts.find(h => h.slug === slug)?.count || 0,
    }));
    return html(layout({
      title: 'Como happy hours — Minneapolis and St Paul — 5PM MSP',
      desc: 'Choose Como in Minneapolis or Como in St Paul.',
      path: '/como',
      noindex: !isDefault(parseFilters(url.searchParams, nowInChicago())),
      body: `<p class="crumb"><a ${keepAttrs('/', qs)}>home</a> / <a ${keepAttrs('/neighborhoods', qs)}>neighborhoods</a></p>
<div class="hoodline"><h1>Which Como?</h1></div>
${hoodChips(choices, qs)}`,
    }));
  }
  if (!Object.hasOwn(HOODS, params.hood)) return null;
  const now = nowInChicago();
  const state = parseFilters(url.searchParams, now), qs = filtersQuery(state);
  const comoCity = COMO_CITIES[params.hood];
  const open = await allBarsWithHH(env.DB);
  const bars = open.filter(b => b.neighborhood === params.hood && (!comoCity || b.city === comoCity));
  if (!bars.length && !comoCity) return null;
  const name = hoodName(params.hood);
  const citySlug = comoCity || bars[0].city;
  const city = cityName(citySlug);
  const guided = Object.hasOwn(PLACES, params.hood) && params.hood !== 'twin-cities';
  const intro = HOOD_BLURBS[params.hood] || '';
  const facts = placeFacts(bars);
  const search = comoCity ? `${name}, ${city}` : name;
  const fb = filterBlock(state, `/${params.hood}`, now, bars, name, env);
  return html(layout({
    title: placeTitle(search, bars.length),
    desc: placeDesc(`${name}, ${city}`, bars, facts),
    path: `/${params.hood}`,
    ogImage: bars.length ? `/og/hood/${params.hood}.png` : '/og.png',
    noindex: !placeIndexable(bars) || !isDefault(state),
    ...listMeta(state, `/${params.hood}`, name, now, fb.count),
    wide: true,
    body: `
<p class="crumb"><a ${keepAttrs('/', qs)}>home</a> / <a ${keepAttrs('/' + citySlug, qs)}>${esc(city)}</a></p>
<div class="hoodline"><h1>${esc(placeHeading(search, bars.length))}</h1><em data-count aria-live="polite">${plural(fb.count)}</em><time data-clock>${clock(now)}</time></div>
${intro ? `<p class="intro">${esc(intro)}</p>` : ''}
<p class="intro facts">${esc(facts.join(' '))}</p>
${placeTable(bars, qs)}
${relatedNav(relatedPlaces(open, params.hood), qs)}
${guided ? intentNav(bars, params.hood) : ''}
${fb.controls}
<div id="all-bars" data-cards>${sorted(bars, state).map(b => barCard(b, now, { showHood: false, state, qs })).join('')}</div>
${fb.empty}
${dayLinks()}
<p class="hint">missing a bar? <a href="/submit" style="color:var(--filament)">add it</a></p>`,
    jsonld: [
      listJsonLd({
        name: `${name}, ${city} happy hours`,
        description: [intro, ...facts].filter(Boolean).join(' '),
        path: `/${params.hood}`,
        bars,
      }),
      breadcrumbJsonLd([
        { name: 'Home', path: '/' },
        { name: city, path: `/${citySlug}` },
        { name, path: `/${params.hood}` },
      ]),
    ],
  }));
}

export async function cityPage({ env, params, url }) {
  const city = params.city;
  if (!Object.hasOwn(CITIES, city)) return null;
  const now = nowInChicago();
  const state = parseFilters(url.searchParams, now), qs = filtersQuery(state);
  const open = await allBarsWithHH(env.DB);
  const bars = open.filter(b => b.city === city);
  const hoods = (await hoodCounts(env.DB)).filter(h => h.city === city && h.slug !== city);
  if (!bars.length) return null;
  const label = cityName(city);
  const fb = filterBlock(state, `/${city}`, now, bars, label, env);
  const guided = Object.hasOwn(PLACES, city) && city !== 'twin-cities';
  const intro = guided ? [CITY_BLURBS[city], `${hoods.length} neighborhoods with happy hours on file; the links below skip straight to what you need.`].filter(Boolean).join(' ')
    : hoods.length ? `Spread over ${hoods.length} neighborhood${hoods.length === 1 ? '' : 's'}.` : '';
  const facts = placeFacts(bars);
  return html(layout({
    title: placeTitle(label, bars.length),
    desc: placeDesc(label, bars, facts),
    path: `/${city}`,
    ogImage: `/og/city/${city}.png`,
    wide: true,
    noindex: !placeIndexable(bars) || !isDefault(state),
    ...listMeta(state, `/${city}`, label, now, fb.count),
    body: `
<p class="crumb"><a ${keepAttrs('/', qs)}>home</a></p>
<div class="hoodline"><h1>${esc(placeHeading(label, bars.length))}</h1><em data-count aria-live="polite">${plural(fb.count)}</em><time data-clock>${clock(now)}</time></div>
${intro ? `<p class="intro">${esc(intro)}</p>` : ''}
<p class="intro facts">${esc(facts.join(' '))}</p>
${placeTable(bars, qs)}
${relatedNav(relatedPlaces(open, city), qs)}
${guided ? intentNav(bars, city) : ''}
${hoods.length ? hoodChips(hoods, qs) : ''}
${fb.controls}
<div id="all-bars" data-cards>${sorted(bars, state).map(b => barCard(b, now, { state, qs })).join('')}</div>
${fb.empty}
${dayLinks()}`,
    jsonld: [
      listJsonLd({ name: `${label} happy hours`, description: [intro, ...facts].filter(Boolean).join(' '), path: `/${city}`, bars }),
      breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: label, path: `/${city}` }]),
    ],
  }));
}

// ── Day + late-night landing pages ─────────────────────────────────────────
// "friday happy hour minneapolis" is a real, high-intent query. A site with
// no page for it cannot rank for it, however good the meta tags are.
const DAYS = [
  { slug: 'monday', name: 'Monday', dow: 0 },
  { slug: 'tuesday', name: 'Tuesday', dow: 1 },
  { slug: 'wednesday', name: 'Wednesday', dow: 2 },
  { slug: 'thursday', name: 'Thursday', dow: 3 },
  { slug: 'friday', name: 'Friday', dow: 4 },
  { slug: 'saturday', name: 'Saturday', dow: 5 },
  { slug: 'sunday', name: 'Sunday', dow: 6 },
];
export const DAY_SLUGS = [...DAYS.map(d => d.slug), 'late-night'];

/** Internal link row. Crawlable path into every day page from every list page. */
export const dayLinks = () => `<nav class="daylinks" aria-label="Happy hours by day">
<span class="dl-k">By day</span>${DAYS.map(d =>
  `<a href="/${d.slug}">${d.name}</a>`).join('')}<a href="/late-night">Late night</a>
</nav>`;

/** Shared renderer for the day + late-night pages. */
function listingPage({ title, desc, path, heading, intro, bars, now, state, qs, env }) {
  const area = heading.replace(/ happy hours$/, '');
  const fb = filterBlock(state, path, now, bars, area, env);
  return html(layout({
    title, desc, path, ogImage: `/og/day${path}.png`, wide: true, noindex: !isDefault(state),
    ...listMeta(state, path, area, now, fb.count),
    body: `
<p class="crumb"><a ${keepAttrs('/', qs)}>home</a></p>
<div class="hoodline"><h1>${esc(heading)}</h1><em data-count aria-live="polite">${plural(fb.count)}</em><time data-clock>${clock(now)}</time></div>
<p class="intro">${esc(intro)}</p>
${fb.controls}
<div data-cards>${sorted(bars, state).map(b => barCard(b, now, { state, qs })).join('')}</div>
${fb.empty}
${dayLinks()}
<p class="hint">missing a bar? <a href="/submit" style="color:var(--filament)">add it</a></p>`,
    jsonld: [
      listJsonLd({ name: heading, description: intro, path, bars }),
      breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: heading, path }]),
    ],
  }));
}

export async function dayPage({ env, params, url }) {
  const day = DAYS.find(d => d.slug === params.day);
  if (!day) return null;
  const now = nowInChicago();
  // A window belongs to the day it STARTS on, which is what "Friday happy
  // hour" means to a person even when the window runs past midnight.
  const matched = (await allBarsWithHH(env.DB))
    .map(b => ({ b, ws: browseWindows(b).filter(h => hasDow(h.dow_mask, day.dow)) }))
    .filter(x => x.ws.length)
    .sort((a, z) =>
      Math.min(...a.ws.map(w => w.start_min)) - Math.min(...z.ws.map(w => w.start_min)) ||
      a.b.name.localeCompare(z.b.name));
  if (!matched.length) return null;

  const bars = matched.map(x => x.b);
  const earliest = Math.min(...matched.flatMap(x => x.ws.map(w => w.start_min)));
  const verified = bars.filter(b => b.check?.state === 'current').length;
  const heading = `${day.name} happy hours`;
  return listingPage({
    env,
    title: `${day.name} happy hours in Minneapolis and St Paul — 5PM MSP`,
    desc: `${bars.length} Twin Cities bars with a ${day.name} happy hour, earliest first. Real windows, real deals, ${verified} verified.`,
    path: `/${day.slug}`,
    heading,
    intro: `${bars.length} bars across Minneapolis and St Paul run a happy hour on ${day.name}, listed earliest first. The first one starts at ${fmtTime(earliest)}, and ${verified} of these listings ${verified === 1 ? 'is' : 'are'} verified against the bar's own site.`,
    bars,
    now,
    state: parseFilters(url.searchParams, { dow: day.dow }),
    qs: filtersQuery(parseFilters(url.searchParams, { dow: day.dow })),
  });
}

const LATE_START = 1260; // 9 PM

export async function lateNightPage({ env, url }) {
  const now = nowInChicago();
  const matched = (await allBarsWithHH(env.DB))
    .map(b => ({
      b,
      // Starts at 9 PM or later, or runs past midnight (end <= start).
      ws: browseWindows(b).filter(h => h.start_min >= LATE_START || (h.end_min >= 0 && h.end_min <= h.start_min)),
    }))
    .filter(x => x.ws.length)
    .sort((a, z) =>
      Math.max(...z.ws.map(w => w.start_min)) - Math.max(...a.ws.map(w => w.start_min)) ||
      a.b.name.localeCompare(z.b.name));
  if (!matched.length) return null;

  const bars = matched.map(x => x.b);
  const latest = Math.max(...matched.flatMap(x => x.ws.map(w => w.start_min)));
  return listingPage({
    env,
    title: 'Late night happy hours in Minneapolis and St Paul — 5PM MSP',
    desc: `${bars.length} Twin Cities bars with a late happy hour, latest first. Deals that start at 9 PM or later, or run past midnight.`,
    path: '/late-night',
    heading: 'Late night happy hours',
    intro: `${bars.length} bars in Minneapolis and St Paul run a happy hour that starts at 9 PM or later, or keeps going past midnight. Listed latest first, so the top of this page is the last call worth crossing town for. The latest one starts at ${fmtTime(latest)}.`,
    bars,
    now,
    state: parseFilters(url.searchParams, now),
    qs: filtersQuery(parseFilters(url.searchParams, now)),
  });
}

export async function neighborhoodsPage({ env, url }) {
  const hoods = await hoodCounts(env.DB);
  const groups = [
    { name: 'Minneapolis', hoods: [], link: '/minneapolis' },
    { name: 'St Paul', hoods: [], link: '/st-paul' },
    { name: 'Around the metro', hoods: [] },
  ];
  for (const h of hoods) {
    if (h.city === 'minneapolis') groups[0].hoods.push(h);
    else if (h.city === 'st-paul') groups[1].hoods.push(h);
    else groups[2].hoods.push(h);
  }
  const qs = filtersQuery(parseFilters(url.searchParams, nowInChicago()));
  const total = hoods.reduce((n, h) => n + h.count, 0);
  return html(layout({
    title: 'Browse neighborhoods — 5PM MSP',
    desc: `Every neighborhood we track across the Twin Cities — ${total} bars with happy hours.`,
    path: '/neighborhoods',
    body: `
<p class="crumb"><a ${keepAttrs('/', qs)}>home</a></p>
<div class="rail-label"><h1>Browse neighborhoods</h1><small>${total} bars</small></div>
${groups.filter(g => g.hoods.length).map(g => `
<div class="rail-label"><h2 style="font-size:19px">${g.link ? `<a ${keepAttrs(g.link, qs)} style="text-decoration:none">${esc(g.name)}</a>` : esc(g.name)}</h2>
<small>${g.hoods.reduce((n, h) => n + h.count, 0)} bars</small></div>
${hoodChips(g.hoods, qs)}`).join('')}`,
  }));
}

export function privacyPage({ env } = {}) {
  return html(layout({
    title: 'Privacy — 5PM MSP',
    desc: 'What we know about you (almost nothing) and why.',
    path: '/privacy',
    includeAppJs: false,
    body: `
<p class="crumb"><a href="/">home</a></p>
<div class="rail-label"><h1>Privacy</h1></div>
<div class="prose">
<p>The short version: <b>we don't want your data.</b> This site helps you find a
happy hour, then gets out of the way.</p>

<h3>Your location never leaves your phone</h3>
<p>When you tap "Near me," your browser asks you for permission and does the
distance math <i>on your device</i>. Your location is never sent to us, stored,
or shared. We literally cannot see it. If that ever changed, this page would
say so in big letters.</p>
<p>The List / Map switch works the same way. Map pins are our own venue
coordinates drawn on the page; the map loads nothing from other sites unless you
turn on "Street tiles". Then OpenStreetMap's servers see your IP address and the
area on screen. That area is fitted to the bars on your list, never to where you
are. If you've used "Near me," your position appears only as a dot on your own
screen.</p>

${suggestionsOn(env) ? `<p>The optional "For you" panel works the same way. It ranks bars
on your device from your saved hearts, the preferences you tick in it and your
current filters (and distance, if you used "Near me"). It only looks at bar
details such as price tier, venue type and patio, never at who you might be. Your
choices stay in your browser's storage, are never added to a link or sent to us,
and "Reset suggestions" clears them.</p>` : ''}

<h3>No accounts, no cookies that track you</h3>
<p>There's nothing to sign up for. Your saved bars (the hearts) live in your
browser's own storage, on your device, where we can't read them. Close the tab
and they're still yours; clear your browser data and they're gone.</p>

<h3>The two numbers we count</h3>
<p>We show how popular a bar is, and that needs counting — so here is exactly
what's counted, and what isn't.</p>
<p><b>Hearts.</b> When you tap a heart we add <i>one</i> to that bar's tally
(untapping subtracts one). We store a single number per bar, like "hearts: 34."
We do not store who tapped, from what device, or which bars any one person
saved. Your own list is still only on your device — we just know the total
moved.</p>
<p><b>Shared links.</b> The link in the share box carries a short random tag,
so when someone opens it we can count that a share was opened and for which
bar. We keep the tag, the bar, and the time. No IP address, no browser
fingerprint, nothing that ties two visits together as the same person. The tag
belongs to the copied link, not to you — and a link you never send is a tag
we never see.</p>
<p>Both are counters, not profiles. There is no way for us to work backwards
from either one to a person, which is the point.</p>

<h3>Keeping the heart count honest</h3>
<p>A public counter invites stuffing, and the usual defence — "one vote per
account" — would mean knowing who you are. We do it without that. When a heart
is tapped we take your IP address, mix it with the bar and a secret that
changes every day, and keep only the resulting fingerprint. That fingerprint
lets us notice "this one has already been counted for this bar today" and
nothing else: your IP is never written down, the fingerprint can't be turned
back into it, and today's can't be matched to yesterday's, because the secret
has rotated. They're deleted after two days.</p>
<p>It means one heart per bar, per day, per source, and a ceiling on how many
any one source can cast. It also means the numbers are approximate by design —
we'd rather show a slightly soft count than build a system that recognises
people.</p>

<h3>Analytics without surveillance</h3>
<p>We count visits with our own small counter, run on Cloudflare. It sets no
cookies and stores no IP address. To tell one visit from two, it mixes your IP
and browser type with a secret that changes every day and keeps only the
resulting fingerprint, so today's visitor can't be matched to yesterday's.
Raw counts are deleted after 13 months. We can see "some people looked at
Nordeast bars on a Tuesday," never "this specific person did."</p>

<h3>What we do keep</h3>
<p>If you submit a bar, report a wrong deal, or join the newsletter, we keep
what you typed (and your email, for the newsletter; unsubscribing is one
click). Forms are protected by Cloudflare Turnstile, which checks you're
human. Plus the two counters above. That's the whole list.</p>
${digestOpen(env) ? `<p>The weekly digest is a separate list from the occasional news list. If you
opt in, we email you one link to confirm (it works for 72 hours; nothing else
is sent until you use it). We keep your email, the neighborhoods you chose, when
you agreed and when you confirmed. Mail goes out through Postmark, which sees
your address to deliver it, with its open and click tracking turned off. The neighborhoods are ones you tick on the form, never your
location. We use them to pick that week's deals and for nothing else. Every
email links to a page where you can change areas or unsubscribe in one tap.
Unsubscribing stops the digest at once; we keep your address on file only as
"unsubscribed", so we don't mail you again by mistake. Nothing in the digest
tracks who opened it or clicked. Links to bar pages are the same for everyone.</p>` : ''}
<p>Venue owners who ask for listing access give a name, business email and
evidence of their connection. Only our staff see it, it is never shown on the
site, and we delete it 90 days after a request is rejected or access ends.</p>

<h3>Who we'd share data with</h3>
<p>Nobody. There are no ads, no sponsors, no data sales. The site runs on
Cloudflare, so requests pass through their infrastructure like any website.</p>

<h3>Questions?</h3>
<p>Spot something that doesn't match what's written here? <a href="/submit">Tell
us</a>. We'd genuinely want to know.</p>
<p>How we check listings: <a href="/bot">about our checker</a>.</p>
<p>Questions: ${contactLink}</p>
</div>`,
  }));
}

// For a bar owner or web host who finds the checker in their logs. Wording is fixed by MSP-24 and MSP-25.
export function botPage() {
  return html(layout({
    title: 'About our checker | 5PM MSP',
    desc: 'How the 5PM MSP listing checker reads bar websites, and how to stop it.',
    path: '/bot',
    includeAppJs: false,
    noindex: true,
    body: `
<p class="crumb"><a href="/">home</a></p>
<div class="rail-label"><h1>About our checker</h1></div>
<div class="prose">
<h2>What it is</h2>
<p>5PM MSP is a free guide to happy hours in Minneapolis, St. Paul and nearby
cities. To keep it accurate, a small program reads the website of each bar we
list and compares the happy hour days, times and deals with what our listing
says. In your logs it appears as <code>5pmmsp-recheck</code>.</p>

<h2>How it behaves</h2>
<ul>
<li>It reads only the bar's own website, and only public pages.</li>
<li>It follows your robots.txt.</li>
<li>It reads at most five pages on a visit, one at a time, about a second apart.</li>
<li>It comes back about every two weeks.</li>
<li>It does not run scripts, fill in forms, log in, or collect anything about your visitors.</li>
<li>If your site tells it to stop or slow down, it stops for the day.</li>
</ul>

<h2>How to stop it</h2>
<p>Add these two lines to your robots.txt and it will not read your site again:</p>
<pre><code>User-agent: 5pmmsp-recheck
Disallow: /</code></pre>
<p>Your listing stays up, marked as not recently checked.</p>
<p>Or write to ${contactLink} and we will stop reading your site.</p>

<h2>If your listing is wrong</h2>
<p>Open your bar's page on 5PM MSP and tap the flag to report a change. We
review every report before we touch a listing. You can also write to ${contactLink}.</p>
</div>`,
  }));
}

export async function barPage({ env, params, url, ctx }) {
  const bar = await barBySlug(env.DB, params.slug);
  if (!bar) return null;
  const now = nowInChicago();
  const ok = url.searchParams.get('ok');
  const fstate = parseFilters(url.searchParams, now), qs = filtersQuery(fstate);

  // Arrived from a shared link? Count it, off the response path. Bad/oversized
  // tokens are ignored rather than stored — this is untrusted query input.
  const favN = (await env.DB.prepare('SELECT n FROM fav_counts WHERE slug = ?')
    .bind(bar.slug).first())?.n || 0;

  const inbound = (url.searchParams.get('s') || '').slice(0, 12);
  if (/^[a-z0-9]{4,12}$/.test(inbound)) {
    const log = env.DB.prepare('INSERT INTO share_hits (share_id, slug) VALUES (?, ?)')
      .bind(inbound, bar.slug).run().catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(log);
  }

  const checkText = [
    checkLabel[bar.check.state],
    bar.check.date && `checked ${fmtDate(bar.check.date)}`,
  ].filter(Boolean).join(' · ');
  const { shown, attrs, pills, warning, label, windows } = schedule(bar, now);
  const hhItems = pills || '<span class="hh-none">Not on file yet — report it below.</span>';
  const hasHours = label !== '';
  const hoursSection = hasHours ? `
  <div class="hrow hrow--div">
    <span class="hrow-k">Hours</span>
    <button class="hrow-toggle" data-hh-toggle aria-expanded="false" aria-controls="reg-hours">
      ${label}
      <span class="hh-arrow" aria-hidden="true">▲</span>
    </button>
  </div>
  <div class="reg-hours" id="reg-hours" hidden>${bar.hours.map(h =>
    `<div class="hh-srow"><span class="hh-days">${fmtDows(h.dow_mask)}</span><span class="hh-time">${fmtWindow(h)}</span></div>`).join('')}</div>` : '';

  const foodRow = bar.food ? `<div class="hrow hrow--div"><span class="hrow-k">Food</span><div class="hrow-v hrow-plain">${esc(bar.food)}</div></div>` : '';
  const seatingRow = bar.seating ? `<div class="hrow hrow--div"><span class="hrow-k">Seating</span><div class="hrow-v hrow-plain">${esc(bar.seating)}</div></div>` : '';

  // The window the visitor is planning around, kept apart from the live status.
  let planNote = '';
  if (fstate.view === 'plan') {
    const d = describe(windows, now, fstate);
    planNote = `<div class="plan-note" data-plan-note><span class="k">Planned · ${esc(planLabel(fstate))}</span>
  <span class="v">${d.cls === 'plan' ? `Happy hour ${esc(d.text.slice(d.text.indexOf(': ') + 2))}` : esc(d.text)}</span>${d.deal ? `<span class="deal">${esc(d.deal)}</span>` : ''}</div>`;
  }
  const hoursPanel = `${planNote}<div class="hours-panel" ${attrs}>
  <div class="hrow">
    <span class="hrow-k">Happy Hr</span>
    <div class="hrow-v">${hhItems} ${warning}</div>
  </div>${hoursSection}${foodRow}${seatingRow}
</div>`;

  // The actual deals as quote lines under the panel.
  const dealQuotes = shown.filter(h => h.deals)
    .map(h => `<p class="deal-quote">${fmtDows(h.dow_mask)} ${fmtWindow(h)} · ${dealMissing(h.deals) ? esc(MISSING_DEAL_TEXT) : `“${esc(h.deals)}”`}</p>`).join('');
  const dealLine = dealDisplay(shown[0]?.deals);
  // Share text only: swap unambiguous food/drink words for emojis — texts read
  // tighter and iMessage previews cut off later. The page keeps the real words.
  const EMOJIFY = [
    [/\bbeers?\b/gi, '🍺'], [/\bwines?\b/gi, '🍷'], [/\bcocktails?\b/gi, '🍸'],
    [/\bmargaritas?\b/gi, '🍹'], [/\bsliders?\b/gi, '🍔'], [/\bburgers?\b/gi, '🍔'],
    [/\bpizzas?\b/gi, '🍕'], [/\bwings\b/gi, '🍗'], [/\btacos?\b/gi, '🌮'],
    [/\bfries\b/gi, '🍟'], [/\boysters?\b/gi, '🦪'], [/\bchampagne\b/gi, '🍾'],
    [/\bsushi\b/gi, '🍣'],
  ];
  const emojify = s => EMOJIFY.reduce((t, [re, em]) => t.replace(re, em), s);
  const crumbs = [
    { name: 'Home', path: '/' },
    { name: bar.neighborhood ? cityName(bar.city) : placeLabel(bar), path: `/${bar.city}` },
    ...(bar.neighborhood ? [{ name: hoodName(bar.neighborhood), path: `/${bar.neighborhood}` }] : []),
  ];
  const fullAddr = bar.address
    ? `${bar.address}, ${cityName(bar.city)}, ${bar.state || 'MN'}${bar.zip ? ' ' + bar.zip : ''}`
    : '';
  // A fresh token per render, so one copied link ≈ one share to count opens on.
  // Math.random is fine here: this is an analytics tag, not a secret.
  const shareId = Math.random().toString(36).slice(2, 8);
  // The share is about ONE day/time (planned slot, else live now / next up), so it carries that
  // moment and features only the window live then, never an unrelated day's special.
  const candidates = windows.length ? windows : bar.hh;
  const moment = bar.closed ? null : barShareMoment(fstate, candidates, now);
  const { live, hits } = moment ? barShareFeature(candidates, fstate, moment) : { live: [], hits: [] };
  const upNext = moment && !live.length ? nextStart(candidates, moment) : null;
  const featured = !moment ? shown.map(h => windowLine(h, h.deals && emojify(dealDisplay(h.deals))))
    : live.length ? live.map((h, i) => `${i ? '' : momentLabel(moment) + ': '}${windowLine(h, h.deals && emojify(dealDisplay(h.deals)))}`)
    : [`Nothing listed for ${momentLabel(moment)}.`, upNext && `Next: ${DAY_NAMES[upNext.dow].slice(0, 3)} ${fmtWindow(upNext.hh)}`];
  const matching = [...new Set(hits.map(x => `“${emojify(x.offer.text)}”`))].slice(0, 3);
  const shareQ = barShareQuery(fstate, moment);
  const shareUrl = `${SHARE_ORIGIN}/bar/${bar.slug}${shareQ}${shareQ ? '&' : '?'}`
    + `utm_source=share&utm_medium=text&utm_campaign=bar_share&s=${shareId}`;
  const shareText = [
    `Happy hour at ${bar.name} (${placeLabel(bar)})`,
    warning,
    ...featured,
    matching.length && `Matching offer: ${matching.join(' · ')}`,
    !bar.closed && checkText,
    !bar.closed && (bar.check.source || bar.check.menu),
    fullAddr,
  ].filter(Boolean).join('\n') + `\n\n${shareUrl}`;
  const dirQ = directionsQuery(bar);
  // Meta description: lead with the actual window + deal, which is what the
  // search result is being clicked for. Trimmed to a sane SERP length.
  const windowSummary = shown.length
    ? `${fmtDows(shown[0].dow_mask)} ${fmtWindow(shown[0])}`
    : '';
  const planned = fstate.view === 'plan' && moment;   // a shared link: preview what it opens on
  const plannedLine = planned && (live.length ? `${momentLabel(moment)}: ${windowLine(live[0])}` : `Nothing listed for ${momentLabel(moment)}.`);
  const metaDesc = [
    `${bar.name} happy hour in ${placeLabel(bar)}.`,
    warning && `${warning}.`,
    !bar.closed && `${checkText}.`,
    ...(planned ? [plannedLine] : [windowSummary && `${windowSummary}.`, dealLine]),
  ].filter(Boolean).join(' ').slice(0, 200);

  return html(layout({
    title: fitTitle(`${bar.name} happy hour — ${placeLabel(bar)}`),
    desc: metaDesc,
    path: `/bar/${bar.slug}`,
    ogImage: `/og/bar/${bar.slug}.png`,
    ogUrl: planned ? `/bar/${bar.slug}${shareQ}` : null,
    // Closed venues keep a resolving page so existing links don't 404, but
    // they're dropped from every listing and told not to stay in the index.
    noindex: !barIndexable(bar) || !isDefault(fstate),
    body: `
<p class="crumb">${crumbs.map(c => `<a ${keepAttrs(c.path, qs)}>${esc(c.name)}</a>`).join(' / ')}</p>
<div class="bar-head"><h1>${esc(bar.name)}</h1><div class="bar-actions">${favBtn(bar, favN)}</div></div>
${bar.closed ? `<div class="closed-note"><b>Permanently closed.</b> ${esc(bar.closed_note || '')} This page stays up so old links still work, but the bar is off our lists.</div>` : ''}
<div class="pills">${trustChip(bar)}${attrChips(bar)}${barFlags(bar)}</div>
${priceMarks(bar.price)}
<p class="loc">${esc(placeLabel(bar, ' · '))}</p>
${fullAddr ? `<p class="addr">${esc(fullAddr)}</p>` : ''}
${checkDetails(bar)}
${hoursPanel}
${dealQuotes}
<div class="bar-links">
  ${webUrl(bar.website) ? `<a href="${esc(withUtm(bar.website))}" target="_blank" rel="noopener noreferrer" aria-label="Website">${icon('globe')}<span class="blbl">Website</span></a>` : ''}
  ${bar.phone ? `<a href="tel:${esc(bar.phone)}" aria-label="Call ${esc(bar.name)}">${icon('phone')}<span class="blbl">Call</span></a>` : ''}
  <a class="dir" data-lat="${bar.lat}" data-lng="${bar.lng}" data-q="${dirQ}" href="https://www.google.com/maps/search/?api=1&query=${dirQ}" target="_blank" rel="noopener noreferrer" aria-label="Directions">${icon('pin')}<span class="blbl">Directions</span></a>
  <button type="button" data-open-share aria-label="Share">${icon('share')}<span class="blbl">Share</span></button>
  <button type="button" class="icon-only" data-open-report aria-label="Report a change" title="Report a change">${icon('flag')}</button>
</div>
${publicNote(bar.notes) ? `<p class="hint" style="text-align:left">${esc(publicNote(bar.notes))}</p>` : ''}
${claimsOpen(env) && !bar.closed ? `<p class="hint" style="text-align:left"><a href="/bar/${esc(bar.slug)}/claim" rel="nofollow">Own or manage this place? Request listing access</a></p>` : ''}
${ok === 'report' ? '<div class="ok-note">Got it — thanks. We review every report before changing a listing.</div>' : ''}
<dialog id="share-dialog" class="modal">
  <div class="panel">
    <div class="modal-head"><h3>Share this bar</h3><button type="button" class="modal-x" data-close-share aria-label="Close">✕</button></div>
    <p class="modal-sub">${moment ? `Shows ${esc(momentLabel(moment))} (Chicago time). ` : ''}Copy and paste it into iMessage, WhatsApp, or anywhere.</p>
    <textarea id="share-text" rows="6" readonly>${esc(shareText)}</textarea>
    <div class="ls-acts"><button type="button" data-copy-share data-native>Copy</button><button type="button" class="ghost" data-share-native hidden>Share…</button></div>
    <p class="modal-sub" role="status" aria-live="polite" data-copy-status></p>
  </div>
</dialog>
<dialog id="report-dialog" class="modal">
  <form class="panel" method="post" action="/api/report">
    <div class="modal-head"><h3>Report a change</h3><button type="button" class="modal-x" data-close-report aria-label="Close">✕</button></div>
    <p class="modal-sub">Times off? Deal changed? Place closed? Tell us — every report gets reviewed before we touch a listing.</p>
    <input type="hidden" name="bar_id" value="${bar.id}">
    <input type="text" name="website2" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <label for="rep">What changed?</label>
    <textarea id="rep" name="detail" rows="3" required placeholder="e.g. happy hour is now 4–6, not 3–6"></textarea>
    <div class="cf-turnstile" data-sitekey="${esc(env.TURNSTILE_SITEKEY)}"></div>
    <button type="submit">Send report</button>
  </form>
</dialog>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`,
    jsonld: [
      // A closed venue is not a business to describe; the page says so in text.
      bar.closed ? null : barJsonLd(bar, { description: metaDesc }),
      breadcrumbJsonLd([
        ...crumbs,
        { name: bar.name, path: `/bar/${bar.slug}` },
      ]),
    ],
  }));
}

export async function submitPage({ env, url }) {
  const ok = url.searchParams.get('ok');
  return html(layout({
    title: 'Add a bar — 5PM MSP',
    desc: 'Know a Twin Cities happy hour we\'re missing? Add it.',
    path: '/submit',
    body: `
<p class="crumb"><a href="/">home</a></p>
<div class="rail-label"><h1>Add a bar</h1></div>
${ok ? '<div class="ok-note">Thanks — it\'s in the review queue. Verified listings only go live after we confirm the deal.</div>' : ''}
<form class="panel" method="post" action="/api/submit">
  <input type="text" name="website2" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
  <label for="s-name">Bar name</label>
  <input id="s-name" name="name" required>
  <label for="s-hood">City and neighborhood, if known</label>
  <input id="s-hood" name="neighborhood" required placeholder="e.g. Como, St Paul or Eagan, MN">
  <label for="s-deal">Happy hour (days, times, deals)</label>
  <textarea id="s-deal" name="detail" rows="3" required placeholder="Mon–Fri 3–6, $2 off taps, half-price wings"></textarea>
  <label for="s-web">Bar website (helps us verify)</label>
  <input id="s-web" name="website" type="url" placeholder="https://…">
  <div class="cf-turnstile" data-sitekey="${esc(env.TURNSTILE_SITEKEY)}"></div>
  <button type="submit">Submit</button>
</form>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`,
  }));
}

export function notFound(hoods) {
  return new Response(layout({
    title: 'Not found — 5PM MSP',
    desc: 'That page isn\'t on the sign.',
    path: '/404',
    noindex: true,
    body: `
<div class="rail-label"><h1>Nothing lit here</h1></div>
<div class="empty">That page doesn't exist (or the bar's gone dark). Try a neighborhood:</div>
${hoodChips(hoods)}`,
  }), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
}
