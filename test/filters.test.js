// MSP-9: shared listing filter state — URL round trips, planned windows
// (Tuesday/Modist, half hours, midnight, mornings) and no-JS server output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.js';
import { effectiveWindows, openingHours } from '../src/lib/time.js';
import { parseFilters, filtersQuery, matches, describe, momentOf } from '../src/lib/filters.js';

const MON = { dow: 0 };
const state = q => parseFilters(q, MON);
const seed = JSON.parse(readFileSync(new URL('../seed/bars.json', import.meta.url), 'utf8')).bars;
const modist = seed.find(b => b.slug === 'modist-brewing');
const item = bar => ({ windows: effectiveWindows(bar), hours: openingHours(bar), price: bar.price, category: bar.category });
const NOW = { dow: 6, minutes: 780 }; // real Sunday 1 PM: Modist's all-day deal is live, and must NOT leak into Tuesday

test('state round-trips through the URL and normalises odd links', () => {
  const s = state('?view=plan&day=tue&time=1730&price=3,2&cat=dive-bar&patio=1&saved=1');
  assert.equal(s.day, 1); assert.equal(s.time, 1050);
  const q = filtersQuery(s);
  assert.equal(q, '?view=plan&day=tue&time=1730&price=2,3&cat=dive-bar&patio=1&saved=1');
  assert.deepEqual({ ...state(q), invalid: [] }, { ...s, invalid: [] });
  assert.equal(filtersQuery(state('')), '');
  // day/time only matter in Plan Ahead
  assert.equal(filtersQuery(state('?view=open&day=tue&time=1730')), '?view=open');
});

test('invalid parameters are ignored, never thrown on', () => {
  const s = state('?view=bogus&day=funday&time=1715&price=9,2&cat=<script>&patio=yes&lat=44.9&saved=a,b');
  assert.equal(s.view, 'all');
  assert.equal(s.day, 0);
  assert.equal(s.time, 1020);
  assert.deepEqual(s.price, [2]);
  assert.equal(s.cat.length, 0);
  assert.equal(s.patio, false);
  assert.equal(s.saved, false);
  assert.ok(s.invalid.length >= 6);
  assert.equal(filtersQuery(s), '?price=2');          // location param is dropped, not echoed
  assert.equal(state('?time=2430&view=plan').time, 1020);
});

test('Tuesday 5 PM shows Modist\'s Mon–Wed deal, never Sunday\'s or a live countdown', () => {
  const w = item(modist).windows;
  for (const t of ['time=1700', 'time=1730']) {
    const s = state(`?view=plan&day=tue&${t}`);
    assert.ok(matches(item(modist), s, NOW), t);
    const d = describe(w, NOW, s);
    assert.equal(d.cls, 'plan');
    assert.match(d.text, /^Tue 5(:30)? PM: Mon–Wed 4–6 PM$/);
    assert.match(d.deal, /weekly HH-only specials/);
    assert.doesNotMatch(d.deal, /Sunday/);
    assert.doesNotMatch(d.text, /ends in|next:/);
  }
  // 6:00 PM is the (exclusive) end, so the window no longer matches.
  const six = state('?view=plan&day=tue&time=1800');
  assert.ok(!matches(item(modist), six, NOW));
  const d = describe(w, NOW, six);
  assert.equal(d.cls, 'next');
  assert.equal(d.deal, '');                                  // nothing promoted
  assert.match(d.text, /^Nothing at Tue 6 PM/);
});

test('Sunday all-day deal only for Sunday', () => {
  const sun = state('?view=plan&day=sun&time=1300');
  assert.match(describe(item(modist).windows, NOW, sun).deal, /Sunday all-day/);
  assert.ok(!matches(item(modist), state('?view=plan&day=thu&time=1300'), NOW));
});

test('midnight and morning windows use the day the deal starts on', () => {
  const late = { hours: [{ dow_mask: 127, start_min: 480, end_min: 120 }], price: 2, category: null,
    windows: [
      { dow_mask: 0b0110000, start_min: 1320, end_min: 60, deals: 'late' }, // Fri–Sat 10 PM–1 AM
      { dow_mask: 0b0000001, start_min: 540, end_min: 660, deals: 'brunch' }, // Mon 9–11 AM
    ] };
  assert.ok(matches(late, state('?view=plan&day=sat&time=0000'), NOW));  // Fri night runs into Sat 12 AM
  assert.ok(matches(late, state('?view=plan&day=sat&time=0030'), NOW));
  assert.ok(!matches(late, state('?view=plan&day=sat&time=0100'), NOW));
  assert.ok(!matches(late, state('?view=plan&day=fri&time=0000'), NOW)); // Thursday had no window
  assert.match(describe(late.windows, NOW, state('?view=plan&day=sat&time=0030')).text, /^Sat 12:30 AM: Fri–Sat 10 PM–1 AM$/);
  assert.ok(matches(late, state('?view=plan&day=mon&time=0930'), NOW));
  assert.ok(!matches(late, state('?view=plan&day=tue&time=0930'), NOW));
});

test('planned view ignores the real clock; Happy Hour Now does not', () => {
  const plan = state('?view=plan&day=tue&time=1700');
  assert.deepEqual(momentOf(plan, NOW), { dow: 1, minutes: 1020 });
  assert.equal(momentOf(state('?view=now'), NOW), NOW);
  assert.ok(matches(item(modist), state('?view=now'), NOW));
  assert.ok(!matches(item(modist), state('?view=plan&day=thu&time=1300'), NOW)); // live Sunday window is irrelevant to Thursday
});

// ── server-rendered pages (what no-JS visitors and first paint get) ──────────
const bars = [
  { id: 1, slug: 'modist-brewing', name: 'Modist Brewing', city: 'minneapolis', neighborhood: 'north-loop', lat: 44.98, lng: -93.27,
    price: 2, category: 'bar-restaurant', patio: 0, rooftop: 0, skyway: 0, verified: 1, state: 'MN', hours: JSON.stringify(modist.hours) },
  { id: 2, slug: 'sunday-only', name: 'Sunday Only', city: 'minneapolis', neighborhood: 'north-loop', lat: 44.98, lng: -93.27,
    price: 1, category: 'dive-bar', patio: 1, rooftop: 0, skyway: 0, verified: 0, state: 'MN',
    hours: JSON.stringify([{ dow_mask: 64, start_min: 600, end_min: 1200 }]) },
];
const hhs = [
  ...modist.hh.map((h, i) => ({ id: i + 1, bar_id: 1, ...h })),
  { id: 9, bar_id: 2, dow_mask: 64, start_min: 600, end_min: 1200, deals: 'Sunday special' },
];
const db = { prepare(sql) {
  const run = args => {
    if (sql.includes('COUNT(*)')) return { results: bars.map(b => ({ neighborhood: b.neighborhood, city: b.city, count: 1 })) };
    if (sql.includes('FROM happy_hours')) return { results: args ? hhs.filter(h => h.bar_id === args[0]) : hhs };
    if (sql.includes('FROM fav_counts')) return { results: [] };
    if (sql.includes('FROM bars')) return { results: args ? bars.filter(b => b.slug === args[0]) : bars };
    return { results: [] };
  };
  const mk = args => ({ bind: (...a) => mk(a), all: async () => run(args), first: async () => run(args).results[0] || null });
  return mk(null);
} };
const env = { DB: db, TURNSTILE_SITEKEY: 'x', ASSETS: { fetch: async () => new Response('', { status: 404 }) } };
const page = async path => {
  const res = await worker.fetch(new Request('https://5pmmsp.com' + path), env, {});
  assert.equal(res.status, 200, path);
  return res.text();
};
const card = (html, slug) => html.match(new RegExp(`<article [^>]*data-slug="${slug}"[^>]*>[\\s\\S]*?</article>`))[0];
const PLAN = '?view=plan&day=tue&time=1730';

test('home for Tuesday 5:30 PM: only matching cards, planned status, links keep state', async () => {
  const html = await page('/' + PLAN);
  assert.doesNotMatch(card(html, 'modist-brewing').split('>')[0], /hidden/);
  assert.match(card(html, 'sunday-only').split('>')[0], /hidden/);
  const m = card(html, 'modist-brewing');
  assert.match(m, /class="plan" data-status>Tue 5:30 PM: Mon–Wed 4–6 PM</);
  assert.doesNotMatch(m.slice(m.indexOf('class="kv"')), /Sunday all-day/);
  assert.doesNotMatch(m.slice(m.indexOf('class="deal"')), /Sunday/);
  assert.match(m, /class="deal" data-deal>\$5 Dreamyard, \$4 Supra Deluxe \+ weekly/);
  assert.match(html, /data-st="plan" aria-current="true"/);
  assert.match(html, /<option value="1730" selected>5:30 PM<\/option>/);
  assert.match(html, /<option value="tue" selected>/);
  assert.match(html, /<b data-count aria-live="polite">1 bar<\/b>/);
  assert.match(html, /data-keep="\/bar\/modist-brewing" href="\/bar\/modist-brewing\?view=plan&amp;day=tue&amp;time=1730"/);
  assert.match(html, /data-keep="\/neighborhoods" href="\/neighborhoods\?view=plan/);
  assert.match(html, /name="robots" content="noindex/);
  assert.match(html, /rel="canonical" href="https:\/\/5pmmsp\.com\/"/);
});

test('neighborhood chips and neighborhood page keep the planned window', async () => {
  const hoods = await page('/neighborhoods' + PLAN);
  assert.match(hoods, /class="hood" data-keep="\/north-loop" href="\/north-loop\?view=plan&amp;day=tue&amp;time=1730"/);
  const hood = await page('/north-loop' + PLAN);
  assert.match(hood, /data-st="plan" aria-current="true"/);
  assert.match(hood, /<option value="1730" selected>/);
  assert.match(card(hood, 'sunday-only').split('>')[0], /hidden/);
  assert.match(hood, /href="\/\?view=plan&amp;day=tue&amp;time=1730"/);   // crumb back to home
});

test('detail page carries the state and shows the matching offer for the window', async () => {
  const html = await page('/bar/modist-brewing' + PLAN);
  assert.match(html, /data-plan-note/);
  assert.match(html, /Planned · Tue 5:30 PM/);
  assert.match(html, /Happy hour Mon–Wed 4–6 PM/);
  assert.match(html, /<a data-keep="\/minneapolis" href="\/minneapolis\?view=plan/);
  const none = await page('/bar/sunday-only?view=plan&day=tue&time=1730');
  assert.match(none, /Nothing at Tue 5:30 PM/);
  assert.doesNotMatch(await page('/bar/modist-brewing'), /data-plan-note/);
});

test('controls work without JS: rail links, GET form, Apply and Clear', async () => {
  const html = await page('/north-loop' + PLAN + '&price=2&saved=1');
  assert.match(html, /<a href="\/north-loop\?view=open&amp;price=2&amp;saved=1" rel="nofollow" data-st="open">Open Now<\/a>/);
  assert.match(html, /<a href="\/north-loop\?price=2&amp;saved=1" rel="nofollow" data-st="all">All<\/a>/);
  assert.match(html, /<form class="filterform" method="get" action="\/north-loop"/);
  assert.match(html, /<input type="hidden" name="view" value="plan">/);
  assert.match(html, /<input type="checkbox" name="price" value="2" checked>/);
  assert.match(html, /<input type="checkbox" name="saved" value="1" checked data-f-saved>/);
  assert.match(html, /<button type="submit" class="apply" data-apply>Apply<\/button>/);
  assert.match(html, /<a class="reset" href="\/north-loop" data-reset>/);
  assert.match(html, /<details class="filters-wrap" data-filters open>/);
});

test('empty results explain themselves and offer the next window and a reset', async () => {
  const html = await page('/?view=plan&day=wed&time=0300');
  assert.doesNotMatch(html, /data-empty hidden/);
  assert.match(html, /No happy hours match Wed 3 AM\./);
  assert.match(html, /Next up: <a [^>]*href="\/bar\/[a-z-]+\?view=plan[^"]*">[^<]+<\/a> · /);
  assert.match(html, /data-reset-empty/);
  assert.match(await page('/'), /data-empty hidden/);
});

test('invalid URL parameters render the default list with a notice', async () => {
  const html = await page('/?view=zzz&day=never&time=9999&price=x');
  assert.match(html, /data-st="all" aria-current="true"/);
  assert.match(html, /<p class="hint" data-invalid>/);
  assert.doesNotMatch(card(html, 'modist-brewing').split('>')[0], /hidden/);
  assert.doesNotMatch(await page('/'), /data-invalid>/);
});

test('URLs never carry location or saved IDs', async () => {
  const html = await page('/' + PLAN + '&lat=44.9&lng=-93.2&saved=modist-brewing');
  const links = [...html.matchAll(/href="([^"]*\?[^"]*)"/g)].map(m => m[1]).filter(h => h.startsWith('/'));
  assert.ok(links.length > 5);
  for (const l of links) assert.doesNotMatch(l.split('?')[1], /lat=|lng=|modist|slug/, l);
});
