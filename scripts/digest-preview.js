// Dry-run preview of the weekly digest. Read-only: reads the checked-in seed,
// sends nothing, touches no database or network.
//   node scripts/digest-preview.js [--as-of YYYY-MM-DD] [--hood nordeast,uptown] [--out dir]
// Writes <out>/<hood-list>.html and .txt, plus confirm.html/.txt (default: print a summary only).
// Footer address comes from DIGEST_POSTAL_ADDRESS; while unset the preview shows a visible placeholder.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { checkedDate } from '../src/lib/verification.js';
import { chicagoDate, weekOf, cleanHoods, selectWeek, renderDigest, renderConfirmation, postalOf, POSTAL_PLACEHOLDER } from '../src/lib/digest.js';
import { location } from '../src/lib/data.js';

const arg = n => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const asOf = arg('as-of') || chicagoDate();
if (!checkedDate(asOf, '9999-12-31')) throw Error('--as-of expects YYYY-MM-DD');
const wk = weekOf(asOf);
const seed = JSON.parse(readFileSync(new URL('../seed/bars.json', import.meta.url)));
const bars = seed.bars.filter(b => !b.closed).map(b => ({ ...b, ...location(b) }));
const hoods = cleanHoods((arg('hood') || 'nordeast,uptown').split(','));
if (!hoods.length) throw Error('--hood has no known neighborhood slug');

const postal = postalOf(process.env) || POSTAL_PLACEHOLDER;
if (postal === POSTAL_PLACEHOLDER) console.log('DIGEST_POSTAL_ADDRESS is unset: previews carry a placeholder and a real send would refuse.');
const pick = selectWeek(bars, hoods, asOf, wk);
console.log({ asOf, week: wk.week, to: wk.end, hoods, bars: pick.count, excluded: pick.excluded });
if (!pick.count) console.log('Empty week for these areas: a real run would send nothing.');
else {
  const msg = renderDigest({ wk, sections: pick.sections, token: '0.preview-token', postal });
  console.log(msg.subject);
  const out = arg('out');
  if (out) {
    mkdirSync(out, { recursive: true });
    const base = `${out}/${hoods.join('+')}`;
    writeFileSync(`${base}.html`, msg.html); writeFileSync(`${base}.txt`, msg.text);
    console.log(`wrote ${base}.html and .txt`);
  }
}

const out = arg('out');
if (out) { // the double opt-in email does not depend on the week's inventory
  mkdirSync(out, { recursive: true });
  const c = renderConfirmation({ url: 'https://5pmmsp.com/digest/confirm/0.0000000000.preview-token', hoods, postal });
  writeFileSync(`${out}/confirm.html`, c.html); writeFileSync(`${out}/confirm.txt`, c.text);
  console.log(`wrote ${out}/confirm.html and .txt`);
}
