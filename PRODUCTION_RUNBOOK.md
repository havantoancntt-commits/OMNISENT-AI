# OMNISENT AI — Production Deployment & Operations Runbook

## 1. Zero-VPS Architecture Summary
- **Frontend + PWA**: Vite + React 19 + `vite-plugin-pwa` (`injectManifest` service worker `src/sw.ts`) deployed on **Vercel**.
- **Serverless Backend**: Express app (`server.ts`) exposed via `api/index.ts` and `vercel.json` rewrites (`/api/* -> /api/index`, `maxDuration: 30`).
- **Authoritative Storage**: PostgreSQL (`DATABASE_URL` via `pg.Pool` + `server/migrations/postgres/001..004.sql`) + Upstash Redis REST (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`) for distributed locks, rate limiting, sessions, and cross-instance HTTP idempotency.
- **Autonomous Edge Scheduling**: Cloudflare Workers Cron (`cloudflare/worker.ts`, every 5 minutes `*/5 * * * *`) triggering `POST /api/cloud/cron` with `x-cron-secret`, plus Cloudflare D1 & KV edge telemetry + Vercel Cron backup (`0 3 * * *`).
- **Safety Posture**: `OMNISENT_LIVE_EXECUTION_ENABLED` defaults to `"false"` (`PAPER` simulation). Live order routing additionally requires verified non-withdrawal exchange keys AND the 2-step `/api/execution/live-arm` passphrase gate.

---

## 2. Required Production Provisioning Checklist
All external resources below must be provisioned before promoting to production:

### A. Vercel Environment Variables (Production Scope)
| Variable | Requirement | Notes |
|---|---|---|
| `NODE_ENV` | `production` | Set by runtime |
| `ALLOW_UNAUTH_DEV` | Omit or `"0"` | Never `"1"` in production |
| `OMNISENT_LIVE_EXECUTION_ENABLED` | `"false"` | Keep `"false"` until custody sign-off |
| `OMNISENT_ADMIN_TOKEN` | Random >= 32 chars | Grants `SYSTEM_ADMIN` via Bearer / `X-Admin-Token` |
| `VAULT_ENCRYPTION_KEY` | Random >= 32 bytes | AES-256-GCM key for Exchange API Vault |
| `CRON_SECRET` | Random >= 32 chars | Must match Cloudflare Worker `CRON_SECRET` |
| `DATABASE_URL` | `postgresql://...` (SSL) | Provisioned Neon / Supabase Postgres |
| `UPSTASH_REDIS_REST_URL` | `https://...` | Provisioned Upstash Redis REST URL |
| `UPSTASH_REDIS_REST_TOKEN` | Secret token | Upstash Redis REST auth token |
| `VAPID_PUBLIC_KEY` | P-256 base64url (65-byte point) | Generate once via Node `generateVapidKeyPair()` |
| `VAPID_PRIVATE_KEY` | P-256 base64url or PKCS8 PEM | Paired private key (strict prod refuses HTTP 503 if unset) |
| `VAPID_SUBJECT` | `mailto:ops@your-domain` | Contact URI for Web Push |
| `ALLOWED_ORIGIN` | `https://your-app.vercel.app` | Comma-separated HTTPS origins |
| `GEMINI_API_KEY` | Google AI Studio / Gemini key | Optional for Gemini synthesis / voice |

### B. Cloudflare Worker (`cloudflare/wrangler.toml`)
1. Provision D1 database & apply schema:
   ```bash
   npx wrangler d1 create omnisent-ai-cloud
   npx wrangler d1 execute omnisent-ai-cloud --file=cloudflare/d1_schema.sql
   ```
2. Provision KV namespace:
   ```bash
   npx wrangler kv namespace create OMNISENT_CACHE_KV
   ```
3. Replace placeholders in `cloudflare/wrangler.toml`:
   - `APP_ORIGIN = "https://<your-deployed-vercel-domain>"`
   - `database_id = "<real-d1-uuid>"`
   - `id = "<real-kv-namespace-id>"`
4. Set secret & deploy Worker:
   ```bash
   npx wrangler secret put CRON_SECRET
   npx wrangler deploy --config cloudflare/wrangler.toml
   ```

---

## 3. Pre-Deploy Validation Commands
Run before every production release:
```bash
npm ci
npm run typecheck
npm run lint
npm audit --omit=dev --audit-level=high
npx tsx --test src/engine/engine.test.ts server/cloudEngine.test.ts server/audit.test.ts server/security.test.ts
npm run build
node scripts/verify-prod-config.mjs --strict
```

---

## 4. Post-Deploy Smoke Verification
1. **Backend Live Health & DB Probes**:
   ```bash
   curl -sS "$APP_ORIGIN/api/health?probe=1" | jq '{status, tradingMode, database: .database.storageBackend, cloudEngine}'
   ```
   Confirm:
   - `status === "OK"`
   - `liveExecutionEnabled === false` (unless intentionally armed)
   - `database.storageBackend.activeDriver === "POSTGRES_POOL"`
   - `database.storageBackend.postgresConnected === true`
   - `database.storageBackend.redisConnected === true`
   - `cloudEngine.vapidConfigured === true` and `cloudEngine.vapidSource === "ENV"`
   - `cloudEngine.zeroVpsReadiness === "READY"`
2. **PostgreSQL Migrations**:
   ```bash
   curl -sS -X POST "$APP_ORIGIN/api/admin/db/migrate-pg" -H "Authorization: Bearer $ADMIN_TOKEN"
   ```
3. **Cloudflare Worker Live Health & Authenticated Cron**:
   ```bash
   curl -sS "$WORKER_URL/health"
   # Expect: status === "READY", probes.d1.ok === true, probes.kv.ok === true, probes.backend.ok === true
   ```
4. **PWA & Web Push Verification (Real Android Chrome + Desktop)**:
   - Install PWA over HTTPS, accept Notification permission, subscribe device, send `/api/notifications/test`, close app completely, wait one 5-minute Cloudflare cron tick, verify push notification receipt delivery (`web_push_subscriptions.last_delivered_at_utc` updates).
