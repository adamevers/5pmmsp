// MSP-25: the contact address on /bot and at the end of the privacy page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEnv, get } from '../scripts/crawl.js';
import { CONTACT_EMAIL } from '../src/pages.js';

const LINK = '<a href="mailto:hi@5pmmsp.com">hi@5pmmsp.com</a>';
const main = html => /<main>([^]*)<\/main>/.exec(html)[1];
const count = (s, sub) => s.split(sub).length - 1;
const page = async path => main(await (await get(buildEnv(), path)).text());

test('the address is hi@5pmmsp.com and is typed once in the source', () => {
  assert.equal(CONTACT_EMAIL, 'hi@5pmmsp.com');
  for (const f of ['pages.js', 'lib/html.js', 'worker.js']) {
    const src = readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
    assert.equal(count(src, 'hi@5pmmsp.com'), f === 'pages.js' ? 1 : 0, f);
  }
});

test('/bot offers the address under "How to stop it", after the robots.txt block and its sentence', async () => {
  const body = await page('/bot');
  assert.match(body, new RegExp(
    '<h2>How to stop it</h2>[^]*</code></pre>\\s*<p>Your listing stays up, marked as not recently checked\\.</p>\\s*'
    + `<p>Or write to ${LINK} and we will stop reading your site\\.</p>\\s*<h2>If your listing is wrong</h2>`));
});

test('/bot offers the address under "If your listing is wrong"', async () => {
  const body = await page('/bot');
  assert.match(body, new RegExp(
    `<h2>If your listing is wrong</h2>\\s*<p>[^<]*before we touch a listing\\. You can also write to ${LINK}\\.</p>\\s*</div>`));
  assert.equal(count(body, 'mailto:'), 2);
});

test('the privacy page closes with "Questions:" and the address', async () => {
  const body = await page('/privacy');
  assert.match(body, new RegExp(`<p>Questions: ${LINK}</p>\\s*</div>\\s*$`));
  assert.equal(count(body, 'mailto:'), 1);
});

test('the footer has no contact item and no other page shows the address', async () => {
  const env = buildEnv();
  for (const path of ['/', '/submit', '/neighborhoods']) {
    const html = await (await get(env, path)).text();
    assert.doesNotMatch(html, /mailto:|hi@5pmmsp\.com/, path);
  }
  const bot = await (await get(env, '/bot')).text();
  assert.doesNotMatch(/<footer>[^]*<\/footer>/.exec(bot)[0], /mailto:/);
});

test('the new copy has no em or en dash', async () => {
  for (const path of ['/bot', '/privacy']) {
    const body = await page(path);
    for (const m of body.matchAll(/<p>[^]*?<\/p>/g)) if (m[0].includes('mailto:')) assert.doesNotMatch(m[0], /[—–]/);
  }
});
