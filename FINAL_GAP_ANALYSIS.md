# FINAL GAP ANALYSIS — OMNISENT AI ZERO-VPS & PRODUCTION AUDIT

- **Inspected Repository**: `https://github.com/havantoancntt-commits/OMNISENT-AI`
- **Baseline GitHub Commit Inspected**: `2a726c18698cb1b70a62f42ef88df7f38e714071` (`feat(notifications): add web push subscriptions and CI validation checks`)
- **Workspace Condition**: Local container workspace had code corresponding to commit `2a726c18698cb1b70a62f42ef88df7f38e714071` (without `.git` directory). Code-level remediations were implemented and verified directly against the local runtime and built `dist/` bundle.
- **Overall Classification**: **NOT PRODUCTION READY** (Code-level defects closed; external Zero-VPS cloud bindings remain `BLOCKED`).

---

## 1. Classification Legend
- `PASS`: Executed and verified against runnable code, tests, HTTP calls, or live headless Chromium.
- `FAIL`: Broken logic, unsafe default, or regression detected.
- `BLOCKED`: Requires externally provisioned credentials/infrastructure (`DATABASE_URL`, `UPSTASH_REDIS_REST_*`, Cloudflare Worker/D1/KV deployment, `VAPID_*` env keys, `CRON_SECRET`, Vercel project env) unavailable inside this container.
- `NOT TESTED`: Requires hardware/external setup not reachable from container (e.g., physical Android Chrome delivery while PWA is terminated).

---

## 2. Architecture & Component Gap Matrix (Pre-Closure vs Post-Closure)

| Area | Finding / Gap on Baseline `2a726c18...` | Severity | Post-Closure Action | Current Status |
|---|---|---|---|---|
| **PostgreSQL Migration Ordering** | `listPostgresMigrationFiles()` matched `^\d+_.*\.sql$`, so `001_rollback.sql` matched as a forward migration AND `appliedSet.add(version)` was missing inside the transaction loop (`server/dbAdapter.ts`). Missing `002_rollback.sql`–`004_rollback.sql`. | Critical | Filtered out `/_rollback\.sql$/i`, added `appliedSet.add(version)`, added `002_rollback.sql`–`004_rollback.sql`, covered with unit test (`cloudEngine.test.ts` Test 10). | **PASS** (Static & unit verified; live Postgres execution **BLOCKED**) |
| **Zero-VPS Truthful Health Reporting** | `/api/cloud/status` could report `SERVERLESS_READY` on `VERCEL=1` even when `DATABASE_URL`, `UPSTASH_REDIS_REST_*`, `CRON_SECRET`, or `cloudflare/wrangler.toml` bindings were missing/placeholder. | Critical | Added `inspectCloudInfraReadiness()` in `server/dbAdapter.ts`; `/api/cloud/status`, `/api/health`, and `cloudflare/worker.ts /health` now report `SERVERLESS_BLOCKED` / `BLOCKED` and enumerate exact `zeroVpsBlockers`. | **PASS** |
| **Cloudflare Worker Placeholders** | `cloudflare/wrangler.toml` still contains `APP_ORIGIN = "https://your-omnisent-app.vercel.app"`, `database_id = "REPLACE_WITH_D1_DATABASE_ID"`, `id = "REPLACE_WITH_KV_NAMESPACE_ID"`. `cloudflare/worker.ts` attempted `fetch` even on placeholder origin. | High (External Blocker) | Added runtime guard in `cloudflare/worker.ts` refusing dispatch on placeholder `APP_ORIGIN` or missing `CRON_SECRET`, added `scripts/verify-prod-config.mjs` detector; actual Worker deployment/bindings remain unprovisioned. | **BLOCKED** |
| **Vercel Serverless Cold-Start Auth Hydration** | `ensureColdStartHydratedOnce()` ran AFTER RBAC auth middleware in `server.ts`, risking 401 on fresh serverless cold starts before sessions/admin credentials hydrated from PostgreSQL. | High | Moved `ensureColdStartHydratedOnce(db, 2000)` middleware ahead of all `/api/*` RBAC guards (`server.ts:331-337`) and flushed critical Postgres replication writes synchronously on VAPID/Push routes. | **PASS** (Cold-start live Postgres **BLOCKED**) |
| **PWA IndexedDB Snapshot & Outbox Sync** | `saveTelemetrySnapshotIdb` & `loadTelemetrySnapshotIdb` in `src/pwa/indexedDbStore.ts` had zero callers in `src/App.tsx`; `enqueueOfflineMutation` did not strip auth headers before IndexedDB write; `flushOfflineOutbox` lacked dynamic runtime Bearer injection and dropped 401 items permanently. | High | Wired `saveTelemetrySnapshotIdb` & boot `loadTelemetrySnapshotIdb` in `src/App.tsx`; added `sanitizeOutboxHeaders` (strips `Authorization`/`X-Admin-Token`/`Cookie`/`X-API-Key`), enforced `X-Idempotency-Key` + dynamic `getAuthToken()` header callback on replay, retained `401`/`403` up to `MAX_OUTBOX_RETRIES=8`. | **PASS** |
| **Workspace Export/Import Integrity** | `POST /api/sync/workspace-import` accepted payload without verifying `integrityHash` emitted by `/api/sync/workspace-export`. | Medium | Enforced SHA-256 verification on `integrityHash` in `server.ts` (`400 INTEGRITY_MISMATCH` on mismatch) and verified with HTTP test (`cloudEngine.test.ts` Test 12). | **PASS** |
| **CI ESLint & Verification Coverage** | `npm run lint` in `.github/workflows/ci.yml` was an alias for `tsc --noEmit` (no actual ESLint AST/Hooks check, no placeholder check, no dev audit check). | Medium | Installed ESLint v10 + `@babel/eslint-parser` + `eslint-plugin-react-hooks`, separated `typecheck` vs `lint` (`eslint .`), added `scripts/verify-prod-config.mjs`, updated `.github/workflows/ci.yml`. | **PASS** |
| **Managed PostgreSQL & Redis Provisioning** | `DATABASE_URL`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` are unset in runtime environment. | Critical | Cannot provision paid/external Neon/Supabase/Upstash accounts inside container; fallback runs SQLite WAL + in-memory rate-limit/lock. | **BLOCKED** |
| **Cloudflare Cron / D1 / KV Live Execution** | Worker not deployed via `wrangler deploy`; `CRON_SECRET` secret not set in environment or Cloudflare Secrets. | Critical | External Wrangler CLI authentication + Cloudflare account provisioning required. | **BLOCKED** |
| **Web Push Live Android Delivery** | Browser E2E offline SW & local VAPID generation passed, but real FCM/Android Chrome delivery when PWA is killed requires deployed HTTPS + Android device + env VAPID secrets. | High | Live end-to-end Android push test cannot be executed in headless Linux container. | **NOT TESTED** |
| **Production Backup & Restore Drill** | Rollback SQL scripts (`001`–`004`) exist and `/api/sync/workspace-export` + `workspace-import` pass locally, but automated managed PostgreSQL backup/restore drill requires live Postgres instance. | High | Live Postgres restore verification pending `DATABASE_URL` provisioning. | **BLOCKED** |
| **Npm Dependency Vulnerabilities** | `npm audit --omit=dev` = 0; full dev toolchain `npm audit` = 6 (`1 critical cross-spawn`, `4 moderate glob/minimatch/vite-plugin-pwa/workbox-build`, `1 low esbuild`). | Low (Dev-Only) | Documented in CI and `SECURITY_VERIFICATION_REPORT.md`. | **PASS** (Runtime prod deps 0 vulns) |

---

## 3. Code Changes Verified Since Baseline `2a726c18...`
- `server/dbAdapter.ts` (safe rollback filtering, `appliedSet.add`, `inspectCloudInfraReadiness()`)
- `server/migrations/postgres/002_rollback.sql`, `003_rollback.sql`, `004_rollback.sql`
- `server/webPushCrypto.ts` & `server/db.ts` (`critical: true` PG queue priority for VAPID & push subscriptions)
- `server/cloudEngine.ts` & `src/engine/types.ts` (`SERVERLESS_BLOCKED` & truthful `zeroVpsReadiness` + `zeroVpsBlockers`)
- `server.ts` (cold-start hydration before RBAC middleware, sync PG flush on VAPID/Push routes, SHA-256 `workspace-import` check, `/api/health` readiness bindings)
- `cloudflare/worker.ts` (refuse placeholder `APP_ORIGIN` and missing `CRON_SECRET`, `/health` returns `status: 'BLOCKED'` on missing bindings)
- `src/pwa/indexedDbStore.ts`, `src/pwa/PWAContext.tsx`, `src/App.tsx` (IndexedDB snapshot persistence & hydration, auth header sanitization, `X-Idempotency-Key` + dynamic runtime auth replay)
- `eslint.config.mjs`, `scripts/verify-prod-config.mjs`, `package.json`, `.github/workflows/ci.yml`, `src/engine/symbolSearch.ts`
- `server/cloudEngine.test.ts` & `src/engine/engine.test.ts` (new regression tests)
