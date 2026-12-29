// Shared listing-filter state: URL <-> state, matching, and per-card status.
// Imported by the worker (SSR) and by app.js so both always agree.
// Privacy: state is only view/day/time/facets. Never location, never saved IDs.
import { isActive, nextStart, windowStatus, fmtTime, fmtWindow, fmtDows } from './time.js';
import { dealDisplay } from './deals.js';
import { cleanQuery, parseQuery, scoreBar } from './search.js';
import { offersFor, hasKind, withinLimit, priceText, OFFER_KINDS, OFFER_LABELS, DEAL_LIMITS, DEAL_LABELS } from './offers.js';

export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const VIEWS = ['all', 'open', 'now', 'plan'];
export const VIEW_LABELS = { all: 'All', open: 'Open Now', now: 'Happy Hour Now', plan: 'Plan Ahead' };
export const CATEGORIES = ['cocktail-bar', 'bar-restaurant', 'dive-bar', 'lounge'];
export const FLAGS = ['patio', 'rooftop', 'verified'];
export const DEFAULT_TIME = 1020; // 5:00 PM
/** Every half hour of the day, midnight first (12:00 AM is the start of that calendar day). */
export const TIME_CHOICES = Array.from({ length: 48 }, (_, i) => i * 30);

const KEYS = ['q', 'view', 'day', 'time', 'price', 'cat', 'offer', 'deal', ...FLAGS, 'saved'];
const pad = n => String(n).padStart(2, '0');

export const timeParam = min => pad(Math.floor(min / 60)) + pad(min % 60);
const parseTime = s => {
  const m = /^(\d{2})(\d{2})$/.exec(s);
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  return h < 24 && (mi === 0 || mi === 30) ? h * 60 + mi : null;
};

/**
 * Read filter state from a query string / URLSearchParams. Anything we do not
 * recognise is ignored and listed in `invalid`, never thrown on.
 * `today` is the Chicago "now" ({dow}) used for the Plan Ahead default day.
 */
export function parseFilters(search, today = { dow: 0 }) {
  const p = search instanceof URLSearchParams ? search : new URLSearchParams(search || '');
  const invalid = [];
  const s = {
    view: 'all', day: today.dow, time: DEFAULT_TIME,
    price: [], cat: [], offer: [], deal: '', patio: false, rooftop: false, verified: false, saved: false, q: cleanQuery(p.get('q')), invalid,
  };
  const view = p.get('view');
  if (view !== null) {
    if (VIEWS.includes(view)) s.view = view; else invalid.push('view');
  }
  const day = p.get('day');
  if (day !== null) {
    const i = DAY_KEYS.indexOf(day);
    if (i >= 0) s.day = i; else invalid.push('day');
  }
  const time = p.get('time');
  if (time !== null) {
    const t = parseTime(time);
    if (t !== null) s.time = t; else invalid.push('time');
  }
  const list = key => p.getAll(key).join(',').split(',').map(v => v.trim()).filter(Boolean).slice(0, 12);
  for (const v of list('price')) {
    if (/^[1-4]$/.test(v)) { if (!s.price.includes(+v)) s.price.push(+v); } else invalid.push('price');
  }
  for (const v of list('cat')) {
    if (CATEGORIES.includes(v)) { if (!s.cat.includes(v)) s.cat.push(v); } else invalid.push('cat');
  }
  for (const v of list('offer')) {
    if (OFFER_KINDS.includes(v)) { if (!s.offer.includes(v)) s.offer.push(v); } else invalid.push('offer');
  }
  // "Under $5" and "$5 or less" overlap, so asking for both is contradictory: ignore both.
  const limits = list('deal');
  if (limits.some(v => !DEAL_LIMITS.includes(v))) invalid.push('deal');
  const good = [...new Set(limits.filter(v => DEAL_LIMITS.includes(v)))];
  if (good.length === 1 && !invalid.includes('deal')) s.deal = good[0]; else if (good.length > 1) invalid.push('deal');
  for (const f of [...FLAGS, 'saved']) {
    const v = p.get(f);
    if (v === null) continue;
    if (v === '1') s[f] = true; else invalid.push(f);
  }
  s.price.sort(); s.offer.sort((a, b) => OFFER_KINDS.indexOf(a) - OFFER_KINDS.indexOf(b)); s.cat.sort((a, b) => CATEGORIES.indexOf(a) - CATEGORIES.indexOf(b));
  return s;
}

/** Write canonical filter params into `params` (other params are left alone). */
export function writeFilters(params, s) {
  for (const k of KEYS) params.delete(k);
  if (s.q) params.set('q', s.q);
  if (s.view !== 'all') params.set('view', s.view);
  if (s.view === 'plan') { params.set('day', DAY_KEYS[s.day]); params.set('time', timeParam(s.time)); }
  if (s.price.length) params.set('price', [...s.price].sort().join(','));
  if (s.cat.length) params.set('cat', CATEGORIES.filter(c => s.cat.includes(c)).join(','));
  if (s.offer.length) params.set('offer', OFFER_KINDS.filter(k => s.offer.includes(k)).join(','));
  if (s.deal) params.set('deal', s.deal);
  for (const f of [...FLAGS, 'saved']) if (s[f]) params.set(f, '1');
  return params;
}

/** "" or "?view=plan&day=tue&time=1730&…" — safe to append to any internal path. */
export function filtersQuery(s) {
  const q = writeFilters(new URLSearchParams(), s).toString().replaceAll('%2C', ',');
  return q ? `?${q}` : '';
}

export const hasOfferFacet = s => !!(s.offer.length || s.deal);
export const hasFacets = s => !!(s.price.length || s.cat.length || hasOfferFacet(s) || s.patio || s.rooftop || s.verified || s.saved);
export const isDefault = s => s.view === 'all' && !hasFacets(s) && !s.q;

/** The moment the list is evaluated at: the planned slot, or real now. */
export const momentOf = (s, now) => s.view === 'plan' ? { dow: s.day, minutes: s.time } : now;
export const planLabel = s => `${DAY_NAMES[s.day].slice(0, 3)} ${fmtTime(s.time)}`;

/**
 * The windows whose offers count. Only the selected window: the planned slot (Plan Ahead),
 * what is live now (Happy Hour Now), otherwise any listed window (no time was chosen).
 * `item.offerWindows` is the fallback for bars with no known opening hours.
 */
export function offerWindows(item, s, now) {
  const all = item.windows.length ? item.windows : (item.offerWindows || []);
  if (s.view === 'plan') return all.filter(h => isActive(h, momentOf(s, now)));
  if (s.view === 'now') return all.filter(h => isActive(h, now));
  return all;
}

/**
 * Offers that satisfy every selected offer facet: a kind (any of the chosen ones) and, when set,
 * a deal price limit on the SAME offer. Discounts, minimum purchases, free-with-purchase and
 * unpriced copy never count as a price. Each hit keeps the original clause and its window.
 */
export function offerHits(windows, s) {
  const hits = [];
  if (!hasOfferFacet(s)) return hits;
  for (const w of windows) {
    for (const o of offersFor(w.deals || '', w.offer_tags)) {
      if (hasKind(o, s.offer) && withinLimit(o, s.deal)) hits.push({ window: w, offer: o });
    }
  }
  return hits;
}

/** Card line for a match: up to two original clauses with the window each one belongs to. */
export function offerSupport(item, s, now) {
  const seen = new Set(), lines = [];
  for (const { window: w, offer: o } of offerHits(offerWindows(item, s, now), s)) {
    const key = o.text + '|' + w.dow_mask + w.start_min;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`“${o.text}” (${fmtDows(w.dow_mask)} ${fmtWindow(w)}${s.deal ? ', ' + priceText(o) : ''})`);
  }
  return lines.length > 2 ? [...lines.slice(0, 2), `+${lines.length - 2} more`] : lines;
}

/** "Beer or wine under $5" — the same words in labels, status and empty results. */
export function offerLabel(s) {
  const kinds = s.offer.map(k => OFFER_LABELS[k].toLowerCase());
  const what = kinds.length ? kinds.join(' or ') : 'food or drink';
  return `${what} offers${s.deal ? ` ${DEAL_LABELS[s.deal].replace('Under', 'under').replace('$5 or less', 'at $5 or less')}` : ''}`;
}

/**
 * item: { windows (effective HH windows), hours (opening hours), price, category,
 *         patio, rooftop, verified, search (compiled, see search.js), offerWindows }. `saved` is device-local, so callers apply it.
 */
export function matches(item, s, now) {
  if (s.q && !(item.search && scoreBar(item.search, parseQuery(s.q)).ok)) return false;
  if (s.price.length && !s.price.includes(+item.price)) return false;
  if (s.cat.length && !s.cat.includes(item.category)) return false;
  for (const f of FLAGS) if (s[f] && !item[f]) return false;
  if (hasOfferFacet(s) && !offerHits(offerWindows(item, s, now), s).length) return false;
  if (s.view === 'open') return item.hours.some(h => isActive(h, now));
  if (s.view === 'now') return item.windows.some(h => isActive(h, now));
  if (s.view === 'plan') return item.windows.some(h => isActive(h, momentOf(s, now)));
  return true;
}

/**
 * Card footer + deal for one bar. Planned views describe ONLY the planned
 * slot (never the live countdown); other views describe real now.
 */
export function describe(windows, now, s) {
  if (s.view === 'plan') {
    const at = planLabel(s);
    const m = windows.find(h => isActive(h, momentOf(s, now)));
    if (m) return { cls: 'plan', text: `${at}: ${fmtDows(m.dow_mask)} ${fmtWindow(m)}`, deal: dealDisplay(m.deals) || '' };
    const next = nextStart(windows, momentOf(s, now));
    return { cls: 'next', text: `Nothing at ${at}${next ? ` · next ${fmtDows(next.hh.dow_mask)} ${fmtWindow(next.hh)}` : ''}`, deal: '' };
  }
  return windowStatus(windows, now);
}

/** Soonest start after the evaluated moment among `items` ({name, windows}). */
export function nextUp(items, moment) {
  let best = null;
  for (const item of items) {
    const n = nextStart(item.windows, moment);
    if (n && (!best || n.inMinutes < best.inMinutes)) best = { ...n, item };
  }
  return best;
}

/** Message for an empty result (shared by SSR and the client). */
export function emptyText(s) {
  if (hasOfferFacet(s) && !s.q) {
    const when = s.view === 'plan' ? ` at ${planLabel(s)}` : s.view === 'now' ? ' right now' : '';
    return `No bars list ${offerLabel(s)}${when}${s.price.length || s.cat.length || s.verified || s.patio || s.rooftop || s.saved ? ' with these filters' : ''}.`;
  }
  if (s.q) return `No bars match “${s.q}”${isDefault({ ...s, q: '' }) ? '' : ' with these filters'}. Check the spelling, or try a venue, neighborhood, city or dish.`;
  if (s.view === 'plan') return `No happy hours match ${planLabel(s)}.`;
  if (s.view === 'now') return 'No confirmed happy hours right now.';
  if (s.view === 'open') return 'Nothing is open right now.';
  if (s.saved) return 'No saved bars here yet. Tap a heart to save one.';
  return 'No bars match these filters.';
}
