import { checkedDate, dealSource } from './verification.js';
// Pure helpers for the /admin forms — parsing window-editor rows and bar
// fields out of a FormData/URLSearchParams. No Workers APIs so node:test can
// exercise them directly.
import { TO_CLOSE } from './time.js';
import { ADMIN_TAGS } from './offers.js';
import { storageLocation, CATEGORIES } from './data.js';

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; // bit 0=Mon

/** Reviewed offer kinds, as a canonical comma list (or null). Unknown words are dropped. */
export function cleanTags(raw) {
  const tags = ADMIN_TAGS.filter(t => String(raw ?? '').toLowerCase().split(/[\s,;]+/).includes(t));
  return tags.length ? tags.join(',') : null;
}

export function minutesFromTime(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export const timeFromMinutes = m =>
  `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * Parse editor rows named `${prefix}${i}d${bit}` (day checkboxes),
 * `${prefix}${i}s` / `${prefix}${i}e` (time inputs) and optionally
 * `${prefix}${i}deals`. Rows missing days, times (or deals when required)
 * are skipped. An end of 00:00 means "closes at midnight" → 1440, matching
 * the dataset convention (end_min < start_min = crosses midnight).
 */
export function parseWindows(form, prefix, { deals = false } = {}) {
  const out = [];
  for (let i = 0; i < 12; i++) {
    let mask = 0;
    for (let b = 0; b < 7; b++) if (form.get(`${prefix}${i}d${b}`)) mask |= 1 << b;
    const s = minutesFromTime(form.get(`${prefix}${i}s`));
    const rawE = deals && form.get(`${prefix}${i}close`) ? TO_CLOSE : minutesFromTime(form.get(`${prefix}${i}e`));
    const dl = deals ? String(form.get(`${prefix}${i}deals`) || '').trim() : null;
    if (!mask || s == null || rawE == null) continue;
    if (deals && !dl) continue;
    const w = { dow_mask: mask, start_min: s, end_min: rawE === 0 ? 1440 : rawE };
    if (deals) {
      w.deals = dl;
      const tags = cleanTags(form.get(`${prefix}${i}tags`));
      if (tags) w.offer_tags = tags;
    }
    out.push(w);
  }
  return out;
}

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Any US phone spelling → E.164 ("+16125551234"), or null if it isn't one.
 * Stored normalized so schema.org `telephone` and the tel: link are both
 * unambiguous no matter how the number was typed or scraped.
 */
export function normalizePhone(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits[0] === '1') return `+${digits}`;
  return null;
}

/** E.164 → "(612) 555-1234" for display. Unrecognized input passes through. */
export function fmtPhone(e164) {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(String(e164 ?? ''));
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : String(e164 ?? '');
}

/** "@handle", "instagram.com/handle/", "handle" → "handle", or null. */
export function normalizeInstagram(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:instagram\.com\/)?@?([A-Za-z0-9._]{1,30})\/?$/.exec(s);
  return m ? m[1] : null;
}

/** Bar fields + validation from an editor form. Slug passed separately
 * (immutable on edit, form-supplied on create). */
export function barFromForm(form, slug, before) {
  const g = n => String(form.get(n) || '').trim();
  const errors = [];
  const hh = parseWindows(form, 'hh', { deals: true });
  const bar = {
    slug, name: g('name'), city: g('city'), neighborhood: g('neighborhood'),
    lat: Number(g('lat')), lng: Number(g('lng')), website: g('website'),
    address: g('address') || null, state: g('state').toUpperCase(), zip: g('zip') || null,
    patio: form.get('patio') ? 1 : 0, rooftop: form.get('rooftop') ? 1 : 0,
    skyway: form.get('skyway') ? 1 : 0,
    price: g('price') ? Number(g('price')) : null,
    category: g('category'), seating: g('seating'), food: g('food'),
    notes: g('notes'), verified: form.get('verified') ? 1 : 0,
    last_verified: g('last_verified') || null, deal_source: g('deal_source') || null,
    phone: g('phone') ? normalizePhone(g('phone')) : null,
    instagram: g('instagram') ? normalizeInstagram(g('instagram')) : null,
    closed: form.get('closed') ? 1 : 0,
    closed_note: g('closed_note') || null,
  };
  if (!SLUG_RE.test(slug || '')) errors.push('Slug must be kebab-case (a-z, 0-9, dashes).');
  if (!bar.name) errors.push('Name is required.');
  try { Object.assign(bar, storageLocation(bar)); }
  catch (err) { errors.push(err.message); }
  if (!Number.isFinite(bar.lat) || !Number.isFinite(bar.lng) || !bar.lat || !bar.lng)
    errors.push('lat/lng are required numbers.');
  if (bar.price != null && !(bar.price >= 1 && bar.price <= 4)) errors.push('Price is 1-4.');
  if (bar.category && !CATEGORIES[bar.category]) errors.push(`Unknown category "${bar.category}".`);
  if (g('phone') && !bar.phone) errors.push('Phone must be a 10-digit US number.');
  if (g('instagram') && !bar.instagram) errors.push('Instagram must be a handle (letters, numbers, dots, underscores).');
  if (bar.verified && form.get('revoke')) errors.push('Choose either confirmation or recheck.');
  if (bar.verified) {
    if (!checkedDate(bar.last_verified)) errors.push('Enter a valid check date through today.');
    if (!dealSource(bar)) errors.push('Link to the page on the venue’s own website that states the deal: a menu or specials page, or the https homepage.');
  } else if (before) {
    const windows = rows => rows.map(h =>
      JSON.stringify([h.dow_mask, h.start_min, h.end_min, h.deals])).sort().join();
    const sameVenue = ['website', 'name', 'address', 'city'].every(k => before[k] === bar[k]);
    if (sameVenue && !form.get('revoke') && !bar.closed && windows(before.hh) === windows(hh)) {
      bar.verified = before.verified;
    }
    bar.last_verified = before.last_verified;
    bar.deal_source = before.deal_source;
  }
  return { bar, hh, errors };
}
