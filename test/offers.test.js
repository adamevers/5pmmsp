// MSP-12: offer parsing, deal-price limits, facets over the selected window, SSR and admin review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.js';
import { storageLocation } from '../src/lib/data.js';
import { parseOffers, withinLimit, hasKind, reviewReasons, priceText } from '../src/lib/offers.js';
import { parseFilters, filtersQuery, matches, offerSupport, emptyText, hasFacets } from '../src/lib/filters.js';
import { cleanTags, parseWindows } from '../src/lib/adminform.js';
import { barMatches } from '../src/lib/html.js';
import { effectiveWindows, openingHours } from '../src/lib/time.js';

const one = (text, tags) => parseOffers(text, tags);
const ok = (text, limit, kinds = []) => parseOffers(text).some(o => hasKind(o, kinds) && withinLimit(o, limit));

test('price is only a final price: $2 off, BOGO, minimums and free-with-purchase never count', () => {
  for (const t of ['$2 off wine & taps', 'BOGO 50% off starters', '2-for-1 rails', 'half-price wine bottles', '$1 off draft beer',
    '$3 off with a $20 purchase', '$10 minimum, tap beer', 'free tacos w/ beverage purchase']) {
    assert.equal(ok(t, 'lt5'), false, t);
    assert.equal(ok(t, 'le5'), false, t);
  }
  const [a] = one('$2 off wine');
  assert.deepEqual([a.price, a.amount], ['discount', undefined]);
  assert.equal(one('free taco bar w/ beverage purchase')[0].price, 'free-with-purchase');
  assert.equal(priceText(one('free taco bar w/ beverage purchase')[0]), 'free with purchase');
  assert.equal(one('free pretzels with mustard (bar only)')[0].price, 'free');
  assert.equal(one('$10 minimum, tap beer')[0].price, 'condition');
});

test('<$5 versus $5 or less differ at exactly $5', () => {
  const lim = (t, l) => withinLimit(one(t)[0], l);
  assert.deepEqual([lim('$4.99 taps', 'lt5'), lim('$4.99 taps', 'le5')], [true, true]);
  assert.deepEqual([lim('$5 taps', 'lt5'), lim('$5 taps', 'le5')], [false, true]);
  assert.deepEqual([lim('$5.01 taps', 'lt5'), lim('$5.01 taps', 'le5')], [false, false]);
  assert.deepEqual([lim('$4.50–6 taps', 'lt5'), lim('$4.50–6 taps', 'le5')], [true, true]);   // lowest price in a range
  assert.deepEqual([lim('starting at $3 wine', 'lt5'), lim('up to $7 wine', 'le5')], [true, false]);
  assert.deepEqual([lim('up to $5 taps', 'lt5'), lim('up to $5 taps', 'le5')], [false, true]);
  assert.deepEqual([lim('taps under $5', 'lt5'), lim('taps about $2', 'lt5')], [true, false]);  // approximate is not a price
  assert.equal(withinLimit(one('$9 taps')[0], ''), true);
});

test('each price belongs to its own item: a $2 taco is not a $2 beer', () => {
  const t = '$2 tacos, $6 taps, $5 house wine';
  assert.equal(ok(t, 'lt5', ['food']), true);
  assert.equal(ok(t, 'lt5', ['beer']), false);
  assert.equal(ok(t, 'le5', ['wine']), true);
  assert.equal(ok(t, 'le5', ['beer', 'wine']), true);
  assert.equal(ok('$7 queso, $3 rail drinks', 'le5', ['food']), false);
  assert.equal(ok('$1 off $4 pizza deals', 'lt5', ['beer']), false);
  // unrelated menu items: a price with no food or drink never satisfies a budget filter
  assert.equal(ok('$3 pool', 'lt5'), false);
});

test('kinds: food vs drinks, beer, wine, cocktails, non-alcoholic; originals are kept', () => {
  const text = '$3 domestic taps, bottles & rails; $5 house wine; $4 mocktails; $6 wings';
  const [taps, wine, na, wings] = one(text);
  assert.deepEqual(taps.kinds.sort(), ['beer', 'cocktail', 'drink']);
  assert.ok(taps.text.startsWith('$3 domestic taps'));
  assert.deepEqual(wine.kinds.sort(), ['drink', 'wine']);
  assert.deepEqual(na.kinds.sort(), ['drink', 'na']);
  assert.deepEqual(wings.kinds, ['food']);
  assert.equal(ok(text, 'lt5', ['na']), true);
  assert.equal(ok('$1 off drinks & apps', '', ['food']), true);
  assert.equal(ok('$1 off drinks & apps', '', ['drink']), true);
  assert.equal(ok('$1 off drinks & apps', '', ['beer']), false);
});

test('missing data: unpriced copy has tags but no price, empty copy has nothing', () => {
  for (const t of ['Happy hour pricing', 'Deal specifics not published on site', '', null]) assert.deepEqual(one(t), [], String(t));
  const [o] = one('Discounted taps & rails');
  assert.equal(o.price, 'none'); assert.equal(priceText(o), 'price not listed');
  assert.equal(ok('Discounted taps & rails', '', ['beer']), true);
  assert.equal(ok('Discounted taps & rails', 'le5', ['beer']), false);
});

test('ambiguous copy is flagged for admin review and settled by an admin tag', () => {
  const t = '$4 bottles';
  assert.equal(one(t)[0].review, true);
  assert.equal(ok(t, 'lt5', ['beer']), false);
  assert.ok(reviewReasons(t).length);
  assert.equal(ok(t, 'lt5', ['beer']) , false);
  const tagged = parseOffers(t, 'beer');
  assert.equal(tagged[0].review, undefined);
  assert.ok(tagged[0].kinds.includes('beer'));
  assert.deepEqual(reviewReasons(t, 'beer'), []);
  assert.deepEqual(reviewReasons('$6 Proverb thing'), ['a price or discount with no recognised food or drink']);
  assert.equal(cleanTags('Beer, na; bogus <b>'), 'beer,na');
  assert.equal(cleanTags('nothing'), null);
});

test('admin window rows carry tags only when set', () => {
  const f = new Map([['hh0d0', 'on'], ['hh0s', '15:00'], ['hh0e', '18:00'], ['hh0deals', '$4 bottles'], ['hh0tags', 'beer,zzz']]);
  assert.equal(parseWindows(f, 'hh', { deals: true })[0].offer_tags, 'beer');
  f.delete('hh0tags');
  assert.equal('offer_tags' in parseWindows(f, 'hh', { deals: true })[0], false);
});

// ── filters over the selected window ───────────────────────────────────────
const S = q => parseFilters(q, { dow: 0 });
const hhRow = (mask, start, end, deals, extra = {}) => ({ dow_mask: mask, start_min: start, end_min: end, deals, ...extra });
const mk = (hh, extra = {}) => ({ hh, hours: [{ dow_mask: 127, start_min: 600, end_min: 120 }], price: 2, category: 'dive-bar', patio: 0, rooftop: 0, verified: 1, ...extra });
const item = bar => ({ windows: effectiveWindows(bar), hours: openingHours(bar), price: bar.price, category: bar.category, offerWindows: bar.hh, verified: !!bar.verified, patio: !!bar.patio, rooftop: !!bar.rooftop });
const NOW = { dow: 6, minutes: 780 };
const two = mk([hhRow(31, 900, 1080, '$3 domestic taps, $7 wings'), hhRow(31, 1260, 1500, '$4 house wine, $12 cocktails')]);

test('URL state: round trip, ordering, clear, invalid and contradictory deal limits', () => {
  const s = S('?offer=wine,beer,food&deal=le5&view=plan&day=tue&time=1730');
  assert.deepEqual(s.offer, ['food', 'beer', 'wine']);
  assert.equal(filtersQuery(s), '?view=plan&day=tue&time=1730&offer=food,beer,wine&deal=le5');
  assert.deepEqual({ ...S(filtersQuery(s)), invalid: [] }, { ...s, invalid: [] });
  assert.equal(filtersQuery({ ...s, offer: [], deal: '' }), '?view=plan&day=tue&time=1730');
  const bad = S('?offer=cheese&deal=lt5,le5&lat=44.9');
  assert.deepEqual([bad.offer, bad.deal], [[], '']);
  assert.deepEqual(bad.invalid.sort(), ['deal', 'offer']);
  assert.equal(filtersQuery(bad), '');
  assert.equal(S('?deal=lt5,lt5').deal, 'lt5');
  assert.equal(S('?deal=free').deal, '');
  assert.equal(hasFacets(S('?deal=lt5')), true);
  assert.equal(hasFacets(S('')), false);
});

test('only the selected window counts (Plan Ahead)', () => {
  const at = (q, t) => matches(item(two), S(`?view=plan&day=mon&time=${t}&${q}`), NOW);
  assert.equal(at('offer=beer', '1600'), true);
  assert.equal(at('offer=wine', '1600'), false);     // wine is the 9 PM window
  assert.equal(at('offer=wine&deal=lt5', '2200'), true);
  assert.equal(at('offer=beer', '2200'), false);     // beer is the 3 PM window
  assert.equal(at('offer=food&deal=le5', '1600'), false);   // wings are $7
  assert.equal(at('offer=food', '1600'), true);
  assert.equal(at('offer=cocktail&deal=le5', '2200'), false); // $12 cocktail, though wine is cheap
  assert.equal(at('offer=beer', '1230'), false);     // no window at all
  assert.equal(at('offer=beer', '0030'), false);
  // Sat has no happy hour (mask 31 = Mon–Fri)
  assert.equal(matches(item(two), S('?view=plan&day=sat&time=1600&offer=beer'), NOW), false);
});

test('Happy Hour Now uses what is live now; All and Open Now look at every listed window', () => {
  const live = { dow: 2, minutes: 960 };
  assert.equal(matches(item(two), S('?view=now&offer=beer'), live), true);
  assert.equal(matches(item(two), S('?view=now&offer=wine'), live), false);
  assert.equal(matches(item(two), S('?offer=wine&deal=lt5'), live), true);
  assert.equal(matches(item(two), S('?view=open&offer=wine&deal=lt5'), live), true);
  assert.equal(matches(item(two), S('?view=now&offer=beer'), NOW), false);
});

test('overlapping windows pool their offers; the price limit applies to the same offer', () => {
  const lap = mk([hhRow(31, 900, 1200, '$3 domestic taps'), hhRow(31, 1020, 1260, '$9 wine, $6 wings')]);
  const s = q => S(`?view=plan&day=wed&time=${q}&offer=beer,wine&deal=lt5`);
  assert.equal(matches(item(lap), s('1730'), NOW), true);    // beer $3 live
  const wineOnly = S('?view=plan&day=wed&time=1730&offer=wine&deal=lt5');
  assert.equal(matches(item(lap), wineOnly, NOW), false);    // wine is $9: the $3 beer must not satisfy it
  assert.equal(matches(item(lap), S('?view=plan&day=wed&time=1730&offer=wine'), NOW), true);
  assert.equal(matches(item(lap), S('?view=plan&day=wed&time=2030&offer=wine'), NOW), true);
  assert.equal(matches(item(lap), S('?view=plan&day=wed&time=2030&offer=beer'), NOW), false);
});

test('contradictory and empty combinations return nothing, with a clear message', () => {
  const s = S('?view=plan&day=mon&time=1600&offer=na&deal=lt5');
  assert.equal(matches(item(two), s, NOW), false);
  assert.equal(emptyText(s), 'No bars list non-alcoholic offers under $5 at Mon 4 PM.');
  assert.equal(emptyText(S('?offer=beer,wine&deal=le5&verified=1')), 'No bars list beer or wine offers at $5 or less with these filters.');
  assert.equal(matches(item(two), S('?offer=beer&price=3'), NOW), false);   // venue price tier is a separate facet
  assert.equal(matches(item(two), S('?offer=beer&price=2'), NOW), true);
  assert.equal(matches(item(two), S('?deal=le5&verified=1'), NOW), true);
  assert.equal(matches(item({ ...two, verified: 0 }), S('?deal=le5&verified=1'), NOW), false);
  assert.equal(matches(item(two), S('?offer=beer&deal=lt5&patio=1'), NOW), false);
});

test('bars with no opening hours still match on their listed windows', () => {
  const noHours = { ...two, hours: [] };
  assert.equal(matches(item(noHours), S('?offer=wine&deal=lt5'), NOW), true);
  assert.equal(matches(item(noHours), S('?view=plan&day=mon&time=1600&offer=wine'), NOW), false);
});

test('supporting copy keeps the original clause and its window', () => {
  const lines = offerSupport(item(two), S('?view=plan&day=mon&time=1600&offer=beer&deal=lt5'), NOW);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^“\$3 domestic taps” \(Mon–Fri 3–6 PM, \$3\)$/);
  assert.deepEqual(offerSupport(item(two), S('?view=plan&day=mon&time=1600'), NOW), []);
});

// ── SSR against the real seed ──────────────────────────────────────────────
const seed = JSON.parse(readFileSync(new URL('../seed/bars.json', import.meta.url), 'utf8')).bars;
const rows = seed.map((b, i) => ({
  ...b, ...storageLocation(b), id: i + 1, closed: b.closed ? 1 : 0, patio: b.patio ? 1 : 0, rooftop: b.rooftop ? 1 : 0,
  skyway: b.skyway ? 1 : 0, hours: b.hours?.length ? JSON.stringify(b.hours) : null,
}));
const hhRows = seed.flatMap((b, i) => b.hh.map(h => ({ ...h, bar_id: i + 1 })));
const db = {
  prepare(sql) {
    const run = args => {
      const open = rows.filter(r => !r.closed);
      if (sql.includes('COUNT(*)')) {
        const seen = new Map();
        for (const r of open) { const k = `${r.neighborhood}|${r.city}|${r.state}`; seen.set(k, (seen.get(k) || 0) + 1); }
        return { results: [...seen].map(([k, count]) => { const [neighborhood, city, state] = k.split('|'); return { neighborhood, city, state, count }; }) };
      }
      if (sql.includes('FROM happy_hours')) return { results: args ? hhRows.filter(h => h.bar_id === args[0]) : hhRows };
      if (args) return { results: rows.filter(r => r.slug === args[0]) };
      return { results: sql.includes('closed = 0') ? open : rows };
    };
    const mk = args => ({ bind: (...a) => mk(a), all: async () => run(args), first: async () => run(args).results[0] || null });
    return mk(null);
  },
};
const env = { DB: db, ADMIN_TOKEN: 'secret', ASSETS: { fetch: async () => new Response('', { status: 404 }) } };
const page = async path => (await worker.fetch(new Request('https://5pmmsp.com' + path), env, {})).text();
const visible = html => [...html.matchAll(/<article ([^>]*?)data-slug="([^"]+)"([^>]*)>/g)]
  .filter(m => !/\bhidden\b/.test(m[1] + m[3].split('data-s=')[0])).map(m => m[2]);

test('SSR: Under $5 is a strict subset of $5 or less, which is a subset of all bars', async () => {
  const all = visible(await page('/')), le = visible(await page('/?deal=le5')), lt = visible(await page('/?deal=lt5'));
  assert.ok(lt.length > 0 && lt.length < le.length && le.length < all.length, [lt.length, le.length, all.length].join());
  assert.ok(lt.every(s => le.includes(s)));
  const beer = visible(await page('/?offer=beer&deal=lt5'));
  assert.ok(beer.length > 0 && beer.length <= lt.length && beer.every(s => lt.includes(s)));
});

test('SSR: offer match copy, labels and no-JS form', async () => {
  const html = await page('/?offer=beer&deal=lt5');
  assert.match(html, /<p class="deal deal--offer" data-offer-match>Offer match: “/);
  assert.match(html, /<span class="fgroup-k" id="fg-0">Venue price<\/span>/);
  assert.match(html, /<span class="fgroup-k" id="fg-3">Deal price<\/span>/);
  assert.match(html, /<input type="radio" name="deal" value="lt5" checked><span>Under \$5<\/span>/);
  assert.match(html, /<input type="radio" name="deal" value="le5"><span>\$5 or less<\/span>/);
  assert.match(html, /<input type="checkbox" name="offer" value="beer" checked>/);
  assert.match(html, /<details class="filters-wrap" data-filters open>/);
  assert.match(html, /Venue price \d of 4/);
  assert.doesNotMatch(await page('/'), /Offer match: “/);
  // the shown clause really is in that bar's own copy
  const slug = visible(html)[0];
  const copy = html.match(new RegExp(`data-slug="${slug}"[\\s\\S]*?Offer match: “([^”]+)”`))[1].replaceAll('&#39;', "'").replaceAll('&amp;', '&');
  assert.ok(seed.find(b => b.slug === slug).hh.some(h => h.deals.includes(copy.trim())), copy);
});

test('SSR: planned window, neighborhood scope, search and verified combine; clear and empty states', async () => {
  const plan = '/?view=plan&day=tue&time=1730';
  const a = visible(await page(`${plan}&offer=beer&deal=lt5`)), b = visible(await page(`${plan}&offer=beer`));
  assert.ok(a.length > 0 && a.length < b.length);
  const q = visible(await page(`${plan}&offer=beer&deal=lt5&q=pub`));
  assert.ok(q.length < a.length && q.every(s => a.includes(s)));
  assert.deepEqual(visible(await page(`${plan}&offer=beer&deal=lt5&verified=1`)).filter(s => !a.includes(s)), []);
  const hood = visible(await page('/nordeast?offer=beer'));
  assert.ok(hood.length > 0 && hood.every(s => rows.find(r => r.slug === s).neighborhood === 'nordeast'));
  const none = await page('/?view=plan&day=mon&time=0600&offer=na&deal=lt5');
  assert.equal(visible(none).length, 0);
  assert.match(none, /<p data-empty-text>No bars list non-alcoholic offers under \$5 at Mon 6 AM\.<\/p>/);
  assert.match(none, /data-reset-empty/);
  assert.match(await page('/?offer=beer&deal=bogus'), /weren't recognised/);
  assert.equal(visible(await page('/?deal=lt5,le5')).length, visible(await page('/')).length);   // contradictory: ignored, not half-applied
});

test('SSR: filtered pages stay noindex and carry the tracker-free admin pages', async () => {
  assert.match(await page('/?offer=beer'), /noindex/);
  const res = await worker.fetch(new Request('https://5pmmsp.com/admin/offers'), env, {});
  assert.equal(res.status, 302);   // login required
  assert.equal(res.headers.get('location'), '/admin/login');
});

test('barMatches (card hidden state) agrees with matches()', () => {
  const now = { dow: 0, minutes: 960 };
  const bar = { ...two, check: { state: 'unknown' } };
  assert.equal(barMatches(bar, S('?view=plan&day=mon&time=1600&offer=beer&deal=lt5'), now), true);
  assert.equal(barMatches(bar, S('?view=plan&day=mon&time=1600&offer=wine&deal=lt5'), now), false);
});
