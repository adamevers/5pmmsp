// Offline only. Review the complete batch against D1 before use (docs/msp-2.md).
import { fileURLToPath } from 'node:url';

const verified = { verified: 1, last_verified: '2026-07-13' };
const review = { verified: 0, last_verified: null };
const twofer = '2-for-1 drink specials (non-event days only)';

// Each window pair is [before, after]. Null removes a window.
export const changes = [
  {
    slug: 'kims-uptown',
    before: { closed: 0, closed_note: '' },
    after: { closed: 1, closed_note: 'Closed August 30, 2024.' },
  },
  {
    slug: 'centro-nicollet',
    before: { ...verified, notes: 'Sun–Fri afternoon + Sun–Thu late-night HH. 2412 Nicollet Ave.' },
    after: { verified: 1, last_verified: '2026-12-22', notes: '2412 Nicollet Ave.' },
    windows: [
      [[79, 1230, 120, 'Late-night HH: cocktail & snack specials'], null],
      [[95, 900, 1080, '$8 margaritas, $5 draft beer, $7 house wine'],
       [95, 960, 1080, '$10 Quincy Marg, $5 Pacifico draft, $7 wine, $6 well drinks']],
    ],
  },
  {
    slug: 'groveland-tap',
    before: { ...verified, notes: 'Dual HH windows — daily 2–6 PM + Mon–Sat 9 PM to close. Classic St. Clair Ave neighborhood bar.' },
    after: { ...review, notes: 'Beer and wine specials also run Mon–Sat from 9 PM to close. Confirm closing time with the bar.' },
    windows: [
      [[63, 1260, 120, '$2 off wine, $1 off taps (late-night)'], null],
      [[127, 840, 1080, '$2 off wine, $1 off tap beer'], [127, 840, 1080, '$2 off wine by the glass, $1 off tap beer']],
    ],
  },
  {
    slug: 'tom-reids-hockey-city-pub',
    before: verified,
    after: review,
    windows: [
      [[31, 960, 1080, '2-for-1 drink specials'], [31, 960, 1080, twofer]],
      [[31, 1260, 120, twofer], [31, 1260, 1380, twofer]],
    ],
  },
];

const columns = ['dow_mask', 'start_min', 'end_min', 'deals'];
// closed_note is NULL when written by the editor or seed and '' elsewhere; both mean empty.
const match = keys => keys.map(k => (k === 'closed_note' ? "COALESCE(closed_note, '')" : k) + ' IS ?').join(' AND ');
const barId = '(SELECT id FROM bars WHERE slug = ?)';

function state({ slug, windows, ...fields }, side) {
  const row = fields[side];
  const args = [slug, ...Object.values(row)];
  let sql = 'slug = ? AND ' + match(Object.keys(row));
  if (windows) {
    const expected = windows.map(pair => pair[side === 'before' ? 0 : 1]).filter(Boolean);
    sql += ' AND closed = 0 AND (SELECT count(*) FROM happy_hours WHERE bar_id = bars.id) = ?';
    args.push(expected.length);
    for (const window of expected) {
      sql += ' AND EXISTS (SELECT 1 FROM happy_hours WHERE bar_id = bars.id AND ' + match(columns) + ')';
      args.push(...window);
    }
  }
  return { sql: 'EXISTS (SELECT 1 FROM bars WHERE ' + sql + ')', args };
}

// A malformed JSON error aborts the atomic batch on drift, including extra windows.
function guard(sides) {
  const checks = sides.map(side => changes.map(c => state(c, side)));
  const ok = checks.map(group => '(' + group.map(c => c.sql).join(' AND ') + ')').join(' OR ');
  return {
    sql: "SELECT CASE WHEN " + ok + " THEN 1 ELSE json('MSP-2 state mismatch') END AS matched",
    args: checks.flat().flatMap(c => c.args),
  };
}

export function patch(undo = false) {
  const target = undo ? 'before' : 'after';
  const batch = [guard(['before', 'after'])];
  for (const change of changes) {
    const { slug, windows = [] } = change;
    const from = change[undo ? 'after' : 'before'];
    const to = change[target];
    batch.push({
      sql: 'UPDATE bars SET ' + Object.keys(to).map(k => k + ' = ?').join(', ') +
        ' WHERE slug = ? AND ' + match(Object.keys(from)),
      args: [...Object.values(to), slug, ...Object.values(from)],
    });
    for (const pair of windows) {
      const [old, next] = undo ? [pair[1], pair[0]] : pair;
      if (!old) {
        batch.push({
          sql: 'INSERT INTO happy_hours (bar_id, ' + columns.join(', ') + ') SELECT id, ?, ?, ?, ? FROM bars WHERE slug = ? ' +
            'AND NOT EXISTS (SELECT 1 FROM happy_hours WHERE bar_id = bars.id AND ' + match(columns) + ')',
          args: [...next, slug, ...next],
        });
      } else {
        const action = next ? 'UPDATE happy_hours SET dow_mask=?, start_min=?, end_min=?, deals=?' : 'DELETE FROM happy_hours';
        batch.push({
          sql: action + ' WHERE bar_id = ' + barId + ' AND ' + match(columns),
          args: [...(next || []), slug, ...old],
        });
      }
    }
  }
  return [...batch, guard([target])];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(patch(process.argv.includes('--undo')), null, 2));
}
