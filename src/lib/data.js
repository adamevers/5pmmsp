import { dealCheck, todayChicago, validWindow } from './verification.js';
// D1 queries + neighborhood/city display names.

export const CITIES = {
  minneapolis: 'Minneapolis', 'st-paul': 'St Paul', edina: 'Edina', bloomington: 'Bloomington',
  'st-louis-park': 'St Louis Park', wayzata: 'Wayzata', hopkins: 'Hopkins',
  'golden-valley': 'Golden Valley', minnetonka: 'Minnetonka', roseville: 'Roseville',
  'white-bear-lake': 'White Bear Lake', maplewood: 'Maplewood', shoreview: 'Shoreview',
  'vadnais-heights': 'Vadnais Heights', 'mendota-heights': 'Mendota Heights',
  'west-st-paul': 'West St Paul', 'south-st-paul': 'South St Paul',
  eagan: 'Eagan', burnsville: 'Burnsville', lakeville: 'Lakeville', savage: 'Savage',
  rosemount: 'Rosemount', woodbury: 'Woodbury', hudson: 'Hudson', stillwater: 'Stillwater',
  oakdale: 'Oakdale', 'cottage-grove': 'Cottage Grove', 'maple-grove': 'Maple Grove',
  osseo: 'Osseo', 'brooklyn-park': 'Brooklyn Park', crystal: 'Crystal',
  'coon-rapids': 'Coon Rapids', anoka: 'Anoka', 'new-hope': 'New Hope', richfield: 'Richfield',
  'eden-prairie': 'Eden Prairie', chanhassen: 'Chanhassen', chaska: 'Chaska',
  excelsior: 'Excelsior', shakopee: 'Shakopee', waconia: 'Waconia', blaine: 'Blaine',
  fridley: 'Fridley', 'columbia-heights': 'Columbia Heights', 'forest-lake': 'Forest Lake',
  'ham-lake': 'Ham Lake', 'mounds-view': 'Mounds View', andover: 'Andover',
  'inver-grove-heights': 'Inver Grove Heights', 'new-brighton': 'New Brighton',
  'arden-hills': 'Arden Hills', robbinsdale: 'Robbinsdale', 'st-anthony': 'St Anthony',
};

const MINNEAPOLIS = {
  nordeast: 'Nordeast', 'north-loop': 'North Loop', downtown: 'Downtown',
  uptown: 'Uptown', 'eat-street': 'Eat Street', 'west-bank': 'West Bank',
  dinkytown: 'Dinkytown', longfellow: 'Longfellow', 'como-minneapolis': 'Como',
  standish: 'Standish', seward: 'Seward', kingfield: 'Kingfield',
  'linden-hills': 'Linden Hills', 'marcy-holmes': 'Marcy-Holmes',
  'loring-park': 'Loring Park', tangletown: 'Tangletown', fulton: 'Fulton', nokomis: 'Nokomis',
  southwest: 'Southwest', powderhorn: 'Powderhorn', 'prospect-park': 'Prospect Park', harrison: 'Harrison',
};
const ST_PAUL = {
  'cathedral-hill': 'Cathedral Hill', 'grand-avenue': 'Grand Avenue',
  lowertown: 'Lowertown', 'west-7th': 'West 7th', 'como-st-paul': 'Como',
  'mac-groveland': 'Mac-Groveland', 'west-side': 'West Side', 'payne-phalen': 'Payne-Phalen',
  'highland-park': 'Highland Park', 'downtown-st-paul': 'Downtown St Paul',
  frogtown: 'Frogtown', 'hamline-midway': 'Hamline-Midway',
};
export const neighborhoods = { minneapolis: MINNEAPOLIS, 'st-paul': ST_PAUL };
export const HOODS = { ...MINNEAPOLIS, ...ST_PAUL };
export const COMO_CITIES = { 'como-minneapolis': 'minneapolis', 'como-st-paul': 'st-paul' };
export const hoodName = slug => HOODS[slug] || slug;
const stateFor = city => city === 'hudson' ? 'WI' : 'MN';

// D1 uses the city slug for an absent neighborhood and "como" in both cities.
export function location({ city, neighborhood, state }) {
  if (!neighborhood || neighborhood === city) neighborhood = null;
  if (neighborhood === 'como') neighborhood = `como-${city}`;
  return { city, neighborhood, state: state || stateFor(city), metro: 'twin-cities' };
}

export function storageLocation(row) {
  const { city, neighborhood, state } = location(row);
  if (!Object.hasOwn(CITIES, city)) throw new Error(`Unknown city slug "${city}".`);
  const allowed = neighborhoods[city];
  if (allowed ? !Object.hasOwn(allowed, neighborhood) : neighborhood)
    throw new Error(`Choose a valid neighborhood for ${CITIES[city]}.`);
  if (state !== stateFor(city)) throw new Error(`Expected ${stateFor(city)} for ${CITIES[city]}.`);
  return { city, state, neighborhood: neighborhood === `como-${city}` ? 'como' : neighborhood || city };
}

export function placeLabel(row, separator = ', ') {
  const { city, neighborhood, state } = location(row);
  const name = CITIES[city] || city;
  return neighborhood ? hoodName(neighborhood) + separator + name : `${name}, ${state}`;
}

/** Regular-hours JSON column → array of {dow_mask, start_min, end_min}. */
function parseHours(s) {
  try {
    const hours = JSON.parse(s);
    return Array.isArray(hours) ? hours.filter(validWindow) : [];
  } catch { return []; }
}

export const CATEGORIES = {
  'cocktail-bar': 'Cocktail Bar', 'bar-restaurant': 'Bar & Restaurant',
  'dive-bar': 'Dive Bar', lounge: 'Lounge',
};
export const categoryName = slug => CATEGORIES[slug] || '';
export const priceLabel = n => (n >= 1 && n <= 4 ? '$'.repeat(n) : '');

function listing(bar, hh, today) {
  const row = { ...bar, ...location(bar), hh, hours: parseHours(bar.hours) };
  return { ...row, check: dealCheck(row, today) };
}

/**
 * All OPEN bars with their HH windows attached. One query each, joined in JS.
 * Closed venues are excluded here so every listing, count and filter drops
 * them at once; barBySlug still returns them so their page keeps resolving.
 */
export async function allBarsWithHH(db) {
  const [bars, hhs] = await Promise.all([
    db.prepare('SELECT * FROM bars WHERE closed = 0 ORDER BY name').all(),
    db.prepare('SELECT * FROM happy_hours').all(),
  ]);
  const byBar = new Map();
  for (const hh of hhs.results) {
    if (!byBar.has(hh.bar_id)) byBar.set(hh.bar_id, []);
    byBar.get(hh.bar_id).push(hh);
  }
  const today = todayChicago();
  return bars.results.map(b => listing(b, byBar.get(b.id) || [], today));
}

export async function barBySlug(db, slug) {
  const bar = await db.prepare('SELECT * FROM bars WHERE slug = ?').bind(slug).first();
  if (!bar) return null;
  const hh = await db.prepare('SELECT * FROM happy_hours WHERE bar_id = ? ORDER BY start_min')
    .bind(bar.id).all();
  return listing(bar, hh.results);
}

/** One browse link per neighborhood or surrounding municipality. */
export async function hoodCounts(db) {
  const rows = await db.prepare(
    'SELECT neighborhood, city, state, COUNT(*) AS count FROM bars WHERE closed = 0 GROUP BY neighborhood, city, state ORDER BY count DESC'
  ).all();
  const groups = new Map();
  for (const row of rows.results) {
    const { city, neighborhood } = location(row);
    const slug = neighborhood || city;
    const name = neighborhood && !Object.hasOwn(COMO_CITIES, slug) ? hoodName(slug) : placeLabel(row);
    const count = (groups.get(slug)?.count || 0) + row.count;
    groups.set(slug, { slug, name, city, count });
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}
