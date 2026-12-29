// MSP-22: working notes stay off public pages, missing deal details read plainly,
// and only finished bar pages are offered to Google.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEnv, get } from '../scripts/crawl.js';
import { publicNote, noteSentences, WORKING_NOTE } from '../src/lib/notes.js';
import { dealMissing, dealDisplay, hasConcreteDeal, MISSING_DEAL_TEXT } from '../public/deals.js';
import { barIndexable, MIN_INDEXABLE_BARS } from '../src/pages.js';
import { allBarsWithHH, barBySlug } from '../src/lib/data.js';
import { todayChicago } from '../src/lib/verification.js';

const seed = () => structuredClone(JSON.parse(readFileSync(new URL('../seed/bars.json', import.meta.url))).bars);
const page = async (env, path) => (await get(env, path)).text();
const robots = html => /<meta name="robots" content="([^"]*)"/.exec(html)?.[1] || '';
const daysAgo = n => new Date(Date.parse(todayChicago()) - n * 86400000).toISOString().slice(0, 10);
// A bar with a current, sourced check and one concrete deal.
const ready = (b, age = 5) => Object.assign(b, {
  closed: 0, verified: 1, last_verified: daysAgo(age), website: 'https://example.com', deal_source: 'https://example.com/happy-hour',
});

test('working notes drop, visitor sentences stay', () => {
  assert.equal(publicNote('Official site SSL certificate expired; HH unverifiable. Since 1965.'), 'Since 1965.');
  assert.equal(publicNote('HH exists but details not confirmed on official site.'), '');
  assert.equal(publicNote('HH is image-only on the official site, so unconfirmed at source.'), '');
  assert.equal(publicNote('Mon-Fri 3-7 PM is agreed by Meet Minneapolis and other listings.'), '');
  assert.equal(publicNote('HH suspended on Wild game nights and special event days.'), 'HH suspended on Wild game nights and special event days.');
  assert.equal(publicNote('Inside historic Union Depot.'), 'Inside historic Union Depot.');
  assert.equal(publicNote('Classic St. Clair Ave neighborhood bar. HH per Thriftlist.'), 'Classic St. Clair Ave neighborhood bar.');
  assert.equal(publicNote('Est. 2007. Listicle pick.'), 'Est. 2007.');
  assert.equal(publicNote(null), '');
  assert.equal(publicNote(''), '');
});

test('no seed note shows a sentence that reads like a working note', () => {
  // Independent of WORKING_NOTE: the words the issue names.
  const issue = /confirm|verif|official|web ?site|\bsite\b|source|\bssl\b|image|listicle|listing|hh exists/i;
  let notes = 0;
  for (const b of seed()) {
    if (!b.notes) continue;
    notes++;
    const shown = publicNote(b.notes);
    for (const s of noteSentences(shown)) {
      assert.doesNotMatch(s, issue, `${b.slug}: ${s}`);
      assert.doesNotMatch(s, WORKING_NOTE, `${b.slug}: ${s}`);
    }
    // Only drops: whatever shows is verbatim from the note.
    for (const s of noteSentences(shown)) assert.ok(b.notes.includes(s), b.slug);
  }
  assert.ok(notes > 100);
});

test('bar page, share text, meta description and JSON-LD carry no working note; admin form keeps it', async () => {
  const rows = seed();
  const bar = rows.find(b => b.slug === 'black-forest-inn');
  bar.notes = 'Official site SSL certificate expired; HH unverifiable. Since 1965. Patio out back.';
  const env = buildEnv(rows);
  const html = await page(env, '/bar/black-forest-inn');
  assert.match(html, /<p class="hint"[^>]*>Since 1965\. Patio out back\.<\/p>/);
  assert.doesNotMatch(html, /SSL|unverifiable/);
  const only = rows.find(b => b.slug === 'blarney-pub');
  assert.match(only.notes, /unconfirmable/);
  assert.doesNotMatch(await page(env, '/bar/blarney-pub'), /unconfirmable|class="hint"[^>]*>Domain/);
});

test('deal text that only says details are missing reads plainly', () => {
  for (const t of ['Happy hour (deal specifics not published on site)', 'Deal specifics not published on site',
    'Mon-Sat 2-5pm (bar & bar high-top tables only) - no published deal prices', 'Deals in HH menu PDF, not inline on site']) {
    assert.ok(dealMissing(t), t);
    assert.equal(dealDisplay(t), MISSING_DEAL_TEXT);
    assert.equal(hasConcreteDeal(t), false, t);
  }
  assert.equal(MISSING_DEAL_TEXT, 'Times only. Ask the bar about prices.');
  // Real deals pass through, including ones that mention what is not on the site.
  for (const t of ['$2 off taps', 'Half-off apps', '2-for-1 drink specials', '$4 Fair State & Pryes pints', 'German taps + brats discounted',
    'Mon-Fri 3-6pm: $2 off all tap beer (full deals not published on site)']) {
    assert.equal(dealMissing(t), false, t);
    assert.equal(dealDisplay(t), t);
    assert.ok(hasConcreteDeal(t), t);
  }
  // Vague copy is neither concrete nor "missing": shown as written.
  for (const t of ['Happy hour pricing', 'Happy hour menu', '']) assert.equal(hasConcreteDeal(t), false, t);
  assert.equal(dealDisplay('Happy hour pricing'), 'Happy hour pricing');
  assert.equal(dealDisplay(undefined), undefined);
});

test('seed: missing-details deals are replaced on cards and the bar page, never next to a price', async () => {
  const rows = seed();
  const missing = rows.filter(b => b.hh.length && b.hh.every(h => dealMissing(h.deals)));
  assert.ok(missing.length >= 40, `${missing.length}`);
  const env = buildEnv(rows);
  const slug = missing[0].slug, raw = missing[0].hh[0].deals;
  const bar = await page(env, `/bar/${slug}`);
  assert.match(bar, /deal-quote">[^<]*· Times only\. Ask the bar about prices\.<\/p>/);
  assert.ok(!bar.includes(raw.replace(/&/g, '&amp;')) || !/deal-quote">[^<]*specifics not published/.test(bar));
  const home = await page(env, '/');
  assert.match(home, /<p class="deal" data-deal>Times only\. Ask the bar about prices\.<\/p>/);
  assert.doesNotMatch(home.replace(/data-(?:s|raw|hh)="[^"]*"/g, ""), /(?:specifics|prices) not published on site/);
  const share = /<textarea id="share-text"[^>]*>([\s\S]*?)<\/textarea>/.exec(bar)[1];
  assert.doesNotMatch(share, /not published/);
  assert.match(share, /Times only\. Ask the bar about prices\./);
});

test('barIndexable: open + concrete deal + current check, computed per request', async () => {
  const rows = seed();
  const pick = rows.find(b => b.slug === 'alarys-bar');
  ready(pick);
  pick.hh = [{ dow_mask: 31, start_min: 900, end_min: 1080, deals: '$2 off taps' }];
  const env = buildEnv(rows);
  const bar = await barBySlug(env.DB, pick.slug);
  assert.equal(barIndexable(bar), true);
  assert.equal(barIndexable({ ...bar, closed: 1 }), false);
  assert.equal(barIndexable({ ...bar, hh: [{ ...bar.hh[0], deals: 'Happy hour pricing' }] }), false);
  assert.equal(barIndexable({ ...bar, hh: [{ ...bar.hh[0], deals: 'Deal specifics not published on site' }] }), false);
  assert.equal(barIndexable({ ...bar, hh: [] }), false);
  assert.equal(barIndexable({ ...bar, check: { ...bar.check, state: 'recheck' } }), false);
  // One concrete window among vague ones is enough.
  assert.equal(barIndexable({ ...bar, hh: [{ ...bar.hh[0], deals: 'Happy hour menu' }, bar.hh[0]] }), true);

  const html = await page(env, `/bar/${pick.slug}`);
  assert.equal(robots(html), '');
  assert.match(await page(env, '/sitemap.xml'), new RegExp(`/bar/${pick.slug}<`));
  // The same bar, 91 days since its check: noindex and out of the sitemap with no other change.
  pick.last_verified = daysAgo(91);
  const stale = buildEnv(rows);
  assert.equal(robots(await page(stale, `/bar/${pick.slug}`)), 'noindex,follow');
  assert.doesNotMatch(await page(stale, '/sitemap.xml'), new RegExp(`/bar/${pick.slug}<`));
  assert.equal((await get(stale, `/bar/${pick.slug}`)).status, 200);
});

test('unfinished bar pages stay linked and working but noindex; a closed bar too', async () => {
  const rows = seed();
  const env = buildEnv(rows);
  const home = await page(env, '/');
  assert.match(home, /href="\/bar\/1881-eating-house/);
  const html = await page(env, '/bar/1881-eating-house');
  assert.equal(robots(html), 'noindex,follow');
  const closed = rows.find(b => b.closed);
  assert.equal(robots(await page(env, `/bar/${closed.slug}`)), 'noindex,follow');
});

test('sitemap: bar URLs are exactly the ready bars; city, hood and day rules are unchanged', async () => {
  const rows = seed();
  const before = await page(buildEnv(rows), '/sitemap.xml');
  assert.equal([...before.matchAll(/\/bar\//g)].length, 0, 'no seed bar is currently checked');
  const picks = ['alarys-bar', 'dustys-bar', 'bulls-horn'];
  for (const slug of picks) {
    const b = ready(rows.find(r => r.slug === slug));
    b.hh = [{ dow_mask: 31, start_min: 900, end_min: 1080, deals: '$3 rails' }];
  }
  const env = buildEnv(rows);
  const after = await page(env, '/sitemap.xml');
  assert.deepEqual([...after.matchAll(/\/bar\/([^<]+)</g)].map(m => m[1]), [...picks].sort());
  const nonBar = x => x.split('\n').filter(l => !l.includes('/bar/')).join('\n');
  // Checked bars can make a discovery page indexable (its own rule); every other page is as before.
  const kept = new Set(nonBar(after).split('\n'));
  assert.ok(nonBar(before).split('\n').every(l => kept.has(l)));
  const extra = nonBar(after).split('\n').filter(l => !nonBar(before).includes(l));
  assert.ok(extra.every(l => /\/under-5</.test(l)), extra.join());
  assert.ok(MIN_INDEXABLE_BARS >= 2);
  assert.equal((await allBarsWithHH(env.DB)).filter(barIndexable).length, 3);
});
