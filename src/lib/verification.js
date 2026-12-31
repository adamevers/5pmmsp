import { TO_CLOSE } from '../../public/time.js';
export const FRESH_DAYS = 90;
const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' });
export const todayChicago = () => calendar.format(new Date());

export function checkedDate(value, today = todayChicago()) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || value > today) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
}

export function webUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.port || !/\.[a-z]{2,}$/i.test(url.hostname)) return null;
    return url;
  } catch { return null; }
}

const PATH_WORDS = /(?:^|[^a-z])(menus?|happy[-_]?hours?|hh|specials?|deals?|events?|drinks?|food)(?:[^a-z]|$)/i;
const LISTING_HOSTS = /(^|\.)(facebook|instagram|google|yelp|tripadvisor|linktr|tiktok)\.[^.]+$/;
const siteHost = url => url.hostname.replace(/^www\./, '');

// A page on the venue's own host. `menuOnly` (the reader link taken from `website`) also needs a menu-like path.
function ownPage(website, candidate, menuOnly) {
  const site = webUrl(website);
  const page = website === candidate ? site : webUrl(candidate);
  if (!site || !page || siteHost(site) !== siteHost(page)) return null;
  if (menuOnly && !PATH_WORDS.test(page.pathname)) return null;
  if (LISTING_HOSTS.test(siteHost(site))) return null;
  return page.href;
}

// Read only from deal_source, never from website. The recheck tool writes it after it
// found the quoted days and times on that exact page, so any https page on the bar's host counts.
export const dealSource = bar => {
  const page = bar.deal_source && webUrl(bar.deal_source);
  return page && page.protocol === 'https:' ? ownPage(bar.website, bar.deal_source, false) : null;
};

export function dealCheck(bar, today = todayChicago()) {
  const date = checkedDate(bar.last_verified, today);
  const source = dealSource(bar);
  const complete = Array.isArray(bar.hh) && bar.hh.length && bar.hh.every(h =>
    typeof h?.deals === 'string' && h.deals.trim() && validWindow(h));
  const current = !bar.closed && bar.verified === 1 && source && complete && date &&
    Date.parse(today) - Date.parse(date) <= FRESH_DAYS * 86400000;
  const state = current ? 'current' : (date || bar.verified) ? 'recheck' : 'unknown';
  // A website that is itself a menu page helps readers but doesn't establish
  // what was checked. Only a menu-like path is offered as a menu link.
  const menu = source ? null : ownPage(bar.website, bar.website, true);
  return { state, date, source, menu };
}

export function validWindow(h) {
  return Number.isInteger(h?.dow_mask) && h.dow_mask > 0 && h.dow_mask <= 127 &&
    Number.isInteger(h.start_min) && h.start_min >= 0 && h.start_min < 1440 &&
    Number.isInteger(h.end_min) && (h.end_min === TO_CLOSE || (h.end_min >= 0 && h.end_min <= 1440)) && h.start_min !== h.end_min;
}
