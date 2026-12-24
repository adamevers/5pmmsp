// MSP-13: on-demand map for the results list. No library, no basemap by default:
// venue pins are our own coordinates on an HTML overlay, so nothing leaves the
// device and there is no third-party map data to license. Street tiles
// (OpenStreetMap) load only after an explicit opt-in. The viewport is fitted
// to the matching venues and never to the user's position, so tile requests
// cannot be derived from where someone is. docs/msp-13.md has the details.

const TILE = 256, MIN_Z = 8, MAX_Z = 18, CELL = 48, DEFAULT = { lat: 44.96, lng: -93.2, z: 11 };
export const TILE_URL = (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;

/** Data attributes arrive as strings ("null", ""): anything that is not a real number is NaN. */
export const coord = v => (v == null || v === '' ? NaN : Number(v));
export const validCoord = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng)
  && Math.abs(lat) <= 85 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

// Web Mercator world pixels at zoom z (zoom may be fractional).
export function project(lat, lng, z) {
  const s = TILE * 2 ** z, sin = Math.sin(lat * Math.PI / 180);
  return { x: (lng + 180) / 360 * s, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s };
}
export function unproject(x, y, z) {
  const s = TILE * 2 ** z;
  return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / s))) * 180 / Math.PI, lng: x / s * 360 - 180 };
}

/** Center + zoom that fits every point inside w×h with padding. */
export function fitView(points, w, h, { pad = 56, maxZoom = 16 } = {}) {
  if (!points.length) return { ...DEFAULT };
  const ps = points.map(p => project(p.lat, p.lng, 0));
  const x0 = Math.min(...ps.map(p => p.x)), x1 = Math.max(...ps.map(p => p.x));
  const y0 = Math.min(...ps.map(p => p.y)), y1 = Math.max(...ps.map(p => p.y));
  const dx = x1 - x0, dy = y1 - y0;
  let z = maxZoom - 1;                                    // one venue / identical spots
  if (dx > 1e-9 || dy > 1e-9) {
    z = Math.min(Math.log2(Math.max(w - 2 * pad, 80) / Math.max(dx, 1e-9)),
      Math.log2(Math.max(h - 2 * pad, 80) / Math.max(dy, 1e-9)));
  }
  z = Math.max(MIN_Z, Math.min(maxZoom, z));
  const c = unproject((x0 + x1) / 2 * 2 ** z, (y0 + y1) / 2 * 2 ** z, z);
  return { lat: c.lat, lng: c.lng, z };
}

/** Grid clustering in world pixels, so membership does not change while panning. */
export function cluster(points, z, cell = CELL) {
  const groups = new Map();
  for (const p of points) {
    const w = project(p.lat, p.lng, z), key = `${Math.floor(w.x / cell)},${Math.floor(w.y / cell)}`;
    const g = groups.get(key) || { items: [], sx: 0, sy: 0 };
    g.items.push(p); g.sx += w.x; g.sy += w.y;
    groups.set(key, g);
  }
  return [...groups.values()].map(g => ({ items: g.items, x: g.sx / g.items.length, y: g.sy / g.items.length }));
}

/** Nearest candidate in an arrow direction (screen coords), or null. */
export function nearestInDirection(from, cands, dir) {
  const axis = dir === 'left' || dir === 'right' ? 'x' : 'y', other = axis === 'x' ? 'y' : 'x';
  const sign = dir === 'right' || dir === 'down' ? 1 : -1;
  let best = null, bestScore = Infinity;
  for (const c of cands) {
    const d = (c[axis] - from[axis]) * sign;
    if (d <= 0.5) continue;
    const score = d + 2 * Math.abs(c[other] - from[other]);
    if (score < bestScore) { best = c; bestScore = score; }
  }
  return best;
}

/** Tiles covering the viewport. Takes the view and size only: no user position can reach a URL. */
export function tilesFor(view, w, h) {
  const tz = Math.max(0, Math.min(19, Math.round(view.z))), k = 2 ** (view.z - tz), n = 2 ** tz;
  const c = project(view.lat, view.lng, tz);
  const x0 = Math.floor((c.x - w / 2 / k) / TILE), x1 = Math.floor((c.x + w / 2 / k) / TILE);
  const y0 = Math.max(0, Math.floor((c.y - h / 2 / k) / TILE)), y1 = Math.min(n - 1, Math.floor((c.y + h / 2 / k) / TILE));
  const out = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const wx = ((x % n) + n) % n;
    out.push({ key: `${tz}/${x}/${y}`, url: TILE_URL(tz, wx, y), left: w / 2 + (x * TILE - c.x) * k, top: h / 2 + (y * TILE - c.y) * k, size: TILE * k });
  }
  return out;
}

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const link = (cls, text, href, label, ext) => {
  const a = el('a', cls, text);
  a.href = href; a.setAttribute('aria-label', label);
  if (ext) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  return a;
};

/**
 * Mount the map into `host`. items: [{slug,name,lat,lng,status,live,deal,dir,detail}].
 * getPosition() may return {lat,lng}: drawn as a dot only, never used for the view or tiles.
 */
export function createMap(host, { getPosition = () => null } = {}) {
  host.replaceChildren();
  const tools = el('div', 'mp-tools'), count = el('p', 'mp-count');
  count.setAttribute('role', 'status');
  const btns = el('div', 'mp-btns');
  const mk = (label, text, extra) => { const b = el('button', 'mp-btn', text); b.type = 'button'; b.setAttribute('aria-label', label); if (extra) b.dataset[extra] = ''; return b; };
  const zin = mk('Zoom in', '+'), zout = mk('Zoom out', '−'), fit = mk('Fit map to all matching bars', 'Fit all');
  const tileBtn = mk('Street map tiles from OpenStreetMap, off', 'Street tiles');
  tileBtn.setAttribute('aria-pressed', 'false');
  btns.append(zin, zout, fit, tileBtn);
  tools.append(count, btns);
  const tileNote = el('p', 'mp-note', 'Street tiles come from OpenStreetMap’s servers, which see your IP address and the area on screen — not your position. Off by default.');
  tileNote.hidden = true;
  const vp = el('div', 'mp-vp');
  vp.tabIndex = 0;
  vp.setAttribute('role', 'group');
  vp.setAttribute('aria-label', 'Map of matching bars. Arrow keys move between pins, Shift plus arrow keys pan, plus and minus zoom, zero fits all.');
  const tiles = el('div', 'mp-tiles'), layer = el('div', 'mp-layer');
  const empty = el('p', 'mp-empty', 'No bars match these filters.');
  empty.hidden = true;
  const attr = el('p', 'mp-attr'); attr.hidden = true;
  const oa = el('a', null, 'OpenStreetMap contributors'); oa.href = 'https://www.openstreetmap.org/copyright'; oa.target = '_blank'; oa.rel = 'noopener noreferrer';
  attr.append('© ', oa);
  vp.append(tiles, layer, empty, attr);
  const panel = el('div', 'mp-panel');
  panel.setAttribute('aria-live', 'polite');
  const missingBox = el('div', 'mp-missing'); missingBox.hidden = true;
  host.append(tools, tileNote, vp, panel, missingBox);

  let items = [], pts = [], bySlug = new Map(), sig = '', selected = [], tilesOn = false;
  let cx = 0, cy = 0, z = DEFAULT.z, ox = 0, oy = 0, w = 0, h = 0, pendingFit = true, raf = 0, failed = 0, loaded = 0;
  let clusters = [], lastFocus = null;
  const tileEls = new Map();

  const center = () => unproject(cx, cy, z);
  const setView = v => { const p = project(v.lat, v.lng, v.z); z = v.z; cx = p.x; cy = p.y; };
  const fitNow = () => { setView(fitView(pts, w, h)); selected = selected.filter(s => bySlug.has(s)); };
  const toScreen = (x, y) => ({ x: x - cx + w / 2, y: y - cy + h / 2 });

  function place() {                       // pan: only the layer moves
    layer.style.transform = `translate(${w / 2 - (cx - ox)}px,${h / 2 - (cy - oy)}px)`;
    vp.style.backgroundPosition = `${w / 2 - cx}px ${h / 2 - cy}px`;
    zin.disabled = z >= MAX_Z - 1e-6; zout.disabled = z <= MIN_Z + 1e-6;
  }
  function paintTiles() {
    if (!tilesOn || !w) { tiles.replaceChildren(); tileEls.clear(); return; }
    const want = new Map(tilesFor({ ...center(), z }, w, h).map(t => [t.key, t]));
    for (const [k, img] of tileEls) if (!want.has(k)) { img.remove(); tileEls.delete(k); }
    for (const [k, t] of want) {
      let img = tileEls.get(k);
      if (!img) {
        img = new Image(); img.alt = ''; img.decoding = 'async'; img.draggable = false;
        img.addEventListener('load', () => { loaded++; });
        img.addEventListener('error', () => {
          img.remove(); failed++;
          if (failed >= 4 && !loaded) {
            setTiles(false);
            tileNote.hidden = false;
            tileNote.textContent = 'Street tiles could not load (offline or blocked). The pins and the list still work.';
          }
        });
        img.src = t.url; tiles.append(img); tileEls.set(k, img);
      }
      Object.assign(img.style, { left: `${t.left}px`, top: `${t.top}px`, width: `${t.size + .5}px`, height: `${t.size + .5}px` });
    }
  }

  function build() {                        // zoom / data change: rebuild pins
    const keepFocus = layer.contains(document.activeElement) ? lastFocus : null;
    ox = cx; oy = cy;
    clusters = cluster(pts, z);
    layer.replaceChildren();
    const labels = clusters.length <= 14 && clusters.every(c => c.items.length === 1);
    vp.toggleAttribute('data-labels', labels);
    let tabbable = null;
    for (const c of clusters) {
      const one = c.items.length === 1, it = c.items[0];
      const b = el('button', one ? `mp-pin${it.live ? ' live' : ''}` : 'mp-cluster');
      b.type = 'button';
      b.style.left = `${c.x - ox}px`; b.style.top = `${c.y - oy}px`;
      b.tabIndex = -1;
      if (one) {
        b.dataset.slug = it.slug;
        b.setAttribute('aria-label', [it.name, it.status, it.deal].filter(Boolean).join(', '));
        b.append(el('span', 'mp-dot'), el('span', 'mp-lbl', it.name));
        if (selected.includes(it.slug)) b.setAttribute('aria-pressed', 'true'); else b.setAttribute('aria-pressed', 'false');
      } else {
        const names = c.items.map(i => i.name);
        b.append(el('span', null, String(c.items.length)));
        b.setAttribute('aria-label', `${c.items.length} bars close together: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ' and more' : ''}. Activate to zoom in.`);
        if (c.items.every(i => selected.includes(i.slug))) b.setAttribute('aria-pressed', 'true'); else b.setAttribute('aria-pressed', 'false');
      }
      b._c = c;
      layer.append(b);
      if (!tabbable && b.getAttribute('aria-pressed') === 'true') tabbable = b;
    }
    const pos = getPosition();
    if (pos && validCoord(pos.lat, pos.lng)) {
      const p = project(pos.lat, pos.lng, z), you = el('span', 'mp-you');
      you.setAttribute('role', 'img'); you.setAttribute('aria-label', 'Your position, known only to this device');
      you.style.left = `${p.x - ox}px`; you.style.top = `${p.y - oy}px`;
      layer.append(you);
    }
    const first = tabbable || layer.querySelector('button');
    if (first) first.tabIndex = 0;
    if (keepFocus) { const m = [...layer.querySelectorAll('button')].find(b => b.dataset.slug === keepFocus); m?.focus({ preventScroll: true }); }
    empty.hidden = pts.length > 0 || items.length > 0;
    place(); paintTiles();
  }

  function renderPanel() {
    panel.replaceChildren();
    const list = selected.map(s => bySlug.get(s)).filter(Boolean);
    panel.hidden = !list.length;
    for (const it of list) {
      const a = el('article', 'mp-item');
      a.append(el('h3', null, it.name));
      if (it.status) a.append(el('p', `mp-when${it.live ? ' live' : ''}`, it.status));
      if (it.deal) a.append(el('p', 'mp-deal', it.deal));
      const acts = el('div', 'mp-acts');
      acts.append(link('mp-act dir', 'Directions', it.dir, `Directions to ${it.name}`, true), link('mp-act', 'Details', it.detail, `Details for ${it.name}`));
      a.append(acts);
      panel.append(a);
    }
  }
  function renderMissing(list) {
    missingBox.hidden = !list.length;
    missingBox.replaceChildren();
    if (!list.length) return;
    missingBox.append(el('h3', null, `Not on the map (${list.length})`), el('p', null, 'These bars have no map location on file. Their deals and times are in the list; directions use the street address.'));
    const ul = el('ul');
    for (const it of list) {
      const li = el('li');
      li.append(link('', it.name, it.detail, `Details for ${it.name}`), el('span', null, it.status ? ` · ${it.status}` : ''), ' ',
        link('', 'Directions', it.dir, `Directions to ${it.name}`, true));
      ul.append(li);
    }
    missingBox.append(ul);
  }
  function paintCount() {
    const miss = items.length - pts.length;
    count.textContent = !items.length ? 'No matching bars' : `${pts.length} bar${pts.length === 1 ? '' : 's'} on the map${miss ? `, ${miss} without a map location (listed below)` : ''}`;
  }

  let needBuild = false, needTiles = false;
  const later = fn => {
    if (fn === build) needBuild = true; else needTiles = true;
    if (!raf) raf = requestAnimationFrame(() => {
      raf = 0;
      const b = needBuild, t = needTiles; needBuild = needTiles = false;
      if (b) build(); else if (t) paintTiles();
    });
  };

  function zoomTo(nz, fx = w / 2, fy = h / 2) {
    nz = Math.max(MIN_Z, Math.min(MAX_Z, nz));
    if (nz === z) return;
    const r = 2 ** (nz - z);
    cx = (cx + fx - w / 2) * r - (fx - w / 2); cy = (cy + fy - h / 2) * r - (fy - h / 2); z = nz;
    later(build);
  }
  const panBy = (dx, dy) => { cx += dx; cy += dy; place(); later(paintTiles); };
  const panInto = b => {
    const c = b._c; if (!c) return;
    const s = toScreen(c.x, c.y), m = 40;
    const dx = s.x < m ? s.x - m : s.x > w - m ? s.x - (w - m) : 0, dy = s.y < m ? s.y - m : s.y > h - m ? s.y - (h - m) : 0;
    if (dx || dy) panBy(dx, dy);
  };

  function pick(b) {
    const c = b._c;
    if (!c) return;
    if (c.items.length > 1) {
      const f = fitView(c.items, w, h, { pad: 70, maxZoom: MAX_Z });
      if (f.z > z + 0.3) { setView(f); selected = []; renderPanel(); lastFocus = null; build(); layer.querySelector('button')?.focus({ preventScroll: true }); return; }
    }
    selected = c.items.map(i => i.slug);
    renderPanel();
    layer.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  }
  layer.addEventListener('click', e => { const b = e.target.closest('button'); if (b) pick(b); });
  layer.addEventListener('focusin', e => {
    const b = e.target.closest('button'); if (!b) return;
    layer.querySelectorAll('button[tabindex="0"]').forEach(x => { x.tabIndex = -1; });
    b.tabIndex = 0; lastFocus = b.dataset.slug || null; panInto(b);
  });

  zin.addEventListener('click', () => zoomTo(Math.floor(z) + 1));
  zout.addEventListener('click', () => zoomTo(Math.ceil(z) - 1));
  fit.addEventListener('click', () => { fitNow(); build(); });
  function setTiles(on) {
    tilesOn = on; failed = 0; loaded = 0;
    tileBtn.setAttribute('aria-pressed', String(on));
    tileBtn.setAttribute('aria-label', `Street map tiles from OpenStreetMap, ${on ? 'on' : 'off'}`);
    attr.hidden = !on; vp.toggleAttribute('data-tiles', on);
    tileNote.hidden = !on;
    if (on) tileNote.textContent = 'Street tiles come from OpenStreetMap’s servers, which see your IP address and the area on screen — not your position. Off by default.';
    paintTiles();
  }
  tileBtn.addEventListener('click', () => setTiles(!tilesOn));

  vp.addEventListener('scroll', () => { vp.scrollTop = 0; vp.scrollLeft = 0; });
  vp.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[e.key];
    if (dir) {
      e.preventDefault();
      if (e.shiftKey) { panBy(dir === 'left' ? -80 : dir === 'right' ? 80 : 0, dir === 'up' ? -80 : dir === 'down' ? 80 : 0); return; }
      const cur = document.activeElement?._c;
      const from = cur ? toScreen(cur.x, cur.y) : { x: w / 2, y: h / 2 };
      const cands = [...layer.querySelectorAll('button')].filter(b => b !== document.activeElement)
        .map(b => ({ b, ...toScreen(b._c.x, b._c.y) }));
      const next = nearestInDirection(from, cands, dir) || (cur ? null : cands[0]);
      next?.b.focus({ preventScroll: true });
    } else if (e.key === '+' || e.key === '=') { e.preventDefault(); zin.click(); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zout.click(); }
    else if (e.key === '0') { e.preventDefault(); fit.click(); }
    else if (e.key === 'Escape' && selected.length) { selected = []; renderPanel(); layer.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', 'false')); }
  });

  // Drag to pan, two fingers to pinch, ctrl/⌘+wheel or double-click to zoom.
  const ptrs = new Map();
  let drag = null, moved = false, pinch = 0;
  vp.addEventListener('pointerdown', e => {
    if (e.button) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    drag = { x: e.clientX, y: e.clientY }; moved = false;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  vp.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2 && pinch) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), r = vp.getBoundingClientRect();
      moved = true; zoomTo(z + Math.log2(d / pinch), (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top); pinch = d;
      return;
    }
    if (!drag) return;
    if (!moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    if (!moved) { moved = true; try { vp.setPointerCapture(e.pointerId); } catch {} }
    panBy(prev.x - e.clientX, prev.y - e.clientY);
  });
  const end = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = 0; if (!ptrs.size) drag = null; };
  vp.addEventListener('pointerup', end); vp.addEventListener('pointercancel', end);
  vp.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  vp.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const r = vp.getBoundingClientRect();
    zoomTo(z - e.deltaY / 200, e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  vp.addEventListener('dblclick', e => {
    if (e.target.closest('button')) return;
    const r = vp.getBoundingClientRect();
    zoomTo(Math.floor(z) + 1, e.clientX - r.left, e.clientY - r.top);
  });

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  ro?.observe(vp);
  function resize() {
    const nw = vp.clientWidth, nh = vp.clientHeight;
    if (!nw || !nh) return;
    w = nw; h = nh;
    if (pendingFit) { pendingFit = false; fitNow(); }
    build();
  }

  return {
    /** Re-read the visible bars. Refits only when the set of mapped bars changed. */
    update(next) {
      items = next;
      pts = next.filter(i => validCoord(i.lat, i.lng));
      bySlug = new Map(next.map(i => [i.slug, i]));
      const s = pts.map(p => p.slug).join('|');
      paintCount(); renderMissing(next.filter(i => !validCoord(i.lat, i.lng)));
      selected = selected.filter(x => bySlug.has(x));
      renderPanel();
      if (s !== sig) { sig = s; pendingFit = true; }
      if (w) resize();
    },
    /** Map just became visible, or the device position changed. */
    refresh() { resize(); },
  };
}
