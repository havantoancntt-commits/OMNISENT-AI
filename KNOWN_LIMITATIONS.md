# Known Limitations, Free-First Quotas vs. Paid Tiers & Honest Constraints

## 1. Free-First vs. Paid Cloud Tier Breakdown (No "Free Forever" Claims)

OMNISENT AI is architected to start **Zero-VPS & Free-First**, using built-in daily quota caps (`usage_metrics` table) to prevent accidental billing spikes:

| Service / Capability | Free Tier Allowance (Typical Provider Limits) | Built-in App Guardrail | Paid Tier / Overage Conditions |
|---|---|---|---|
| **Cloudflare Workers + Cron + D1 + KV** | Workers Free: `100,000 req/day`, up to `5` Cron Triggers (`*/5 * * * *`), D1 `5 GB` storage / `5M` rows read/day, KV `1,000` writes/day | `cloudflare/worker.ts` runs every `5` min (`288` cron triggers/day, ~1 KV write & ~2 D1 queries/run — safely inside free tier) | Workers Paid ($5/mo+) required only if exceeding 100k req/day, 10ms CPU time/worker, or KV write caps |
| **Vercel Frontend + Serverless API** | Hobby Free: `100 GB` bandwidth/mo, Serverless invocations subject to Hobby limits, **`1` daily Cron Job** | Daily maintenance cron (`0 3 * * *`) in `vercel.json`; offload 5-minute triggers to Cloudflare Workers Free | Vercel Pro ($20/mo/seat) required for commercial team seats, >10s/configurable maxDuration >Hobby caps, or frequent native Vercel Crons |
| **Managed PostgreSQL (Supabase / Neon)** | Free tier (e.g., Supabase `500 MB` DB, pauses after 7 days inactivity if unused; Neon `0.5 GB` compute-hour cap) | `RETENTION_PRUNE` auto-deletes expired `ai_results` & `execution_logs`/`system_events` > 7 days (`retentionDays`) to control storage growth | Paid plan ($19–$25/mo+) needed if DB exceeds 500 MB, requires dedicated compute/no auto-pause, or higher concurrent connections |
| **Upstash Redis REST** | Free tier (~`10,000` commands/day) | Used for distributed locks & sliding-window rate limits only (`InMemoryRateLimitStore` fallback locally) | Pay-as-you-go charges apply once daily Redis command quota is exceeded |
| **Gemini AI API (`GEMINI_API_KEY`)** | Google AI Studio Free Tier has strict RPM/RPD limits and rate throttling | **`AI_MAX_CALLS_PER_DAY=240`**, `AI_MAX_CALLS_PER_HOUR=120`, `AI_MAX_CONCURRENT=3`, heuristic/rule fallback when quota nears ceiling | Billing enabled (Pay-as-you-go) required for higher RPM/RPD throughput, Gemini Live audio scale, or commercial SLA guarantees |
| **Web Push (RFC 8291/8292 VAPID)** | Browser push relays (FCM/Mozilla/Apple Web Push) charge **$0** for standard VAPID web push | **`PUSH_MAX_PER_DAY=400`** cap in `usage_metrics` + auto-disable broken endpoints (`>= 3` failures) | Provider throttling if sending spam bursts; custom native mobile FCM SDKs optional later |

---

## 2. Honest Technical Constraints & Realities

1. **Service Workers Do NOT Run 24/7 When Closed**:
   - Mobile OSes (Android Chrome / iOS Safari) freeze or terminate Service Workers seconds after a tab/PWA closes.
   - OMNISENT AI does **not** use fake background loops in `src/sw.ts`. True "Always-On" scanning and alerting when the phone screen is off relies on **external Cloud Cron (`cloudflare/worker.ts` / Vercel Cron) -> `POST /api/cloud/cron` -> Web Push (`push` event wakes device briefly to display notification)**.
   - While in local single-node dev (`server.ts`), runtime reports `PERSISTENT_NODE_LOOP`; on pure Vercel serverless, scheduled autonomy depends on external Cron invokes (`SERVERLESS_CLOUD_CRON`).

2. **Ephemeral Serverless State Without `DATABASE_URL` & `VAPID_*` Keys**:
   - On local single-node (`server.ts`), `.data/omnisent.db` SQLite persists across restarts and auto-generates VAPID keys.
   - On stateless Vercel serverless deployments, `/tmp` or local SQLite resets on cold starts unless `DATABASE_URL` (PostgreSQL), `UPSTASH_REDIS_REST_*`, `CRON_SECRET`, and persistent `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` are configured in environment secrets.

3. **Real-Money Execution Remains Locked (`OMNISENT_LIVE_EXECUTION_ENABLED="false"`)**:
   - Paper trading is strictly enforced by default. Production live exchange execution requires external testnet certification and explicit operator risk opt-in.

4. **External Cloud Verification Pending User Credentials**:
   - Local unit/integration tests, TypeScript check, production build (`dist/sw.mjs`), and headless Chromium desktop/Android layout checks all passed in this environment; remote Vercel/Cloudflare/Supabase/FCM deployment checks await cloud provisioning using `DEPLOYMENT_GUIDE.md`.
