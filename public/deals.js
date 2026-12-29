// What a deal string tells a visitor. Shared by the server pages and the browser cards.

export const MISSING_DEAL_TEXT = 'Times only. Ask the bar about prices.';

// A price ($4, $2 off), a discount (half off, BOGO, 2-for-1, 25% off, free) or a named menu item.
const PRICE = /\$\s?\d|\b\d+(?:\.\d+)?\s?%|\bhalf[- ]?(?:off|price)|\b1\/2\b|\bbogo\b|\b\d\s?-?\s?for\s?-?\s?\$?\d|\bfree\b/i;
const ITEM = new RegExp('\\b(?:' + [
  'wings?', 'tacos?', 'taquitos?', 'oysters?', 'burgers?', 'brats?', 'pizzas?', 'flatbreads?', 'nachos', 'fries', 'tots',
  'pretzels?', 'sliders?', 'sushi', 'queso', 'popcorn', 'margaritas?', 'sangria', 'martinis?', 'manhattans?', 'mimosas?',
  'micheladas?', 'sake', 'pitchers?', 'buckets?', 'shots?', 'flights?', 'mules?', 'slushies?', 'hamm\'?s', 'pbr', 'coors light',
  'high noon', 'summit', 'dreamyard', 'tito\'?s', 'bottles? of wine', 'cheese curds', 'hummus', 'charcuterie',
].join('|') + ')\\b', 'i');

// Text that only reports that the specifics are not known to us.
const MISSING = /\b(?:not|never)\s+(?:published|itemized|extracted|listed|specified|inline|posted)\b|\bno\s+published\b|\bnot\s+(?:on|inline on)\s+(?:the\s+|their\s+)?(?:site|website)\b|\bdeals?\s+(?:specifics?\s+)?(?:in|on)\s+(?:the\s+|a\s+)?(?:separate\s+)?(?:hh|happy hour|social hour|site)?\s*menu|\bmenu\s+pdf\b|\bnot\s+inline\b/i;

export const hasConcreteDeal = text => {
  const t = String(text || '');
  return PRICE.test(t) || ITEM.test(t);
};

/** Details are missing and nothing concrete is said instead. */
export const dealMissing = text => {
  const t = String(text || '').trim();
  return !!t && !hasConcreteDeal(t) && MISSING.test(t);
};

/** The deal text to show: the plain fallback when the text only says details are missing. */
export const dealDisplay = text => (dealMissing(text) ? MISSING_DEAL_TEXT : text);
