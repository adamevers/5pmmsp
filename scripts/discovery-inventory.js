// MSP-16: print the discovery URL inventory (count, freshness, index decision, example) from the seed.
//   node --no-warnings scripts/discovery-inventory.js
import { buildEnv } from './crawl.js';
import { allBarsWithHH } from '../src/lib/data.js';
import { allPages, MIN_RESULTS, MIN_VERIFIED, FRESH_DAYS } from '../src/lib/discovery.js';

const bars = await allBarsWithHH(buildEnv().DB);
console.log(`| URL | Bars | Verified (≤${FRESH_DAYS}d) | Re-verifications short | Index | Example (qualifying line) |\n| --- | ---: | ---: | ---: | --- | --- |`);
for (const p of allPages(bars)) {
  const ex = p.list[0];
  console.log(`| \`${p.path}\` | ${p.list.length} | ${p.fresh} | ${p.short ?? 'n/a (too few listings)'} | ${p.indexable ? 'yes, in sitemap' : 'noindex: ' + p.why} | ${ex ? `${ex.bar.name}: ${ex.items[0].text.replaceAll('|', '/')}` : 'none'} |`);
}
console.log(`\nIndexable = at least ${MIN_RESULTS} matches, at least ${MIN_VERIFIED} Verified (MIN_VERIFIED), and a different set than the metro-wide page.`);
