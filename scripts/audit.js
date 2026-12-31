// Catalog audit (MSP-7). Offline and read-only: reads a bars.json snapshot, loads it into an
// in-memory SQLite copy of the schema and runs the venue-check planner in dry mode. It performs
// NO network fetches, so nothing here confirms a deal, a closing or a reopening.
//
//   node scripts/audit.js [--day YYYY-MM-DD] [--dataset path] [--d1-export --approved-by NAME]
//        [--csv out.csv] [--json out.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync } from 'node:fs';
import { emitSql } from './seed.js';
import { changes as msp2 } from './msp-2.js';
import { checkedDate, dealCheck, FRESH_DAYS, todayChicago } from '../src/lib/verification.js';
import { allBarsWithHH } from '../src/lib/data.js';
import { effectiveWindows, fmtDows, fmtWindow } from '../src/lib/time.js';
import { schedule } from '../src/lib/html.js';
import { nowInChicago } from '../src/lib/time.js';
import { CONFIG, outsideHours, plan } from '../src/lib/venuecheck.js';
import { safeUrl } from '../src/lib/venuefetch.js';

const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
// Same host and path means the same page for several branches.
const page = u => { try { const x = new URL(u); return host(u) + x.pathname.replace(/\/$/, ''); } catch { return ''; } };
const RESTRICTION = /\b(dine[- ]?in only|bar only|(?:in|at) the bar|patio only|excl(?:uding|\.)|except|not valid|no happy hour|non-event|does not apply|limit\w*|with (?:a )?(?:food|drink|beverage) purchase|21\+)\b/i;
// Notes that say the official site could not be read; these suggest a closure but prove nothing.
const SITE_DOWN = /does not resolve|domain (?:appears down|lapsed|sold|sold\/repurposed)|repurposed|returned http (?:4|5)\d\d/i;

/** Every warning code, the rule that raises it and the data field it reads. */
export const WARNINGS = {
  'closed': { rule: 'closed = 1', field: 'closed', ui: 'Permanently closed' },
  'hours-missing': { rule: 'no regular hours', field: 'hours', ui: 'Hours unknown' },
  'hh-never-open': { rule: 'hh present but no window falls inside regular hours', field: 'hh,hours', ui: 'Check happy hour times' },
  'hh-clipped': { rule: 'a window starts or ends outside regular hours (venuecheck.outsideHours)', field: 'hh,hours' },
  'claim-no-source': { rule: 'verified = 1 without a valid same-host deal_source (any https page on the bar’s own host)', field: 'verified,deal_source' },
  'claim-no-date': { rule: 'verified = 1 without a valid last_verified', field: 'verified,last_verified' },
  'claim-expired': { rule: `last_verified older than ${FRESH_DAYS} days`, field: 'last_verified' },
  'unverified': { rule: 'verified = 0 and no check date', field: 'verified' },
  'shared-site': { rule: 'website page is shared with another branch; no branch-specific menu link', field: 'website' },
  'no-website': { rule: 'no website; the check job cannot fetch', field: 'website' },
  'site-down-note': { rule: 'notes record an unreadable or repurposed site', field: 'notes' },
  'price-missing': { rule: 'no price tier', field: 'price' },
  'skiplist-conflict': { rule: 'listed as open but seed/skiplist.json says closed', field: 'skiplist' },
  'repair-prepared': { rule: 'a reviewed MSP-2 repair already exists (scripts/msp-2.js)', field: 'scripts/msp-2.js' },
};

const norm = s => s.toLowerCase().replace(/^the /, '').replace(/[^a-z0-9]/g, '');
const money = n => (n >= 1 && n <= 4 ? '$'.repeat(n) : '');

function codes(bar, ctx) {
  const c = [];
  const day = ctx.day;
  if (bar.closed) c.push('closed');
  if (!bar.hours?.length) c.push('hours-missing');
  else if (outsideHours(bar)) c.push(effectiveWindows(bar).length ? 'hh-clipped' : 'hh-never-open');
  if (bar.hours?.length && !effectiveWindows(bar).length && bar.hh.length && !c.includes('hh-never-open')) c.push('hh-never-open');
  if (!bar.closed) {
    const check = dealCheck(bar, day), date = checkedDate(bar.last_verified, day);
    if (bar.verified) {
      if (!check.source) c.push('claim-no-source');
      if (!date) c.push('claim-no-date');
      else if (Date.parse(day) - Date.parse(date) > FRESH_DAYS * 86400000) c.push('claim-expired');
    } else if (!date) c.push('unverified');
  }
  if (ctx.sites.get(page(bar.website)) > 1) c.push('shared-site');
  if (!bar.website) c.push('no-website');
  if (SITE_DOWN.test(bar.notes || '')) c.push('site-down-note');
  if (!bar.price) c.push('price-missing');
  if (ctx.skipClosed.has(norm(bar.name)) && !bar.closed) c.push('skiplist-conflict');
  if (ctx.repairs.has(bar.slug)) c.push('repair-prepared');
  return c;
}

function nextAction(bar, c, { url }) {
  if (bar.closed) return { action: 'none (archived page only)', human: false };
  if (c.includes('repair-prepared')) return { action: 'apply reviewed MSP-2 repair after D1 comparison (do not re-propose)', human: true };
  if (!bar.website) return { action: 'find official site, then confirm closure or hours by phone', human: true };
  if (!url) return { action: 'site is not https; confirm a secure official URL or check by hand', human: true };
  if (c.includes('site-down-note')) return { action: 'confirm whether the venue is still open (official site unreadable)', human: true };
  if (c.includes('hh-never-open') || c.includes('hh-clipped')) return { action: 'confirm hours and happy hour window on the official site', human: true };
  if (!c.includes('claim-expired') && c.includes('unverified'))
    return { action: 'first verification on the official site (no checker trigger); a person confirms and dates it', human: true };
  return { action: 'live check, then a person confirms and dates it', human: true };
}

export async function audit({ bars, skiplist = [], day, plannedSlugs }) {
  const sites = new Map();
  for (const b of bars) if (b.website) sites.set(page(b.website), (sites.get(page(b.website)) || 0) + 1);
  const ctx = {
    day, sites,
    skipClosed: new Set(skiplist.filter(s => s.reason === 'closed').map(s => norm(s.name))),
    repairs: new Map(msp2.map(c => [c.slug, c])),
  };
  const now = nowInChicago(new Date(`${day}T18:00:00Z`));
  const rows = bars.map(bar => {
    const withHH = { ...bar, hh: bar.hh || [], hours: bar.hours || [] };
    const c = codes(withHH, ctx);
    const planned = plannedSlugs.get(bar.slug);
    const url = safeUrl(bar.deal_source || bar.website, bar.website);
    const check = dealCheck(withHH, day);
    const first = withHH.hh[0];
    const { warning } = schedule(withHH, now);
    const { action, human } = nextAction(withHH, c, { url });
    return {
      slug: bar.slug, name: bar.name,
      location: [bar.address, bar.neighborhood || bar.city, bar.state].filter(Boolean).join(', '),
      status: bar.closed ? 'closed' : 'listed',
      hours: withHH.hours.length ? withHH.hours.map(h => `${fmtDows(h.dow_mask)} ${fmtWindow(h)}`).join('; ') : 'missing',
      hh_window: withHH.hh.map(h => `${fmtDows(h.dow_mask)} ${fmtWindow(h)}`).join('; '),
      hours_issue: c.includes('hours-missing') ? 'missing' : c.includes('hh-never-open') ? 'hh-never-open' : c.includes('hh-clipped') ? 'hh-clipped' : '',
      menu_link: check.source || (c.includes('shared-site') ? '' : check.menu) || '',
      deal: first ? first.deals : '',
      price: money(bar.price),
      restrictions: [...new Set(withHH.hh.map(h => h.deals?.match(RESTRICTION)?.[0]).filter(Boolean))].join('; '),
      last_verified: check.date || '',
      claim: bar.closed ? 'n/a' : check.state,
      ui_warning: warning,
      warnings: c.join(' '),
      live_check: bar.closed ? 'n/a' : url ? 'not run (checkable)' : 'unreachable (no safe own-site URL)',
      plan_priority: planned ? `P${planned.priority} ${planned.reason}` : bar.closed ? '' : !url ? 'not planned: unreachable'
        : c.includes('unverified') ? 'not planned: no trigger' : 'not planned: plan cap',
      next_action: action,
      needs_human: human ? 'yes' : 'no',
    };
  });
  return rows;
}

/** Totals that must add up; throws instead of printing a report that does not reconcile. */
export function reconcile(rows, plannedCount) {
  const n = f => rows.filter(f).length;
  const listed = rows.filter(r => r.status === 'listed');
  const t = {
    rows: rows.length, listed: listed.length, closed: n(r => r.status === 'closed'),
    claim: Object.fromEntries(['current', 'recheck', 'unknown'].map(k => [k, listed.filter(r => r.claim === k).length])),
    checkable: listed.filter(r => r.live_check.startsWith('not run')).length,
    unreachable: listed.filter(r => r.live_check.startsWith('unreachable')).length,
    live_reviewed: 0, planned: plannedCount, needsHuman: n(r => r.needs_human === 'yes'),
    hoursMissing: listed.filter(r => r.hours === 'missing').length,
  };
  const sum = (a, b, msg) => { if (a !== b) throw Error(`Totals do not reconcile: ${msg} (${a} != ${b})`); };
  sum(t.listed + t.closed, t.rows, 'listed + closed = rows');
  sum(t.claim.current + t.claim.recheck + t.claim.unknown, t.listed, 'claim states = listed');
  sum(t.checkable + t.unreachable + t.live_reviewed, t.listed, 'checkable + unreachable + reviewed = listed');
  return t;
}

/** In-memory D1 stand-in loaded from the snapshot through the production seed SQL. */
export function loadDb(bars) {
  const raw = new DatabaseSync(':memory:');
  for (const f of readdirSync(new URL('../migrations/', import.meta.url)).sort())
    if (f !== '0002_catchup.sql') raw.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
  raw.exec(emitSql(bars));
  const d1 = {
    prepare(text) {
      const stmt = raw.prepare(text); let args = [];
      const q = { bind(...v) { args = v; return q; }, first: async () => stmt.get(...args) ?? null,
        all: async () => ({ results: stmt.all(...args) }), run: async () => { stmt.run(...args); return {}; } };
      return q;
    },
    batch: async list => Promise.all(list.map(s => s.all())),
  };
  return { raw, d1 };
}

const CSV_COLS = ['slug', 'name', 'location', 'status', 'hours', 'hours_issue', 'hh_window', 'menu_link', 'deal', 'price',
  'restrictions', 'last_verified', 'claim', 'ui_warning', 'warnings', 'live_check', 'plan_priority', 'next_action', 'needs_human'];
const cell = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = rows => [CSV_COLS.join(','), ...rows.map(r => CSV_COLS.map(k => cell(r[k])).join(','))].join('\n') + '\n';

export function provenance(path, flags) {
  const buf = readFileSync(path);
  let commit = '';
  try { commit = execFileSync('git', ['log', '-1', '--format=%h %cs', '--', path], { encoding: 'utf8' }).trim(); } catch { /* not a repo */ }
  const approved = flags.includes('--d1-export') && flags.includes('--approved-by');
  return { path: relative(fileURLToPath(new URL('..', import.meta.url)), path), sha256: createHash('sha256').update(buf).digest('hex').slice(0, 16), lastCommit: commit,
    kind: approved ? `approved D1 export (approved by ${flags[flags.indexOf('--approved-by') + 1]})` : 'seed snapshot (NOT an approved D1 export)' };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = k => args.includes(k) ? args[args.indexOf(k) + 1] : undefined;
  const day = opt('--day') || todayChicago();
  if (!checkedDate(day, day)) throw Error('Expected --day YYYY-MM-DD');
  const path = opt('--dataset') || fileURLToPath(new URL('../seed/bars.json', import.meta.url));
  const { bars } = JSON.parse(readFileSync(path));
  const { skipped } = JSON.parse(readFileSync(new URL('../seed/skiplist.json', import.meta.url)));
  const { d1 } = loadDb(bars);
  const planned = await plan(d1, new Date(`${day}T18:00:00Z`));
  const rows = await audit({ bars, skiplist: skipped, day, plannedSlugs: new Map(planned.map(p => [p.slug, p])) });
  const totals = reconcile(rows, planned.length);
  const open = await allBarsWithHH(d1);
  const summary = { day, provenance: provenance(path, args), totals, shortlist: open.length,
    shortlistHasClosed: open.some(b => b.closed), planCap: CONFIG.planMax,
    planByReason: Object.fromEntries(Object.entries(Object.groupBy(planned, p => p.reason)).map(([k, v]) => [k, v.length])),
    warnings: Object.fromEntries(Object.keys(WARNINGS).map(k => [k, rows.filter(r => r.warnings.split(' ').includes(k)).length])) };
  if (opt('--csv')) writeFileSync(opt('--csv'), toCsv(rows));
  if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify({ summary, rows }, null, 1) + '\n');
  console.log(JSON.stringify(summary, null, 2));
}
