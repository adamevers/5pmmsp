import { createRouter } from './lib/router.js';
import { home, hoodPage, cityPage, barPage, submitPage, neighborhoodsPage, privacyPage, dayPage, lateNightPage, notFound } from './pages.js';
import { barsJson, favCount } from './api.js';
import { submitBar, reportBar, subscribe } from './forms.js';
import { claimPage, submitClaim, ownerKeyPage, ownerOpen, ownerPropose } from './claims.js';
import { discoveryPage } from './discoverypage.js';
import { sitemap, robots } from './seo.js';
import { registerAdmin } from './admin.js';
import { hoodCounts } from './lib/data.js';
import { runChecks, mode } from './lib/venuecheck.js';

const router = createRouter();
router.get('/', home);
registerAdmin(router); // before the /:city and /:hood catch-alls
router.get('/submit', submitPage);
router.get('/neighborhoods', neighborhoodsPage);
router.get('/privacy', privacyPage);
router.get('/sitemap.xml', sitemap);
router.get('/robots.txt', robots);
router.get('/api/bars.json', barsJson);
router.post('/api/submit', submitBar);
router.post('/api/report', reportBar);
router.post('/api/subscribe', subscribe);
router.post('/api/claim', submitClaim);          // all four are off unless OWNER_CLAIMS=on
router.get('/bar/:slug/claim', claimPage);
router.get('/owner', ownerKeyPage);
router.post('/owner', ownerOpen);
router.post('/owner/propose', ownerPropose);
router.post('/api/fav', favCount);
router.get('/late-night', lateNightPage);
router.get('/bar/:slug', barPage);
router.get('/:place/:intent', discoveryPage); // /minneapolis/food, /north-loop/rooftop (null otherwise)
router.get('/:intent', discoveryPage);       // /rooftop, /after-6pm, /food, /under-5
router.get('/:day', dayPage);     // /friday, /saturday (returns null otherwise)
router.get('/:city', cityPage);   // /minneapolis, /st-paul (returns null otherwise)
router.get('/:hood', hoodPage);   // /nordeast, /lowertown, …

export default {
  // Cron is not configured (docs/venue-checks.md). Inert unless VENUE_CHECKS is
  // dry or on and the D1 kill switch is released.
  async scheduled(event, env, ctx) {
    if (mode(env) === 'off') return;
    ctx.waitUntil(runChecks({ db: env.DB, env, fetch: (u, o) => fetch(u, o) })
      .then(r => console.log(JSON.stringify({ venueChecks: { ...r, results: r.results?.length } })))
      .catch(err => console.error('venue checks failed', err)));
  },
  async fetch(request, env, ctx) {
    try {
      const res = await router.handle(request, env, ctx);
      if (res) return res;
      // Static assets (style.css, app.js, icons, manifest, sw.js)
      const asset = await env.ASSETS.fetch(request);
      if (asset.status !== 404) return asset;
      return notFound(await hoodCounts(env.DB));
    } catch (err) {
      console.error(err);
      return new Response(
        'Something broke on our end. Try again in a minute — the sign flickers sometimes.',
        { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } },
      );
    }
  },
};
