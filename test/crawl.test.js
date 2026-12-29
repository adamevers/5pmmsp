// Runs the offline crawl audit (scripts/crawl.js) over the real seed and a few
// mutated copies. Needs node:sqlite (Node >= 22.5); skipped where it's absent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let crawlMod = null;
try { crawlMod = await import('../scripts/crawl.js'); } catch { /* old Node */ }
const opts = { skip: !crawlMod && 'node:sqlite unavailable' };
const seed = () => structuredClone(JSON.parse(readFileSync(new URL('../seed/bars.json', import.meta.url))).bars);
const fetchFrom = (env, path) => crawlMod.get(env, path);

test('seed crawl: no defects across every public route', opts, async () => {
  const { counts, defects } = await crawlMod.crawl(crawlMod.buildEnv());
  assert.deepEqual(defects, []);
  assert.equal(counts.sitemapUrls, counts.indexable);
  // Bar pages stay crawlable; only finished ones (MSP-22) are indexable.
  assert.ok(counts.crawled > 200 && counts.byKind.weekday === 7);
});

test('closed venue: page resolves, noindex, no BarOrPub, off lists and sitemap', opts, async () => {
  const bars = seed();
  const victim = bars.find(b => !b.closed);
  victim.closed = 1; victim.closed_note = 'Closed for good.';
  const env = crawlMod.buildEnv(bars);
  const html = await (await fetchFrom(env, `/bar/${victim.slug}`)).text();
  assert.match(html, /<meta name="robots" content="noindex,follow">/);
  assert.doesNotMatch(html, /"@type":"BarOrPub"/);
  assert.match(html, /Permanently closed/);
  assert.doesNotMatch(await (await fetchFrom(env, '/sitemap.xml')).text(), new RegExp(`/bar/${victim.slug}<`));
  const { defects } = await crawlMod.crawl(env);
  assert.deepEqual(defects, []);
});

test('a one-bar city is crawlable but noindex and out of the sitemap', opts, async () => {
  const env = crawlMod.buildEnv();
  const html = await (await fetchFrom(env, '/andover')).text();
  assert.match(html, /<meta name="robots" content="noindex,follow">/);
  assert.match(html, /<h1>Andover happy hour: times and deals at 1 bar<\/h1>/);
  assert.doesNotMatch(await (await fetchFrom(env, '/sitemap.xml')).text(), /\/andover</);
});

test('both Comos keep distinct titles, h1s, canonicals; the chooser stays a single URL', opts, async () => {
  const env = crawlMod.buildEnv();
  const p = async path => crawlMod.probe(await (await fetchFrom(env, path)).text());
  const [a, b, c] = [await p('/como-minneapolis'), await p('/como-st-paul'), await p('/como')];
  assert.notEqual(a.title, b.title);
  assert.deepEqual([a.h1, b.h1, c.h1].map(h => h.length), [1, 1, 1]);
  assert.deepEqual([a, b, c].map(x => x.canonicals[0]),
    ['https://5pmmsp.com/como-minneapolis', 'https://5pmmsp.com/como-st-paul', 'https://5pmmsp.com/como']);
  const filtered = await p('/como?view=open');
  assert.match(filtered.robots, /noindex/);
  assert.equal(filtered.canonicals[0], 'https://5pmmsp.com/como');
});

test('non-public and filtered URLs are noindex; 404 pages too', opts, async () => {
  const env = crawlMod.buildEnv();
  const api = await fetchFrom(env, '/api/bars.json');
  assert.equal(api.headers.get('x-robots-tag'), 'noindex');
  const miss = await fetchFrom(env, '/nope');
  assert.equal(miss.status, 404);
  assert.match(await miss.text(), /name="robots" content="noindex/);
  const f = crawlMod.probe(await (await fetchFrom(env, '/nordeast?price=2&cat=dive-bar&q=x')).text());
  assert.match(f.robots, /noindex/);
  assert.equal(f.canonicals[0], 'https://5pmmsp.com/nordeast');
});

test('exactly one h1 per page and it is not just the wordmark', opts, async () => {
  const env = crawlMod.buildEnv();
  for (const path of ['/', '/minneapolis', '/nordeast', '/friday', '/late-night', '/neighborhoods', '/privacy', '/submit', '/bar/como-tap']) {
    const { h1 } = crawlMod.probe(await (await fetchFrom(env, path)).text());
    assert.equal(h1.length, 1, path);
  }
  const home = crawlMod.probe(await (await fetchFrom(env, '/')).text());
  assert.match(home.h1[0], /Twin Cities happy hours/);
});
