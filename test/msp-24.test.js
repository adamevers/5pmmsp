// MSP-24: /bot explains the listing checker and how a bar can stop it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEnv, get, probe } from '../scripts/crawl.js';

const main = html => /<main>([^]*)<\/main>/.exec(html)[1];
const text = html => html.replace(/<[^>]*>/g, ' ').replaceAll('&#39;', "'").replace(/\s+/g, ' ').trim();

test('/bot returns 200 in the site layout, with the title, one h1 and noindex', async () => {
  const res = await get(buildEnv(), '/bot');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<title>About our checker \| 5PM MSP<\/title>/);
  assert.match(html, /<meta name="robots" content="noindex,follow">/);
  const p = probe(html);
  assert.deepEqual(p.h1, ['About our checker']);
  assert.match(html, /<header>[^]*class="wordmark"[^]*<\/header>/);
  assert.match(html, /<footer>[^]*href="\/privacy">PRIVACY<\/a>[^]*<\/footer>/);
});

test('/bot is not in the sitemap and the footer does not link to it', async () => {
  const env = buildEnv();
  const sm = await (await get(env, '/sitemap.xml')).text();
  assert.doesNotMatch(sm, /\/bot</);
  assert.match(sm, /\/privacy</);
  const home = await (await get(env, '/')).text();
  assert.doesNotMatch(/<footer>[^]*<\/footer>/.exec(home)[0], /href="\/bot"/);
});

test('/bot shows the two robots.txt lines exactly, in one code block', async () => {
  const html = await (await get(buildEnv(), '/bot')).text();
  assert.match(html, /<pre><code>User-agent: 5pmmsp-recheck\nDisallow: \/<\/code><\/pre>/);
  const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.prose pre\{[^}]*user-select:all/);
  assert.match(css, /\.prose pre\{[^}]*overflow-x:auto/);
});

test('the privacy page links to /bot near its end', async () => {
  const html = await (await get(buildEnv(), '/privacy')).text();
  // MSP-25 added one contact line after it.
  assert.match(html, /<p>How we check listings: <a href="\/bot">about our checker<\/a>\.<\/p>\s*<p>[^\n]*<\/p>\s*<\/div>\s*<\/main>/);
});

test('/bot copy: the issue wording, no em dash, no new scripts', async () => {
  const html = await (await get(buildEnv(), '/bot')).text();
  const body = main(html), words = text(body);
  for (const s of [
    'What it is', 'How it behaves', 'How to stop it', 'If your listing is wrong',
    '5PM MSP is a free guide to happy hours in Minneapolis, St. Paul and nearby cities.',
    'In your logs it appears as 5pmmsp-recheck .',
    "It reads only the bar's own website, and only public pages.",
    'It follows your robots.txt.',
    'It reads at most five pages on a visit, one at a time, about a second apart.',
    'It comes back about every two weeks.',
    'It does not run scripts, fill in forms, log in, or collect anything about your visitors.',
    'If your site tells it to stop or slow down, it stops for the day.',
    'Add these two lines to your robots.txt and it will not read your site again:',
    'Your listing stays up, marked as not recently checked.',
    "Open your bar's page on 5PM MSP and tap the flag to report a change. We review every report before we touch a listing.",
  ]) assert.ok(words.includes(s), s);
  assert.doesNotMatch(body + /<title>[^]*?<meta name="description"[^>]*>/.exec(html)[0], /[—–]/);
  // The only contact detail is the MSP-25 address.
  assert.doesNotMatch(body.replaceAll('hi@5pmmsp.com', ''), /@|<script|<img|<iframe|https?:\/\//);
  // Same scripts as the privacy page: the shared counter only, no app.js.
  const scripts = h => [...h.matchAll(/<script[^>]*src="([^"]*)"/g)].map(m => m[1]);
  assert.deepEqual(scripts(html), scripts(await (await get(buildEnv(), '/privacy')).text()));
  assert.doesNotMatch(html, /app\.js/);
});

test('the two lines on the page stop the in-repo fetcher', async () => {
  const { robotsAllows } = await import('../src/lib/venuefetch.js');
  const lines = /<pre><code>([^<]*)<\/code><\/pre>/.exec(await (await get(buildEnv(), '/bot')).text())[1];
  assert.equal(robotsAllows(lines, '/'), false);
  assert.equal(robotsAllows(lines, '/happy-hour'), false);
});
