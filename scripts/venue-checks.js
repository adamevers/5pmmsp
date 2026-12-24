// Offline demo of the venue-check job: fixtures only, in-memory SQLite, no network.
//   node scripts/venue-checks.js
// Production runs through the Worker's scheduled handler, not this script.
import { makeDb, d1, seedBars, fixtureFetch } from '../test/fixtures/venue-checks.js';
import { runChecks, queueMetrics, CONFIG } from '../src/lib/venuecheck.js';

const raw = makeDb();
seedBars(raw);
raw.exec("UPDATE check_control SET value = '0'");
const db = d1(raw), fetch = fixtureFetch();
const T0 = Date.parse('2026-12-24T15:00:00Z');
const at = h => new Date(T0 + h * 3600000);
const cfg = { ...CONFIG, batch: 6 };
const show = (label, out) => {
  console.log(`\n== ${label} ==`);
  if (out.skipped) return console.log('skipped:', out.skipped);
  console.log(`mode=${out.mode} run=${out.run_id} stopped=${out.stopped} finished=${!!out.stats}`);
  for (const r of out.results)
    console.log(`  P${r.priority} ${r.slug.padEnd(14)} ${String(r.status).padEnd(11)} ${r.state.padEnd(8)} task=${r.task ?? '-'}  ${r.note || ''}`);
};

show('dry run (writes nothing)', await runChecks({ db, fetch, now: at(0), env: { VENUE_CHECKS: 'dry' }, cfg }));
const env = { VENUE_CHECKS: 'on' };
for (const [label, h] of [['tick 1 (T+0h)', 0], ['tick 2 (T+0.5h, next batch)', 0.5], ['tick 3 (T+2h, first retries)', 2],
  ['tick 4 (T+3h, backoff not elapsed)', 3], ['tick 5 (T+10h, retries come due)', 10], ['tick 6 (T+12h, new run too soon)', 12], ['tick 7 (T+26h, new run, cooldown)', 26]])
  show(label, await runChecks({ db, fetch, now: at(h), env, cfg }));
console.log('\n== metrics ==');
console.log(JSON.stringify(await queueMetrics(db, at(26)), null, 1));
console.log('\nbars changed by the job:', raw.prepare("SELECT COUNT(*) n FROM bars WHERE verified != 1 OR closed != 0 OR last_verified NOT IN ('2026-11-20','2026-10-01','2026-12-10')").get().n);
