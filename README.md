# Fitcheck

Fitcheck measures a shopper from one slow turn in front of their phone, then lets them reuse that fit at any partner store. This repo is the pilot web app: the shopper fitting room, Google sign-in, household profiles, the partner sizing API and a demo partner store.

**Research preview.** Size recommendations are switched off until a blinded tape-measure test passes. The camera video is processed on the phone and never uploaded.

## What's here

| Path | What it does |
|---|---|
| `/` | Landing, scan guide, guided camera turn, result, Google sign-in, saved profiles for a household, style try-on (off by default) |
| `/s/{sessionId}` | The same fitting room opened from a partner's product page |
| `/demo-store` | A stand-in partner product page that uses the public partner API |
| `/v1/*` | Partner API: size charts, scan sessions, one-time results, usage |
| `/api/fit/*`, `/api/auth/google/*` | First-party account, profile and sign-in endpoints |
| `workers/maintenance` | Cloudflare scheduled worker for expiry and reconciliation |
| `supabase/migrations` | Private `fitcheck` schema (not exposed through the Data API) |

Design rules: [artifacts/fitcheck-design-language.md](artifacts/fitcheck-design-language.md). API, storage and runbook: [artifacts/partner-fit-api.md](artifacts/partner-fit-api.md). Hosting: [artifacts/fitcheck-hosting-decision.md](artifacts/fitcheck-hosting-decision.md). Google sign-in: [artifacts/fitcheck-google-oauth.md](artifacts/fitcheck-google-oauth.md).

## Run and test

Node 22.13 or newer. Local tests start a disposable PostgreSQL cluster, so `initdb`, `pg_ctl` and `psql` must be on `PATH`. The browser tests need Python Playwright and Chrome.

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run test:browser   # packaged app, fake webcam, simulated Google and providers
npm run test:tour      # adds a controlled turn: scan at one store, save, reuse at another
```

Copy `.env.example` for configuration. Every variable is server-only.
