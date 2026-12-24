// /admin/claims — triage for owner claims and owner proposals. Wired in by
// registerAdmin (src/admin.js), which passes its page shell and audit log.
// Every decision writes admin_log; the owner key is shown once and never stored.
import { esc } from './lib/html.js';
import { fmtPhone } from './lib/adminform.js';
import { DAYS, timeFromMinutes } from './lib/adminform.js';
import { webUrl } from './lib/verification.js';
import {
  METHODS, ROLES, RETAIN_DAYS, rivals, approveClaim, rejectClaim, revokeClaim, purgeClaims,
  applyProposal, revertProposal,
} from './lib/claims.js';

const winText = h => `${DAYS.filter((_, b) => (h.dow_mask >> b) & 1).join(' ')} ${timeFromMinutes(h.start_min)}–${h.end_min > 1440 ? 'close' : timeFromMinutes(h.end_min)} · ${h.deals}`;
const pub = c => { const { key_hash, ...rest } = c; return rest; }; // key hash stays out of the audit log

export function registerClaimAdmin(router, { page, redirect, topBar, guard, guardPost, logAdmin }) {
  async function claimsPage({ env, url }) {
    const db = env.DB;
    const claims = (await db.prepare(
      `SELECT c.*, b.slug, b.name AS bar_name, b.website FROM claims c JOIN bars b ON b.id = c.bar_id
       WHERE c.status IN ('pending','approved') ORDER BY c.status, c.id`).all()).results;
    const props = (await db.prepare(
      `SELECT p.*, b.slug, b.name AS bar_name, b.phone, b.instagram, b.notes FROM claim_proposals p
       JOIN bars b ON b.id = p.bar_id WHERE p.status IN ('pending','applied') ORDER BY p.status, p.id DESC LIMIT 40`).all()).results;
    const oldest = (await db.prepare(
      "SELECT COUNT(*) n FROM claims WHERE status IN ('rejected','revoked') AND purged_at IS NULL").first()).n;
    const cards = [];
    for (const c of claims) {
      const others = c.status === 'pending' ? await rivals(db, c) : [];
      const ev = c.evidence_url && webUrl(c.evidence_url);
      cards.push(`<div class="card"><div class="meta">Claim #${c.id} · ${esc(c.status)} · ${esc(c.created_at)} UTC</div>
<p><b>${esc(c.contact_name)}</b> · ${esc(ROLES[c.role] || c.role)} · <a href="/admin/bar/${esc(c.slug)}">${esc(c.bar_name)}</a></p>
<p class="meta">${esc(c.email)}${c.phone ? ` · ${esc(fmtPhone(c.phone))}` : ''}<br>
Email domain ${c.email_host_match ? 'matches' : 'does not match'} the venue site (${esc(c.website || 'no site')}). A hint only.</p>
${ev ? `<p class="meta">Evidence: <a href="${esc(ev.href)}" rel="noopener noreferrer nofollow" target="_blank">${esc(ev.href)}</a></p>` : ''}
${c.evidence_note ? `<p>“${esc(c.evidence_note)}”</p>` : ''}
${others.length ? `<div class="err"><b>Conflict.</b> ${others.map(o => `#${o.id} (${esc(o.status)}, ${esc(o.contact_name || 'purged')})`).join(', ')} also ${others.length > 1 ? 'claim' : 'claims'} this venue. Resolve them together.</div>` : ''}
${c.status === 'approved' ? `<p class="meta">Confirmed by: ${esc(METHODS[c.verify_method] || '')} — ${esc(c.resolution)}</p>` : ''}
<form method="post" action="/admin/claim/${c.id}">
${c.status === 'pending' ? `<label>How did you confirm ownership?</label>
<select name="method"><option value="">Choose…</option>${Object.entries(METHODS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>` : ''}
<input name="note" placeholder="${c.status === 'pending' ? 'what you checked (required to approve)' : 'why (optional)'}">
<div class="btns">${c.status === 'pending'
    ? '<button name="do" value="approve">Approve</button><button name="do" value="reject" class="danger">Reject</button>'
    : '<button name="do" value="revoke" class="danger">Revoke access</button>'}</div></form></div>`);
    }
    const propCards = props.map(p => {
      const ch = JSON.parse(p.changes);
      const line = (label, from, to) => `<tr><td>${label}</td><td>${esc(from || '—')}</td><td>${esc(to)}</td></tr>`;
      return `<div class="card"><div class="meta">Proposal #${p.id} · ${esc(p.status)} · claim #${p.claim_id} · ${esc(p.created_at)} UTC</div>
<p><b><a href="/admin/bar/${esc(p.slug)}">${esc(p.bar_name)}</a></b></p>
<table>${'phone' in ch ? line('Phone', fmtPhone(p.phone), fmtPhone(ch.phone)) : ''}${'instagram' in ch ? line('Instagram', p.instagram, ch.instagram) : ''}
${'notes' in ch ? line('Note', p.notes, ch.notes) : ''}${ch.hh ? line('Happy hours', '(current windows)', ch.hh.map(winText).join(' | ')) : ''}</table>
${ch.hh ? '<p class="meta">Applying this removes the deal check until you recheck it on the venue’s site.</p>' : ''}
<form method="post" action="/admin/proposal/${p.id}"><input name="note" placeholder="note (optional)">
<div class="btns">${p.status === 'pending'
    ? '<button name="do" value="apply">Apply</button><button name="do" value="reject" class="danger">Reject</button>'
    : '<button name="do" value="revert" class="danger">Revert</button>'}</div></form></div>`;
    }).join('');
    const err = url.searchParams.get('err');
    return page('Owner claims', `${topBar('owner claims')}
${err ? `<div class="err">${esc(err)}</div>` : ''}${url.searchParams.has('done') ? '<div class="ok">Done.</div>' : ''}
<h2>Claims</h2>${cards.join('') || '<p class="meta">No open claims.</p>'}
<h2>Proposals</h2>${propCards || '<p class="meta">No proposals.</p>'}
<h2>Retention</h2><p class="meta">${oldest} rejected or revoked claim${oldest === 1 ? '' : 's'} still hold contact details. Details are deleted ${RETAIN_DAYS} days after resolution.</p>
<form method="post" action="/admin/claims/purge"><button class="ghost">Delete contact details past ${RETAIN_DAYS} days</button></form>`);
  }

  const loadClaim = (db, id) => db.prepare('SELECT c.*, b.slug FROM claims c JOIN bars b ON b.id = c.bar_id WHERE c.id = ?').bind(Number(id)).first();
  const back = (msg) => redirect(`/admin/claims?${msg ? `err=${encodeURIComponent(msg)}` : 'done=1'}`);

  async function resolveClaim({ request, env, params }) {
    const db = env.DB;
    const claim = await loadClaim(db, params.id);
    if (!claim) return back('No such claim.');
    const form = await request.formData();
    const act = form.get('do'), note = String(form.get('note') || '').trim().slice(0, 500);
    if (act === 'approve') {
      const r = await approveClaim(db, claim, { method: String(form.get('method') || ''), note });
      if (r.error) return back(r.error);
      await logAdmin(db, 'claim.approve', claim.id, pub(claim), { bar: claim.slug, method: form.get('method'), note });
      return page('Access approved', `${topBar('owner claims')}
<div class="ok"><b>Approved.</b> Nothing was sent. Give the owner this key yourself, by a channel you trust (for example the venue’s listed phone).</div>
<p class="meta">Shown once. It is stored only as a hash. They enter it at <b>/owner</b>.</p>
<div class="card"><code style="font-size:18px;overflow-wrap:anywhere">${esc(r.key)}</code></div>
<p><a class="btn" href="/admin/claims">Back to claims</a></p>`);
    }
    if (act === 'reject' && claim.status === 'pending') {
      await rejectClaim(db, claim, note);
      await logAdmin(db, 'claim.reject', claim.id, pub(claim), { note });
    } else if (act === 'revoke' && claim.status === 'approved') {
      await revokeClaim(db, claim, note);
      await logAdmin(db, 'claim.revoke', claim.id, pub(claim), { note });
    } else return back('Nothing to do.');
    return back();
  }

  async function resolveProposal({ request, env, params }) {
    const db = env.DB;
    const p = await db.prepare('SELECT * FROM claim_proposals WHERE id = ?').bind(Number(params.id)).first();
    if (!p) return back('No such proposal.');
    const form = await request.formData();
    const act = form.get('do'), note = String(form.get('note') || '').trim().slice(0, 500);
    let r;
    if (act === 'apply') r = await applyProposal(db, p);
    else if (act === 'revert') r = await revertProposal(db, p);
    else if (act === 'reject' && p.status === 'pending') {
      await db.prepare("UPDATE claim_proposals SET status = 'rejected', resolved_at = datetime('now'), resolution = ? WHERE id = ?")
        .bind(note || null, p.id).run();
      r = { before: JSON.parse(p.changes), after: null };
    } else r = { error: 'Nothing to do.' };
    if (r.error) return back(r.error);
    await logAdmin(db, `proposal.${act}`, p.id, { claim: p.claim_id, bar_id: p.bar_id, ...r.before }, r.after && { note, ...r.after });
    return back();
  }

  async function purge({ env }) {
    const n = await purgeClaims(env.DB);
    await logAdmin(env.DB, 'claim.purge', 'claims', null, { days: RETAIN_DAYS, cleared: n });
    return back();
  }

  router.get('/admin/claims', guard(claimsPage));
  router.post('/admin/claims/purge', guardPost(purge));
  router.post('/admin/claim/:id', guardPost(resolveClaim));
  router.post('/admin/proposal/:id', guardPost(resolveProposal));
}
