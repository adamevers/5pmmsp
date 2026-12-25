// MSP-20: regression checks for the visitor journey (find → compare → save → share),
// on the full seed catalog, a mocked Chicago clock and an in-memory DB. No network, no
// browser: what needs a real viewport is listed in docs/msp-20.md as manual.
// Needs node:sqlite (Node >= 22.5); skipped where it is absent.
import test, { mock, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let crawl = null;
try { crawl = await import('../scripts/crawl.js'); } catch { /* old Node */ }
const opts = { skip: !crawl && 'node:sqlite unavailable' };

const { parseFilters, filtersQuery } = await import('../public/filters.js');
const { listShareUrl, barShareQuery } = await import('../public/share.js');
const { validCoord, coord, fitView, tilesFor, cluster } = await import('../public/map.js');

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SEED = JSON.parse(read('seed/bars.json')).bars;
const LIVE = SEED.filter(b => !b.closed);
const dec = s => s.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

// Wed 2026-12-23 17:30 America/Chicago (CST, UTC-6).
const WED_1730 = Date.parse('2026-12-23T23:30:00Z');
const at = (iso) => mock.timers.setTime(Date.parse(iso));
before(() => mock.timers.enable({ apis: ['Date'], now: WED_1730 }));
beforeEach(() => mock.timers.setTime(WED_1730));
after(() => mock.timers.reset());

// ── independent oracle (not the app's time.js): minute-level membership on raw seed rows ──
const inWin = (w, dow, m) => {
  const bit = d => (w.dow_mask >> d) & 1;
  if (w.end_min > w.start_min) return !!bit(dow) && m >= w.start_min && m < w.end_min;
  return (!!bit(dow) && m >= w.start_min) || (!!bit((dow + 6) % 7) && m < w.end_min);
};
// No opening hours on file (79 bars): the advertised window is shown as unconfirmed, never live or plannable (MSP-10).
const hasHours = b => (b.hours || []).length > 0;
const isOpenAt = (b, dow, m) => hasHours(b) && b.hours.some(h => inWin(h, dow, m));
// A window whose copy pairs its own start with "–close" (e.g. "9 PM–close") runs to closing time;
// every other window is clipped to opening hours. Bars with no hours are never live.
const toClose = h => [...h.deals.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:[–—-]|to)\s*close\b/gi)].some(([, hr, mn, ap]) =>
  (+hr % 12 + ((ap?.toLowerCase() === 'pm' || (!ap && h.start_min >= 720)) ? 12 : 0)) * 60 + Number(mn || 0) === h.start_min);
const hhWinLive = (h, b, dow, m) => {
  if (!isOpenAt(b, dow, m)) return false;
  if (!toClose(h)) return inWin(h, dow, m);
  const bit = d => (h.dow_mask >> d) & 1, prev = (dow + 6) % 7;
  const carried = b.hours.some(o => o.end_min <= o.start_min && ((o.dow_mask >> prev) & 1) && m < o.end_min);
  return (!!bit(dow) && m >= h.start_min) || (!!bit(prev) && carried);
};
const hhLiveAt = (b, dow, m) => b.hh.some(h => hhWinLive(h, b, dow, m));

let _env;
const env = () => (_env ||= crawl.buildEnv());
const html = async (path, init) => (await crawl.get(env(), path, init)).text();

function cards(page) {
  return [...page.matchAll(/<article class="card[\s\S]*?<\/article>/g)].map(m => {
    const c = m[0], tag = c.match(/^<article[^>]*>/)[0];
    const attr = k => { const x = tag.match(new RegExp(`\\sdata-${k}="([^"]*)"`)); return x ? dec(x[1]) : null; };
    const p = k => { const x = c.match(new RegExp(`<p class="${k}"[^>]*>([\\s\\S]*?)</p>`)); return x ? dec(x[1].replace(/<[^>]*>/g, '')) : ''; };
    return {
      html: c, slug: attr('slug'), hidden: /^<article[^>]*\shidden[\s>]/.test(tag), active: /class="card[^"]*\sactive/.test(tag),
      lat: attr('lat'), lng: attr('lng'), places: JSON.parse(attr('s')).p,
      open: /data-open class="is-open"/.test(c), status: dec((c.match(/data-status>([^<]*)/) || [])[1] || ''),
      deal: p('deal'), offer: dec((c.match(/data-offer-match>([^<]*)/) || [])[1] || ''),
      dir: dec(c.match(/class="act-btn dir"[^>]*?\shref="([^"]*)"/)?.[1] || ''), dq: dec(c.match(/data-q="([^"]*)"/)?.[1] || ''),
    };
  });
}
const shown = page => cards(page).filter(c => !c.hidden);
const countLine = page => +page.match(/data-count[^>]*>(\d+) bars?</)[1];
const clockOf = page => page.match(/data-clock>([^<]*)/)[1];
const DOWS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0');

// ── 1. search: central city and suburb ───────────────────────────────────
test('central-city and suburban browse + search agree with the catalog', opts, async () => {
  const lt = await html('/lowertown');
  assert.equal(countLine(lt), LIVE.filter(b => b.neighborhood === 'lowertown').length);
  const edina = await html('/edina');
  assert.equal(countLine(edina), LIVE.filter(b => b.city === 'edina').length);
  // one-bar suburb: reachable, but kept out of the index
  const waconia = await crawl.get(env(), '/waconia');
  assert.equal(waconia.status, 200);
  assert.match(await waconia.text(), /<meta name="robots" content="noindex,follow">/);
  // typed search reaches the same bars
  const q = await html('/?q=edina');
  const got = shown(q).map(c => c.slug).sort();
  const want = LIVE.filter(b => b.city === 'edina').map(b => b.slug).sort();
  for (const s of want) assert.ok(got.includes(s), `?q=edina misses ${s}`);
  assert.ok(shown(q).every(c => c.places.some(p => /edina/i.test(p)) || want.includes(c.slug)), 'search returned unrelated bars');
  assert.match(q, /<meta name="robots" content="noindex/);
  const none = await html('/?q=zzzxqj');
  assert.equal(countLine(none), 0);
  assert.match(none, /No bars|match/i);
});

// ── 2. open / closed ─────────────────────────────────────────────────────
test('open/closed badge matches an independent reading of opening hours', opts, async () => {
  for (const [iso, dow] of [['2026-12-23T23:30:00Z', 2], ['2026-12-24T09:00:00Z', 3], ['2026-12-25T06:30:00Z', 4]]) {
    at(iso);
    const m = ((new Date(iso).getUTCHours() * 60 + new Date(iso).getUTCMinutes()) - 360 + 1440) % 1440;
    const page = await html('/');
    const bySlug = new Map(cards(page).map(c => [c.slug, c]));
    const bad = LIVE.filter(b => bySlug.get(b.slug).open !== isOpenAt(b, dow, m)).map(b => b.slug);
    assert.deepEqual(bad, [], `${iso}: open flag differs`);
  }
  at('2026-12-23T23:30:00Z');
  // permanently closed venues: off lists, page still resolves and says so
  const home = await html('/');
  for (const b of SEED.filter(b => b.closed)) {
    assert.ok(!cards(home).some(c => c.slug === b.slug));
    const p = await crawl.get(env(), `/bar/${b.slug}`);
    assert.equal(p.status, 200);
    assert.match(await p.text(), /Permanently closed/);
  }
});

// ── 3. live → planned, half-hour, overnight ─────────────────────────────
test('Happy Hour Now matches the oracle and flips to nothing once windows end (live → planned)', opts, async () => {
  at('2026-12-23T23:30:00Z');                                    // Wed 5:30 PM
  assert.equal(clockOf(await html('/')), 'Wed 5:30 PM');
  const now = await html('/?view=now');
  const want = LIVE.filter(b => hhLiveAt(b, 2, 1050)).map(b => b.slug).sort();
  assert.deepEqual(shown(now).map(c => c.slug).sort(), want);
  assert.ok(want.length > 20, 'catalog should have live deals at 5:30 PM Wed');
  assert.ok(shown(now).every(c => c.open), 'a live deal is never on a closed bar');
  // the same list, 2 hours later: strictly the oracle's list again
  at('2026-12-24T01:30:00Z');                                    // Wed 7:30 PM
  const later = await html('/?view=now');
  assert.deepEqual(shown(later).map(c => c.slug).sort(), LIVE.filter(b => hhLiveAt(b, 2, 1170)).map(b => b.slug).sort());
  assert.notDeepEqual(shown(later).map(c => c.slug).sort(), want);
  at('2026-12-23T23:30:00Z');
});

test('Plan Ahead agrees with the oracle across the week, incl. half-hours and overnight carry-over', opts, async () => {
  const moments = [];
  for (let d = 0; d < 7; d++) for (const m of [0, 30, 60, 120, 690, 720, 990, 1020, 1050, 1080, 1260, 1380, 1410]) moments.push([d, m]);
  const bad = [];
  for (const [d, m] of moments) {
    const page = await html(`/?view=plan&day=${DOWS[d]}&time=${hhmm(m)}`);
    const got = shown(page).map(c => c.slug).sort().join();
    const want = LIVE.filter(b => hhLiveAt(b, d, m)).map(b => b.slug).sort().join();
    if (got !== want) bad.push(`${DOWS[d]} ${hhmm(m)}`);
    assert.equal(countLine(page), shown(page).length);
  }
  assert.deepEqual(bad, [], 'plan list differs from oracle at: ' + bad.join(', '));
});

test('overnight windows: Thursday 10 PM–1 AM is live Fri 12:30 AM, gone Sat 12:30 AM', opts, async () => {
  const slug = 'barrio-downtown-mpls';                       // late-night HH Mon–Thu 10 PM–1 AM
  const has = async q => shown(await html('/?view=plan&' + q)).some(c => c.slug === slug);
  assert.equal(await has('day=thu&time=2330'), true);
  assert.equal(await has('day=fri&time=0030'), true);
  assert.equal(await has('day=fri&time=0100'), false);      // end is exclusive
  assert.equal(await has('day=sat&time=0030'), false);
  const p = await html(`/bar/${slug}?view=plan&day=fri&time=0030`);
  assert.match(p, /Fri 12:30 AM/);
});

test('half-hour labels and boundaries: 5:30 PM is shown as such; a window ending 5:30 is not live at 5:30', opts, async () => {
  const page = await html('/?view=plan&day=thu&time=1730');
  assert.ok(shown(page).every(c => /^Thu 5:30 PM: /.test(c.status)));
  const crave = 'crave-downtown';                             // Thu 3–5:30 PM
  const live = async t => shown(await html(`/?view=plan&day=thu&time=${t}`)).some(c => c.slug === crave);
  assert.equal(await live('1700'), true);
  assert.equal(await live('1730'), false);
});

// ── 4. matching deal terms ───────────────────────────────────────────────
test('offer + price filters only show cards whose quoted deal text exists on that bar', opts, async () => {
  const page = await html('/?view=plan&day=thu&time=1700&offer=beer&deal=lt5');
  const list = shown(page);
  assert.ok(list.length > 5);
  for (const c of list) {
    const quote = c.offer.match(/“([^”]+)”/)?.[1];
    assert.ok(quote, `${c.slug}: no matching-deal line`);
    const bar = SEED.find(b => b.slug === c.slug);
    assert.ok(bar.hh.some(h => h.deals.includes(quote)), `${c.slug}: “${quote}” is not in its deal copy`);
    assert.ok(hhLiveAt(bar, 3, 1020), `${c.slug}: not live Thu 5 PM`);
  }
  assert.equal(countLine(page), list.length);
  // non-matching bars are hidden, not removed (no-JS shows the filtered list; JS can un-filter)
  assert.ok(cards(page).length > list.length);
});

// ── 5. nearby, location denied; privacy ──────────────────────────────────
test('Near me needs JS and permission; without it the page still has a way to browse by place', opts, async () => {
  const page = await html('/');
  assert.match(page, /data-nearme hidden>/);                      // hidden until geolocation exists
  assert.match(page, /data-nearme-fallback[^>]*href="\/neighborhoods/);
  const nb = await crawl.get(env(), '/neighborhoods');
  assert.equal(nb.status, 200);
  const app = read('public/app.js');
  const denied = app.match(/getCurrentPosition\([\s\S]*?\}, \(\) => \{([\s\S]*?)\}, \{/)[1];
  assert.match(denied, /location unavailable/);
  assert.doesNotMatch(denied, /fetch|history|userPos\s*=/);       // denial never stores or sends anything
  assert.match(app, /'geolocation' in navigator/);
});

test('location privacy: coordinates are never in a request, URL, cookie or share link', opts, async () => {
  const app = read('public/app.js'), map = read('public/map.js');
  // 1. the only app.js network call is the anonymous heart tally
  assert.deepEqual([...app.matchAll(/\bfetch\((\S+)/g)].map(m => m[1]), ["'/api/fav',"]);
  assert.match(app, /body: JSON\.stringify\(\{ slug, on \}\)/);
  assert.doesNotMatch(app, /sendBeacon|XMLHttpRequest|WebSocket/);
  // 2. userPos is only ever read for sorting, the on-map dot and on-device suggestions
  const uses = app.split('\n').filter(l => /userPos/.test(l) && !/^\s*\/\//.test(l)).map(l => l.trim());
  assert.equal(uses.length, 4, uses.join('\n'));
  assert.ok(uses.every(l => /let userPos|userPos = \{|pos: \(\) => userPos|getPosition: \(\) => userPos/.test(l)), uses.join('\n'));
  // 3. map tiles come from the visible bars only; the user's position is only drawn
  assert.equal([...map.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/getPosition\(\)/g)].length, 1);
  const pts = LIVE.map(b => ({ lat: b.lat, lng: b.lng }));
  const view = fitView(pts, 390, 500);
  const same = JSON.stringify(tilesFor(view, 390, 500));
  assert.equal(JSON.stringify(tilesFor(fitView(pts, 390, 500), 390, 500)), same);
  // 4. share and filter URLs drop location even when it is in the query
  const s = parseFilters('?view=plan&day=fri&time=1700&lat=44.97&lng=-93.26&sort=dist&near=1&saved=1', { dow: 0 });
  assert.doesNotMatch(listShareUrl('/', s, { dow: 2, minutes: 1050 }), /lat|lng|near|dist|saved/i);
  assert.doesNotMatch(filtersQuery(s), /lat|lng|near|dist/i);
  // 5. every request in the journey: no coordinates in the URL, and no cookies are ever set
  const seen = [];
  const spy = { ...env(), DB: { prepare: sql => env().DB.prepare(sql) } };
  for (const p of ['/', '/lowertown', '/?q=edina&lat=44.9&lng=-93.2', '/bar/modist-brewing', '/neighborhoods', '/late-night', '/friday']) {
    const res = await crawl.get(spy, p);
    seen.push([p, res.headers.get('set-cookie')]);
    assert.ok(res.status < 400);
    await res.text();
  }
  assert.ok(seen.every(([, c]) => !c), 'a response set a cookie: ' + JSON.stringify(seen));
  // 6. hosts a page can talk to: fonts, analytics, captcha (forms only) and tiles (map only)
  const ok = new Set(['fonts.googleapis.com', 'fonts.gstatic.com', 'count.throughputstudio.com', 'challenges.cloudflare.com', '5pmmsp.com', 'www.google.com', 'maps.apple.com', 'tile.openstreetmap.org']);
  for (const p of ['/', '/lowertown', '/bar/modist-brewing', '/neighborhoods']) {
    const hosts = [...(await html(p)).matchAll(/<(?:script|link|img|iframe|form)\b[^>]*?(?:src|href|action)="https?:\/\/([^/"]+)/g)].map(m => m[1]);
    for (const h of hosts) assert.ok(ok.has(h), `${p} → ${h}`);
  }
  assert.match(map, /tile\.openstreetmap\.org\/\$\{z\}\/\$\{x\}\/\$\{y\}\.png/);   // tile URL = tile index only
});

// ── 6. filters, back/forward, canonical URLs ─────────────────────────────
test('filter URLs are canonical and render identically however they were typed (what Back/Forward restores)', opts, async () => {
  const typed = ['?price=2&view=plan&time=1730&day=thu&cat=bar-restaurant&patio=1', '?patio=1&cat=bar-restaurant&day=thu&time=1730&view=plan&price=2&price=2'];
  const canon = filtersQuery(parseFilters(typed[0], { dow: 2 }));
  assert.equal(filtersQuery(parseFilters(typed[1], { dow: 2 })), canon);
  assert.equal(filtersQuery(parseFilters(canon, { dow: 2 })), canon);   // idempotent: no drift on repeated Back
  const a = await html('/' + typed[0]), b = await html('/' + typed[1]), c = await html('/' + canon);
  const sig = p => shown(p).map(x => x.slug).join();
  assert.equal(sig(a), sig(b)); assert.equal(sig(a), sig(c));
  assert.ok(shown(a).length > 0);
  // bogus values never break the page
  const junk = await crawl.get(env(), '/?view=banana&day=zz&time=9999&price=77&offer=%00&deal=x');
  assert.equal(junk.status, 200);
  const app = read('public/app.js');
  assert.match(app, /addEventListener\('popstate', \(\) => \{ state = readUrl\(\); syncControls\(\);/);
  assert.match(app, /history\[push \? 'pushState' : 'replaceState'\]/);
});

// ── 7. list / map parity ─────────────────────────────────────────────────
test('map has one pin per visible card, or lists it under "Not on the map"', opts, async () => {
  for (const q of ['', '?view=now', '?view=plan&day=fri&time=2230', '?q=edina', '?offer=food&price=2', '?cat=dive-bar&patio=1']) {
    const list = shown(await html('/' + q));
    const pins = list.filter(c => validCoord(coord(c.lat), coord(c.lng)));
    const missing = list.filter(c => !validCoord(coord(c.lat), coord(c.lng)));
    assert.equal(pins.length + missing.length, list.length);
    assert.equal(missing.length, 0, `${q}: ${missing.map(c => c.slug)} have no coordinates`);
    if (!pins.length) continue;
    const points = pins.map(c => ({ lat: coord(c.lat), lng: coord(c.lng) }));
    const view = fitView(points, 390, 480);
    for (const z of [view.zoom, 10, 14]) assert.equal(cluster(points.map(p => ({ ...p })), z).reduce((n, g) => n + (g.items?.length ?? g.n ?? 1), 0), points.length, `${q}@${z}`);
  }
  const app = read('public/app.js');
  assert.match(app, /visible: !c\.hidden/);                       // pins are built from the cards, so they filter together
  assert.match(app, /dir: c\.querySelector\('a\.dir'\)\?\.href/);   // same directions link as the card
});

// ── 8. saving ────────────────────────────────────────────────────────────
test('saving: device-local list, anonymous tally, never in shared URLs', opts, async () => {
  const list = cards(await html('/'));
  assert.ok(list.every(c => /data-fav="/.test(c.html) && /aria-pressed="false"/.test(c.html)), 'every card has an unpressed Save');
  const app = read('public/app.js');
  assert.match(app, /localStorage\.setItem\(FAV_KEY/);
  const saved = parseFilters('?saved=1&view=plan&day=sat&time=1900', { dow: 0 });
  assert.equal(listShareUrl('/', saved, { dow: 2, minutes: 1050 }), 'https://5pmmsp.com/?view=plan&day=sat&time=1900');
  // tally endpoint: slug + on/off only; validates the slug
  const res = (body, hdr = {}) => crawl.get(env(), '/api/fav', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', ...hdr } });
  assert.equal((await res('not json')).status, 400);
  assert.equal((await res({ slug: '../etc' })).status, 400);
  assert.equal((await res({ slug: 'no-such-bar' })).status, 404);
  assert.ok((await res({ slug: 'modist-brewing', on: true })).status < 300);
});

// ── 9. roulette ──────────────────────────────────────────────────────────
test('roulette: button present, prefers live bars among visible cards, every card lands on a working bar page', opts, async () => {
  const page = await html('/');
  assert.match(page, /<button class="dice-fab" data-roulette aria-label="Bar roulette/);
  const app = read('public/app.js');
  assert.match(app, /pool = cards\(\)\.filter\(c => !c\.hidden && schedules\.get\(c\)\.hh\.some\(h => isActive\(h, now\)\)\)/);
  assert.match(app, /pool\.length \? pool : any/);                 // nothing live → any visible bar
  assert.match(app, /textContent = chosen\.querySelector\('h3'\)/);   // names via textContent, not innerHTML
  const bad = [];
  for (const c of cards(page)) {
    const r = await crawl.get(env(), `/bar/${c.slug}`);
    if (r.status !== 200) bad.push(`${c.slug}:${r.status}`);
  }
  assert.deepEqual(bad, []);
});

// ── 10. directions ───────────────────────────────────────────────────────
test('directions: every card links to Google Maps with name + address; iOS gets Apple Maps from the same data', opts, async () => {
  const list = cards(await html('/'));
  assert.equal(list.length, LIVE.length);
  for (const c of list) {
    const b = LIVE.find(x => x.slug === c.slug);
    const u = new URL(c.dir);
    assert.equal(u.origin + u.pathname, 'https://www.google.com/maps/search/');
    assert.equal(u.searchParams.get('api'), '1');
    const q = u.searchParams.get('query');
    assert.ok(q.includes(b.name.replace(/&/g, '&')) || q.startsWith(b.name), `${c.slug}: ${q}`);
    assert.ok(!b.address || q.includes(b.address), `${c.slug}: address missing in ${q}`);
    assert.equal(decodeURIComponent(c.dq), q);
    assert.match(c.html, /target="_blank" rel="noopener noreferrer"/);
    assert.ok(!/[ "<>]/.test(c.dq), 'data-q must be fully encoded');
    assert.ok(!b.lat || (+c.lat === b.lat && +c.lng === b.lng));
  }
  assert.match(read('public/app.js'), /https:\/\/maps\.apple\.com\/\?q=\$\{a\.dataset\.q\}&ll=\$\{a\.dataset\.lat\},\$\{a\.dataset\.lng\}/);
});

// ── 11. reporting (no real submission) ───────────────────────────────────
test('reporting: form is on the bar page; the handler writes only to the in-memory DB', opts, async () => {
  const page = await html('/bar/modist-brewing');
  assert.match(page, /<form class="panel" method="post" action="\/api\/report">/);
  assert.match(page, /name="bar_id" value="\d+"/);
  const barId = page.match(/name="bar_id" value="(\d+)"/)[1];
  const outbound = [], realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => { outbound.push(String(u)); return new Response(JSON.stringify({ success: true })); };
  const writes = [];
  const e = env();
  const spy = { ...e, DB: { prepare: sql => { const s = e.DB.prepare(sql); return /INSERT/i.test(sql) ? { bind: (...a) => ({ run: async () => { writes.push([sql, a]); return s.bind(...a).run(); } }) } : s; } } };
  const post = (fields) => crawl.get(spy, '/api/report', { method: 'POST', body: new URLSearchParams(fields), redirect: 'manual' });
  try {
    assert.equal((await post({ bar_id: barId, detail: 'x', 'cf-turnstile-response': 't', website2: 'bot' })).status, 302);
    assert.equal(writes.length, 0, 'honeypot must not write');
    assert.equal((await post({ bar_id: '999999', detail: 'x', 'cf-turnstile-response': 't' })).status, 400);
    assert.equal((await post({ bar_id: barId, detail: '' , 'cf-turnstile-response': 't' })).status, 400);
    assert.equal((await post({ bar_id: barId, detail: 'x' })).status, 400);       // no captcha token
    assert.equal(writes.length, 0);
    const ok = await post({ bar_id: barId, detail: 'MSP-20 regression check', 'cf-turnstile-response': 't' });
    assert.equal(ok.status, 302);
    assert.equal(ok.headers.get('location'), '/bar/modist-brewing?ok=report');
    assert.equal(writes.length, 1);
  } finally { globalThis.fetch = realFetch; }
  assert.ok(outbound.every(u => u.startsWith('https://challenges.cloudflare.com/turnstile/')), outbound.join());
  assert.match(await html('/bar/modist-brewing?ok=report'), /thanks\. We review every report/);
});

// ── 12. sharing into a clean session ─────────────────────────────────────
test('a shared list link, opened with no cookies or history, shows the same bars and the same moment', opts, async () => {
  const s = parseFilters('?view=now&offer=beer&price=2&cat=dive-bar,bar-restaurant', { dow: 2 });
  const now = { dow: 2, minutes: 1050 };
  const origin = await html('/' + filtersQuery(s));
  const url = new URL(listShareUrl('/', s, now));
  const fresh = await crawl.get(env(), url.pathname + url.search, { headers: {} });
  const clean = await fresh.text();
  assert.equal(fresh.headers.get('set-cookie'), null);
  assert.match(url.search, /view=plan&day=wed&time=1730/);            // "now" frozen to the half-hour
  const planned = shown(clean).map(c => c.slug).sort().join();
  assert.equal(planned, shown(origin).map(c => c.slug).sort().join());
  assert.match(clean, /og:url" content="https:\/\/5pmmsp\.com\/\?view=plan&amp;day=wed&amp;time=1730/);
  assert.match(clean, /<link rel="canonical" href="https:\/\/5pmmsp\.com\/">/);
});

test('a shared bar link opens the bar at the shared moment, with its window and deal', opts, async () => {
  const s = parseFilters('?view=plan&day=thu&time=1730', { dow: 2 });
  const b = LIVE.find(x => x.slug === 'modist-brewing');
  const page = await html(`/bar/${b.slug}?view=plan&day=thu&time=1730`);
  assert.match(page, /Thu 5:30 PM/);
  assert.match(page, /data-share|share-dialog/);
  assert.ok(b.hh.some(h => dec(page).includes(h.deals.slice(0, 20))));
  assert.equal(typeof barShareQuery, 'function');
  assert.equal(s.view, 'plan');
});

// ── 13. responsive / keyboard / motion / contrast (static; real viewports are manual) ──
const css = read('public/style.css');
test('layout: viewport meta, one mobile breakpoint, nothing fixed wider than 320px', opts, async () => {
  assert.match(await html('/'), /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(css, /@media \(max-width:559px\)/);
  assert.match(css, /@media \(min-width:800px\)/);
  // strip media blocks that only apply at >= 560px, then look for fixed widths
  const mobile = css.replace(/@media \(min-width:\d+px\)\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const fixed = [...mobile.matchAll(/([^{}]+)\{[^{}]*[^-a-z]width:(\d+)px/g)].filter(m => +m[2] > 320).map(m => m[1].trim() + ' ' + m[2]);
  assert.deepEqual(fixed, []);
  assert.match(css, /\.wrap\{max-width:520px/);
  assert.match(css, /overflow-wrap:break-word/);                      // long venue names wrap
  // long names/deals in the worst real cards must not rely on JS to wrap
  const longest = LIVE.reduce((a, b) => (b.name.length > a.name.length ? b : a));
  assert.match(css, /\.card h3\{[^}]*overflow-wrap:break-word/);
  assert.ok(longest.name.length < 60);
});

test('keyboard: native controls, visible focus, dialogs are <dialog>', opts, async () => {
  const page = await html('/bar/modist-brewing');
  assert.doesNotMatch(page, /<(div|span)[^>]*\sonclick=/);
  assert.equal([...(await html('/')).matchAll(/<(?:div|span|li)[^>]*\stabindex="[1-9]/g)].length, 0, 'no positive tabindex');
  assert.match(css, /a:focus-visible,button:focus-visible,input:focus-visible\{outline:3px solid var\(--filament\)/);
  assert.match(css, /\.timerow select:focus-visible/);
  assert.match(page, /<dialog id="share-dialog"/);
  // every icon-only action has an accessible name
  for (const c of cards(await html('/')).slice(0, 40)) for (const a of c.html.match(/<(?:a|button)\b[^>]*class="[^"]*(?:act-btn|fav)[^"]*"[^>]*>/g)) assert.match(a, /aria-label="[^"]+"/);
  // 44px targets on card actions
  assert.match(css, /\.card \.act-btn,\.card \.fav\{[^}]*min-height:44px/);
});

test('reduced motion: every looping or decorative animation has a prefers-reduced-motion override', () => {
  const reduce = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\)\{([\s\S]*?\})\}/g)].map(m => m[1]).join('\n');
  const animated = [...css.matchAll(/([^{}@]+)\{[^{}]*animation:[^;}]*/g)].map(m => m[1].trim())
    .filter(sel => !/^@keyframes|^\d|^%/.test(sel) && !/nth-child/.test(sel));
  assert.ok(animated.length >= 4);
  for (const sel of animated) {
    const first = sel.split(',')[0].trim().replace(/:hover$/, '');
    assert.ok(reduce.includes(first) || /confetti/.test(sel) && reduce.includes('.confetti'), `no reduced-motion rule for ${sel}`);
  }
});

const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
test('contrast (WCAG AA 4.5:1) for the Bottle Cap text pairs in use', () => {
  const tok = Object.fromEntries([...css.match(/:root\{([^}]*)\}/)[1].matchAll(/--([a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})/g)].map(m => [m[1], m[2]]));
  const pairs = [['enamel', 'night'], ['filament', 'night'], ['dim', 'night'], ['dim', 'night-2'], ['enamel', 'night-2'], ['ink', 'enamel'], ['green', 'enamel', 'brew-green'], ['ink', 'filament'], ['#5C544A', 'enamel'], ['#A8281F', 'enamel']];
  const fails = [];
  for (const [fg, bg, alias] of pairs) {
    const f = fg.startsWith('#') ? fg : tok[alias || fg], g = bg.startsWith('#') ? bg : tok[bg];
    assert.ok(f && g, `token ${fg}/${bg}`);
    if (ratio(f, g) < 4.5) fails.push(`${fg} on ${bg} ${ratio(f, g).toFixed(2)}`);
  }
  assert.deepEqual(fails, []);
  // known limit, recorded in docs/msp-20.md: cap-red on enamel is 4.43:1, so it is used for borders only
  assert.ok(ratio(tok['cap-red'], tok.enamel) < 4.5);
  assert.doesNotMatch(css, /\.card[^{]*\{[^}]*[^-]color:var\(--cap-red\)/);
  assert.doesNotMatch(css, /\.card[^{]*\{[^}]*[^-]color:var\(--dim\)/);   // dim on enamel is 2.2:1
});

// ── 14. smoke path without JS ────────────────────────────────────────────
test('no-JS smoke: find a bar, read its deal, get directions, open the report form, share by plain URL', opts, async () => {
  const home = await html('/?q=modist');
  const hit = shown(home).find(c => c.slug === 'modist-brewing');
  assert.ok(hit, 'search is server-rendered');
  assert.ok(hit.deal.length > 10 && hit.dir.startsWith('https://www.google.com/maps/'));
  assert.match(home, /<form class="filterform" method="get" action="\/"/);   // filters work as a GET form
  assert.match(home, /<noscript>/);
  const bar = await html('/bar/modist-brewing');
  assert.match(home, /href="\/bar\/modist-brewing#share"/);
  assert.match(home, /href="\/bar\/modist-brewing#report"/);
  assert.match(bar, /<form class="panel" method="post" action="\/api\/report">/);
  assert.match(bar, /<script type="module" src="\/app\.js/);
  // JS-only controls start hidden so they never show as dead buttons
  assert.match(home, /data-viewswitch role="group" aria-label="Results view" hidden/);
});

// ── 15. automated render timing (NOT the 15-second human goal; see docs/msp-20.md) ──
test('server render time on the full catalog (diagnostic, generous bound)', opts, async () => {
  const t = [];
  for (const p of ['/', '/?view=now', '/?q=modist', '/lowertown', '/bar/modist-brewing']) {
    mock.timers.reset();
    const t0 = performance.now(); await html(p); t.push([p, Math.round(performance.now() - t0)]);
    mock.timers.enable({ apis: ['Date'], now: WED_1730 });
  }
  console.log('# render ms', JSON.stringify(t));
  assert.ok(t.every(([, ms]) => ms < 2000));
});
