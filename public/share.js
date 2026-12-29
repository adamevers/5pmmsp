// Sharing: turn the on-screen list (or one bar) into a public URL + preview text.
// Shared by the worker and app.js. Only public filter state ever goes into a link:
// never location or distance, never saved bars (device-local), never recommendations.
import { dealDisplay } from './deals.js';
import { isActive, nextStart, fmtTime, fmtWindow, fmtDows } from './time.js';
import {
  DAY_NAMES, filtersQuery, offerHits, offerLabel, hasOfferFacet, parseFilters, CATEGORIES,
} from './filters.js';

export const SHARE_ORIGIN = 'https://5pmmsp.com';
const half = m => m - (m % 30);

/** "Tuesday 5:30 PM" */
export const momentLabel = m => `${DAY_NAMES[m.dow]} ${fmtTime(m.minutes)}`;

/**
 * What a list link will carry. Happy Hour Now is frozen to the half hour it was shared at, so the
 * recipient sees the same list instead of whatever is live when they open it. Open Now cannot be
 * frozen; `liveView` says so and the preview warns. Saved is on-device only and always dropped.
 */
export function listShareState(s, now, { includeQ = true } = {}) {
  const out = { ...s, saved: false, q: includeQ ? s.q : '', invalid: [] };
  if (s.view === 'now') Object.assign(out, { view: 'plan', day: now.dow, time: half(now.minutes) });
  return out;
}

/** Absolute, copyable URL. `path` must be one of our own plain paths (anything else shares the home list). */
export function listShareUrl(path, s, now, opts) {
  const safe = /^\/[a-z0-9-]*$/.test(path) ? path : '/';
  return SHARE_ORIGIN + safe + filtersQuery(listShareState(s, now, opts));
}

const PRICE = n => '$'.repeat(n);
/** The public filters in plain words, e.g. ["Tuesday 5:30 PM", "$$", "beer offers under $5", "patio"]. */
export function filterWords(s) {
  const out = [];
  if (s.view === 'plan') out.push(momentLabel({ dow: s.day, minutes: s.time }));
  else if (s.view === 'open') out.push('open now');
  if (s.price.length) out.push(s.price.map(PRICE).join(' / '));
  if (s.cat.length) out.push(CATEGORIES.filter(c => s.cat.includes(c)).join(' / ').replaceAll('-', ' '));
  if (s.offer.length || s.deal) out.push(offerLabel(s));
  for (const f of ['patio', 'rooftop', 'verified']) if (s[f]) out.push(f);
  if (s.q) out.push(`“${s.q}”`);
  return out;
}

/** Heading + one-line facts used for the share dialog, the native sheet and the page's link preview. */
export function listPreview(area, s, now, { count } = {}) {
  const shared = listShareState(s, now);
  const words = filterWords(shared);
  const title = `${area} happy hours${words.length ? ` · ${words[0]}` : ''}`;
  const facts = [count == null ? '' : `${count} bar${count === 1 ? '' : 's'}`, ...words.slice(words.length ? 1 : 0)].filter(Boolean);
  const notes = [];
  if (s.saved) notes.push('Your saved bars stay on this device and are not in the link.');
  if (s.view === 'now') notes.push(`“Happy Hour Now” is shared as ${momentLabel({ dow: shared.day, minutes: shared.time })} (Chicago time), so everyone sees the same list.`);
  if (s.view === 'open') notes.push('“Open Now” changes with the clock: it shows what is open when the link is opened.');
  return { title, facts, notes, shared };
}

// ── Bar share ────────────────────────────────────────────────────────────────

/**
 * The moment a bar share is about: the planned slot, Happy Hour Now (frozen), or otherwise the happy
 * hour live now / the next one to start. Returns {dow, minutes} on a half hour so the link can carry it,
 * or null when the bar has no window to feature.
 */
export function barShareMoment(s, windows, now) {
  if (s.view === 'plan') return { dow: s.day, minutes: s.time };
  if (s.view === 'now') return { dow: now.dow, minutes: half(now.minutes) };
  if (windows.some(h => isActive(h, now))) return { dow: now.dow, minutes: half(now.minutes) };
  const next = nextStart(windows, now);
  if (!next) return null;
  const minutes = Math.ceil(next.hh.start_min / 30) * 30;
  const at = { dow: next.dow, minutes: minutes % 1440 };
  return isActive(next.hh, at) ? at : null;
}

/** Query that makes a bar link open on the shared day/time (and the offer filter that picked the deal). */
export function barShareQuery(s, moment) {
  if (!moment) return '';
  const base = parseFilters('');
  return filtersQuery({ ...base, view: 'plan', day: moment.dow, time: moment.minutes, offer: s.offer, deal: s.deal });
}

/**
 * Windows to feature at `moment`, plus the clauses that matched an offer filter. Only windows live at
 * that moment count, so Tuesday's share never shows Sunday's all-day special.
 */
export function barShareFeature(windows, s, moment) {
  const live = windows.filter(h => isActive(h, moment));
  const hits = hasOfferFacet(s) ? offerHits(live, s) : [];
  return { live, hits };
}

/** One line per featured window: "Mon–Wed 4–6 PM · $5 Dreamyard…" (conditions are the deal copy, unedited). */
export const windowLine = (h, deals = dealDisplay(h.deals)) => `${fmtDows(h.dow_mask)} ${fmtWindow(h)}${deals ? ' · ' + deals : ''}`;

// ── Browser actions (injectable so they test without a browser) ──────────────

/** 'shared' | 'cancelled' | 'unsupported' | 'failed'. Dismissing the sheet is not an error. */
export async function nativeShare(nav, data) {
  if (!nav || typeof nav.share !== 'function') return 'unsupported';
  try {
    if (typeof nav.canShare === 'function' && !nav.canShare(data)) return 'unsupported';
    await nav.share(data);
    return 'shared';
  } catch (err) {
    return err?.name === 'AbortError' ? 'cancelled' : 'failed';
  }
}

/**
 * 'copied' | 'manual'. Tries the async clipboard, then execCommand on the selected field; when both are
 * refused the text is left selected ('manual') so the person can copy it themselves.
 */
export async function copyText(text, { clipboard, select, exec } = {}) {
  try {
    if (clipboard?.writeText) { await clipboard.writeText(text); return 'copied'; }
  } catch { /* denied (permissions policy, insecure context, no gesture): fall through */ }
  try {
    select?.();
    if (exec?.('copy')) return 'copied';
  } catch { /* ignore */ }
  try { select?.(); } catch { /* ignore */ }
  return 'manual';
}
