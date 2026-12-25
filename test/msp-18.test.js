// MSP-18 weekly digest. Synthetic recipients and venues only: in-memory DB, no network, no mail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, d1 } from './fixtures/venue-checks.js';
import { chicagoDate, weekOf, cleanHoods, selectWeek, renderDigest, runDigest, digestToken, confirmToken, renderConfirmation, POSTAL_PLACEHOLDER } from '../src/lib/digest.js';
import worker from '../src/worker.js';

const outbound = [];
const postmark = []; // Postmark API calls, answered locally; nothing leaves the process
let postmarkStatus = 200;
globalThis.fetch = async (u, init) => {
  if (String(u) === 'https://api.postmarkapp.com/email') {
    postmark.push({ headers: init.headers, body: JSON.parse(init.body) });
    return new Response('{}', { status: postmarkStatus });
  }
  outbound.push(String(u)); throw new Error('no network in tests');
};
const LIVE = { DIGEST_SEND: 'on', DIGEST_POSTAL_ADDRESS: '1 Test St, Minneapolis MN', POSTMARK_TOKEN: 'test-token' };
const confirmUrl = m => /(\/digest\/confirm\/[^\s"]+)/.exec(m.body.TextBody)[1];

const ASOF = '2026-12-28'; // a Monday
const WK = weekOf(ASOF);
const ago = n => new Date(Date.parse(ASOF) - n * 86400000).toISOString().slice(0, 10);
const ASSETS = { fetch: async () => new Response('', { status: 404 }) };

// slug, hood, extra
const BARS = [
  ['ne-taps', 'nordeast', { deals: '$5 taps, no coupons', mask: 31 }],
  ['ne-stale', 'nordeast', { checked: ago(120) }],
  ['ne-lapses', 'nordeast', { checked: ago(88) }],          // current today, stale by Sunday
  ['ne-closed', 'nordeast', { closed: 1 }],
  ['ne-bare', 'nordeast', { noHH: true }],
  ['ne-unverified', 'nordeast', { verified: 0 }],
  ['up-wells', 'uptown', { deals: '$4 wells <b>& "rail"</b>', mask: 96 }], // Sat–Sun
  ['up-aged', 'uptown', { checked: ago(10), mask: 3 }],
];

function setup(flags = {}, { bars = BARS } = {}) {
  const raw = makeDb();
  for (const [slug, hood, o = {}] of bars) {
    const { lastInsertRowid } = raw.prepare(`INSERT INTO bars
      (slug,name,city,neighborhood,lat,lng,website,verified,last_verified,deal_source,closed)
      VALUES (?,?,'minneapolis',?,45,-93,?,?,?,?,?)`).run(slug, `${slug} Tap`, hood, `https://${slug}.example.com`,
      o.verified ?? 1, o.checked ?? ago(5), `https://${slug}.example.com/happy-hour`, o.closed ?? 0);
    if (!o.noHH) raw.prepare('INSERT INTO happy_hours (bar_id,dow_mask,start_min,end_min,deals) VALUES (?,?,?,?,?)')
      .run(lastInsertRowid, o.mask ?? 31, 900, 1080, o.deals ?? '$5 taps');
  }
  return { raw, env: { DB: d1(raw), WEEKLY_DIGEST: 'on', TURNSTILE_SITEKEY: 'k', ASSETS, ...flags } };
}
const form = (...pairs) => { const f = new URLSearchParams(); for (const [k, v] of pairs) f.append(k, v); return f; };
const post = (env, path, body, init = {}) => worker.fetch(new Request(`https://5pmmsp.com${path}`,
  { method: 'POST', body, redirect: 'manual', headers: { 'cf-connecting-ip': '203.0.113.7' }, ...init }), env, {});
const get = (env, path) => worker.fetch(new Request(`https://5pmmsp.com${path}`), env, {});
const signup = (env, email, hoods = ['nordeast'], optin = true, extra = []) => post(env, '/api/digest',
  form(['email', email], ...hoods.map(h => ['hood', h]), ...(optin ? [['optin', '1']] : []), ...extra));
const n = (raw, sql, ...a) => raw.prepare(sql).get(...a).n;
const rows = raw => raw.prepare('SELECT * FROM digest_subscribers ORDER BY id').all();
async function activate(env, raw, email, hoods) {
  raw.prepare("INSERT INTO digest_subscribers (email, hoods, status, confirmed_at) VALUES (?,?, 'active', datetime('now'))").run(email, hoods.join(','));
  return raw.prepare('SELECT id FROM digest_subscribers WHERE email = ?').get(email).id;
}

test('off by default: no page, no endpoint, no footer link', async () => {
  const { env } = setup({ WEEKLY_DIGEST: undefined });
  assert.equal((await get(env, '/digest')).status, 404);
  assert.equal((await signup(env, 'a@example.com')).status, 404);
  assert.equal((await get(env, '/digest/1.' + 'a'.repeat(32))).status, 404);
  const home = await (await get(env, '/privacy')).text();
  assert.ok(!home.includes('href="/digest"') && !home.includes('weekly digest is a separate list'));
});

test('on: signup page asks for an unticked, required opt-in and areas; footer links to it', async () => {
  const { env } = setup();
  const res = await get(env, '/digest');
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /name="optin"[^>]*required/);
  assert.ok(!/name="optin"[^>]*checked/.test(html));
  assert.match(html, /name="hood" value="nordeast"/);
  assert.match(html, /name="hood" value="lowertown"/);
  assert.match(html, /noindex/);
  assert.ok(!html.includes('a.adamevers.dev'), 'no tracker on the signup page');
  assert.match(await (await get(env, '/privacy')).text(), /href="\/digest">WEEKLY DIGEST/);
  assert.match(await (await get(env, '/privacy')).text(), /separate list from the occasional news list/);
});

test('opt-in boundaries: nothing is stored without a tick, an area and a real address', async () => {
  const { raw, env } = setup();
  assert.equal((await signup(env, 'a@example.com', ['nordeast'], false)).status, 400);
  assert.equal((await signup(env, 'a@example.com', [])).status, 400);
  assert.equal((await signup(env, 'a@example.com', ['nowhere', '<script>'])).status, 400);
  assert.equal((await signup(env, 'a@example.com', Object.keys(Object.fromEntries(
    ['nordeast', 'uptown', 'dinkytown', 'seward', 'kingfield', 'longfellow', 'lowertown'].map(k => [k, 1]))))).status, 400);
  assert.equal((await signup(env, 'not-an-email')).status, 400);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM digest_subscribers'), 0);
  const bot = await signup(env, 'bot@example.com', ['nordeast'], true, [['website2', 'x']]);
  assert.equal(bot.status, 302); // honeypot looks like success
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM digest_subscribers'), 0);
  const ok = await signup(env, 'Pat@Example.com', ['uptown', 'nordeast', 'bogus']);
  assert.equal(ok.headers.get('location'), '/digest?ok=1');
  const [row] = rows(raw);
  assert.deepEqual([row.email, row.status, row.hoods], ['pat@example.com', 'pending', 'nordeast,uptown']);
  assert.equal(row.confirmed_at, null);
});

test('the occasional list and the digest list stay separate', async () => {
  const { raw, env } = setup();
  await signup(env, 'pat@example.com');
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM subscribers'), 0);
  assert.equal((await post(env, '/api/subscribe', form(['email', 'lee@example.com']))).status, 302);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM subscribers'), 1);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM digest_subscribers'), 1);
  assert.equal(n(raw, "SELECT COUNT(*) n FROM digest_subscribers WHERE email = 'lee@example.com'"), 0);
});

test('duplicates and suppressed addresses look like success and change nothing', async () => {
  const { raw, env } = setup();
  await signup(env, 'pat@example.com', ['nordeast']);
  const again = await signup(env, 'PAT@example.com', ['uptown']);
  assert.equal(again.headers.get('location'), '/digest?ok=1');
  assert.deepEqual(rows(raw).map(r => [r.email, r.hoods]), [['pat@example.com', 'nordeast']]);
  raw.prepare("INSERT INTO digest_suppressions (email, reason) VALUES ('bounced@example.com', 'bounce')").run();
  const sup = await signup(env, 'Bounced@Example.com');
  assert.equal(sup.headers.get('location'), '/digest?ok=1');
  assert.equal(n(raw, "SELECT COUNT(*) n FROM digest_subscribers WHERE email = 'bounced@example.com'"), 0);
});

test('signup is rate limited per source without revealing it', async () => {
  const { raw, env } = setup();
  for (let i = 0; i < 8; i++) assert.equal((await signup(env, `p${i}@example.com`)).headers.get('location'), '/digest?ok=1');
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM digest_subscribers'), 5);
});

test('confirm link, change areas, unsubscribe, one-click unsubscribe, then re-opt-in', async () => {
  const { raw, env } = setup();
  await signup(env, 'pat@example.com');
  const token = await digestToken(env, 1);
  assert.match(await (await get(env, `/digest/${token}`)).text(), /Not confirmed yet/);
  assert.ok(!(await (await get(env, `/digest/${token}`)).text()).includes('a.adamevers.dev'));
  assert.equal((await get(env, `/digest/1.${'0'.repeat(32)}`)).status, 404); // forged
  assert.equal((await get(env, `/digest/2.${token.split('.')[1]}`)).status, 404); // other id
  await post(env, `/digest/${token}`, form(['do', 'confirm'], ['hood', 'uptown']));
  assert.equal(rows(raw)[0].status, 'pending', 'the manage page cannot confirm; only the emailed link can');
  const c = `/digest/confirm/${await confirmToken(env, 1)}`;
  assert.equal((await post(env, c, form(['do', 'confirm']))).status, 200);
  assert.equal(rows(raw)[0].status, 'pending', 'confirm needs an area');
  await post(env, c, form(['do', 'confirm'], ['hood', 'uptown'], ['hood', 'seward']));
  assert.deepEqual([rows(raw)[0].status, rows(raw)[0].hoods], ['active', 'uptown,seward']);
  await post(env, `/digest/${token}`, form(['do', 'save'], ['hood', 'nordeast']));
  assert.equal(rows(raw)[0].hoods, 'nordeast');
  await post(env, `/digest/${token}`, form(['do', 'unsubscribe']));
  assert.equal(rows(raw)[0].status, 'unsubscribed');
  await post(env, c, form(['do', 'confirm'], ['hood', 'uptown'])); // can't revive by the old link
  assert.equal(rows(raw)[0].status, 'unsubscribed');
  assert.match(await (await get(env, c)).text(), /Signup cancelled/);
  assert.match(await (await get(env, `/digest/${token}`)).text(), /unsubscribed/);
  await signup(env, 'pat@example.com', ['uptown']);
  assert.deepEqual([rows(raw)[0].status, rows(raw)[0].hoods], ['pending', 'uptown']);
  const one = await post(env, `/digest/${token}`, form(['List-Unsubscribe', 'One-Click']));
  assert.equal(one.status, 200);
  assert.equal(rows(raw)[0].status, 'unsubscribed');
});

test('double opt-in: signup emails one confirm link; opening it changes nothing until the button', async () => {
  const { raw, env } = setup(LIVE);
  postmark.length = 0;
  await signup(env, 'pat@example.com', ['nordeast', 'uptown']);
  assert.equal(postmark.length, 1);
  const m = postmark[0];
  assert.equal(m.headers['x-postmark-server-token'], 'test-token');
  assert.deepEqual([m.body.To, m.body.From, m.body.MessageStream, m.body.TrackOpens, m.body.TrackLinks],
    ['pat@example.com', '5PM MSP <digest@5pmmsp.com>', 'outbound', false, 'None']);
  assert.match(m.body.Subject, /Confirm your 5PM MSP weekly digest/);
  for (const part of [m.body.TextBody, m.body.HtmlBody]) {
    assert.match(part, /Nordeast \+ Uptown/);
    assert.match(part, /72 hours/);
    assert.match(part, /ignore this email/);
    assert.match(part, /1 Test St, Minneapolis MN/);
  }
  const path = confirmUrl(m).replace('https://5pmmsp.com', '');
  const page = await get(env, path);
  assert.match(await page.text(), /name="do" value="confirm"/);
  assert.equal(rows(raw)[0].status, 'pending', 'a GET (mail scanner) cannot confirm');
  assert.ok(!(await (await get(env, path)).text()).includes('a.adamevers.dev'), 'no tracker');
  await post(env, path, form(['do', 'confirm'], ['hood', 'nordeast'], ['hood', 'uptown']));
  assert.deepEqual([rows(raw)[0].status, !!rows(raw)[0].confirmed_at], ['active', true]);
  const again = await (await get(env, path)).text(); // already-confirmed state
  assert.match(again, /Already confirmed/);
  assert.match(again, /href="\/digest\/1\.[0-9a-f]{32}"/);
  await post(env, path, form(['do', 'confirm'], ['hood', 'seward']));
  assert.equal(rows(raw)[0].hoods, 'nordeast,uptown', 'a second confirm changes nothing');
  assert.equal(postmark.length, 1);
});

test('confirm links expire; an expired link can ask for a new one, throttled', async () => {
  const { raw, env } = setup(LIVE);
  postmark.length = 0;
  await signup(env, 'pat@example.com');
  const old = `/digest/confirm/${await confirmToken(env, 1, Date.now() - 73 * 3600e3)}`;
  const page = await (await get(env, old)).text();
  assert.match(page, /This link has expired/);
  assert.match(page, /name="do" value="resend"/);
  await post(env, old, form(['do', 'confirm'], ['hood', 'nordeast']));
  assert.equal(rows(raw)[0].status, 'pending', 'expired link cannot confirm');
  await post(env, old, form(['do', 'resend']));
  assert.equal(postmark.length, 1, 'resend inside the throttle window sends nothing new');
  raw.prepare("UPDATE digest_subscribers SET confirm_sent_at = datetime('now','-11 minutes')").run();
  await post(env, old, form(['do', 'resend']));
  assert.equal(postmark.length, 2);
  await post(env, confirmUrl(postmark[1]).replace('https://5pmmsp.com', ''), form(['do', 'confirm'], ['hood', 'nordeast']));
  assert.equal(rows(raw)[0].status, 'active');
  // tampering with the expiry or id breaks the signature
  const [id, exp, sig] = (await confirmToken(env, 1)).split('.');
  assert.equal((await get(env, `/digest/confirm/${id}.${+exp + 999999}.${sig}`)).status, 404);
  assert.equal((await get(env, `/digest/confirm/2.${exp}.${sig}`)).status, 404);
  assert.equal((await get(env, `/digest/confirm/${await digestToken(env, 1)}`)).status, 404, 'manage token is not a confirm token');
});

test('signing up again while pending resends once; active, suppressed and unsubscribed-then-reopened behave', async () => {
  const { raw, env } = setup(LIVE);
  postmark.length = 0;
  await signup(env, 'pat@example.com');
  await signup(env, 'PAT@example.com');
  assert.equal(postmark.length, 1, 'duplicate within the throttle window');
  raw.prepare("UPDATE digest_subscribers SET confirm_sent_at = datetime('now','-11 minutes')").run();
  await signup(env, 'pat@example.com');
  assert.equal(postmark.length, 2);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM digest_subscribers'), 1);
  await activate(env, raw, 'on@example.com', ['nordeast']);
  await signup(env, 'on@example.com');
  raw.prepare("INSERT INTO digest_suppressions (email, reason) VALUES ('bounced@example.com', 'bounce')").run();
  await signup(env, 'bounced@example.com');
  assert.equal(postmark.length, 2, 'active and suppressed addresses get no mail');
  raw.prepare("UPDATE digest_subscribers SET status='unsubscribed' WHERE email='pat@example.com'").run();
  await post(env, '/api/digest', form(['email', 'pat@example.com'], ['hood', 'seward'], ['optin', '1']), { headers: { 'cf-connecting-ip': '203.0.113.99' } });
  assert.equal(postmark.length, 3, 're-opt-in sends a fresh confirm');
});

test('confirmation mail is send-disabled by default and refuses without postal address or sender', async () => {
  postmark.length = 0;
  for (const flags of [{ POSTMARK_TOKEN: 't' }, { POSTMARK_TOKEN: 't', DIGEST_SEND: 'dry', DIGEST_POSTAL_ADDRESS: '1 Test St' },
    { ...LIVE, DIGEST_POSTAL_ADDRESS: '  ' }, { ...LIVE, POSTMARK_TOKEN: undefined }]) {
    const { raw, env } = setup(flags);
    assert.equal((await signup(env, 'pat@example.com')).headers.get('location'), '/digest?ok=1');
    assert.equal(rows(raw)[0].status, 'pending');
    assert.equal(rows(raw)[0].confirm_sent_at, null, 'no claim without a send');
  }
  assert.equal(postmark.length, 0);
});

test('a failed confirm send releases the throttle so the next try goes out', async () => {
  const { raw, env } = setup(LIVE);
  postmark.length = 0;
  postmarkStatus = 500;
  try { await signup(env, 'pat@example.com'); } finally { postmarkStatus = 200; }
  assert.equal(rows(raw)[0].confirm_sent_at, null);
  await signup(env, 'pat@example.com');
  assert.equal(postmark.length, 2);
  assert.ok(rows(raw)[0].confirm_sent_at);
});

test('the postal address comes from config: placeholder in previews, a real one when set, never hard-coded', async () => {
  const { raw, env } = setup({ DIGEST_SEND: 'dry' });
  await activate(env, raw, 'ok@example.com', ['nordeast']);
  const dry = await runDigest({ env, asOf: ASOF });
  assert.equal(dry.postalMissing, true);
  assert.ok(dry.messages[0].text.includes(POSTAL_PLACEHOLDER) && dry.messages[0].html.includes('POSTAL ADDRESS MISSING'));
  const set = await runDigest({ env: { ...env, DIGEST_POSTAL_ADDRESS: '9 Fake Ave' }, asOf: ASOF });
  assert.ok(set.messages[0].text.includes('9 Fake Ave') && !set.messages[0].text.includes('MISSING'));
  assert.match(renderConfirmation({ url: 'u', hoods: ['nordeast'], postal: POSTAL_PLACEHOLDER }).text, /MISSING/);
});

test('digest sending through the Postmark adapter: broadcast stream, no tracking, one per week', async () => {
  const { raw, env } = setup(LIVE);
  await activate(env, raw, 'a@example.com', ['nordeast']);
  postmark.length = 0;
  const { postmarkSender } = await import('../src/lib/postmark.js');
  const send = postmarkSender(env);
  const r = await runDigest({ env, asOf: ASOF, send });
  assert.equal(r.sent, 1);
  const b = postmark[0].body;
  assert.deepEqual([b.To, b.MessageStream, b.TrackOpens, b.TrackLinks], ['a@example.com', 'broadcast', false, 'None']);
  assert.ok(b.Headers.some(h => h.Name === 'List-Unsubscribe-Post'));
  assert.ok(b.TextBody.includes('1 Test St, Minneapolis MN'));
  await runDigest({ env, asOf: '2026-12-30', send });
  assert.equal(postmark.length, 1);
  assert.equal(postmarkSender({}), null, 'no token, no sender');
  const off = await runDigest({ env: { ...env, POSTMARK_TOKEN: undefined }, asOf: '2027-01-04', send: postmarkSender({}) });
  assert.match(off.skipped, /no sender/);
});

test('Chicago weeks: Sunday night Chicago is still the old week', () => {
  assert.equal(chicagoDate(new Date('2026-12-28T04:30:00Z')), '2026-12-27'); // Mon UTC, Sun 10:30pm CST
  assert.equal(weekOf('2026-12-27').week, '2026-12-21');
  assert.equal(chicagoDate(new Date('2026-12-28T12:30:00Z')), '2026-12-28');
  assert.deepEqual([WK.week, WK.end], ['2026-12-28', '2027-01-03']);
  assert.equal(chicagoDate(new Date('2026-07-06T04:30:00Z')), '2026-07-05'); // CDT
  assert.deepEqual(cleanHoods(['uptown', 'x', 'nordeast', 'uptown']), ['nordeast', 'uptown']);
});

async function bars(env) { const { allBarsWithHH } = await import('../src/lib/data.js'); return allBarsWithHH(env.DB); }

test('only fresh, confirmed, open deals for the week make it in', async () => {
  const { env } = setup();
  const pick = selectWeek(await bars(env), ['nordeast', 'uptown'], ASOF, WK);
  const [ne, up] = pick.sections;
  assert.deepEqual(ne.bars.map(b => b.slug), ['ne-taps']);
  assert.deepEqual(up.bars.map(b => b.slug).sort(), ['up-aged', 'up-wells']);
  assert.equal(pick.excluded.stale, 4); // stale, lapses-by-Sunday, unverified (closed is dropped earlier)
});

test('a deal check that lapses before Sunday, and one with no windows, are left out', async () => {
  const { env } = setup();
  const all = await bars(env);
  assert.equal(selectWeek(all, ['nordeast'], ASOF, WK).sections[0].bars.some(b => b.slug === 'ne-lapses'), false);
  // Still fine for a week that ends before the lapse.
  const early = selectWeek(all, ['nordeast'], ago(7), weekOf(ago(7)));
  assert.ok(early.sections[0].bars.some(b => b.slug === 'ne-lapses'));
  assert.ok(!selectWeek(all, ['nordeast'], ASOF, WK).sections[0].bars.some(b => b.slug === 'ne-bare'));
});

test('dates cover the right days and drop days already past', async () => {
  const { env } = setup();
  const all = await bars(env);
  const wells = selectWeek(all, ['uptown'], ASOF, WK).sections[0].bars.find(b => b.slug === 'up-wells');
  assert.deepEqual(wells.windows[0].dates, ['2027-01-02', '2027-01-03']);
  const midweek = selectWeek(all, ['nordeast'], '2026-12-30', WK).sections[0].bars[0];
  assert.deepEqual(midweek.windows[0].dates, ['2026-12-30', '2026-12-31', '2027-01-01']);
  // Sunday-only windows exist on the last day only.
  assert.deepEqual(selectWeek(all, ['nordeast'], '2027-01-03', WK).sections[0].bars, []);
});

test('rendering: details, links, dates, restrictions, escaping, unsubscribe path', async () => {
  const { env } = setup();
  const pick = selectWeek(await bars(env), ['nordeast', 'uptown'], ASOF, WK);
  const msg = renderDigest({ wk: WK, sections: pick.sections, token: '7.abc', postal: '1 Test St, Minneapolis MN' });
  assert.match(msg.subject, /Nordeast \+ Uptown \(Dec 28 – Jan 3\)/);
  for (const part of [msg.html, msg.text]) {
    assert.match(part, /\$5 taps, no coupons/);
    assert.match(part, /Mon–Fri/);
    assert.match(part, /3[–-]6 PM/);
    assert.match(part, /Mon Dec 28/);
    assert.match(part, /https:\/\/5pmmsp\.com\/bar\/ne-taps\?utm_source=digest/);
    assert.match(part, /https:\/\/ne-taps\.example\.com\/happy-hour/);
    assert.match(part, new RegExp(`Last checked:? ${ago(5)}`));
    assert.match(part, /https:\/\/5pmmsp\.com\/digest\/7\.abc/);
    assert.match(part, /1 Test St/);
    assert.match(part, /21\+/);
  }
  assert.match(msg.html, /name="viewport"/);
  assert.match(msg.html, /max-width:600px/);
  assert.ok(msg.html.includes('$4 wells &lt;b&gt;&amp; &quot;rail&quot;&lt;/b&gt;'), 'deal text is escaped');
  assert.ok(!/<script|<img/i.test(msg.html), 'no scripts or tracking pixels');
  assert.equal(msg.headers['List-Unsubscribe'], '<https://5pmmsp.com/digest/7.abc>');
  assert.deepEqual(renderDigest({ wk: WK, sections: pick.sections, token: '7.abc', postal: '1 Test St, Minneapolis MN' }), msg);
});

test('two recipients in different neighborhoods get only their own area', async () => {
  const { raw, env } = setup({ DIGEST_SEND: 'dry' });
  await activate(env, raw, 'ne@example.com', ['nordeast']);
  await activate(env, raw, 'up@example.com', ['uptown']);
  const run = await runDigest({ env, asOf: ASOF });
  assert.equal(run.messages.length, 2);
  const [ne, up] = run.messages;
  assert.ok(ne.text.includes('ne-taps Tap') && !ne.text.includes('up-wells'));
  assert.ok(up.text.includes('up-wells Tap') && !up.text.includes('ne-taps'));
  assert.notEqual(ne.headers['List-Unsubscribe'], up.headers['List-Unsubscribe']);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM digest_sends'), 0, 'dry run writes nothing');
});

test('dry run skips pending, unsubscribed and suppressed people, and empty weeks', async () => {
  const { raw, env } = setup({ DIGEST_SEND: 'dry' });
  await activate(env, raw, 'ok@example.com', ['nordeast']);
  raw.prepare("INSERT INTO digest_subscribers (email, hoods) VALUES ('pending@example.com','nordeast')").run();
  raw.prepare("INSERT INTO digest_subscribers (email, hoods, status) VALUES ('gone@example.com','nordeast','unsubscribed')").run();
  await activate(env, raw, 'bounced@example.com', ['nordeast']);
  raw.prepare("INSERT INTO digest_suppressions (email, reason) VALUES ('BOUNCED@example.com','bounce')").run();
  await activate(env, raw, 'quiet@example.com', ['seward']); // nothing on file there
  const run = await runDigest({ env, asOf: ASOF });
  assert.deepEqual(run.messages.map(m => m.to), ['ok@example.com']);
  assert.equal(run.empty, 1);
  const quiet = await runDigest({ env, asOf: '2027-06-01' }); // every check has aged out
  assert.deepEqual([quiet.messages.length, quiet.empty], [0, 2]);
});

test('sending is off by default and refuses without a sender and postal address', async () => {
  const { raw, env } = setup();
  await activate(env, raw, 'ok@example.com', ['nordeast']);
  assert.match((await runDigest({ env, asOf: ASOF })).skipped, /off/);
  const on = { ...env, DIGEST_SEND: 'on' };
  assert.match((await runDigest({ env: on, asOf: ASOF })).skipped, /no sender/);
  assert.match((await runDigest({ env: on, asOf: ASOF, send: async () => { throw Error('sent'); } })).skipped, /DIGEST_POSTAL_ADDRESS/);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM digest_sends'), 0);
});

test('real mode is idempotent per week, retries one failure, resumes next week', async () => {
  const { raw, env } = setup({ DIGEST_SEND: 'on', DIGEST_POSTAL_ADDRESS: '1 Test St' });
  await activate(env, raw, 'a@example.com', ['nordeast']);
  await activate(env, raw, 'b@example.com', ['nordeast']);
  const sent = [];
  let fail = 'b@example.com';
  const send = async m => { if (m.to === fail) throw Error('smtp down'); sent.push(m.to); };
  let r = await runDigest({ env, asOf: ASOF, send });
  assert.deepEqual([r.sent, r.failed], [1, 1]);
  fail = null;
  r = await runDigest({ env, asOf: '2026-12-29', send }); // same Chicago week, later day
  assert.deepEqual([r.sent, r.already], [1, 1]);
  r = await runDigest({ env, asOf: ASOF, send });
  assert.deepEqual([r.sent, r.already], [0, 2]);
  assert.deepEqual(sent.sort(), ['a@example.com', 'b@example.com']);
  const next = await runDigest({ env, asOf: '2027-01-04', send }); // a new week gets a new key
  assert.equal(next.week, '2027-01-04');
});

test('overlapping runs cannot double send', async () => {
  const { raw, env } = setup({ DIGEST_SEND: 'on', DIGEST_POSTAL_ADDRESS: '1 Test St' });
  await activate(env, raw, 'a@example.com', ['nordeast']);
  const sent = [];
  const send = async m => { await new Promise(r => setTimeout(r, 5)); sent.push(m.to); };
  await Promise.all([runDigest({ env, asOf: ASOF, send }), runDigest({ env, asOf: ASOF, send })]);
  assert.equal(sent.length, 1);
});

test('unsubscribing between runs stops the next email', async () => {
  const { raw, env } = setup({ DIGEST_SEND: 'on', DIGEST_POSTAL_ADDRESS: '1 Test St' });
  const id = await activate(env, raw, 'a@example.com', ['nordeast']);
  const sent = [];
  await post(env, `/digest/${await digestToken(env, id)}`, form(['do', 'unsubscribe']));
  await runDigest({ env, asOf: ASOF, send: async m => sent.push(m) });
  assert.deepEqual(sent, []);
});

test('nothing in this feature touches the network', () => assert.deepEqual(outbound, []));
