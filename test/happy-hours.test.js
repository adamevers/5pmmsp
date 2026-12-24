import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectiveWindows, isActive, minutesLeft, nextStart, nowInChicago, windowStatus } from '../src/lib/time.js';
import { barCard, schedule } from '../src/lib/html.js';
import { parseWindows } from '../src/lib/adminform.js';

const { bars } = JSON.parse(readFileSync(new URL('../seed/bars.json', import.meta.url)));
const bySlug = slug => bars.find(b => b.slug === slug);
const at = iso => nowInChicago(new Date(iso));
const win = (dow_mask, start_min, end_min, deals) => ({ dow_mask, start_min, end_min, deals });

test('Dec 22 01:37 Chicago: all three closed venues offer their next daytime deal', () => {
  const now = at('2026-12-22T07:37Z');
  for (const slug of ['groveland-tap', 'centro-nicollet', 'tom-reids-hockey-city-pub']) {
    const bar = bySlug(slug);
    const windows = effectiveWindows(bar);
    const card = barCard(bar, now);
    assert.match(card, />Closed</);
    assert.doesNotMatch(card, /ends in|hh-pill on|card active/);
    assert.equal(windows.some(h => isActive(h, now)), false);
    const day = bar.hh.find(h => h.start_min < 1080);
    assert.equal(nextStart(windows, now).inMinutes, day.start_min - 97);
    assert.equal(windowStatus(windows, now).deal, day.deals);
  }
});

test('Tom Reid’s Thursday deal survives midnight until Friday 2 AM', () => {
  const bar = bySlug('tom-reids-hockey-city-pub');
  const windows = effectiveWindows(bar);
  const now = at('2026-12-18T07:37Z');
  assert.match(barCard(bar, now), />Open</);
  assert.match(barCard(bar, now), /data-deal>2-for-1 drink specials \(non-event days only\)/);
  assert.equal(windowStatus(windows, now).text, 'ends in 23m');
  assert.equal(windowStatus(windows, at('2026-12-18T08:00Z')).cls, 'next');
  assert.equal(windowStatus(windows, at('2026-12-17T23:00Z')).deal, '2-for-1 drink specials');
});

test('split service clips both ends, preserves breaks and skips closed days', () => {
  const hh = [win(127, 700, 1300, 'taps')];
  const hours = [win(1, 1000, 1200), win(1, 740, 840), win(1, 800, 880)];
  const windows = effectiveWindows({ hh, hours });
  assert.deepEqual(windows, [win(1, 740, 880, 'taps'), win(1, 1000, 1200, 'taps')]);
  const gap = at('2026-12-21T21:00Z');
  assert.equal(nextStart(windows, gap).inMinutes, 100);
  assert.equal(windowStatus(windows, gap).cls, 'next');
  assert.equal(windowStatus(windows, at('2026-12-22T19:00Z')).text, 'next: Mon 12:20–2:40 PM');
  assert.equal(nextStart(windows, at('2026-12-22T03:00Z')).dow, 0);
});

test('Sunday to close follows actual hours into Monday without borrowing Monday service', () => {
  const form = new URLSearchParams({ hh0d6: 'on', hh0s: '21:00', hh0close: 'on', hh0deals: 'wings' });
  const hh = parseWindows(form, 'hh', { deals: true });
  const hours = [win(64, 660, 180), win(1, 0, 240)];
  const windows = effectiveWindows({ hh, hours });
  assert.deepEqual(windows, [win(64, 1260, 180, 'wings')]);
  assert.equal(windowStatus(windows, at('2026-12-21T08:30Z')).text, 'ends in 30m');
  assert.equal(windowStatus(windows, at('2026-12-21T09:00Z')).cls, 'next');
  assert.deepEqual(effectiveWindows({ hh, hours: hours.slice(1) }), []);
  assert.equal(effectiveWindows({ hh: [win(64, 1260, 120)], hours })[0].end_min, 120);
});

test('missing hours retain advertised times without supporting any live or scheduled match', () => {
  const bar = { ...bySlug('groveland-tap'), hours: null };
  const card = barCard(bar, at('2026-12-21T22:00Z'));
  assert.match(card, /Hours unknown/);
  assert.match(card, /Advertised [^<]*unconfirmed/);        // advertised, never presented as a live window
  assert.match(schedule(bar, at('2026-12-21T22:00Z')).pills, /2–6 PM/);   // full times stay for the detail page
  assert.match(card, /data-hh="\[\]"/);
  assert.doesNotMatch(card, /Closed|ends in|next:|hh-pill on/);
  assert.deepEqual(effectiveWindows({ ...bySlug('groveland-tap'), closed: 1 }), []);
});

test('Chicago spring gap and both fall 1:30s count elapsed minutes to 3 AM', () => {
  const late = win(32, 1260, 180);
  for (const [iso, minutes] of [['2026-03-08T07:30Z', 30], ['2026-11-01T06:30Z', 150], ['2026-11-01T07:30Z', 90]]) {
    assert.equal(minutesLeft(late, at(iso)), minutes);
    assert.equal(nextStart([win(64, 180, 240)], at(iso)).inMinutes, minutes);
  }
  assert.equal(nextStart([win(64, 125, 150)], at('2026-03-08T07:30Z')).inMinutes, 7 * 1440 - 25);
});

test('legacy close wording only extends the matching deal, including a later Friday close', () => {
  const hours = [win(1, 660, 1380), win(16, 660, 60)];
  const hh = [win(17, 900, 1080, '3–6 PM and 9 PM–close'), win(17, 1260, 1380, '9 PM–close')];
  assert.deepEqual(effectiveWindows({ hh, hours }), [
    hh[0], win(1, 1260, 1380, hh[1].deals), win(16, 1260, 60, hh[1].deals),
  ]);
});

test('incomplete opening times cannot support an overnight deal', () => {
  const bar = { ...bySlug('groveland-tap'), hours: [win(127, 660, null)] };
  assert.deepEqual(effectiveWindows(bar), []);
  assert.match(barCard(bar, at('2026-12-22T04:00Z')), /Hours unknown/);
});

test('every active seed deal minute is covered by venue hours', () => {
  for (const bar of bars) {
    for (const window of effectiveWindows(bar)) {
      for (let dow = 0; dow < 7; dow++) {
        for (let minutes = 0; minutes < 1440; minutes++) {
          const now = { dow, minutes };
          if (isActive(window, now)) {
            assert.ok(bar.hours.some(h => isActive(h, now)), bar.slug);
          }
        }
      }
    }
  }
});
