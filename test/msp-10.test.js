// MSP-10: mobile card order, a11y labels, actions, no duplicated text, readable colors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { barCard, priceMarks } from '../src/lib/html.js';
import { nowInChicago } from '../src/lib/time.js';
import { parseFilters } from '../src/lib/filters.js';

const at = iso => nowInChicago(new Date(iso));
const TUE_5PM = at('2026-12-22T23:00:00Z');           // Tue 5 PM Chicago
const hours = [{ dow_mask: 127, start_min: 660, end_min: 120 }];
const win = (dow_mask, start_min, end_min, deals) => ({ dow_mask, start_min, end_min, deals });
const bar = (over = {}) => ({
  id: 1, slug: 'x-tap', name: 'X Tap', city: 'minneapolis', neighborhood: 'uptown', lat: 44.95, lng: -93.3,
  address: '1 Main St', state: 'MN', zip: '55408', price: 2, category: 'dive-bar', patio: 1, rooftop: 0, skyway: 0,
  seating: 'Large patio, 40 seats', food: 'Burgers', closed: 0, hours,
  hh: [win(0b0011111, 960, 1080, '$5 pints, half-price wings')],
  check: { state: 'current', date: '2026-12-01', source: 'https://x.example/hh' }, ...over,
});
const idx = (html, s) => { const i = html.indexOf(s); assert.ok(i >= 0, s); return i; };

test('card leads with name, place, window, deal; secondary meta and actions follow', () => {
  const html = barCard(bar(), TUE_5PM);
  const order = ['<h3>', 'class="loc"', 'data-status', 'data-deal', 'class="meta"', 'class="card-acts"'].map(s => idx(html, s));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(html, /class="now" data-status>ends in/);
  assert.match(html, /data-deal>\$5 pints, half-price wings</);
  assert.ok(idx(html, 'Verified HH') > idx(html, 'data-deal'));       // freshness after the deal
});

test('full schedules, seating and food stay off the card', () => {
  const html = barCard(bar({ hh: [win(0b0011111, 960, 1080, 'a'), win(0b1100000, 1260, 1440, 'b')] }), TUE_5PM);
  assert.doesNotMatch(html, /hh-pill|Seating|Large patio, 40|Burgers|class="kv"/);
  assert.match(html, /\+1 more on details/);
  assert.doesNotMatch(barCard(bar(), TUE_5PM), /more on details/);
});

test('price tier is announced once, as the real tier', () => {
  const html = priceMarks(3);
  assert.equal([...html.matchAll(/aria-label=/g)].length, 1);
  assert.match(html, /role="img" aria-label="Venue price 3 of 4"[^>]*><span aria-hidden="true">/);
  assert.equal(priceMarks(0), '');
});

test('actions: directions, details, save, share, report; plain links keep working', () => {
  const html = barCard(bar(), TUE_5PM, { qs: '?view=plan&day=tue&time=1730' });
  assert.match(html, /aria-label="Directions to X Tap"[^>]*href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=X%20Tap%2C%201%20Main%20St/);
  assert.match(html, /data-lat="44.95" data-lng="-93.3" data-q=/);                   // iOS rewrite hook
  assert.match(html, /aria-label="Details for X Tap" data-keep="\/bar\/x-tap" href="\/bar\/x-tap\?view=plan&amp;day=tue&amp;time=1730"/);
  assert.match(html, /data-fav="x-tap" aria-label="Save X Tap" aria-pressed="false"/);
  assert.match(html, /aria-label="Share X Tap"[^>]*href="\/bar\/x-tap#share"/);
  assert.match(html, /aria-label="Report a change for X Tap"[^>]*href="\/bar\/x-tap#report"/);
  assert.doesNotMatch(html, /geolocation|navigator/);
  const bare = barCard(bar(), TUE_5PM, { link: false });
  assert.doesNotMatch(bare, /Details for|Share X|Report a change/);
  assert.match(bare, /Directions to X Tap/);
});

test('planned window leads; no live badge; deal matches the planned slot', () => {
  const s = parseFilters('?view=plan&day=wed&time=1700', { dow: 1 });
  const html = barCard(bar(), TUE_5PM, { state: s });
  assert.match(html, /class="plan" data-status>Wed 5 PM: Mon–Fri 4–6 PM</);
  assert.match(html, /data-deal>\$5 pints/);
  const none = barCard(bar(), TUE_5PM, { state: parseFilters('?view=plan&day=sun&time=1700', { dow: 1 }) });
  assert.match(none, /class="next" data-status>Nothing at Sun 5 PM/);
  assert.match(none, /data-deal hidden>/);
});

test('stale and unverified deals stay labelled; closed and sparse cards do not invent prices', () => {
  const stale = barCard(bar({ check: { state: 'recheck', date: '2026-01-01' } }), TUE_5PM);
  assert.match(stale, /data-check="recheck"/);
  assert.match(stale, /chip recheck">Needs recheck/);
  assert.match(stale, /Deal checked <time datetime="2026-01-01">/);
  const sparse = barCard(bar({ price: null, category: null, patio: 0, address: '', hh: [win(127, 960, 1080, '')] }), TUE_5PM);
  assert.doesNotMatch(sparse, /class="price"|chip cat|patio/);
  assert.match(sparse, /data-deal hidden>/);
  assert.match(sparse, /query=X%20Tap%2C%20Minneapolis%20MN/);                           // no address: city fallback
  const closed = barCard(bar({ closed: 1 }), TUE_5PM);
  assert.match(closed, /Permanently closed/);
  assert.doesNotMatch(closed, /ends in|class="card active/);
});

test('long names wrap whole words and stay escaped', () => {
  const html = barCard(bar({ name: 'The Extraordinarily Long-Named “Brewing” & <Taproom> Company of Northeast' }), TUE_5PM);
  assert.match(html, /<h3><a [^>]*>The Extraordinarily Long-Named “Brewing” &amp; &lt;Taproom&gt; Company of Northeast</);
  const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.card h3\{[^}]*overflow-wrap:break-word/);
  assert.doesNotMatch(css, /\.card h3\{[^}]*(text-overflow|nowrap)/);
});

// ── stylesheet checks: targets, focus, contrast ──────────────────────────────
const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const lum = hex => {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('card actions are 44px with visible focus', () => {
  assert.match(css, /\.card \.act-btn,\.card \.fav\{[^}]*min-width:44px;min-height:44px/);
  assert.match(css, /\.card \.act-btn:focus-visible[^{]*\{outline:3px solid/);
  assert.match(css, /\.card-link:focus-visible::after\{outline:3px/);
});

test('card text on enamel meets 4.5:1', () => {
  const enamel = '#F4E9D8';
  const rules = ['.card .loc', '.card .is-closed', '.card .dist', '.card .price .on', '.card .fav', '.card .chip.unknown', '.card .hh-none', '.card .next'];
  for (const sel of rules) {
    const m = css.match(new RegExp(`^${sel.replaceAll('.', '\\.')}\\{[^}]*?color:(#[0-9A-Fa-f]{6})`, 'm'));
    assert.ok(m, sel);
    assert.ok(ratio(m[1], enamel) >= 4.5, `${sel} ${m[1]} ${ratio(m[1], enamel).toFixed(2)}`);
  }
});
