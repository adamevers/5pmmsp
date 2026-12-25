// MSP-19: on-device suggestions. Pure ranking + a tiny local store, no DOM, no network.
// Inputs stay in this tab/device: saved slugs, chosen preferences, filters, and a position
// handed in by the caller. Nothing here may reach a URL, beacon, fetch or share link
// (test/msp-19.test.js greps this file for exactly that).
import { isActive, minutesLeft, nextStart, fmtLeft } from './time.js';

export const PREF_KEY = '5pm:suggest';
export const LIMIT = 5;
export const SOON = 180;     // minutes: a window starting later than this is not "for now"
// Venue attributes only. Nothing about who the visitor is is ever inferred.
export const PREF_PRICES = [1, 2, 3, 4];
export const PREF_CATS = { 'cocktail-bar': 'cocktail bar', 'bar-restaurant': 'bar & restaurant', 'dive-bar': 'dive bar', lounge: 'lounge' };

export const emptyPrefs = () => ({ price: [], cat: [], patio: false, rooftop: false });
export const hasPrefs = p => !!(p.price.length || p.cat.length || p.patio || p.rooftop);

/** Anything unrecognised (old version, hand-edited storage) is dropped, never trusted. */
export function cleanPrefs(raw) {
  const p = emptyPrefs();
  if (!raw || typeof raw !== 'object') return p;
  if (Array.isArray(raw.price)) p.price = PREF_PRICES.filter(n => raw.price.includes(n));
  if (Array.isArray(raw.cat)) p.cat = Object.keys(PREF_CATS).filter(c => raw.cat.includes(c));
  p.patio = raw.patio === true;
  p.rooftop = raw.rooftop === true;
  return p;
}

/** `storage` is injected (localStorage in the page); missing or throwing storage just means no memory. */
export function createStore(storage) {
  let mem = emptyPrefs();
  return {
    read() {
      try { return (mem = cleanPrefs(JSON.parse(storage.getItem(PREF_KEY)))); } catch { return mem; }
    },
    write(prefs) {
      mem = cleanPrefs(prefs);
      try { storage.setItem(PREF_KEY, JSON.stringify(mem)); } catch {}
      return mem;
    },
    reset() {
      mem = emptyPrefs();
      try { storage.removeItem(PREF_KEY); } catch {}
      return mem;
    },
  };
}

const validPos = p => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
const validCoord = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

export function miles(a, b) {
  const rad = d => d * Math.PI / 180, dLa = rad(b.lat - a.lat), dLo = rad(b.lng - a.lng);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLo / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}

const share = (n, of) => Math.round(10 * n / of);   // integers keep ranking exactly reproducible
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * Rank bars for "right now" (or the planned slot).
 * items: { slug, name, windows, price, category, patio, rooftop, check, lat, lng, visible }
 *   `windows` are effective windows (closures and unknown hours already give none),
 *   `visible` is whether the current filters show the bar, `check` is current|recheck|unknown.
 * Returns { picks, saved, usedPrefs, usedDistance, cold }.
 */
export function suggest({ items, saved = new Set(), prefs = emptyPrefs(), moment, when = 'now', pos = null, limit = LIMIT }) {
  const mine = items.filter(i => saved.has(i.slug));
  const usePos = validPos(pos);
  const withPrefs = hasPrefs(prefs);
  const kind = new Map(), tier = new Map();
  for (const b of mine) {
    if (b.category) kind.set(b.category, (kind.get(b.category) || 0) + 1);
    if (b.price) tier.set(+b.price, (tier.get(+b.price) || 0) + 1);
  }
  const picks = [];
  for (const b of items) {
    if (!b.visible || b.check === 'unknown' || !b.windows?.length) continue;   // hidden, undated or impossible
    const live = b.windows.find(w => isActive(w, moment));
    const next = live ? null : nextStart(b.windows, moment);
    if (!live && !(next && next.inMinutes <= SOON)) continue;
    let score = 0;
    const why = [];
    let deal = '';
    if (live) {
      score += 30; deal = live.deals || '';
      why.push(when === 'now' ? `Happy hour now, ends in ${fmtLeft(minutesLeft(live, moment))}` : `Happy hour at ${when}`);
    } else {
      score += 20 - Math.floor(next.inMinutes / 12); deal = next.hh.deals || '';
      why.push(`Starts in ${fmtLeft(next.inMinutes)}`);
    }
    if (b.check === 'current') { score += 10; why.push('Deal checked recently'); }
    else why.push('Deal needs a recheck');
    if (saved.has(b.slug)) { score += 16; why.push('You saved this bar'); }
    else if (mine.length) {
      const k = kind.get(b.category) || 0, t = tier.get(+b.price) || 0;
      if (k) { score += share(k, mine.length); why.push(`Same type as ${plural(k, 'bar')} you saved`); }
      if (t * 2 >= mine.length) { score += 4; why.push('Same price tier as your saved bars'); }
    }
    if (prefs.price.includes(+b.price)) { score += 12; why.push('Price tier you chose'); }
    if (prefs.cat.includes(b.category)) { score += 12; why.push(`You chose ${PREF_CATS[b.category]}`); }
    if (prefs.patio && b.patio) { score += 8; why.push('Has a patio, as you chose'); }
    if (prefs.rooftop && b.rooftop) { score += 8; why.push('Rooftop, as you chose'); }
    if (usePos && validCoord(b.lat, b.lng)) {
      const d = miles(pos, b);
      if (d <= 5) { score += 10 - Math.floor(d * 2); why.push(`${d < 10 ? d.toFixed(1) : Math.round(d)} mi away`); }
    }
    picks.push({ slug: b.slug, name: b.name, score, why, deal, live: !!live });
  }
  picks.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return {
    picks: picks.slice(0, limit), total: picks.length, saved: mine.length,
    usedPrefs: withPrefs, usedDistance: usePos, cold: !mine.length && !withPrefs && !usePos,
  };
}
