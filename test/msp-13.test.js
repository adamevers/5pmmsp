// MSP-13: List/Map switch. Pure map geometry, SSR markup, and privacy contracts in the source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  coord, validCoord, project, unproject, fitView, cluster, nearestInDirection, tilesFor, TILE_URL,
} from '../public/map.js';
import { barCard } from '../src/lib/html.js';
import { nowInChicago } from '../src/lib/time.js';
import worker from '../src/worker.js';

const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('missing or bogus coordinates never reach the map', () => {
  for (const v of ['null', '', null, undefined, 'NaN', 'abc']) assert.ok(!validCoord(coord(v), coord(v)), String(v));
  assert.ok(!validCoord(0, 0));
  assert.ok(!validCoord(95, 10));
  assert.ok(validCoord(coord('44.95'), coord('-93.26')));
});

test('project/unproject round-trip at fractional zoom', () => {
  const p = project(44.95, -93.26, 11.4), q = unproject(p.x, p.y, 11.4);
  near(q.lat, 44.95); near(q.lng, -93.26);
});

test('fitView: contains every point, one point and none are handled', () => {
  const pts = [{ lat: 44.9, lng: -93.4 }, { lat: 45.05, lng: -93.0 }, { lat: 44.95, lng: -93.2 }];
  const v = fitView(pts, 390, 400);
  for (const p of pts) {
    const c = project(v.lat, v.lng, v.z), s = project(p.lat, p.lng, v.z);
    assert.ok(Math.abs(s.x - c.x) <= 195 && Math.abs(s.y - c.y) <= 200, 'inside viewport');
  }
  const one = fitView([pts[0]], 390, 400);
  near(one.lat, 44.9, 1e-4); assert.equal(one.z, 15);
  assert.equal(fitView([], 390, 400).z, 11);                                  // empty → Twin Cities
  assert.equal(fitView([pts[0], { ...pts[0] }], 390, 400).z, 15);             // stacked venues
});

test('cluster: close pins merge, far pins stay apart, every pin is kept', () => {
  const a = { slug: 'a', lat: 44.95, lng: -93.2 }, b = { slug: 'b', lat: 44.95, lng: -93.2 }, c = { slug: 'c', lat: 45.1, lng: -93.0 };
  const lo = cluster([a, b, c], 11), hi = cluster([a, b, c], 11);
  assert.equal(lo.length, 2); assert.equal(lo.flatMap(g => g.items).length, 3);
  assert.deepEqual(hi.map(g => g.items.length).sort(), [1, 2]);
  // identical coordinates never separate, even at max zoom
  assert.equal(cluster([a, b], 18).length, 1);
  // distinct venues separate once zoomed in far enough
  const d = { slug: 'd', lat: 44.9502, lng: -93.2002 };
  assert.equal(cluster([a, d], 8).length, 1);
  assert.equal(cluster([a, d], 17).length, 2);
});

test('keyboard: arrow picks the nearest pin in that direction only', () => {
  const cands = [{ id: 'r', x: 100, y: 5 }, { id: 'r2', x: 300, y: 0 }, { id: 'd', x: 3, y: 90 }, { id: 'l', x: -50, y: 0 }];
  const from = { x: 0, y: 0 };
  assert.equal(nearestInDirection(from, cands, 'right').id, 'r');
  assert.equal(nearestInDirection(from, cands, 'down').id, 'd');
  assert.equal(nearestInDirection(from, cands, 'left').id, 'l');
  assert.equal(nearestInDirection(from, cands, 'up'), null);
});

test('tiles: viewport only, OSM host only, no position input', () => {
  const t = tilesFor({ lat: 44.96, lng: -93.2, z: 11.3 }, 390, 400);
  assert.ok(t.length >= 4 && t.length <= 12);
  for (const x of t) assert.match(x.url, /^https:\/\/tile\.openstreetmap\.org\/11\/\d+\/\d+\.png$/);
  assert.equal(TILE_URL(1, 2, 3), 'https://tile.openstreetmap.org/1/2/3.png');
  assert.equal(tilesFor.length, 3);                                           // (view, w, h)
  assert.equal(tilesFor({ lat: 44.96, lng: -93.2, z: 11 }, 390, 400)[0].url, tilesFor({ lat: 44.96, lng: -93.2, z: 11 }, 390, 400)[0].url);
});

test('privacy: map source never feeds position into tiles or requests', () => {
  const src = read('public/map.js'), app = read('public/app.js');
  const hosts = new Set([...src.matchAll(/https?:\/\/([a-z.]+)/g)].map(m => m[1]));
  assert.deepEqual([...hosts].sort(), ['tile.openstreetmap.org', 'www.openstreetmap.org']);
  assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|sendBeacon|geolocation|localStorage/);
  // position is read for the dot only, never for the view or tile math
  assert.equal([...src.matchAll(/= getPosition\(\)/g)].length, 1);
  assert.doesNotMatch(app, /userPos[^;\n]*(fetch|location\.|history\.)/);
  assert.match(app, /import\('\/map\.js/);                                    // loaded on demand
  assert.doesNotMatch(app, /^import .*map\.js/m);
});

test('layout does not load map code or tiles up front', () => {
  const html = barCard({ id: 1, slug: 'x', name: 'X', city: 'minneapolis', lat: 44.9, lng: -93.2, hh: [], hours: [] }, nowInChicago(new Date('2026-12-22T23:00:00Z')));
  assert.doesNotMatch(html, /map\.js|openstreetmap/);
});

// A tiny fake D1: two bars, one with no coordinates.
const bar = (id, slug, name, lat, lng) => ({ id, slug, name, city: 'minneapolis', neighborhood: 'uptown', lat, lng, address: '1 Main St', state: 'MN', zip: '55408',
  price: 2, category: 'dive-bar', food: null, website: null, instagram: null, patio: 0, rooftop: 0, skyway: 0, verified: 0, last_verified: null, notes: null, seating: null,
  hours: JSON.stringify([{ dow_mask: 127, start_min: 660, end_min: 1440 }]) });
const BARS = [bar(1, 'a-tap', 'A Tap', 44.95, -93.3), bar(2, 'b-tap', 'B Tap', null, null)];
const HHS = [{ id: 1, bar_id: 1, dow_mask: 127, start_min: 900, end_min: 1080, deals: '$2 off' }, { id: 2, bar_id: 2, dow_mask: 127, start_min: 900, end_min: 1080, deals: '$3 off' }];
const db = { prepare(sql) {
  const run = () => sql.includes('COUNT(*)') ? { results: [] } : sql.includes('FROM happy_hours') ? { results: HHS } : { results: BARS };
  const mk = () => ({ bind: () => mk(), all: async () => run(), first: async () => run().results[0] || null });
  return mk();
} };
const get = async path => (await worker.fetch(new Request('https://5pmmsp.com' + path), { DB: db, ASSETS: { fetch: async () => new Response('', { status: 404 }) } }, {})).text();

test('listing pages: switch is hidden until JS runs; the full list is still in the HTML', async () => {
  for (const path of ['/', '/minneapolis']) {
    const html = await get(path);
    assert.match(html, /<div class="viewswitch" data-viewswitch role="group" aria-label="Results view" hidden>/);
    assert.match(html, /data-view-btn="list" aria-pressed="true">List</);
    assert.match(html, /data-view-btn="map" aria-pressed="false">Map</);
    assert.match(html, /<section class="mp" data-map aria-label="Map of matching bars" hidden>/);
    assert.match(html, /<noscript>[^]*the list below has every deal, time and directions link/);
    assert.equal([...html.matchAll(/<article class="card/g)].length, 2);       // list parity incl. the bar with no coordinates
    assert.match(html, /data-lat="null"/);                                     // app side treats this as "not on the map"
    assert.doesNotMatch(html, /map\.js|openstreetmap|leaflet/i);
  }
});

test('privacy page explains the map', async () => {
  assert.match(await get('/privacy'), /List \/ Map switch[^]*Street tiles[^]*never to where you\s+are/);
});

test('styles: touch targets, hidden list, focus ring', () => {
  const css = read('public/style.css');
  assert.match(css, /\[data-cards\]\[hidden\][^{]*\{display:none\}/);
  assert.match(css, /\.viewswitch button\{[^}]*min-height:44px/);
  assert.match(css, /\.mp-btn\{[^}]*min-height:44px/);
  assert.match(css, /\.mp-layer button:focus-visible\{outline:3px solid/);
});
