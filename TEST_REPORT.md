# Test, Load Benchmark & Browser Verification Report — OMNISENT-AI

## 1. Automated Test Suites (`101 / 101 PASSED, 0 FAILED`)

| Suite | Command | Passed | Failed | Scope Covered |
|---|---|---|---|---|
| **Quant, Risk, Backtester, Sync & Indicators** | `npx --yes tsx --test src/engine/engine.test.ts` | **76** | 0 | Indicators (`NaN`/Infinity guard, Wilder ADX, VWAP), `validateCandleSeriesIntegrity` missing-candle/divergence gates, Risk Engine stale/SL/TP/leverage gates, causal Backtester, Kalman/GK/VPIN/CUSUM, Conformal calibration, Lead-Lag radar, Vector memory, 3D dialogue & bubble layout solver, PWA offline-to-online reconciliation, `apiClient` zero-URL-token & JSON `AUTH` builder |
| **Execution, Feed Guard, Ledger Integrity & PG Repo** | `npx --yes tsx --test server/audit.test.ts` | **9** | 0 | Atomic SQLite `closePositionAtomically` double-close race lock, `ledgerEpoch` rotation, rejected-order idempotency isolation, execution reconciliation parity, MARKET drift guard (`409`), `marketFeed.applyLiveQuoteTick` duplicate & stale-clock rejection, SHA-256 `audit_logs` hash-chain tamper detection, `pgRepository` parameterized transactions & hydration, `/api/analytics/verified-track-record`, `/api/audit-logs/verify`, and `/api/admin/db/*` RBAC |
| **Security, RBAC, WS Auth & Storage Adapter** | `npx --yes tsx --test server/security.test.ts` | **16** | 0 | Secret redaction, production fail-closed startup checks, 5-role RBAC matrix, `scrypt` `/api/auth/claim\|login\|logout`, brute-force `429` lockout & `CRITICAL` audit event, passphrase rotation & global `revoke-all`, SSRF grounding URL checks, CORS preflight & `X-Forwarded-Host`, Emergency-Stop governance, SQLite corruption/WAL recovery, AI vector RAG RBAC & WIN/LOSS labeling, live WS `/ws` URL-token `401` rejection & first-frame `{ type: 'AUTH', token }` upgrade, `/ws/live-voice` `1008` fail-closed closure, SQLite `audit_logs` immutability triggers, `CRON_SECRET` `/api/auto-trade/cron` guard, and unreachable PostgreSQL negative probe |

---

## 2. Static Typecheck, Production Build & Dependency Audit

- **`npm run lint` (`tsc --noEmit`)**: Passed with **0 errors**.
- **`npm run build` (`vite build`)**: Passed cleanly (Vite v8 production bundle + Workbox `sw.js`, zero `__dirname` warnings).
- **`npm audit --omit=dev --json`**: **0 production vulnerabilities** (226 prod dependencies).
- **`npm audit --json`**: 6 dev-only build toolchain advisories (`cross-spawn`, `esbuild`, `vite-plugin-pwa`, `workbox-build`, `glob`, `minimatch`).

---

## 3. Measured Cold-Load Optimization Results (Headless Chromium `playwright-cli`, `http://localhost:3000`, `1440x900`)

| Metric | Baseline (Before Repair) | Post-Repair Measured | Improvement |
|---|---|---|---|
| **First Contentful Paint (FCP)** | `1,776 ms` | **`880 ms`** | **-50.5%** |
| **First Paint (FP)** | `664 ms` | **`492 ms`** | **-25.9%** |
| **Page Load Event (`loadEventEndMs`)** | `662 ms` | **`489 ms`** | **-26.1%** |
| **Initial Network Requests** | `54` | **`42`** | **-22.2%** |
| **Initial Dev Transfer Size** | `15,577 KB (15.58 MB)` | **`7,037 KB (7.04 MB)`** | **-54.8%** |
| **Three.js Loaded Before FCP?** | Yes (`three.module.js` 6.0 MB) | **No (`null` at 2.2s; idle-loaded at `3,903 ms`)** | Deferred cleanly off critical path |
| **Console Errors / Overflow** | `0` | **`0` errors (`1440x900` & `390x844` overflowX = `0`)** | Verified |

---

## 4. Measured Local Single-Node Concurrency Benchmark (`127.0.0.1:3000`)

Executed directly via Node HTTP concurrency driver against the live restarted server (`SQLITE_WAL`, `scheduler.state = "WORKER_HEALTHY"`):

| Endpoint | Concurrency | Total Reqs | Success (200) | Rate Limit (429) / Errors | Throughput | p50 | p95 | p99 |
|---|---|---|---|---|---|---|---|---|
| `GET /api/health` | `100` | `300` | `300` | `0 / 0` | **547.3 req/s** | `88.59 ms` | `495.34 ms` | `507.40 ms` |
| `GET /api/market/tickers` | `50` | `200` | `200` | `0 / 0` | **1,000.4 req/s** | `48.56 ms` | `74.70 ms` | `80.46 ms` |
| `GET /api/sync/bootstrap` | `50` | `200` | `200` | `0 / 0` | **599.6 req/s** | `75.28 ms` | `106.31 ms` | `157.43 ms` |

- Server RSS before -> after 700 concurrent requests: `874 MB -> 895 MB` (includes in-process Vite dev middleware).

---

## 5. Tests Explicitly Not Executed in Container (`NOT VERIFIED`)
- **Live Managed PostgreSQL (`DATABASE_URL`) Migration & Transaction Failover**: Requires external Postgres server provisioning (only negative unreachable-host probe verified locally).
- **Live Managed Upstash Redis (`UPSTASH_REDIS_REST_*`) Cross-Node Locks & Rate-Limit Sync**: Requires external Upstash endpoint.
- **Distributed `500`–`1000` VU Cluster Load Test**: Only single-node local concurrency up to `100` clients ran in this environment; run `/tests/load/k6-pwa-load.js` against deployed staging clusters to certify multi-hundred/thousand VU scaling.
