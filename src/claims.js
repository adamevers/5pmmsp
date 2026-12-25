// Public owner-claim flow: /bar/:slug/claim, POST /api/claim, and the owner
// proposal page (/owner). Off unless OWNER_CLAIMS=on. No outbound messages: the
// reviewer hands the owner key over by hand. Nothing here reads or edits bars
// directly; proposals wait for admin review (src/adminclaims.js).
import { layout, esc } from './lib/html.js';
import { barBySlug } from './lib/data.js';
import { DAYS, timeFromMinutes } from './lib/adminform.js';
import { turnstileOk } from './forms.js';
import { dayKey } from './api.js';
import { claimsOpen, ROLES, RETAIN_DAYS, parseClaim, createClaim, claimForKey, parseProposal } from './lib/claims.js';

const CLAIMS_PER_DAY = 3, KEY_TRIES_PER_DAY = 20, PROPOSALS_PER_DAY = 10;

const page = (opts, status = 200) => new Response(layout({ noindex: true, includeAppJs: false, ...opts }), {
  status,
  headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
});

/** Count one use against a hashed per-source daily ceiling (same table as hearts). True while under the cap. */
export async function underCap(request, env, label, cap) {
  const day = new Date().toISOString().slice(0, 10);
  const k = await dayKey(env, day, label, request.headers.get('cf-connecting-ip') || '');
  const row = await env.DB.prepare(
    `INSERT INTO fav_rate (k, day, n) VALUES (?, ?, 1) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n`)
    .bind(k, day).first();
  return (row?.n || 0) <= cap;
}

const errs = list => list.length ? `<div class="err-note" role="alert">${list.map(esc).join('<br>')}</div>` : '';

function claimForm(env, bar, { errors = [], v = {} } = {}) {
  const val = n => esc(v[n] ?? '');
  return `<p class="crumb"><a href="/">home</a> / <a href="/bar/${esc(bar.slug)}">${esc(bar.name)}</a></p>
<div class="rail-label"><h1>Request access to ${esc(bar.name)}</h1></div>
<div class="panel plain">
<h2>How this works</h2>
<ul class="plain-list">
<li>A person reads every request. We confirm the claim before you can change anything, usually by calling the venue’s listed number or checking its own website.</li>
<li>Approval lets you <b>propose</b> edits to phone, Instagram, notes and happy hour times. We review each proposal before it goes live, and can undo it.</li>
<li>Approval does not mark a deal as checked. Changed deals show as needing a recheck until we confirm them on the venue’s site.</li>
<li>Your name, email and evidence are only seen by 5PM MSP staff. They never appear on the site.</li>
<li>We keep them while you hold access. If a request is rejected or access ends, we delete the contact details after ${RETAIN_DAYS} days.</li>
<li>We do not send email from this form. We reach you by the contact you give here only if we need more.</li>
</ul></div>
${errors.length ? errs(errors) : ''}
<form class="panel" method="post" action="/api/claim">
  <input type="hidden" name="bar_id" value="${bar.id}">
  <input type="text" name="website2" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
  <label for="c-name">Your name</label>
  <input id="c-name" name="contact_name" required maxlength="100" autocomplete="name" value="${val('contact_name')}">
  <label for="c-role">Your connection to ${esc(bar.name)}</label>
  <select id="c-role" name="role" required>${Object.entries(ROLES).map(([k, l]) =>
    `<option value="${k}"${v.role === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
  <label for="c-email">Business email</label>
  <input id="c-email" name="email" type="email" required maxlength="200" autocomplete="email" value="${val('email')}">
  <label for="c-phone">Business phone (optional)</label>
  <input id="c-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" value="${val('phone')}">
  <label for="c-url">Link that shows your connection (optional)</label>
  <input id="c-url" name="evidence_url" type="url" placeholder="https://…" value="${val('evidence_url')}">
  <label for="c-note">Anything else that helps us confirm</label>
  <textarea id="c-note" name="evidence_note" rows="3" maxlength="1000" placeholder="e.g. I’m listed as GM on the About page; call the bar line and ask for me.">${val('evidence_note')}</textarea>
  <label class="check"><input type="checkbox" name="consent" value="1" required> I’ve read how requests are reviewed and kept.</label>
  <div class="cf-turnstile" data-sitekey="${esc(env.TURNSTILE_SITEKEY)}"></div>
  <button type="submit">Send request</button>
</form>
<p class="hint">Just spotted a wrong deal? <a href="/bar/${esc(bar.slug)}">Use the flag on the bar page</a> — no request needed.</p>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`;
}

export async function claimPage({ env, params, url }) {
  if (!claimsOpen(env)) return null;
  const bar = await barBySlug(env.DB, params.slug);
  if (!bar) return null;
  if (url.searchParams.get('ok'))
    return page({ title: `Request received — ${bar.name}`, desc: 'Owner access request', path: `/bar/${bar.slug}/claim`,
      body: `<p class="crumb"><a href="/bar/${esc(bar.slug)}">${esc(bar.name)}</a></p>
<div class="ok-note">Request received. We review each one by hand; nothing changes on the listing until we confirm it.</div>` });
  return page({ title: `Request access — ${bar.name}`, desc: 'Request to manage a venue listing', path: `/bar/${bar.slug}/claim`,
    body: claimForm(env, bar) });
}

export async function submitClaim({ request, env }) {
  if (!claimsOpen(env)) return null;
  const form = await request.formData();
  const bar = await env.DB.prepare('SELECT id, slug, name, website FROM bars WHERE id = ?').bind(Number(form.get('bar_id'))).first();
  if (!bar) return new Response('Unknown bar.', { status: 400 });
  const done = new Response(null, { status: 303, headers: { location: `/bar/${bar.slug}/claim?ok=1` } });
  if (form.get('website2')) return done;
  if (!await turnstileOk(request, form, env)) return new Response('Verification failed — go back and retry.', { status: 400 });
  const { errors, value } = parseClaim(form, bar);
  if (errors.length) return page({ title: `Request access — ${bar.name}`, desc: 'Request to manage a venue listing',
    path: `/bar/${bar.slug}/claim`, body: claimForm(env, bar, { errors, v: Object.fromEntries(form) }) }, 400);
  // Over the cap, duplicate or conflicting: all answer the same, so the form can't be used to probe who holds a venue.
  if (await underCap(request, env, 'claim', CLAIMS_PER_DAY)) await createClaim(env.DB, value);
  return done;
}

// ---------- owner proposals ----------

const winRow = (i, w) => `<fieldset class="own-win"><legend>Window ${i + 1}</legend>
<div>${DAYS.map((d, b) => `<label class="check"><input type="checkbox" name="hh${i}d${b}"${w && (w.dow_mask >> b) & 1 ? ' checked' : ''}> ${d}</label>`).join(' ')}</div>
<input type="time" name="hh${i}s" aria-label="Start" value="${w ? timeFromMinutes(w.start_min) : ''}"> to
<input type="time" name="hh${i}e" aria-label="End" value="${w && w.end_min < 1440 && w.end_min >= 0 ? timeFromMinutes(w.end_min) : ''}">
<input name="hh${i}deals" maxlength="300" placeholder="deals, e.g. $5 taps" aria-label="Deals" value="${w ? esc(w.deals) : ''}">
</fieldset>`;

const keyForm = (msg = '') => page({ title: 'Venue owner access — 5PM MSP', desc: 'Propose edits to your venue listing', path: '/owner',
  tracker: false, body: `<div class="rail-label"><h1>Venue owner access</h1></div>${msg}
<form class="panel" method="post" action="/owner">
<label for="o-key">Your access key</label>
<input id="o-key" name="key" required autocomplete="off" spellcheck="false" maxlength="64">
<button type="submit">Continue</button></form>
<p class="hint">No key yet? Request access from your venue’s page. We give keys out by hand after confirming a claim.</p>` });

async function proposalsView(env, claim, { errors = [], key, saved = false } = {}) {
  const bar = await barBySlug(env.DB, claim.bar_slug);
  const mine = (await env.DB.prepare(
    'SELECT id, status, created_at, resolution FROM claim_proposals WHERE claim_id = ? ORDER BY id DESC LIMIT 10').bind(claim.id).all()).results;
  const rows = [...bar.hh, null, null];
  return page({ title: `Propose edits — ${claim.bar_name}`, desc: 'Propose edits to your venue listing', path: '/owner', tracker: false,
    body: `<div class="rail-label"><h1>${esc(claim.bar_name)}</h1></div>
${saved ? '<div class="ok-note">Proposal sent. We review it before anything changes on the site.</div>' : ''}${errs(errors)}
<p class="hint" style="text-align:left">Proposals are reviewed before they go live and can be undone. Changing deal windows means the listing shows as needing a recheck until we confirm it on your site.</p>
<form class="panel" method="post" action="/owner/propose">
<input type="hidden" name="key" value="${esc(key)}">
<label for="p-phone">Phone</label><input id="p-phone" name="phone" type="tel" value="${esc(bar.phone || '')}">
<label for="p-ig">Instagram handle</label><input id="p-ig" name="instagram" value="${esc(bar.instagram || '')}">
<label for="p-notes">One short note</label><textarea id="p-notes" name="notes" rows="2" maxlength="240">${esc(bar.notes || '')}</textarea>
<h2>Happy hour windows</h2>
${rows.map((w, i) => winRow(i, w)).join('')}
<button type="submit">Send proposal</button></form>
<h2>Your proposals</h2>
${mine.length ? `<ul class="plain-list">${mine.map(p => `<li>#${p.id} · ${esc(p.status)} · ${esc(p.created_at)} UTC</li>`).join('')}</ul>` : '<p class="hint">None yet.</p>'}` });
}

export async function ownerKeyPage({ env }) { return claimsOpen(env) ? keyForm() : null; }

export async function ownerOpen({ request, env }) {
  if (!claimsOpen(env)) return null;
  if (!await underCap(request, env, 'owner-key', KEY_TRIES_PER_DAY)) return keyForm('<div class="err-note">Too many tries today.</div>');
  const key = String((await request.formData()).get('key') || '').trim();
  const claim = await claimForKey(env.DB, key);
  return claim ? proposalsView(env, claim, { key }) : keyForm('<div class="err-note" role="alert">That key isn’t active.</div>');
}

export async function ownerPropose({ request, env }) {
  if (!claimsOpen(env)) return null;
  if (!await underCap(request, env, 'owner-key', KEY_TRIES_PER_DAY)) return keyForm('<div class="err-note">Too many tries today.</div>');
  const form = await request.formData();
  const key = String(form.get('key') || '').trim();
  const claim = await claimForKey(env.DB, key);
  if (!claim) return keyForm('<div class="err-note" role="alert">That key isn’t active.</div>');
  // Venue comes from the key's claim. A bar_id/slug in the body is ignored.
  const bar = await barBySlug(env.DB, claim.bar_slug);
  const { errors, changes } = parseProposal(form, bar);
  if (errors.length) return proposalsView(env, claim, { errors, key });
  if (!await underCap(request, env, 'owner-propose', PROPOSALS_PER_DAY)) return proposalsView(env, claim, { errors: ['Too many proposals today. Try again tomorrow.'], key });
  await env.DB.prepare('INSERT INTO claim_proposals (claim_id, bar_id, changes) VALUES (?, ?, ?)')
    .bind(claim.id, claim.bar_id, JSON.stringify(changes)).run();
  return proposalsView(env, claim, { key, saved: true });
}
