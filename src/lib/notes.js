// Public copy for bars.notes. The column mixes visitor-useful lines with our own
// working notes about how we checked; only the first kind is shown. Admin shows all.

// Words that mean "this is about how we checked", not about the bar.
export const WORKING_NOTE = new RegExp([
  'confirm', 'verif', 'official', 'web ?sites?', '\\bsites?\\b', 'sources?', '\\bssl\\b', 'certificate', 'domain',
  'image', 'listicle', 'listings?', 'hh exists', 'per\\b', 'secondary', 'publish', 'itemi[sz]ed', 'encoded',
  'unreadable', 'unconfirm', 'http', '\\bpdf\\b', 'pending', 'contradict', 'claim', 'reported', 'agreed',
  'corrected', 'previously', 'guess', 'could not', 'not fetch', 'instagram',
  '\\.(?:com|net|org|biz|co)\\b',
].join('|'), 'i');

// Periods that do not end a sentence ("St. Paul", "Est. 2007").
const SENTENCE = /(?<!\b(?:St|Est|Ave|Blvd|Mt|Ft|Dr|Rd|No|Jr|Sr)\.)(?<=[.!?])\s+/;

/** The sentences/clauses of a note, in order. */
export const noteParts = note => String(note || '').split(SENTENCE)
  .flatMap(sentence => sentence.replace(/[.!?]+$/, '').split(/;\s+/))
  .map(part => part.trim()).filter(Boolean);

/** The note as visitors see it: working-note clauses dropped, '' if nothing useful is left. */
export function publicNote(note) {
  const kept = String(note || '').split(SENTENCE).map(sentence => sentence.trim()).filter(Boolean)
    .map(sentence => sentence.replace(/[.!?]+$/, '').split(/;\s+/).filter(part => !WORKING_NOTE.test(part)).join('; '))
    .filter(Boolean)
    .map(text => `${text[0].toUpperCase()}${text.slice(1)}.`);
  return kept.join(' ');
}
