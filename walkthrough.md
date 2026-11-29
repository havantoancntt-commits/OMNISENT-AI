# OMNISENT AI — System-Wide Audit, Hardening & Enterprise Upgrade Walkthrough

## Security Summary

### Reviewed Files
- `/.gitignore`, `/.npmrc`, `/.env.example`, `/package.json`, `/package-lock.json`, `/vercel.json`, `/api/index.ts`, `/.github/workflows/ci.yml`
- `/server.ts`, `/server/security.ts`, `/server/db.ts`, `/server/dbAdapter.ts`, `/server/executionAdapter.ts`, `/server/cryptoVault.ts`, `/server/exchangeAuth.ts`, `/server/geminiService.ts`, `/server/marketFeed.ts`, `/server/wsSafety.ts`
- `/server/migrations/sqlite/001_v2_enterprise_schema.sql`, `/server/migrations/postgres/001_initial.sql`, `/server/migrations/postgres/001_rollback.sql`
- `/server/audit.test.ts`, `/server/security.test.ts`, `/src/engine/engine.test.ts`
- `/src/lib/apiClient.ts`, `/src/engine/precision.ts`, `/src/engine/orderStateMachine.ts`, `/src/engine/types.ts`, `/src/engine/riskEngine.ts`, `/src/engine/autoExecutionEngine.ts`, `/src/engine/multiAgentPipeline.ts`, `/src/engine/positionMetrics.ts`, `/src/engine/priceFeedGuard.ts`, `/src/pwa/directPriceSync.ts`, `/src/pwa/syncReconciliation.ts`, `/src/pwa/pwaHelpers.ts`, `/src/pwa/PWAContext.tsx`
- `/src/main.tsx`, `/src/App.tsx`, `/src/components/AppErrorBoundary.tsx`, `/src/components/CommandCenter.tsx`, `/src/components/ActivePositionsPanel.tsx`, `/src/components/PortfolioRisk.tsx`, `/src/components/MarketScanner.tsx`, `/src/components/SmartRunControl.tsx`, `/src/components/AgentControlCenter.tsx`, `/src/components/QuantLab.tsx`, `/src/components/ExchangeSecurityHub.tsx`, `/src/components/FullMarketRadar.tsx`, `/src/components/CoinSearchModal.tsx`, `/src/data/companyProfile.ts`, `/src/i18n/translations.ts`
- `/README.md`, `/SECURITY.md`, `/ARCHITECTURE.md`, `/DATABASE.md`, `/ENVIRONMENT.md`, `/DEPLOYMENT.md`, `/TESTING.md`, `/AUDIT_REPORT.md`, `/REPAIR_REPORT.md`

### Issues Resolved
1. **Authentication, RBAC & In-Memory Browser Session Security (`/server/security.ts`, `/server.ts`, `/src/lib/apiClient.ts`, `/src/App.tsx`)**
   - Added HMAC-signed stateless session cookies and JWT/Bearer verification with explicit operator role claims (`SYSTEM_ADMIN`, `RISK_OFFICER`, `TRADER`, `VIEWER`), constant-time token comparison, and optional `OMNISENT_OPERATOR_PASSWORD` / `OMNISENT_ADMIN_TOKEN` enforcement (`DEV_OPEN` in local unconfigured dev mode; fail-closed in production).
   - Centralized all frontend REST and WebSocket requests through `/src/lib/apiClient.ts` (`apiFetch`, `buildAuthenticatedWsUrl`), holding operator session credentials strictly in JavaScript runtime memory (never in `localStorage` or `sessionStorage`) and exposing an Operator Auth Modal in the sidebar.
   - Enforced strict server-side live-trading lock defaults (`OMNISENT_LIVE_EXECUTION_ENABLED="false"`), refusing real-money execution unless explicitly unlocked on the server.

2. **Safe Paper-First Boot State & Explicit Simulation Transparency (`/server.ts`, `/src/App.tsx`, `/src/components/CommandCenter.tsx`, `/src/components/ActivePositionsPanel.tsx`, `/src/data/companyProfile.ts`)**
   - Switched system default boot and recovery mode from `FULL_AUTO` to `PAPER`, ensuring no unintended autonomous execution starts on initial launch.
   - Added bilingual `PAPER · MÔ PHỎNG` / `PAPER · SIMULATED` equity indicators in `CommandCenter.tsx` (with flex-wrap responsive mobile sizing so badges never clip on narrow viewports) and explicit `Est. Liq (Iso)` isolated-margin liquidation formula disclaimers in `ActivePositionsPanel.tsx`.
   - Upgraded Emergency Stop recovery into an auditable Unlock Governance flow (`confirmEmergencyReset: true` + `unlockReason >= 3 chars`), blocking accidental resets and persisting operator unlock reasons to the Audit Trail.

3. **Autonomous & Manual Order Opening Validation, Pre-Trade Re-Quoting & Concurrency Safety (`/src/engine/autoExecutionEngine.ts`, `/server/db.ts`, `/server.ts`, `/src/components/MarketScanner.tsx`)**
   - Added `validateLiveRequotedAutoOrder()` (`src/engine/autoExecutionEngine.ts`) across `FULL_AUTO` loop, `SEMI_AUTO` proposal approvals, and `ANALYZE_AND_PAPER_EXECUTE` Smart Run, enforcing live quote freshness (`<= 15s`), non-crossed Bid/Ask spreads (`<= 25 bps`), bounded price drift from the analyzed setup, unbreached SL/TP levels, tick-rounded live R:R floors, and `SPOT` 1x leverage normalization after refreshing live tickers via `refreshFreshTickerForExecution()`.
   - Enforced atomic `maxOpenPositions`, opposite-side self-hedge blocking, and duplicate `(symbol, marketType)` guards inside SQLite `openPositionAtomically()` (`server/db.ts`), excluded `REJECTED` orders from poisoning future idempotency checks, and added synchronous `submitLockRef` double-submit protection in `MarketScanner.tsx`.
   - Captured `cycleEpoch = getLedgerEpoch()` across autonomous scan cycles (`server.ts`) and cleared pending replenishment timers on `POST /api/session/reset`, `POST /api/emergency-stop`, and Auto-Pilot pause so in-flight scans can never commit zombie orders after a reset or stop.

4. **Financial Precision, 13-State Order Machine, Ledger Epoch Sync & Close Reconciliation (`/src/engine/precision.ts`, `/src/engine/orderStateMachine.ts`, `/server/executionAdapter.ts`, `/server/db.ts`, `/src/pwa/pwaHelpers.ts`, `/src/App.tsx`, `/src/components/ActivePositionsPanel.tsx`)**
   - Added deterministic banker's rounding (`roundHalfToEven`), step/tick normalization, and exact margin/fee/settlement math (`DEFAULT_TAKER_FEE_BPS = 5`) in `/src/engine/precision.ts`.
   - Implemented an explicit 13-state order lifecycle state machine (`ORDER_STATE_TRANSITIONS` + `transitionOrderState`) with idempotency keys, invariant guards, and `/api/execution/reconcile` drift detection (`equityDeltaUsd`, `reconciliationRequiredOrderIds`).
   - Persisted monotonic `stateRevision` and `ledgerEpoch` (rotated atomically on `resetTradingSession()`) in SQLite `app_state`, propagated `ledgerEpoch` through REST/WS/PWA telemetry snapshots, reconciled `404`/`409` close responses authoritatively (`getOrderByIdempotencyKeys`), and hardened the Smart Close confirmation dialog against backdrop drag dismissal, 1s tick reflow, and Scanner last-position settlement notice unmounting.

5. **Database Adapter, Schema Migrations & Production Fail-Closed Startup (`/server/db.ts`, `/server/dbAdapter.ts`, `/server/migrations/*`)**
   - Configured SQLite WAL mode (`PRAGMA busy_timeout = 5000`, `PRAGMA synchronous = NORMAL`, `PRAGMA foreign_keys = ON`), automatic corruption quarantine/recovery (`openDatabaseWithRecovery()`), and graceful WAL checkpoints on exit.
   - Added `/server/dbAdapter.ts` and forward/rollback SQL migrations for SQLite (`v1 -> v2`) and PostgreSQL (`001_initial.sql`, `001_rollback.sql`), plus UTC period baseline boundaries (`getUtcDayStartMs`, `getUtcWeekStartMs`) so daily/weekly drawdown gates reset strictly on UTC calendar boundaries.
   - Enforced fail-closed Vault encryption key requirements (`VAULT_ENCRYPTION_KEY >= 16 chars`) in strict production environments and sanitized all exchange/provider error logs so secrets never leak.

6. **AI Grounding SSRF Defense, Prompt Hygiene, Cross-Venue Feed & Documentation (`/server/geminiService.ts`, `/src/engine/riskEngine.ts`, `/server/marketFeed.ts`, `/src/pwa/directPriceSync.ts`, `/.github/workflows/ci.yml`, `/*.md`)**
   - Added `isSafeExternalGroundingUrl()` in `/server/security.ts` and prompt-injection delimiters (`sanitizeUntrustedPromptText`) in `/server/geminiService.ts` alongside strict schema validation (`parseValidatedSynthesisJson`).
   - Enforced independent Risk Engine veto authority over all AI and manual trade tickets, including a fail-closed 30-second stale-feed veto (`tickerTimestampUtc <= 0` or > 30,000 ms), leverage caps (`<= 3x`), minimum R:R (`>= 1.5x`), and symbol/market-type exposure checks.
   - Hardened `/api/sync/bootstrap`, multi-exchange fallback (`Binance`, `OKX`, `Bybit`, `Gate.io`, `Kraken`, `Coinbase`), and Direct OKX Public WebSocket fallback with `$0`/`UNAVAILABLE` snapshot poisoning protection.

7. **Enterprise PWA Scaling, RBAC Read Hardening, SWR Cache, SQLite Recovery & Full-Market Win-Rate Ranking (`/vite.config.ts`, `/src/App.tsx`, `/src/components/Workspace3D.tsx`, `/src/components/FullMarketRadar.tsx`, `/src/engine/marketScreener.ts`, `/server.ts`, `/server/db.ts`, `/server/marketFeed.ts`, `/vercel.json`, `/tests/load/k6-pwa-load.js`)**
   - **Code Splitting & Mobile WebGL Optimization**: Added vendor `manualChunks` (`vendor-three`, `vendor-d3`, `vendor-lucide`, `vendor-motion`, `vendor-react`) and `React.lazy` tab loading (`Workspace3D`, `MarketScanner`, `AgentControlCenter`, `QuantLab`, `PortfolioRisk`, `ExchangeSecurityHub`), deferring Three.js (`1.3M` raw) and D3 (`123K` raw) off initial load. Tuned `Workspace3D.tsx` for mobile/low-end GPUs (`low-power` WebGL preference, mobile DPR `1`, disabled mobile shadows, ~30fps mobile RAF throttle, tab-hidden pause).
   - **API Consolidation, Gzip, Single-Flight SWR Cache & Circuit Breakers**: Consolidated initial `fetchAllState()` from 7 separate REST requests down to 1 `/api/sync/bootstrap?full=1` call; added fast `zlib.gzipSync(..., { level: 1 })` compression for JSON payloads `>= 1536` bytes on non-Vercel Node servers; separated public CDN `Cache-Control: public, max-age=3, s-maxage=5, stale-while-revalidate=15` (`Vary: Accept-Encoding`) from strict `private, no-store` headers in both `server.ts` and `vercel.json`; added single-flight SWR market scan caching (`8s` FAST / `25s` DEEP) plus per-host circuit breakers and bounded LRU caches (`MAX_CANDLE_CACHE_ENTRIES = 160`, `MAX_ORDERBOOK_CACHE_ENTRIES = 120`) in `server/marketFeed.ts`.
   - **RBAC Read Hardening & Unauthenticated Redaction**: Protected `GET /api/portfolio`, `GET /api/exchanges`, `GET /api/audit-logs`, and `GET /api/auto-trade/status` with `requireTrader`, and redacted private account/order/exchange slices inside `GET /api/sync/bootstrap` whenever authentication is configured and the caller is unauthenticated.
   - **SQLite WAL Recovery & Query Indexing**: Hardened `openDatabaseWithRecovery()` in `/server/db.ts` to purge orphaned `-wal`/`-shm`/`-journal` sidecars when the primary DB file is missing/0 bytes, cap `.corrupt.*` / `.bak.v*` backups to 2, add `temp_store = MEMORY`, `cache_size = -16000`, `wal_autocheckpoint = 1000`, create 10 targeted operational indexes, and eliminate the `NOT IN` table scan in `recordPnlSnapshot`.
   - **Full-Market High-Win-Rate Screening & React Render Fix**: Removed the 3D Room pair `<select>` dropdown (`Không gian 3D`), enhanced `buildDeepVerifiedOpportunity` / `rankDeepOpportunities` to prioritize empirical `backtestWinRatePct`, `profitFactor`, `winProbabilityPct`, HTF alignment, and `INSTITUTIONAL_A_PLUS` > `VALIDATED_A` tiering, and moved `onScanComplete` out of `FullMarketRadar.tsx`'s state-updater callback to eliminate `setState`-during-render React warnings.

8. **Installed PWA Reliability, Reverse-Proxy CORS & Full-State Synchronization (`/vite.config.ts`, `/server.ts`, `/server/security.ts`, `/server/marketFeed.ts`, `/src/pwa/PWAContext.tsx`, `/src/pwa/pwaHelpers.ts`, `/src/components/AppErrorBoundary.tsx`, `/src/main.tsx`, `/src/App.tsx`, `/src/components/SmartRunControl.tsx`)**
   - **Service Worker & Chunk Mismatch Recovery**: Switched Workbox away from stale precached `index.html` (`navigateFallback: null`) to a `NetworkFirst` (`app-shell-navigation`, 4s timeout) navigation strategy alongside `NetworkOnly` for `/api/*`, added `Cache-Control: no-cache, no-store, must-revalidate` for `index.html` plus true HTTP `404` responses for missing `/assets/*` / `.js` / `.css` paths in `server.ts`, wired `vite:preloadError` + `<AppErrorBoundary>` with `resetPwaCachesAndReload()`, and added a 1.2s post-registration `registration.update()` check in `PWAContext.tsx`.
   - **Non-Blocking Full Bootstrap & Reverse-Proxy CORS**: Added `marketFeed.peekCachedCandles()` so `GET /api/sync/bootstrap?full=1` never stalls waiting on 5 upstream candle fetches, bounded Stage-2 deep market scan execution inside `runFullMarketAlphaScan()` (`13.5s` deadline under `28s` request timeout), and updated `isOriginAllowed()` / `apiCorsMiddleware()` to respect comma-separated `X-Forwarded-Host` reverse-proxy headers so installed PWA mutations never fail preflight CORS checks.
   - **Authoritative Hydration, Retry & Agent Sync**: Fixed legacy snapshot reconciliation when `ledgerEpoch` is `null` with a higher cached `stateRevision`, passed `forceAuthoritative` on initial boot, added exponential backoff retry + periodic full-state resync + WebSocket missing-hydration trigger in `App.tsx`, persisted secret-free `agents` inside `omnisent_pwa_snapshot_v1`, returned honest sync outcomes from `syncNow()`, surfaced exact HTTP/offline diagnostics on mutation errors, and compacted mobile `3/4` Smart Run stage text so narrow screens (`390px`) keep `"Dừng"` unclipped.
   - **Deterministic Offline-to-Online Cache Recovery (`/src/pwa/syncReconciliation.ts`, `/src/pwa/directPriceSync.ts`, `/src/App.tsx`)**: Extracted pure telemetry reconciliation (`SyncTrackerState`, `createInitialSyncTracker`, `reconcileTelemetryState`, `shouldTriggerFullHydration`) out of `App.tsx`, added `preferIncomingSnapshot` support to `mergeTickerFeedSnapshots`, tracked `staleCacheRecoveryPending` across `offline`/`online`/failed-sync transitions, and added monotonic request sequence + `AbortController` superseding in `fetchAllState` so stale cached revisions, epochs, or future-skewed ticker timestamps can never block live updates after reconnecting.

### Safeguards Verified
- Independent deterministic Risk Engine + live re-quote guards veto missing SL/TP, breached levels, wide spreads (> 25 bps), price drift, leverage > 3x, R:R < 1.5x, stale quotes, duplicate pairs, and self-hedges.
- Zero-Withdrawal exchange API policy rejects credentials carrying withdrawal or transfer scopes before vault persistence.
- Live real-money execution remains server-locked (`OMNISENT_LIVE_EXECUTION_ENABLED="false"`), with `PAPER` active by default.
- Operator auth tokens reside solely in memory (`apiClient.ts`)—zero credentials persisted to browser storage.
- Protected operator read endpoints require trader session credentials when authentication is configured, and unauthenticated bootstrap responses strip sensitive portfolio/exchange/order data.
- External search grounding URLs reject private/loopback/metadata IP ranges and non-HTTPS schemes.

---

## PoC Verification

1. **Automated Unit, Audit & Security Test Suites (`62 / 62 passed, 0 failed`)**
   - Commands: `npx --yes tsx --test src/engine/engine.test.ts` (**47/47** passing), `npx --yes tsx --test server/audit.test.ts` (**4/4** passing), and `npx --yes tsx --test server/security.test.ts` (**11/11** passing).
   - Verified offline-to-online `reconcileTelemetryState` recovery (clearing stale cached `stateRevision`, `ledgerEpoch`, and skewed ticker timestamps), high-win-rate opportunity ranking (`INSTITUTIONAL_A_PLUS` > `VALIDATED_A`), RBAC read endpoint blocking, unauthenticated `/api/sync/bootstrap` private-slice redaction, public vs private `Cache-Control` separation, reverse-proxy `X-Forwarded-Host` CORS + non-blocking 19-agent bootstrap hydration, PWA secret-stripped `agents` + `ledgerEpoch` telemetry snapshot round-tripping, orphaned WAL/corrupt SQLite recovery, `validateLiveRequotedAutoOrder()` bounds, and `ledgerEpoch` atomic rotation.

2. **Dependency Audit, TypeScript Typecheck & Production PWA Build**
   - `npm audit --omit=dev --audit-level=moderate`: **0 vulnerabilities**.
   - `npm run lint` (`tsc --noEmit`): **0 TypeScript errors**.
   - `npm run build`: Clean Vite + Workbox PWA build (`dist/sw.js` verified with `NetworkOnly` `/api/*` and `NetworkFirst` `app-shell-navigation`, without stale precached `index.html`).

3. **Live Server Health, Gzip Payloads & Local Single-Node Benchmark (`http://127.0.0.1:3000`)**
   - `GET /api/health` (`200 OK`, `database.healthy: true`, `journalMode: "wal"`, `liveExchangeFeed: true`).
   - Gzip payload savings verified live:
     - `/api/sync/bootstrap?full=1`: `50,603` bytes raw -> `12,173` bytes gzip (`-75.9%`), `Cache-Control: private, no-store, no-cache, must-revalidate, proxy-revalidate`.
     - `/api/market/tickers`: `12,293` bytes raw -> `2,556` bytes gzip (`-79.2%`), `Cache-Control: public, max-age=3, s-maxage=5, stale-while-revalidate=15`.
   - Local single-process Node HTTP concurrency measurements (because `k6` CLI is not pre-installed in the container; standalone `/tests/load/k6-pwa-load.js` provided for CI/staging):
     - `GET /api/market/tickers` (`C=20`, 200 reqs): **452.0 req/s**, p50 `30.6ms`, p95 `75.2ms`, p99 `77.2ms`, `0/200` errors.
     - `GET /api/market/tickers` (`C=100`, 400 reqs): **852.6 req/s**, p50 `47.4ms`, p95 `434.6ms`, p99 `452.1ms`, `0/400` errors.
     - `GET /api/sync/bootstrap?full=1` (`C=50`, 200 reqs): **226.2 req/s**, p50 `202.2ms`, p95 `253.1ms`, p99 `399.2ms`, `0/200` errors.
     - `GET /api/health` (`C=100`, 400 reqs): **751.0 req/s**, p50 `114.6ms`, p95 `196.2ms`, p99 `495.9ms`, `0/400` errors.

4. **End-to-End Browser Verification (`playwright-cli`, Chromium)**
   - Verified Desktop (`1440x900`) and Mobile (`390x844`) viewports on `http://localhost:3000` with **0 console errors and 0 console warnings**.
   - Injected a poisoned legacy `localStorage` snapshot (`stateRevision: 9999`, `tradingMode: 'FULL_AUTO'`, missing `ledgerEpoch`) and verified reload reconciles authoritatively to `PAPER` mode and `Multi-Agent Core: 19/19`, serves `manifest.webmanifest` (`200 OK`), executes `Smart Run` with `alertCount: 0`, and preserves zero horizontal overflow (`scrollWidth: 390, innerWidth: 390`, `"Dừng"` header button fully unclipped during `3/4` execution).

5. **External Infrastructure Verification Scope**
   - **External Managed PostgreSQL (`DATABASE_URL`), External Redis (`REDIS_URL` / `UPSTASH_REDIS_REST_URL`), & Vercel Edge/Staging `k6` (`100`–`10,000` concurrent users)**: **Not runnable inside the single-node container** (`k6`, Postgres, and Redis are external to this sandbox). Staging execution using `/tests/load/k6-pwa-load.js` is required before asserting multi-thousand concurrent-user capacity.
