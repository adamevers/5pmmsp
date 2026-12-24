// Owner claims: validation, key handling and proposal apply/revert. Pure JS +
// D1 calls only, so node:test drives it with the in-memory fixture DB.
// A claim proves who may *propose* edits. It never verifies a deal: applying a
// proposal cannot set verified / last_verified / deal_source.
import { normalizePhone, normalizeInstagram, parseWindows } from './adminform.js';
import { webUrl } from './verification.js';

export const ROLES = { owner: 'Owner', manager: 'Manager or GM', other: 'Other (explain below)' };
export const METHODS = {
  callback: 'Called the venue’s listed phone and reached the claimant',
  domain: 'Email reply from an address on the venue’s own domain',
  page: 'Venue’s own site or official profile names the claimant',
  other: 'Other (explain in the note)',
};
export const RETAIN_DAYS = 90;      // contact data kept after a claim is rejected or revoked
export const PROPOSAL_FIELDS = ['phone', 'instagram', 'notes', 'hh'];

export const claimsOpen = env => env?.OWNER_CLAIMS === 'on';

const FREE_MAIL = /(^|\.)(gmail|googlemail|yahoo|hotmail|outlook|live|aol|icloud|me|msn|proton|protonmail)\.[a-z.]+$/i;
const hostOf = url => { const u = webUrl(url); return u ? u.hostname.replace(/^www\./, '').toLowerCase() : null; };
export const emailHost = email => String(email).split('@')[1]?.toLowerCase() || '';

/** Does the email's domain equal (or sit under) the venue's website host? A hint for the reviewer, never proof. */
export function emailMatchesSite(email, website) {
  const h = hostOf(website), e = emailHost(email);
  return !!h && !!e && !FREE_MAIL.test(e) && (e === h || e.endsWith(`.${h}`));
}

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);

/** Parse the public claim form (FormData-like). Returns { value, errors }. */
export function parseClaim(form, bar) {
  const errors = [];
  const name = clean(form.get('contact_name'), 100);
  const role = String(form.get('role') || '');
  const email = clean(form.get('email'), 200).toLowerCase();
  const phoneRaw = clean(form.get('phone'), 40);
  const evidenceRaw = clean(form.get('evidence_url'), 300);
  const note = clean(form.get('evidence_note'), 1000);
  if (name.length < 2) errors.push('Enter your name.');
  if (!ROLES[role]) errors.push('Choose how you’re connected to the venue.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.push('Enter a business email we can reach you at.');
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
  if (phoneRaw && !phone) errors.push('Phone must be a 10-digit US number.');
  const evidence_url = evidenceRaw ? webUrl(evidenceRaw)?.href ?? null : null;
  if (evidenceRaw && !evidence_url) errors.push('Evidence link must be a full http(s) address.');
  if (role === 'other' && note.length < 10) errors.push('Explain your connection to the venue.');
  if (!form.get('consent')) errors.push('Confirm you’ve read how we review and keep this.');
  if (!evidence_url && note.length < 10) errors.push('Add a link or a short note that shows your connection to the venue.');
  return {
    errors,
    value: { bar_id: bar.id, contact_name: name, role, email, phone, evidence_url,
      evidence_note: note || null, email_host_match: emailMatchesSite(email, bar.website) ? 1 : 0 },
  };
}

/** Insert a pending claim. Duplicate (same venue + email) is a quiet no-op. */
export async function createClaim(db, value) {
  const dup = await db.prepare(
    "SELECT 1 FROM claims WHERE bar_id = ? AND email = ? AND status IN ('pending','approved')")
    .bind(value.bar_id, value.email).first();
  if (dup) return { duplicate: true };
  await db.prepare(`INSERT INTO claims (bar_id, contact_name, role, email, phone, evidence_url, evidence_note, email_host_match)
    VALUES (?,?,?,?,?,?,?,?)`).bind(value.bar_id, value.contact_name, value.role, value.email, value.phone,
    value.evidence_url, value.evidence_note, value.email_host_match).run();
  return { duplicate: false };
}

// ---- owner key ----

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
export const hashKey = async key =>
  hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(key).trim())));
export const newKey = () => hex(crypto.getRandomValues(new Uint8Array(16)));

/** The approved claim a key belongs to, or null. The venue comes from here, never from the request. */
export async function claimForKey(db, key) {
  if (!/^[0-9a-f]{32}$/.test(String(key || '').trim())) return null;
  return db.prepare(
    `SELECT c.*, b.slug AS bar_slug, b.name AS bar_name FROM claims c JOIN bars b ON b.id = c.bar_id
     WHERE c.key_hash = ? AND c.status = 'approved'`).bind(await hashKey(key)).first();
}

// ---- review ----

/** Other open claims on the same venue: the reviewer must see a conflict before approving. */
export const rivals = (db, claim) => db.prepare(
  `SELECT id, status, contact_name, role, email_host_match FROM claims
   WHERE bar_id = ? AND id != ? AND status IN ('pending','approved') ORDER BY id`).bind(claim.bar_id, claim.id)
  .all().then(r => r.results);

export async function approveClaim(db, claim, { method, note }) {
  if (!METHODS[method]) return { error: 'Choose how you confirmed ownership.' };
  if (!note) return { error: 'Add a note on what you checked.' };
  if (claim.status !== 'pending') return { error: 'Already resolved.' };
  const held = await db.prepare("SELECT id FROM claims WHERE bar_id = ? AND status = 'approved'").bind(claim.bar_id).first();
  if (held) return { error: `Claim #${held.id} already holds this venue. Revoke it first.` };
  const key = newKey();
  await db.prepare(`UPDATE claims SET status = 'approved', resolved_at = datetime('now'), resolution = ?,
    verify_method = ?, key_hash = ? WHERE id = ? AND status = 'pending'`)
    .bind(note, method, await hashKey(key), claim.id).run();
  return { key };
}

export const rejectClaim = (db, claim, note) => db.prepare(
  `UPDATE claims SET status = 'rejected', resolved_at = datetime('now'), resolution = ?
   WHERE id = ? AND status = 'pending'`).bind(note || null, claim.id).run();

/** Revoke: key dies at once, open proposals are closed. Applied edits stay until reverted one by one. */
export async function revokeClaim(db, claim, note) {
  await db.batch([
    db.prepare(`UPDATE claims SET status = 'revoked', key_hash = NULL, resolved_at = datetime('now'),
      resolution = ? WHERE id = ? AND status = 'approved'`).bind(note || null, claim.id),
    db.prepare(`UPDATE claim_proposals SET status = 'rejected', resolved_at = datetime('now'),
      resolution = 'claim revoked' WHERE claim_id = ? AND status = 'pending'`).bind(claim.id),
  ]);
}

/** Blank contact details on rejected/revoked claims past retention. The row (ids, status, audit) stays. */
export async function purgeClaims(db, days = RETAIN_DAYS) {
  const r = await db.prepare(
    `UPDATE claims SET contact_name = NULL, email = NULL, phone = NULL, evidence_url = NULL,
     evidence_note = NULL, purged_at = datetime('now')
     WHERE status IN ('rejected','revoked') AND purged_at IS NULL
     AND resolved_at < datetime('now', ?)`).bind(`-${Number(days)} day`).run();
  return r.meta?.changes ?? 0;
}

// ---- proposals ----

/** Parse owner proposal fields. Only fields that differ from the listing are kept. */
export function parseProposal(form, bar) {
  const errors = [], changes = {};
  const g = n => clean(form.get(n), 400);
  if (g('phone')) {
    const p = normalizePhone(g('phone'));
    if (!p) errors.push('Phone must be a 10-digit US number.'); else if (p !== bar.phone) changes.phone = p;
  }
  if (g('instagram')) {
    const i = normalizeInstagram(g('instagram'));
    if (!i) errors.push('Instagram must be a handle.'); else if (i !== bar.instagram) changes.instagram = i;
  }
  const notes = clean(form.get('notes'), 240);
  if (notes && notes !== (bar.notes || '')) changes.notes = notes;
  const hh = parseWindows(form, 'hh', { deals: true }).map(w => ({ ...w, deals: w.deals.slice(0, 300) }));
  const key = rows => JSON.stringify(rows.map(h => [h.dow_mask, h.start_min, h.end_min, h.deals]).sort());
  if (hh.length && key(hh) !== key(bar.hh || [])) changes.hh = hh;
  if (!errors.length && !Object.keys(changes).length) errors.push('Nothing to change.');
  return { errors, changes };
}

const snap = async (db, barId, fields) => {
  const bar = await db.prepare('SELECT phone, instagram, notes, verified FROM bars WHERE id = ?').bind(barId).first();
  const out = {};
  for (const f of fields) {
    if (f === 'hh') out.hh = (await db.prepare(
      'SELECT dow_mask, start_min, end_min, deals FROM happy_hours WHERE bar_id = ? ORDER BY id').bind(barId).all()).results;
    else out[f] = bar[f];
  }
  if (fields.includes('hh')) out.verified = bar.verified; // changed windows drop the deal check
  return out;
};

async function write(db, barId, state) {
  const scalar = ['phone', 'instagram', 'notes', 'verified'].filter(f => f in state);
  if (scalar.length)
    await db.prepare(`UPDATE bars SET ${scalar.map(f => `${f} = ?`).join(', ')} WHERE id = ?`)
      .bind(...scalar.map(f => state[f] ?? null), barId).run();
  if (state.hh) {
    await db.prepare('DELETE FROM happy_hours WHERE bar_id = ?').bind(barId).run();
    for (const w of state.hh)
      await db.prepare('INSERT INTO happy_hours (bar_id, dow_mask, start_min, end_min, deals) VALUES (?,?,?,?,?)')
        .bind(barId, w.dow_mask, w.start_min, w.end_min, w.deals).run();
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Apply a pending proposal to its own venue. Changed deals lose their check; ownership never adds one. */
export async function applyProposal(db, p) {
  if (p.status !== 'pending') return { error: 'Already resolved.' };
  const claim = await db.prepare('SELECT status, bar_id FROM claims WHERE id = ?').bind(p.claim_id).first();
  if (!claim || claim.status !== 'approved' || claim.bar_id !== p.bar_id) return { error: 'The claim behind this proposal is not active.' };
  const changes = JSON.parse(p.changes);
  const fields = Object.keys(changes).filter(f => PROPOSAL_FIELDS.includes(f));
  const before = await snap(db, p.bar_id, fields);
  const after = { ...Object.fromEntries(fields.map(f => [f, changes[f]])), ...(changes.hh ? { verified: 0 } : {}) };
  await write(db, p.bar_id, after);
  await db.prepare(`UPDATE claim_proposals SET status = 'applied', before = ?, after = ?, resolved_at = datetime('now')
    WHERE id = ?`).bind(JSON.stringify(before), JSON.stringify(after), p.id).run();
  return { before, after };
}

/** Restore the exact prior values, unless someone changed them since (then a person must decide). */
export async function revertProposal(db, p) {
  if (p.status !== 'applied') return { error: 'Only applied proposals can be reverted.' };
  const before = JSON.parse(p.before), after = JSON.parse(p.after);
  const now = await snap(db, p.bar_id, Object.keys(after).filter(f => PROPOSAL_FIELDS.includes(f)));
  for (const f of Object.keys(now)) if (f in after && f !== 'verified' && !same(now[f], after[f]))
    return { error: `${f} was edited after this proposal. Fix it in the bar editor instead.` };
  await write(db, p.bar_id, before);
  await db.prepare("UPDATE claim_proposals SET status = 'reverted', resolved_at = datetime('now') WHERE id = ?").bind(p.id).run();
  return { before: after, after: before };
}
