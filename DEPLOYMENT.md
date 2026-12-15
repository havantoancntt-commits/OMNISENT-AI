# Deployment Guide

## 1. Local & Container Node.js Deployment

1. Install dependencies: `npm ci`
2. Configure environment: set `VAULT_ENCRYPTION_KEY`, `OMNISENT_ADMIN_TOKEN`, `ALLOWED_ORIGIN` (if browser runs on another origin), and `OMNISENT_LIVE_EXECUTION_ENABLED="false"`.
3. Build client assets & PWA service worker: `npm run build`
4. Start server on port `3000`: `npm run start` (`node server.ts` on Node `>=22.18` native TypeScript strip-types) or `npx tsx server.ts`.

## 2. Vercel Serverless + Cloudflare Cron Worker (Zero-VPS Architecture)

- `vercel.json` routes `/api/(.*)` to `/api/index` (`maxDuration: 30`) and serves SPA static routes from `dist/`.
- Strict `Cache-Control: private, no-store, no-cache, must-revalidate, proxy-revalidate` headers prevent stale authenticated API or manifest responses while public market GET routes use `s-maxage=5, stale-while-revalidate=15`.
- Because serverless instances do not sustain inbound WebSockets (`wsSupported: false`), the PWA automatically switches to fast `GET /api/sync/bootstrap` polling paired with Direct OKX Public WebSocket market ticks, and `cloudflare/worker.ts` executes autonomous cron tasks every 5 minutes via `CRON_SECRET` even when user devices are offline.
- **Required Cloud Dependencies for Multi-Instance Serverless**: Provision managed PostgreSQL (`DATABASE_URL` + apply `server/migrations/postgres/001`–`004` via `POST /api/admin/db/migrate`) and Upstash Redis (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`), plus `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `CRON_SECRET` and real `cloudflare/wrangler.toml` IDs (`D1`, `KV`, `APP_ORIGIN`).

## 3. Pre-Production Security & Release Gate Checklist

- [ ] `OMNISENT_ADMIN_TOKEN` (>= 16 chars) and `VAULT_ENCRYPTION_KEY` (>= 16 chars) configured
- [ ] `ALLOW_UNAUTH_DEV` is **unset / empty**
- [ ] `OMNISENT_LIVE_EXECUTION_ENABLED` is `"false"`
- [ ] `node scripts/verify-prod-config.mjs --strict` exits `0` (zero Cloudflare placeholders & all 9 required prod secrets set)
- [ ] `npm run typecheck`, `npm run lint`, full `148 / 148` test suite, `npm audit --omit=dev --audit-level=high`, and `npm run build` pass in CI
- [ ] HTTPS enforced with valid `APP_URL` / `ALLOWED_ORIGIN`

