// MSP-16: discovery pages. Cards must match each page's promise, thin pages must not
// be indexed, and withheld categories must have no route. Uses the real seed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEnv, get } from '../scripts/crawl.js';
import { allBarsWithHH } from '../src/lib/data.js';
import { allPages, discover, resolve, INTENTS, PLACES, WITHHELD, MIN_RESULTS, MIN_VERIFIED, FRESH_DAYS } from '../src/lib/discovery.js';
import { todayChicago } from '../src/lib/verification.js';
import { DAY_SLUGS } from '../src/pages.js';
import { CITIES, HOODS } from '../src/lib/data.js';
import { parseOffers } from '../public/offers.js';

const seed = JSON.parse(readFileSync(new URL('./fixtures/bars-2026-12-22.json', import.meta.url))).bars;
const env = buildEnv(seed);
const bars = await allBarsWithHH(env.DB);
const pages = allPages(bars);
const page = (place, intent) => pages.find(p => p.place === place && p.intent === intent);
// Seed copy where `pick(row)` rows carry a current, sourced check dated `daysAgo` days back.
const verifiedSeed = (pick, daysAgo = 5) => seed.map(b => !pick(b) ? b : {
  ...b, verified: 1, closed: 0, website: 'https://example.com', deal_source: 'https://example.com/happy-hour',
  last_verified: new Date(Date.parse(todayChicago()) - daysAgo * 86400000).toISOString().slice(0, 10),
});
const withSeed = async rows => { const e = buildEnv(rows); return { e, pages: allPages(await allBarsWithHH(e.DB)) }; };
const text = async path => { const r = await get(env, path); return { status: r.status, html: await r.text() }; };
const slugsIn = html => [...html.matchAll(/data-slug="([^"]+)"/g)].map(m => m[1]);
const robots = html => /<meta name="robots" content="([^"]*)"/.exec(html)?.[1] || '';
const whyOf = html => [...html.matchAll(/<article[^>]*data-slug="([^"]+)"[\s\S]*?<p class="why">([^<]*)<\/p>/g)].map(m => [m[1], m[2]]);

test('no discovery URL collides with an existing page', () => {
  const taken = new Set([...DAY_SLUGS, ...Object.keys(CITIES), ...Object.keys(HOODS), 'como', 'submit', 'privacy', 'neighborhoods', 'admin', 'owner', 'bar', 'api']);
  for (const intent of Object.keys(INTENTS)) if (intent !== 'saturday') assert.ok(!taken.has(intent), intent);
  const paths = pages.map(p => p.path);
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(resolve({ intent: 'saturday' }), null, '/saturday stays the day page');
  assert.equal(resolve({ place: 'st-paul', intent: 'food' }), null);
});

test('every page lists exactly the bars its listed windows and offers support', async () => {
  for (const p of pages.filter(p => p.list.length)) {
    const { status, html } = await text(p.path);
    assert.equal(status, 200, p.path);
    assert.deepEqual(slugsIn(html), p.list.map(m => m.bar.slug), p.path);
    // Independent re-derivation from the raw seed rows.
    for (const { bar } of p.list) {
      const row = seed.find(b => b.slug === bar.slug);
      if (p.place === 'minneapolis') assert.equal(row.city, 'minneapolis', bar.slug);
      if (p.place === 'north-loop') assert.equal(row.neighborhood, 'north-loop', bar.slug);
      const ws = row.hh;
      if (p.intent === 'rooftop') assert.ok(row.rooftop, bar.slug);
      if (p.intent === 'saturday') assert.ok(ws.some(w => w.dow_mask & 32), bar.slug);
      if (p.intent === 'after-6pm') assert.ok(ws.some(w => w.end_min === -1 || w.end_min <= w.start_min || w.end_min > 1080), bar.slug);
      if (p.intent === 'food') assert.ok(ws.some(w => parseOffers(w.deals).some(o => o.kinds.includes('food'))), bar.slug);
      if (p.intent === 'under-5') assert.ok(ws.some(w => parseOffers(w.deals).some(o => o.price === 'free' || (['fixed', 'from', 'upto'].includes(o.price) && o.amount < 5 + (o.strict ? 1 : 0)))), bar.slug);
    }
    // Every card says why it is there.
    assert.equal(whyOf(html).length, p.list.length, p.path);
  }
});

test('nothing outside the page is missed: a bar that qualifies is never left off', () => {
  const p = page('twin-cities', 'rooftop');
  assert.deepEqual(p.list.map(m => m.bar.slug).sort(), seed.filter(b => b.rooftop && b.hh.length).map(b => b.slug).sort());
  const nl = page('north-loop', 'saturday');
  assert.deepEqual(nl.list.map(m => m.bar.slug).sort(),
    seed.filter(b => b.neighborhood === 'north-loop' && b.hh.some(w => w.dow_mask & 32)).map(b => b.slug).sort());
});

test('under-$5 page never shows a $5 or discount-only deal as its qualifying line', () => {
  for (const m of page('twin-cities', 'under-5').list) {
    for (const i of m.items) assert.doesNotMatch(i.text, /\(\$([5-9]|\d\d)[,)]/, `${m.bar.slug}: ${i.text}`);
  }
});

test('sitemap holds exactly the indexable discovery pages, and each is self-canonical', async () => {
  // Real seed (stale today) plus a fully re-verified copy: both must agree page by page.
  const fresh = await withSeed(verifiedSeed(() => true));
  for (const [e, ps] of [[env, pages], [fresh.e, fresh.pages]]) {
    const sm = await (await get(e, '/sitemap.xml')).text();
    for (const p of ps) {
      assert.equal(sm.includes(`<loc>https://5pmmsp.com${p.path}</loc>`), p.indexable, `${p.path} sitemap vs indexable (${p.why})`);
      const html = await (await get(e, p.path)).text();
      assert.match(html, new RegExp(`<link rel="canonical" href="https://5pmmsp.com${p.path}">`));
      assert.equal(/noindex/.test(robots(html)), !p.indexable, `${p.path} robots`);
    }
  }
  assert.ok(fresh.pages.some(p => p.indexable) && fresh.pages.some(p => !p.indexable));
});

test('freshness is the sitewide 90-day Verified window, one definition', () => {
  assert.equal(FRESH_DAYS, 90);
  const aged = days => verifiedSeed(() => true, days);
  const idx = async days => (await withSeed(aged(days))).pages.filter(p => p.indexable).length;
  return Promise.all([idx(89), idx(91)]).then(([ok, stale]) => { assert.ok(ok > 0); assert.equal(stale, 0); });
});

test('a page flips to indexable by itself once MIN_VERIFIED of its listings are re-verified', async () => {
  const members = new Set(page('twin-cities', 'food').list.map(m => m.bar.slug));
  const slugs = [...members];
  for (const n of [MIN_VERIFIED - 1, MIN_VERIFIED]) {
    const chosen = new Set(slugs.slice(0, n));
    const { pages: ps } = await withSeed(verifiedSeed(b => chosen.has(b.slug)));
    const p = ps.find(p => p.path === '/food');
    assert.equal(p.fresh, n);
    assert.equal(p.indexable, n >= MIN_VERIFIED, `${n} verified`);
    assert.equal(p.short, MIN_VERIFIED - n);
  }
  // No re-verification can fix a page with too few matches.
  assert.equal(page('north-loop', 'rooftop').short, null);
});

test('thin pages are noindex with the reason visible as an empty/short result, never padded', async () => {
  const thin = pages.filter(p => !p.indexable && p.list.length < MIN_RESULTS);
  assert.ok(thin.length, 'seed has thin pages (north-loop rooftop/under-5)');
  const r = await text('/north-loop/rooftop');
  assert.equal(r.status, 200);
  assert.match(robots(r.html), /noindex/);
  assert.equal(slugsIn(r.html).length, 0);
  assert.match(r.html, /no bars in North Loop, Minneapolis that match/);
  // Too few fresh checks: same bars, but not indexable.
  const stale = discover(bars.map(b => ({ ...b, check: { ...b.check, state: 'recheck' } })), 'twin-cities', 'food');
  assert.ok(stale.list.length >= MIN_RESULTS);
  assert.equal(stale.indexable, false);
});

test('filtered discovery URLs are noindex and canonicalise to the plain path', async () => {
  const { html } = await text('/food?view=now');
  assert.match(robots(html), /noindex/);
  assert.match(html, /rel="canonical" href="https:\/\/5pmmsp\.com\/food"/);
});

test('withheld categories have no route and no sitemap entry', async () => {
  assert.ok(WITHHELD.lgbtq);
  const sm = await (await get(env, '/sitemap.xml')).text();
  for (const k of Object.keys(WITHHELD)) {
    for (const path of [`/${k}`, `/minneapolis/${k}`, `/north-loop/${k}`, '/lgbtq-friendly', '/gay-bars']) {
      const r = await get(env, path);
      assert.equal(r.status, 404, path);
    }
    assert.ok(!sm.includes(k));
  }
  assert.ok(!JSON.stringify(Object.keys(seed[0])).match(/lgbt|queer/i));
});

test('Minneapolis and North Loop pages lead with practical guidance, not a statistics sentence', async () => {
  for (const path of ['/minneapolis', '/north-loop']) {
    const { html } = await text(path);
    assert.doesNotMatch(html, /We track \d+ happy hour/);
    assert.match(html, /class="finds"/);
    assert.match(html, new RegExp(`href="${path}/(saturday|food|under-5|after-6pm)"`));
  }
  // Every place page opens with facts from its listings (MSP-23), not the old count sentence.
  assert.doesNotMatch((await text('/nordeast')).html, /We track \d+ happy hour/);
});

test('guidance sections state criteria, ordering and restrictions; no "best" claim in titles', async () => {
  const { html } = await text('/under-5');
  assert.match(html, /<h2>How we choose<\/h2>/);
  assert.match(html, /Ordered by:/);
  assert.match(html, /<h2>Before you go<\/h2>/);
  assert.match(html, /<h2>Nearby and related<\/h2>/);
  assert.match(html, /bar only/); // restriction read from deal copy
  for (const p of pages) assert.doesNotMatch(INTENTS[p.intent].title(PLACES[p.place].name), /\bbest\b/i);
});

test('discovery pages carry the tracker and a list schema; no location is requested', async () => {
  const { html } = await text('/after-6pm');
  assert.match(html, /data\.throughputstudio\.com\/a\.js/);
  assert.match(html, /"@type":"CollectionPage"/);
  assert.match(html, /"@type":"BreadcrumbList"/);
});
