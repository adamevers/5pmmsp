// Local listing search (MSP-11), shared by the worker (SSR) and app.js.
// Everything runs on the page's own data: nothing is sent anywhere as you type.

export const MAX_Q = 80;

// Extra place names people actually type, keyed by neighborhood / city slug.
export const ALIASES = {
  nordeast: ['northeast', 'north east', 'ne', 'northeast minneapolis'],
  'north-loop': ['northloop', 'warehouse district'],
  downtown: ['downtown minneapolis'],
  'eat-street': ['nicollet'],
  'west-bank': ['cedar riverside'],
  'mac-groveland': ['macalester groveland', 'mac groveland'],
  'grand-avenue': ['grand ave'],
  'west-7th': ['west seventh', 'w 7th'],
  'downtown-st-paul': ['downtown saint paul', 'downtown stp'],
  minneapolis: ['mpls', 'mpls mn', 'minneapolis mn'],
  'st-paul': ['stp', 'saint paul', 'st paul mn'],
  hudson: ['wi', 'wisconsin'],
};

const stem = w => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** Case-, diacritic- and punctuation-insensitive words ("Lucé", "Gianni's", "St." → luce, giannis→gianni, st). */
export function words(s) {
  const t = String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/['’`]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  return t ? t.split(' ').map(w => (w === 'saint' ? 'st' : stem(w))) : [];
}

/** What the user typed, tidied for display and the URL: no control chars, one space, capped. */
export const cleanQuery = s => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_Q).trim();

const field = t => { const w = words(t); return { w, n: w.join(' '), raw: t }; };

/** Raw card data {n: name, p: [place terms], d: [confirmed deal texts]} → matchable form. */
export function compile(raw) {
  return { name: field(raw.n), place: (raw.p || []).map(field), deals: (raw.d || []).map(field), raw };
}

/** Place terms for a bar: neighborhood, city and their aliases. */
export function placeTerms({ neighborhood, hood, city, cityLabel }) {
  return [hood, cityLabel, ...(ALIASES[neighborhood] || []), ...(ALIASES[city] || [])].filter(Boolean);
}

let lastQ = null, lastParsed = null;
export function parseQuery(q) {
  if (q === lastQ) return lastParsed;
  const w = words(q);
  lastQ = q; lastParsed = w.length ? { w, n: w.join(' ') } : null;
  return lastParsed;
}

// Words of 1–2 letters ("st", "ne") must match a whole word, longer ones match word starts.
const hit = (tok, ws) => (tok.length <= 2 ? ws.includes(tok) : ws.some(x => x.startsWith(tok)));
const phrase = (f, q) => ` ${f} `.includes(` ${q.n}${q.w[q.w.length - 1].length <= 2 ? ' ' : ''}`);

const NONE = { ok: false, score: 0, deal: null };
const W_NAME = 30, W_PLACE = 25, W_DEAL = 5;

/**
 * Does compiled card `c` match parsed query `q`? Every word must hit the name,
 * place or a confirmed deal. Score ranks clear name and location matches first;
 * `deal` is the deal text that carried the match when name/place alone did not.
 */
export function scoreBar(c, q) {
  if (!q) return { ok: true, score: 0, deal: null };
  let min = Infinity, deal = null;
  for (const tok of q.w) {
    let best = 0;
    if (hit(tok, c.name.w)) best = W_NAME;
    else if (c.place.some(p => hit(tok, p.w))) best = W_PLACE;
    else {
      const d = c.deals.find(x => hit(tok, x.w));
      if (d) { best = W_DEAL; deal = deal || d.raw; }
    }
    if (!best) return NONE;
    min = Math.min(min, best);
  }
  let score = min;
  const nm = c.name.n;
  if (nm === q.n) score = 100;
  else if (nm.startsWith(q.n)) score = Math.max(score, 90);
  else if (phrase(nm, q)) score = Math.max(score, 80);
  if (c.place.some(p => p.n === q.n)) score = Math.max(score, 70);
  else if (c.place.some(p => phrase(p.n, q))) score = Math.max(score, 50);
  if (score <= W_DEAL && c.deals.some(d => phrase(d.n, q))) score = 10;
  // A deal line is only worth showing when name/place do not already explain the match.
  return { ok: true, score, deal: score >= W_PLACE ? null : deal };
}

/** Stable relevance sort: best matches first, ties keep their current order. */
export const byRelevance = (items, q, get) => {
  if (!q) return items;
  const scored = items.map((item, i) => ({ item, i, s: scoreBar(get(item), q).score }));
  return scored.sort((a, z) => z.s - a.s || a.i - z.i).map(x => x.item);
};

export const searchStatus = (q, n) => `${n} bar${n === 1 ? '' : 's'} match “${q}”`;
