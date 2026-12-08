# OMNISENT-AI — Master Engineering, Security, Quant & Production Audit Report

## Scope & Methodology
Full-stack static and runtime audit across:
- Runtime entrypoints, build & serverless deployment config (`package.json`, `vite.config.ts`, `tsconfig.json`, `vercel.json`, `api/index.ts`, `cloudflare/worker.ts`, `cloudflare/wrangler.toml`, `.env.example`, `.github/workflows/ci.yml`)
- Backend HTTP/WebSocket server, RBAC, session management, encryption, Always-On Cloud Engine, Web Push crypto, and market feed (`server.ts`, `server/security.ts`, `server/db.ts`, `server/dbAdapter.ts`, `server/pgRepository.ts`, `server/cloudEngine.ts`, `server/webPushCrypto.ts`, `server/notificationHub.ts`, `server/cryptoVault.ts`, `server/exchangeAuth.ts`, `server/marketFeed.ts`, `server/executionAdapter.ts`, `server/geminiService.ts`)
- Database schemas & migrations (`server/migrations/sqlite/001_v2_enterprise_schema.sql`, `server/migrations/postgres/001–004`, `cloudflare/d1_schema.sql`)
- Quantitative, risk, order-lifecycle, cloud task rules, and PWA offline-first modules (`src/engine/*`, `src/sw.ts`, `src/pwa/indexedDbStore.ts`, `src/pwa/PWAContext.tsx`, `src/lib/apiClient.ts`, `src/App.tsx`, `src/components/*`)

---

## Architecture Before vs. After Zero-VPS Serverless Upgrade

| Dimension | Before Upgrade (Legacy Baseline) | After Upgrade (Zero-VPS Serverless Cloud & Always-On) |
|---|---|---|
| **Background Execution** | Coupled primarily to `server.ts` in-process timers (`WORKER_OFFLINE` on pure serverless unless `/api/auto-trade/cron` poked manually) | Decoupled **Always-On AI Engine** (`server/cloudEngine.ts` + `src/engine/cloudTaskEngine.ts`): persistent `ai_tasks`, `ai_task_queue` (priority + exponential backoff + `DEAD_LETTER`), `ai_results`, triggered by **Cloudflare Workers Cron (`*/5 * * * *`)** and **Vercel Cron** (`vercel.json` -> `/api/cloud/cron`) |
| **Database & Edge State** | SQLite WAL + Postgres v1–v3 (`pgRepository`) without cloud task queue, quota metering, or push persistence | **Database v4**: `user_settings`, `ai_tasks`, `ai_task_queue`, `ai_results`, `system_events`, `execution_logs`, `usage_metrics`, `web_push_subscriptions` across SQLite, PostgreSQL (`004_always_on_cloud_engine.sql` with RLS), and Cloudflare D1/KV (`cloudflare/d1_schema.sql`) |
| **PWA & Offline Engine** | `generateSW` with basic network cache and volatile `localStorage` caches | Custom **`injectManifest` Service Worker** (`/src/sw.ts`), **IndexedDB store** (`src/pwa/indexedDbStore.ts`) with offline snapshot hydration, idempotent Background Sync outbox (`omnisent-sync-queue`), and offline fallback |
| **Notifications** | Telegram/Discord/Slack webhooks only (no browser/Android Web Push) | Native zero-dependency **RFC 8291 (`aes128gcm`) & RFC 8292 (`ES256` VAPID)** Web Push (`server/webPushCrypto.ts`, `POST /api/notifications/push/*`), SW `push` + `notificationclick` deep-linking |
| **Cost & Quota Governance** | Hourly AI call cap only | Free-First daily metering (`usage_metrics`, `AI_MAX_CALLS_PER_DAY=240`, `PUSH_MAX_PER_DAY=400`, `CLOUD_CRON_MAX_TASKS_PER_RUN=4`) surfaced live in UI |
| **Whale Transfer UX** | Tall multi-section list always expanded in Command Center | Smart **Compact Executive Summary Strip** (`defaultExpanded={false}`, toggleable via `whale-tx-expand-btn`) with top 2 urgent alerts & net buy/sell pressure bar |

---

## Findings Register (P0 – P3)

| ID | Severity | File & Location | Description & Root Cause | Real-World Impact | Remediation Applied | Verification Test |
|---|---|---|---|---|---|---|
| **AUD-001** | **P0** | `server.ts`, `src/lib/apiClient.ts` | WebSocket connections (`/ws`, `/ws/live-voice`) accepted/appended `?token=` query strings. | Bearer tokens leaked into proxy/CDN access logs and browser history. | Switched `/ws` & `/ws/live-voice` to first-frame JSON `{ type: 'AUTH', token }`, rejected `?token=` with HTTP `401`, enforced fail-closed `1008`. | `server/security.test.ts` WS auth integration test |
| **AUD-002** | **P0** | `server/dbAdapter.ts`, `server.ts` | Unimplemented PostgreSQL status flags & RAM-only sessions. | Restarted/serverless processes lost sessions and lacked Postgres pooling/locks. | Real `pg.Pool`, SQLite/Postgres `auth_sessions`, Upstash Redis REST replication & distributed lock (`acquireDistributedLock`). | `server/security.test.ts` Postgres negative probe & session tests |
| **AUD-003** | **P1** | `server/db.ts`, `server/migrations/postgres/002_*.sql` | `audit_logs` lacked DB-level append-only immutability triggers. | Audit records could be modified/deleted if query paths were abused. | SQLite `BEFORE UPDATE`/`DELETE` abort triggers & Postgres `reject_audit_mutation()`. | `server/security.test.ts` trigger test |
| **AUD-004** | **P1** | `server.ts` | Scheduler lacked heartbeat telemetry, locking, and cron secret protection. | Multi-instance serverless cron overlapped or lacked auth. | Added `schedulerState`, distributed locking, `CRON_SECRET`-protected `/api/auto-trade/cron` & `/api/cloud/cron`. | `server/security.test.ts` + `server/cloudEngine.test.ts` |
| **AUD-005** | **P2** | `CommandCenter.tsx`, `server.ts`, `index.html`, `PWAContext.tsx` | Cold load transferred `15.58 MB` (FCP `1,776ms`). | Slow mobile load before interactive UI. | Idle-deferred `Workspace3D`, non-blocking fonts, 2-stage bootstrap, idle SW registration. | Measured Chromium FCP `1,776ms -> 880ms` |
| **AUD-006** | **P2** | `src/engine/indicators.ts`, `server/marketFeed.ts` | `NaN`/`Infinity` propagation & sub-80ms WS duplicate ticks. | Distorted indicators or redundant CPU work. | `cleanFiniteSeries` guards + monotonic WS clock & sub-80ms dedupe. | `src/engine/engine.test.ts` & `server/audit.test.ts` |
| **AUD-007** | **P3** | `vite.config.ts`, `CommandCenter.tsx`, `server.ts` | Vite `__dirname` warning, duplicate `$$`, raw token compare. | Build warning and minor UI/logging flaws. | `import.meta.dirname`, `timingSafeTokenEqual`, `logStructuredEvent`. | `npm run build` & `npm run lint` |
| **AUD-008** | **P1** | `server/pgRepository.ts`, `003_*.sql`, `server/db.ts` | Missing transactional write-through replication & cold hydration for Postgres. | Serverless instances did not sync mutations/hydrate from Postgres. | Parameterized `pgRepository.ts`, `ensureColdStartHydratedOnce`, `/api/admin/db/migrate\|sync`. | `server/audit.test.ts` |
| **AUD-009** | **P1** | `server/db.ts`, `server.ts`, `PortfolioRisk.tsx` | Missing SHA-256 hash chain on `audit_logs` & pre-reset trade outcome leaks. | Pre-reset outcomes skewed Kelly sizing; lacked tamper detection. | Added `prev_hash`/`record_hash` SHA-256 chain (`GET /api/audit-logs/verify`), `ledgerEpoch` scoping, verified track record. | `server/audit.test.ts` |
| **AUD-010** | **P1** | `server/security.ts`, `server/db.ts`, `server.ts` | `/api/auth/login` lacked multi-minute brute-force lockout & global session revocation. | Brute-force windows reset every 60s. | 5-failure/15m -> 5m lockout (`CRITICAL` audit), `/api/auth/revoke-all`, `/api/auth/rotate-passphrase`. | `server/security.test.ts` |
| **AUD-011** | **P2** | `indicators.ts`, `priceFeedGuard.ts`, `marketFeed.ts` | Wilder ADX tail handling, unbounded WS meta map, unvalidated candle stitching. | Phantom wicks or gradual map growth. | Wilder DX smoothing, `validateCandleSeriesIntegrity`, bounded map `(320)`. | `src/engine/engine.test.ts` |
| **AUD-012** | **P2** | `ExchangeSecurityHub.tsx`, `server.ts` | Stale client RAM token on `revoke-all`, raw catch strings. | Minor stale UI token & error message exposure. | Cleared RAM token, passphrase rotation UI, wrapped errors with `redactSecrets()`. | `server/security.test.ts` + Chromium |
| **AUD-013** | **P1** | `src/sw.ts`, `server/cloudEngine.ts`, `cloudflare/worker.ts` | App relied on local browser/in-memory loops; closing Android PWA paused scanning/alerts. | Users closing mobile PWA missed whale/signal alerts and AI scheduling. | Built Always-On Cloud Task Queue (`ai_tasks`, `ai_task_queue`, `ai_results`), Cloudflare Workers Cron (`*/5 * * * *`), Vercel Cron, `injectManifest` SW, IndexedDB outbox. | `server/cloudEngine.test.ts` + `vite build` (`dist/sw.mjs`) |
| **AUD-014** | **P1** | `server/webPushCrypto.ts`, `server/notificationHub.ts` | No Web Push delivery or push subscription SSRF checks; risk of private endpoint probing. | Missing Android push notifications or SSRF via malicious push endpoint URLs. | Implemented RFC 8291 (`aes128gcm`) & RFC 8292 (`ES256` VAPID) in pure Node `crypto`, strict HTTPS + private-IP SSRF guard (`validateWebPushEndpoint`), auto-disable after 3 permanent delivery failures. | `server/cloudEngine.test.ts` (crypto & SSRF tests) |
| **AUD-015** | **P2** | `WhaleTransferPanel.tsx`, `ExchangeSecurityHub.tsx` | Mobile (`390x844`) KPI card overflow (`PERSISTENT_NODE_LOOP`), clipped task table buttons, and truncated net-pressure status in Whale strip. | Android layout clipping and unreadable status text. | Vertical KPI card stacking (`flex-col` in Whale strip, responsive `sm:grid-cols-2 lg:grid-cols-4` + `hidden sm:table-cell` mobile table adaptation in Cloud Engine panel). | Playwright Round 2 Desktop `1440x900` & Android `390x844` (`overflowX = 0`) |

---

## Inherited Safety Invariants Preserved
- Default execution mode remains strictly **`PAPER`** with `OMNISENT_LIVE_EXECUTION_ENABLED="false"`.
- Deterministic Risk Engine + pre-trade re-quoting (`validateLiveRequotedAutoOrder`) veto stale feeds (`> 30s` / `> 15s`), missing SL/TP, excess leverage (`> 3x`), and duplicate exposures.
- Zero-Withdrawal Exchange API Vault guard rejects keys with withdrawal/transfer permissions before AES-256-GCM encryption.
- Service Worker does **not** run infinite 24/7 loops; Always-On work executes exclusively in the backend via Cloud Schedulers.
