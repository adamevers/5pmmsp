# Owner claims (MSP-17)

Venue owners can ask for permission to propose listing edits. **Not live:** the
public form and owner page return 404 until `OWNER_CLAIMS=on` is set in the
worker env (unset in `wrangler.jsonc`). Admin triage at `/admin/claims` always
works. Migration `0013_owner_claims.sql` is additive.

## Flow

1. `/bar/:slug/claim` (noindex, no account): name, role, business email, optional
   phone, evidence link and/or note, consent. Page explains review and retention.
   Turnstile + honeypot + 3 attempts per source per day (hashed, same table as hearts).
   Every outcome (new, duplicate, over cap) redirects the same way, so the form
   can't be used to see who holds a venue.
2. Admin sees the claim with signals (email domain vs venue site: a hint only) and
   any rival claim on the same venue ("Conflict"). Approval requires a method
   (called listed number, reply from venue domain, venue site names them, other)
   and a note. Only one approved claim per venue (unique index); revoke first to switch.
3. Approval shows a one-time owner key (32 hex, stored as SHA-256). **Nothing is
   sent**: the reviewer hands it over by a trusted channel. Owner enters it at
   `/owner` (no tracker, no-store, noindex).
4. The owner proposes phone, Instagram, one note and happy hour windows. The venue
   is taken from the key's claim; any venue id in the request body is ignored.
   Other fields (website, deal source, verified, last checked, closed) cannot be proposed.
5. Admin applies, rejects or later reverts each proposal. Apply stores before/after,
   writes `admin_log`, and **drops the deal check** if windows changed (existing
   "changed deals need a recheck" rule). Ownership never sets `verified` or
   `last_verified`. Revert restores the exact prior values, and refuses if the
   venue was edited since.
6. Revoke kills the key at once, closes open proposals; applied edits stay until reverted.

## Privacy and retention

Claim data is only read in `/admin/*`. It is not in any public page, `/api/bars.json`,
sitemap or schema. Rejected/revoked claims lose name, email, phone and evidence
90 days after resolution via the admin "Delete contact details" button (no
scheduler is added); the row, status and audit stay. A live owner's contact is
kept while they hold access. The privacy page says so.

## Not done / needs Adam

- Turning it on: set `OWNER_CLAIMS=on`. No email/SMS is sent by any of this.
- No automatic purge; add to a cron only with Adam's go-ahead.
- Mobile and desktop screenshots were **not** taken: no browser in the run
  environment. Pages reuse existing `.panel`/`.ok-note` styles plus a few rules at the end of `public/style.css`; check at 390 and 1280 before enabling.

## Tests

`test/owner-claims.test.js` (synthetic fixtures, stubbed Turnstile, asserts no
outbound call but Turnstile): rollout off, privacy of claim data, spoofed email
domains and approval gates, duplicates + rate limit, conflict + revoke, cross-venue
isolation, unauthorized/revoked/rejected keys, end-to-end approve → propose → apply
→ revert with audit, retention purge. `npm test`: 162 pass / 0 fail.
