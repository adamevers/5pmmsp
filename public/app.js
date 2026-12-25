// Client enhancements: live clock + countdowns, near-me sort, filters,
// favorites (localStorage), share + report modals, platform-aware
// directions. Privacy: geolocation + distance math stay on this device.
import { nowInChicago as chicagoNow, isActive, rankBars, windowStatus, fmtWindow } from './time.js';
import {
  parseFilters, writeFilters, filtersQuery, hasFacets, hasOfferFacet, isDefault, momentOf, matches, describe,
  offerSupport, nextUp, emptyText, DAY_KEYS, timeParam, planLabel,
} from './filters.js';
import { compile, parseQuery, scoreBar, cleanQuery, searchStatus } from './search.js';
import { listPreview, listShareUrl, barShareMoment, barShareQuery, nativeShare, copyText } from './share.js';

(() => {
  const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  // ---------- live clock + status ----------
  function updateClock(now) {
    const h = Math.floor(now.minutes / 60) % 12 || 12;
    const label = `${DOW[now.dow]} ${h}:${String(now.minutes % 60).padStart(2, '0')} ${now.minutes < 720 ? 'AM' : 'PM'}`;
    document.querySelectorAll('[data-clock]').forEach(el => { el.textContent = label; });
  }
  const schedules = new Map();
  for (const card of document.querySelectorAll('[data-hh]')) {
    // Search data is parsed + normalised once here, so a keystroke only compares words.
    schedules.set(card, {
      hh: JSON.parse(card.dataset.hh), hours: JSON.parse(card.dataset.hours),
      raw: card.dataset.raw ? JSON.parse(card.dataset.raw) : null,
      search: card.dataset.s ? compile(JSON.parse(card.dataset.s)) : null,
    });
  }

  // `state` (filters) is declared further down; this only runs after it exists.
  function updateStatuses(now) {
    updateClock(now);
    const moment = momentOf(state, now);
    for (const [card, { hh, hours }] of schedules) {
      const open = card.querySelector('[data-open]');
      if (open) {   // actual status, always real now
        const live = hours.some(h => isActive(h, now));
        open.textContent = live ? 'Open' : 'Closed';
        open.className = live ? 'is-open' : 'is-closed';
      }
      if (!card.matches('.card')) continue;
      const el = card.querySelector('[data-status]');
      if (!el) continue;
      const st = state.view === 'plan' ? describe(hh, now, state) : windowStatus(hh, now);
      card.classList.toggle('active', st.cls === 'now');
      el.className = st.cls;
      el.textContent = st.text;
      const deal = card.querySelector('[data-deal]');
      if (deal && hh.length) {
        deal.textContent = st.deal || '';
        deal.hidden = !deal.textContent;
      }
    }
  }

  // ---------- favorites (localStorage) ----------
  const FAV_KEY = '5pm:favs';
  const readFavs = () => { try { return new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]')); } catch { return new Set(); } };
  let favs = readFavs();
  const writeFavs = () => { try { localStorage.setItem(FAV_KEY, JSON.stringify([...favs])); } catch {} };
  function paintFavs() {
    document.querySelectorAll('[data-fav]').forEach(b => {
      const on = favs.has(b.dataset.fav);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.classList.toggle('on', on);
    });
  }
  paintFavs();
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-fav]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();       // don't trigger the card link
    const slug = b.dataset.fav;
    const on = !favs.has(slug);
    if (on) favs.add(slug); else favs.delete(slug);
    writeFavs(); paintFavs();
    // Tell the server the tally moved — not who moved it. keepalive so the
    // beat survives the card navigation that often follows a tap.
    try {
      fetch('/api/fav', {
        method: 'POST', keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug, on }),
      }).catch(() => {});
    } catch {}
    const n = b.querySelector('[data-fav-n]');
    if (n) {
      const next = Math.max(0, (parseInt(n.textContent, 10) || 0) + (on ? 1 : -1));
      n.textContent = next ? String(next) : '';
    }
    if (state.saved) applyFilters();
    suggestApi?.refresh();
  });

  // ---------- near me ----------
  const container = document.querySelector('[data-cards]');
  const cards = () => container ? [...container.querySelectorAll('.card')] : [];
  let userPos = null;
  let mapOn = false, mapApi = null, mapWant = location.hash === '#map';   // mapWant: URL intent, set before the map has loaded
  let suggestApi = null, geo = 'idle';   // suggestions (MSP-19): geo is 'idle' | 'on' | 'denied'
  let nearSorted = false;   // distance order wins over relevance once Near me ran
  const btn = document.querySelector('[data-nearme]');
  const fallback = document.querySelector('[data-nearme-fallback]');
  if (container && btn && 'geolocation' in navigator) {
    btn.hidden = false;
    if (fallback) fallback.classList.replace('primary', 'ghost');
    btn.addEventListener('click', () => {
      btn.textContent = '◉ locating…';
      navigator.geolocation.getCurrentPosition(pos => {
        const { latitude: lat, longitude: lng } = pos.coords;
        userPos = { lat, lng };   // stays in this closure; the map only draws a dot from it
        const R = 3958.8, rad = d => d * Math.PI / 180;
        const dist = (la, lo) => {
          const dLa = rad(la - lat), dLo = rad(lo - lng);
          const a = Math.sin(dLa / 2) ** 2 + Math.cos(rad(lat)) * Math.cos(rad(la)) * Math.sin(dLo / 2) ** 2;
          return 2 * R * Math.asin(Math.sqrt(a));
        };
        cards().map(c => ({ c, d: dist(+c.dataset.lat, +c.dataset.lng) }))
          .sort((a, b) => a.d - b.d)
          .forEach(({ c, d }) => {
            const el = c.querySelector('[data-dist]');
            if (el) { el.hidden = false; el.textContent = `${d < 10 ? d.toFixed(1) : Math.round(d)} mi`; }
            container.appendChild(c);
          });
        btn.innerHTML = '<span class="nm-ico">◉</span><span>sorted by distance</span>'; // static markup
        container.removeAttribute('data-ranked');
        nearSorted = true;
        btn.disabled = true;
        mapApi?.refresh();
        geo = 'on'; suggestApi?.refresh();
      }, () => {
        btn.textContent = '◉ location unavailable'; btn.disabled = true;
        geo = 'denied'; suggestApi?.refresh();
      }, { maximumAge: 300000, timeout: 8000 });
    });
  }

  // ---------- filters: URL is the single source of truth ----------
  // The server renders the same state from the query string; this layer keeps it
  // live and in sync with reload and back/forward. Never put location or saved
  // bar IDs in the URL.
  const filters = document.querySelector('[data-filters]');
  const form = document.querySelector('[data-filterform]');
  const rail = document.querySelector('[data-status-rail]');
  const timerow = document.querySelector('[data-timerow]');
  const readUrl = () => parseFilters(new URLSearchParams(location.search), chicagoNow());
  const qInput = document.querySelector('[data-q]');
  const qStatus = document.querySelector('[data-search-status]');
  const origin = new Map(cards().map((c, i) => [c, i]));   // server order, to restore after a search
  let state = readUrl();
  let lastQ = '', statusTimer;
  let lastPlan = { day: state.day, time: state.time };

  function updateCount(n) {
    const el = document.querySelector('[data-count]');
    if (el) el.textContent = `${n} bar${n === 1 ? '' : 's'}`;
  }
  // Search status is announced politely, and not on every keystroke.
  function paintStatus(n, wait = 0) {
    if (!qStatus) return;
    clearTimeout(statusTimer);
    const paint = () => {
      qStatus.hidden = !state.q;
      qStatus.textContent = state.q ? searchStatus(state.q, n) : '';
    };
    if (wait && state.q) statusTimer = setTimeout(paint, wait); else paint();
  }
  // Best name/place matches first; ties keep ranked (or server) order; Near me's distance order is left alone.
  function reorder(now) {
    if (!container || nearSorted) return;
    let list = cards();
    if (container.hasAttribute('data-ranked')) {
      list = rankBars(list.map(card => ({
        card, name: card.querySelector('h3').textContent, windows: schedules.get(card).hh,
      })), momentOf(state, now)).map(x => x.card);
    } else list.sort((a, b) => origin.get(a) - origin.get(b));
    const q = parseQuery(state.q);
    if (q) {
      const score = new Map(list.map(c => [c, scoreBar(schedules.get(c).search, q).score]));
      list.sort((a, b) => score.get(b) - score.get(a));   // stable
    }
    list.forEach((card, i) => { if (container.children[i] !== card) container.insertBefore(card, container.children[i]); });
  }
  function applyFilters(now = chicagoNow(), { typing = false } = {}) {
    if (!typing) updateStatuses(now);   // statuses do not depend on the query
    if (!container) return;
    const moment = momentOf(state, now);
    const q = parseQuery(state.q);
    let shown = 0;
    const visible = [];
    cards().forEach(c => {
      const { hh, hours, search, raw } = schedules.get(c);
      const d = c.dataset;
      const item = {
        windows: hh, hours, price: d.price, category: d.cat, offerWindows: raw,
        patio: 'patio' in d, rooftop: 'rooftop' in d, verified: 'verified' in d, search,
      };
      let show = matches(item, state, now);
      if (show && state.saved && !favs.has(d.slug)) show = false;
      c.hidden = !show;
      const note = c.querySelector('[data-deal-match]');
      if (note) {
        const found = show && q ? scoreBar(search, q).deal : null;
        const hit = found && found !== c.querySelector('[data-deal]')?.textContent ? found : null;   // no repeat of the deal line
        note.hidden = !hit;
        note.textContent = hit ? `Deal match: ${hit}` : '';
      }
      const offer = c.querySelector('[data-offer-match]');
      if (offer) {
        const lines = show && hasOfferFacet(state) ? offerSupport(item, state, now) : [];
        offer.hidden = !lines.length;
        offer.textContent = lines.length ? `Offer match: ${lines.join(' · ')}` : '';
      }
      if (show) { shown++; visible.push(c); }
    });
    if (state.q || lastQ) reorder(now);
    lastQ = state.q;
    updateCount(shown);
    if (mapOn) mapApi?.update(mapItems());
    suggestApi?.refresh();
    paintStatus(shown, typing ? 500 : 0);
    const empty = document.querySelector('[data-empty]');
    if (!empty) return;
    empty.hidden = shown > 0;
    if (shown > 0) return;
    empty.querySelector('[data-empty-text]').textContent = emptyText(state);
    const hint = empty.querySelector('[data-upcoming]');
    hint.textContent = '';
    const up = state.q ? null : nextUp(cards().map(c => ({ c, windows: schedules.get(c).hh })), moment);
    if (up) {
      const link = document.createElement('a');
      link.href = up.item.c.querySelector('.card-link').href;
      link.textContent = up.item.c.querySelector('h3').textContent;
      hint.append('Next up: ', link, ` · ${DOW[up.dow]} ${fmtWindow(up.hh)}`);
    }
  }
  // Reflect `state` in the controls and re-point every link that carries it.
  function syncControls() {
    const q = filtersQuery(state);
    rail?.querySelectorAll('a[data-st]').forEach(a => {
      a.toggleAttribute('aria-current', a.dataset.st === state.view);
      if (a.dataset.st === state.view) a.setAttribute('aria-current', 'true');
      a.href = location.pathname + filtersQuery({ ...state, view: a.dataset.st });
    });
    if (form) {
      form.elements.view.value = state.view;
      if (timerow) timerow.hidden = state.view !== 'plan';
      form.elements.day.value = DAY_KEYS[state.day];
      form.elements.time.value = timeParam(state.time);
      form.querySelectorAll('input[type="checkbox"], input[type="radio"]').forEach(i => {
        const v = i.name === 'price' ? state.price.includes(+i.value)
          : i.name === 'cat' ? state.cat.includes(i.value)
          : i.name === 'offer' ? state.offer.includes(i.value)
          : i.name === 'deal' ? state.deal === i.value : state[i.name];
        i.checked = !!v;
      });
      if (filters && hasFacets({ ...state, saved: false })) filters.open = true;
      form.querySelectorAll('[data-reset]').forEach(a => { a.hidden = isDefault(state); });
    }
    document.querySelectorAll('[data-reset-empty]').forEach(a => { a.href = location.pathname; });
    const plain = filtersQuery({ ...parseFilters('', chicagoNow()), q: state.q });
    document.querySelectorAll('[data-q-clear]').forEach(a => {
      a.hidden = !state.q; a.href = location.pathname + filtersQuery({ ...state, q: '' });
    });
    document.querySelectorAll('[data-q-only]').forEach(a => {
      a.hidden = !state.q || isDefault({ ...state, q: '' }); a.href = location.pathname + plain;
    });
    document.querySelectorAll('[data-q-all]').forEach(a => { a.hidden = !state.q || location.pathname === '/'; });
    // Never rewrite the box while someone is typing in it (it would eat trailing spaces).
    if (qInput && (document.activeElement !== qInput || cleanQuery(qInput.value) !== state.q)) qInput.value = state.q;
    document.querySelectorAll('[data-keep]').forEach(a => { a.href = a.dataset.keep + q + (a.dataset.hash || ''); });
    const bad = document.querySelector('[data-invalid]');
    if (bad && !state.invalid.length) bad.hidden = true;
  }
  function commit(next, { push = true } = {}) {
    state = { ...next, invalid: [] };
    if (state.view === 'plan') lastPlan = { day: state.day, time: state.time };
    // Rebuilt from scratch: only filter state (plus the signup note) survives, so a
    // stray lat/lng/ID in an inbound link is dropped, not carried along.
    const url = new URL(location.pathname, location.origin);
    if (new URLSearchParams(location.search).has('subscribed')) url.searchParams.set('subscribed', '1');
    writeFilters(url.searchParams, state);
    const target = url.pathname + url.search + (mapWant ? '#map' : '');
    if (target !== location.pathname + location.search + location.hash) history[push ? 'pushState' : 'replaceState'](null, '', target);
    syncControls();
    applyFilters();
  }
  const fromForm = () => {
    const f = new FormData(form);
    return parseFilters(new URLSearchParams([...f].filter(([, v]) => v !== '')), chicagoNow());
  };
  if (container && form) {
    document.querySelectorAll('[data-apply]').forEach(b => { b.hidden = true; }); // auto-applies with JS
    form.addEventListener('submit', e => { e.preventDefault(); commit(fromForm()); });
    form.addEventListener('change', () => {
      const next = fromForm();
      next.view = state.view;
      commit(next);
    });
    rail?.addEventListener('click', e => {
      const a = e.target.closest('a[data-st]');
      if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
      e.preventDefault();
      const next = { ...state, view: a.dataset.st };
      if (next.view === 'plan') Object.assign(next, lastPlan);
      commit(next);
      if (next.view === 'plan') document.querySelector('[data-hh-day]')?.focus();
    });
    document.querySelectorAll('[data-reset], [data-reset-empty]').forEach(a => a.addEventListener('click', e => {
      e.preventDefault();
      commit(parseFilters('', chicagoNow()));
    }));
    // Typing filters in place; the URL follows quietly (replace, not push) so Back is not flooded.
    let urlTimer;
    qInput?.addEventListener('input', () => {
      const q = cleanQuery(qInput.value);
      if (q === state.q) return;
      state = { ...state, q, invalid: [] };
      applyFilters(chicagoNow(), { typing: true });
      clearTimeout(urlTimer);
      urlTimer = setTimeout(() => commit(state, { push: false }), 300);
    });
    qInput?.addEventListener('keydown', e => {
      if (e.key === 'Escape' && qInput.value) { e.preventDefault(); qInput.value = ''; commit({ ...state, q: '' }); }
    });
    document.querySelectorAll('[data-q-clear]').forEach(a => a.addEventListener('click', e => {
      e.preventDefault();
      commit({ ...state, q: '' });
      qInput?.focus();
    }));
    document.querySelectorAll('[data-q-only]').forEach(a => a.addEventListener('click', e => {
      e.preventDefault();
      commit({ ...parseFilters('', chicagoNow()), q: state.q });
    }));
    window.addEventListener('popstate', () => { state = readUrl(); syncControls(); setMode(location.hash === '#map', { record: false }); applyFilters(); });
    // Normalise odd links (bad values, stray param order) without adding history.
    commit(state, { push: false });
  } else syncControls();

  // ---------- list / map switch ----------
  // The map script loads on first use. Filters and the list stay in the DOM, so the
  // pins are read from the visible cards: same deal, time, directions and detail link.
  const vsw = document.querySelector('[data-viewswitch]');
  const mapHost = document.querySelector('[data-map]');
  const mapNote = document.querySelector('[data-map-note]');
  let mapLoad = null, listScroll = 0;
  const num = v => (v == null || v === '' ? NaN : Number(v));
  function mapItems() {
    return cards().filter(c => !c.hidden).map(c => ({
      slug: c.dataset.slug, name: c.querySelector('h3').textContent.trim(),
      lat: num(c.dataset.lat), lng: num(c.dataset.lng),
      status: c.querySelector('[data-status]')?.textContent.trim() || '', live: c.classList.contains('active'),
      deal: (() => { const d = c.querySelector('[data-deal]'); return d && !d.hidden ? d.textContent.trim() : ''; })(),
      dir: c.querySelector('a.dir')?.href || '#', detail: c.querySelector('.card-link')?.href || `/bar/${c.dataset.slug}`,
    }));
  }
  // ---------- suggestions (MSP-19): optional, loaded on first open, all on this device ----------
  const sgBtn = document.querySelector('[data-suggest-btn]'), sgRoot = document.querySelector('[data-suggest]');
  if (sgBtn && sgRoot && container) {
    sgBtn.hidden = false;
    const items = () => cards().map(c => {
      const d = c.dataset;
      return {
        slug: d.slug, name: c.querySelector('h3').textContent.trim(), windows: schedules.get(c).hh,
        price: +d.price || 0, category: d.cat, patio: 'patio' in d, rooftop: 'rooftop' in d,
        check: d.check, lat: num(d.lat), lng: num(d.lng), visible: !c.hidden,
      };
    });
    sgBtn.addEventListener('click', async () => {
      const open = sgRoot.hidden;
      sgRoot.hidden = !open;
      sgBtn.setAttribute('aria-expanded', String(open));
      if (!open || suggestApi) { suggestApi?.refresh(); return; }
      try {
        const { mount } = await import('./suggest-ui.js');
        let store = null;
        try { store = localStorage; } catch {}
        suggestApi = mount({
          root: sgRoot, storage: store, items, saved: () => favs, geo: () => geo, pos: () => userPos,
          moment: () => momentOf(state, chicagoNow()),
          when: () => state.view === 'plan' ? planLabel(state) : 'now',
          href: slug => cards().find(c => c.dataset.slug === slug)?.querySelector('.card-link')?.href || `/bar/${slug}`,
        });
      } catch {
        sgRoot.replaceChildren(Object.assign(document.createElement('p'), { textContent: 'Suggestions could not load. The list below still works.' }));
      }
    });
  }
  function paintSwitch() {
    vsw?.querySelectorAll('[data-view-btn]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.viewBtn === 'map') === mapOn)));
  }
  async function setMode(wantMap, { record = true } = {}) {
    if (!vsw || !container || wantMap === mapOn) return;
    mapWant = wantMap;
    if (wantMap) {
      listScroll = window.scrollY;
      mapNote.hidden = true;
      try {
        mapLoad ||= import('/map.js?v=1');
        const mod = await mapLoad;
        mapOn = true;
        container.hidden = true; mapHost.hidden = false;
        mapApi ||= mod.createMap(mapHost, { getPosition: () => userPos });
        mapApi.update(mapItems());
      } catch {
        mapLoad = null; mapOn = mapWant = false;
        history.replaceState(null, '', location.pathname + location.search);
        mapNote.textContent = 'The map could not load. The list has every bar, deal and directions link.';
        mapNote.hidden = false;
      }
    } else {
      mapOn = false;
      mapHost.hidden = true; container.hidden = false;
      window.scrollTo(0, listScroll);
    }
    paintSwitch();
    if (record) commit(state, { push: true });
  }
  if (container && vsw && mapHost) {
    vsw.hidden = false;
    vsw.addEventListener('click', e => {
      const b = e.target.closest('[data-view-btn]');
      if (b) setMode(b.dataset.viewBtn === 'map');
    });
    if (location.hash === '#map') setMode(true, { record: false });
  }

  let lastMinute;
  function tick() {
    const minute = Math.floor(Date.now() / 60000);
    if (minute === lastMinute) return;
    lastMinute = minute;
    const now = chicagoNow();
    if (container?.hasAttribute('data-ranked') && !state.q) {
      const current = cards();
      const ranked = rankBars(current.map(card => ({
        card, name: card.querySelector('h3').textContent, windows: schedules.get(card).hh,
      })), momentOf(state, now));
      ranked.forEach(({ card }, i) => {
        if (container.children[i] !== card) container.insertBefore(card, container.children[i]);
      });
    }
    applyFilters(now);
  }
  tick();
  setInterval(tick, 1000);

  // ---------- bar roulette: slow tumble, land, confetti, View or Roll again ----------
  function confetti() {
    const wrap = document.createElement('div');
    wrap.className = 'confetti';
    const colors = ['#FFB84D', '#C8322B', '#2E6B4F', '#F4E9D8'];
    // Two cannons: left corner fires right+up, right corner fires left+up
    for (let i = 0; i < 120; i++) {
      const p = document.createElement('i');
      const isLeft = i < 60;
      // Start position: tight cluster near each bottom corner
      p.style.left = isLeft
        ? (Math.random() * 8 + 1) + '%'
        : (91 + Math.random() * 8) + '%';
      p.style.bottom = (Math.random() * 6 + 2) + '%';
      // Horizontal travel: fan outward from corner, left cannon goes right, right goes left
      const spreadX = (Math.random() * 55 + 20);  // 20–75vw horizontal
      const spreadY = -(Math.random() * 55 + 35); // 35–90vh upward (negative = up)
      p.style.setProperty('--cx', (isLeft ? spreadX : -spreadX) + 'vw');
      p.style.setProperty('--cy', spreadY + 'vh');
      p.style.setProperty('--cr', ((Math.random() > 0.5 ? 1 : -1) * (270 + Math.random() * 450)) + 'deg');
      p.style.background = colors[i % colors.length];
      p.style.animationDelay = Math.random() * 0.25 + 's';
      p.style.animationDuration = 0.8 + Math.random() * 0.7 + 's';
      wrap.appendChild(p);
    }
    document.body.appendChild(wrap);
  }
  // Clean up overlay if user returns via back button (bfcache restore)
  window.addEventListener('pageshow', e => {
    if (e.persisted) {
      tick();
      document.querySelector('.roll-overlay')?.remove();
      document.querySelector('.confetti')?.remove();
    }
  });
  const roulette = document.querySelector('[data-roulette]');
  if (roulette) roulette.addEventListener('click', () => {
    if (document.querySelector('.roll-overlay')) return;
    const now = chicagoNow();
    const pool = cards().filter(c => !c.hidden && schedules.get(c).hh.some(h => isActive(h, now)));
    const any = cards().filter(c => !c.hidden);
    const from = pool.length ? pool : any;
    if (!from.length) return;
    const pick = a => a[Math.floor(Math.random() * a.length)];
    const chosen = pick(from);
    // Full-screen takeover — bar name always set via .textContent (never innerHTML)
    const ov = document.createElement('div');
    ov.className = 'roll-overlay';
    ov.innerHTML = '<div class="roll-dice">🎲</div><div class="roll-name"></div><div class="roll-sub">rolling…</div><div class="roll-actions" hidden></div>';
    document.body.appendChild(ov);
    const nameEl = ov.querySelector('.roll-name');
    const subEl = ov.querySelector('.roll-sub');
    const actEl = ov.querySelector('.roll-actions');
    let spins = 0;
    const iv = setInterval(() => {
      nameEl.textContent = pick(from).querySelector('h3').textContent.trim();
      if (++spins >= 10) {
        clearInterval(iv);
        ov.classList.add('landed');
        ov.querySelector('.roll-dice').textContent = '🍻';
        nameEl.textContent = chosen.querySelector('h3').textContent.trim();
        subEl.textContent = "tonight's pick";
        // Build buttons via DOM — bar slug is safe but keep innerHTML clean
        const viewA = document.createElement('a');
        viewA.className = 'btn-roll primary';
        viewA.textContent = 'View bar →';
        viewA.href = `/bar/${chosen.dataset.slug}`;
        const againBtn = document.createElement('button');
        againBtn.className = 'btn-roll ghost';
        againBtn.textContent = 'Roll again';
        againBtn.addEventListener('click', () => {
          ov.remove();
          document.querySelector('.confetti')?.remove();
          roulette.click();
        });
        actEl.appendChild(viewA);
        actEl.appendChild(againBtn);
        actEl.hidden = false;
        confetti();
      }
    }, 260);
    // Tap overlay background to dismiss
    ov.addEventListener('click', e => {
      if (e.target === ov) {
        ov.remove();
        document.querySelector('.confetti')?.remove();
      }
    });
  });

  // ---------- modals (share + report) ----------
  function wireModal(openSel, id, closeSel) {
    const dlg = document.getElementById(id);
    if (!dlg) return;
    document.querySelectorAll(openSel).forEach(o => o.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); dlg.showModal(); }));
    dlg.querySelector(closeSel)?.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  }
  wireModal('[data-open-report]', 'report-dialog', '[data-close-report]');
  wireModal('[data-open-share]', 'share-dialog', '[data-close-share]');
  // Card Share / Report arrive as /bar/x#share or #report: open that dialog.
  const openFromHash = () => {
    const dlg = document.getElementById({ '#share': 'share-dialog', '#report': 'report-dialog' }[location.hash] || '-');
    if (dlg && !dlg.open) dlg.showModal();
  };
  openFromHash();
  window.addEventListener('hashchange', openFromHash);
  // On listings, Share uses the native sheet when there is one. The link carries the day/time being
  // looked at (never filters like search or saved bars, never location).
  document.addEventListener('click', async e => {
    const a = e.target.closest('a[data-share]');
    if (!a || !navigator.share || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    const hh = schedules.get(a.closest('[data-hh]'))?.hh || [];
    const q = barShareQuery(state, barShareMoment(state, hh, chicagoNow()));
    const url = new URL(a.dataset.keep + q, location.origin).href;
    // Dismissing the sheet is fine; any other failure falls back to the bar page's share box.
    if (await nativeShare(navigator, { title: a.dataset.title, url }) === 'failed') location.href = a.href;
  });

  // Copy + status, shared by the bar and list share boxes. Never throws; a refused clipboard leaves
  // the text selected and says how to copy it by hand.
  const copyFrom = async (field, text, statusEl, btn, label) => {
    const r = await copyText(text, {
      clipboard: navigator.clipboard,
      select: () => { field.focus(); field.select(); field.setSelectionRange?.(0, text.length); },
      exec: c => document.execCommand(c),
    });
    if (statusEl) statusEl.textContent = r === 'copied' ? 'Link copied.' : 'Copy was blocked. The link is selected: press Ctrl/Cmd+C, or touch and hold to copy.';
    if (r === 'copied' && btn) { btn.textContent = 'Copied ✓'; setTimeout(() => { btn.textContent = label; }, 1800); }
  };
  const nativeNote = (r, statusEl) => {
    if (!statusEl) return;
    statusEl.textContent = r === 'cancelled' ? '' : r === 'failed' || r === 'unsupported' ? 'Sharing is not available here. Use Copy.' : 'Shared.';
  };

  const copyBtn = document.querySelector('[data-copy-share]');
  if (copyBtn) {
    const field = document.getElementById('share-text');
    const status = document.querySelector('[data-copy-status]');
    copyBtn.addEventListener('click', () => copyFrom(field, field?.value || '', status, copyBtn, 'Copy'));
    const nat = document.querySelector('[data-share-native]');
    if (nat && navigator.share) {
      nat.hidden = false;
      nat.addEventListener('click', async () => {
        const text = field?.value || '';
        const url = (text.match(/https:\/\/\S+$/) || [''])[0];
        nativeNote(await nativeShare(navigator, { title: document.querySelector('h1')?.textContent.trim(), text: text.replace(url, '').trim(), url }), status);
      });
    }
  }

  // ---------- share this list ----------
  const lsDialog = document.querySelector('[data-list-share]');
  const lsOpen = document.querySelector('[data-share-list]');
  if (lsDialog && lsOpen) {
    lsOpen.hidden = false;
    const $ = sel => lsDialog.querySelector(sel);
    const urlField = $('[data-ls-url]'), qBox = $('[data-ls-q]'), status = $('[data-ls-status]'), nat = $('[data-ls-native]');
    let preview;
    const paint = () => {
      const now = chicagoNow();
      const includeQ = !state.q || qBox.checked;
      preview = listPreview(lsOpen.dataset.area, { ...state, q: includeQ ? state.q : '' }, now, { count: document.querySelectorAll('[data-cards] .card:not([hidden])').length });
      $('[data-ls-title]').textContent = preview.title;
      $('[data-ls-facts]').textContent = [...preview.facts, 'Chicago time'].join(' · ');
      const notes = $('[data-ls-notes]');
      notes.replaceChildren(...preview.notes.map(n => Object.assign(document.createElement('li'), { textContent: n })));
      urlField.value = listShareUrl(location.pathname, state, now, { includeQ });
      status.textContent = '';
    };
    lsOpen.addEventListener('click', () => {
      // Search is only shared when the box says so: it defaults on because the list on screen depends on it.
      $('[data-ls-qrow]').hidden = !state.q;
      $('[data-ls-qtext]').textContent = state.q ? `“${state.q}”` : '';
      qBox.checked = true;
      paint();
      if (!lsDialog.open) lsDialog.showModal();
    });
    qBox.addEventListener('change', paint);
    $('[data-ls-close]').addEventListener('click', () => lsDialog.close());
    lsDialog.addEventListener('click', e => { if (e.target === lsDialog) lsDialog.close(); });
    $('[data-ls-copy]').addEventListener('click', e => copyFrom(urlField, urlField.value, status, e.currentTarget, 'Copy link'));
    if (navigator.share) {
      nat.hidden = false;
      nat.addEventListener('click', async () => {
        nativeNote(await nativeShare(navigator, { title: preview.title, text: [...preview.facts, 'Chicago time'].join(' · '), url: urlField.value }), status);
      });
    }
  }

  // ---------- collapsible hours toggle (bar detail page) ----------
  document.querySelectorAll('[data-hh-toggle]').forEach(toggle => {
    toggle.addEventListener('click', () => {
      const expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!expanded));
      const target = document.getElementById(toggle.getAttribute('aria-controls'));
      if (target) target.hidden = expanded;
    });
  });

  // ---------- platform-aware directions (iOS → Apple Maps) ----------
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) document.querySelectorAll('a.dir[data-lat]').forEach(a => {
    a.href = `https://maps.apple.com/?q=${a.dataset.q}&ll=${a.dataset.lat},${a.dataset.lng}`;
  });

  // ---------- PWA ----------
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
