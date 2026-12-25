// Postmark send adapter for the digest (MSP-18). The only place that knows the provider.
// Returns null without POSTMARK_TOKEN; callers only reach it when DIGEST_SEND=on.
export const DEFAULT_FROM = '5PM MSP <digest@5pmmsp.com>';

export function postmarkSender(env, fetchFn = (...a) => fetch(...a)) {
  if (!env?.POSTMARK_TOKEN) return null;
  return async m => {
    const res = await fetchFn('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-postmark-server-token': env.POSTMARK_TOKEN },
      body: JSON.stringify({
        From: env.DIGEST_FROM || DEFAULT_FROM, To: m.to, Subject: m.subject, HtmlBody: m.html, TextBody: m.text,
        Headers: Object.entries(m.headers || {}).map(([Name, Value]) => ({ Name, Value })),
        MessageStream: m.stream || 'outbound', TrackOpens: false, TrackLinks: 'None', // no open or click tracking
      }),
    });
    if (!res.ok) throw new Error(`postmark ${res.status}`);
  };
}
