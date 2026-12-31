import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { audit, loadDb, provenance, reconcile, toCsv, WARNINGS } from '../scripts/audit.js';
import { changes, patch } from '../scripts/msp-2.js';
import { allBarsWithHH } from '../src/lib/data.js';
import { plan } from '../src/lib/venuecheck.js';
import { barCard } from '../src/lib/html.js';
import { nowInChicago } from '../src/lib/time.js';

const day = '2026-12-22';
const read = f => JSON.parse(readFileSync(new URL('../seed/' + f, import.meta.url)));
const { bars } = JSON.parse(readFileSync(new URL('./fixtures/bars-2026-12-22.json', import.meta.url)));
const skiplist = read('skiplist.json').skipped;
const before = JSON.stringify(bars);

// The audit must never touch the network.
const realFetch = globalThis.fetch;
globalThis.fetch = () => { throw Error('network use in audit'); };
const { raw, d1 } = loadDb(bars);
const planned = await plan(d1, new Date(`${day}T18:00:00Z`));
const rows = await audit({ bars, skiplist, day, plannedSlugs: new Map(planned.map(p => [p.slug, p])) });
globalThis.fetch = realFetch;

test('totals reconcile with the Dec 22 baseline of 241 listed venues', () => {
  const t = reconcile(rows, planned.length);
  assert.deepEqual([t.rows, t.listed, t.closed], [243, 241, 2]);
  assert.deepEqual(t.claim, { current: 0, recheck: 202, unknown: 39 }); // matches scripts/check-counts.js
  assert.equal(t.checkable + t.unreachable, 241);
  assert.equal(t.live_reviewed, 0);
  assert.throws(() => reconcile(rows.map((r, i) => i ? r : { ...r, claim: 'bogus' }), 0), /do not reconcile/);
});

test('no confirmations are invented: nothing is current or live-reviewed', () => {
  assert.equal(JSON.stringify(bars), before);
  assert.ok(rows.every(r => r.claim !== 'current' && !/reviewed|confirmed/.test(r.live_check)));
  assert.ok(rows.filter(r => r.status === 'listed').every(r => r.needs_human === 'yes'));
});

test('unreachable venues are separated from checkable ones', () => {
  const dead = rows.filter(r => r.live_check.startsWith('unreachable')).map(r => r.slug).sort();
  assert.deepEqual(dead, ['dustys-bar', 'grumpys-northeast', 'maynards', 'white-bear-bar']); // no site / http only
  assert.ok(planned.every(p => !dead.includes(p.slug)));
});

test('one row per venue and prepared MSP-2 repairs are referenced, not re-proposed', () => {
  assert.equal(new Set(rows.map(r => r.slug)).size, rows.length);
  const prepared = rows.filter(r => r.warnings.includes('repair-prepared'));
  assert.deepEqual(prepared.map(r => r.slug).sort(), changes.map(c => c.slug).sort());
  assert.ok(prepared.every(r => /existing|reviewed MSP-2 repair/.test(r.next_action)));
  const conflict = rows.filter(r => r.warnings.includes('skiplist-conflict')).map(r => r.slug);
  assert.deepEqual(conflict, ['kims-uptown']); // skiplisted closed, still listed until MSP-2 lands
});

test('every warning has a rule and field, and every card warning maps to a code', () => {
  const now = nowInChicago(new Date(`${day}T18:00:00Z`));
  const ui = Object.fromEntries(Object.entries(WARNINGS).filter(([, w]) => w.ui).map(([k, w]) => [w.ui, k]));
  for (const r of rows) {
    for (const code of r.warnings.split(' ').filter(Boolean)) assert.ok(WARNINGS[code]?.rule && WARNINGS[code].field, code);
    if (r.ui_warning) assert.ok(r.warnings.split(' ').includes(ui[r.ui_warning]), `${r.slug}: ${r.ui_warning}`);
  }
  assert.ok(now);
});

test('closed venues cannot appear in the live shortlist or the check plan', async () => {
  const closed = bars.filter(b => b.closed).map(b => b.slug);
  assert.deepEqual(closed.sort(), ['palmers-bar', 'russells-grand']);
  const live = await allBarsWithHH(d1);
  assert.equal(live.length, 241);
  assert.ok(live.every(b => !closed.includes(b.slug) && !b.closed));
  assert.ok(planned.every(p => !closed.includes(p.slug)));
  // Their own page still renders, but as closed with no open status.
  const card = barCard({ ...bars.find(b => b.slug === 'russells-grand'), hh: bars.find(b => b.slug === 'russells-grand').hh }, nowInChicago(new Date(`${day}T18:00:00Z`)));
  assert.match(card, /Permanently closed/);
});

test('MSP-2 applies to the seed snapshot, drops Kim’s from the shortlist, and rolls back', async () => {
  const run = undo => { raw.exec('BEGIN'); try { for (const { sql, args } of patch(undo)) raw.prepare(sql).all(...args); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } };
  const snap = () => JSON.stringify([raw.prepare('SELECT * FROM bars ORDER BY slug').all(), raw.prepare('SELECT bar_id, dow_mask, start_min, end_min, deals FROM happy_hours ORDER BY bar_id, start_min, dow_mask, deals').all()])
    .replaceAll('"closed_note":""', '"closed_note":null'); // rollback restores '' where the seed has NULL
  const original = snap();
  run(false);
  const applied = snap();
  assert.equal((await allBarsWithHH(d1)).length, 240);
  assert.ok(!(await allBarsWithHH(d1)).some(b => b.slug === 'kims-uptown'));
  run(false); // idempotent
  assert.ok(snap() === applied);
  run(true);
  run(true);
  assert.equal((await allBarsWithHH(d1)).length, 241);
  assert.ok(snap() === original);
});

test('provenance never calls a seed an approved D1 export', () => {
  const path = new URL('./fixtures/bars-2026-12-22.json', import.meta.url).pathname;
  assert.match(provenance(path, []).kind, /NOT an approved D1 export/);
  assert.match(provenance(path, ['--d1-export']).kind, /NOT an approved/);
  assert.match(provenance(path, ['--d1-export', '--approved-by', 'Adam']).kind, /approved D1 export \(approved by Adam\)/);
});

test('CSV escapes commas, quotes and newlines', () => {
  const csv = toCsv([{ slug: 'a', name: 'He said "hi", ok', deal: 'x\ny' }]);
  assert.match(csv, /"He said ""hi"", ok"/);
  assert.match(csv, /"x\ny"/);
});
