// MSP-17 owner claims. Synthetic fixtures only: in-memory DB, stubbed Turnstile, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, d1, seedBars } from './fixtures/venue-checks.js';
import { sessionCookie } from '../src/lib/auth.js';
import { emailMatchesSite, parseClaim, parseProposal } from '../src/lib/claims.js';
import worker from '../src/worker.js';

const ADMIN = { ADMIN_TOKEN: 'adm-secret' };
const origFetch = globalThis.fetch;
const outbound = [];
globalThis.fetch = async (u, o) => { outbound.push(String(u)); // only Turnstile is ever called
  const ok = !/bad-token/.test(String(o?.body)); return new Response(JSON.stringify({ success: ok })); };

function setup(flag) {
  const raw = makeDb();
  seedBars(raw);
  raw.exec('CREATE TABLE IF NOT EXISTS _x (a)'); // no-op, keeps exec path warm
  return { raw, env: { DB: d1(raw), OWNER_CLAIMS: flag ?? null, ...ADMIN, TURNSTILE_SITEKEY: 'k', ASSETS: { fetch: async () => new Response('', { status: 404 }) } } };
}
const id = (raw, slug) => raw.prepare('SELECT id FROM bars WHERE slug = ?').get(slug).id;
const body = o => { const f = new URLSearchParams(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const post = (env, path, o, headers = {}) => worker.fetch(new Request(`https://5pmmsp.com${path}`,
  { method: 'POST', body: body(o), headers: { 'cf-connecting-ip': '203.0.113.9', ...headers }, redirect: 'manual' }), env, {});
const get = (env, path, headers = {}) => worker.fetch(new Request(`https://5pmmsp.com${path}`, { headers }), env, {});
const claimBody = (raw, slug, extra = {}) => ({
  bar_id: id(raw, slug), contact_name: 'Pat Owner', role: 'owner', email: `pat@${slug}.example.com`,
  evidence_note: 'I am the GM, call the bar line and ask for me.', consent: '1', 'cf-turnstile-response': 't', ...extra });
async function admin(env) { return { cookie: (await sessionCookie(env)).split(';')[0] }; }
const adminPost = async (env, path, o) => post(env, path, o, await admin(env));
const count = (raw, sql, ...a) => raw.prepare(sql).get(...a).n;
// Window ids are not part of the comparison: revert re-inserts rows.
const snapshot = raw => JSON.stringify([raw.prepare('SELECT * FROM bars ORDER BY id').all(),
  raw.prepare('SELECT bar_id, dow_mask, start_min, end_min, deals FROM happy_hours ORDER BY bar_id, dow_mask, start_min').all()]);
const keyFrom = html => /<code[^>]*>([0-9a-f]{32})<\/code>/.exec(html)?.[1];

async function approve(raw, env, slug) {
  assert.equal((await post(env, '/api/claim', claimBody(raw, slug))).status, 303);
  const cid = raw.prepare('SELECT MAX(id) n FROM claims').get().n;
  const res = await adminPost(env, `/admin/claim/${cid}`, { do: 'approve', method: 'callback', note: 'called venue line, spoke to Pat' });
  return { cid, key: keyFrom(await res.text()) };
}
const proposal = (key, extra = {}) => ({ key, phone: '612-555-0100', ...extra });

test('rollout is off by default: no link, no page, no endpoints', async () => {
  const { raw, env } = setup(null);
  assert.equal((await get(env, '/bar/moved-tap/claim')).status, 404);
  assert.equal((await post(env, '/api/claim', claimBody(raw, 'moved-tap'))).status, 404);
  assert.equal((await get(env, '/owner')).status, 404);
  assert.equal((await post(env, '/owner', { key: 'a'.repeat(32) })).status, 404);
  assert.equal(count(raw, 'SELECT COUNT(*) n FROM claims'), 0);
  assert.doesNotMatch(await (await get(env, '/bar/moved-tap')).text(), /listing access/);
});

test('with the flag on the venue page links to a noindex claim page that explains review and retention', async () => {
  const { env } = setup('on');
  assert.match(await (await get(env, '/bar/moved-tap')).text(), /href="\/bar\/moved-tap\/claim"/);
  const res = await get(env, '/bar/moved-tap/claim');
  const html = await res.text();
  assert.match(res.headers.get('x-robots-tag'), /noindex/);
  assert.match(html, /name="robots" content="noindex/);
  for (const t of ['A person reads every request', 'never appear on the site', 'after 90 days|90 days', 'does not mark a deal as checked', 'name="website2"', 'cf-turnstile'])
    assert.match(html, new RegExp(t));
  assert.doesNotMatch(html, /type="password"|log in|create an account/i, 'no account required');
});

test('valid claim is stored, private, and changes nothing public; report stays available', async () => {
  const { raw, env } = setup('on');
  const before = snapshot(raw);
  const res = await post(env, '/api/claim', claimBody(raw, 'moved-tap'));
  assert.equal(res.status, 303);
  const row = raw.prepare('SELECT * FROM claims').get();
  assert.equal(row.status, 'pending');
  assert.equal(row.email_host_match, 1);
  assert.equal(row.key_hash, null);
  assert.equal(snapshot(raw), before, 'bars and hours untouched');
  const pages = [await (await get(env, '/bar/moved-tap')).text(), await (await get(env, '/api/bars.json')).text(),
    await (await get(env, '/sitemap.xml')).text(), await (await get(env, '/bar/moved-tap/claim?ok=1')).text()].join('\n');
  assert.doesNotMatch(pages, /Pat Owner|pat@moved-tap|call the bar line/);
  assert.match(pages, /data-open-report/, 'public report still there');
  assert.equal((await post(env, '/api/report', { bar_id: id(raw, 'moved-tap'), detail: 'Now 4-7', 'cf-turnstile-response': 't' })).status, 302);
});

test('claim requires Turnstile, honeypot is silent, bad input is rejected with no row', async () => {
  const { raw, env } = setup('on');
  assert.equal((await post(env, '/api/claim', claimBody(raw, 'moved-tap', { 'cf-turnstile-response': 'bad-token' }))).status, 400);
  const { 'cf-turnstile-response': _, ...noToken } = claimBody(raw, 'moved-tap');
  assert.equal((await post(env, '/api/claim', noToken)).status, 400);
  assert.equal((await post(env, '/api/claim', claimBody(raw, 'moved-tap', { website2: 'x' }))).status, 303);
  for (const bad of [{ email: 'nope' }, { contact_name: '' }, { role: 'god' }, { consent: '' }, { phone: '12' },
    { evidence_url: 'javascript:alert(1)' }, { evidence_note: '' }])
    assert.equal((await post(env, '/api/claim', claimBody(raw, 'moved-tap', bad))).status, 400, JSON.stringify(bad));
  assert.equal((await post(env, '/api/claim', claimBody(raw, 'moved-tap', { bar_id: 99999 }))).status, 400);
  assert.equal(count(raw, 'SELECT COUNT(*) n FROM claims'), 0);
});

test('duplicates collapse, source is rate limited, and every answer looks the same', async () => {
  const { raw, env } = setup('on');
  const a = await post(env, '/api/claim', claimBody(raw, 'moved-tap'));
  const b = await post(env, '/api/claim', claimBody(raw, 'moved-tap'));
  assert.equal(a.headers.get('location'), b.headers.get('location'));
  assert.equal(count(raw, 'SELECT COUNT(*) n FROM claims'), 1);
  for (const s of ['aging-pub', 'night-owl', 'fresh-bar']) await post(env, '/api/claim', claimBody(raw, s));
  assert.equal(count(raw, 'SELECT COUNT(*) n FROM claims'), 2, 'cap of 3 attempts per source per day, duplicates included');
  assert.equal(count(raw, "SELECT COUNT(*) n FROM claims WHERE bar_id = ?", id(raw, 'night-owl')), 0);
});

test('spoofed claims: lookalike email domains are not a match; approval still needs a method and a note', async () => {
  assert.equal(emailMatchesSite('a@tap.example.com', 'https://tap.example.com'), true);
  assert.equal(emailMatchesSite('a@mail.tap.example.com', 'https://www.tap.example.com'), true);
  for (const e of ['a@tap.example.com.evil.net', 'a@eviltap.example.com', 'a@gmail.com', 'a@tap-example.com'])
    assert.equal(emailMatchesSite(e, 'https://tap.example.com'), false, e);
  const { raw, env } = setup('on');
  await post(env, '/api/claim', claimBody(raw, 'moved-tap', { email: 'boss@gmail.com' }));
  assert.equal(raw.prepare('SELECT email_host_match m FROM claims').get().m, 0);
  const cid = raw.prepare('SELECT id FROM claims').get().id;
  for (const o of [{ do: 'approve' }, { do: 'approve', method: 'callback' }, { do: 'approve', method: 'telepathy', note: 'x' }, { do: 'approve', note: 'trust me' }]) {
    const r = await adminPost(env, `/admin/claim/${cid}`, o);
    assert.match(r.headers.get('location'), /err=/, JSON.stringify(o));
  }
  assert.equal(raw.prepare('SELECT status FROM claims').get().status, 'pending');
  assert.equal(raw.prepare('SELECT key_hash FROM claims').get().key_hash, null);
});

test('admin surfaces need the admin session; claim data is not served to anyone else', async () => {
  const { raw, env } = setup('on');
  await post(env, '/api/claim', claimBody(raw, 'moved-tap'));
  assert.equal((await get(env, '/admin/claims')).status, 302);
  assert.equal((await worker.fetch(new Request('https://5pmmsp.com/admin/claim/1', { method: 'POST', body: body({ do: 'approve', method: 'callback', note: 'x' }) }), env, {})).status, 302);
  assert.equal(raw.prepare('SELECT status FROM claims').get().status, 'pending');
  const page = await (await get(env, '/admin/claims', await admin(env))).text();
  assert.match(page, /pat@moved-tap\.example\.com/);
  assert.match(page, /matches the venue site/);
});

test('valid end to end: claim, approve, propose, apply, revert; audited; deal check never gained', async () => {
  const { raw, env } = setup('on');
  const bid = id(raw, 'moved-tap');
  const { cid, key } = await approve(raw, env, 'moved-tap');
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal(raw.prepare('SELECT key_hash h FROM claims').get().h.includes(key), false, 'key stored hashed');
  assert.equal(raw.prepare('SELECT verified v FROM bars WHERE id = ?').get(bid).v, 1);

  const open = await post(env, '/owner', { key });
  assert.equal(open.status, 200);
  const ownerHtml = await open.text();
  assert.match(ownerHtml, /moved-tap/);
  assert.doesNotMatch(ownerHtml, /a\.adamevers\.dev/, 'no tracker on a page behind a key');

  // propose phone + new deal window
  const p = await post(env, '/owner/propose', proposal(key, { hh0d0: 'on', hh0d1: 'on', hh0s: '16:00', hh0e: '19:00', hh0deals: '$4 pints' }));
  assert.equal(p.status, 200);
  const prop = raw.prepare('SELECT * FROM claim_proposals').get();
  assert.equal(prop.status, 'pending');
  assert.equal(prop.bar_id, bid);
  const beforeApply = snapshot(raw);
  assert.equal(raw.prepare('SELECT phone FROM bars WHERE id = ?').get(bid).phone, null, 'nothing live before review');
  assert.match(await (await get(env, '/admin/claims', await admin(env))).text(), /\(612\) 555-0100/);

  await adminPost(env, `/admin/proposal/${prop.id}`, { do: 'apply' });
  const bar = raw.prepare('SELECT * FROM bars WHERE id = ?').get(bid);
  assert.equal(bar.phone, '+16125550100');
  assert.equal(bar.verified, 0, 'changed deals lose the check');
  assert.equal(bar.last_verified, '2026-11-20', 'ownership does not touch the check date');
  assert.deepEqual(raw.prepare('SELECT deals FROM happy_hours WHERE bar_id = ?').all(bid).map(r => r.deals), ['$4 pints']);

  await adminPost(env, `/admin/proposal/${prop.id}`, { do: 'revert' });
  assert.equal(snapshot(raw), beforeApply, 'revert restores bars and windows exactly');
  assert.equal(raw.prepare('SELECT status FROM claim_proposals').get().status, 'reverted');

  const log = raw.prepare('SELECT action FROM admin_log ORDER BY id').all().map(r => r.action);
  assert.deepEqual(log, ['claim.approve', 'proposal.apply', 'proposal.revert']);
  assert.doesNotMatch(JSON.stringify(raw.prepare('SELECT * FROM admin_log').all()), new RegExp(key));
  assert.ok(cid);
  assert.deepEqual(outbound.filter(u => !u.includes('challenges.cloudflare.com')), [], 'no outbound calls but Turnstile');
});

test('a revert refuses when the venue was edited since', async () => {
  const { raw, env } = setup('on');
  const { key } = await approve(raw, env, 'moved-tap');
  await post(env, '/owner/propose', proposal(key));
  await adminPost(env, '/admin/proposal/1', { do: 'apply' });
  raw.exec("UPDATE bars SET phone = '+16125559999' WHERE slug = 'moved-tap'");
  const r = await adminPost(env, '/admin/proposal/1', { do: 'revert' });
  assert.match(r.headers.get('location'), /err=/);
  assert.equal(raw.prepare("SELECT phone FROM bars WHERE slug = 'moved-tap'").get().phone, '+16125559999');
});

test('cross-venue isolation: a key only reaches its own venue, body venue ids are ignored', async () => {
  const { raw, env } = setup('on');
  const { key } = await approve(raw, env, 'moved-tap');
  const other = id(raw, 'night-owl');
  await post(env, '/owner/propose', proposal(key, { bar_id: other, slug: 'night-owl', claim_id: 99 }));
  const row = raw.prepare('SELECT * FROM claim_proposals').get();
  assert.equal(row.bar_id, id(raw, 'moved-tap'));
  assert.equal(row.claim_id, 1);
  await adminPost(env, '/admin/proposal/1', { do: 'apply' });
  assert.equal(raw.prepare("SELECT phone FROM bars WHERE slug = 'night-owl'").get().phone, null);
  // a proposal forged onto another venue cannot be applied either
  raw.exec(`INSERT INTO claim_proposals (claim_id, bar_id, changes) VALUES (1, ${other}, '{"phone":"+16125550123"}')`);
  const r = await adminPost(env, '/admin/proposal/2', { do: 'apply' });
  assert.match(r.headers.get('location'), /err=/);
  assert.equal(raw.prepare("SELECT phone FROM bars WHERE slug = 'night-owl'").get().phone, null);
  // the claim page for one venue names no other venue's claim
  assert.doesNotMatch(await (await get(env, '/bar/night-owl/claim')).text(), /moved-tap/);
});

test('unauthorized edits: no key, guessed key, pending claim, rejected claim and revoked claim all fail', async () => {
  const { raw, env } = setup('on');
  assert.match(await (await post(env, '/owner', { key: 'f'.repeat(32) })).text(), /isn’t active/);
  assert.match(await (await post(env, '/owner/propose', proposal('f'.repeat(32)))).text(), /isn’t active/);
  await post(env, '/api/claim', claimBody(raw, 'moved-tap'));
  assert.equal(count(raw, 'SELECT COUNT(*) n FROM claim_proposals'), 0);
  // the claim row id or its stored hash are not keys
  const hash = raw.prepare('SELECT 1 FROM claims').get() && 'a'.repeat(32);
  await post(env, '/owner/propose', proposal(hash));
  // reject, then revoke on a second venue
  await adminPost(env, '/admin/claim/1', { do: 'reject', note: 'cannot reach venue' });
  assert.equal(raw.prepare('SELECT status FROM claims').get().status, 'rejected');
  const { cid, key } = await approve(raw, env, 'night-owl');
  await post(env, '/owner/propose', proposal(key));
  assert.equal(count(raw, "SELECT COUNT(*) n FROM claim_proposals WHERE status = 'pending'"), 1);
  await adminPost(env, `/admin/claim/${cid}`, { do: 'revoke', note: 'owner sold the bar' });
  assert.equal(raw.prepare('SELECT status FROM claims WHERE id = ?').get(cid).status, 'revoked');
  assert.equal(count(raw, "SELECT COUNT(*) n FROM claim_proposals WHERE status = 'pending'"), 0, 'open proposals closed');
  assert.match(await (await post(env, '/owner/propose', proposal(key, { phone: '612-555-0111' }))).text(), /isn’t active/);
  assert.equal(count(raw, 'SELECT COUNT(*) n FROM claim_proposals'), 1);
  assert.equal(raw.prepare('SELECT phone FROM bars').all().filter(r => r.phone).length, 0);
});

test('conflicts: two claimants on one venue show up together, only one can hold it, revoke frees it', async () => {
  const { raw, env } = setup('on');
  await post(env, '/api/claim', claimBody(raw, 'moved-tap'));
  await post(env, '/api/claim', claimBody(raw, 'moved-tap', { email: 'rival@gmail.com', contact_name: 'Rae Rival' }));
  assert.match(await (await get(env, '/admin/claims', await admin(env))).text(), /Conflict\./);
  const ok = await adminPost(env, '/admin/claim/1', { do: 'approve', method: 'page', note: 'About page lists Pat' });
  assert.ok(keyFrom(await ok.text()));
  const second = await adminPost(env, '/admin/claim/2', { do: 'approve', method: 'page', note: 'also?' });
  assert.match(second.headers.get('location'), /already%20holds/);
  assert.equal(raw.prepare('SELECT status FROM claims WHERE id = 2').get().status, 'pending');
  await adminPost(env, '/admin/claim/1', { do: 'revoke', note: 'dispute' });
  const retry = await adminPost(env, '/admin/claim/2', { do: 'approve', method: 'callback', note: 'called, Rae confirmed' });
  assert.ok(keyFrom(await retry.text()));
});

test('rejected and revoked claims lose contact details after retention; live owners keep theirs', async () => {
  const { raw, env } = setup('on');
  await post(env, '/api/claim', claimBody(raw, 'moved-tap'));
  await adminPost(env, '/admin/claim/1', { do: 'reject', note: 'no' });
  await approve(raw, env, 'night-owl');
  await adminPost(env, '/admin/claims/purge', {});
  assert.equal(raw.prepare('SELECT email FROM claims WHERE id = 1').get().email, 'pat@moved-tap.example.com', 'too fresh');
  raw.exec("UPDATE claims SET resolved_at = datetime('now', '-91 day')");
  await adminPost(env, '/admin/claims/purge', {});
  const r = raw.prepare('SELECT * FROM claims ORDER BY id').all();
  assert.equal(r[0].email, null); assert.equal(r[0].contact_name, null); assert.ok(r[0].purged_at);
  assert.equal(r[0].status, 'rejected', 'row and status stay for the audit');
  assert.ok(r[1].email, 'approved owner kept');
});

test('proposal parsing validates and drops no-ops; claim parsing normalizes', () => {
  const bar = { phone: '+16125550100', instagram: 'tap', notes: 'hi', hh: [] };
  assert.deepEqual(parseProposal(body({ phone: '(612) 555-0100' }), bar).errors, ['Nothing to change.']);
  assert.ok(parseProposal(body({ phone: '12' }), bar).errors.length);
  assert.deepEqual(parseProposal(body({ instagram: '@newtap' }), bar).changes, { instagram: 'newtap' });
  assert.equal(parseProposal(body({ instagram: 'bad handle!' }), bar).errors.length, 1);
  assert.deepEqual(Object.keys(parseProposal(body({ verified: '1', last_verified: '2026-12-01', deal_source: 'https://x.test/menu', website: 'https://evil.test', phone: '612-555-0111' }), bar).changes), ['phone'],
    'only whitelisted fields; deal check fields cannot be proposed');
  const { value } = parseClaim(body({ contact_name: ' Pat ', role: 'owner', email: ' PAT@X.COM ', phone: '612 555 0100', consent: '1', evidence_note: 'long enough note' }), { id: 1, website: 'https://x.com' });
  assert.equal(value.email, 'pat@x.com'); assert.equal(value.phone, '+16125550100'); assert.equal(value.email_host_match, 1);
});

test.after(() => { globalThis.fetch = origFetch; });
