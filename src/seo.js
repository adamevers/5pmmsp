// /sitemap.xml + /robots.txt
import { hoodCounts, CITIES } from './lib/data.js';
import { allBarsWithHH } from './lib/data.js';
import { allPages } from './lib/discovery.js';
import { DAY_SLUGS, MIN_INDEXABLE_BARS, barIndexable } from './pages.js';

export async function sitemap({ env }) {
  const bars = await env.DB.prepare('SELECT slug, city FROM bars WHERE closed = 0 ORDER BY slug').all();
  const hoods = await hoodCounts(env.DB);
  // List pages with one bar duplicate that bar's page and are noindex (see
  // MIN_INDEXABLE_BARS), so they stay out of the sitemap too. A 404 in the
  // sitemap is a crawl-budget leak and an avoidable Search Console error.
  const perCity = {};
  for (const b of bars.results) perCity[b.city] = (perCity[b.city] || 0) + 1;
  const cities = Object.keys(perCity).filter(c => CITIES[c] && perCity[c] >= MIN_INDEXABLE_BARS);
  // Discovery pages only when they clear the result and freshness bar (lib/discovery.js).
  const open = await allBarsWithHH(env.DB);
  const discovery = allPages(open).filter(p => p.indexable).map(p => p.path);
  const urls = [...new Set([
    '/', ...cities.map(c => `/${c}`),
    '/como',
    ...hoods.filter(h => h.count >= MIN_INDEXABLE_BARS).map(h => `/${h.slug}`),
    ...DAY_SLUGS.map(d => `/${d}`),
    ...discovery,
    ...open.filter(barIndexable).sort((a, b) => (a.slug < b.slug ? -1 : 1)).map(b => `/bar/${b.slug}`),
    '/submit', '/neighborhoods', '/privacy',
  ])];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url><loc>https://5pmmsp.com${u}</loc></url>`).join('\n')}
</urlset>`;
  return new Response(body, {
    headers: { 'content-type': 'application/xml', 'cache-control': 'public, max-age=3600' },
  });
}

export function robots() {
  return new Response('User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: https://5pmmsp.com/sitemap.xml\n', {
    headers: { 'content-type': 'text/plain' },
  });
}
