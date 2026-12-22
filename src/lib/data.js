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
  'inver-grove-heights': 'Inver Grove Heights',
};

export const HOODS = {
  nordeast: 'Nordeast', 'north-loop': 'North Loop', downtown: 'Downtown',
  uptown: 'Uptown', 'eat-street': 'Eat Street', 'west-bank': 'West Bank',
  dinkytown: 'Dinkytown', 'cathedral-hill': 'Cathedral Hill',
  'grand-avenue': 'Grand Avenue', lowertown: 'Lowertown', 'west-7th': 'West 7th',
  'mac-groveland': 'Mac-Groveland', 'west-side': 'West Side', 'payne-phalen': 'Payne-Phalen',
  longfellow: 'Longfellow', como: 'Como',
  edina: 'Edina', bloomington: 'Bloomington',
  standish: 'Standish', seward: 'Seward', kingfield: 'Kingfield',
  'highland-park': 'Highland Park', 'downtown-st-paul': 'Downtown St Paul',
  'st-louis-park': 'St Louis Park', wayzata: 'Wayzata', hopkins: 'Hopkins',
  'golden-valley': 'Golden Valley', minnetonka: 'Minnetonka', roseville: 'Roseville',
  'white-bear-lake': 'White Bear Lake', maplewood: 'Maplewood', shoreview: 'Shoreview',
  'vadnais-heights': 'Vadnais Heights', 'mendota-heights': 'Mendota Heights',
  'west-st-paul': 'West St Paul', 'south-st-paul': 'South St Paul',
  'linden-hills': 'Linden Hills', 'marcy-holmes': 'Marcy-Holmes',
  frogtown: 'Frogtown', 'hamline-midway': 'Hamline-Midway',
  eagan: 'Eagan', burnsville: 'Burnsville', lakeville: 'Lakeville', savage: 'Savage',
  rosemount: 'Rosemount', woodbury: 'Woodbury', hudson: 'Hudson', stillwater: 'Stillwater',
  oakdale: 'Oakdale', 'cottage-grove': 'Cottage Grove', 'maple-grove': 'Maple Grove',
  osseo: 'Osseo', 'brooklyn-park': 'Brooklyn Park', crystal: 'Crystal',
  'coon-rapids': 'Coon Rapids', anoka: 'Anoka', 'new-hope': 'New Hope', richfield: 'Richfield',
  'loring-park': 'Loring Park', tangletown: 'Tangletown',
  'eden-prairie': 'Eden Prairie', chanhassen: 'Chanhassen', chaska: 'Chaska',
  excelsior: 'Excelsior', shakopee: 'Shakopee', waconia: 'Waconia', blaine: 'Blaine',
  fridley: 'Fridley', 'columbia-heights': 'Columbia Heights', 'forest-lake': 'Forest Lake',
  'ham-lake': 'Ham Lake', 'mounds-view': 'Mounds View', andover: 'Andover',
  'inver-grove-heights': 'Inver Grove Heights',
};

export const hoodName = slug => HOODS[slug] || slug;

/** Regular-hours JSON column → array of {dow_mask, start_min, end_min}. */
function parseHours(s) {
  try {
    const hours = JSON.parse(s);
    return Array.isArray(hours) && hours.every(validWindow) ? hours : [];
  } catch { return []; }
}

export const CATEGORIES = {
  'cocktail-bar': 'Cocktail Bar', 'bar-restaurant': 'Bar & Restaurant',
  'dive-bar': 'Dive Bar', lounge: 'Lounge',
};
export const categoryName = slug => CATEGORIES[slug] || '';
export const priceLabel = n => (n >= 1 && n <= 4 ? '$'.repeat(n) : '');

function listing(bar, hh, today) {
  const row = { ...bar, hh, hours: parseHours(bar.hours) };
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

/** [{slug, name, city, count}] for hoods that actually have bars. */
export async function hoodCounts(db) {
  const rows = await db.prepare(
    'SELECT neighborhood, city, COUNT(*) AS count FROM bars WHERE closed = 0 GROUP BY neighborhood, city ORDER BY count DESC'
  ).all();
  return rows.results.map(r => ({
    slug: r.neighborhood, name: hoodName(r.neighborhood), city: r.city, count: r.count,
  }));
}
