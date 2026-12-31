// MSP-11: local search over the real seed (241 open cards): matching, ranking, SSR, privacy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.js';
import { storageLocation } from '../src/lib/data.js';
import { todayChicago } from '../src/lib/verification.js';
import { barSearch, barMatches } from '../src/lib/html.js';
import { location } from '../src/lib/data.js';
import { effectiveWindows, openingHours } from '../src/lib/time.js';
import { parseFilters, filtersQuery, matches } from '../src/lib/filters.js';
import { parseQuery, scoreBar, byRelevance, words, cleanQuery, compile } from '../src/lib/search.js';

const seed = JSON.parse(readFileSync(new URL('./fixtures/bars-2026-12-22.json', import.meta.url), 'utf8')).bars;
// Legacy seed checks are stale and sourceless, so deal text would never be searchable.
// Give the flagged bars a fresh same-site source so these tests keep covering confirmed deals.
const checked = b => b.verified && b.website
  ? { last_verified: todayChicago(), deal_source: new URL('/happy-hour', b.website).href } : {};
const rows = seed.map((b, i) => ({
  ...b, ...checked(b), ...storageLocation(b), id: i + 1, closed: b.closed ? 1 : 0,
  patio: b.patio ? 1 : 0, rooftop: b.rooftop ? 1 : 0, skyway: b.skyway ? 1 : 0,
  hours: b.hours?.length ? JSON.stringify(b.hours) : null,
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
const env = { DB: db, TURNSTILE_SITEKEY: 'x', ADMIN_TOKEN: '', ASSETS: { fetch: async () => new Response('', { status: 404 }) } };
const page = async path => (await worker.fetch(new Request('https://5pmmsp.com' + path), env, {})).text();

// The 241 open bars as the worker sees them.
const open = rows.filter(r => !r.closed).map(r => ({ ...r, ...location(r), hh: hhRows.filter(h => h.bar_id === r.id), hours: r.hours ? JSON.parse(r.hours) : [] }));
const find = q => byRelevance(open, parseQuery(q), barSearch).filter(b => scoreBar(barSearch(b), parseQuery(q)).ok);
const names = list => list.map(b => b.name);
const cardSlugs = html => [...html.matchAll(/<article [^>]*?data-slug="([^"]+)"[^>]*>/g)].map(m => m[1]);
const visibleSlugs = html => [...html.matchAll(/<article ([^>]*?)data-slug="([^"]+)"([^>]*)>/g)].filter(m => !/\bhidden\b/.test(m[1] + m[3].split('data-s=')[0])).map(m => m[2]);

test('fixture is the 241-card listing', () => assert.equal(open.length, 241));

test('case, punctuation and diacritics do not matter', () => {
  assert.deepEqual(words("Pizza Lucé (Seward)"), ['pizza', 'luce', 'seward']);
  assert.deepEqual(words('St. Paul'), words('saint PAUL'));
  for (const q of ['pizza luce', 'PIZZA LUCÉ', 'pizza-luce!!', 'Pizza Lucé']) assert.ok(names(find(q)).includes('Pizza Lucé (Seward)'), q);
  assert.ok(names(find('rincon 38')).includes('Rincón 38'));
  assert.ok(names(find('Rincón')).includes('Rincón 38'));
  assert.ok(names(find('cov')).some(n => n.startsWith('CōV')));
  assert.ok(names(find("gianni's")).some(n => n.startsWith("Gianni")));
  assert.ok(names(find('giannis')).some(n => n.startsWith("Gianni")));
  assert.equal(cleanQuery('  a \n\t b\u0000 '), 'a b');
  assert.equal(cleanQuery('x'.repeat(200)).length, 80);
});

test('Red Cow: the three venues, by name', () => {
  const r = find('red cow');
  assert.deepEqual(names(r).slice(0, 3).sort(), ['Red Cow (St. Paul)', 'Red Cow Uptown', 'Red Cow Wayzata']);
  assert.deepEqual(names(find('RED  cow!')).slice(0, 3).sort(), names(r).slice(0, 3).sort());
});

test('North Loop and Northeast/Nordeast resolve to their areas, location matches first', () => {
  const nl = find('north loop');
  const inLoop = open.filter(b => b.neighborhood === 'north-loop');
  assert.ok(inLoop.length >= 10);
  assert.deepEqual(new Set(names(nl.slice(0, inLoop.length))), new Set(names(inLoop)));
  const ne = open.filter(b => b.neighborhood === 'nordeast').map(b => b.slug).sort();
  for (const q of ['Northeast', 'nordeast', 'north east', 'NE']) {
    const got = find(q).filter(b => b.neighborhood === 'nordeast').map(b => b.slug).sort();
    assert.deepEqual(got, ne, q);
  }
  // "ne" is a whole word only: it must not drag in New Hope or Nelson-anything
  assert.ok(find('ne').every(b => b.neighborhood === 'nordeast' || /\bNE\b/i.test(b.name) || scoreBar(barSearch(b), parseQuery('ne')).ok));
  assert.ok(!find('ne').some(b => b.city === 'new-hope'));
});

test('St. Paul: St Paul bars outrank West/South St Paul and Saint Paul spelling works', () => {
  const r = find('St. Paul');
  const stp = open.filter(b => b.city === 'st-paul').length;
  // a venue whose NAME says "(West St Paul)" is a clear name match and may lead; the rest follow the city
  const r2 = r.filter(b => !/st\.? paul/i.test(b.name));
  const last = id => Math.max(...r2.map((b, i) => (b.city === id ? i : -1)));
  const first = id => r2.findIndex(b => b.city === id);
  assert.ok(r.filter(b => b.city === 'st-paul').length === stp);
  assert.ok(first('west-st-paul') > last('st-paul') || first('west-st-paul') === -1, 'West St Paul after St Paul');
  assert.ok(first('south-st-paul') > last('st-paul') || first('south-st-paul') === -1);
  assert.deepEqual(names(find('saint paul')), names(r));
  assert.ok(find('stp').length >= stp);
});

test('deal text: margaritas and oysters match confirmed deals only', () => {
  const m = find('margaritas');
  assert.ok(m.length >= 10 && m.every(b => b.verified));
  assert.ok(names(m).includes('Barrio Tequila Bar'));
  const o = find('oysters');
  assert.ok(names(o).includes('Smack Shack'));
  assert.ok(!names(o).includes('Earl Giles'), 'unverified deal text is not searched');
  assert.match(scoreBar(barSearch(open.find(b => b.name === 'Smack Shack')), parseQuery('oysters')).deal, /oyster/i);
  // name beats location beats deal
  const mixed = byRelevance(open, parseQuery('centro'), barSearch);
  assert.match(mixed[0].name, /^Centro/);
});

test('unmatched query and empty query', () => {
  assert.equal(find('zzqxv glorp').length, 0);
  assert.equal(parseQuery('   ...  '), null);
  assert.equal(parseQuery(''), null);
});

test('search combines with every view and filter the same way', () => {
  const NOW = { dow: 1, minutes: 1050 };
  const item = b => ({ windows: effectiveWindows(b), hours: openingHours(b), price: b.price, category: b.category, patio: b.patio, rooftop: b.rooftop, verified: b.verified, search: barSearch(b) });
  const base = parseFilters('?q=oysters', NOW);
  const all = open.filter(b => matches(item(b), base, NOW));
  for (const extra of ['view=now', 'view=open', 'view=plan&day=tue&time=1730', 'price=2,3', 'verified=1']) {
    const s = parseFilters(`?q=oysters&${extra}`, NOW);
    const without = parseFilters(`?${extra}`, NOW);
    const got = open.filter(b => matches(item(b), s, NOW)).map(b => b.slug);
    const expect = open.filter(b => matches(item(b), without, NOW) && matches(item(b), base, NOW)).map(b => b.slug);
    assert.deepEqual(got, expect, extra);
    assert.ok(got.length <= all.length);
  }
  assert.ok(all.length >= 3);
});

test('SSR: labeled field, counts, order, and no-JS GET form keeps filters', async () => {
  const html = await page('/?q=red+cow&view=plan&day=tue&time=1730&price=2,3');
  assert.match(html, /<label class="search-label" for="hh-q">Search venues, neighborhoods, cities or deals<\/label>/);
  assert.match(html, /<input id="hh-q"[^>]*type="search" name="q" form="hh-filterform" value="red cow"/);
  assert.match(html, /<div class="searchbar" role="search">/);
  assert.match(html, /<form class="filterform" method="get" action="\/" id="hh-filterform"/);
  assert.match(html, /<input type="hidden" name="view" value="plan">/);
  assert.match(html, /name="price" value="2" checked/);
  assert.match(html, /<meta name="robots" content="noindex,follow">/);
  assert.match(html, /<p class="search-status"[^>]*role="status">\d+ bars? match “red cow”<\/p>/);
  const detail = html.match(/href="(\/bar\/[^"]+)"/)[1];
  assert.match(detail, /q=red\+cow/); assert.match(detail, /view=plan/);
  const plain = await page('/?q=red+cow');
  assert.deepEqual(visibleSlugs(plain).slice(0, 3).sort(), ['red-cow-st-paul', 'red-cow-uptown', 'red-cow-wayzata'].filter(s => visibleSlugs(plain).includes(s)).sort());
  assert.equal(visibleSlugs(plain).length, 3);
  assert.match(plain, /<b data-count aria-live="polite">3 bars<\/b>/);
  assert.equal(cardSlugs(plain).length, 241);
  // relevance order: the matches come first in the document
  assert.equal(cardSlugs(plain).slice(0, 3).every(s => visibleSlugs(plain).includes(s)), true);
});

test('SSR: deal match line, unmatched query and actionable empty state', async () => {
  const oy = await page('/?q=oysters');
  // The deal line already carries the oyster text, so the match line must not repeat it (MSP-10).
  assert.match(oy, /data-deal>[^<]*[Oo]yster/);
  assert.doesNotMatch(oy, /data-deal-match>Deal match:/);
  const none = await page('/?q=zzqxv');
  assert.match(none, /<b data-count aria-live="polite">0 bars<\/b>/);
  assert.match(none, /No bars match “zzqxv”\. Check the spelling/);
  assert.match(none, /data-q-clear>Clear search<\/a>/);
  assert.doesNotMatch(none, /Next up:\s*<a/);
  const filtered = await page('/?q=oysters&price=4&view=now');
  assert.match(filtered, /with these filters/);
  assert.match(filtered, /data-q-only>Clear filters, keep search/);
  const hood = await page('/uptown?q=north+loop');
  assert.match(hood, /data-q-all>Search all bars/);
  assert.match(hood, /href="\/\?q=north\+loop"/);
});

test('SSR: other listing pages carry the field; the query is escaped; saved/planned links keep it', async () => {
  for (const path of ['/north-loop', '/minneapolis', '/friday', '/late-night']) {
    assert.match(await page(path), /<input id="hh-q"/, path);
  }
  const xss = await page('/?q=%3Cscript%3Ealert(1)%3C/script%3E');
  assert.doesNotMatch(xss, /<script>alert/);
  assert.match(xss, /value="&lt;script&gt;alert\(1\)&lt;\/script&gt;"/);
  const saved = await page('/?q=oysters&saved=1');
  assert.match(saved, /name="saved" value="1" checked/);
  assert.equal(filtersQuery(parseFilters('?q=%20Red%20%20Cow%20&view=open')), '?q=Red+Cow&view=open');
  assert.equal(filtersQuery(parseFilters('?lat=44.9&lng=-93&q=a')), '?q=a');
});

test('privacy: search never leaves the page', () => {
  for (const f of ['search.js', 'filters.js']) {
    const src = readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /fetch\(|sendBeacon|XMLHttpRequest|geolocation|a\.adamevers/, f);
  }
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.equal(app.match(/fetch\(/g).length, 1, 'only the existing /api/fav tally');
  const input = app.slice(app.indexOf("qInput?.addEventListener('input'"), app.indexOf("qInput?.addEventListener('keydown'"));
  assert.doesNotMatch(input, /fetch|beacon|\bga\(|track/i);
});

test('typing latency: matching + ranking 241 cards per keystroke', () => {
  const cards = open.map(b => compile({ n: b.name, p: barSearch(b).raw.p, d: barSearch(b).raw.d }));
  assert.equal(cards.length, 241);
  const typed = 'north loop margaritas';
  const times = [];
  for (let rep = 0; rep < 20; rep++) {
    for (let i = 1; i <= typed.length; i++) {
      const t = performance.now();
      const q = parseQuery(typed.slice(0, i) + ' '.repeat(rep % 2));
      const scores = cards.map(c => scoreBar(c, q).score);
      cards.map((c, j) => j).sort((a, z) => scores[z] - scores[a]);
      times.push(performance.now() - t);
    }
  }
  times.sort((a, z) => a - z);
  const p95 = times[Math.floor(times.length * 0.95)];
  console.log(`# typing latency (241 cards, ${times.length} keystrokes): median ${times[times.length >> 1].toFixed(3)} ms, p95 ${p95.toFixed(3)} ms, max ${times.at(-1).toFixed(3)} ms`);
  assert.ok(p95 < 16, `p95 ${p95}ms`);
});
