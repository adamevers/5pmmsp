// Offline fixtures for venue checks: an in-memory D1 stand-in, fixture bars and
// canned venue pages. No test or script using this module touches the network.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

export function makeDb() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(new URL('../../migrations/', import.meta.url)).sort())
    if (f !== '0002_catchup.sql') db.exec(readFileSync(new URL('../../migrations/' + f, import.meta.url), 'utf8'));
  return db;
}

export const d1 = db => ({
  prepare(text) {
    const stmt = db.prepare(text);
    let args = [];
    const q = {
      bind(...v) { args = v; return q; },
      first: async () => stmt.get(...args) ?? null,
      all: async () => ({ results: stmt.all(...args) }),
      run: async () => { stmt.run(...args); return { success: true }; },
    };
    return q;
  },
  batch: async list => Promise.all(list.map(s => s.all())),
});

const HOURS = JSON.stringify([{ dow_mask: 127, start_min: 960, end_min: 60 }]); // 4pm–1am daily
const WEEKDAY_3_6 = [31, 900, 1080, '$5 taps'];

// slug, website host, [hh rows], extra columns
export const BARS = [
  { slug: 'moved-tap', last_verified: '2026-11-20' },
  { slug: 'closing-grill', last_verified: '2026-11-20' },
  { slug: 'night-owl', hours: HOURS, hh: [[31, 840, 960, '$4 wells']], last_verified: '2026-11-20' },
  { slug: 'aging-pub', last_verified: '2026-10-01' },
  { slug: 'chain-house', last_verified: '2026-10-01' },
  { slug: 'split-brain', last_verified: '2026-10-01' },
  { slug: 'blocked-bar', last_verified: '2026-10-01' },
  { slug: 'down-bar', last_verified: '2026-10-01' },
  { slug: 'robots-bar', last_verified: '2026-10-01' },
  { slug: 'stale-bar', last_verified: '2026-10-01' },
  { slug: 'hop-bar', last_verified: '2026-10-01' },
  { slug: 'fresh-bar', last_verified: '2026-12-10' }, // no reason to check
];

export function seedBars(db) {
  for (const b of BARS) {
    const { lastInsertRowid } = db.prepare(`INSERT INTO bars
      (slug,name,city,neighborhood,lat,lng,website,verified,last_verified,deal_source,hours)
      VALUES (?,?,'minneapolis','uptown',45,-93,?,1,?,?,?)`)
      .run(b.slug, b.slug, `https://${b.slug}.example.com`, b.last_verified,
        `https://${b.slug}.example.com/happy-hour`, b.hours ?? null);
    db.prepare('INSERT INTO happy_hours (bar_id, dow_mask, start_min, end_min, deals) VALUES (?,?,?,?,?)').run(lastInsertRowid, ...(b.hh?.[0] ?? WEEKDAY_3_6));
  }
  const id = slug => db.prepare('SELECT id FROM bars WHERE slug = ?').get(slug).id;
  const report = (slug, detail) => db.prepare("INSERT INTO submissions (kind, bar_id, payload, created_at) VALUES ('report', ?, ?, '2026-12-20 12:00:00')")
    .run(id(slug), JSON.stringify({ detail, slug }));
  report('moved-tap', 'Happy hour moved to 4-7');
  report('closing-grill', 'I think they closed last month');
  // Real example hosts must not exist as example.com subdomains: all of them are fixtures.
}

export const html = body => `<html><body><h1>Menu</h1>${body}</body></html>`;
const HH = (days, time) => html(`<p>Happy Hour ${days} ${time}. $5 taps.</p>`);

/** Fixture pages keyed by URL. Missing = 404. A function receives the call number. */
export const PAGES = {
  'https://moved-tap.example.com/happy-hour': HH('Mon–Fri', '4pm-7pm'),
  'https://closing-grill.example.com/happy-hour': html('<p>Happy Hour Mon-Fri 3-6pm.</p><p>We have permanently closed. Thank you, Uptown!</p>'),
  'https://night-owl.example.com/happy-hour': HH('Mon–Fri', '2pm-4pm'),
  'https://aging-pub.example.com/happy-hour': HH('Mon–Fri', '3pm-6pm'),
  'https://chain-house.example.com/happy-hour': html('<p>Happy Hour Mon–Fri 3pm-6pm at all participating locations.</p>'),
  'https://split-brain.example.com/happy-hour': HH('Mon–Fri', '3pm-6pm'),
  'https://split-brain.example.com/': HH('Mon–Fri', '5pm-8pm'),
  'https://blocked-bar.example.com/happy-hour': n => n < 2 ? { status: 403 } : HH('Mon–Fri', '3pm-6pm'),
  'https://down-bar.example.com/happy-hour': () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); },
  'https://stale-bar.example.com/happy-hour': { body: HH('Mon–Fri', '3pm-6pm'), headers: { 'last-modified': 'Mon, 01 Mar 2021 00:00:00 GMT' } },
  'https://hop-bar.example.com/happy-hour': { status: 302, headers: { location: 'https://evil.example.net/happy-hour' } },
  'https://robots-bar.example.com/robots.txt': 'User-agent: *\nDisallow: /happy-hour',
  'https://robots-bar.example.com/happy-hour': HH('Mon–Fri', '3pm-6pm'),
};

/** A fetch stand-in over PAGES. `calls` lists every URL requested. */
export function fixtureFetch(pages = PAGES) {
  const calls = [], counts = new Map();
  const fn = async (url, opts = {}) => {
    calls.push(url);
    const n = counts.get(url) ?? 0;
    counts.set(url, n + 1);
    let page = pages[url];
    if (typeof page === 'function') page = page(n);
    if (page === undefined) page = { status: 404 };
    if (typeof page === 'string') page = { body: page };
    const { status = 200, body = '', headers = {} } = page;
    return new Response(body, { status, headers: { 'content-type': 'text/html', ...headers } });
  };
  fn.calls = calls;
  return fn;
}
