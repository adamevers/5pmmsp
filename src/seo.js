// /sitemap.xml + /robots.txt
import { allBarsWithHH } from './lib/data.js';
import { placeGroups, placeIndexable } from './lib/placepage.js';
import { allPages } from './lib/discovery.js';
import { DAY_SLUGS, barIndexable } from './pages.js';

export async function sitemap({ env }) {
  // City and neighborhood pages index only with MIN_DEAL_BARS bars that state a concrete deal
  // (placepage.js); the rest stay crawlable and out of the sitemap. A 404 in the sitemap is a
  // crawl-budget leak and an avoidable Search Console error.
  const open = await allBarsWithHH(env.DB);
  const places = placeGroups(open).filter(g => placeIndexable(g.bars));
  const cities = places.filter(g => g.kind === 'city').map(g => g.slug).sort();
  const hoods = places.filter(g => g.kind === 'hood').map(g => g.slug);
  // Discovery pages only when they clear the result and freshness bar (lib/discovery.js).
  const discovery = allPages(open).filter(p => p.indexable).map(p => p.path);
  const urls = [...new Set([
    '/', ...cities.map(c => `/${c}`),
    '/como',
    ...hoods.map(h => `/${h}`),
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
