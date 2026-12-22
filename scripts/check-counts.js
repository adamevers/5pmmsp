// Read-only fixture report. Pass a Chicago YYYY-MM-DD to reproduce an earlier review.
import { readFileSync } from 'node:fs';
import { checkedDate, dealCheck, todayChicago, validWindow } from '../src/lib/verification.js';

const day = process.argv[2] || todayChicago();
if (!checkedDate(day, day)) throw Error('Expected YYYY-MM-DD');
const seed = JSON.parse(readFileSync(new URL('../seed/bars.json', import.meta.url)));
const bars = seed.bars.filter(b => !b.closed);
const counts = { current: 0, recheck: 0, unknown: 0 };
for (const bar of bars) counts[dealCheck(bar, day).state]++;
console.log({
  day, listed: bars.length, flagged: bars.filter(b => b.verified).length, ...counts,
  withHours: bars.filter(b => b.hours?.length && b.hours.every(validWindow)).length,
});
