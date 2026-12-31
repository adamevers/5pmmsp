// MSP-23: city and neighborhood pages: table, facts from the listings, index rule of 3 concrete deals.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEnv, get } from '../scripts/crawl.js';
import { placeFacts, placeRows, placeTable, placeTitle, placeIndexable, relatedPlaces, dealBrief, MIN_DEAL_BARS, TABLE_ROWS } from '../src/lib/placepage.js';
import { MISSING_DEAL_TEXT } from '../public/deals.js';
import { todayChicago } from '../src/lib/verification.js';

const seed = () => structuredClone(JSON.parse(readFileSync(new URL('./fixtures/bars-2026-12-22.json', import.meta.url))).bars);
const page = async (env, path) => (await get(env, path)).text();
const robots = html => /<meta name="robots" content="([^"]*)"/.exec(html)?.[1] || '';
const daysAgo = n => new Date(Date.parse(todayChicago()) - n * 86400000).toISOString().slice(0, 10);
const bar = (name, hh, extra = {}) => ({
  slug: name.toLowerCase().replace(/\W+/g, '-'), name, patio: 0, hh,
  check: { state: 'recheck', date: null }, ...extra,
});
const hh = (start_min, end_min, deals, dow_mask = 31) => ({ dow_mask, start_min, end_min, deals });

test('facts: earliest, latest, lowest price, weekend and patio come from the listings', () => {
  const bars = [
    bar('Alpha', [hh(840, 1080, '$4 taps')], { patio: 1, check: { state: 'current', date: '2026-12-01' } }),
    bar('Beta', [hh(900, 1500 - 1440 + 60, '$3 wells; $1 off wine', 0b1100000)], { patio: 1, check: { state: 'recheck', date: '2026-08-18' } }),
    bar('Gamma', [hh(960, -1, 'half-price apps', 0b0100000)]),
  ];
  const facts = placeFacts(bars);
  assert.equal(facts.length, 4);
  assert.equal(facts[0], 'Happy hours here start as early as 2 PM at Alpha and run as late as close at Gamma.');
  // $1 off is a discount, not a price; the cheapest final price is $3 at Beta, whose check is old.
  assert.match(facts[1], /^The lowest price listed is \$3 \(“\$3 wells”\) at Beta, last checked August 18 2026, needs a recheck\.$/);
  assert.equal(facts[2], 'On the weekend: Beta (Saturday and Sunday), Gamma (Saturday).');
  assert.equal(facts[3], '2 of 3 bars have patios.');
});

test('facts: a page where most facts are missing says only what the data supports', () => {
  const bars = [bar('Solo', [hh(900, 1080, 'Happy hour pricing')]), bar('Duo', [hh(900, 1080, 'Deals on the menu')])];
  assert.deepEqual(placeFacts(bars), ['Happy hours here start as early as 3 PM and run as late as 6 PM at Solo and Duo.']);
  for (const f of placeFacts(bars)) assert.doesNotMatch(f, /patio|weekend|lowest|best/i);
  // No windows at all: say so rather than invent anything.
  assert.deepEqual(placeFacts([bar('Empty', [])]), ['1 bar listed here, none with happy hour times on file yet.']);
  // Bad windows are ignored; no price when the only price is a discount.
  const odd = placeFacts([bar('Odd', [hh(900, 900, '$2 beer'), hh(900, 1080, '$2 off beer')])]);
  assert.equal(odd.length, 1);
});

test('facts: an unchecked bar says so next to its price, and long lists are cut', () => {
  const bars = Array.from({ length: 6 }, (_, i) => bar(`Bar ${i}`, [hh(900, 1080, i ? '$5 taps' : '$2 taps', 0b1100000)]));
  const [, price, weekend] = placeFacts(bars);
  assert.match(price, /at Bar 0, not checked yet\.$/);
  assert.match(weekend, /^On the weekend: Bar 0 \(Saturday and Sunday\), Bar 1 \(Saturday and Sunday\), Bar 2 \(Saturday and Sunday\) and 3 more\.$/);
});

test('rows: concrete deals first, freshest check first, then name; checks are shown even when old', () => {
  const bars = [
    bar('Vague old', [hh(900, 1080, 'Happy hour pricing')], { check: { state: 'recheck', date: '2026-12-20' } }),
    bar('Concrete old', [hh(900, 1080, '$3 taps')], { check: { state: 'recheck', date: '2026-06-01' } }),
    bar('Concrete new', [hh(900, 1080, '$3 taps')], { check: { state: 'current', date: '2026-12-10' } }),
    bar('Concrete never', [hh(900, 1080, '$3 taps')]),
    bar('Another new', [hh(900, 1080, '$3 taps')], { check: { state: 'current', date: '2026-12-10' } }),
  ];
  assert.deepEqual(placeRows(bars).map(r => r.bar.name), ['Another new', 'Concrete new', 'Concrete old', 'Concrete never', 'Vague old']);
  const html = placeTable(bars);
  assert.match(html, /<time datetime="2026-06-01">June 1 2026<\/time> <span class="stale">· recheck<\/span>/);
  assert.match(html, /<time datetime="2026-12-10">December 10 2026<\/time><\/td>/);
  assert.match(html, /Not checked yet/);
  assert.match(html, /Happy hour pricing/);
});

test('table: 12 rows, then See all N; deals are short; missing details read plainly', () => {
  const bars = Array.from({ length: 15 }, (_, i) => bar(`Bar ${String(i).padStart(2, '0')}`, [hh(900, 1080, '$5 taps')]));
  const html = placeTable(bars);
  assert.equal(TABLE_ROWS, 12);
  assert.equal([...html.matchAll(/<th scope="row"/g)].length, 12);
  assert.match(html, /<a href="#all-bars">See all 15<\/a>/);
  assert.doesNotMatch(placeTable(bars.slice(0, 12)), /See all/);
  assert.ok(dealBrief('$2 off cocktails, $3 off wine, $4 pints of all domestic and craft beer, $5 apps').length <= 57);
  assert.equal(dealBrief('Deal specifics not published on site'), MISSING_DEAL_TEXT);
  assert.equal(dealBrief('$2 off taps; $5 wells'), '$2 off taps');
});

test('index rule: three bars with a concrete deal, one constant', () => {
  assert.equal(MIN_DEAL_BARS, 3);
  const deal = n => Array.from({ length: n }, (_, i) => bar(`D${i}`, [hh(900, 1080, '$3 taps')]));
  const vague = n => Array.from({ length: n }, (_, i) => bar(`V${i}`, [hh(900, 1080, 'Happy hour pricing')]));
  assert.equal(placeIndexable(deal(3)), true);
  assert.equal(placeIndexable(deal(2)), false);
  assert.equal(placeIndexable([...deal(2), ...vague(10)]), false);
  assert.equal(placeIndexable([...deal(3), ...vague(1)]), true);
  // An old check does not stop a page from counting: the table says when it was checked.
  assert.equal(placeIndexable(deal(3).map(b => ({ ...b, check: { state: 'recheck', date: '2025-01-01' } }))), true);
});

test('titles: searchable words, unique, within the length rule', () => {
  assert.equal(placeTitle('Edina', 4), 'Edina happy hour: times and deals at 4 bars — 5PM MSP');
  assert.equal(placeTitle('Edina', 1), 'Edina happy hour: times and deals at 1 bar — 5PM MSP');
  assert.ok(placeTitle('Inver Grove Heights', 12).length <= 65);
});

test('pages: heading, facts, table and nearby links come before the filters; rule and sitemap agree', async () => {
  const rows = seed();
  const env = buildEnv(rows);
  const xml = await page(env, '/sitemap.xml');
  const titles = new Map();
  for (const path of ['/minneapolis', '/st-paul', '/edina', '/north-loop', '/nordeast', '/downtown', '/maple-grove', '/como-minneapolis', '/como-st-paul']) {
    const html = await page(env, path);
    const title = /<title>([^<]*)/.exec(html)[1];
    assert.match(title, /^.+ happy hour: times and deals at \d+ bars? — 5PM MSP$/);
    assert.ok(title.length <= 65, title);
    assert.ok(!titles.has(title), `${path} repeats ${titles.get(title)}`);
    titles.set(title, path);
    assert.match(html, new RegExp(`<h1>${title.replace(' — 5PM MSP', '').replace(/[()]/g, '\\$&')}</h1>`), path);
    const at = s => html.indexOf(s);
    assert.ok(at('<p class="intro facts">') > 0 && at('<p class="intro facts">') < at('<table class="ptable">'), path);
    assert.ok(at('<table class="ptable">') < at('class="filters"') || at('class="filters"') < 0, path);
    assert.ok(at('<table class="ptable">') < at('data-cards'), path);
    assert.match(html, /<nav class="related"/);
    assert.doesNotMatch(html, /We track \d+ happy hour/);
    // The robots tag and the sitemap follow the same rule.
    const slug = path.slice(1);
    const inMap = xml.includes(`<loc>https://5pmmsp.com${path}</loc>`);
    assert.equal(robots(html) === '', inMap, path);
    assert.equal(robots(html) === '', placeIndexableFor(rows, slug), path);
  }
});

const placeIndexableFor = (rows, slug) => {
  const inPlace = b => !b.closed && (b.city === slug || b.neighborhood === slug || (slug.startsWith('como-') && b.neighborhood === 'como' && b.city === slug.slice(5)));
  return rows.filter(inPlace).filter(b => b.hh.some(h => /\$\d|\d%|half|free|bogo/i.test(h.deals))).length >= 3;
};

test('index rule flips with the data: a third concrete deal joins the page to the sitemap', async () => {
  const rows = seed();
  assert.equal(robots(await page(buildEnv(rows), '/edina')), 'noindex,follow');
  // Three bars with a concrete deal in Edina.
  const edina = rows.filter(b => b.city === 'edina');
  edina.forEach(b => { b.hh = [{ dow_mask: 31, start_min: 900, end_min: 1080, deals: '$3 taps' }]; });
  const env = buildEnv(rows);
  assert.equal(robots(await page(env, '/edina')), '');
  assert.match(await page(env, '/sitemap.xml'), /<loc>https:\/\/5pmmsp.com\/edina<\/loc>/);
  // Filters still noindex an otherwise indexable page.
  assert.equal(robots(await page(env, '/edina?view=open')), 'noindex,follow');
});

test('a stale listing still says when it was checked, in the table and in the text', async () => {
  const rows = seed();
  const pick = rows.find(b => b.slug === 'alarys-bar');
  Object.assign(pick, { closed: 0, verified: 1, last_verified: daysAgo(120), website: 'https://example.com', deal_source: 'https://example.com/happy-hour' });
  pick.hh = [{ dow_mask: 31, start_min: 900, end_min: 1080, deals: '$1 domestic taps' }];
  const html = await page(buildEnv(rows), `/${pick.neighborhood === pick.city ? pick.city : pick.neighborhood}`);
  const day = new Date(Date.parse(pick.last_verified)).toISOString().slice(0, 10);
  assert.match(html, new RegExp(`<time datetime="${day}">[^<]+</time> <span class="stale">· recheck</span>`));
  assert.match(html, /<a [^>]*href="\/bar\/alarys-bar[^"]*">Alary's Bar<\/a>/);
});

test('related pages are the nearest places that have bars', () => {
  const at = (name, city, neighborhood, lat, lng) => ({ name, slug: name, city, neighborhood, lat, lng, hh: [], closed: 0 });
  const open = [
    at('a', 'minneapolis', 'nordeast', 45.0, -93.25), at('b', 'minneapolis', 'north-loop', 45.0, -93.27),
    at('c', 'minneapolis', 'uptown', 44.95, -93.30), at('d', 'st-paul', 'lowertown', 44.95, -93.08),
    at('e', 'edina', 'edina', 44.89, -93.35),
  ].map(b => ({ ...b, neighborhood: b.neighborhood === b.city ? null : b.neighborhood }));
  assert.deepEqual(relatedPlaces(open, 'nordeast', 2).map(r => r.slug), ['north-loop', 'uptown']);
  assert.deepEqual(relatedPlaces(open, 'minneapolis', 5).map(r => r.slug), ['edina', 'st-paul']);
  assert.deepEqual(relatedPlaces(open, 'nowhere'), []);
});
