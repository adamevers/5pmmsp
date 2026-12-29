// End-to-end render tests through the real router, against a fake D1.
// These exist mainly to pin route ORDER: /:day, /:city and /:hood are all
// one-segment patterns that resolve by falling through on a null return.
import test from 'node:test';
import { todayChicago } from '../src/lib/verification.js';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { layout } from '../src/lib/html.js';

const BARS = [
  {
    id: 1, slug: 'grain-belt-tap', name: 'Grain Belt Tap', city: 'minneapolis',
    neighborhood: 'nordeast', lat: 45.0, lng: -93.26, address: '77 13th Ave NE',
    state: 'MN', zip: '55413', price: 2, category: 'dive-bar', food: 'Burgers',
    website: 'https://example.com', instagram: 'grainbelttap',
    patio: 1, rooftop: 0, skyway: 0, verified: 1, last_verified: todayChicago(), deal_source: 'https://example.com/happy-hour',
    notes: null, seating: 'Bar stools',
    hours: JSON.stringify([{ dow_mask: 127, start_min: 660, end_min: 1440 }]),
  },
  {
    id: 2, slug: 'lowertown-late', name: 'Lowertown Late', city: 'st-paul',
    neighborhood: 'lowertown', lat: 44.95, lng: -93.08, address: '214 4th St E',
    state: 'MN', zip: '55101', price: 3, category: 'cocktail-bar', food: null,
    website: null, instagram: null,
    patio: 0, rooftop: 1, skyway: 0, verified: 0, last_verified: null,
    notes: null, seating: null,
    hours: JSON.stringify([{ dow_mask: 127, start_min: 960, end_min: 120 }]),
  },
  {
    // Suburb: the same slug is both a city and a neighborhood, which is what
    // duplicated entries in the real sitemap. No happy hour on file.
    id: 3, slug: 'waconia-supper', name: 'Waconia Supper', city: 'waconia',
    neighborhood: 'waconia', lat: 44.85, lng: -93.79, address: '1 Main St',
    state: 'MN', zip: '55387', price: 2, category: null, food: null,
    website: null, instagram: null,
    patio: 0, rooftop: 0, skyway: 0, verified: 0, last_verified: null,
    notes: null, seating: null, hours: null,
  },
];

const HHS = [
  // Mon–Fri 3–6 PM
  { id: 1, bar_id: 1, dow_mask: 31, start_min: 900, end_min: 1080, deals: '$2 off taps' },
  // Fri–Sat 10 PM–1 AM (late night, crosses midnight)
  { id: 2, bar_id: 2, dow_mask: 0b0110000, start_min: 1320, end_min: 60, deals: 'half-price wine' },
];

function fakeDB(bars = BARS, hhs = HHS) {
  const run = (sql, args) => {
    // Mirror the real filter: listings exclude closed venues, a slug lookup
    // does not (so a closed bar's own page still resolves).
    const open = bars.filter(b => !b.closed);
    if (sql.includes('COUNT(*)')) {
      const seen = new Map();
      for (const b of open) {
        const k = `${b.neighborhood}|${b.city}`;
        seen.set(k, (seen.get(k) || 0) + 1);
      }
      return {
        results: [...seen].map(([k, count]) => {
          const [neighborhood, city] = k.split('|');
          return { neighborhood, city, count };
        }),
      };
    }
    if (sql.includes('FROM happy_hours')) {
      return { results: args ? hhs.filter(h => h.bar_id === args[0]) : hhs };
    }
    if (sql.includes('FROM bars')) {
      if (args) return { results: bars.filter(b => b.slug === args[0]) };
      return { results: sql.includes('closed = 0') ? open : bars };
    }
    return { results: [] };
  };
  return {
    prepare(sql) {
      const mk = args => ({
        bind: (...a) => mk(a),
        all: async () => run(sql, args),
        first: async () => run(sql, args).results[0] || null,
      });
      return mk(null);
    },
  };
}

const env = {
  DB: fakeDB(),
  TURNSTILE_SITEKEY: '1x00000000000000000000AA',
  ADMIN_TOKEN: '',
  ASSETS: { fetch: async () => new Response('nope', { status: 404 }) },
};

const get = path => worker.fetch(new Request(`https://5pmmsp.com${path}`), env, {});
const body = async path => {
  const res = await get(path);
  return { status: res.status, html: await res.text() };
};

test('home renders with both bars', async () => {
  const { status, html } = await body('/');
  assert.equal(status, 200);
  assert.match(html, /Grain Belt Tap/);
  assert.match(html, /Lowertown Late/);
});

test('day page resolves ahead of the city and hood catch-alls', async () => {
  const { status, html } = await body('/friday');
  assert.equal(status, 200);
  assert.match(html, /Friday happy hours/);
  assert.match(html, /<title>Friday happy hours in Minneapolis and St Paul/);
  // Both bars run something on Friday (bit 4 set in 31 and in 0b0110000).
  assert.match(html, /Grain Belt Tap/);
  assert.match(html, /Lowertown Late/);
});

test('day page excludes bars with no window that day', async () => {
  const { status, html } = await body('/monday');
  assert.equal(status, 200);
  // Mon–Fri window qualifies; the Fri–Sat one does not.
  assert.match(html, /Grain Belt Tap/);
  assert.ok(!html.includes('Lowertown Late'), 'Fri–Sat bar leaked onto Monday');
});

test('a day nobody serves 404s rather than rendering an empty page', async () => {
  const res = await get('/sunday');
  assert.equal(res.status, 404);
});

test('late-night page lists only late or past-midnight windows', async () => {
  const { status, html } = await body('/late-night');
  assert.equal(status, 200);
  assert.match(html, /Late night happy hours/);
  assert.match(html, /Lowertown Late/);
  assert.ok(!html.includes('Grain Belt Tap'), '3-6 PM window is not late night');
});

test('hood page renders the hand-written blurb and list schema', async () => {
  const { status, html } = await body('/nordeast');
  assert.equal(status, 200);
  assert.match(html, /Northeast Minneapolis wears its old Polish/);
  assert.match(html, /Nordeast happy hour: times and deals at 1 bar/);
  assert.match(html, /Happy hours here start as early as 3 PM and run as late as 6 PM at Grain Belt Tap\./);
  assert.match(html, /"@type":"CollectionPage"/);
  assert.match(html, /"@type":"BreadcrumbList"/);
});

test('city page still resolves and carries intro copy', async () => {
  const { status, html } = await body('/minneapolis');
  assert.equal(status, 200);
  assert.match(html, /<h1>Minneapolis happy hour: times and deals at 1 bar<\/h1>/);
  assert.match(html, /Grain Belt Tap/);
});

test('bar page emits the enriched BarOrPub node', async () => {
  const { status, html } = await body('/bar/grain-belt-tap');
  assert.equal(status, 200);
  assert.match(html, /"streetAddress":"77 13th Ave NE"/);
  assert.match(html, /"postalCode":"55413"/);
  assert.match(html, /"priceRange":"\$\$"/);
  assert.match(html, /"openingHoursSpecification"/);
  // Only the website: the Instagram handle isn't shown on the page.
  assert.doesNotMatch(html, /instagram\.com/);
  assert.match(html, /"sameAs":\["https:\/\/example\.com\/"\]/);
  assert.match(html, /<p class="addr">77 13th Ave NE, Minneapolis, MN 55413<\/p>/);
  assert.match(html, /"@type":"BreadcrumbList"/);
});

test('sitemap includes the day pages and skips empty cities', async () => {
  const res = await get('/sitemap.xml');
  const xml = await res.text();
  assert.equal(res.status, 200);
  assert.match(xml, /5pmmsp\.com\/friday/);
  assert.match(xml, /5pmmsp\.com\/late-night/);
  assert.match(xml, /5pmmsp\.com\/bar\/grain-belt-tap/);
  // Edina is in CITIES but has no bars — it must not be advertised.
  assert.ok(!xml.includes('5pmmsp.com/edina'), 'empty city leaked into sitemap');
  // Single-bar pages are noindex thin duplicates of the bar page.
  assert.ok(!xml.includes('5pmmsp.com/waconia<'), 'thin city leaked into sitemap');
});

test('sitemap never lists the same URL twice', async () => {
  const xml = await (await get('/sitemap.xml')).text();
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  const dupes = locs.filter((u, i) => locs.indexOf(u) !== i);
  assert.deepEqual(dupes, [], `duplicate sitemap entries: ${[...new Set(dupes)].join(', ')}`);
  // Suburbs collide across CITIES and HOODS under one slug — the case that
  // actually shipped broken. 'waconia' is both in the real dataset.
  assert.equal(locs.filter(u => u.endsWith('/waconia')).length <= 1, true);
});

test('every JSON-LD block on every page type is parseable', async () => {
  const paths = ['/', '/friday', '/late-night', '/nordeast', '/minneapolis', '/bar/grain-belt-tap'];
  for (const p of paths) {
    const { html } = await body(p);
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.ok(blocks.length, `${p} has no JSON-LD`);
    for (const [, raw] of blocks) {
      const node = JSON.parse(raw.replaceAll('<\\/', '</')); // undo the tag-safety escape
      assert.equal(node['@context'], 'https://schema.org', `${p} block missing @context`);
      assert.ok(node['@type'], `${p} block missing @type`);
    }
  }
});

test('each page type points at its own OG image, not the shared default', async () => {
  const cases = [
    ['/bar/grain-belt-tap', '/og/bar/grain-belt-tap.png'],
    ['/nordeast', '/og/hood/nordeast.png'],
    ['/minneapolis', '/og/city/minneapolis.png'],
    ['/friday', '/og/day/friday.png'],
    ['/late-night', '/og/day/late-night.png'],
  ];
  for (const [path, img] of cases) {
    const { html } = await body(path);
    assert.match(html, new RegExp(`og:image" content="https://5pmmsp\\.com${img.replace(/[/.]/g, '\\$&')}"`), path);
    assert.match(html, new RegExp(`twitter:image" content="https://5pmmsp\\.com${img.replace(/[/.]/g, '\\$&')}"`), path);
  }
});

test('every OG image a real page references exists on disk', async () => {
  const { existsSync } = await import('node:fs');
  const { bars } = JSON.parse(
    (await import('node:fs')).readFileSync(new URL('../seed/bars.json', import.meta.url), 'utf8'));
  const pub = p => new URL(`../public${p}`, import.meta.url);
  const missing = [];
  for (const b of bars) {
    if (!existsSync(pub(`/og/bar/${b.slug}.png`))) missing.push(b.slug);
  }
  for (const d of ['monday', 'friday', 'sunday', 'late-night']) {
    if (!existsSync(pub(`/og/day/${d}.png`))) missing.push(`day/${d}`);
  }
  assert.deepEqual(missing, [], `missing OG images — re-run node scripts/og-pages.js`);
});

test('a closed bar leaves every listing but keeps its own page', async () => {
  const closed = { ...BARS[0], id: 9, slug: 'gone-bar', name: 'Gone Bar', closed: 1,
    closed_note: 'Closed May 2026.' };
  const envC = { ...env, DB: fakeDB([...BARS, closed], HHS) };
  const getC = p => worker.fetch(new Request(`https://5pmmsp.com${p}`), envC, {});
  const txt = async p => (await getC(p)).text();

  for (const p of ['/', '/nordeast', '/minneapolis', '/friday']) {
    assert.ok(!(await txt(p)).includes('Gone Bar'), `closed bar leaked onto ${p}`);
  }
  assert.ok(!(await txt('/sitemap.xml')).includes('gone-bar'), 'closed bar in sitemap');

  // Its own page still resolves, says so, and asks to leave the index.
  const res = await getC('/bar/gone-bar');
  assert.equal(res.status, 200, 'closed bar page should not 404');
  const html = await res.text();
  assert.match(html, /Permanently closed/);
  assert.match(html, /Closed May 2026\./);
  assert.match(html, /name="robots" content="noindex,follow"/);
});

test('unknown one-segment path still 404s', async () => {
  const res = await get('/not-a-real-place');
  assert.equal(res.status, 404);
});

test('JSON-LD is escaped so a name cannot break out of the script tag', () => {
  const out = layout({
    title: 't', desc: 'd', body: '',
    jsonld: { '@type': 'BarOrPub', name: 'Evil </script><script>alert(1)</script>' },
  });
  assert.ok(!out.includes('</script><script>alert(1)'), 'broke out of the ld+json block');
  assert.match(out, /<\\\/script>/); // the escaped form is what landed
});

test('layout accepts an array of JSON-LD nodes', () => {
  const out = layout({
    title: 't', desc: 'd', body: '',
    jsonld: [{ '@type': 'A' }, null, { '@type': 'B' }],
  });
  assert.equal(out.match(/application\/ld\+json/g).length, 2, 'nulls should be dropped');
});

test('layout loads our own analytics, not Simple Analytics', () => {
  const html = layout({ title: 't', desc: 'd', body: '' });
  assert.match(html, /src="https:\/\/data\.throughputstudio\.com\/a\.js" data-site="5pmmsp\.com"/);
  assert.doesNotMatch(html, /simpleanalytics/);
});

test('cards, detail, share, counts and API use the same deal check', async () => {
  const current = { ...BARS[0], hours: null, last_verified: todayChicago(),
    deal_source: 'https://example.com/menu?x=1&y=2' };
  const stale = { ...BARS[1], verified: 1, last_verified: '2001-07-25',
    website: 'https://late.example', deal_source: 'https://late.example/happy-hour' };
  const db = fakeDB([current, stale, BARS[2]]);
  const read = async path => (await worker.fetch(new Request('https://5pmmsp.com' + path),
    { ...env, DB: db }, {})).text();
  const home = await read('/');
  assert.match(home, /data-check="unknown"/);
  assert.match(home, /data-check="current"/);
  assert.match(home, /data-check="recheck"/);
  assert.match(await read('/friday'), /1 of these listings is verified/);
  for (const html of [home, await read('/bar/grain-belt-tap')]) {
    assert.match(html, /Verified HH/);
    assert.match(html, /Hours unknown/);
    assert.match(html, /href="https:\/\/example.com\/menu\?x=1&amp;y=2"/);
  }
  const detail = await read('/bar/lowertown-late');
  assert.match(detail, /Needs recheck · checked July 25 2001/);
  assert.match(detail, /href="https:\/\/late.example\/happy-hour"/);
  assert.doesNotMatch(detail, /Verified HH/);
  const { bars } = JSON.parse(await read('/api/bars.json'));
  assert.deepEqual(bars.map(b => [b.verified, b.check.state]),
    [[1, 'current'], [0, 'recheck'], [0, 'unknown']]);
});

function renderWith(rows) {
  const db = fakeDB(rows.map((b, i) => ({ ...b, id: i + 1, hours: Array.isArray(b.hours) ? JSON.stringify(b.hours) : b.hours })), []);
  return async path => {
    const res = await worker.fetch(new Request('https://5pmmsp.com' + path), { ...env, DB: db }, {});
    assert.equal(res.status, 200, path);
    return res.text();
  };
}

test('fixed home and browse split: 82 Minneapolis, 38 St Paul, 121 around the metro', async () => {
  const batch = (city, neighborhood, n, state = 'MN') => Array.from({ length: n }, (_, i) =>
    ({ city, neighborhood, state, slug: city + i, name: city + i }));
  const render = renderWith([
    ...batch('minneapolis', 'como', 82), ...batch('st-paul', 'como', 38),
    ...batch('eagan', 'eagan', 120), ...batch('hudson', 'hudson', 1, 'WI'),
  ]);
  const home = await render('/');
  const labels = [...home.matchAll(/<p class="loc">([^<]+)</g)].map(m => m[1]);
  assert.equal(labels.length, 241);
  for (const [label, n] of [['Como · Minneapolis', 82], ['Como · St Paul', 38], ['Eagan, MN', 120], ['Hudson, WI', 1]])
    assert.equal(labels.filter(l => l === label).length, n, label);
  const browse = await render('/neighborhoods');
  assert.deepEqual([...browse.matchAll(/<small>(\d+) bars<\/small>/g)].map(m => +m[1]), [241, 82, 38, 121]);
  for (const [city, label] of [['eagan', 'Eagan, MN'], ['hudson', 'Hudson, WI']]) {
    const detail = await render('/bar/' + city + '0');
    assert.ok(detail.includes(`<p class="loc">${label}</p>`));
    assert.ok(detail.includes(`Happy hour at ${city}0 (${label})`));
    assert.ok(detail.includes(`href="/${city}">${label}</a>`));
    assert.doesNotMatch(detail, /Eagan · Eagan|Hudson · Hudson/);
    assert.ok(!(await render('/' + city)).includes('class="hood"'));
  }
});

test('legacy Como chooser, scoped pages, links, metadata and sharing agree', async () => {
  const render = renderWith(BARS.slice(0, 2).map(b => ({ ...b, neighborhood: 'como' })));
  const chooser = await render('/como');
  const xml = await render('/sitemap.xml');
  assert.match(chooser, /canonical" href="https:\/\/5pmmsp.com\/como"/);
  for (const [bar, city, other] of [[BARS[0], 'Minneapolis', BARS[1]], [BARS[1], 'St Paul', BARS[0]]]) {
    const path = '/como-' + bar.city;
    const url = 'https://5pmmsp.com' + path;
    for (const page of [chooser, await render('/neighborhoods'), await render('/' + bar.city)])
      assert.ok(page.includes(`href="${path}">Como, ${city}`));
    // One bar: reachable and linked, but a thin duplicate of the bar page.
    assert.equal(xml.split(`<loc>${url}</loc>`).length, 1);
    const hood = await render(path);
    assert.match(hood, /<meta name="robots" content="noindex,follow">/);
    assert.ok(hood.includes(`<title>Como, ${city} happy hour: times and deals at 1 bar`));
    assert.ok(hood.includes(`canonical" href="${url}"`));
    assert.ok(hood.includes(`og:url" content="${url}"`));
    assert.ok(hood.includes(`/og/hood${path}.png`));
    assert.ok(hood.includes(bar.slug) && !hood.includes(other.slug));
    const detail = await render('/bar/' + bar.slug);
    assert.ok(detail.includes(`href="${path}">Como</a>`));
    assert.ok(detail.includes(`"item":"${url}"`));
    assert.ok(detail.includes(`Happy hour at ${bar.name} (Como, ${city})`));
  }
});

test('list pages with three or more bars that state a deal are indexable and listed once in the sitemap', async () => {
  const bars = ['a', 'b', 'c'].flatMap((x, i) => ['minneapolis', 'st-paul'].map((city, j) => ({
    ...BARS[j], id: 10 * (i + 1) + j, slug: `${x}-${city}`, name: `${x} ${city}`, neighborhood: 'como',
  })));
  const hhs = bars.map(b => ({ id: b.id, bar_id: b.id, dow_mask: 31, start_min: 900, end_min: 1080, deals: '$3 drafts' }));
  const render = async (path, rows = bars, hh = hhs) => {
    const res = await worker.fetch(new Request('https://5pmmsp.com' + path), { ...env, DB: fakeDB(rows, hh) }, {});
    assert.equal(res.status, 200, path);
    return res.text();
  };
  const xml = await render('/sitemap.xml');
  for (const path of ['/como-minneapolis', '/como-st-paul', '/minneapolis', '/st-paul']) {
    assert.equal(xml.split(`<loc>https://5pmmsp.com${path}</loc>`).length, 2, path);
    assert.doesNotMatch(await render(path), /name="robots"/, path);
  }
  // Two bars with a deal, or three bars with only vague deals: noindex and out of the sitemap.
  const two = bars.filter(b => !b.slug.startsWith('c-'));
  const xml2 = await render('/sitemap.xml', two, hhs);
  const vague = hhs.map(h => ({ ...h, deals: 'Happy hour pricing' }));
  const xml3 = await render('/sitemap.xml', bars, vague);
  for (const [x, rows, hh] of [[xml2, two, hhs], [xml3, bars, vague]]) {
    assert.doesNotMatch(x, /<loc>https:\/\/5pmmsp.com\/(como-minneapolis|st-paul)<\/loc>/);
    assert.match(await render('/como-minneapolis', rows, hh), /<meta name="robots" content="noindex,follow">/);
  }
});

test('seed browse destinations partition all open venue slugs exactly once', async () => {
  const { readFileSync } = await import('node:fs');
  const { bars } = JSON.parse(readFileSync(new URL('../seed/bars.json', import.meta.url)));
  const render = renderWith(bars);
  const open = bars.filter(b => !b.closed);
  const browse = await render('/neighborhoods');
  const actual = [];
  for (const [, path, count] of browse.matchAll(/class="hood" data-keep="[^"]*" href="([^"]+)">[^<]+<small>(\d+)</g)) {
    const page = await render(path);
    const slugs = [...page.matchAll(/<article [^>]*data-slug="([^"]+)"/g)].map(m => m[1]);
    assert.equal(slugs.length, +count, path);
    actual.push(...slugs);
  }
  assert.equal(new Set(actual).size, actual.length);
  assert.deepEqual(actual.sort(), open.map(b => b.slug).sort());
  const api = JSON.parse(await render('/api/bars.json'));
  assert.deepEqual(api.bars.map(b => b.slug).sort(), actual);
  for (const b of api.bars) {
    const row = open.find(r => r.slug === b.slug);
    assert.equal(b.city, row.city);
    assert.equal(b.state, row.state);
    assert.equal(b.metro, 'twin-cities');
    if (row.city === row.neighborhood) assert.equal(b.hood, null);
    if (row.neighborhood === 'como') assert.equal(b.hood, 'como-' + row.city);
  }
});

test('header uses the approved tagline, not the retired one', () => {
  const html = layout({ title: 't', desc: 'd', body: '' });
  assert.match(html, /<p class="tag"><span>HAPPY HOURS<\/span> · <b>MPLS \+ ST PAUL<\/b><\/p>/);
  assert.doesNotMatch(html, /lit up nightly/i);
});

test('wordmark plays the bulb sequence once, settles lit, and has a static reduced-motion version', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  const rule = css.match(/\.wordmark \.l\{[^}]*\}/)[0];
  assert.doesNotMatch(rule, /infinite/);
  assert.match(rule, /\bboth\b|forwards/);
  assert.match(css, /@keyframes bulb\{[^@]*100%\{opacity:1/);
  assert.match(css, /prefers-reduced-motion: reduce\)\{\.wordmark \.l\{animation:none;opacity:1/);
});

test('roulette button keeps its accessible name', async () => {
  const { html } = await body('/');
  assert.match(html, /<button class="dice-fab" data-roulette aria-label="Bar roulette — jump to a random open bar"/);
});
