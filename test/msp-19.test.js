// MSP-19: on-device suggestions. Deterministic ranking, cold start, cleared storage,
// permission denial, sparse results, switch, and private-state contracts in the source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  suggest, createStore, cleanPrefs, emptyPrefs, hasPrefs, miles, PREF_KEY, SOON,
} from '../public/suggest.js';
import { suggestionsOn } from '../src/lib/suggest.js';
import worker from '../src/worker.js';

const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const NOW = { dow: 2, minutes: 1020 };                                  // Wed 5 PM
const win = (start, end, deals = '$2 wells') => ({ dow_mask: 127, start_min: start, end_min: end, deals });
const bar = (slug, o = {}) => ({
  slug, name: o.name || slug, windows: [win(960, 1080)], price: 2, category: 'dive-bar', patio: false, rooftop: false,
  check: 'current', lat: 44.95, lng: -93.26, visible: true, ...o,
});
const slugs = r => r.picks.map(p => p.slug);

test('deterministic: same inputs, same order; ties break by name then slug; input order is irrelevant', () => {
  const items = [bar('c', { name: 'Same' }), bar('b', { name: 'Same' }), bar('a', { name: 'Alpha' }), bar('z', { name: 'Zed' })];
  const a = suggest({ items, moment: NOW }), b = suggest({ items: [...items].reverse(), moment: NOW });
  assert.deepEqual(a, b);
  assert.deepEqual(slugs(a), ['a', 'b', 'c', 'z']);
  assert.deepEqual(suggest({ items, moment: NOW }), a);
});

test('live beats soon; soon is ranked by how soon; later-than-SOON and undated windows are omitted', () => {
  const items = [
    bar('live'), bar('soon30', { windows: [win(1050, 1200)] }), bar('soon90', { windows: [win(1110, 1200)] }),
    bar('later', { windows: [win(1020 + SOON + 30, 1400)] }), bar('none', { windows: [] }),
  ];
  const r = suggest({ items, moment: NOW });
  assert.deepEqual(slugs(r), ['live', 'soon30', 'soon90']);
  assert.match(r.picks[0].why[0], /^Happy hour now, ends in 1h 0m$/);
  assert.match(r.picks[1].why[0], /^Starts in 30m$/);
});

test('respects the chosen moment: a planned time changes who is live and how it is worded', () => {
  const items = [bar('early', { windows: [win(600, 720)] }), bar('eve')];
  assert.deepEqual(slugs(suggest({ items, moment: NOW })), ['eve']);
  const r = suggest({ items, moment: { dow: 4, minutes: 660 }, when: 'Fri 11 AM' });
  assert.deepEqual(slugs(r), ['early']);
  assert.equal(r.picks[0].why[0], 'Happy hour at Fri 11 AM');
});

test('omits hidden bars, closures (no windows) and unverifiable deals; labels rechecks', () => {
  const items = [bar('shown'), bar('hidden', { visible: false }), bar('closed', { windows: [] }), bar('unknown', { check: 'unknown' }), bar('recheck', { check: 'recheck' })];
  const r = suggest({ items, moment: NOW });
  assert.deepEqual(slugs(r), ['shown', 'recheck']);
  assert.ok(r.picks[1].why.includes('Deal needs a recheck'));
  assert.ok(r.picks[0].why.includes('Deal checked recently'));
});

test('saved bars: you saved it, same venue type and price tier; saved bar is not compared with itself', () => {
  const items = [bar('s', { category: 'lounge', price: 3 }), bar('lounge2', { category: 'lounge', price: 3 }), bar('dive', { category: 'dive-bar', price: 1 })];
  const r = suggest({ items, saved: new Set(['s']), moment: NOW });
  assert.deepEqual(slugs(r), ['s', 'lounge2', 'dive']);
  assert.deepEqual(r.picks[0].why.filter(w => /saved/.test(w)), ['You saved this bar']);
  assert.ok(r.picks[1].why.includes('Same type as 1 bar you saved'));
  assert.ok(r.picks[1].why.includes('Same price tier as your saved bars'));
  assert.ok(!r.picks[2].why.some(w => /saved/.test(w)));
  assert.equal(r.saved, 1);
});

test('explicit preferences boost and explain; reasons only for what was chosen', () => {
  const items = [bar('plain'), bar('roof', { rooftop: true, category: 'lounge', price: 4 })];
  const prefs = { ...emptyPrefs(), rooftop: true, cat: ['lounge'], price: [4] };
  const r = suggest({ items, prefs, moment: NOW });
  assert.equal(r.picks[0].slug, 'roof');
  assert.deepEqual(r.picks[0].why.slice(2), ['Price tier you chose', 'You chose lounge', 'Rooftop, as you chose']);
  assert.ok(!r.picks[1].why.some(w => /chose/.test(w)));
  assert.equal(r.usedPrefs, true);
});

test('distance: near bars rank higher with a position and say how far; without one, no distance anywhere', () => {
  const items = [bar('far', { name: 'A', lat: 45.1, lng: -93.5 }), bar('near', { name: 'B', lat: 44.951, lng: -93.261 })];
  const pos = { lat: 44.95, lng: -93.26 };
  const r = suggest({ items, pos, moment: NOW });
  assert.equal(r.picks[0].slug, 'near');
  assert.ok(r.picks[0].why.some(w => /^0\.\d mi away$/.test(w)));
  assert.equal(r.usedDistance, true);
  assert.ok(near(miles(pos, { lat: 44.95, lng: -93.26 }), 0));
  const none = suggest({ items, pos: null, moment: NOW });
  assert.deepEqual(slugs(none), ['far', 'near']);                           // name order, nothing distance-based
  assert.ok(none.picks.every(p => !p.why.some(w => /mi away/.test(w))));
});
const near = (a, b) => Math.abs(a - b) < 1e-6;

test('permission denied or garbage position behaves exactly like no position', () => {
  const items = [bar('a'), bar('b', { lat: null, lng: null })];
  const base = suggest({ items, moment: NOW });
  for (const pos of [null, undefined, {}, { lat: NaN, lng: 1 }, { lat: 'x', lng: 'y' }, { lat: 200, lng: 0 }]) {
    assert.deepEqual(suggest({ items, pos, moment: NOW }), base, JSON.stringify(pos));
  }
  assert.equal(base.usedDistance, false);
});

test('cold start: no saves, no prefs, no position → still works, flagged cold, no personal reasons', () => {
  const r = suggest({ items: [bar('a'), bar('b')], moment: NOW });
  assert.equal(r.cold, true);
  assert.equal(r.picks.length, 2);
  assert.ok(r.picks.every(p => p.why.length === 2));                         // timing + freshness only
  assert.equal(suggest({ items: [bar('a')], saved: new Set(['a']), moment: NOW }).cold, false);
});

test('saved slugs that are not on the page do not break or leak into reasons', () => {
  const r = suggest({ items: [bar('a')], saved: new Set(['ghost']), moment: NOW });
  assert.equal(r.saved, 0);
  assert.ok(!r.picks[0].why.some(w => /saved/.test(w)));
});

test('sparse and empty results: fewer than the limit, zero, and the limit itself', () => {
  assert.equal(suggest({ items: [bar('a')], moment: NOW }).picks.length, 1);
  const none = suggest({ items: [], moment: NOW });
  assert.deepEqual([none.picks, none.total], [[], 0]);
  const many = suggest({ items: Array.from({ length: 12 }, (_, i) => bar('b' + String(i).padStart(2, '0'))), moment: NOW });
  assert.equal(many.picks.length, 5); assert.equal(many.total, 12);
});

test('does not infer anything about the visitor: only venue attributes feed the score', () => {
  // Same bars, different saved sets of the same size → the only difference is venue attributes shared.
  const items = [bar('x', { category: 'cocktail-bar' }), bar('y', { category: 'dive-bar' }), bar('z', { category: 'lounge' })];
  const r = suggest({ items, saved: new Set(['x']), moment: NOW });
  const words = r.picks.flatMap(p => p.why).join(' ');
  assert.doesNotMatch(words, /you are|you\'re|people like you|probably|likely|identity|age|gender/i);
});

test('store: round-trips, drops unknown fields, survives cleared and broken storage', () => {
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  const s = createStore(storage);
  assert.deepEqual(s.read(), emptyPrefs());                                   // cleared / first visit
  s.write({ price: [2, 9, '3'], cat: ['lounge', 'x'], patio: true, rooftop: 'yes', email: 'me@x.com' });
  assert.deepEqual(JSON.parse(mem.get(PREF_KEY)), { price: [2], cat: ['lounge'], patio: true, rooftop: false });
  assert.deepEqual(createStore(storage).read().cat, ['lounge']);
  assert.equal(hasPrefs(s.reset()), false);
  assert.equal(mem.has(PREF_KEY), false);                                     // reset removes the key
  mem.set(PREF_KEY, '{not json');
  assert.deepEqual(createStore(storage).read(), emptyPrefs());
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  const b = createStore(broken);
  assert.deepEqual(b.read(), emptyPrefs());
  assert.equal(b.write({ patio: true }).patio, true);                         // kept in memory for this visit
  assert.equal(createStore(null).read().patio, false);
  assert.deepEqual(cleanPrefs('junk'), emptyPrefs());
});

test('privacy: suggestion code has no network, location, URL or share path', () => {
  for (const f of ['public/suggest.js', 'public/suggest-ui.js']) {
    const src = read(f);
    assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|geolocation|history\.|location\.|navigator\.share|document\.cookie|innerHTML|https?:\/\//, f);
  }
  assert.doesNotMatch(read('public/suggest-ui.js'), /localStorage|sessionStorage|indexedDB/);   // storage only through the injected store
  const lib = read('public/suggest.js');
  assert.deepEqual([...lib.matchAll(/storage\.(\w+)/g)].map(m => m[1]).sort(), ['getItem', 'removeItem', 'setItem']);
  const app = read('public/app.js');
  assert.doesNotMatch(app, /suggest[^\n]*(fetch|sendBeacon|location\.|history\.|searchParams)/i);
  assert.match(app, /import\('\.\/suggest-ui\.js'\)/);                       // loaded on demand
  assert.doesNotMatch(app, /^import .*suggest/m);
  // The position handed to the UI is a getter over app.js's closure variable, never copied to storage.
  assert.doesNotMatch(lib, /setItem\([^)]*(pos|lat|lng)/);
});

// ---- the switch ----
const bars = [{ id: 1, slug: 'a-tap', name: 'A Tap', city: 'minneapolis', neighborhood: 'uptown', lat: 44.95, lng: -93.3, address: '1 Main St', state: 'MN', zip: '55408',
  price: 2, category: 'dive-bar', food: null, website: null, instagram: null, patio: 0, rooftop: 0, skyway: 0, verified: 0, last_verified: null, notes: null, seating: null,
  hours: JSON.stringify([{ dow_mask: 127, start_min: 660, end_min: 1440 }]) }];
const hhs = [{ id: 1, bar_id: 1, dow_mask: 127, start_min: 900, end_min: 1080, deals: '$2 off' }];
const db = { prepare(sql) {
  const run = () => sql.includes('COUNT(*)') ? { results: [] } : sql.includes('FROM happy_hours') ? { results: hhs } : { results: bars };
  const mk = () => ({ bind: () => mk(), all: async () => run(), first: async () => run().results[0] || null });
  return mk();
} };
const get = async (path, flag) => (await worker.fetch(new Request('https://5pmmsp.com' + path),
  { DB: db, ...(flag === undefined ? {} : { SUGGESTIONS: flag }), ASSETS: { fetch: async () => new Response('', { status: 404 }) } }, {})).text();

test('switch: off unless SUGGESTIONS=on; off leaves no markup, no module reference', async () => {
  assert.equal(suggestionsOn({}), false); assert.equal(suggestionsOn({ SUGGESTIONS: 'true' }), false); assert.equal(suggestionsOn({ SUGGESTIONS: 'on' }), true);
  for (const path of ['/', '/minneapolis', '/friday']) {
    for (const flag of [undefined, 'off', '1']) {
      const html = await get(path, flag);
      assert.doesNotMatch(html, /data-suggest|sg-panel|For you|suggest/i, `${path} ${flag}`);
    }
    const on = await get(path, 'on');
    assert.match(on, /<button type="button" class="sg-btn" data-suggest-btn aria-expanded="false" aria-controls="sg-panel" hidden>/);
    assert.match(on, /<section class="sg" id="sg-panel" data-suggest aria-labelledby="sg-h" hidden>/);
  }
});

test('switch on: browsing, roulette, saved and Near me markup are unchanged and need no account or permission', async () => {
  const off = await get('/'), on = await get('/', 'on');
  for (const piece of ['data-roulette', 'data-f-saved', 'data-nearme', 'data-viewswitch', 'data-fav="a-tap"', '<article class="card']) {
    assert.ok(off.includes(piece) && on.includes(piece), piece);
  }
  assert.equal([...on.matchAll(/<article class="card/g)].length, 1);
  assert.doesNotMatch(on, /suggest\.js|suggest-ui/);                          // no script until the button is used
  assert.doesNotMatch(on, /name="(email|lat|lng)"[^>]*suggest/i);
});

test('privacy page mentions suggestions only when the feature is on', async () => {
  const withFlag = await (await worker.fetch(new Request('https://5pmmsp.com/privacy'), { DB: db, SUGGESTIONS: 'on' }, {})).text();
  const without = await get('/privacy');
  assert.match(withFlag, /"For you" panel[^]*never added to a link or sent to us/);
  assert.doesNotMatch(without, /For you/);
});

test('styles: touch targets and focus rings', () => {
  const css = read('public/style.css');
  assert.match(css, /\.sg-btn\{[^}]*min-height:44px/);
  assert.match(css, /\.sg-reset\{[^}]*min-height:44px/);
  assert.match(css, /\.sg-btn:focus-visible[^{]*\{outline:3px solid/);
});

// ---- the panel, against a minimal DOM stub (no browser or jsdom in this repo) ----
class Node_ {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.kids = []; this.on = {}; this.checked = false; this.disabled = false; this.className = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  append(...k) { this.kids.push(...k.map(x => typeof x === 'string' ? { text: x } : x)); }
  replaceChildren(...k) { this.kids = []; this.append(...k); }
  addEventListener(t, f) { this.on[t] = f; }
  contains() { return false; }
  get text() { return this.kids.map(k => k.text ?? k.text_).join(''); }
  get text_() { return this.kids.map(k => k.text ?? k.text_).join(''); }
  find(pred, out = []) { for (const k of this.kids) if (k.tag) { if (pred(k)) out.push(k); k.find(pred, out); } return out; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
}
test('panel: cold start, choosing, reset, denial wording, text only', async () => {
  globalThis.document = { createElement: t => new Node_(t), activeElement: null };
  const { mount } = await import('../public/suggest-ui.js');
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  let geo = 'idle';
  const items = [bar('a', { name: '<b>Evil</b>', category: 'lounge' }), bar('b', { visible: false })];
  const root = new Node_('section');
  const api = mount({ root, storage, items: () => items, saved: () => new Set(), geo: () => geo, pos: () => null, moment: () => NOW, when: () => 'now', href: s => `/bar/${s}` });
  const txt = () => root.text_, find = p => root.find(p);
  assert.match(txt(), /Nothing is sent, shared or put in a link/);
  assert.match(txt(), /Nothing to go on yet/);
  assert.match(txt(), /Tap Near me to add distance/);
  assert.deepEqual(find(n => n.className === 'sg-name').map(n => n.attrs.href), ['/bar/a']);   // hidden bar not offered
  assert.equal(find(n => n.className === 'sg-name')[0].text_, '<b>Evil</b>');                  // shown as text, never parsed
  const reset = () => find(n => n.className === 'sg-reset')[0];
  assert.equal(reset().disabled, true);
  const boxes = find(n => n.tag === 'input'); assert.equal(boxes.length, 10);
  boxes[7].checked = true; boxes[7].on.change();
  assert.deepEqual(JSON.parse(mem.get(PREF_KEY)).cat, ['lounge']);
  assert.match(txt(), /You chose lounge/);
  assert.equal(reset().disabled, false);
  reset().on.click();
  assert.equal(mem.has(PREF_KEY), false);
  assert.doesNotMatch(txt(), /You chose/);
  geo = 'denied'; api.refresh();
  assert.match(txt(), /Location is off, so distance isn't used\. Everything else works\./);
  items.forEach(i => { i.windows = []; }); api.refresh();
  assert.match(txt(), /Nothing fits right now/);
  assert.match(txt(), /loosening a filter/);
  delete globalThis.document;
});
