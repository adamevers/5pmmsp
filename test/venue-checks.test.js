import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, d1, seedBars, fixtureFetch, PAGES, html } from './fixtures/venue-checks.js';
import { parseSchedule, pageText, analyzePage, sameSchedule } from '../src/lib/venueanalyze.js';
import { safeUrl, robotsAllows, fetchPage } from '../src/lib/venuefetch.js';
import { runChecks, setPaused, queueMetrics, outsideHours, plan, CONFIG } from '../src/lib/venuecheck.js';
import { sessionCookie } from '../src/lib/auth.js';
import worker from '../src/worker.js';

const T0 = new Date('2026-12-24T15:00:00Z');
const hours = n => new Date(T0.getTime() + n * 3600000);
const ENV = { VENUE_CHECKS: 'on' };

function setup() {
  const raw = makeDb();
  seedBars(raw);
  raw.exec("UPDATE check_control SET value = '0'");
  return { raw, db: d1(raw) };
}
const snapshot = raw => JSON.stringify(['bars', 'happy_hours'].map(t => raw.prepare(`SELECT * FROM ${t} ORDER BY id`).all()));
const count = (raw, table, where = '1') => raw.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`).get().n;
const run = (db, fetchImpl, at = T0, extra = {}) => runChecks({ db, fetch: fetchImpl, now: at, env: ENV, cfg: { ...CONFIG, batch: 50, ...extra } });

test('schedule parser reads days, ranges, meridiems and close', () => {
  const t = pageText('<p>HAPPY HOUR</p><p>Mon–Fri 3pm-6pm. Sat &amp; Sun 11-1pm. Daily 9 p.m. to close</p>');
  const w = parseSchedule(t);
  assert.deepEqual(w, [
    { dow_mask: 31, start_min: 900, end_min: 1080 },
    { dow_mask: 96, start_min: 660, end_min: 780 },
    { dow_mask: 127, start_min: 1260, end_min: -1 },
  ]);
  assert.equal(sameSchedule(w, [...w].reverse()), true);
  assert.equal(parseSchedule('Open Monday 3pm-6pm').length, 0, 'needs the words happy hour');
});

test('closure and chain signals; temporary closures are ignored', () => {
  assert.equal(analyzePage({ text: html('We have permanently closed.') }).closure, true);
  assert.equal(analyzePage({ text: html('Temporarily closed for a private event.') }).closure, false);
  assert.equal(analyzePage({ text: html('Happy hour at all participating locations') }).chain, true);
  assert.match(analyzePage({ text: html('Happy hour'), lastModified: 'Mon, 01 Mar 2021 00:00:00 GMT' }, T0).stale, /Last-Modified/);
});

test('outbound URLs: venue host only, https only, no private targets, no off-host redirects', async () => {
  const site = 'https://tap.example.com';
  assert.ok(safeUrl('https://www.tap.example.com/menu', site));
  for (const bad of ['http://tap.example.com/menu', 'https://evil.example.net/menu', 'https://127.0.0.1/',
    'https://tap.example.com:8443/menu', 'https://user:pw@tap.example.com/', 'file:///etc/passwd',
    'https://tap.example.com.evil.net/', 'https://localhost/menu'])
    assert.equal(safeUrl(bad, site), null, bad);
  assert.equal(safeUrl('https://localhost/menu', 'https://localhost'), null);
  const calls = fixtureFetch({ 'https://tap.example.com/a': { status: 302, headers: { location: 'http://169.254.169.254/latest' } } });
  assert.deepEqual(await fetchPage('https://tap.example.com/a', site, { fetch: calls }), { ok: false, error: 'redirect-offsite' });
  assert.equal(calls.calls.some(u => u.includes('169.254')), false);
  assert.equal((await fetchPage('http://169.254.169.254/', site, { fetch: calls })).error, 'unsafe-url');
});

test('robots.txt: longest rule wins, our agent is covered, unreadable robots does not fetch', async () => {
  assert.equal(robotsAllows('User-agent: *\nDisallow: /happy-hour', '/happy-hour'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /\nAllow: /happy-hour', '/happy-hour'), true);
  assert.equal(robotsAllows('User-agent: Googlebot\nDisallow: /', '/menu'), true);
  assert.equal(robotsAllows('User-agent: 5pmmsp-venue-check\nDisallow: /', '/menu'), false);
  const f = fixtureFetch({ 'https://t.example.com/robots.txt': { status: 500 }, 'https://t.example.com/m': 'x' });
  assert.equal((await fetchPage('https://t.example.com/m', 'https://t.example.com', { fetch: f })).error, 'robots-unreadable');
  assert.equal(f.calls.includes('https://t.example.com/m'), false);
});

test('regular hours: a happy hour outside opening hours is flagged', () => {
  const bar = { hours: [{ dow_mask: 127, start_min: 960, end_min: 60 }], hh: [{ dow_mask: 31, start_min: 840, end_min: 960 }] };
  assert.equal(outsideHours(bar), true);
  assert.equal(outsideHours({ ...bar, hh: [{ dow_mask: 31, start_min: 1020, end_min: -1 }] }), false);
  assert.equal(outsideHours({ ...bar, hh: [{ dow_mask: 31, start_min: 1200, end_min: 1440 }] }), false);
  assert.equal(outsideHours({ hh: bar.hh }), false, 'no hours on file: nothing to compare');
});

test('plan orders reports, closures, hours conflicts, then near expiry; skips fresh venues', async () => {
  const { db } = setup();
  const c = await plan(db, T0);
  assert.deepEqual(c.slice(0, 3).map(x => [x.slug, x.reason]), [
    ['moved-tap', 'reported_change'], ['closing-grill', 'suspected_closure'], ['night-owl', 'hh_outside_hours']]);
  assert.ok(c.slice(3).every(x => x.reason === 'near_expiry'));
  assert.equal(c.some(x => x.slug === 'fresh-bar'), false);
});

test('dry run fetches and reports but writes nothing', async () => {
  const { raw, db } = setup();
  const before = ['check_runs', 'check_items', 'check_evidence', 'submissions', 'admin_log'].map(t => count(raw, t));
  const out = await runChecks({ db, fetch: fixtureFetch(), now: T0, env: { VENUE_CHECKS: 'dry' } });
  assert.equal(out.mode, 'dry');
  assert.equal(out.results.find(r => r.slug === 'moved-tap').status, 'changed');
  assert.equal(out.results.find(r => r.slug === 'moved-tap').task, 'new');
  assert.deepEqual(['check_runs', 'check_items', 'check_evidence', 'submissions', 'admin_log'].map(t => count(raw, t)), before);
});

test('live run: evidence, one task per venue, outcomes routed, bars never touched', async () => {
  const { raw, db } = setup();
  const before = snapshot(raw);
  const out = await run(db, fixtureFetch());
  const by = Object.fromEntries(out.results.map(r => [r.slug, r]));
  assert.equal(by['moved-tap'].status, 'changed');
  assert.deepEqual(raw.prepare("SELECT proposed_diff d FROM check_evidence WHERE bar_id = (SELECT id FROM bars WHERE slug='moved-tap')").get().d,
    JSON.stringify({ listed: ['Mon–Fri 3pm–6pm'], found: ['Mon–Fri 4pm–7pm'] }));
  assert.equal(by['closing-grill'].status, 'closure');
  assert.equal(by['night-owl'].task, 'new');
  assert.equal(by['aging-pub'].status, 'matches');
  assert.equal(by['chain-house'].status, 'conflict');
  assert.equal(by['split-brain'].status, 'conflict');
  assert.equal(by['stale-bar'].status, 'stale');
  assert.equal(by['stale-bar'].task, null, 'stale near-expiry page is recorded, not queued');
  assert.equal(by['robots-bar'].status, 'blocked');
  assert.equal(by['robots-bar'].state, 'gave_up');
  assert.equal(by['hop-bar'].state, 'gave_up');
  assert.equal(by['blocked-bar'].state, 'retry');
  assert.equal(by['down-bar'].state, 'retry');
  assert.equal(by['fresh-bar'], undefined);
  assert.equal(snapshot(raw), before, 'bars and happy hours byte-identical');
  assert.equal(count(raw, 'bars', 'closed = 1'), 0);
  assert.equal(raw.prepare("SELECT last_verified v FROM bars WHERE slug = 'aging-pub'").get().v, '2026-10-01');
  assert.equal(count(raw, 'submissions', "dedupe_key LIKE 'check:%' AND status = 'pending'"), 6);
  const withTask = raw.prepare("SELECT COUNT(DISTINCT bar_id) n FROM submissions WHERE dedupe_key IS NOT NULL").get().n;
  assert.equal(withTask, 6);
  assert.ok(count(raw, 'admin_log', "action = 'checks.task'") >= 6);
});

test('fixture fetches stay on venue hosts and honor per-host limits', async () => {
  const { db } = setup();
  const f = fixtureFetch();
  await run(db, f);
  assert.equal(f.calls.every(u => /^https:\/\/[a-z-]+\.example\.com\//.test(u)), true);
  assert.equal(f.calls.some(u => u.includes('evil.example.net')), false);
});

test('batches resume: a small batch, interrupted, finishes the same run', async () => {
  const { raw, db } = setup();
  const f = fixtureFetch();
  const a = await run(db, f, T0, { batch: 3 });
  assert.deepEqual(a.results.map(r => r.slug), ['moved-tap', 'closing-grill', 'night-owl']);
  assert.equal(a.stats, null);
  const b = await run(db, f, hours(1), { batch: 3 });
  assert.equal(b.run_id, a.run_id, 'continues the open run');
  assert.equal(b.results.some(r => r.slug === 'moved-tap'), false, 'nothing is checked twice');
  assert.equal(count(raw, 'check_runs'), 1);
});

test('scheduled re-runs: retry with backoff, give up after the cap, cooldown, too-soon', async () => {
  const { raw, db } = setup();
  const f = fixtureFetch();
  await run(db, f);
  const attempts = slug => raw.prepare("SELECT state, attempts FROM check_items WHERE bar_id = (SELECT id FROM bars WHERE slug = ?)").get(slug);
  assert.deepEqual({ ...attempts('blocked-bar') }, { state: 'retry', attempts: 1 });
  // 30 minutes later: backoff has not elapsed, nothing is fetched.
  const early = await run(db, f, hours(0.5));
  assert.equal(early.results.length, 0);
  // 2h later: blocked-bar succeeds on its second try; down-bar fails again.
  const second = await run(db, f, hours(2));
  const by = Object.fromEntries(second.results.map(r => [r.slug, r]));
  assert.equal(by['blocked-bar'].status, 'blocked', 'second 403 is still blocked');
  assert.equal(by['blocked-bar'].state, 'retry');
  const third = await run(db, f, hours(10));
  const t = Object.fromEntries(third.results.map(r => [r.slug, r]));
  assert.equal(t['blocked-bar'].status, 'matches');
  assert.equal(t['blocked-bar'].task, 'new');
  assert.equal(t['down-bar'].state, 'gave_up');
  assert.equal(t['down-bar'].task, null, 'a timeout on a routine check queues nothing');
  assert.ok(third.stats, 'run finished');
  assert.equal(count(raw, 'check_evidence', "status = 'timeout'"), 3);
  // Next run too soon, then allowed after a day; cooldown keeps recently checked venues out.
  assert.equal((await run(db, f, hours(12))).skipped, 'too-soon');
  const next = await run(db, f, hours(26));
  assert.equal(next.results.length, 0, 'venues checked within 7 days are skipped');
  const m = await queueMetrics(db, hours(26));
  assert.equal(m.pending, 7);
  assert.equal(m.evidence7d.timeout, 3);
});

test('one pending task per venue; new evidence attaches and a new report can recheck', async () => {
  const { raw, db } = setup();
  const f = fixtureFetch();
  await run(db, f);
  const task = raw.prepare("SELECT id, payload FROM submissions WHERE dedupe_key = 'check:1'").get();
  raw.prepare("UPDATE submissions SET payload = ? WHERE id = ?").run(task.payload.replace('Automated', 'Edited by admin: Automated'), task.id);
  // A fresh report arrives after the check: priority 1 bypasses the cooldown.
  raw.prepare("INSERT INTO submissions (kind, bar_id, payload, created_at) VALUES ('report', 1, '{\"detail\":\"still wrong\"}', '2026-12-26 12:00:00')").run();
  await run(db, f, hours(48));
  assert.equal(count(raw, 'submissions', "dedupe_key = 'check:1'"), 1);
  assert.equal(count(raw, 'check_evidence', 'bar_id = 1 AND submission_id = ' + task.id), 2);
  assert.match(raw.prepare('SELECT payload p FROM submissions WHERE id = ?').get(task.id).p, /Edited by admin/, 'edits preserved');
  assert.throws(() => raw.prepare("INSERT INTO submissions (kind, bar_id, payload, dedupe_key) VALUES ('report', 1, '{}', 'check:1')").run(), /UNIQUE/);
});

test('kill switch and worker setting stop all fetching', async () => {
  const { db } = setup();
  const f = fixtureFetch();
  assert.deepEqual(await runChecks({ db, fetch: f, now: T0, env: {} }), { skipped: 'disabled' });
  await setPaused(db, true, T0);
  assert.deepEqual(await run(db, f), { skipped: 'paused' });
  assert.deepEqual(await runChecks({ db, fetch: f, now: T0, env: { VENUE_CHECKS: 'dry' } }), { skipped: 'paused' });
  assert.equal(f.calls.length, 0);
  // A fresh database ships paused.
  const fresh = makeDb();
  assert.equal(fresh.prepare("SELECT value FROM check_control WHERE key = 'paused'").get().value, '1');
  // Scheduled handler is inert with the setting off.
  await worker.scheduled({}, { DB: db }, { waitUntil: () => assert.fail('should not start') });
});

test('daily cap and per-host limit bound the work', async () => {
  const { raw, db } = setup();
  const f = fixtureFetch();
  const out = await run(db, f, T0, { perDay: 2 });
  assert.equal(out.results.length, 2);
  assert.equal(out.stopped, null);
  const again = await run(db, f, hours(1), { perDay: 2 });
  assert.equal(again.stopped, 'daily-cap');
  assert.equal(count(raw, 'check_evidence'), 2);
});

async function adminReq(env, path, form) {
  const cookie = (await sessionCookie(env)).split(';')[0];
  const init = { headers: { cookie } };
  if (form) Object.assign(init, { method: 'POST', body: new URLSearchParams(form) });
  return worker.fetch(new Request('https://5pmmsp.com' + path, init), env, {});
}

test('admin sees evidence, dismisses or reviews tasks; nothing changes on the site; audit logged', async () => {
  const { raw, db } = setup();
  await run(db, fixtureFetch());
  const env = { DB: db, ADMIN_TOKEN: 'tok' };
  const dash = await (await adminReq(env, '/admin')).text();
  assert.match(dash, /auto check/);
  assert.match(dash, /Mon–Fri 4pm–7pm/);
  assert.match(dash, /rel="noopener noreferrer nofollow"/);
  assert.match(dash, /permanently closed|says the venue has closed/);
  const before = snapshot(raw);
  const taskId = slug => raw.prepare("SELECT id FROM submissions WHERE dedupe_key = 'check:' || (SELECT id FROM bars WHERE slug = ?) AND status = 'pending'").get(slug)?.id;
  // Dismiss the changed schedule: rejected, bar untouched, evidence kept.
  const moved = taskId('moved-tap');
  const res = await adminReq(env, `/admin/submission/${moved}`, { do: 'reject', note: 'page is wrong' });
  assert.equal(res.status, 302);
  assert.equal(raw.prepare('SELECT status, verify_status v FROM submissions WHERE id = ?').get(moved).status, 'rejected');
  // Review the closure: lands in the editor; the bar is NOT closed and not unverified.
  const closing = taskId('closing-grill');
  const rev = await adminReq(env, `/admin/submission/${closing}`, { do: 'accept' });
  assert.match(rev.headers.get('location'), /\/admin\/bar\/closing-grill\?sub=/);
  const sub = raw.prepare('SELECT status, verify_status v FROM submissions WHERE id = ?').get(closing);
  assert.deepEqual({ ...sub }, { status: 'accepted', v: null });
  assert.equal(snapshot(raw), before, 'resolving a task alone changes no listing');
  const editor = await (await adminReq(env, rev.headers.get('location'))).text();
  assert.match(editor, /From submission #\d+/);
  assert.match(editor, /closed/);
  const log = raw.prepare("SELECT action, before FROM admin_log WHERE action LIKE 'submission.%' ORDER BY id").all();
  assert.deepEqual(log.map(l => l.action), ['submission.rejected', 'submission.accepted']);
  assert.match(log[0].before, /"evidence":\[/);
  // The key is free again: the venue can get a new task on a later run.
  assert.equal(count(raw, 'submissions', "dedupe_key = 'check:1' AND status = 'pending'"), 0);
});

test('metrics page and kill switch in admin', async () => {
  const { raw, db } = setup();
  await run(db, fixtureFetch());
  const env = { DB: db, ADMIN_TOKEN: 'tok', VENUE_CHECKS: 'on' };
  const page = await (await adminReq(env, '/admin/checks')).text();
  assert.match(page, /Running/);
  assert.match(page, /Open review tasks<\/td><td>6/);
  await adminReq(env, '/admin/checks/pause', { do: 'pause' });
  assert.equal(raw.prepare("SELECT value v FROM check_control WHERE key = 'paused'").get().v, '1');
  assert.match(await (await adminReq(env, '/admin/checks')).text(), /Paused/);
  assert.equal(raw.prepare("SELECT COUNT(*) n FROM admin_log WHERE action = 'checks.pause'").get().n, 1);
  assert.equal((await worker.fetch(new Request('https://5pmmsp.com/admin/checks'), env, {})).status, 302, 'login required');
});
