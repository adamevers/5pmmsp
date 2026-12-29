// MSP-14: share a filtered list or a bar as a stable public URL, with a matching preview.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.js';
import { storageLocation } from '../src/lib/data.js';
import { todayChicago } from '../src/lib/verification.js';
import { parseFilters, filtersQuery } from '../src/lib/filters.js';
import { nowInChicago, effectiveWindows } from '../src/lib/time.js';
import {
  listShareState, listShareUrl, listPreview, barShareMoment, barShareQuery, barShareFeature, nativeShare, copyText,
} from '../src/lib/share.js';

const S = q => parseFilters(q, { dow: 0 });
const TUE_EVE = { dow: 1, minutes: 1050 };
const path = url => new URL(url).pathname + new URL(url).search;

// ── pure link building ────────────────────────────────────────────────────
test('a list link carries area, day, time and public filters, in canonical order', () => {
  const s = S('?time=1730&day=tue&view=plan&deal=lt5&offer=wine,beer&price=2&cat=dive-bar&patio=1');
  assert.equal(listShareUrl('/nordeast', s, TUE_EVE),
    'https://5pmmsp.com/nordeast?view=plan&day=tue&time=1730&price=2&cat=dive-bar&offer=beer,wine&deal=lt5&patio=1');
  // same state, different input order/duplicates → the same URL (stable and copyable)
  const again = S('?patio=1&cat=dive-bar&offer=beer&offer=wine,beer&price=2&deal=lt5&view=plan&time=1730&day=tue');
  assert.equal(listShareUrl('/nordeast', again, TUE_EVE), listShareUrl('/nordeast', s, TUE_EVE));
});

test('private state stays out: saved, location, distances and ids are never in the link', () => {
  const s = S('?view=plan&day=fri&time=1700&saved=1&lat=44.97&lng=-93.26&sort=dist&slug=x&fav=1,2&s=abc');
  const url = listShareUrl('/', s, TUE_EVE);
  assert.equal(url, 'https://5pmmsp.com/?view=plan&day=fri&time=1700');
  assert.doesNotMatch(url, /saved|lat|lng|dist|fav|slug|[?&]s=/);
  const pv = listPreview('Twin Cities', s, TUE_EVE);
  assert.ok(pv.notes.some(n => /saved bars stay on this device/i.test(n)));
});

test('search is shared only when asked: with intent, without otherwise', () => {
  const s = S('?q=oysters&view=plan&day=thu&time=1600');
  assert.match(listShareUrl('/', s, TUE_EVE), /\?q=oysters&view=plan/);
  assert.equal(listShareUrl('/', s, TUE_EVE, { includeQ: false }), 'https://5pmmsp.com/?view=plan&day=thu&time=1600');
  assert.equal(listShareState(s, TUE_EVE, { includeQ: false }).q, '');
});

test('Happy Hour Now is frozen to the share time; Open Now is flagged because it cannot be', () => {
  const now = S('?view=now');
  assert.equal(listShareUrl('/', now, { dow: 1, minutes: 1070 }), 'https://5pmmsp.com/?view=plan&day=tue&time=1730');
  assert.match(listPreview('X', now, { dow: 1, minutes: 1070 }).notes[0], /shared as Tuesday 5:30 PM/);
  assert.match(listPreview('X', S('?view=open'), TUE_EVE).notes[0], /changes with the clock/);
  assert.equal(listShareUrl('/', S('?view=open'), TUE_EVE), 'https://5pmmsp.com/?view=open');
});

test('Chicago midnight: the frozen moment is Chicago time, not UTC, and round-trips', () => {
  const justAfter = nowInChicago(new Date('2026-12-23T06:10:00Z'));   // Wed 00:10 CST
  assert.deepEqual([justAfter.dow, justAfter.minutes], [2, 10]);
  assert.equal(listShareUrl('/', S('?view=now'), justAfter), 'https://5pmmsp.com/?view=plan&day=wed&time=0000');
  const justBefore = nowInChicago(new Date('2026-12-23T05:59:00Z'));  // Tue 23:59
  assert.equal(listShareUrl('/', S('?view=now'), justBefore), 'https://5pmmsp.com/?view=plan&day=tue&time=2330');
  const back = parseFilters(new URL(listShareUrl('/', S('?view=now'), justAfter)).searchParams);
  assert.deepEqual([back.view, back.day, back.time], ['plan', 2, 0]);   // 12:00 AM Wednesday, not 24:00 Tuesday
});

test('malformed paths and values never reach a link', () => {
  assert.equal(listShareUrl('//evil.example/x', S(''), TUE_EVE), 'https://5pmmsp.com/');
  assert.equal(listShareUrl('/a?b=1#c', S(''), TUE_EVE), 'https://5pmmsp.com/');
  const bad = S('?view=plan&day=funday&time=2500&offer=zzz&price=9&deal=lt5,le5');
  assert.deepEqual(bad.invalid.sort(), ['day', 'deal', 'offer', 'price', 'time']);
  assert.equal(listShareUrl('/', bad, TUE_EVE), 'https://5pmmsp.com/?view=plan&day=mon&time=1700');
});

test('round trip: every shared URL parses back to the same public state', () => {
  const cases = ['?view=plan&day=sat&time=0000', '?view=plan&day=sun&time=2330&offer=food', '?q=happy+hour&cat=lounge,dive-bar&rooftop=1&verified=1',
    '?view=plan&day=wed&time=1230&price=1,3&offer=cocktail,na&deal=le5', '?view=open', ''];
  for (const c of cases) {
    const s = S(c);
    const url = listShareUrl('/minneapolis', s, TUE_EVE);
    const back = parseFilters(new URL(url).searchParams, { dow: 0 });
    assert.equal(filtersQuery(back), filtersQuery(listShareState(s, TUE_EVE)), c);
    assert.deepEqual(back.invalid, [], c);
  }
});

// ── browser actions ───────────────────────────────────────────────────────
test('native share: cancelling is quiet, unsupported and failure are distinct', async () => {
  const abort = Object.assign(new Error('x'), { name: 'AbortError' });
  assert.equal(await nativeShare({ share: async () => {} }, {}), 'shared');
  assert.equal(await nativeShare({ share: async () => { throw abort; } }, {}), 'cancelled');
  assert.equal(await nativeShare({ share: async () => { throw new Error('nope'); } }, {}), 'failed');
  assert.equal(await nativeShare({}, {}), 'unsupported');
  assert.equal(await nativeShare(undefined, {}), 'unsupported');
  assert.equal(await nativeShare({ share() {}, canShare: () => false }, {}), 'unsupported');
});

test('clipboard: denied falls back to execCommand, then to a selected field, and never throws', async () => {
  const denied = { writeText: async () => { throw new DOMException('denied', 'NotAllowedError'); } };
  const calls = [];
  const select = () => calls.push('select');
  assert.equal(await copyText('u', { clipboard: { writeText: async t => calls.push(t) } }), 'copied');
  assert.equal(await copyText('u', { clipboard: denied, select, exec: () => true }), 'copied');
  assert.equal(await copyText('u', { clipboard: denied, select, exec: () => false }), 'manual');
  assert.equal(await copyText('u', { clipboard: denied, select, exec: () => { throw new Error('blocked'); } }), 'manual');
  assert.equal(await copyText('u', {}), 'manual');
  assert.ok(calls.includes('select'));
});

// ── bar share ─────────────────────────────────────────────────────────────
const seed = JSON.parse(readFileSync(new URL('../seed/bars.json', import.meta.url), 'utf8')).bars;
const modist = seed.find(b => b.slug === 'modist-brewing');
const modistWindows = effectiveWindows({ ...modist, closed: false });

test("Modist on Tuesday features Mon–Wed 4–6 PM, never Sunday's all-day special", () => {
  const m = barShareMoment(S('?view=plan&day=tue&time=1730'), modistWindows, TUE_EVE);
  assert.deepEqual(m, { dow: 1, minutes: 1050 });
  const { live } = barShareFeature(modistWindows, S(''), m);
  assert.equal(live.length, 1);
  assert.match(live[0].deals, /^\$5 Dreamyard/);
  assert.doesNotMatch(live[0].deals, /Sunday/);
  assert.equal(barShareQuery(S('?offer=beer&deal=lt5'), m), '?view=plan&day=tue&time=1730&offer=beer&deal=lt5');
});

test('with no chosen time, a bar share picks the live or next window and carries that moment', () => {
  // Thursday 7 PM: nothing live; next is Sunday 12 PM. Sunday noon it is live.
  assert.deepEqual(barShareMoment(S(''), modistWindows, { dow: 3, minutes: 1140 }), { dow: 6, minutes: 720 });
  assert.deepEqual(barShareMoment(S(''), modistWindows, { dow: 6, minutes: 745 }), { dow: 6, minutes: 720 });
  assert.equal(barShareMoment(S(''), [], TUE_EVE), null);
  assert.equal(barShareQuery(S(''), null), '');
});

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
    const mk = args => ({ bind: (...a) => mk(a), all: async () => run(args), first: async () => run(args).results[0] || null, run: async () => ({}) });
    return mk(null);
  },
};
const env = { DB: db, ADMIN_TOKEN: 'secret', ASSETS: { fetch: async () => new Response('', { status: 404 }) } };
const page = async p => { const r = await worker.fetch(new Request('https://5pmmsp.com' + p), env, {}); return { status: r.status, html: await r.text() }; };
const unesc = s => s.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>');
const shareText = html => unesc(html.match(/<textarea id="share-text"[^>]*>([\s\S]*?)<\/textarea>/)[1]);
const meta = (html, re) => unesc(html.match(re)[1]);

test('SSR: Tuesday share text names Tuesday, its offer and conditions, and a link that reopens it', async () => {
  const { html } = await page('/bar/modist-brewing?view=plan&day=tue&time=1730');
  const text = shareText(html);
  assert.match(text, /Tuesday 5:30 PM: Mon–Wed 4–6 PM · \$5 Dreamyard, \$4 Supra Deluxe \+ weekly HH-only specials/);
  assert.doesNotMatch(text, /Sunday|Sun /);
  const link = text.match(/https:\/\/\S+$/)[0];
  assert.match(link, /^https:\/\/5pmmsp\.com\/bar\/modist-brewing\?view=plan&day=tue&time=1730&utm_source=share/);
  // the preview matches: description leads with the planned window, og:url keeps the day, canonical stays clean
  assert.match(meta(html, /name="description" content="([^"]*)"/), /Tuesday 5:30 PM: Mon–Wed 4–6 PM/);
  assert.equal(meta(html, /rel="canonical" href="([^"]*)"/), 'https://5pmmsp.com/bar/modist-brewing');
  assert.equal(meta(html, /og:url" content="([^"]*)"/), 'https://5pmmsp.com/bar/modist-brewing?view=plan&day=tue&time=1730');
  assert.match(html, /<meta name="robots" content="noindex,follow">/);
  // and a Sunday share is the Sunday special only
  const sun = shareText((await page('/bar/modist-brewing?view=plan&day=sun&time=1300')).html);
  assert.match(sun, /Sunday 1 PM: Sun 12–8 PM · Sunday all-day HH/);
  assert.doesNotMatch(sun, /Mon–Wed/);
  // Tuesday late evening: nothing is promised, the next window is named
  const late = shareText((await page('/bar/modist-brewing?view=plan&day=tue&time=2200')).html);
  assert.match(late, /Nothing listed for Tuesday 10 PM\.\nNext: Wed 4–6 PM/);
});

test('SSR: existing bar links still work and stay indexable with a clean canonical', async () => {
  const row = rows.find(r => r.slug === 'modist-brewing'), was = { ...row };
  Object.assign(row, { verified: 1, last_verified: todayChicago(), deal_source: `${row.website}/happy-hour` });
  const { status, html } = await page('/bar/modist-brewing');
  Object.assign(row, was);
  assert.equal(status, 200);
  assert.doesNotMatch(html, /name="robots"/);
  assert.equal(meta(html, /og:url" content="([^"]*)"/), 'https://5pmmsp.com/bar/modist-brewing');
  const inbound = await page('/bar/modist-brewing?utm_source=share&utm_medium=text&utm_campaign=bar_share&s=abc123');
  assert.equal(inbound.status, 200);
  assert.match(meta(inbound.html, /rel="canonical" href="([^"]*)"/), /modist-brewing$/);
  assert.match(shareText(html), /\?view=plan&day=\w+&time=\d{4}&utm_source=share/);   // picks live/next window
});

// ── list pages: fresh-browser round trip, preview, indexing ───────────────
const cardsOf = html => [...html.matchAll(/<article ([^>]*?)data-slug="([^"]+)"([^>]*)>/g)]
  .filter(m => !/\bhidden\b/.test(m[1] + m[3].split('data-s=')[0])).map(m => m[2]);

test('SSR: opening a shared URL in a fresh browser shows the list that was shared', async () => {
  const sharedState = S('?view=plan&day=tue&time=1600&offer=beer&q=north&saved=1&lat=44.9');
  const url = listShareUrl('/', sharedState, TUE_EVE);
  const { html } = await page(path(url));
  const opened = S(new URL(url).search);
  const bars = rows.filter(r => !r.closed);
  assert.ok(cardsOf(html).length > 0);
  assert.equal(cardsOf(html).length, Number(html.match(/data-count[^>]*>(\d+) bar/)[1]));
  // same list as filtering with the state that was shared (minus saved and anything private)
  const expected = (await page('/?view=plan&day=tue&time=1600&offer=beer&q=north')).html;
  assert.deepEqual(cardsOf(html), cardsOf(expected));
  assert.equal(opened.saved, false);
  assert.ok(bars.length > cardsOf(html).length);
  // controls reflect it
  assert.match(html, /<option value="1600" selected>/);
  assert.match(html, /name="offer" value="beer" checked/);
  assert.match(html, /value="north"/);
});

test('SSR: filtered list pages preview what they open, stay noindex, keep a clean canonical', async () => {
  const q = '?view=plan&day=tue&time=1730&price=2';
  for (const p of ['/', '/minneapolis', '/nordeast', '/tuesday']) {
    const { html } = await page(p + q);
    assert.equal(meta(html, /rel="canonical" href="([^"]*)"/), 'https://5pmmsp.com' + (p === '/' ? '/' : p), p);
    assert.match(html, /<meta name="robots" content="noindex,follow">/, p);
    assert.equal(meta(html, /og:url" content="([^"]*)"/), `https://5pmmsp.com${p}${q}`, p);
    assert.match(meta(html, /<title>([^<]*)<\/title>/), /happy hours · Tuesday 5:30 PM/, p);
    assert.match(meta(html, /name="description" content="([^"]*)"/), /^\d+ bars? · \$\$ · Chicago time\. Opens with the same filters\.$/, p);
    assert.match(html, /data-share-list [^>]*hidden/, p);   // revealed by JS only
    assert.match(html, /<dialog id="list-share-dialog"/);
  }
  const plain = await page('/nordeast');
  assert.doesNotMatch(plain.html, /name="robots"/);
  assert.equal(meta(plain.html, /og:url" content="([^"]*)"/), 'https://5pmmsp.com/nordeast');
});

test('SSR: a malformed or private-laden link renders, warns, and leaks nothing into canonical or preview', async () => {
  const { status, html } = await page('/nordeast?view=plan&day=funday&time=2500&offer=zzz&lat=44.97&lng=-93.26&saved=1&s=abc');
  assert.equal(status, 200);
  assert.match(html, /data-invalid>Some options in that link/);
  for (const re of [/rel="canonical" href="([^"]*)"/, /og:url" content="([^"]*)"/, /name="description" content="([^"]*)"/]) {
    assert.doesNotMatch(meta(html, re), /lat|lng|44\.97|93\.26|saved|[?&]s=/);
  }
  assert.equal(meta(html, /rel="canonical" href="([^"]*)"/), 'https://5pmmsp.com/nordeast');
});

test('the sitemap lists no filtered or shared URLs', async () => {
  const xml = (await page('/sitemap.xml')).html;
  assert.doesNotMatch(xml, /[?&](view|day|time|offer|deal|q|price)=/);
});
