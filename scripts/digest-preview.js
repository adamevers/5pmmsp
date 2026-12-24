// Dry-run preview of the weekly digest. Read-only: reads the checked-in seed,
// sends nothing, touches no database or network.
//   node scripts/digest-preview.js [--as-of YYYY-MM-DD] [--hood nordeast,uptown] [--out dir]
// Writes <out>/<hood-list>.html and .txt (default: print a summary only).
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { checkedDate } from '../src/lib/verification.js';
import { chicagoDate, weekOf, cleanHoods, selectWeek, renderDigest } from '../src/lib/digest.js';
import { location } from '../src/lib/data.js';

const arg = n => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const asOf = arg('as-of') || chicagoDate();
if (!checkedDate(asOf, '9999-12-31')) throw Error('--as-of expects YYYY-MM-DD');
const wk = weekOf(asOf);
const seed = JSON.parse(readFileSync(new URL('../seed/bars.json', import.meta.url)));
const bars = seed.bars.filter(b => !b.closed).map(b => ({ ...b, ...location(b) }));
const hoods = cleanHoods((arg('hood') || 'nordeast,uptown').split(','));
if (!hoods.length) throw Error('--hood has no known neighborhood slug');

const pick = selectWeek(bars, hoods, asOf, wk);
console.log({ asOf, week: wk.week, to: wk.end, hoods, bars: pick.count, excluded: pick.excluded });
if (!pick.count) console.log('Empty week for these areas: a real run would send nothing.');
else {
  const msg = renderDigest({ wk, sections: pick.sections, token: '0.preview-token', postal: '(postal address set at activation)' });
  console.log(msg.subject);
  const out = arg('out');
  if (out) {
    mkdirSync(out, { recursive: true });
    const base = `${out}/${hoods.join('+')}`;
    writeFileSync(`${base}.html`, msg.html); writeFileSync(`${base}.txt`, msg.text);
    console.log(`wrote ${base}.html and .txt`);
  }
}
