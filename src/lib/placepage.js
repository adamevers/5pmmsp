// MSP-23: what a city or neighborhood page says up front: a plain table, a few sentences
// read off the listings, nearby pages, and whether the page is offered to Google.
import { hasConcreteDeal, dealMissing, MISSING_DEAL_TEXT } from '../../public/deals.js';
import { offersFor } from '../../public/offers.js';
import { fmtTime, fmtWindow, fmtDows, hasDow, TO_CLOSE } from './time.js';
import { validWindow, FRESH_DAYS } from './verification.js';
import { CITIES, HOODS, COMO_CITIES, neighborhoods } from './data.js';
import { esc, fmtDate, keepAttrs, fitTitle } from './html.js';

/** Bars with a concrete deal a city or neighborhood page needs to be indexed and in the sitemap. */
export const MIN_DEAL_BARS = 3;
/** Rows in the table before "See all N". */
export const TABLE_ROWS = 12;

const windowsOf = bar => (bar.hh || []).filter(validWindow);
export const concreteBar = bar => (bar.hh || []).some(h => hasConcreteDeal(h.deals));
export const placeIndexable = bars => bars.filter(concreteBar).length >= MIN_DEAL_BARS;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const barsWord = n => plural(n, 'bar', 'bars');

export const placeHeading = (name, n) => `${name} happy hour: times and deals at ${barsWord(n)}`;
export const placeTitle = (name, n) => fitTitle(placeHeading(name, n));

const stop = s => s.replace(/\.+$/, '') + '.';
const nameList = (names, limit = 3) => names.length <= limit
  ? (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0])
  : `${names.slice(0, limit).join(', ')} and ${names.length - limit} more`;

/** How a check reads next to a fact or a row. Old checks say so. */
export function checkNote(bar) {
  const c = bar.check;
  if (!c?.date) return 'not checked yet';
  return c.state === 'current' ? `checked ${fmtDate(c.date)}` : `last checked ${fmtDate(c.date)}, needs a recheck`;
}

const endKey = w => (w.end_min === TO_CLOSE ? 4000 : w.end_min <= w.start_min ? w.end_min + 1440 : w.end_min);

/** Two to four sentences read off the listings. A fact the data does not support is left out. */
export function placeFacts(bars) {
  const rows = bars.flatMap(bar => windowsOf(bar).map(w => ({ bar, w })));
  if (!rows.length) return [`${barsWord(bars.length)} listed here, none with happy hour times on file yet.`];
  const out = [];

  const first = Math.min(...rows.map(r => r.w.start_min));
  const last = Math.max(...rows.map(r => endKey(r.w)));
  const at = pick => nameList([...new Set(rows.filter(pick).map(r => r.bar.name))]);
  const lastText = last === 4000 ? 'close' : fmtTime(last % 1440);
  const [a, z] = [at(r => r.w.start_min === first), at(r => endKey(r.w) === last)];
  out.push(stop(a === z
    ? `Happy hours here start as early as ${fmtTime(first)} and run as late as ${lastText} at ${a}`
    : `Happy hours here start as early as ${fmtTime(first)} at ${a} and run as late as ${lastText} at ${z}`));

  // Lowest final price in the deal copy ($3), not discounts ("$1 off").
  let best = null;
  for (const { bar, w } of rows) for (const o of offersFor(w.deals || '')) {
    if (o.price !== 'fixed' || !(o.amount > 0)) continue;
    const fresher = best && o.amount === best.o.amount && (bar.check?.date || '') > (best.bar.check?.date || '');
    if (!best || o.amount < best.o.amount || fresher) best = { o, bar };
  }
  if (best) {
    const clause = best.o.text.length <= 32 ? ` (“${best.o.text}”)` : '';
    out.push(stop(`The lowest price listed is $${Number.isInteger(best.o.amount) ? best.o.amount : best.o.amount.toFixed(2)}${clause} at ${best.bar.name}, ${checkNote(best.bar)}`));
  }

  const weekend = bars.map(bar => {
    const days = [[5, 'Saturday'], [6, 'Sunday']].filter(([d]) => windowsOf(bar).some(w => hasDow(w.dow_mask, d))).map(([, n]) => n);
    return days.length ? { bar, days } : null;
  }).filter(Boolean);
  if (weekend.length) {
    const shown = weekend.slice(0, 3).map(x => `${x.bar.name} (${x.days.join(' and ')})`);
    out.push(stop(`On the weekend: ${shown.join(', ')}${weekend.length > 3 ? ` and ${weekend.length - 3} more` : ''}`));
  }

  const patios = bars.filter(b => b.patio).length;
  if (patios) out.push(`${patios} of ${barsWord(bars.length)} ${patios === 1 ? 'has a patio' : 'have patios'}.`);
  return out;
}

const lead = bar => {
  const ws = windowsOf(bar);
  return ws.filter(w => hasConcreteDeal(w.deals)).sort((a, z) => a.start_min - z.start_min)[0]
    || ws.sort((a, z) => a.start_min - z.start_min)[0] || null;
};

/** Table rows: bars with a concrete deal first, freshest check first, then name. */
export function placeRows(bars) {
  return bars.map(bar => ({ bar, w: lead(bar), concrete: concreteBar(bar) }))
    .sort((a, z) => (z.concrete - a.concrete)
      || (z.bar.check?.date || '').localeCompare(a.bar.check?.date || '')
      || a.bar.name.localeCompare(z.bar.name));
}

/** The deal in a few words. */
export function dealBrief(text, max = 56) {
  if (!String(text || '').trim() || dealMissing(text)) return MISSING_DEAL_TEXT;
  const t = String(text || '').split(/;|\.\s/)[0].replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  return t.slice(0, max).replace(/\s+\S*$/, '').replace(/[,\s]+$/, '') + '…';
}

export function placeTable(bars, qs = '') {
  const rows = placeRows(bars);
  const body = rows.slice(0, TABLE_ROWS).map(({ bar, w }) => {
    const c = bar.check || {};
    const more = windowsOf(bar).length - 1;
    const checked = !c.date ? 'Not checked yet'
      : c.state === 'current' ? `<time datetime="${c.date}">${esc(fmtDate(c.date))}</time>`
        : `<time datetime="${c.date}">${esc(fmtDate(c.date))}</time> <span class="stale">· recheck</span>`;
    return `<tr>
<th scope="row" class="pt-bar"><a ${keepAttrs('/bar/' + bar.slug, qs)}>${esc(bar.name)}</a></th>
<td class="pt-days">${w ? esc(fmtDows(w.dow_mask)) : '—'}</td>
<td class="pt-times">${w ? esc(fmtWindow(w)) : '—'}${more > 0 ? ` <span class="pt-more">+${more} more</span>` : ''}</td>
<td class="pt-deal">${w ? esc(dealBrief(w.deals)) : esc(MISSING_DEAL_TEXT)}</td>
<td class="pt-chk">${checked}</td>
</tr>`;
  }).join('\n');
  const all = rows.length > TABLE_ROWS ? `<p class="pt-all"><a href="#all-bars">See all ${rows.length}</a></p>` : '';
  return `<table class="ptable">
<caption class="vh">Happy hours with days, times, deal and the date we last checked</caption>
<thead><tr><th scope="col">Bar</th><th scope="col">Days</th><th scope="col">Times</th><th scope="col">Deal</th><th scope="col">Last checked</th></tr></thead>
<tbody>
${body}
</tbody>
</table>
<p class="hint">“Recheck” means we have not confirmed that deal in the last ${FRESH_DAYS} days.</p>
${all}`;
}

/** Every city page and neighborhood page, each with the open bars it lists. */
export function placeGroups(open) {
  const groups = new Map();
  const add = (kind, slug, name, bar) => {
    if (!groups.has(slug)) groups.set(slug, { kind, slug, name, bars: [] });
    groups.get(slug).bars.push(bar);
  };
  for (const bar of open) {
    if (Object.hasOwn(CITIES, bar.city)) add('city', bar.city, CITIES[bar.city], bar);
    if (bar.neighborhood && Object.hasOwn(HOODS, bar.neighborhood)
      && (!COMO_CITIES[bar.neighborhood] || COMO_CITIES[bar.neighborhood] === bar.city)) {
      add('hood', bar.neighborhood, HOODS[bar.neighborhood], bar);
    }
  }
  return [...groups.values()];
}

const centre = bars => {
  const pts = bars.filter(b => Number.isFinite(b.lat) && Number.isFinite(b.lng));
  if (!pts.length) return null;
  return { lat: pts.reduce((s, b) => s + b.lat, 0) / pts.length, lng: pts.reduce((s, b) => s + b.lng, 0) / pts.length };
};
const miles = (a, b) => Math.hypot((a.lat - b.lat) * 69, (a.lng - b.lng) * 69 * Math.cos(a.lat * Math.PI / 180));

/**
 * The nearest pages of the same kind that have bars. A neighborhood page also offers the
 * suburbs that have no neighborhoods of their own, since those pages are city pages.
 */
export function relatedPlaces(open, self, limit = 4) {
  const groups = placeGroups(open);
  const me = groups.find(g => g.slug === self);
  const from = me && centre(me.bars);
  if (!me || !from) return [];
  const eligible = g => g.slug !== self && (me.kind === 'city'
    ? g.kind === 'city'
    : g.kind === 'hood' || (g.kind === 'city' && !Object.hasOwn(neighborhoods, g.slug)));
  return groups.filter(eligible).map(g => ({ g, d: centre(g.bars) && miles(from, centre(g.bars)) }))
    .filter(x => x.d != null).sort((a, z) => a.d - z.d || a.g.name.localeCompare(z.g.name)).slice(0, limit)
    .map(x => ({ slug: x.g.slug, name: x.g.name, count: x.g.bars.length }));
}

export function relatedNav(related, qs = '') {
  if (!related.length) return '';
  return `<nav class="related" aria-label="Nearby happy hours"><span class="rel-k">Nearby</span>${related.map(r =>
    `<a ${keepAttrs('/' + r.slug, qs)}>${esc(r.name)} <small>${barsWord(r.count)}</small></a>`).join('')}</nav>`;
}
