// Offline crawl audit (MSP-15). Runs the real worker against an in-memory
// SQLite built from migrations + seed/bars.json: no network, no production DB.
//   node scripts/crawl.js            human summary, exit 1 on any defect
//   node scripts/crawl.js --json     full report (counts + every defect)
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { emitSql } from './seed.js';
import worker from '../src/worker.js';

const ROOT = new URL('../', import.meta.url);
const ORIGIN = 'https://5pmmsp.com';

/** D1-shaped wrapper over node:sqlite. */
function d1(db) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args).map(r => ({ ...r })) }),
    first: async () => { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; },
    run: async () => { db.prepare(sql).run(...args); return { success: true }; },
  });
  return { prepare: sql => stmt(sql) };
}

export function buildEnv(seed = JSON.parse(readFileSync(new URL('seed/bars.json', ROOT))).bars) {
  const db = new DatabaseSync(':memory:');
  // 0002_catchup repeats 0002_attributes; it is for DBs that predate it.
  for (const f of readdirSync(new URL('migrations/', ROOT)).sort().filter(f => f !== '0002_catchup.sql'))
    db.exec(readFileSync(new URL(`migrations/${f}`, ROOT), 'utf8'));
  db.exec(emitSql(seed));
  const pub = new URL('public/', ROOT);
  return {
    DB: d1(db), TURNSTILE_SITEKEY: 'test',
    ASSETS: { fetch: async req => {
      const p = new URL(req.url).pathname;
      const f = new URL('.' + p, pub);
      return p !== '/' && f.pathname.startsWith(pub.pathname) && existsSync(f)
        ? new Response('asset') : new Response('nf', { status: 404 });
    } },
  };
}

export const get = (env, path, init = {}) => worker.fetch(new Request(ORIGIN + path, init), env, { waitUntil() {} });

// ── HTML probing (our own markup, so regex is enough) ──
const dec = s => s.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const text = s => dec(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const metaOf = (h, attr, key) => {
  const m = h.match(new RegExp(`<meta[^>]*${attr}="${key}"[^>]*content="([^"]*)"`));
  return m ? dec(m[1]) : null;
};

export function probe(html) {
  const links = [...html.matchAll(/<a\b[^>]*?href="([^"]*)"/g)].map(m => dec(m[1]));
  const nofollow = new Set([...html.matchAll(/<a\b[^>]*>/g)]
    .filter(m => /rel="[^"]*nofollow/.test(m[0])).map(m => dec(m[0].match(/href="([^"]*)"/)?.[1] ?? '')));
  const jsonld = [];
  const badJsonld = [];
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { jsonld.push(JSON.parse(m[1])); } catch { badJsonld.push(m[1].slice(0, 80)); }
  }
  return {
    title: (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] ? dec(html.match(/<title>([\s\S]*?)<\/title>/)[1]) : null,
    desc: metaOf(html, 'name', 'description'),
    canonicals: [...html.matchAll(/<link rel="canonical" href="([^"]*)"/g)].map(m => dec(m[1])),
    robots: metaOf(html, 'name', 'robots'),
    h1: [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map(m => text(m[1])),
    og: Object.fromEntries(['title', 'description', 'url', 'image', 'image:alt'].map(k => [k, metaOf(html, 'property', 'og:' + k)])),
    twitterImage: metaOf(html, 'name', 'twitter:image'),
    links, nofollow, jsonld, badJsonld,
    cards: (html.match(/<article class="card[ "]/g) || []).length,
    text: text(html.replace(/<(script|dialog)[\s\S]*?<\/\1>/g, '')),
  };
}

const flat = ld => ld.flatMap(n => (Array.isArray(n) ? n : [n]));
const SEO_REVIEW = ['review', 'aggregateRating', 'reviewRating'];

function jsonldDefects(p, path, page) {
  const out = [];
  const nodes = flat(p.jsonld);
  for (const bad of p.badJsonld) out.push(['jsonld-invalid', `unparseable block ${bad}`]);
  for (const n of nodes) {
    if (n['@context'] !== 'https://schema.org') out.push(['jsonld-context', `${n['@type']} lacks schema.org @context`]);
    for (const k of SEO_REVIEW) if (k in n) out.push(['jsonld-fake-review', `${n['@type']} has ${k}`]);
    if (n.url && n.url !== ORIGIN + (n['@type'] === 'WebSite' ? '' : path) && n['@type'] !== 'WebSite')
      out.push(['jsonld-url', `${n['@type']} url ${n.url} != page ${path}`]);
    if (n['@type'] === 'BarOrPub') {
      if (n.name !== p.h1[0]) out.push(['jsonld-mismatch', `name "${n.name}" != h1 "${p.h1[0]}"`]);
      for (const s of n.openingHoursSpecification || [])
        if (!/^\d\d:\d\d$/.test(s.opens) || !/^\d\d:\d\d$/.test(s.closes)) out.push(['jsonld-hours', JSON.stringify(s)]);
      // Hours must be the venue's regular hours, never the happy-hour windows.
      if (n.openingHoursSpecification && !/Hours/.test(p.text)) out.push(['jsonld-hours-unrendered', 'openingHours without visible Hours row']);
      if (n.telephone && !p.links.some(l => l === `tel:${n.telephone}`)) out.push(['jsonld-mismatch', 'telephone not rendered as a tel: link']);
      const a = n.address || {};
      for (const [k, v] of [['streetAddress', a.streetAddress], ['postalCode', a.postalCode], ['telephone', null]])
        if (v && !p.text.includes(v)) out.push(['jsonld-unrendered', `${k} "${v}" is not visible on the page`]);
      for (const u of n.sameAs || [])
        if (!p.links.some(l => l.startsWith(u.split('?')[0]))) out.push(['jsonld-unrendered', `sameAs ${u} is not linked on the page`]);
      for (const c of n.servesCuisine || [])
        if (!p.text.includes(c)) out.push(['jsonld-unrendered', `cuisine "${c}" is not visible`]);
      if (n.description && n.description !== p.desc) out.push(['jsonld-mismatch', 'description != meta description']);
      if (page.closed && n.openingHoursSpecification) out.push(['jsonld-closed', 'closed venue has opening hours']);
    }
    if (n['@type'] === 'CollectionPage') {
      const items = n.mainEntity?.itemListElement || [];
      if (n.mainEntity.numberOfItems !== items.length) out.push(['jsonld-itemlist', 'numberOfItems != items']);
      if (items.length !== p.cards) out.push(['jsonld-itemlist', `${items.length} items vs ${p.cards} rendered cards`]);
    }
    if (n['@type'] === 'BreadcrumbList') {
      const last = n.itemListElement.at(-1);
      if (last?.item !== ORIGIN + path) out.push(['jsonld-breadcrumb', `last crumb ${last?.item} != page`]);
    }
  }
  return out;
}

/**
 * Crawl: seed URLs = sitemap + fixed routes; follows every internal link once
 * (query stripped) so orphaned/dead routes surface.
 */
export async function crawl(env = buildEnv()) {
  const defects = []; // {url, code, detail}
  const bad = (url, code, detail) => defects.push({ url, code, detail });
  // Advisory only (long titles are SERP-truncated, not broken): reported, never fail the run.
  const warnings = [];
  const warn = (url, code, detail) => warnings.push({ url, code, detail });
  const pages = new Map(); // path → page record

  const fetchPage = async path => {
    if (pages.has(path)) return pages.get(path);
    const res = await get(env, path, { redirect: 'manual' });
    const ct = res.headers.get('content-type') || '';
    const rec = { path, status: res.status, location: res.headers.get('location'), xrobots: res.headers.get('x-robots-tag') };
    if (ct.includes('text/html')) {
      const html = await res.text();
      Object.assign(rec, probe(html), { html: true });
    }
    pages.set(path, rec);
    return rec;
  };

  // Sitemap + robots
  const sm = await (await get(env, '/sitemap.xml')).text();
  const locs = [...sm.matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1]);
  const robots = await (await get(env, '/robots.txt')).text();
  const smPaths = [];
  for (const l of locs) {
    if (!l.startsWith(ORIGIN + '/') ) { bad(l, 'sitemap-origin', 'not on 5pmmsp.com'); continue; }
    const p = l.slice(ORIGIN.length);
    if (smPaths.includes(p)) bad(l, 'sitemap-duplicate', 'listed more than once');
    smPaths.push(p);
  }
  if (!/^Sitemap: https:\/\/5pmmsp\.com\/sitemap\.xml$/m.test(robots)) bad('/robots.txt', 'robots-sitemap', 'no Sitemap line');
  if (!/^Disallow: \/admin$/m.test(robots)) bad('/robots.txt', 'robots-admin', '/admin not disallowed');

  // BFS over internal links.
  const queue = ['/', ...smPaths, '/como', '/neighborhoods', '/late-night'];
  const seen = new Set();
  const inbound = new Map(); // path → count of links
  const paramLinks = new Set();
  const unfollowed = new Set();
  while (queue.length) {
    const path = queue.shift();
    if (seen.has(path)) continue;
    seen.add(path);
    const rec = await fetchPage(path);
    for (const href of rec.links || []) {
      if (!href.startsWith('/') || href.startsWith('//')) continue;
      const u = new URL(href, ORIGIN);
      if (u.search) {
        paramLinks.add(u.pathname + u.search);
        // Filter-state links are an unbounded URL space (plan links embed the clock): don't invite crawling.
        if (!rec.nofollow.has(href) && !/^\/bar\//.test(u.pathname)) unfollowed.add(href);
      }
      inbound.set(u.pathname, (inbound.get(u.pathname) || 0) + 1);
      if (!seen.has(u.pathname) && !u.pathname.startsWith('/admin')) queue.push(u.pathname);
    }
  }

  if (unfollowed.size) bad('(site-wide)', 'param-link-follow', `${unfollowed.size} filter links lack rel=nofollow, e.g. ${[...unfollowed][0]}`);
  const indexable = new Set();
  for (const [path, r] of pages) {
    if (r.status >= 300 && r.status < 400) { bad(path, 'redirect', `${r.status} → ${r.location}`); continue; }
    if (r.status !== 200) {
      bad(path, 'status', `${r.status}${inbound.has(path) ? ` (linked ${inbound.get(path)}×)` : ''}`);
      continue;
    }
    if (!r.html) continue;
    const noindex = /noindex/.test(r.robots || '') || /noindex/.test(r.xrobots || '');
    if (!noindex) indexable.add(path);
    // A list of one is the bar page again under another URL.
    if (!noindex && r.jsonld.some(n => n['@type'] === 'CollectionPage') && r.cards < 2)
      bad(path, 'thin-indexable', `${r.cards} bar`);
    if (!r.title) bad(path, 'title-missing', '');
    if (!r.desc) bad(path, 'description-missing', '');
    if (r.title && r.title.length > 70) warn(path, 'title-long', `${r.title.length} chars`);
    if (r.desc && r.desc.length > 200) warn(path, 'description-long', `${r.desc.length} chars`);
    if (r.h1.length !== 1) bad(path, 'h1-count', `${r.h1.length} h1`);
    else if (/^5PM\s*MSP$/i.test(r.h1[0].replace(/\s|&nbsp;|\u00a0/g, '')) && path !== '/') bad(path, 'h1-brand-only', 'h1 is the wordmark');
    if (r.canonicals.length !== 1) bad(path, 'canonical-count', `${r.canonicals.length}`);
    else if (r.canonicals[0] !== ORIGIN + path) bad(path, 'canonical-self', r.canonicals[0]);
    if (r.og.url !== r.canonicals[0]) bad(path, 'og-url', `${r.og.url}`);
    if (!r.og.title || !r.og.description || !r.og.image || !r.twitterImage) bad(path, 'og-missing', JSON.stringify(r.og));
    else {
      const img = new URL(r.og.image);
      const res = await get(env, img.pathname);
      if (res.status !== 200) bad(path, 'og-image-404', img.pathname);
    }
    for (const j of jsonldDefects(r, path, { closed: /Permanently closed/.test(r.text) && path.startsWith('/bar/') }))
      bad(path, j[0], j[1]);
    // Footer/nav links with a query string are only a problem if they're not noindex;
    // we count them for the report instead.
  }

  // Sitemap ↔ crawl agreement; uniqueness among indexable pages.
  for (const p of smPaths) {
    if (!pages.has(p)) continue;
    if (!indexable.has(p)) bad(p, 'sitemap-noindex', 'listed in sitemap but not indexable');
  }
  for (const p of indexable) {
    if (!smPaths.includes(p) && !p.startsWith('/admin')) bad(p, 'sitemap-missing', 'indexable but not in sitemap');
  }
  for (const field of ['title', 'desc']) {
    const by = new Map();
    for (const p of indexable) {
      const v = pages.get(p)[field];
      if (!v) continue;
      by.set(v, [...(by.get(v) || []), p]);
    }
    for (const [v, ps] of by) if (ps.length > 1)
      for (const p of ps) bad(p, `${field === 'desc' ? 'description' : 'title'}-duplicate`, `shared with ${ps.filter(x => x !== p).join(', ')}`);
  }

  // Query combinations and non-public routes must never be indexable.
  const probes = [
    '/?view=open', '/?view=plan&day=tue&time=1730', '/?q=north', '/?price=2&cat=dive-bar', '/?patio=1&rooftop=1',
    '/nordeast?verified=1', '/minneapolis?q=x', '/friday?view=now', '/late-night?price=3', '/como?view=open',
  ];
  for (const p of probes) {
    const r = await fetchPage(p);
    const fresh = r.status === 200 ? null : `status ${r.status}`;
    if (fresh) { bad(p, 'query-status', fresh); continue; }
    const noindex = /noindex/.test(r.robots || '');
    if (p.startsWith('/como')) { if (!noindex) bad(p, 'query-indexable', 'filter params on /como'); }
    else if (!noindex) bad(p, 'query-indexable', 'filtered URL has no noindex');
    if (r.canonicals[0] && r.canonicals[0].includes('?')) bad(p, 'query-canonical', r.canonicals[0]);
  }
  // Trailing-slash twins serve the same page; they must canonicalize to the plain path.
  for (const p of ['/nordeast/', '/friday/', '/bar/como-tap/', '/como-st-paul/']) {
    const r = await fetchPage(p);
    const want = ORIGIN + p.slice(0, -1);
    if (r.status !== 200 || r.canonicals[0] !== want) bad(p, 'slash-canonical', `${r.status} canonical ${r.canonicals[0]}`);
  }
  for (const p of ['/admin', '/admin/login', '/api/bars.json']) {
    const r = await fetchPage(p);
    const ok = /noindex/.test(r.xrobots || '') || /noindex/.test(r.robots || '')
      || (r.status >= 300 && r.status < 400 && /^\/admin/.test(r.location || ''));
    if (!ok) bad(p, 'nonpublic-indexable', `status ${r.status} without noindex`);
  }
  const miss = await fetchPage('/definitely-not-a-page');
  if (miss.status !== 404) bad('/definitely-not-a-page', 'soft-404', `${miss.status}`);
  else if (!/noindex/.test(miss.robots || '')) bad('/definitely-not-a-page', '404-indexable', '404 page lacks noindex');
  for (const p of ['/bar/not-a-bar', '/como-minneapolis/x', '/no-such-hood']) {
    const r = await fetchPage(p);
    if (r.status !== 404) bad(p, 'soft-404', `${r.status}`);
  }

  const kinds = path => path === '/' ? 'home' : path.startsWith('/bar/') ? 'bar'
    : /^\/(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.test(path) ? 'weekday'
    : path === '/late-night' ? 'late-night' : path === '/como' || path === '/neighborhoods' ? 'index'
    : ['/submit', '/privacy'].includes(path) ? 'static' : path === '/sitemap.xml' ? 'xml' : 'place';
  const byKind = {};
  for (const p of indexable) byKind[kinds(p)] = (byKind[kinds(p)] || 0) + 1;
  const codes = {};
  for (const d of defects) codes[d.code] = (codes[d.code] || 0) + 1;
  return {
    counts: {
      crawled: pages.size, indexable: indexable.size, sitemapUrls: smPaths.length, byKind,
      noindexCrawled: [...pages.values()].filter(r => r.html && r.status === 200 && !indexable.has(r.path)).length,
      linksWithQuery: paramLinks.size, defects: defects.length, defectsByCode: codes, warnings: warnings.length,
    },
    defects, warnings,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = await crawl();
  if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(JSON.stringify(report.counts, null, 2));
    for (const d of report.defects.slice(0, 60)) console.log(`${d.code.padEnd(22)} ${d.url}  ${d.detail}`);
    for (const w of report.warnings.slice(0, 10)) console.log(`warn ${w.code.padEnd(17)} ${w.url}  ${w.detail}`);
    if (report.defects.length > 60) console.log(`… ${report.defects.length - 60} more (--json)`);
  }
  process.exitCode = report.defects.length ? 1 : 0;
}
