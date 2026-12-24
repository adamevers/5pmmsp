// Weekly digest pages and endpoints. All of it is 404 unless WEEKLY_DIGEST=on
// (unset in wrangler.jsonc). No mail is sent from here: signup records a pending
// opt-in; confirmation and the digest itself are sent by the (disabled) run in
// src/lib/digest.js. Per-person pages carry no tracker.
import { layout, esc } from './lib/html.js';
import { HOODS, CITIES, COMO_CITIES, neighborhoods, placeLabel } from './lib/data.js';
import { digestOpen, cleanHoods, MAX_HOODS, enroll, subscriberForToken } from './lib/digest.js';
import { underCap } from './claims.js';

const SIGNUPS_PER_DAY = 5;

const page = (title, body, status = 200) => new Response(layout({
  title: `${title} — 5PM MSP`, desc: 'Weekly neighborhood happy hour digest from 5PM MSP.',
  path: '/digest', noindex: true, includeAppJs: false, tracker: false, body,
}), { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

// "Como" exists in both cities, so the label carries the city.
const hoodLabel = slug => COMO_CITIES[slug] ? placeLabel({ city: COMO_CITIES[slug], neighborhood: slug }) : HOODS[slug];

function hoodBoxes(chosen = []) {
  return Object.entries(neighborhoods).map(([city, hoods]) => `<fieldset class="dg-area"><legend>${esc(CITIES[city])}</legend>${Object.keys(hoods).map(s =>
    `<label class="check"><input type="checkbox" name="hood" value="${s}"${chosen.includes(s) ? ' checked' : ''}> ${esc(hoodLabel(s))}</label>`).join('')}</fieldset>`).join('');
}

const errs = list => list.length ? `<div class="err-note" role="alert">${list.map(esc).join('<br>')}</div>` : '';

function signupForm({ errors = [], v = {} } = {}) {
  return `<p class="crumb"><a href="/">home</a></p>
<div class="rail-label"><h1>Weekly digest</h1></div>
<div class="panel plain"><h2>What you’d get</h2>
<ul class="plain-list">
<li>One email a week, Monday morning (Chicago time), with the happy hours for that week in the neighborhoods you pick.</li>
<li>Only deals we confirmed on the venue’s own site in the last 90 days, with times, dates, restrictions, and links.</li>
<li>No email in a week when nothing in your areas is confirmed.</li>
<li>Every email has a one-click path to change areas or unsubscribe. We email a link to confirm before anything is sent.</li>
<li>Your email and areas are used for this digest only. This list is separate from the occasional news list. See <a href="/privacy">privacy</a>.</li>
</ul></div>
${errs(errors)}
<form class="panel" method="post" action="/api/digest">
  <input type="text" name="website2" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
  <label for="dg-email">Email</label>
  <input id="dg-email" name="email" type="email" required maxlength="200" autocomplete="email" value="${esc(v.email || '')}">
  <p class="hint" style="text-align:left">Pick up to ${MAX_HOODS} neighborhoods.</p>
  ${hoodBoxes(v.hoods)}
  <label class="check"><input type="checkbox" name="optin" value="1" required> Yes, email me the weekly digest for these neighborhoods.</label>
  <button type="submit">Sign up</button>
</form>`;
}

export async function digestPage({ env, url }) {
  if (!digestOpen(env)) return null;
  if (url.searchParams.get('ok'))
    return page('Almost there', `<div class="rail-label"><h1>Almost there</h1></div>
<div class="ok-note">If that address can get the digest, we’ll email a link to confirm. You won’t get any digest until you open it. Nothing else is sent.</div>
<p class="hint"><a href="/">Back to the bars</a></p>`);
  return page('Weekly digest', signupForm());
}

export async function digestSignup({ request, env }) {
  if (!digestOpen(env)) return null;
  const ok = () => new Response(null, { status: 302, headers: { location: '/digest?ok=1' } });
  const form = await request.formData();
  if (form.get('website2')) return ok();
  const email = String(form.get('email') || '').trim().toLowerCase();
  const hoods = cleanHoods(form.getAll('hood'));
  const errors = [];
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) errors.push('That email doesn’t look right.');
  if (!hoods.length) errors.push('Pick at least one neighborhood.');
  if (hoods.length > MAX_HOODS) errors.push(`Pick up to ${MAX_HOODS} neighborhoods.`);
  if (!form.get('optin')) errors.push('Tick the box to say you want the weekly digest.');
  if (errors.length) return page('Weekly digest', signupForm({ errors, v: { email, hoods } }), 400);
  if (!await underCap(request, env, 'digest-signup', SIGNUPS_PER_DAY)) return ok(); // same reply: cap is not a signal
  await enroll(env.DB, email, hoods); // suppressed, duplicate and new all look the same
  return ok();
}

function managePage(sub, token, { note = '' } = {}) {
  const chosen = cleanHoods(sub.hoods.split(','));
  const gone = sub.status === 'unsubscribed';
  const status = { pending: 'Not confirmed yet. Confirm below to start the weekly digest.', active: 'You’re getting the weekly digest.',
    unsubscribed: 'You’re unsubscribed. No digest will be sent.' }[sub.status];
  return page('Your digest', `<div class="rail-label"><h1>Your weekly digest</h1></div>
${note ? `<div class="ok-note">${esc(note)}</div>` : ''}
<p class="hint" style="text-align:left">${esc(status)}</p>
<form class="panel" method="post" action="/digest/${esc(token)}">
${gone ? '' : `<p class="hint" style="text-align:left">Neighborhoods (up to ${MAX_HOODS}):</p>${hoodBoxes(chosen)}
${sub.status === 'pending' ? '<button type="submit" name="do" value="confirm">Confirm and start</button> ' : ''}
<button type="submit" name="do" value="save" class="ghost">Save areas</button>
<button type="submit" name="do" value="unsubscribe" class="ghost">Unsubscribe</button>`}
${gone ? '<p class="hint" style="text-align:left">To start again, <a href="/digest">sign up</a> with a fresh opt-in.</p>' : ''}
</form>
<p class="hint"><a href="/privacy">Privacy</a> · <a href="/">Back to the bars</a></p>`);
}

export async function manageGet({ env, params }) {
  if (!digestOpen(env)) return null;
  const sub = await subscriberForToken(env, params.token);
  return sub ? managePage(sub, params.token) : null;
}

export async function managePost({ request, env, params }) {
  if (!digestOpen(env)) return null;
  const sub = await subscriberForToken(env, params.token);
  if (!sub) return null;
  const form = await request.formData();
  // Mail clients' one-click unsubscribe (RFC 8058) posts only this field.
  const act = form.get('List-Unsubscribe') === 'One-Click' ? 'unsubscribe' : String(form.get('do') || '');
  const db = env.DB;
  let note = '';
  if (act === 'unsubscribe') {
    await db.prepare(`UPDATE digest_subscribers SET status = 'unsubscribed', unsubscribed_at = COALESCE(unsubscribed_at, datetime('now')) WHERE id = ?`).bind(sub.id).run();
    note = 'You’re unsubscribed. No more digests.';
    if (form.get('List-Unsubscribe')) return new Response(null, { status: 200 });
  } else if ((act === 'confirm' || act === 'save') && sub.status !== 'unsubscribed') {
    const hoods = cleanHoods(form.getAll('hood'));
    if (!hoods.length || hoods.length > MAX_HOODS)
      return managePage(sub, params.token, { note: `Pick 1 to ${MAX_HOODS} neighborhoods.` });
    const confirm = act === 'confirm' && sub.status === 'pending';
    await db.prepare(`UPDATE digest_subscribers SET hoods = ?, status = ?, confirmed_at = COALESCE(confirmed_at, ?) WHERE id = ?`)
      .bind(hoods.join(','), confirm ? 'active' : sub.status, confirm ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null, sub.id).run();
    note = confirm ? 'Confirmed. You’ll get the digest on Mondays.' : 'Areas saved.';
  }
  return managePage(await subscriberForToken(env, params.token), params.token, { note });
}
