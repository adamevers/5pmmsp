// MSP-19: the optional "For you" panel. Loaded on first open only, and only when the
// server rendered it (SUGGESTIONS=on). All text goes in via textContent.
import { suggest, createStore, hasPrefs, PREF_PRICES, PREF_CATS } from './suggest.js';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') n.className = v; else n.setAttribute(k, v); }
  n.append(...kids.filter(k => k != null && k !== false));
  return n;
};

/**
 * ctx: { root, items(), saved(), moment(), when(), pos(), geo(), storage }
 * `geo()` is 'idle' | 'on' | 'denied'; only the host page ever asks for a position.
 */
export function mount(ctx) {
  const store = createStore(ctx.storage);
  let prefs = store.read();
  const root = ctx.root;

  function chip(label, checked, on) {
    const i = el('input', { type: 'checkbox' });
    i.checked = checked;
    i.addEventListener('change', () => on(i.checked));
    return el('label', { class: 'fchip' }, i, el('span', {}, label));
  }
  const set = (key, v, on) => {
    const cur = new Set(prefs[key]);
    if (on) cur.add(v); else cur.delete(v);
    prefs = store.write({ ...prefs, [key]: [...cur] });
    render();
  };

  let last = '';
  // The page ticks every minute; only repaint when the answer changed so focus is not lost.
  function render() {
    const res = suggest({ items: ctx.items(), saved: ctx.saved(), prefs, moment: ctx.moment(), when: ctx.when(), pos: ctx.pos() });
    const geo = ctx.geo();
    const key = JSON.stringify([res, prefs, geo]);
    if (key === last) return;
    last = key;
    const keep = root.contains(document.activeElement) ? document.activeElement.closest('label')?.textContent : null;
    root.replaceChildren(...[
      el('h2', { id: 'sg-h' }, 'Suggested for you'),
      el('p', { class: 'sg-note' }, 'Worked out on this device from your saved bars, the choices below and your current filters. Nothing is sent, shared or put in a link.'),
      el('fieldset', { class: 'sg-prefs' }, el('legend', {}, 'Optional: what you like'),
        el('div', { class: 'sg-chips' },
          ...PREF_PRICES.map(n => chip('$'.repeat(n), prefs.price.includes(n), on => set('price', n, on))),
          ...Object.entries(PREF_CATS).map(([c, l]) => chip(l, prefs.cat.includes(c), on => set('cat', c, on))),
          chip('Patio', prefs.patio, on => { prefs = store.write({ ...prefs, patio: on }); render(); }),
          chip('Rooftop', prefs.rooftop, on => { prefs = store.write({ ...prefs, rooftop: on }); render(); }))),
      el('p', { class: 'sg-status', role: 'status' },
        res.picks.length
          ? `${res.total > res.picks.length ? `Top ${res.picks.length} of ${res.total}` : plural(res.picks.length)} for the filters and time above.`
          : 'Nothing fits right now.'),
      res.cold && res.picks.length ? el('p', { class: 'sg-note' }, 'Nothing to go on yet: ranked by timing and freshness only. Save a bar with the heart, or pick what you like above.') : null,
      res.picks.length
        ? el('ol', { class: 'sg-list' }, ...res.picks.map(p => el('li', { class: 'sg-item' },
          el('a', { href: ctx.href(p.slug), class: 'sg-name' }, p.name),
          p.deal ? el('p', { class: 'sg-deal' }, p.deal) : null,
          el('ul', { class: 'sg-why', 'aria-label': `Why ${p.name}` }, ...p.why.map(w => el('li', {}, w))))))
        : el('p', { class: 'sg-note' }, 'Only bars with a confirmed happy hour that matches your time and filters are suggested. Try loosening a filter, or reset below.'),
      el('p', { class: 'sg-note' },
        geo === 'on' ? 'Distance uses your position on this device, for this visit only.'
          : geo === 'denied' ? 'Location is off, so distance isn\'t used. Everything else works.'
          : 'Tap Near me to add distance. Optional; your position never leaves this device.'),
      el('div', { class: 'sg-acts' },
        (() => {
          const b = el('button', { type: 'button', class: 'sg-reset' }, 'Reset suggestions');
          b.disabled = !hasPrefs(prefs);
          b.addEventListener('click', () => { prefs = store.reset(); render(); root.querySelector('legend')?.focus?.(); });
          return b;
        })(),
        el('span', { class: 'sg-note' }, 'Clears your choices above. Saved bars stay saved.'))].filter(Boolean));
    if (keep) [...root.querySelectorAll('label')].find(l => l.textContent === keep)?.querySelector('input')?.focus();
  }
  const plural = n => `${n} suggestion${n === 1 ? '' : 's'}`;
  render();
  return { refresh: render };
}
