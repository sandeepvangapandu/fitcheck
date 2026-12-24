# Fitcheck: consumer accounts and partner fitting rooms

## Shopper journeys

- **First scan at a store:** the merchant’s server creates a session for one product. Its product button opens the Fitcheck origin in the top-level tab. **Measure now** opens the camera without authentication. After a turn, continue without saving, opt in to save the measurements to a named profile, or try the garment if the merchant sponsors previews. Only the last step back to the merchant issues the result code, so time spent signing in does not consume the code’s five minutes.
- **Returning shopper:** **Use my saved fit** stays next to Measure now. A first-party login cookie can skip sign-in. On another browser, sign in with Google (or use email/phone on an OTP-mode deployment). Choose the named profile if there are several; the single/most recent profile is preselected. Explicitly tap **Use this fit at [merchant]**. No brand can look up a household by phone or email. No third-party cookies or invisible matching.
- **Fitcheck’s own site:** the same scan, account and profiles. A household shares five style previews per rolling seven days, not five per profile. Scans do not consume previews. A shopper can supply their own garment image and a new person image without sending a body to a merchant.
- **Shared account:** profile names are nicknames, not new identities. A person controlling the account can manage all of its profiles. A new fit can create a profile or explicitly replace the selected profile’s measurements. A photo replacement is independent. This is not a private vault between family members. Do not pilot dependent/minor profiles without age-appropriate consent and provider/legal review.

## Boundaries and storage

```text
Merchant backend ── scoped key, SKU, chart, callback ──> Fitcheck /v1
Merchant browser ── navigates to /s/{id}#token=… ────> Fitcheck fitting room
Camera ── MediaPipe + front/side outline on device ──> height + 3 estimates
Fitcheck sign-in ── Google OAuth (or optional OTP) ────> Supabase Auth (no body data)
Verified account ── explicit save/reuse ─────────────> named private profile
Fitcheck ── consented person and garment images ────> FASHN (style only)
Fitcheck ── one-time code ──> allowlisted merchant callback ──> /v1/results
Completed sponsored job ── usage receipt ───────────> merchant statement / Stripe meter
```

One Next.js app serves both journeys on Vercel. State lives in a private Supabase Postgres schema, not a function’s filesystem. Transactions serialize one-time exchanges and quota reservations across instances. The Cloudflare Worker invokes a protected maintenance route; it never receives the measurements or photos. The historical SQLite pilot and the separate research collection app are not staging data sources. See [hosting decision](fitcheck-hosting-decision.md) and [Google sign-in](fitcheck-google-oauth.md).

| Data | Storage / lifetime | Who can read it |
|---|---|---|
| Video and segmentation masks | Device memory for one turn; never uploaded | Shopper’s browser |
| Optional front frame | Device memory until explicitly saved or submitted for a preview | Fitcheck; FASHN only after preview consent |
| Email/phone and OTP | Supabase Auth; Fitcheck stores a server-keyed identity lookup, not the address or code | Identity provider, not merchants |
| Household sessions | Random first-party HTTP-only cookie; only digest stored; 30-day expiry, rotation on verification and revocation on sign-out | Fitcheck |
| Profile nickname, height, three girths, method, optional image | AES-256-GCM private payloads, scoped per record. Image expiry one year; remove/replace immediately from live storage. No public asset URL | Account owner on Fitcheck; raw numbers hidden while validation is pending |
| Temporary merchant session / callback code | Encrypted scan record scoped by merchant; 30-minute session; five-minute code, consumed atomically | Scoped server/token; no raw body read endpoint |
| Try-on | Render job ID, state and payer in DB. The generated image is fetched as base64, not published to the store or persisted by Fitcheck. Provider retention applies | Requesting Fitcheck account, or a separate first-party browser secret **and** live store session |
| Billing | Pseudonymous job, payer, event state and UTC time. Consumer counters kept up to 8 days; merchant records up to 365 days | Merchant sees aggregate counts only. Stripe gets customer ID, event ID, timestamp and one unit, no images or shopper identifier |

**Phone reuse:** a new phone-only account receives a high-entropy recovery key once. Returning via SMS on a new device also needs this key; a 90-day expiration alone is not proof of identity. An already signed-in owner can link a newly verified email. The inbox can then restore the same household without the phone. The owner can remove phone sign-in, which revokes other signed-in sessions and leaves the household accessible by email. Existing accounts are never automatically merged. After 90 days without a successful sign-in, a phone-only household is purged before lookup; a new number holder can start empty. There is intentionally no support override that reveals the former owner’s measurements. Protected screens use same-origin JSON POST, host-only Secure/HttpOnly/SameSite=Lax cookies over HTTPS, no-store responses, no referrers and no framing.

Account deletion removes live profiles, photos, logins and local identity links; short-lived pseudonymous usage counters survive to prevent resetting the free allowance. It does not erase an OTP provider’s own audit records or recall a preview already delivered. Configure provider retention and encrypted volume/backup retention before collecting real people’s data. Do not send request bodies, URL fragments, callback codes or session cookies to analytics/logging. This design is not a claim of legal clearance or regional residency in India or the US.

## Merchant API

Every brand has a distinct server credential and allowlist. Browser code never contains the partner key. The example in `examples/partner/server.mjs` renders a product button, creates a session on its server, binds the return to the initiating browser with a random state cookie, and exchanges the code. Run behind your merchant’s HTTPS reverse proxy. On any Fitcheck failure, keep the store’s normal size guide available.

| Route | Credential | Result |
|---|---|---|
| `PUT /v1/charts/default` | Merchant key | Brand-wide chart |
| `PUT /v1/products/{id}/chart` | Merchant key | SKU override; other brands’ charts remain independent |
| `POST /v1/sessions` | Merchant key | `{sessionId,scanToken,scanPath}`. Navigate to the returned path on the Fitcheck origin. Input `{productId,returnUrl,productName?,garmentUrl?}`. `productName` (plain text, up to 80 characters) is shown to the shopper instead of the SKU; the HTTPS garment asset must be on an allowed origin. Omit it for sizing only. |
| `POST /v1/sessions/{id}/measurement` | Scan token | Accept `{heightCm,chestCm,waistCm,hipsCm}` and an optional consented temporary photo. Return `{resultCode,redirectUrl}`. Guest flow needs no account, even if email/SMS is down. |
| `POST /v1/sessions/{id}/photo` or `/preview` | Scan token | Replace temporary photo / ask about selected size; no photo or cm are returned |
| `POST /v1/results` | Merchant key | Exchange `{resultCode,selectedSize?}` once. Default **`{"status":"research"}`**. After validation, allowlisted fields are `status`, `productId`, `size`, `selectedSize`, `zones`, `preview`. Missing chart gives `unsure` once enabled. |
| `GET /v1/usage` | Merchant key | Completed sponsored try-on counts per UTC month (job creation time); no household identifier |

Chart example: `{"unit":"cm","measures":"body","stretch":"low","sizes":[{"label":"M","chest":[87,93]},{"label":"L","chest":[94,101]}]}`. State whether ranges are body circumferences or **finished garment circumferences**, not flat half-widths. Stretch is `none`, `low`, `medium`, or `high`. A product chart overrides the default. Changing the selected size can change the text readout only. A generated photo is not a physical simulation of M versus L.

## Fitcheck’s first-party endpoints

`POST /api/fit/{action}` accepts JSON on the configured Fitcheck origin only. `state` initializes a private browser session and returns profile names/flags and remaining quota, never photos. `send` / `verify` perform OTP; `verify` with `link:true` adds an email only to a currently authenticated account. `context` resolves a valid merchant session into the merchant host and SKU. `profile`, `save`, `read-fit`, `photo`, `delete-profile`, `delete-account`, `logout` manage only the authenticated household. `use` requires that account, profile, scan credential and an explicit consent flag before completing a new merchant result. `render` requires preview consent + an idempotency key; `job` retrieves the private job. A browser cannot set its payer or its budget. Guest and saved-profile access are separate from the merchant’s result contract.

Uploads are resized on device, and uploaded person photos get a local one-person/front-facing pose check. The private photo/render endpoints independently decode, dimension-check, strip metadata and re-encode the image; the server does not claim it verified the person’s identity or pose. Saving a fit does not require saving a photo. Sending a photo for a new preview does not automatically save it to a profile.

## Cost and failure handling

Reserve before contacting FASHN, under a database write transaction. Reservations count in the rolling cap while pending. A duplicate request with the same idempotency key returns the original job. Failed predictions release the weekly slot. If a submission times out after it may have reached FASHN, keep the reservation and do not submit it again. Allow the shopper to check the same job. Only a confirmed completion counts as a billable merchant unit. Polling the same job twice cannot add a second unit. A separate global daily **attempt** ceiling bounds provider exposure, even across brands or newly created accounts. Sponsored usage consumes the brand’s budget, never the shopper’s five free slots. A brand with zero budget cannot sponsor renders.

With billing disabled, `/v1/usage` supports manual reconciliation. When explicitly enabled, a configured Stripe customer/meter is snapshotted with each new sponsored job. The maintenance worker submits one usage event per confirmed completion, retaining the same identifier on retries. Acknowledgment is not payment. Stripe computes the actual invoice/tax from the merchant’s configured subscription. Old ambiguous delivery is flagged for manual reconciliation rather than risking a duplicate charge. Pricing, subscription setup, payment authorization, and service contracts are operator decisions, not defaults in code.

## Runbook

Use Node 22.13+ and a dedicated Vercel preview and Supabase project. Apply `supabase/migrations/20261223170100_fitcheck_core.sql` once as the migration owner. Give the application role USAGE on the private `fitcheck` schema and SELECT, INSERT, UPDATE and DELETE on its tables. Do not expose that schema in the Data API or use an admin role for the application. The runtime does not create or migrate tables. Use the transaction pooler with verified TLS, unnamed queries and one connection per warm instance. Generate a 32-byte storage key and keep its 64 hex digits in the server’s secret manager, separate from database backups. Restore-test with the matching key. Do not share staging and production data, credentials or keys.

| Setting | Purpose |
|---|---|
| `FITCHECK_ORIGIN`, `FITCHECK_DATABASE_URL`, `FITCHECK_DATA_KEY` | Canonical HTTPS origin, CRUD-role pooler connection string (no URL query overrides), 32-byte data key. `FITCHECK_PG_CA` can provide a trusted CA PEM when needed. |
| `FITCHECK_LOGIN_MODE=google`, `FITCHECK_AUTH_URL`, `FITCHECK_AUTH_PUBLIC_KEY` | Enable Supabase’s Google provider and configure its callback and the Fitcheck origin allowlist. OTP sending/verifying is disabled in this mode. The separate OTP mode needs a configured SMS provider and SMTP email code templates. |
| `FITCHECK_DAILY_OTP_LIMIT` | Global send ceiling, default 100/day; also 1/minute + 8/day per contact and 10 verify attempts per 10 minutes. |
| `FITCHECK_BRANDS` | Server-only JSON array of `{id,key,origins,weeklyBudget,name?,stripeCustomer?}`. `name` is the store name shoppers see in Fitcheck (otherwise the callback host). The entry with id `demo` and the Fitcheck origin powers `/demo-store`. Unique IDs and keys. Include merchant callback and garment image origins. Legacy single-brand key/origins still work for sizing, with zero sponsor budget. |
| `FITCHECK_RENDER_ENABLED`, `FITCHECK_FASHN_KEY`, `FITCHECK_RENDER_DAILY_MAX` | Rendering off by default; requires a positive global daily ceiling and separate image-processing consent. |
| `FITCHECK_BILLING_ENABLED`, `FITCHECK_STRIPE_KEY`, `FITCHECK_STRIPE_METER` | Off by default. Provision test-mode customer, subscription and meter first. Bind the billed customer per brand, verify currency/pricing and Stripe meter-error events before live mode. |
| `FITCHECK_MAINTENANCE_KEY` | High-entropy server-only credential for `POST /api/fit/maintenance`. Configure `workers/maintenance/wrangler.toml` for the preview origin with the matching Worker secret, `MAINTENANCE_KEY`, and run on its five-minute schedule. This sweeps expired data, reconciles known predictions and drains the billing outbox. Ordinary access also enforces expiry. Alert on `needsReview`, failures and missing worker runs. |
| `FITCHECK_SIZES_ENABLED` | Leave unset/false until blinded repeated-tape validation. The camera uses the on-device outline estimator, not the frozen research model. |

Validation: `npm test` creates a disposable loopback Postgres cluster, applies the migration, and runs tests under an app role with no schema-creation privilege. Requires `python3`, `initdb`, `pg_ctl` and `psql` on PATH. Run `npm run typecheck`, `npm run build`, and `npm run test:browser` (Python Playwright + Chrome/Chromium). `npm run test:tour` also drives a controlled turn at one store, Google sign-in after capture, optional photo consent and saving, and reuse at another store. Only a temporary test build replaces the pose output with deterministic landmarks. The packaged smoke uses the real camera component, a fake webcam, a real local database and simulated provider responses. Neither suite validates girth accuracy on people or exercises live Google, FASHN or Stripe credentials. First production pilot still requires real-device/tape validation, provider staging checks, backup/restore, configured spend alerts, consent/retention review, and an explicitly approved rollout.

Provider contracts: [Supabase email OTP](https://supabase.com/docs/guides/auth/auth-email-passwordless), [Supabase phone OTP](https://supabase.com/docs/guides/auth/phone-login), [FASHN style try-on](https://docs.fashn.ai/api-reference/tryon-v1-6), [Stripe meter events](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api).
