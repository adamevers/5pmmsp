// Reads one fetched page against a listing. Pure: no network, no DB.
// It only classifies; nothing here may certify, verify or close a venue.
import { TO_CLOSE } from './time.js';
import { DAYS } from './adminform.js';

const D = '(?:mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thu(?:rs?|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';
const SEP = '\\s*(?:-|–|—|to|through|thru)\\s*';
const DAY_SPEC = `(daily|every ?day|weekdays|${D}(?:${SEP}${D})?(?:\\s*(?:,|&|and)\\s*${D}(?:${SEP}${D})?)*)`;
const TIME = `(\\d{1,2})(?::(\\d\\d))?\\s*(am|pm)?\\s*(?:-|–|—|to|until|till)\\s*(?:(\\d{1,2})(?::(\\d\\d))?\\s*(am|pm)|(close|closing))`;
const PAIR = new RegExp(`${DAY_SPEC}[^0-9a-z]{0,6}(?:[a-z ]{0,20}?)${TIME}`, 'gi');

const dayIndex = t => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(t.slice(0, 3).toLowerCase());

function dayMask(spec) {
  const s = spec.toLowerCase().replace(/\s+/g, ' ');
  if (/^(daily|every ?day)$/.test(s)) return 127;
  if (s === 'weekdays') return 31;
  let mask = 0;
  for (const part of s.split(/\s*(?:,|&|\band\b)\s*/)) {
    const [a, b] = part.split(/\s*(?:-|–|—|\bto\b|through|thru)\s*/).map(x => dayIndex(x.trim()));
    if (a < 0) continue;
    if (b == null || b < 0) { mask |= 1 << a; continue; }
    for (let d = a; ; d = (d + 1) % 7) { mask |= 1 << d; if (d === b) break; }
  }
  return mask;
}

const minutes = (h, m, ap) => (Number(h) % 12 + (ap === 'pm' ? 12 : 0)) * 60 + Number(m || 0);

export function pageText(html) {
  return String(html)
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&nbsp;|&#160;/g, ' ').replace(/&[nm]dash;|&#8211;|&#8212;/g, '–')
    .replace(/\b([ap])\.m\./gi, '$1m')
    .replace(/\s+/g, ' ').trim();
}

/** Happy-hour windows stated near the words "happy hour". [{dow_mask,start_min,end_min}] */
export function parseSchedule(text) {
  const found = new Map();
  for (const m of text.matchAll(/happy\s*hour/gi)) {
    const slice = text.slice(Math.max(0, m.index - 60), m.index + 280);
    for (const p of slice.matchAll(PAIR)) {
      const mask = dayMask(p[1]);
      const [, , h1, m1, a1, h2, m2, a2, close] = p;
      const end = close ? TO_CLOSE : minutes(h2, m2, a2?.toLowerCase());
      let start = minutes(h1, m1, (a1 || a2 || 'pm').toLowerCase());
      if (!a1 && !close && start >= end) start -= 720; // "11-1pm"
      if (!mask || start < 0 || start === end) continue;
      found.set(`${mask}|${start}|${end}`, { dow_mask: mask, start_min: start, end_min: end });
    }
  }
  return [...found.values()];
}

const cells = list => new Set(list.flatMap(w =>
  DAYS.map((_, d) => (w.dow_mask >> d) & 1 ? `${d}|${w.start_min}|${w.end_min}` : null).filter(Boolean)));

export const sameSchedule = (a, b) => {
  const x = cells(a), y = cells(b);
  return x.size === y.size && [...x].every(c => y.has(c));
};

const clock = m => m === TO_CLOSE ? 'close' : `${Math.floor(m / 60) % 12 || 12}${m % 60 ? ':' + String(m % 60).padStart(2, '0') : ''}${m % 1440 >= 720 ? 'pm' : 'am'}`;
export function describe(w) {
  const days = [];
  for (let d = 0; d < 7;) {
    if (!((w.dow_mask >> d) & 1)) { d++; continue; }
    let e = d; while (e < 6 && (w.dow_mask >> (e + 1)) & 1) e++;
    days.push(e - d >= 2 ? `${DAYS[d]}–${DAYS[e]}` : DAYS.slice(d, e + 1).join(', '));
    d = e + 1;
  }
  return `${w.dow_mask === 127 ? 'Daily' : days.join(', ')} ${clock(w.start_min)}–${clock(w.end_min)}`;
}

const CLOSED = /\b(?:permanently|has|have|had)\s+closed\b|\bclosed\s+(?:for good|permanently)\b|\bclosed our doors\b|\bno longer (?:open|in business|operating)\b|\bout of business\b/i;
const CHAIN = /\b(?:all|every|each|participating|select)\s+(?:\w+\s+)?locations?\b|\blocations may vary\b|\bat all (?:of )?our\b/i;

/**
 * @returns {{closure:boolean, chain:boolean, stale:string|null, windows:object[]}}
 */
export function analyzePage({ text: html, lastModified }, now = new Date()) {
  const text = pageText(html);
  let stale = null;
  const modified = Date.parse(lastModified || '');
  if (modified && now - modified > 548 * 86400000) stale = `Last-Modified ${lastModified}`;
  const year = text.match(/\b(?:updated|as of|effective|valid (?:through|until))[^.]{0,30}?\b(20\d\d)\b/i);
  if (year && Number(year[1]) < now.getUTCFullYear() - 1) stale ||= `page dated ${year[1]}`;
  return { closure: CLOSED.test(text) && !/temporarily/i.test(text.match(CLOSED)?.[0] || ''),
    chain: CHAIN.test(text), stale, windows: parseSchedule(text) };
}

/**
 * Combine the pages fetched for one venue. Every outcome is a claim for a
 * human to review; "matches" is evidence, never a verification.
 */
export function decide(pages, bar, now = new Date()) {
  const read = pages.map(p => ({ url: p.url, ...analyzePage(p, now) }));
  const listed = bar.hh.map(({ dow_mask, start_min, end_min }) => ({ dow_mask, start_min, end_min }));
  const primary = read.find(r => r.windows.length) || read[0];
  const base = { source_url: read[0].url };
  const diff = { listed: listed.map(describe), found: primary.windows.map(describe) };
  const chain = read.find(r => r.chain);
  const closure = read.find(r => r.closure);
  if (closure) return { ...base, source_url: closure.url, status: chain ? 'conflict' : 'closure', diff: null,
    reason: chain ? 'Page says a location closed but covers several locations; cannot tell which.'
      : 'Official page says the venue has closed. Needs a person to confirm before anything changes.' };
  if (chain) return { ...base, source_url: chain.url, status: 'conflict', diff,
    reason: 'Chain-wide or multi-location page; the schedule is not tied to this address.' };
  const withWindows = read.filter(r => r.windows.length);
  if (withWindows.length > 1 && !withWindows.every(r => sameSchedule(r.windows, withWindows[0].windows)))
    return { ...base, status: 'conflict', diff: { listed: diff.listed, found: withWindows.map(r => `${r.url}: ${r.windows.map(describe).join('; ')}`) },
      reason: 'Official pages disagree with each other.' };
  const stale = read.find(r => r.stale);
  if (stale) return { ...base, source_url: stale.url, status: 'stale', diff, reason: `Page looks out of date (${stale.stale}); cannot confirm anything.` };
  if (!primary.windows.length) return { ...base, status: 'no_schedule', diff: null,
    reason: 'Page loaded but states no happy hour schedule.' };
  if (!sameSchedule(primary.windows, listed)) return { ...base, source_url: primary.url, status: 'changed', diff,
    reason: 'Page lists a different happy hour schedule than the site does.' };
  return { ...base, source_url: primary.url, status: 'matches', diff: null,
    reason: 'Page matches the listing. A person must still confirm and date the check.' };
}
