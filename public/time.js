// Happy-hour time logic. All calculations in America/Chicago.
// dow: 0=Mon … 6=Sun. Windows: minutes-since-midnight; end_min <= start_min
// means an overnight interval after resolving the HH-only "to close" marker.
import { dealDisplay } from './deals.js';

export const TO_CLOSE = -1;

const TZ = 'America/Chicago';
const DOW_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false,
});

function wallClock(date) {
  const parts = Object.fromEntries(FMT.formatToParts(date).map(p => [p.type, p.value]));
  const dow = DOW_NAMES.indexOf(parts.weekday);
  const hour = Number(parts.hour) % 24; // hour12:false can yield "24" at midnight
  return { dow, minutes: hour * 60 + Number(parts.minute) };
}

// A Chicago week can contain one clock change. Locate it once per tick,
// then compare wall-clock windows while counting real elapsed minutes.
export function nowInChicago(date = new Date()) {
  const now = wallClock(date);
  const epoch = Math.floor(date.getTime() / 60000);
  const drift = m => {
    const local = wallClock(new Date((epoch + m) * 60000));
    // Normalize the difference across midnight to the nearest half-day.
    const difference = local.minutes - now.minutes - m;
    return difference - 1440 * Math.round(difference / 1440);
  };
  let lo = 0, hi = 8 * 1440;
  const shift = drift(hi);
  if (shift) {
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (drift(mid)) hi = mid;
      else lo = mid;
    }
    now.change = { at: hi, shift };
  }
  return now;
}

function elapsed(now, delta) {
  const change = now.change;
  if (!change || delta < change.at) return delta;
  return Math.max(change.at, delta - change.shift);
}

const crossesMidnight = hh => hh.end_min <= hh.start_min;
const prevDow = dow => (dow + 6) % 7;
export const hasDow = (mask, dow) => (mask & (1 << dow)) !== 0;

export function isActive(hh, now) {
  if (crossesMidnight(hh)) {
    // Late side (today's start day): from start until midnight.
    if (hasDow(hh.dow_mask, now.dow) && now.minutes >= hh.start_min) return true;
    // Early side (day after a masked day): midnight until end.
    return hasDow(hh.dow_mask, prevDow(now.dow)) && now.minutes < hh.end_min;
  }
  return hasDow(hh.dow_mask, now.dow)
    && now.minutes >= hh.start_min && now.minutes < hh.end_min;
}

export function minutesLeft(hh, now) {
  if (!isActive(hh, now)) return null;
  const delta = hh.end_min - now.minutes;
  return elapsed(now, delta > 0 ? delta : delta + 1440);
}

export function nextStart(hhs, now) {
  let best = null;
  for (const hh of hhs) {
    for (let ahead = 0; ahead <= 7; ahead++) {
      const dow = (now.dow + ahead) % 7;
      if (!hasDow(hh.dow_mask, dow)) continue;
      const delta = ahead * 1440 + hh.start_min - now.minutes;
      let inMinutes = elapsed(now, delta);
      const change = now.change;
      if (change && change.shift < 0 && delta <= 0 && delta >= change.at + change.shift)
        inMinutes = delta - change.shift;
      if (inMinutes <= 0) continue;
      // A window entirely inside the skipped spring hour never starts.
      if (change && change.shift > 0 && inMinutes === change.at &&
          !crossesMidnight(hh) && delta + hh.end_min - hh.start_min <= change.at + change.shift) continue;
      if (!best || inMinutes < best.inMinutes) best = { hh, inMinutes, dow };
      break;
    }
  }
  return best;
}

const endOf = w => w.end_min + (crossesMidnight(w) ? 1440 : 0);
const toClose = h => h.end_min === TO_CLOSE;

// Some older deal descriptions list several offers. Only use a close
// time explicitly paired with this row's start, never another offer's.
function advertisedToClose(h) {
  if (toClose(h)) return true;
  const times = (h.deals || '').matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:[–—-]|to)\s*close\b/gi);
  for (const [, hour, minute, period] of times) {
    const pm = period?.toLowerCase() === 'pm' || (!period && h.start_min >= 720);
    const start = (+hour % 12 + (pm ? 12 : 0)) * 60 + Number(minute || 0);
    if (start === h.start_min) return true;
  }
  return false;
}

export function openingHours(bar) {
  if (bar.closed || !Array.isArray(bar.hours)) return [];
  return bar.hours.filter(h => Number.isInteger(h?.dow_mask) && h.dow_mask > 0 && h.dow_mask <= 127
    && Number.isInteger(h.start_min) && h.start_min >= 0 && h.start_min < 1440
    && Number.isInteger(h.end_min) && h.end_min >= 0 && h.end_min <= 1440);
}

// Keep the start day's mask through midnight. Only combine identical
// intervals of the same deal, never a break between lunch and dinner.
export function effectiveWindows(bar) {
  const hours = openingHours(bar);
  if (!hours.length) return [];
  const result = [];
  for (const deal of bar.hh) {
    const limit = advertisedToClose(deal) ? Infinity : endOf(deal);
    const grouped = new Map();
    for (let day = 0; day < 7; day++) {
      if (!hasDow(deal.dow_mask, day)) continue;
      const spans = [];
      for (const open of hours) {
        if (!hasDow(open.dow_mask, day)) continue;
        const start = Math.max(deal.start_min, open.start_min);
        const end = Math.min(limit, endOf(open));
        if (start < end) spans.push({ start, end });
      }
      const merged = [];
      for (const span of spans.sort((a, b) => a.start - b.start)) {
        const last = merged.at(-1);
        if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
        else merged.push(span);
      }
      for (const { start, end } of merged) {
        const key = start + '/' + end;
        if (!grouped.has(key)) grouped.set(key, {
          dow_mask: 0, start_min: start, end_min: end > 1440 ? end - 1440 : end, deals: deal.deals,
          ...(deal.offer_tags ? { offer_tags: deal.offer_tags } : {}),
        });
        grouped.get(key).dow_mask |= 1 << day;
      }
    }
    result.push(...grouped.values());
  }
  return result;
}

export function rankBars(items, now) {
  return items.map(item => ({
    item,
    active: item.windows.some(h => isActive(h, now)),
    next: nextStart(item.windows, now)?.inMinutes ?? Infinity,
  })).sort((a, b) => Number(b.active) - Number(a.active)
    || a.next - b.next || a.item.name.localeCompare(b.item.name))
    .map(row => row.item);
}

export function fmtLeft(m) {
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

export function windowStatus(windows, now) {
  const active = windows.find(h => isActive(h, now));
  if (active) return { cls: 'now', text: `ends in ${fmtLeft(minutesLeft(active, now))}`, deal: dealDisplay(active.deals) };
  const next = nextStart(windows, now);
  const text = !next ? '' : next.inMinutes < 1440
    ? `next: in ${fmtLeft(next.inMinutes)}`
    : `next: ${DOW_NAMES[next.dow]} ${fmtWindow(next.hh)}`;
  return { cls: 'next', text, deal: dealDisplay(next?.hh.deals) };
}

/** 900 → "3 PM", 930 → "3:30 PM". */
export function fmtTime(min) {
  const h24 = Math.floor(min / 60) % 24, m = min % 60;
  const ampm = h24 < 12 ? 'AM' : 'PM';
  const h = h24 % 12 || 12;
  return m ? `${h}:${String(m).padStart(2, '0')} ${ampm}` : `${h} ${ampm}`;
}

/** "3–6 PM", "11:30 AM–1 PM", "10 PM–1 AM" — drop the first meridiem when equal. */
export function fmtWindow(hh) {
  if (toClose(hh)) return `${fmtTime(hh.start_min)}–close`;
  const a = fmtTime(hh.start_min), b = fmtTime(hh.end_min % 1440 || hh.end_min);
  const [at, am] = [a.slice(0, -3), a.slice(-2)];
  const bm = b.slice(-2);
  return am === bm ? `${at}–${b}` : `${a}–${b}`;
}

/** "Mon–Fri", "every day", "Fri–Sat", "Mon, Wed, Fri". */
export function fmtDows(mask) {
  if ((mask & 0b1111111) === 0b1111111) return 'every day';
  const days = DOW_NAMES.map((n, i) => hasDow(mask, i) ? i : -1).filter(i => i >= 0);
  if (days.length === 0) return '';
  const contiguous = days.length > 1 && days[days.length - 1] - days[0] === days.length - 1;
  if (contiguous) return `${DOW_NAMES[days[0]]}–${DOW_NAMES[days[days.length - 1]]}`;
  return days.map(i => DOW_NAMES[i]).join(', ');
}
