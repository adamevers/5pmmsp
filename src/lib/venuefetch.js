// Outbound fetches for venue checks. Only the venue's own site, https, no
// redirects off-host, robots.txt honored, small and time-boxed.
import { webUrl } from './verification.js';

export const UA = '5pmmsp-venue-check/1.0 (+https://5pmmsp.com/privacy)';
export const LIMITS = { timeoutMs: 8000, maxBytes: 512 * 1024, redirects: 3 };

const bare = url => url.hostname.replace(/^www\./, '').toLowerCase();
const privateHost = h => /^[\d.]+$/.test(h) || h.includes(':') || h.includes('[') ||
  /(^|\.)(localhost|local|internal|lan|home|corp|test|invalid|example)$/.test(h);

/** The URL to fetch, or null when it is not the venue's own public https site. */
export function safeUrl(value, barWebsite) {
  const url = webUrl(value), site = webUrl(barWebsite);
  if (!url || !site || url.protocol !== 'https:' || privateHost(url.hostname)) return null;
  return bare(url) === bare(site) ? url : null;
}

/** Longest-match robots.txt rules for `*` and our agent. */
export function robotsAllows(txt, path) {
  let applies = false, rules = [], seenRule = false;
  for (const raw of String(txt).split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === 'user-agent') {
      if (seenRule) { applies = false; seenRule = false; }
      applies ||= m[2] === '*' || /5pmmsp/i.test(m[2]);
    } else if (applies && (key === 'allow' || key === 'disallow')) {
      seenRule = true;
      if (m[2]) rules.push({ allow: key === 'allow', path: m[2] });
    }
  }
  const hit = rules.filter(r => path.startsWith(r.path.replace(/\$$/, '')))
    .sort((a, b) => b.path.length - a.path.length || b.allow - a.allow)[0];
  return !hit || hit.allow;
}

async function readCapped(res, max) {
  const reader = res.body?.getReader?.();
  if (!reader) { const t = await res.text(); return t.length > max ? null : t; }
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return new TextDecoder().decode(all);
}

async function get(fetchImpl, url, barWebsite) {
  for (let hop = 0; hop <= LIMITS.redirects; hop++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), LIMITS.timeoutMs);
    let res;
    try {
      res = await fetchImpl(url.href, { redirect: 'manual', signal: ctl.signal,
        headers: { 'user-agent': UA, accept: 'text/html,text/plain;q=0.9' } });
    } catch (e) {
      return { ok: false, error: e?.name === 'AbortError' ? 'timeout' : 'network' };
    } finally { clearTimeout(timer); }
    if (res.status >= 300 && res.status < 400) {
      const next = safeUrl(new URL(res.headers.get('location') || '', url).href, barWebsite);
      if (!next) return { ok: false, error: 'redirect-offsite' };
      url = next; continue;
    }
    if (res.status === 403 || res.status === 429 || res.status === 503)
      return { ok: false, error: 'blocked', http: res.status };
    if (res.status >= 400) return { ok: false, error: `http-${res.status}`, http: res.status };
    if (!/^(text\/(html|plain)|application\/xhtml)/i.test(res.headers.get('content-type') || ''))
      return { ok: false, error: 'unsupported-type' };
    const text = await readCapped(res, LIMITS.maxBytes);
    if (text == null) return { ok: false, error: 'too-large' };
    return { ok: true, url: url.href, text, lastModified: res.headers.get('last-modified') };
  }
  return { ok: false, error: 'too-many-redirects' };
}

/**
 * Fetch one page for a venue. `robots` is a per-run Map<host, text|null> so each
 * host's robots.txt is read once. Errors are returned, never thrown.
 */
export async function fetchPage(value, barWebsite, { fetch: fetchImpl = fetch, robots = new Map() } = {}) {
  const url = safeUrl(value, barWebsite);
  if (!url) return { ok: false, error: 'unsafe-url' };
  if (!robots.has(url.hostname)) {
    const r = await get(fetchImpl, new URL('/robots.txt', url), barWebsite);
    // 404 = no rules. Anything else unreadable: don't guess, try again later.
    if (r.ok) robots.set(url.hostname, r.text);
    else if (r.error === 'http-404') robots.set(url.hostname, '');
    else return { ok: false, error: r.error === 'blocked' ? 'blocked' : 'robots-unreadable' };
  }
  if (!robotsAllows(robots.get(url.hostname), url.pathname + url.search))
    return { ok: false, error: 'robots-disallow' };
  return get(fetchImpl, url, barWebsite);
}
