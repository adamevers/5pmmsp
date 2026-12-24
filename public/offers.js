// MSP-12: normalise free-text deal copy into offers (what is offered, and at what price).
// Shared by the worker (SSR, admin) and app.js. The original text is never changed: every
// offer keeps the exact clause it came from. Venue price tier (bars.price, $–$$$$) is a
// different thing and lives elsewhere.

/** Drink kinds that can be filtered; `drink` and `food` are the two broad types. */
export const OFFER_KINDS = ['food', 'drink', 'beer', 'wine', 'cocktail', 'na'];
export const OFFER_LABELS = {
  food: 'Food', drink: 'Any drink', beer: 'Beer', wine: 'Wine', cocktail: 'Cocktails & liquor', na: 'Non-alcoholic',
};
/** Deal-price filter. The two limits differ at exactly $5, so labels spell it out. */
export const DEAL_LIMITS = ['lt5', 'le5'];
export const DEAL_LABELS = { lt5: 'Under $5', le5: '$5 or less' };
/** Kinds an admin may set on a window to settle ambiguous copy. */
export const ADMIN_TAGS = ['food', 'beer', 'wine', 'cocktail', 'na', 'drink'];

const KIND_WORDS = {
  beer: /\b(?:beers?|taps?|drafts?|draughts?|pints?|lagers?|ales?|ipas?|pilsners?|stouts?|domestics?|coors|miller|budweiser|bud light|pabst|guinness|summit|grain belt|greenie|hamm'?s|micros?|summits|brews?)\b/,
  wine: /\b(?:wines?|prosecco|champagne|sparkling|bubbly|sauvignon|chardonnay|pinot|merlot|cabernet|riesling|sangria)\b/,
  cocktail: /\b(?:cocktails?|martinis?|margaritas?|daiquiris?|mules?|old fashioneds?|manhattans?|negronis?|mojitos?|spritzes?|spritz|mimosas?|bloody marys?|rails?|micheladas?|cheladas?|radlers?|wells|well (?:drinks?|liquor|pours?)|calls?|you-call-its?|liquor|spirits|shots?|shooters?|whiske?ys?|bourbons?|vodkas?|gins?|tequilas?|rums?|tito'?s|bar pours?)\b/,
  na: /\b(?:non-?alcoholic|non alcoholic|n\/a (?:beer|beverages?|drinks?)|na (?:beer|beverages?|drinks?)|mocktails?|zero[- ]proof|sodas?|lemonade|coffee|espresso|juices?)\b/,
  food: /\b(?:apps?|appetizers?|starters?|food|tacos?|wings?|fries|tots|totchos|pizzas?|flatbreads?|burgers?|sliders?|oysters?|nachos|chips|dip|popcorn|pretzels?|snacks?|bites?|plates?|tapas|sushi|dumplings?|pickles?|deviled eggs|shrimp|quesadillas?|sharables?|shareables?|rolls?|queso|nachos|empanadas?|wontons?|ribs?|curds|charcuterie|sandwich(?:es)?|brats?|hot dogs?|soups?|salads?|entrees?|desserts?)\b/,
  drink: /\b(?:drinks?|beverages?|pours?|alcohol|libations?)\b/,
};
// Words that hint at a drink but do not say which kind. They only decide anything when
// nothing definite is present, and then an admin tag (if any) settles them.
const AMBIGUOUS = /\b(?:bottles?|cans?|tea|seltzers?|high noon|ciders?|mead|sake|flights?|pitchers?|buckets?|towers?)\b/;

const MONEY = String.raw`\$\s?(\d+(?:\.\d{1,2})?)(?:\s*[–—-]\s*\$?(\d+(?:\.\d{1,2})?)(?!\d|:|\s*[ap]\.?m\b))?`;
const ANCHOR = new RegExp(String.raw`(?:(starting at|starts at|from|as low as|up to|under|less than|only|just|about|around|approx\.?|~)\s*)?${MONEY}(?!\d)(\s*(?:off\b|minimum\b|min\b\.?|purchase\b|spend\b))?`, 'gi');
const DISCOUNT = /\b(?:half[- ](?:off|price)|1\/2 (?:off|price)|\d+% off|bogo|buy one,? get one|(?:2|two)[- ]for[- ](?:1|one))\b/gi;
const FREE = /\bfree\b/gi;
const PURCHASE = /(?:\bw\/|\b(?:with|when you|requires?)\b)[^.;,]*\b(?:purchase|buy|order|beverage|drink|entr[eé]e)/i;
const MIN_BEFORE = /(?:minimum|min\.?|purchase of|spend|over|orders? of|with a)\s*$/i;

const tidy = s => s.replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '').replace(/\s+/g, ' ');

function kindsOf(text) {
  const t = text.toLowerCase();
  const kinds = new Set();
  for (const k of ['beer', 'wine', 'cocktail', 'na', 'food']) if (KIND_WORDS[k].test(t)) kinds.add(k);
  if (KIND_WORDS.drink.test(t) || ['beer', 'wine', 'cocktail', 'na'].some(k => kinds.has(k))) kinds.add('drink');
  return kinds;
}

/** Split one window's deal text into parts a person would read as separate specials. */
const parts = text => String(text ?? '').split(/;|\.(?=\s+[A-Z])|\s[|•·]\s|\n/).map(tidy).filter(Boolean);

/**
 * One offer per price/discount mention, plus one unpriced offer for a part that names
 * food or drinks without any amount.
 *   { text, kinds[], price: 'fixed'|'from'|'upto'|'approx'|'discount'|'free'|'free-with-purchase'|'condition'|'none',
 *     amount?, strict?, review? }
 * `amount` is only set for prices that stand for a final price.
 */
export function parseOffers(deals, adminTags = null) {
  const extra = new Set(String(adminTags || '').split(',').map(s => s.trim()).filter(t => ADMIN_TAGS.includes(t)));
  const out = [];
  const finish = (text, price, extraFields, before = '') => {
    let kinds = kindsOf(text);
    if (!kinds.size && before) kinds = kindsOf(before);   // "oysters half dozen $15": item first, price after
    let review = false;
    const definite = [...kinds].some(k => k !== 'drink');
    if (!definite && AMBIGUOUS.test((text + ' ' + before).toLowerCase())) {
      kinds.add('drink');
      if (extra.size) for (const t of extra) { kinds.add(t); if (t !== 'food' && t !== 'drink') kinds.add('drink'); }
      else review = true;
    }
    out.push({ text: tidy(text), kinds: [...kinds], price, ...extraFields, ...(review ? { review } : {}) });
  };

  for (const part of parts(deals)) {
    const marks = [];
    for (const m of part.matchAll(ANCHOR)) {
      const lo = parseFloat(m[2]), hi = m[3] != null ? parseFloat(m[3]) : null;
      const tail = (m[4] || '').trim().toLowerCase();
      const cond = /^(minimum|min|purchase|spend)/.test(tail) || MIN_BEFORE.test(part.slice(0, m.index));
      const q = (m[1] || '').toLowerCase();
      let price = 'fixed', amount = lo, strict = false;
      if (tail.startsWith('off')) price = 'discount';
      else if (cond) price = 'condition';
      else if (/^(about|around|approx|~)/.test(q)) price = 'approx';
      else if (hi != null || /^(starting|starts|from|as low)/.test(q)) price = 'from';
      else if (/^(up to|under|less than)/.test(q)) { price = 'upto'; strict = q !== 'up to'; }
      marks.push({ start: m.index, end: m.index + m[0].length, price, ...(['fixed', 'from', 'upto', 'approx'].includes(price) ? { amount, strict } : {}) });
    }
    for (const rx of [DISCOUNT, FREE]) for (const m of part.matchAll(rx)) {
      if (marks.some(k => m.index >= k.start && m.index < k.end)) continue;
      const isFree = rx === FREE;
      marks.push({ start: m.index, end: m.index + m[0].length, price: isFree ? (PURCHASE.test(part.slice(m.index)) ? 'free-with-purchase' : 'free') : 'discount' });
    }
    marks.sort((a, b) => a.start - b.start);
    // "BOGO 50% off", "$1 off and 2-for-1": adjacent discounts are one offer.
    for (let i = marks.length - 2; i >= 0; i--) {
      const [a, b] = [marks[i], marks[i + 1]];
      if (a.price === 'discount' && b.price === 'discount' && a.amount == null && /^\s*(?:and|or|&|\+|,)?\s*$/i.test(part.slice(a.end, b.start))) {
        marks.splice(i, 2, { ...b, start: a.start });
      }
    }
    if (!marks.length) {
      const kinds = kindsOf(part);
      if (kinds.size || AMBIGUOUS.test(part.toLowerCase())) finish(part, 'none', {});
      continue;
    }
    marks.forEach((k, i) => {
      const next = marks[i + 1]?.start ?? part.length;
      const after = part.slice(k.end, next);
      // Item-first copy ("oysters half dozen $15") reads the words before the price, but only when nothing follows it.
      const before = /[a-z]{3}/i.test(after) ? '' : part.slice(i ? marks[i - 1].end : 0, k.start).split(/[:,]/).pop();
      const { start, end, price, ...rest } = k;
      // A free item is read from the words around it; a priced item from the words after the price.
      finish(part.slice(start, next), price, rest, price === 'free' || price === 'free-with-purchase' ? before + ' ' + after : before);
    });
  }
  // Window-level admin tags settle copy that named no food or drink at all.
  if (extra.size && !out.length && String(deals ?? '').trim())
    out.push({ text: tidy(String(deals)), kinds: [...new Set([...extra, ...([...extra].some(t => t !== 'food' && t !== 'drink') ? ['drink'] : [])])], price: 'none' });
  return out;
}

const cache = new Map();
/** Memoised parseOffers (card lists re-evaluate the same text on every filter change). */
export function offersFor(deals, adminTags = null) {
  const key = (adminTags || '') + '\u0000' + deals;
  let v = cache.get(key);
  if (!v) { v = parseOffers(deals, adminTags); if (cache.size > 2000) cache.clear(); cache.set(key, v); }
  return v;
}

/** Does this offer's price satisfy the deal limit? Only a real final price counts. */
export function withinLimit(offer, limit) {
  if (!limit) return true;
  if (offer.price === 'free') return true;
  if (!['fixed', 'from', 'upto'].includes(offer.price)) return false;
  const a = offer.amount;
  if (limit === 'lt5') return a < 5 || (offer.price === 'upto' && offer.strict && a <= 5);
  return a <= 5;
}

/** Does the offer belong to one of the wanted kinds (any of them)? No wanted kinds = any food or drink. */
export function hasKind(offer, kinds) {
  if (!offer.kinds.length) return false;
  return !kinds.length || kinds.some(k => offer.kinds.includes(k));
}

/** Human price for an offer, e.g. "$3", "from $5", "$2 off", "free with purchase", "price not listed". */
export function priceText(offer) {
  const m = n => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
  switch (offer.price) {
    case 'fixed': return m(offer.amount);
    case 'from': return `from ${m(offer.amount)}`;
    case 'upto': return `up to ${m(offer.amount)}`;
    case 'approx': return `about ${m(offer.amount)}`;
    case 'discount': return 'discount, not a final price';
    case 'free': return 'free';
    case 'free-with-purchase': return 'free with purchase';
    case 'condition': return 'minimum purchase';
    default: return 'price not listed';
  }
}

/** Offers worth an admin's look: ambiguous drink words with no definite kind, or copy with no offer found. */
export function reviewReasons(deals, adminTags = null) {
  const offers = parseOffers(deals, adminTags);
  const reasons = [];
  if (offers.some(o => o.review)) reasons.push('ambiguous drink words (bottles, cans, tea, seltzer…) — pick a kind');
  if (!offers.length && String(deals ?? '').trim()) reasons.push('no food or drink recognised');
  if (offers.some(o => !o.kinds.length && o.price !== 'none')) reasons.push('a price or discount with no recognised food or drink');
  return reasons;
}
