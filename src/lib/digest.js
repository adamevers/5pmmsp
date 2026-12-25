// MSP-18 weekly neighborhood digest: opt-in, week selection, rendering, send run.
// Nothing here sends mail. runDigest() only calls an injected `send`, and the
// repo ships none (docs/msp-18.md).
import { HOODS, hoodName, allBarsWithHH } from './data.js';
import { dealCheck, validWindow, FRESH_DAYS } from './verification.js';
import { hasDow, fmtDows, fmtWindow } from './time.js';
import { esc } from './html.js';

export const digestOpen = env => env?.WEEKLY_DIGEST === 'on';
/** off (default) | dry (compute, write nothing) | on (needs a sender + postal address). */
export const sendMode = env => ['dry', 'on'].includes(env?.DIGEST_SEND) ? env.DIGEST_SEND : 'off';
export const BASE = 'https://5pmmsp.com';
export const POSTAL_PLACEHOLDER = '[POSTAL ADDRESS MISSING: set DIGEST_POSTAL_ADDRESS before any send]';
/** Footer address from config only; never hard-coded. '' while unset. */
export const postalOf = env => String(env?.DIGEST_POSTAL_ADDRESS || '').trim();
export const CONFIRM_TTL_H = 72;
const RESEND_AFTER_MIN = 10;
export const MAX_HOODS = 6;

// ---------- Chicago weeks ----------
const CHI = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' });
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const chicagoDate = (d = new Date()) => CHI.format(d);
const noon = s => new Date(`${s}T12:00:00Z`);
const addDays = (s, n) => new Date(noon(s).getTime() + n * 86400000).toISOString().slice(0, 10);
const dowOf = s => (noon(s).getUTCDay() + 6) % 7; // 0 = Mon, like dow_mask
const label = s => `${DOW[dowOf(s)]} ${MONTH[+s.slice(5, 7) - 1]} ${+s.slice(8)}`;
const short = s => `${MONTH[+s.slice(5, 7) - 1]} ${+s.slice(8)}`;

/** Monday-to-Sunday week (Chicago dates) containing `day`. `week` is the idempotency key. */
export function weekOf(day) {
  const week = addDays(day, -dowOf(day));
  return { week, end: addDays(week, 6), days: Array.from({ length: 7 }, (_, i) => ({ date: addDays(week, i), dow: i })) };
}

function ranges(dates) {
  const out = [];
  for (const d of dates) {
    const last = out[out.length - 1];
    if (last && addDays(last[1], 1) === d) last[1] = d; else out.push([d, d]);
  }
  return out.map(([a, b]) => a === b ? label(a) : `${label(a)} – ${label(b)}`).join(', ');
}

// ---------- preferences + tokens ----------
/** Keep known neighborhood slugs only, de-duplicated, in a stable order. */
export function cleanHoods(values) {
  const keep = new Set([values].flat().map(v => String(v).trim()).filter(v => Object.hasOwn(HOODS, v)));
  return Object.keys(HOODS).filter(k => keep.has(k));
}

async function hmac(env, msg) {
  const secret = env.DIGEST_SECRET || env.TURNSTILE_SECRET || 'dev-only-unsafe-salt';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
/** Link token: `<id>.<hmac>`. Derived, so nothing secret is stored and links stay valid. */
export const digestToken = async (env, id) => `${id}.${await hmac(env, `digest|${id}`)}`;

/** Confirm token: `<id>.<expiry epoch s>.<hmac>`; the expiry is signed, nothing is stored. */
export async function confirmToken(env, id, now = Date.now()) {
  const exp = Math.floor(now / 1000) + CONFIRM_TTL_H * 3600;
  return `${id}.${exp}.${await hmac(env, `confirm|${id}|${exp}`)}`;
}
/** { sub, expired } for a validly signed confirm token, else null. */
export async function subscriberForConfirm(env, token, now = Date.now()) {
  const m = /^(\d{1,12})\.(\d{9,11})\.([0-9a-f]{32})$/.exec(String(token));
  if (!m) return null;
  const good = await hmac(env, `confirm|${m[1]}|${m[2]}`);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= good.charCodeAt(i) ^ m[3].charCodeAt(i);
  if (diff) return null;
  const sub = await env.DB.prepare('SELECT * FROM digest_subscribers WHERE id = ?').bind(Number(m[1])).first();
  return sub ? { sub, expired: Number(m[2]) * 1000 < now } : null;
}

export async function subscriberForToken(env, token) {
  const m = /^(\d{1,12})\.([0-9a-f]{32})$/.exec(String(token));
  if (!m) return null;
  const good = await hmac(env, `digest|${m[1]}`);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= good.charCodeAt(i) ^ m[2].charCodeAt(i);
  if (diff) return null;
  return await env.DB.prepare('SELECT * FROM digest_subscribers WHERE id = ?').bind(Number(m[1])).first();
}

/**
 * Record an explicit opt-in as `pending` (no mail until confirmed). Quiet no-op
 * for suppressed or already-enrolled addresses, so the form reveals nothing.
 * Never touches the occasional `subscribers` list.
 */
export async function enroll(db, email, hoods) {
  if (await db.prepare('SELECT 1 FROM digest_suppressions WHERE email = ?').bind(email).first()) return { result: 'suppressed' };
  const row = await db.prepare('SELECT id, status FROM digest_subscribers WHERE email = ?').bind(email).first();
  if (!row) {
    await db.prepare('INSERT INTO digest_subscribers (email, hoods) VALUES (?, ?)').bind(email, hoods.join(',')).run();
    return { result: 'created', id: (await db.prepare('SELECT id FROM digest_subscribers WHERE email = ?').bind(email).first()).id };
  }
  if (row.status !== 'unsubscribed') return { result: 'duplicate', id: row.id, status: row.status };
  // A fresh, explicit opt-in after leaving: start over and confirm again.
  await db.prepare(`UPDATE digest_subscribers SET status = 'pending', hoods = ?, consent_at = datetime('now'),
    confirmed_at = NULL, unsubscribed_at = NULL, confirm_sent_at = NULL WHERE id = ?`).bind(hoods.join(','), row.id).run();
  return { result: 'reopened', id: row.id };
}

// ---------- choosing the week's deals ----------
/**
 * Deals worth emailing: venue open, deal check current both today and on the
 * last day of the week (so nothing lapses mid-week), every window valid.
 * Dates before `asOf` are dropped. Returns one section per chosen neighborhood.
 */
export function selectWeek(bars, hoods, asOf, wk = weekOf(asOf)) {
  const dates = wk.days.map(d => d.date).filter(d => d >= asOf);
  const excluded = { stale: 0, quiet: 0 };
  const sections = hoods.map(hood => {
    const items = [];
    for (const bar of bars) {
      if (bar.neighborhood !== hood || bar.closed) continue;
      const checkNow = dealCheck(bar, asOf), checkEnd = dealCheck(bar, wk.end);
      if (checkNow.state !== 'current' || checkEnd.state !== 'current') { excluded.stale++; continue; }
      const windows = bar.hh.filter(validWindow).map(h => ({
        days: fmtDows(h.dow_mask), time: fmtWindow(h), deals: h.deals.trim(),
        dates: wk.days.filter(d => hasDow(h.dow_mask, d.dow) && dates.includes(d.date)).map(d => d.date),
      })).filter(w => w.dates.length);
      if (!windows.length) { excluded.quiet++; continue; }
      items.push({ slug: bar.slug, name: bar.name, source: checkNow.source, checked: checkNow.date, windows });
    }
    items.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
    return { hood, name: hoodName(hood), bars: items };
  });
  return { sections, excluded, count: sections.reduce((n, s) => n + s.bars.length, 0) };
}

// ---------- rendering ----------
const barUrl = (slug, week) => `${BASE}/bar/${slug}?utm_source=digest&utm_medium=email&utm_campaign=weekly-${week}`;
const joinNames = names => names.length < 3 ? names.join(' + ') : `${names.slice(0, -1).join(', ')} + ${names.at(-1)}`;

/** { subject, html, text, headers } for one recipient. Same input, same output. */
export function renderDigest({ wk, sections, token, postal = '' }) {
  const manage = `${BASE}/digest/${token}`;
  const range = `${short(wk.week)} – ${short(wk.end)}`;
  const subject = `Happy hours this week in ${joinNames(sections.map(s => s.name))} (${range})`;
  const intro = `Deals confirmed on each venue’s own site within the last ${FRESH_DAYS} days. Restrictions and hours are the venue’s: check before you go, and 21+ for alcohol.`;
  const why = `You get this because you asked for the 5PM MSP weekly digest for ${joinNames(sections.map(s => s.name))}.`;

  const text = [
    `5PM MSP weekly digest: ${range}`, '', intro, '',
    ...sections.flatMap(s => [s.name.toUpperCase(), '-'.repeat(s.name.length),
      ...(s.bars.length ? s.bars.flatMap(b => [b.name,
        ...b.windows.map(w => `  ${w.days}, ${w.time}: ${w.deals}\n  ${ranges(w.dates)}`),
        `  Details: ${barUrl(b.slug, wk.week)}`,
        ...(b.source ? [`  Venue's page: ${b.source}`] : []), `  Last checked: ${b.checked}`, '']) :
        ['No confirmed happy hours here this week.', ''])]),
    why, `Change areas or unsubscribe: ${manage}`, ...(postal ? [postal] : []),
  ].join('\n');

  const link = 'color:#C8322B;text-decoration:underline';
  const card = b => `<tr><td style="background:#F4E9D8;border-radius:8px;padding:14px 16px;border:2px solid #B8AD98">
<p style="margin:0 0 6px;font:800 20px 'Big Shoulders Display',Impact,Arial,sans-serif;letter-spacing:.03em;text-transform:uppercase"><a href="${esc(barUrl(b.slug, wk.week))}" style="color:#26221C;text-decoration:none">${esc(b.name)}</a></p>
${b.windows.map(w => `<p style="margin:0 0 8px;font:15px/1.4 Arial,sans-serif"><b>${esc(w.days)} · ${esc(w.time)}</b><br>${esc(w.deals)}<br><span style="color:#5a5246;font-size:13px">${esc(ranges(w.dates))}</span></p>`).join('')}
<p style="margin:6px 0 0;font:13px/1.4 Arial,sans-serif;color:#5a5246">Last checked ${esc(b.checked)} · <a href="${esc(barUrl(b.slug, wk.week))}" style="${link}">Details</a>${b.source ? ` · <a href="${esc(b.source)}" style="${link}">Venue’s page</a>` : ''}</p></td></tr>
<tr><td style="height:10px;line-height:10px">&nbsp;</td></tr>`;
  const section = s => `<tr><td style="padding:14px 0 8px;font:800 24px 'Big Shoulders Display',Impact,Arial,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#FFB84D">${esc(s.name)}</td></tr>
${s.bars.length ? s.bars.map(card).join('') : `<tr><td style="color:#F4E9D8;font:15px Arial,sans-serif;padding-bottom:10px">No confirmed happy hours here this week.</td></tr>`}`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(subject)}</title></head>
<body style="margin:0;background:#101B2D">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#101B2D"><tr><td align="center" style="padding:16px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td style="padding:6px 0 2px;font:800 30px 'Big Shoulders Display',Impact,Arial,sans-serif;letter-spacing:.06em;color:#FFB84D">5PM MSP</td></tr>
<tr><td style="font:500 13px 'Courier New',monospace;color:#8FA0BC;padding-bottom:10px">WEEKLY DIGEST · ${esc(range.toUpperCase())}</td></tr>
<tr><td style="font:15px/1.45 Arial,sans-serif;color:#F4E9D8;padding-bottom:6px">${esc(intro)}</td></tr>
${sections.map(section).join('')}
<tr><td style="padding:14px 0;font:13px/1.5 Arial,sans-serif;color:#8FA0BC">${esc(why)}<br>
<a href="${esc(manage)}" style="color:#FFB84D">Change areas or unsubscribe</a> · <a href="${BASE}/privacy" style="color:#FFB84D">Privacy</a>${postal ? `<br>${esc(postal)}` : ''}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, html, text, headers: { 'List-Unsubscribe': `<${manage}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
}

// ---------- the run ----------
/**
 * One digest pass. `off`: does nothing. `dry`: builds every message, writes
 * nothing, sends nothing. `on`: claims (week, subscriber) before each send, so
 * a rerun, retry or overlapping run can't mail the same person twice.
 */
export async function runDigest({ env, asOf = chicagoDate(), send = null } = {}) {
  const mode = sendMode(env);
  if (mode === 'off') return { mode, skipped: 'sending is off' };
  const wk = weekOf(asOf);
  const postal = postalOf(env);
  if (mode === 'on' && (typeof send !== 'function' || !postal))
    return { mode, week: wk.week, skipped: typeof send !== 'function' ? 'no sender configured' : 'DIGEST_POSTAL_ADDRESS missing' };

  const db = env.DB;
  const subs = (await db.prepare(`SELECT s.* FROM digest_subscribers s WHERE s.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM digest_suppressions x WHERE x.email = s.email) ORDER BY s.id`).all()).results;
  const bars = await allBarsWithHH(db);
  const out = { mode, week: wk.week, asOf, postalMissing: !postal, sent: 0, empty: 0, already: 0, failed: 0, messages: [] };
  const seen = new Set();
  for (const s of subs) {
    const email = s.email.toLowerCase();
    if (seen.has(email)) continue; // same address twice never gets two copies
    seen.add(email);
    const hoods = cleanHoods(s.hoods.split(','));
    const pick = hoods.length ? selectWeek(bars, hoods, asOf, wk) : { count: 0 };
    if (!pick.count) { out.empty++; continue; } // nothing confirmed: no email at all
    const msg = renderDigest({ wk, sections: pick.sections, token: await digestToken(env, s.id), postal: postal || POSTAL_PLACEHOLDER });
    if (mode === 'dry') { out.messages.push({ to: s.email, hoods, ...msg }); continue; }
    const claim = await db.prepare('INSERT OR IGNORE INTO digest_sends (week, subscriber_id) VALUES (?, ?) RETURNING 1 AS n')
      .bind(wk.week, s.id).first();
    if (!claim) { out.already++; continue; }
    try { await send({ to: s.email, stream: 'broadcast', ...msg }); out.sent++; }
    catch (err) {
      out.failed++; // release the claim so the next run can retry this one person
      await db.prepare('DELETE FROM digest_sends WHERE week = ? AND subscriber_id = ?').bind(wk.week, s.id).run();
    }
  }
  return out;
}

// ---------- confirmation email (double opt-in) ----------
/** { subject, html, text } asking the person to confirm. Nothing here is sent by itself. */
export function renderConfirmation({ url, hoods, postal = '' }) {
  const names = joinNames(hoods.map(hoodName));
  const subject = 'Confirm your 5PM MSP weekly digest';
  const lines = [`Someone asked for the 5PM MSP weekly digest for ${names} with this address.`,
    `To start it, confirm here. The link works for ${CONFIRM_TTL_H} hours:`];
  const after = 'If that wasn’t you, ignore this email. You won’t get the digest and we won’t email you again.';
  const text = [...lines, '', url, '', after, ...(postal ? ['', postal] : [])].join('\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(subject)}</title></head>
<body style="margin:0;background:#101B2D">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#101B2D"><tr><td align="center" style="padding:16px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td style="padding:6px 0 10px;font:800 30px 'Big Shoulders Display',Impact,Arial,sans-serif;letter-spacing:.06em;color:#FFB84D">5PM MSP</td></tr>
<tr><td style="font:15px/1.45 Arial,sans-serif;color:#F4E9D8;padding-bottom:14px">${lines.map(esc).join('<br>')}</td></tr>
<tr><td style="padding-bottom:14px"><a href="${esc(url)}" style="display:inline-block;background:#C8322B;color:#F4E9D8;font:700 16px Arial,sans-serif;padding:12px 20px;border-radius:6px;text-decoration:none">Confirm my signup</a></td></tr>
<tr><td style="font:13px/1.5 Arial,sans-serif;color:#8FA0BC;padding-bottom:6px">${esc(after)}</td></tr>
${postal ? `<tr><td style="font:13px/1.5 Arial,sans-serif;color:#8FA0BC">${esc(postal)}</td></tr>` : ''}
</table></td></tr></table></body></html>`;
  return { subject, html, text, headers: {} };
}

/**
 * Email a fresh confirm link to a pending, unsuppressed subscriber. Does nothing
 * unless DIGEST_SEND=on with a sender and DIGEST_POSTAL_ADDRESS. Resends are
 * throttled per person by claiming `confirm_sent_at`. Returns why it didn't, or 'sent'.
 */
export async function sendConfirmation({ env, id, send }) {
  if (sendMode(env) !== 'on') return 'sending is off';
  const postal = postalOf(env);
  if (typeof send !== 'function') return 'no sender configured';
  if (!postal) return 'DIGEST_POSTAL_ADDRESS missing';
  const db = env.DB;
  const sub = await db.prepare(`SELECT * FROM digest_subscribers s WHERE id = ? AND status = 'pending'
    AND NOT EXISTS (SELECT 1 FROM digest_suppressions x WHERE x.email = s.email)`).bind(id).first();
  if (!sub) return 'not pending';
  const claim = await db.prepare(`UPDATE digest_subscribers SET confirm_sent_at = datetime('now') WHERE id = ?
    AND (confirm_sent_at IS NULL OR confirm_sent_at < datetime('now', ?)) RETURNING 1 AS n`)
    .bind(id, `-${RESEND_AFTER_MIN} minutes`).first();
  if (!claim) return 'throttled';
  const url = `${BASE}/digest/confirm/${await confirmToken(env, id)}`;
  try { await send({ to: sub.email, stream: 'outbound', ...renderConfirmation({ url, hoods: cleanHoods(sub.hoods.split(',')), postal }) }); }
  catch { await db.prepare('UPDATE digest_subscribers SET confirm_sent_at = NULL WHERE id = ?').bind(id).run(); return 'send failed'; }
  return 'sent';
}
