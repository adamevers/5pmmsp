import test from 'node:test';
import assert from 'node:assert/strict';
import { dealCheck, dealSource, todayChicago } from '../src/lib/verification.js';
import { checkDetails, trustChip } from '../src/lib/html.js';
import { barFromForm } from '../src/lib/adminform.js';
import { barsFromRows } from '../scripts/export.js';
import { emitSql } from '../scripts/seed.js';

const hh = { dow_mask: 1, start_min: 900, end_min: 1080, deals: '$5 taps' };
const bar = {
  name: 'Tap', city: 'minneapolis', neighborhood: 'nordeast', address: null,
  lat: 45, lng: -93, website: 'https://tap.example', verified: 1,
  deal_source: 'https://www.tap.example/menu', last_verified: '2026-09-23', hh: [hh],
};
const check = fields => dealCheck({ ...bar, ...fields }, '2026-12-22');

test('90 Chicago calendar days inclusive, independent of operating hours', () => {
  assert.equal(check({}).state, 'current');
  assert.equal(check({ last_verified: '2026-12-22' }).state, 'current');
  assert.deepEqual(check({ last_verified: '2026-09-22', hours: [hh] }),
    { state: 'recheck', date: '2026-09-22', source: bar.deal_source, menu: null });
  assert.equal(check({ closed: 1 }).state, 'recheck');
  assert.equal(dealCheck({ hours: [hh] }).state, 'unknown');
});

test('missing, impossible, noncanonical and future dates never display as checks', () => {
  for (const last_verified of [null, '', '2026-11-31', '2026-2-01', '2026-12-23', 'bad']) {
    assert.equal(check({ last_verified }).date, null);
    assert.equal(check({ last_verified }).state, 'recheck');
  }
});

test('reject missing evidence, partial windows, unsafe and unrelated links', () => {
  for (const deal_source of [null, '/menu', 'javascript:alert(1)',
    'https://tap.example.evil.org/menu', 'https://user@tap.example/hh']) {
    assert.equal(check({ deal_source }).source, null);
    assert.equal(check({ deal_source }).state, 'recheck');
  }
  const legacy = check({ website: bar.deal_source, deal_source: null });
  assert.equal(legacy.menu, bar.deal_source);
  assert.equal(legacy.state, 'recheck');
  for (const fields of [{ website: '' }, { verified: 0 }, { hh: [] },
    { hh: [hh, { ...hh, deals: ' ' }] }, { hh: [{ ...hh, start_min: null }] },
    { website: 'https://yelp.com', deal_source: 'https://yelp.com/tap' }]) {
    assert.equal(check(fields).state, 'recheck');
  }
});

test('hours edits preserve checks, deal corrections retain history until explicit recheck', () => {
  const form = new URLSearchParams({
    ...bar, address: '', hh0d0: 'on', hh0s: '15:00', hh0e: '18:00', hh0deals: hh.deals,
    ho0d0: 'on', ho0s: '10:00', ho0e: '22:00',
  });
  form.delete('verified');
  const save = before => barFromForm(form, 'tap', before);
  assert.equal(save(bar).bar.verified, 1);
  form.set('hh0deals', '$6 taps');
  form.set('last_verified', '');
  const corrected = save(bar).bar;
  assert.equal(corrected.verified, 0);
  assert.equal(corrected.last_verified, bar.last_verified);
  const [snapshot] = barsFromRows([corrected], []);
  assert.equal(snapshot.deal_source, bar.deal_source);
  assert.match(emitSql([snapshot]), /'2026-09-23', 'https:\/\/www.tap.example\/menu'/);
  form.set('verified', 'on');
  assert.ok(save(bar).errors.length);
  form.set('last_verified', todayChicago());
  const result = save(bar);
  assert.deepEqual(result.errors, []);
  assert.equal(dealCheck({ ...result.bar, hh: [{ ...hh, deals: '$6 taps' }] }).state, 'current');
});

test('to-close (-1) windows stay verifiable and one bad hours row keeps the rest', async () => {
  assert.equal(check({ hh: [{ ...hh, end_min: -1 }] }).state, 'current');
  assert.equal(check({ hh: [{ ...hh, end_min: -2 }] }).state, 'recheck');
  const { allBarsWithHH } = await import('../src/lib/data.js');
  const row = { id: 1, slug: 's', name: 'Tap', closed: 0, verified: 1, website: bar.website,
    deal_source: bar.deal_source, last_verified: todayChicago(),
    hours: JSON.stringify([{ dow_mask: 1, start_min: 600, end_min: -1 }, { dow_mask: 0, start_min: 1, end_min: 2 }]) };
  const db = { prepare: q => ({ all: async () => ({ results: /bars/.test(q) ? [row] : [{ bar_id: 1, ...hh }] }) }) };
  const [b] = await allBarsWithHH(db);
  assert.equal(b.hours.length, 1);
  assert.equal(b.check.state, 'current');
});

test('MSP-26: the https homepage of the bar\'s own host is a deal source', () => {
  const src = (website, deal_source) => dealSource({ website, deal_source });
  const home = 'https://example-bar.com/';
  assert.equal(src('https://example-bar.com', home), home);
  assert.equal(src('https://example-bar.com', 'https://example-bar.com'), home);
  assert.equal(src('https://example-bar.com/', 'https://www.example-bar.com'), 'https://www.example-bar.com/');
  assert.equal(src('https://www.example-bar.com/happy-hour', 'HTTPS://Example-Bar.com'), home);
  assert.equal(src('http://example-bar.com', home), home);
  for (const refused of ['https://other-bar.com/', 'https://example-bar.com.evil.org/',
    'http://example-bar.com/', 'https://example-bar.com:8443/']) {
    assert.equal(src('https://example-bar.com', refused), null, refused);
  }
  for (const social of ['https://www.facebook.com/', 'https://instagram.com/', 'https://linktr.ee/']) {
    assert.equal(src(social, social), null, social);
    assert.equal(src('https://example-bar.com', social), null, social);
  }
});

test('MSP-26: only deal_source is read; website alone never makes a bar current', () => {
  const home = { website: 'https://tap.example', last_verified: '2026-12-20' };
  const checked = check({ ...home, deal_source: 'https://tap.example/' });
  assert.deepEqual(checked, { state: 'current', date: '2026-12-20', source: 'https://tap.example/', menu: null });
  for (const deal_source of [null, undefined, '']) {
    assert.deepEqual(check({ ...home, deal_source }), { state: 'recheck', date: '2026-12-20', source: null, menu: null });
  }
  // A homepage source still needs the rest: flag, fresh date, complete windows.
  for (const fields of [{ verified: 0 }, { last_verified: '2026-09-22' }, { hh: [] }, { closed: 1 }]) {
    assert.equal(check({ ...home, deal_source: 'https://tap.example/', ...fields }).state, 'recheck');
  }
});

test('MSP-26: a homepage source shows and links like a menu page', () => {
  const view = deal_source => {
    const b = { ...bar, last_verified: '2026-12-20', deal_source };
    b.check = dealCheck(b, '2026-12-22');
    return trustChip(b) + checkDetails(b);
  };
  const menu = view('https://tap.example/menu'), home = view('https://tap.example/');
  assert.match(home, /<a href="https:\/\/tap\.example\/" target="_blank" rel="noopener noreferrer">Deal source ↗<\/a>/);
  assert.equal(home, menu.replace('https://tap.example/menu', 'https://tap.example/'));
  assert.doesNotMatch(view(null), /<a /);
});

test('MSP-27: any https page on the bar\'s own host is a deal source', () => {
  const src = (website, deal_source) => dealSource({ website, deal_source });
  const page = 'https://example-bar.com/locations/st-anthony/';
  assert.equal(src('https://example-bar.com', page), page);
  assert.equal(src('https://example-bar.com', 'https://www.example-bar.com/locations/st-anthony/'), 'https://www.example-bar.com/locations/st-anthony/');
  assert.equal(src('https://example-bar.com', page + '?loc=2'), page + '?loc=2');
  assert.equal(src('https://example-bar.com', 'https://example-bar.com/about'), 'https://example-bar.com/about');
  assert.equal(src('https://example-bar.com', 'https://example-bar.com/?page=hh'), 'https://example-bar.com/?page=hh');
  for (const refused of ['https://other-bar.com/locations/st-anthony/', 'http://example-bar.com/locations/st-anthony/',
    'https://example-bar.com.evil.org/locations/', 'https://example-bar.com:8443/x', 'https://user@example-bar.com/x']) {
    assert.equal(src('https://example-bar.com', refused), null, refused);
  }
  assert.equal(src('https://www.facebook.com/tap', 'https://www.facebook.com/tap/about'), null);
  assert.equal(src('https://example-bar.com', 'https://www.instagram.com/tap/'), null);
});

test('MSP-27: a bar with an own-site location page as deal_source is current; without it, not', () => {
  const own = { website: 'https://tap.example', last_verified: '2026-12-20' };
  const checked = check({ ...own, deal_source: 'https://tap.example/locations/st-anthony/' });
  assert.deepEqual(checked, { state: 'current', date: '2026-12-20', source: 'https://tap.example/locations/st-anthony/', menu: null });
  assert.equal(check({ ...own, deal_source: null }).state, 'recheck');
});
