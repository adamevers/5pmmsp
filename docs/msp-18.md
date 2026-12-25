# MSP-18: weekly neighborhood digest

Opt-in weekly email of confirmed happy hours for neighborhoods the reader picks. **Nothing is live and nothing can send.** Switches and secrets, all unset in `wrangler.jsonc`:

| Var | Default | Effect |
| --- | --- | --- |
| `WEEKLY_DIGEST=on` | off | Opens `/digest`, `POST /api/digest`, `/digest/:token` and the footer link. Off: all 404, privacy page says nothing about it. |
| `DIGEST_SEND` | `off` | `dry` builds every message and writes nothing; `on` also claims and calls a sender. |
| `DIGEST_POSTAL_ADDRESS` | none | Postal address for every email footer. Never hard-coded. While unset, previews and dry runs show a visible `[POSTAL ADDRESS MISSING…]` placeholder and `on` refuses to send (digest and confirmation). |
| `POSTMARK_TOKEN` (secret) | none | Postmark server token for `src/lib/postmark.js`. Without it there is no sender and `on` refuses. |
| `DIGEST_FROM` | `5PM MSP <digest@5pmmsp.com>` | From line; the domain must be verified in Postmark. |

Provider: Postmark, behind one function (`postmarkSender(env)` in `src/lib/postmark.js`, a single `fetch` to the Postmark email API with open and link tracking off; digest uses the `broadcast` stream, confirmations `outbound`). `runDigest({ env, send })` and `sendConfirmation` take that function, so nothing reaches it unless `DIGEST_SEND=on`, a token and a postal address are all set. Tests answer the Postmark URL locally. Creating the Postmark account, verifying the domain and paying are a separate go-ahead.

## Audiences

- `subscribers` (footer form, "occasionally") is untouched. The digest has its own tables from `migrations/0015_weekly_digest.sql`: `digest_subscribers`, `digest_suppressions`, `digest_sends`. Neither form writes to the other's table.
- Signup needs an unticked, required "email me the weekly digest" box, 1 to 6 neighborhoods, a valid address, and passes a honeypot and a 5-per-source-per-day cap. Every outcome (new, duplicate, suppressed, over cap) redirects the same way, so the form reveals nothing about who is on a list.
- A signup is `pending`. Pending, unsubscribed and suppressed people never get a digest.
- **Double opt-in.** A new, reopened or still-pending signup is emailed a confirm link (`/digest/confirm/:token`, token `<id>.<expiry>.<HMAC>`, valid 72 hours, expiry signed so nothing extra is stored). Opening the link only shows a button with the chosen areas; the button (POST) makes the person `active`, so mail scanners can't confirm anyone. States: valid (button), already confirmed (points to the manage page), expired (button to email a new link to the stored address; confirm refused), unsubscribed (cancelled, sign up afresh), forged or other-kind token (404). Resend also happens when the same address signs up again while pending. Resends are throttled to one per 10 minutes per person (`confirm_sent_at`, migration 0016, released if the send fails). Active, suppressed and unsubscribed-without-new-signup addresses get no confirmation. The manage page cannot confirm.
- Tokens are `<id>.<HMAC>` (secret `DIGEST_SECRET`, falling back to `TURNSTILE_SECRET`), so nothing secret is stored and links in old emails keep working. Set `DIGEST_SECRET` before activation.
- `/digest/:token` (noindex, no-store, **no tracker**) changes areas or unsubscribes; every email also carries `List-Unsubscribe` + one-click POST (RFC 8058). Unsubscribing keeps the row as `unsubscribed`. A fresh explicit sign-up reopens it as `pending`.
- Suppressions (bounce, complaint, staff) are rows in `digest_suppressions` and beat any status. No UI yet: insert by SQL.

## What goes in a week

- Week = Monday to Sunday in **America/Chicago**, keyed by its Monday (`weekOf`, `chicagoDate`). Sunday 10:30 pm Chicago is still the old week even though UTC says Monday. Days before the run date are left off.
- A deal appears only if the venue is open and `dealCheck` is `current` (verified on the venue's own site, see [deal checks](verification.md)) **both today and on that Sunday**, so nothing in an email lapses mid-week. Unverified, stale, closed and no-window venues are dropped and counted in the dry run.
- Each entry has days, times, the deal text as checked, the dates in that week, last-checked date, link to the bar page and to the venue's own deal page. "Restrictions" are whatever the deal text says; there is no separate field, and `notes` is not used because it can hold unconfirmed text.
- No confirmed deals in any chosen area: no email at all. One area empty out of several: the email says so for that area.
- Bar links carry the same `utm_*` for everyone. No per-recipient parameter, pixel or open tracking.

## Dry run

```
DIGEST_POSTAL_ADDRESS='…' node scripts/digest-preview.js --as-of 2026-12-28 --hood nordeast,uptown --out /tmp/digest
```
Reads `seed/bars.json` only (no DB, no network); also writes the confirmation email as `confirm.html/.txt`. On the checked-in catalog the answer today is **empty** (0 current checks, see verification.md), which is the "empty week" path working. Rendered samples (synthetic venues, placeholder postal address, plus the confirmation email) are in `docs/msp-18/`. With a DB, `DIGEST_SEND=dry` and `runDigest` return the same messages per active subscriber.

## Scheduling (not scheduled)

`wrangler.jsonc` has a commented `"crons": ["0 15 * * 1"]` (Monday 9 am CST / 10 am CDT; UTC cron, so both are Monday in Chicago). The Worker's `scheduled` handler routes that cron to `runDigest`; it does nothing unless `DIGEST_SEND` is `dry` or `on`. To activate, with Adam's go-ahead: apply migrations 0015 and 0016, set `DIGEST_SECRET` and `DIGEST_POSTAL_ADDRESS`, add `POSTMARK_TOKEN`, run a week in `dry` and read the log, then set `on` and uncomment the cron. Roll back: remove the cron or set `DIGEST_SEND=off`; `WEEKLY_DIGEST` off hides the pages.

Idempotency: before sending, `digest_sends (week, subscriber_id)` is claimed with `INSERT OR IGNORE`. Reruns, retries later in the week and overlapping runs skip anyone already claimed; a failed send releases its claim so only that person is retried. Duplicate addresses get one copy.

## Checks

`test/msp-18.test.js`: off by default; opt-in boundaries; separate lists; duplicates, suppression and rate cap; confirm link/save/unsubscribe/one-click/re-opt-in; double opt-in (scanner GET, already-confirmed, expired, tampered, resend throttle, send failure); send disabled by default and refusing without postal address or sender; Postmark adapter payload; Chicago week edges; fresh/lapsing/closed/missing inventory; dates; rendering and escaping; two neighborhoods with different recipients; dry run, empty week, real mode idempotency, failure retry, overlapping runs; no network.

## Not done

- No browser in this environment: the signup/manage pages and the sample HTML were not looked at at 390 px or 1280 px. The email is a fluid 600 px table with a viewport tag; check it in a mail client before activation.
- Bounce/complaint handling (Postmark webhooks into `digest_suppressions`) and an admin view of digest signups are not built.
- Postal address, Postmark account/token and domain verification are Adam's to supply. Activation order: migrations 0015 and 0016, `DIGEST_SECRET`, `DIGEST_POSTAL_ADDRESS`, `POSTMARK_TOKEN`, `DIGEST_SEND=dry` for a week, then `on`, then the cron.
- Unconfirmed signups are not purged yet.
