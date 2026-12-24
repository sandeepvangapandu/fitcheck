# Prototype host decision: one app for shoppers and partners

**Choose the Vercel / Supabase / Cloudflare stack for the full pilot. Do not publish the reduced Google AI Studio export as the full product.** The isolated Studio experiment is off by default and always unavailable on Vercel. Its ZIP is historical, not a release candidate.

AI Studio **can** publish full-stack apps on Cloud Run. It supports Google sign-in and Firestore. A paid Google Cloud project plus storage, a rendering provider and a billing provider could implement the product. The tested Studio export is narrower: the [Starter Tier](https://aistudio.google.com/docs/aistudio-deploying#starter-tier-limitations) has no Firebase Storage, Secret Manager or SMS sign-in. The export did not port cross-merchant sessions, saved photos, render budgets or billable jobs. No platform makes an image physically size-sensitive or a research measurement tape-accurate.

## Selected ownership

| Component | Responsibility |
|---|---|
| Vercel / Next.js | Public landing, Google sign-in callback, camera guide, results, household pages, provider adapters, scoped merchant HTTP API. No durable files in a function. Never upload the research or collection directories. |
| Supabase Auth | Google sign-in for this prototype. Provider client secret belongs in Supabase. Register the preview at the exact permitted callback. Guest scanning does not call this provider. |
| Supabase Postgres | Server-private household profiles, encrypted measurements and separately consented photos, session/result exchanges, chart overrides, atomic budgets and billing ledger. Use the transaction pooler over verified TLS with prepared statements disabled; do not expose the private schema in the Data API. |
| Cloudflare | Scheduled maintenance, expiry and reconciliation. Server-only credential to a fixed Vercel preview origin; no customer data sent to the worker. Cloudflare is not a second application host. Do not cache authenticated pages, photos or private APIs in an edge cache. |
| FASHN / Stripe | Optional external style rendering and metered billing respectively. Use staging credentials, capped budgets and simulated or test-mode billing before live use. Realistic M-vs-L cloth fit is not promised. |

## Release gates

1. Use **separate** preview Vercel and Supabase targets; do not repurpose the production collector. Apply the migration only to an authorized preview DB. Configure Google provider and exact redirect allowlists. The old filesystem SQLite DB must not be used as persistence on Vercel.
2. Verify landing → guide → guest scan → result → optional Google sign-in → household save → reuse at a second brand. Confirm a refused popup does not lose the scan. Exercise photo replacement/deletion without changing measurements. Test the flow on a real handset over HTTPS.
3. Verify one-time partner code consumption, five-per-account rolling cap across profiles, separate sponsored budget, bounded retries and metered completion with a real transactional database. Verify the maintenance origin and credential match that preview only.
4. Keep real size recommendations disabled until blinded tape testing passes. No live provider charges, Stripe invoices or production publishing without explicit authorization.

References: [Supabase Google sign-in](https://supabase.com/docs/guides/auth/social-login/auth-google), [Supabase serverless database connections](https://supabase.com/docs/guides/database/connecting-to-postgres), [Vercel function limits](https://vercel.com/docs/functions/limitations), [Google AI Studio publishing](https://aistudio.google.com/docs/aistudio-deploying).
