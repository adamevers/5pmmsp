// MSP-16 discovery pages: /rooftop, /minneapolis/food, /north-loop/after-6pm, ...
// Membership and indexability come from lib/discovery.js; this file only renders.
import { layout, barCard, esc, keepAttrs } from './lib/html.js';
import { allBarsWithHH, hoodCounts } from './lib/data.js';
import { nowInChicago } from './lib/time.js';
import { listJsonLd, breadcrumbJsonLd } from './lib/schema.js';
import { HOOD_BLURBS, CITY_BLURBS } from './lib/hoods.js';
import { parseFilters, filtersQuery, hasFacets } from './lib/filters.js';
import {
  resolve, discover, intentNav, restrictions, specifics, INTENTS, PLACES, NEAR_NAMES, MIN_RESULTS, MIN_VERIFIED, FRESH_DAYS,
} from './lib/discovery.js';
import { html, clock, filterBlock, plural, dayLinks } from './pages.js';

const li = (href, text) => `<li><a href="${esc(href)}">${esc(text)}</a></li>`;

export async function discoveryPage({ env, params, url }) {
  const r = resolve(params);
  if (!r) return null;
  const now = nowInChicago();
  const bars = await allBarsWithHH(env.DB);
  const page = discover(bars, r.place, r.intent);
  const def = INTENTS[r.intent], place = PLACES[r.place];
  const state = parseFilters(url.searchParams, now), qs = filtersQuery(state);
  const heading = def.title(place.name);
  const members = page.list;
  const fb = filterBlock(state, page.path, now, members.map(m => m.bar), place.name, env);
  // Name the window/offer that put each bar here, right on its card.
  const cards = members.map(m => barCard(m.bar, now, { state, qs }).replace('<div class="meta">',
    `<p class="why">Why it\'s here: ${esc(m.items.slice(0, 2).map(i => i.text).join(' · '))}</p><div class="meta">`)).join('');

  const blurb = HOOD_BLURBS[r.place] || CITY_BLURBS[r.place] || '';
  const intro = members.length
    ? `${plural(members.length)} in ${place.name} match: ${def.criteria}`
    : `We have no bars in ${place.name} that match this yet. Nothing is shown rather than a loose match.`;
  const picks = specifics(page);
  const rs = restrictions(members).slice(0, 6);

  const parent = r.place === 'twin-cities' ? null : place.page;
  const alts = [];
  if (r.place !== 'twin-cities') {
    alts.push(li(`/${r.intent}`, `${def.short} across ${PLACES['twin-cities'].name}`));
    if (r.place === 'north-loop') alts.push(li(discover(bars, 'minneapolis', r.intent).path, `${def.short} across Minneapolis`));
  } else {
    for (const p of ['minneapolis', 'north-loop']) alts.push(li(discover(bars, p, r.intent).path, `${def.short} in ${PLACES[p].name}`));
  }
  const counts = await hoodCounts(env.DB);
  for (const slug of place.near || []) {
    const c = counts.find(h => h.slug === slug);
    if (c) alts.push(li(`/${slug}`, `${NEAR_NAMES[slug] || slug} happy hours (${c.count} bars)`));
  }

  const desc = members.length
    ? `${plural(members.length)} in ${place.name}: ${def.short.toLowerCase()} happy hours with the window or deal that qualifies each one, how we choose, and restrictions.`
    : `${heading}: nothing matches yet.`;
  const body = `
<p class="crumb"><a ${keepAttrs('/', qs)}>home</a>${parent ? ` / <a ${keepAttrs(parent, qs)}>${esc(place.name.split(',')[0])}</a>` : ''}</p>
<div class="hoodline"><h1>${esc(heading)}</h1><em data-count aria-live="polite">${plural(fb.count)}</em><time data-clock>${clock(now)}</time></div>
<p class="intro">${esc(intro)}</p>
${blurb && members.length ? `<p class="intro">${esc(blurb)}</p>` : ''}
${picks.length ? `<ul class="picks">${picks.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
${intentNav(bars, r.place, { skip: r.intent })}
${fb.controls}
<div data-cards>${cards}</div>
${fb.empty}
${members.length ? `<section class="guide"><h2>How we choose</h2>
<p>${esc(def.criteria)} Ordered by: verified checks first, then ${esc(def.order)}. We do not rank by popularity or accept payment, and we do not call any of these “the best”: this is a list of what the data supports.
${page.fresh} of ${members.length} ${members.length === 1 ? 'is' : 'are'} Verified (deal checked in the last ${FRESH_DAYS} days). This page is indexed once ${MIN_VERIFIED} are.</p></section>
<section class="guide"><h2>Before you go</h2><p>${esc(def.tip)}</p>
${rs.length ? `<ul>${rs.map(x => `<li><a ${keepAttrs('/bar/' + x.bar.slug, qs)}>${esc(x.bar.name)}</a>: ${esc(x.text)}</li>`).join('')}</ul>` : '<p>No restrictions are written in this page\'s deal copy; venues can still limit a deal by seating area or day.</p>'}</section>` : ''}
${alts.length ? `<section class="guide"><h2>Nearby and related</h2><ul>${alts.join('')}</ul></section>` : ''}
${dayLinks()}
<p class="hint">missing a bar? <a href="/submit" style="color:var(--filament)">add it</a></p>`;

  return html(layout({
    title: `${heading} — 5PM MSP`,
    desc, path: page.path, wide: true,
    noindex: !page.indexable || hasFacets(state) || !!state.q || state.view !== 'all',
    body,
    jsonld: [
      listJsonLd({ name: heading, description: desc, path: page.path, bars: members.map(m => m.bar) }),
      breadcrumbJsonLd([
        { name: 'Home', path: '/' },
        ...(parent ? [{ name: place.name.split(',')[0], path: parent }] : []),
        { name: heading, path: page.path },
      ]),
    ],
  }));
}
