// MSP-16: discovery pages (place x intent). Pure data: which bars belong on a page,
// the listed window/offer that earns each one its place, and whether the page is
// strong enough to index. Rendering lives in src/discoverypage.js.
//
// Every membership test reads the same fields the card shows (windows, offer copy,
// the rooftop flag), so a card can never be on a page its own text does not support.
import { hasDow, fmtDows, fmtWindow, fmtTime, openingHours, effectiveWindows, TO_CLOSE } from './time.js';
import { offerHits } from './filters.js';
import { priceText } from './offers.js';
import { FRESH_DAYS } from './verification.js';
export { FRESH_DAYS };
import { esc } from './html.js';

/** Fewest matching bars for an indexable page. */
export const MIN_RESULTS = 3;
/** Fewest of those bars that must be "Verified" (the sitewide 90-day check, verification.js) for a page to index. */
export const MIN_VERIFIED = 3;
const SIX_PM = 1080;

export const browseWindows = bar => openingHours(bar).length ? effectiveWindows(bar) : bar.hh;
const winText = w => `${fmtDows(w.dow_mask)} ${fmtWindow(w)}`;
const runsPastSix = w => w.end_min === TO_CLOSE || w.end_min <= w.start_min || w.end_min > SIX_PM;

/** Each intent: items(bar) -> [{ text }] evidence lines (empty = not a match). */
export const INTENTS = {
  saturday: {
    title: p => `Saturday happy hours in ${p}`,
    short: 'Saturday',
    items: bar => browseWindows(bar).filter(w => hasDow(w.dow_mask, 5)).map(w => ({ text: winText(w), start: w.start_min })),
    criteria: 'A listed happy hour window that includes Saturday, using the bar\'s regular opening hours to trim it when we have them. A window belongs to the day it starts on.',
    order: 'earliest Saturday start',
    sort: (a, z) => Math.min(...a.items.map(i => i.start)) - Math.min(...z.items.map(i => i.start)),
    tip: 'Most weekday-only happy hours drop out here, so everything below has a Saturday window on file. Open the card for the full week.',
  },
  'after-6pm': {
    title: p => `Happy hours running past 6 PM in ${p}`,
    short: 'After 6 PM',
    items: bar => browseWindows(bar).filter(runsPastSix).map(w => ({ text: winText(w), end: w.end_min === TO_CLOSE ? 1440 : w.end_min <= w.start_min ? w.end_min + 1440 : w.end_min })),
    criteria: 'A listed window that is still running after 6:00 PM: it ends after 6 PM, runs to close, or crosses midnight. A window that ends at exactly 6 PM is left out.',
    order: 'latest end',
    sort: (a, z) => Math.max(...z.items.map(i => i.end)) - Math.max(...a.items.map(i => i.end)),
    tip: 'Arrive well before the end time: last orders at the HH price are usually earlier than the window\'s closing minute.',
  },
  rooftop: {
    title: p => `Rooftop happy hours in ${p}`,
    short: 'Rooftop',
    items: bar => bar.rooftop ? browseWindows(bar).map(w => ({ text: `Rooftop · ${winText(w)}` })) : [],
    criteria: 'The venue is flagged as having a rooftop in our data and has at least one happy hour window on file. The flag does not say the rooftop is open in winter or that the happy hour price applies up there.',
    order: 'check recency, then name',
    sort: () => 0,
    tip: 'Rooftops are weather and season dependent. Call ahead before planning around one, and ask whether the happy hour menu is served on the roof.',
  },
  food: {
    title: p => `Happy hours with food deals in ${p}`,
    short: 'Food deals',
    items: bar => offerHits(browseWindows(bar), { offer: ['food'], deal: '' }).map(({ window: w, offer: o }) => ({ text: `“${o.text}” (${winText(w)})`, clause: o.text })),
    criteria: 'The deal copy names a food item or food special (parsed the same way as the Food filter). Generic wording such as “HH pricing” with no food named does not count.',
    order: 'check recency, then name',
    sort: () => 0,
    tip: 'Some food deals are bar or patio only. Restrictions we can read in the deal copy are listed under “Before you go”.',
  },
  'under-5': {
    title: p => `Happy hour deals under $5 in ${p}`,
    short: 'Under $5',
    items: bar => offerHits(browseWindows(bar), { offer: [], deal: 'lt5' }).map(({ window: w, offer: o }) =>
      ({ text: `“${o.text}” (${priceText(o)}, ${winText(w)})`, clause: o.text, amount: o.price === 'free' ? 0 : o.amount })),
    criteria: 'An offer in the deal copy with a stated price under $5 (a $4.99 item counts, $5 does not). Discounts such as “$2 off”, minimum spends and unpriced copy are never treated as a price.',
    order: 'lowest listed price, then check recency',
    sort: (a, z) => Math.min(...a.items.map(i => i.amount)) - Math.min(...z.items.map(i => i.amount)),
    tip: 'Prices are copied from each venue\'s listed deal text. Cheap items are often a single draft or a food side, so check what the price applies to.',
  },
};

export const PLACES = {
  'twin-cities': { name: 'Minneapolis and St Paul', in: () => true },
  minneapolis: { name: 'Minneapolis', in: b => b.city === 'minneapolis', page: '/minneapolis', near: ['st-paul'] },
  'north-loop': { name: 'North Loop, Minneapolis', in: b => b.neighborhood === 'north-loop', page: '/north-loop', near: ['downtown', 'nordeast'] },
};
export const NEAR_NAMES = { 'st-paul': 'St Paul', downtown: 'Downtown Minneapolis', nordeast: 'Nordeast' };

/** Category requests we do not publish, and why. Nothing here may have a route or sitemap entry. */
export const WITHHELD = {
  lgbtq: 'No venue self-identification or editorial source field exists in the data, and inferring it from visitors is not allowed.',
};

export const discoveryPath = (place, intent) =>
  place === 'twin-cities' ? (intent === 'saturday' ? '/saturday' : `/${intent}`) : `/${place}/${intent}`;

/** Resolve router params ({intent} or {place, intent}) to { place, intent } or null. */
export function resolve({ place = 'twin-cities', intent }) {
  if (!Object.hasOwn(PLACES, place) || !Object.hasOwn(INTENTS, intent)) return null;
  if (place === 'twin-cities' && intent === 'saturday') return null; // existing /saturday day page
  return { place, intent };
}

// One definition of fresh sitewide: the card's own Verified state (90 days, source, complete windows).
const isVerified = bar => bar.check?.state === 'current';
const tier = bar => isVerified(bar) ? 0 : 1;

/**
 * Members of one page, ordered. `fresh` counts members whose card shows Verified (FRESH_DAYS in
 * verification.js). `indexable` needs MIN_RESULTS members, MIN_VERIFIED verified ones, and (for a
 * sub-place) a member set different from the metro-wide page. It flips on by itself as listings are
 * re-verified. `short` = re-verifications still needed (null when too few listings match for re-verifying to help).
 */
export function discover(bars, place, intent) {
  const def = INTENTS[intent];
  const members = (pl) => bars.filter(PLACES[pl].in)
    .map(bar => ({ bar, items: def.items(bar) })).filter(m => m.items.length);
  const list = members(place).sort((a, z) =>
    tier(a.bar) - tier(z.bar) || def.sort(a, z) || a.bar.name.localeCompare(z.bar.name));
  const fresh = list.filter(m => isVerified(m.bar)).length;
  let duplicate = false;
  if (place !== 'twin-cities') {
    const metro = new Set(members('twin-cities').map(m => m.bar.slug));
    duplicate = list.length === metro.size && list.every(m => metro.has(m.bar.slug));
  }
  const why = list.length < MIN_RESULTS ? `only ${list.length} match` : fresh < MIN_VERIFIED ? `only ${fresh} Verified (checked in the last ${FRESH_DAYS} days)`
    : duplicate ? 'same bars as the metro-wide page' : '';
  return { place, intent, path: discoveryPath(place, intent), list, fresh, indexable: !why, why, short: list.length < MIN_VERIFIED ? null : Math.max(0, MIN_VERIFIED - fresh) };
}

/** Every registered page (existing /saturday is left to dayPage). */
export function allPages(bars) {
  const out = [];
  for (const place of Object.keys(PLACES)) for (const intent of Object.keys(INTENTS)) {
    if (place === 'twin-cities' && intent === 'saturday') continue;
    out.push(discover(bars, place, intent));
  }
  return out;
}

const RESTRICTION = /(bar (?:&|and) patio only|bar only|patio only|in[- ]bar(?: only)?|in the bar|dine[- ]in(?: only)?|21\+|excluding [^;,]+|except [^;,]+|not valid [^;,]+|minimum[^;,]*|while supplies last|ordered from the bar)/i;
/** Restrictions readable in the deal copy of the windows that put a bar on the page. */
export function restrictions(list) {
  const seen = new Set(), out = [];
  for (const { bar } of list) {
    for (const w of bar.hh || []) {
      const m = RESTRICTION.exec(w.deals || '');
      if (!m) continue;
      const key = bar.slug + m[1].toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ bar, text: m[1] });
    }
  }
  return out;
}

/** Sentences derived from this page's own members; each names a bar. */
export function specifics(page) {
  const { list, intent } = page;
  const first = list[0];
  if (!first) return [];
  const out = [];
  const nm = m => m.bar.name;
  if (intent === 'saturday') {
    const e = [...list].sort((a, z) => Math.min(...a.items.map(i => i.start)) - Math.min(...z.items.map(i => i.start)))[0];
    out.push(`Earliest start: ${nm(e)} at ${fmtTime(Math.min(...e.items.map(i => i.start)))}.`);
  } else if (intent === 'after-6pm') {
    const l = list[0];
    out.push(`Runs latest: ${nm(l)}, ${l.items[0].text}.`);
  } else if (intent === 'under-5') {
    out.push(`Lowest listed price: ${nm(first)}, ${first.items[0].text}.`);
  } else if (intent === 'food') {
    out.push(`Food named in the deal copy at ${list.length} ${list.length === 1 ? 'bar' : 'bars'}, for example ${nm(first)}: ${first.items[0].text}.`);
  } else if (intent === 'rooftop') {
    out.push(`Rooftop on file: ${list.map(nm).slice(0, 4).join(', ')}.`);
  }
  return out;
}

/**
 * "Find by need" links for a place: one line per intent that has at least one match, with a
 * real example. Indexable-or-not pages are linked alike (thin ones are noindex, not hidden).
 */
export function intentNav(bars, place, { skip = null } = {}) {
  const rows = [];
  for (const intent of Object.keys(INTENTS)) {
    if (intent === skip) continue;
    const d = discover(bars, place, intent);
    if (!d.list.length) continue;
    const ex = d.list[0];
    rows.push(`<li><a href="${esc(d.path)}">${esc(INTENTS[intent].short)}</a> <small>${d.list.length}</small> <span>${esc(ex.bar.name)}: ${esc(ex.items[0].text)}</span></li>`);
  }
  return rows.length ? `<nav class="finds" aria-label="Find a happy hour by need"><h2>Find by need</h2><ul>${rows.join('')}</ul></nav>` : '';
}
