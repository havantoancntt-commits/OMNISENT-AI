# Deployment Guide — OMNISENT-AI (Zero-VPS Serverless Cloud & Android PWA)

## 1. Environment Variables & Cloud Secrets (`.env.example`)

Never commit real secrets to GitHub. Configure secrets inside Vercel Environment Variables and `wrangler secret put`:

- **Core Runtime & Safety**:
  - `NODE_ENV=production`
  - `OMNISENT_LIVE_EXECUTION_ENABLED="false"` (fail-closed Paper default; keep `"false"` unless audited exchange custody is approved)
  - `APP_URL="https://<your-app>.vercel.app"` and `ALLOWED_ORIGIN="https://<your-app>.vercel.app"`
- **Authentication & Encryption (Required in Production)**:
  - `OMNISENT_ADMIN_TOKEN` (>= 16 random chars)
  - `OMNISENT_TRADER_TOKEN`, `OMNISENT_RISK_TOKEN`, `OMNISENT_EXCHANGE_TOKEN` (optional role-scoped tokens)
  - `VAULT_ENCRYPTION_KEY` (>= 16 random chars for AES-256-GCM Exchange API Vault)
  - `CRON_SECRET` (>= 16 random chars; shared secret between Cloudflare/Vercel Cron and `POST /api/cloud/cron`)
- **Database & Distributed Coordination**:
  - `DATABASE_URL` (`postgresql://...` from Supabase or Neon free tier)
  - `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN` (free tier for distributed locks & sliding-window rate limits)
- **Web Push Notifications (RFC 8292 VAPID)**:
  - `VAPID_PUBLIC_KEY` (Base64URL uncompressed P-256 public key)
  - `VAPID_PRIVATE_KEY` (Base64URL P-256 private scalar)
  - `VAPID_SUBJECT="mailto:ops@your-domain.com"`
  - *(Note: Locally without env vars, OMNISENT auto-generates and stores a P-256 VAPID keypair in SQLite. On ephemeral Vercel/serverless deployments, set explicit `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` so subscribed Android devices remain valid across cold starts.)*
- **AI & Free-First Quota Caps**:
  - `GEMINI_API_KEY` (server-side only; never exposed to `VITE_*` frontend bundle)
  - `AI_MAX_CALLS_PER_HOUR="120"`
  - `AI_MAX_CALLS_PER_DAY="240"`
  - `PUSH_MAX_PER_DAY="400"`
  - `CLOUD_CRON_MAX_TASKS_PER_RUN="4"`

---

## 2. Recommended Free-First Zero-VPS Deployment (Vercel + Supabase + Upstash + Cloudflare Workers)

### Step A: Managed Postgres (Supabase / Neon) & Upstash Redis
1. Create a free PostgreSQL database on Supabase or Neon and copy the pooled connection URI into `DATABASE_URL`.
2. Run migrations `server/migrations/postgres/001_initial.sql` through `004_always_on_cloud_engine.sql` (or call `POST /api/admin/db/migrate` once deployed with `SYSTEM_ADMIN` Bearer token).
3. Create a free Upstash Redis database and copy REST URL/token into `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

### Step B: Deploy Frontend PWA & Serverless API to Vercel
1. Import repository into Vercel (`vercel.json` is pre-configured: `npm run build` -> `dist/`, `/api/(.*)` -> `api/index.ts`, proper `Service-Worker-Allowed: /`, `no-store` for private API routes).
2. Add all required secrets from Section 1 in Vercel Project Settings -> Environment Variables.
3. Deploy. Note that Vercel Hobby includes 1 daily cron job (`/api/cloud/cron` at `0 3 * * *` UTC). For every-5-minute Always-On execution on a free plan, proceed to Step C.

### Step C: Deploy Cloudflare Workers 5-Minute Cron Bridge (Free Tier)
```bash
cd cloudflare
npx wrangler d1 create omnisent-ai-cloud
npx wrangler kv namespace create OMNISENT_CACHE_KV
# Paste returned database_id & kv id into cloudflare/wrangler.toml
# Update APP_ORIGIN in cloudflare/wrangler.toml to https://<your-app>.vercel.app
npx wrangler d1 execute omnisent-ai-cloud --remote --file=./d1_schema.sql
npx wrangler secret put CRON_SECRET   # Must match Vercel CRON_SECRET
npx wrangler deploy
```
- Cloudflare Workers Free Tier triggers `scheduled()` every 5 minutes (`*/5 * * * *`), calls `POST https://<your-app>.vercel.app/api/cloud/cron` with `x-cron-secret`, records telemetry in D1/KV, and delivers Web Push alerts to Android/Desktop devices even when all apps/browsers are closed.

### Step D: Install on Android Chrome
1. Open the deployed HTTPS domain in **Chrome for Android**.
2. Tap **Install App / Cài đặt PWA** (or Chrome menu -> *Add to Home screen / Install app*).
3. In **Sàn & Bảo mật -> Always-On Cloud Engine & Web Push**, tap **Bật Web Push (Android/Desktop)** to register the device subscription.

---

## 3. Single-Node Persistent Mode (Local Development / Docker / Cloud Run)
```bash
npm ci
npm run lint
npm run build
NODE_ENV=production node server.ts
```
Serves `dist/` + `sw.mjs` + `/ws` & `/ws/live-voice` WebSockets + local SQLite WAL (`.data/omnisent.db`) + internal scheduler (`PERSISTENT_NODE_LOOP`).
