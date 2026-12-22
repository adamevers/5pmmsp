// Client enhancements: live clock + countdowns, near-me sort, filters,
// favorites (localStorage), share + report modals, info tooltip, platform-aware
// directions. Privacy: geolocation + distance math stay on this device.
import { nowInChicago as chicagoNow, isActive, nextStart, rankBars, windowStatus, fmtWindow } from './time.js';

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
    schedules.set(card, { hh: JSON.parse(card.dataset.hh), hours: JSON.parse(card.dataset.hours) });
  }

  function updateStatuses(now, selected) {
    updateClock(now);
    for (const [card, { hh, hours }] of schedules) {
      const open = card.querySelector('[data-open]');
      if (open) {
        const live = hours.some(h => isActive(h, now));
        open.textContent = live ? 'Open' : 'Closed';
        open.className = live ? 'is-open' : 'is-closed';
      }
      const match = selected && hh.find(h => isActive(h, selected));
      card.querySelectorAll('.hh-pill').forEach((pill, i) =>
        pill.classList.toggle('on', !!hh[i] && isActive(hh[i], selected || now)));
      const el = card.querySelector('[data-status]');
      if (!el) continue;
      const st = windowStatus(hh, now);
      card.classList.toggle('active', !selected && st.cls === 'now');
      el.className = match ? 'next' : st.cls;
      if (match) {
        const startDay = selected.minutes < match.start_min ? (selected.dow + 6) % 7 : selected.dow;
        el.textContent = `${DOW[startDay]} · ${fmtWindow(match)}`;
      } else el.textContent = st.text;
      const deal = card.querySelector('[data-deal]');
      if (deal && hh.length) {
        deal.textContent = (match ? match.deals : st.deal) || '';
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
    if (document.querySelector('[data-f="saved"][aria-pressed="true"]')) applyFilters();
  });

  // ---------- near me ----------
  const container = document.querySelector('[data-cards]');
  const cards = () => container ? [...container.querySelectorAll('.card')] : [];
  const btn = document.querySelector('[data-nearme]');
  const fallback = document.querySelector('[data-nearme-fallback]');
  if (container && btn && 'geolocation' in navigator) {
    btn.hidden = false;
    if (fallback) fallback.classList.replace('primary', 'ghost');
    btn.addEventListener('click', () => {
      btn.textContent = '◉ locating…';
      navigator.geolocation.getCurrentPosition(pos => {
        const { latitude: lat, longitude: lng } = pos.coords;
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
        btn.disabled = true;
      }, () => {
        btn.textContent = '◉ location unavailable'; btn.disabled = true;
      }, { maximumAge: 300000, timeout: 8000 });
    });
  }

  // ---------- filters: status rail (when?) + pill shelf (what kind?) ----------
  const filters = document.querySelector('[data-filters]');
  const rail = document.querySelector('[data-status-rail]');
  const timerow = document.querySelector('[data-timerow]');
  let meta = {};                 // slug -> bar (from /api/bars.json)
  let status = 'all';            // all | open | hh | time
  const hhSel = { day: chicagoNow().dow, time: 1020 };
  function updateCount(n) {
    const el = document.querySelector('[data-count]');
    if (!el) return;
    el.textContent = `${n} bar${n === 1 ? '' : 's'}`;
  }
  function applyFilters(now = chicagoNow()) {
    const selected = status === 'time' ? { dow: hhSel.day, minutes: hhSel.time } : null;
    updateStatuses(now, selected);
    if (!container) return;
    const active = filters ? [...filters.querySelectorAll('[aria-pressed="true"]')] : [];
    const groups = {};
    for (const b of active) (groups[b.dataset.f] ||= []).push(b.dataset.v);
    let shown = 0, upcoming = null;
    cards().forEach(c => {
      const m = meta[c.dataset.slug];
      let show = true;
      for (const [f, vals] of Object.entries(groups)) {
        if (f === 'saved') { if (!favs.has(c.dataset.slug)) show = false; }
        else if (vals[0] === undefined) { if (!m || !m[f]) show = false; }      // boolean flag
        else if (!m || !vals.includes(String(m[f]))) show = false;              // value match
      }
      const { hh, hours } = schedules.get(c);
      if (show && status !== 'all') {
        const windows = status === 'open' ? hours : hh;
        show = windows.some(h => isActive(h, selected || now));
        if (!show && status === 'hh') {
          const next = nextStart(hh, now);
          if (next && (!upcoming || next.inMinutes < upcoming.inMinutes)) upcoming = { ...next, card: c };
        }
      }
      c.hidden = !show;
      if (show) shown++;
    });
    updateCount(shown);
    const hint = document.querySelector('[data-upcoming]');
    if (!hint) return;
    hint.hidden = shown > 0 || status !== 'hh';
    if (hint.hidden) return;
    hint.textContent = 'No confirmed happy hours now. ';
    if (upcoming) {
      const { card, dow, hh } = upcoming;
      const link = document.createElement('a');
      link.href = card.querySelector('.card-link').href;
      link.textContent = `Next up: ${card.querySelector('h3').textContent} · ${DOW[dow]} ${fmtWindow(hh)}`;
      hint.append(link);
    } else hint.append('Try All hours or clear filters.');
  }
  function setStatus(st) {
    status = st;
    if (rail) rail.querySelectorAll('button[data-st]').forEach(x =>
      x.setAttribute('aria-pressed', String(x.dataset.st === st)));
    applyFilters();
  }
  if (rail && container) {
    rail.addEventListener('click', e => {
      const b = e.target.closest('button[data-st]');
      if (!b) return;
      if (b.dataset.st === 'time') {
        // Toggle the picker; activating sets status=time, closing reverts to all
        const opening = timerow.hidden;
        timerow.hidden = !opening;
        b.setAttribute('aria-expanded', String(opening));
        setStatus(opening ? 'time' : 'all');
        return;
      }
      if (timerow && !timerow.hidden) {
        timerow.hidden = true;
        rail.querySelector('[data-st="time"]')?.setAttribute('aria-expanded', 'false');
      }
      setStatus(b.dataset.st);
    });
    const daySel = document.querySelector('[data-hh-day]');
    const timeSel = document.querySelector('[data-hh-time]');
    if (daySel && timeSel) {
      daySel.value = String(hhSel.day);
      // Dropdowns auto-apply — no Search button needed
      daySel.addEventListener('change', () => { hhSel.day = +daySel.value; applyFilters(); });
      timeSel.addEventListener('change', () => { hhSel.time = +timeSel.value; applyFilters(); });
    }
  }
  const filtersBtn = document.querySelector('[data-filters-toggle]');
  if (filtersBtn && filters) filtersBtn.addEventListener('click', () => {
    const open = filtersBtn.getAttribute('aria-expanded') === 'true';
    filtersBtn.setAttribute('aria-expanded', String(!open));
    filters.hidden = open;
  });
  if (filters && container) {
    filters.addEventListener('click', e => {
      const b = e.target.closest('button[data-f]');
      if (!b) return;
      const turningOn = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(turningOn));
      applyFilters();
    });
    fetch('/api/bars.json').then(r => r.json())
      .then(({ bars }) => { meta = Object.fromEntries(bars.map(b => [b.slug, b])); applyFilters(); })
      .catch(() => {});
  }
  let lastMinute, lastDay = hhSel.day;
  function tick() {
    const minute = Math.floor(Date.now() / 60000);
    if (minute === lastMinute) return;
    lastMinute = minute;
    const now = chicagoNow();
    if (status !== 'time' && lastDay !== now.dow) {
      hhSel.day = now.dow;
      const day = document.querySelector('[data-hh-day]');
      if (day) day.value = String(now.dow);
    }
    lastDay = now.dow;
    if (container?.hasAttribute('data-ranked')) {
      const current = cards();
      const ranked = rankBars(current.map(card => ({
        card, name: card.querySelector('h3').textContent, windows: schedules.get(card).hh,
      })), now);
      ranked.forEach(({ card }, i) => {
        if (container.children[i] !== card) container.insertBefore(card, container.children[i]);
      });
    }
    applyFilters(now);
  }
  tick();
  setInterval(tick, 1000);

  // ---------- info tooltip (last-verified ⓘ) — floats above everything ----------
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-info]');
    if (!b) { document.querySelectorAll('.info-pop.show').forEach(p => p.classList.remove('show')); return; }
    e.preventDefault(); e.stopPropagation();
    let pop = b.querySelector('.info-pop');
    if (!pop) {
      pop = document.createElement('span');
      pop.className = 'info-pop';
      pop.textContent = b.dataset.info;
      b.appendChild(pop);
    }
    pop.classList.toggle('show');
  });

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

  const copyBtn = document.querySelector('[data-copy-share]');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    const text = document.getElementById('share-text')?.value || '';
    try { await navigator.clipboard.writeText(text); }
    catch { const t = document.getElementById('share-text'); t.select(); document.execCommand('copy'); }
    copyBtn.textContent = 'Copied ✓';
    setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1800);
  });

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
