# FINAL REPAIR REPORT — OMNISENT AI GAP CLOSURE

- **Target Repository**: `https://github.com/havantoancntt-commits/OMNISENT-AI`
- **Baseline Commit Inspected**: `2a726c18698cb1b70a62f42ef88df7f38e714071`
- **Scope**: Targeted, non-destructive repairs closing code-level production blockers without rewriting core business logic or altering safety defaults (`PAPER` mode & `OMNISENT_LIVE_EXECUTION_ENABLED="false"` preserved).

---

## 1. Repairs Implemented & Verified

### 1.1 PostgreSQL Migrations & Rollbacks (`server/dbAdapter.ts`, `server/migrations/postgres/`)
- **Issue**: `listPostgresMigrationFiles()` included `001_rollback.sql` (`^\d+_.*\.sql$`), and `applyPostgresMigrations()` omitted `appliedSet.add(version)`, which could execute rollback scripts on a clean database. Only `001_rollback.sql` existed.
- **Fix**:
  - Updated `listPostgresMigrationFiles()` (`server/dbAdapter.ts:262-268`) to exclude `/_rollback\.sql$/i`.
  - Added `appliedSet.add(version)` inside `applyPostgresMigrations()` (`server/dbAdapter.ts:309`).
  - Created `002_rollback.sql`, `003_rollback.sql`, and `004_rollback.sql` covering tables added in v2–v4.
- **Verification**: `server/cloudEngine.test.ts` Test 10 (**PASS**). Live database execution against managed Postgres remains **BLOCKED** without `DATABASE_URL`.

### 1.2 Truthful Zero-VPS Readiness & Fail-Closed Cloudflare Worker (`server/dbAdapter.ts`, `server/cloudEngine.ts`, `cloudflare/worker.ts`, `server.ts`, `src/engine/types.ts`)
- **Issue**: Readiness endpoints could mask missing PostgreSQL, Redis, `CRON_SECRET`, or placeholder `wrangler.toml` bindings as healthy serverless readiness.
- **Fix**:
  - Implemented `inspectCloudInfraReadiness()` in `server/dbAdapter.ts:477-566` returning `zeroVpsReadiness` (`READY | BLOCKED | LOCAL_DEV_ONLY`), per-service `cloudBindings`, and concrete `zeroVpsBlockers`.
  - Exposed readiness on both `GET /api/cloud/status` and `GET /api/health`; added `SERVERLESS_BLOCKED` mode when running serverless (`VERCEL=1`) without required bindings.
  - Updated `cloudflare/worker.ts` `dispatchCloudCronWithRetry()` to refuse triggering when `APP_ORIGIN` contains `your-omnisent-app` or lacks `https://`, or when `CRON_SECRET` is absent; `/health` now returns `status: 'BLOCKED'` until all 4 bindings are live.
- **Verification**: Live local HTTP inspection of `/api/health` & `/api/cloud/status` + `server/cloudEngine.test.ts` Tests 11 and 13 (**PASS**).

### 1.3 Serverless Cold-Start Ordering & Critical Persistence Flush (`server.ts`, `server/webPushCrypto.ts`, `server/db.ts`)
- **Issue**: `ensureColdStartHydratedOnce()` ran after RBAC checks in `server.ts`, and newly generated VAPID keys / Web Push subscriptions could sit in an async PG queue when a serverless function returned.
- **Fix**:
  - Moved `app.use('/api', ... ensureColdStartHydratedOnce(db, 2000))` before RBAC route guards (`server.ts:331-337`).
  - Marked `app_state` VAPID persistence (`server/webPushCrypto.ts:122`) and `upsertWebPushSubscription` (`server/db.ts:4108`) with `critical: true`.
  - Awaited `flushPgSyncQueue(...)` inside `/api/notifications/push/vapid-key`, `/subscribe`, and `/unsubscribe` (`server.ts`).
- **Verification**: `npm run typecheck`, `server/cloudEngine.test.ts` Tests 3–5 & 9 (**PASS**). Multi-instance cloud Postgres verification **BLOCKED**.

### 1.4 PWA IndexedDB Snapshot & Outbox Token Hygiene (`src/pwa/indexedDbStore.ts`, `src/pwa/PWAContext.tsx`, `src/App.tsx`)
- **Issue**: IndexedDB snapshot helpers (`saveTelemetrySnapshotIdb`, `loadTelemetrySnapshotIdb`) were disconnected from `src/App.tsx`; offline mutations did not strip auth headers before persistence or send `X-Idempotency-Key` + fresh memory Bearer headers on replay; background `401` errors dropped queued items prematurely.
- **Fix**:
  - Exported `sanitizeOutboxHeaders()` in `src/pwa/indexedDbStore.ts` stripping `Authorization`, `X-Admin-Token`, `Cookie`, `Set-Cookie`, and `X-API-Key` prior to IndexedDB storage.
  - Updated `flushOfflineOutbox(fetcher?, getDynamicHeaders?)` to attach `'X-Idempotency-Key'` and merge in-memory `Authorization: Bearer ...` from `PWAContext.tsx` (`getAuthToken()`), while preserving `401/403/408/429` items up to `MAX_OUTBOX_RETRIES = 8`.
  - Wired `saveTelemetrySnapshotIdb(serialized, 'latest_telemetry')` inside `persistTelemetrySnapshotThrottled` and boot-time `loadTelemetrySnapshotIdb` fallback hydration in `src/App.tsx`.
- **Verification**: `src/engine/engine.test.ts` Test 95 + Playwright headless Chromium inspection confirming `omnisent-ai-db` contains `snapshots` -> `'latest_telemetry'` (**PASS**).

### 1.5 Workspace Export/Import Tamper Detection & CI / ESLint Hardening (`server.ts`, `eslint.config.mjs`, `scripts/verify-prod-config.mjs`, `.github/workflows/ci.yml`, `package.json`, `src/engine/symbolSearch.ts`)
- **Fix**:
  - Added SHA-256 `integrityHash` verification on `POST /api/sync/workspace-import` (`server.ts:6839-6853`).
  - Added real ESLint v10 config (`eslint.config.mjs`) with `@babel/eslint-parser` (compatible with TypeScript `7.0.2`) and `eslint-plugin-react-hooks`, separated `npm run typecheck` (`tsc --noEmit`) from `npm run lint` (`eslint .`), removed unused `inspectCloudInfraReadiness` import in `server.ts`, and fixed regex escape `\-` in `src/engine/symbolSearch.ts:126`.
  - Added `scripts/verify-prod-config.mjs` (`npm run verify:config`) and hardened `.github/workflows/ci.yml`.
- **Verification**: `npm run typecheck` (`0` errors), `npm run lint` (`0` errors, 14 warnings), `compile_applet`, and `server/cloudEngine.test.ts` Test 12 (**PASS**).
