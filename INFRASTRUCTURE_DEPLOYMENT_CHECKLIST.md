# INFRASTRUCTURE DEPLOYMENT CHECKLIST — ZERO-VPS PRODUCTION GATE

This checklist defines every **external provisioning step** currently marking `zeroVpsReadiness` as **`BLOCKED`**. Do NOT deploy with placeholder values or skip any mandatory secret.

---

## 1. Current Container / Repository Binding Status
Verified directly from runtime `GET /api/cloud/status` and `node scripts/verify-prod-config.mjs`:

| Binding / Service | Current State | Verification Method | Required Action |
|---|---|---|---|
| **PostgreSQL (`DATABASE_URL`)** | **BLOCKED** (Not set in env) | `inspectCloudInfraReadiness()` | Provision Neon or Supabase Postgres (`sslmode=require`) & set `DATABASE_URL` in Vercel env |
| **Redis (`UPSTASH_REDIS_REST_*`)** | **BLOCKED** (Not set in env) | `inspectCloudInfraReadiness()` | Provision Upstash Redis REST API (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) for distributed locks & sliding-window rate limits |
| **Cloudflare `APP_ORIGIN`** | **BLOCKED** (Placeholder) | `scripts/verify-prod-config.mjs` (`CF_PLACEHOLDER_APP_ORIGIN`) | Replace `https://your-omnisent-app.vercel.app` in `cloudflare/wrangler.toml` with live HTTPS production origin |
| **Cloudflare D1 (`OMNISENT_D1`)** | **BLOCKED** (Placeholder) | `scripts/verify-prod-config.mjs` (`CF_PLACEHOLDER_D1_ID`) | Run `npx wrangler d1 create omnisent-ai-cloud`, apply `cloudflare/d1_schema.sql`, set real `database_id` in `cloudflare/wrangler.toml` |
| **Cloudflare KV (`CACHE_KV`)** | **BLOCKED** (Placeholder) | `scripts/verify-prod-config.mjs` (`CF_PLACEHOLDER_KV_ID`) | Run `npx wrangler kv namespace create OMNISENT_CACHE_KV`, set real `id` in `cloudflare/wrangler.toml` |
| **Cloudflare Cron Secret (`CRON_SECRET`)** | **BLOCKED** (Not set) | `inspectCloudInfraReadiness()` | Generate 32+ byte random secret; configure identically in Vercel env (`CRON_SECRET`) and Cloudflare (`npx wrangler secret put CRON_SECRET`) |
| **VAPID Keys (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`)** | **BLOCKED** (Env keys empty; local dev DB fallback only) | `/api/notifications/push/vapid-key` | Generate static P-256 keypair (`npx web-push generate-vapid-keys`) and store in Vercel secrets so cold starts/deployments never invalidate existing Android push subscriptions |
| **Vault Encryption (`VAULT_ENCRYPTION_KEY`)** | **BLOCKED** (Not set in prod env) | `.env.example` / `cryptoVault.ts` | Set persistent >= 32-char high-entropy secret in Vercel Production env |
| **RBAC Secrets (`OMNISENT_ADMIN_TOKEN`, `TRADER`, `RISK`, `EXCHANGE`)** | **BLOCKED** (Not set in prod env) | `server/security.ts` | Provision strong distinct bearer tokens per RBAC role; confirm `ALLOW_UNAUTH_DEV` is unset/empty |
| **CORS Origin Allowlist (`ALLOWED_ORIGIN`)** | **BLOCKED** (Unset) | `.env.example` | Set exact deployed origin (`https://<your-domain>`) |
| **Live Execution Safety Switch (`OMNISENT_LIVE_EXECUTION_ENABLED`)** | **SAFE (`"false"`)** | `/api/execution/live-status` | Keep `"false"` unless institutional custody, exchange API whitelisting, and legal sign-off are completed |

---

## 2. Deployment Verification Sequence (After Provisioning Externally)
1. Update `cloudflare/wrangler.toml` with real D1 ID, KV ID, and deployed HTTPS `APP_ORIGIN`.
2. Verify zero placeholders locally with strict gate:
   ```bash
   npm run verify:config -- --strict
   ```
   (Must exit `0`.)
3. Apply Cloudflare D1 schema:
   ```bash
   npx wrangler d1 execute omnisent-ai-cloud --file=./cloudflare/d1_schema.sql --remote
   ```
4. Configure Cloudflare secret & deploy worker:
   ```bash
   npx wrangler secret put CRON_SECRET
   npx wrangler deploy --config cloudflare/wrangler.toml
   ```
5. Verify Worker health returns `status: "OK"` and `zeroVpsReadiness: "READY"`:
   ```bash
   curl -sf https://<worker-subdomain>.workers.dev/health
   ```
6. Verify Vercel production `/api/health` and `/api/cloud/status` report `zeroVpsReadiness: "READY"` and `postgres: "CONFIGURED"`, `redis: "CONFIGURED"`, `cronSecret: "CONFIGURED"`, `vapidEnvKeys: "CONFIGURED"`.
7. Trigger authenticated cron once and verify Cloudflare D1 `execution_logs` + Postgres `cloud_task_runs` + closed-app Android Chrome Web Push delivery.
8. Perform PostgreSQL backup snapshot & test restore (`psql` / Neon branch restore + `001`–`004` rollback validation in staging).
