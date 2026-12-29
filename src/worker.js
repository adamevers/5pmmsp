import { createRouter } from './lib/router.js';
import { home, hoodPage, cityPage, barPage, submitPage, neighborhoodsPage, privacyPage, botPage, dayPage, lateNightPage, notFound } from './pages.js';
import { barsJson, favCount } from './api.js';
import { submitBar, reportBar, subscribe } from './forms.js';
import { digestPage, digestSignup, manageGet, managePost, confirmGet, confirmPost } from './digest.js';
import { digestOpen, runDigest } from './lib/digest.js';
import { postmarkSender } from './lib/postmark.js';
import { claimPage, submitClaim, ownerKeyPage, ownerOpen, ownerPropose } from './claims.js';
import { discoveryPage } from './discoverypage.js';
import { sitemap, robots } from './seo.js';
import { registerAdmin } from './admin.js';
import { hoodCounts } from './lib/data.js';
import { runChecks, mode } from './lib/venuecheck.js';

const DIGEST_CRON = '0 15 * * 1'; // Mon 9/10am Chicago; not scheduled anywhere
const router = createRouter();
router.get('/', home);
registerAdmin(router); // before the /:city and /:hood catch-alls
router.get('/submit', submitPage);
router.get('/neighborhoods', neighborhoodsPage);
router.get('/digest', digestPage);                 // weekly digest: all of these are 404 unless WEEKLY_DIGEST=on
router.post('/api/digest', digestSignup);
router.get('/digest/confirm/:token', confirmGet);
router.post('/digest/confirm/:token', confirmPost);
router.get('/digest/:token', manageGet);
router.post('/digest/:token', managePost);
router.get('/privacy', privacyPage);
router.get('/bot', botPage);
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

// The shared footer carries a marker; it becomes a link only while the digest is open.
async function withDigestLink(res, env) {
  if (!digestOpen(env) || !/^text\/html/.test(res.headers.get('content-type') || '')) return res;
  const body = (await res.text()).replace('<!--digest-link-->', '<a href="/digest">WEEKLY DIGEST</a> · ');
  return new Response(body, { status: res.status, headers: res.headers });
}

export default {
  // Cron is not configured (docs/venue-checks.md). Inert unless VENUE_CHECKS is
  // dry or on and the D1 kill switch is released.
  async scheduled(event, env, ctx) {
    // Weekly digest: off unless DIGEST_SEND is dry/on. Postmark adapter needs POSTMARK_TOKEN; without it `on` refuses (docs/msp-18.md).
    if (event.cron === DIGEST_CRON) {
      ctx.waitUntil(runDigest({ env, send: postmarkSender(env) }).then(r => console.log(JSON.stringify({ digest: { ...r, messages: r.messages?.length } })))
        .catch(err => console.error('digest failed', err)));
      return;
    }
    if (mode(env) === 'off') return;
    ctx.waitUntil(runChecks({ db: env.DB, env, fetch: (u, o) => fetch(u, o) })
      .then(r => console.log(JSON.stringify({ venueChecks: { ...r, results: r.results?.length } })))
      .catch(err => console.error('venue checks failed', err)));
  },
  async fetch(request, env, ctx) {
    try {
      const res = await router.handle(request, env, ctx);
      if (res) return withDigestLink(res, env);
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
