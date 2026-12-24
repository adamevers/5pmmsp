// Bounded, resumable venue checks (docs/venue-checks.md). Writes only to check_*
// tables, admin_log and review tasks (submissions). It never touches bars or
// happy_hours: verification dates move only when an admin saves the editor.
import { TO_CLOSE } from './time.js';
import { allBarsWithHH, barBySlug } from './data.js';
import { FRESH_DAYS, checkedDate } from './verification.js';
import { fetchPage, safeUrl } from './venuefetch.js';
import { decide } from './venueanalyze.js';

export const CONFIG = {
  batch: 8,            // venues per invocation
  perHost: 2,          // venues per host per invocation
  perDay: 40,          // checks per rolling 24h, across runs
  maxAttempts: 3,
  backoffMin: [60, 360, 1440],
  minRunHours: 20,     // gap between run starts
  runMaxDays: 3,       // an open run older than this is closed
  cooldownDays: 7,     // skip venues checked more recently, unless newly reported
  maxPending: 25,      // at this many open tasks only reports and closures proceed
  planMax: 200,
  nearExpiryDays: 14,
};
export const PRIORITY = { reported_change: 1, suspected_closure: 2, hh_outside_hours: 3, near_expiry: 4 };
const PERMANENT = new Set(['unsafe-url', 'robots-disallow', 'unsupported-type', 'redirect-offsite',
  'too-large', 'too-many-redirects', 'http-404', 'http-410']);
const CLOSURE_WORDS = /\b(closed|closing|shut ?down|out of business|gone)\b/i;

const stamp = d => d.toISOString().slice(0, 19).replace('T', ' ');
const plus = (d, minutes) => new Date(d.getTime() + minutes * 60000);
const chicagoDay = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(d);
const sql = (db, text, ...args) => db.prepare(text).bind(...args);

export const mode = env => ({ on: 'live', dry: 'dry' })[env?.VENUE_CHECKS] || 'off';
export const isPaused = async db =>
  (await sql(db, "SELECT value FROM check_control WHERE key = 'paused'").first())?.value !== '0';

export async function setPaused(db, paused, now = new Date()) {
  await db.batch([
    sql(db, `INSERT INTO check_control (key, value, updated_at) VALUES ('paused', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      paused ? '1' : '0', stamp(now)),
    sql(db, 'INSERT INTO admin_log (action, subject, after) VALUES (?, ?, ?)',
      paused ? 'checks.pause' : 'checks.resume', 'venue-checks', JSON.stringify({ paused })),
  ]);
}

// ---------- planning ----------

/** True when some happy hour window starts or ends outside regular hours. */
export function outsideHours(bar) {
  if (!bar.hours?.length) return false;
  const open = (d, m) => bar.hours.some(h => {
    const overnight = h.end_min <= h.start_min;
    if ((h.dow_mask >> d) & 1 && m >= h.start_min && (overnight || m < h.end_min)) return true;
    return overnight && (h.dow_mask >> ((d + 6) % 7)) & 1 && m < h.end_min;
  });
  return bar.hh.some(w => [...Array(7).keys()].filter(d => (w.dow_mask >> d) & 1).some(d => {
    if (!open(d, w.start_min)) return true;
    if (w.end_min === TO_CLOSE) return false;
    const end = (w.end_min - 1 + 1440) % 1440;
    return !open(w.end_min <= w.start_min ? (d + 1) % 7 : d, end);
  }));
}

/** Candidates in priority order. Read-only. */
export async function plan(db, now = new Date(), cfg = CONFIG) {
  const [bars, reports, evidence, pending] = await Promise.all([
    allBarsWithHH(db),
    sql(db, `SELECT bar_id, payload, created_at FROM submissions WHERE kind = 'report' AND bar_id IS NOT NULL
      AND dedupe_key IS NULL AND (status = 'pending' OR (status = 'accepted' AND verify_status = 'queued'))`).all(),
    sql(db, 'SELECT bar_id, MAX(observed_at) at FROM check_evidence GROUP BY bar_id').all(),
    sql(db, "SELECT bar_id FROM submissions WHERE status = 'pending' AND dedupe_key LIKE 'check:%'").all(),
  ]);
  const reported = new Map();
  for (const r of reports.results) {
    let detail = ''; try { detail = JSON.parse(r.payload).detail || ''; } catch { /* keep blank */ }
    const cur = reported.get(r.bar_id) || { closure: false, at: '' };
    reported.set(r.bar_id, { closure: cur.closure || CLOSURE_WORDS.test(detail),
      at: r.created_at > cur.at ? r.created_at : cur.at });
  }
  const last = new Map(evidence.results.map(e => [e.bar_id, e.at]));
  const open = new Set(pending.results.map(p => p.bar_id));
  const today = chicagoDay(now), out = [];
  for (const bar of bars) {
    if (!safeUrl(bar.deal_source || bar.website, bar.website)) continue;
    const rep = reported.get(bar.id), date = checkedDate(bar.last_verified, today);
    const age = date ? (Date.parse(today) - Date.parse(date)) / 86400000 : null;
    const reason = rep ? (rep.closure ? 'suspected_closure' : 'reported_change')
      : outsideHours(bar) ? 'hh_outside_hours'
      : age !== null && age >= FRESH_DAYS - cfg.nearExpiryDays ? 'near_expiry' : null;
    if (!reason) continue;
    const priority = reason === 'reported_change' ? 1 : PRIORITY[reason];
    const seen = last.get(bar.id);
    const fresh = seen && now - Date.parse(seen.replace(' ', 'T') + 'Z') < cfg.cooldownDays * 86400000;
    if (fresh && !(rep && rep.at > seen)) continue;
    if (open.has(bar.id) && priority > 2) continue;
    out.push({ bar_id: bar.id, slug: bar.slug, reason, priority, age: age ?? 0 });
  }
  return out.sort((a, b) => a.priority - b.priority || b.age - a.age || a.bar_id - b.bar_id).slice(0, cfg.planMax);
}

// ---------- tasks ----------

async function ensureTask(db, bar, result, reason, dry) {
  const key = `check:${bar.id}`;
  const find = () => sql(db, "SELECT id FROM submissions WHERE dedupe_key = ? AND status = 'pending'", key).first();
  const existing = await find();
  if (existing) return { id: existing.id, created: false };
  if (dry) return { id: null, created: true };
  const payload = JSON.stringify({ origin: 'check', slug: bar.slug, reason,
    detail: `Automated check (${reason.replace(/_/g, ' ')}): ${result.reason}` });
  try {
    const row = await sql(db, `INSERT INTO submissions (kind, bar_id, payload, dedupe_key)
      VALUES ('report', ?, ?, ?) RETURNING id`, bar.id, payload, key).first();
    await sql(db, 'INSERT INTO admin_log (action, subject, after) VALUES (?, ?, ?)',
      'checks.task', bar.slug, JSON.stringify({ submission: row.id, status: result.status, reason })).run();
    return { id: row.id, created: true };
  } catch (e) {
    if (!/UNIQUE/.test(String(e))) throw e; // lost a race: reuse the winner
    return { id: (await find()).id, created: false };
  }
}

// Outcomes that need a person. Unreadable pages only escalate for reports and closures.
const REVIEW = new Set(['closure', 'conflict', 'changed', 'matches']);

// ---------- one venue ----------

async function checkOne(ctx, item) {
  const { db, now, cfg, dry } = ctx;
  const row = await sql(db, 'SELECT slug FROM bars WHERE id = ?', item.bar_id).first();
  const bar = row && await barBySlug(db, row.slug);
  if (!bar || bar.closed) return { item, skip: 'closed-or-missing', final: 'done' };
  const urls = [...new Set([bar.deal_source, bar.website].map(u => safeUrl(u, bar.website)?.href).filter(Boolean))].slice(0, 2);
  const pages = [], failures = [];
  for (const url of urls) {
    const r = await fetchPage(url, bar.website, { fetch: ctx.fetch, robots: ctx.robots });
    (r.ok ? pages : failures).push(r.ok ? r : { ...r, url });
  }
  let result;
  if (pages.length) {
    result = decide(pages, bar, now);
    const other = failures.filter(f => f.error !== 'http-404');
    if (other.length) result.reason += ` (also unreadable: ${other.map(f => f.error).join(', ')})`;
  } else {
    const error = failures[0]?.error || 'unsafe-url';
    result = { source_url: failures[0]?.url || null, diff: null, reason: `Could not read the page: ${error}.`,
      status: error === 'timeout' ? 'timeout' : /blocked|robots/.test(error) ? 'blocked' : 'error', error };
  }
  const attempts = item.attempts + 1;
  const failed = !pages.length;
  const retry = failed && !PERMANENT.has(result.error) && attempts < cfg.maxAttempts;
  const escalate = item.priority <= 2 && (REVIEW.has(result.status) || (failed && !retry) || result.status === 'no_schedule' || result.status === 'stale');
  const review = REVIEW.has(result.status) || escalate;
  let task = null;
  if (review && !retry) task = await ensureTask(db, bar, result, item.reason, dry);
  if (!dry) await sql(db, `INSERT INTO check_evidence (run_id, bar_id, submission_id, source_url, observed_at, status, proposed_diff, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, item.run_id, bar.id, task?.id ?? null, result.source_url, stamp(now),
    result.status, result.diff ? JSON.stringify(result.diff) : null, result.reason).run();
  return { item, slug: bar.slug, result, task, attempts,
    final: retry ? 'retry' : failed ? 'gave_up' : 'done' };
}

// ---------- the run ----------

async function startRun(db, now, cfg, dry) {
  const open = await sql(db, "SELECT * FROM check_runs WHERE state = 'open' ORDER BY id DESC LIMIT 1").first();
  if (open && now - Date.parse(open.started_at.replace(' ', 'T') + 'Z') < cfg.runMaxDays * 86400000) {
    // Joining an open run: new reports and closure tips jump the queue, even
    // for venues this run already checked.
    const candidates = await plan(db, now, cfg);
    if (!dry) for (const c of candidates.filter(c => c.priority <= 2))
      await sql(db, `INSERT INTO check_items (run_id, bar_id, reason, priority) VALUES (?, ?, ?, ?)
        ON CONFLICT(run_id, bar_id) DO UPDATE SET state = 'queued', attempts = 0, next_attempt_at = NULL,
        reason = excluded.reason, priority = excluded.priority WHERE check_items.state IN ('done','gave_up')`,
        open.id, c.bar_id, c.reason, c.priority).run();
    return { run: open, candidates: dry ? candidates : undefined };
  }
  if (open && !dry) await finishRun(db, open, now, true);
  const prev = await sql(db, 'SELECT started_at FROM check_runs ORDER BY id DESC LIMIT 1').first();
  if (prev && now - Date.parse(prev.started_at.replace(' ', 'T') + 'Z') < cfg.minRunHours * 3600000)
    return { skipped: 'too-soon' };
  const candidates = await plan(db, now, cfg);
  if (dry) return { run: { id: null }, candidates };
  const run = await sql(db, 'INSERT INTO check_runs (started_at) VALUES (?) RETURNING *', stamp(now)).first();
  for (const c of candidates)
    await sql(db, `INSERT OR IGNORE INTO check_items (run_id, bar_id, reason, priority) VALUES (?, ?, ?, ?)`,
      run.id, c.bar_id, c.reason, c.priority).run();
  return { run, candidates };
}

async function finishRun(db, run, now, expired = false) {
  const items = (await sql(db, 'SELECT state, COUNT(*) n FROM check_items WHERE run_id = ? GROUP BY state', run.id).all()).results;
  const ev = (await sql(db, 'SELECT status, COUNT(*) n FROM check_evidence WHERE run_id = ? GROUP BY status', run.id).all()).results;
  const tasks = (await sql(db, 'SELECT COUNT(DISTINCT submission_id) n FROM check_evidence WHERE run_id = ?', run.id).first()).n;
  const stats = { expired, items: Object.fromEntries(items.map(r => [r.state, r.n])),
    evidence: Object.fromEntries(ev.map(r => [r.status, r.n])), tasks };
  await db.batch([
    sql(db, "UPDATE check_runs SET state = 'done', finished_at = ?, stats = ? WHERE id = ?", stamp(now), JSON.stringify(stats), run.id),
    sql(db, 'INSERT INTO admin_log (action, subject, after) VALUES (?, ?, ?)', 'checks.run', `run-${run.id}`, JSON.stringify(stats)),
  ]);
  return stats;
}

/**
 * One scheduled invocation: plan if needed, then check at most cfg.batch venues.
 * dry: reads and fetches, writes nothing, returns what it would do.
 */
export async function runChecks({ db, fetch: fetchImpl, now = new Date(), env = {}, dry = mode(env) === 'dry', cfg = CONFIG }) {
  if (mode(env) === 'off' && !dry) return { skipped: 'disabled' };
  if (await isPaused(db)) return { skipped: 'paused' };
  const started = await startRun(db, now, cfg, dry);
  if (started.skipped) return started;
  const { run } = started;
  const ctx = { db, now, cfg, dry, fetch: fetchImpl, robots: new Map() };
  const used = (await sql(db, 'SELECT COUNT(*) n FROM check_evidence WHERE observed_at > ?', stamp(plus(now, -1440))).first()).n;
  const pending = (await sql(db, "SELECT COUNT(*) n FROM submissions WHERE status = 'pending' AND dedupe_key LIKE 'check:%'").first()).n;
  const maxPriority = pending >= cfg.maxPending ? 2 : 4;
  const due = dry
    ? started.candidates.map(c => ({ ...c, run_id: null, attempts: 0 })).filter(c => c.priority <= maxPriority)
    : (await sql(db, `SELECT * FROM check_items WHERE run_id = ? AND state IN ('queued','retry')
        AND (next_attempt_at IS NULL OR next_attempt_at <= ?) AND priority <= ?
        ORDER BY priority, id`, run.id, stamp(now), maxPriority).all()).results;
  const hosts = new Map(), results = [];
  let budget = Math.min(cfg.batch, cfg.perDay - used), stopped = budget <= 0 ? 'daily-cap' : null;
  for (const item of due) {
    if (budget <= 0) break;
    if (await isPaused(db)) { stopped = 'paused'; break; }
    const bar = await sql(db, 'SELECT website FROM bars WHERE id = ?', item.bar_id).first();
    const host = safeUrl(bar?.website, bar?.website)?.hostname.replace(/^www\./, '') || `bar-${item.bar_id}`;
    if ((hosts.get(host) || 0) >= cfg.perHost) continue; // wait for the next invocation
    hosts.set(host, (hosts.get(host) || 0) + 1);
    budget--;
    // Claim first: a crash mid-fetch still counts the attempt and backs off.
    if (!dry) await sql(db, 'UPDATE check_items SET attempts = attempts + 1, next_attempt_at = ? WHERE id = ?',
      stamp(plus(now, cfg.backoffMin[Math.min(item.attempts, cfg.backoffMin.length - 1)])), item.id).run();
    const out = await checkOne(ctx, item);
    if (!dry) await sql(db, 'UPDATE check_items SET state = ?, last_error = ? WHERE id = ?',
      out.final, out.result?.error ?? null, item.id).run();
    results.push(out);
  }
  let stats = null;
  if (!dry) {
    const left = (await sql(db, "SELECT COUNT(*) n FROM check_items WHERE run_id = ? AND state IN ('queued','retry')", run.id).first()).n;
    if (!left) stats = await finishRun(db, run, now);
  }
  return { mode: dry ? 'dry' : 'live', run_id: run.id, stopped, stats,
    planned: started.candidates?.length ?? null,
    results: results.map(r => ({ slug: r.slug, reason: r.item.reason, priority: r.item.priority, status: r.result?.status ?? r.skip,
      source_url: r.result?.source_url, diff: r.result?.diff, note: r.result?.reason, state: r.final,
      task: r.task ? (r.task.created ? 'new' : 'existing') : null })) };
}

// ---------- metrics ----------

export async function queueMetrics(db, now = new Date()) {
  const day = stamp(plus(now, -1440)), week = stamp(plus(now, -10080));
  const [pending, byStatus, items, lastRun, used, paused] = await Promise.all([
    sql(db, `SELECT COUNT(*) n, MIN(created_at) oldest FROM submissions
      WHERE status = 'pending' AND dedupe_key LIKE 'check:%'`).first(),
    sql(db, 'SELECT status, COUNT(*) n FROM check_evidence WHERE observed_at > ? GROUP BY status', week).all(),
    sql(db, `SELECT state, COUNT(*) n FROM check_items WHERE run_id =
      (SELECT MAX(id) FROM check_runs) GROUP BY state`).all(),
    sql(db, 'SELECT * FROM check_runs ORDER BY id DESC LIMIT 1').first(),
    sql(db, 'SELECT COUNT(*) n FROM check_evidence WHERE observed_at > ?', day).first(),
    isPaused(db),
  ]);
  return {
    paused, pending: pending.n,
    oldestPendingDays: pending.oldest ? Math.floor((now - Date.parse(pending.oldest.replace(' ', 'T') + 'Z')) / 86400000) : 0,
    checks24h: used.n, perDay: CONFIG.perDay,
    evidence7d: Object.fromEntries(byStatus.results.map(r => [r.status, r.n])),
    items: Object.fromEntries(items.results.map(r => [r.state, r.n])),
    lastRun: lastRun && { id: lastRun.id, state: lastRun.state, started_at: lastRun.started_at, finished_at: lastRun.finished_at },
  };
}
