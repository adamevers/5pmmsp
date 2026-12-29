import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { changes, patch } from '../scripts/msp-2.js';
import { isActive } from '../src/lib/time.js';
import worker from '../src/worker.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  for (const migration of ['0001_init', '0003_hours', '0005_state_zip', '0007_closed', '0009_fav_counts']) {
    db.exec(readFileSync(new URL('../migrations/' + migration + '.sql', import.meta.url), 'utf8'));
  }
  for (const { slug, before, windows } of [...changes, { slug: 'centro-other', before: {} }]) {
    const { lastInsertRowid } = db.prepare(`INSERT INTO bars
      (slug,name,city,neighborhood,lat,lng,verified,last_verified,notes,closed_note,website)
      VALUES (?,?,'minneapolis','uptown',45,-93,1,?,?,?,'admin edit')`)
      .run(slug, slug, before.last_verified ?? '2026-08-18', before.notes ?? 'keep', before.closed_note ?? '');
    for (const [row] of windows ?? [[[31, 900, 1080, 'keep']]]) {
      db.prepare('INSERT INTO happy_hours (bar_id, dow_mask, start_min, end_min, deals) VALUES (?,?,?,?,?)').run(lastInsertRowid, ...row);
    }
  }
  return db;
}

function apply(db, undo = false) {
  db.exec('BEGIN');
  try {
    for (const { sql, args } of patch(undo)) db.prepare(sql).all(...args);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const snapshot = db => db.prepare(`SELECT b.*, h.dow_mask, h.start_min, h.end_min, h.deals
  FROM bars b LEFT JOIN happy_hours h ON b.id=h.bar_id ORDER BY slug,start_min`).all();

test('MSP-2 is repeatable in both directions and leaves unrelated edits intact', () => {
  const db = fixture();
  const original = snapshot(db);
  apply(db);
  const fixed = snapshot(db);
  assert.ok(fixed.every(b => b.website === 'admin edit'));
  const unrelated = rows => rows.filter(b => b.slug === 'centro-other');
  assert.deepEqual(unrelated(fixed), unrelated(original));
  apply(db);
  assert.deepEqual(snapshot(db), fixed);
  apply(db, true);
  apply(db, true);
  assert.deepEqual(snapshot(db), original);
});

test('MSP-2 refuses drift before correction or rollback', () => {
  for (const undo of [false, true]) {
    const db = fixture();
    if (undo) apply(db);
    db.exec("UPDATE happy_hours SET deals='new deal' WHERE bar_id=(SELECT id FROM bars WHERE slug='groveland-tap')");
    const edited = snapshot(db);
    assert.throws(() => apply(db, undo), /malformed JSON/);
    assert.deepEqual(snapshot(db), edited);
  }
});

test('MSP-2 windows respect Monday closing, day masks and event caveats', () => {
  const db = fixture();
  apply(db);
  const rows = snapshot(db);
  const active = (slug, minutes, dow = 0) => rows.some(r => r.slug === slug && isActive(r, { minutes, dow }));
  const centro = 'centro-nicollet', tap = 'groveland-tap', tom = 'tom-reids-hockey-city-pub';
  assert.equal(active(centro, 959), false);
  assert.equal(active(centro, 960, 6), true);
  assert.equal(active(centro, 960, 5), false);
  assert.equal(active(centro, 1080), false);
  assert.match(rows.find(r => r.slug === centro).deals, /\$10 Quincy Marg/);
  assert.ok(active(tap, 840, 5));
  assert.equal(active(tap, 1260), false);
  assert.ok(active(tom, 1260) && active(tom, 1379));
  assert.equal(active(tom, 1380), false);
  for (const r of rows.filter(r => r.slug === tom)) {
    assert.equal(r.dow_mask, 31);
    assert.match(r.deals, /non-event days only/);
    assert.equal(r.verified, 0);
  }
  for (const slug of [centro, tap, tom]) assert.equal(active(slug, 60, 1), false);
});

test('MSP-2 archives Kim’s outside search, roulette cards, listings and sitemap', async () => {
  const db = fixture();
  apply(db);
  const DB = { prepare(sql) {
    const stmt = db.prepare(sql);
    let args = [];
    return {
      bind(...values) { args = values; return this; },
      first: () => stmt.get(...args),
      all: () => ({ results: stmt.all(...args) }),
    };
  } };
  async function get(path) {
    const res = await worker.fetch(new Request('https://5pmmsp.com' + path), { DB }, {});
    assert.equal(res.status, 200);
    return res.text();
  }
  for (const path of ['/', '/uptown', '/minneapolis', '/monday', '/api/bars.json', '/sitemap.xml']) {
    const body = await get(path);
    // Fixture bars are 2026-08 checks: stale, so out of the sitemap (MSP-22).
    if (path !== '/sitemap.xml') assert.match(body, /centro-nicollet/);
    assert.doesNotMatch(body, /kims-uptown/);
  }
  const archived = await get('/bar/kims-uptown');
  assert.match(archived, /noindex,follow/);
  assert.match(archived, /Closed August 30, 2024/);
});
