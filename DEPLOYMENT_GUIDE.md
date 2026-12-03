# Deployment Guide — OMNISENT-AI

## 1. Environment Variables (`.env.example`)
Required variables for staging / production:
- `NODE_ENV=production`
- `PORT=3000`
- `OMNISENT_LIVE_EXECUTION_ENABLED="false"` (fail-closed paper trading lock; do not enable live trading without audited exchange adapter certification)
- `OMNISENT_ADMIN_TOKEN` (>= 16 chars; required fail-closed in production)
- `OMNISENT_TRADER_TOKEN`, `OMNISENT_RISK_TOKEN`, `OMNISENT_EXCHANGE_TOKEN` (optional role-scoped tokens)
- `VAULT_ENCRYPTION_KEY` (>= 16 chars; required fail-closed in production to encrypt Exchange Vault secrets)
- `CRON_SECRET` (>= 16 chars; protects `POST /api/auto-trade/cron` from unauthorized triggers)
- `DATABASE_URL` (`postgresql://...`; managed PostgreSQL connection string)
- `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN` (required for distributed rate limiting, distributed sessions, and multi-instance cycle locking)
- `GEMINI_API_KEY` (server-side Gemini AI synthesis/copilot/TTS key; optional — app fails closed safely when absent)
- `APP_URL` / `ALLOWED_ORIGIN` (comma-separated allowed HTTPS origins)

---

## 2. Topology A — Persistent Single-Node Server (VPS / Docker / Cloud Run Single Instance)
Best fit for the current codebase until full async PostgreSQL ledger repository migration completes:
```bash
npm ci
npm run lint
npm run build
NODE_ENV=production node server.ts
```
- Serves `dist/` static assets + PWA `sw.js` + Express API + live `/ws` & `/ws/live-voice` WebSockets + 10s autonomous scheduler loop (`WORKER_HEALTHY`).
- Mount persistent disk storage at `.data/` (`OMNISENT_DATA_DIR=/var/data/omnisent`) for SQLite WAL durability.

---

## 3. Topology B — Serverless Web (Vercel) + External Worker / Cron
- `vercel.json` routes `/api/(.*)` -> `api/index.ts` and serves SPA assets with strict public vs private `Cache-Control`.
- Client automatically detects `wsSupported: false` and switches to HTTP polling + Direct OKX Public WebSocket.
- Background timers do not persist in serverless invocations (`schedulerState` honestly reports `WORKER_OFFLINE` unless recently triggered). Configure an external scheduler (GitHub Actions / Vercel Cron / Cloud Scheduler) to send `POST https://<domain>/api/auto-trade/cron` with header `X-Cron-Secret: $CRON_SECRET` at the desired interval, backed by `UPSTASH_REDIS_REST_*` for distributed cycle locking.
- **Note**: Full multi-instance horizontal scaling also requires finishing async query cutover of `server/db.ts` operational tables onto `server/dbAdapter.ts` PostgreSQL Pool (`DATABASE_URL`).
