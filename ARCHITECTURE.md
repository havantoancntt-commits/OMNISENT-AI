# OMNISENT-AI — System Architecture

## 1. High-Level Topology

- **Client SPA & PWA (`src/`)**: React 19 + TypeScript + Tailwind CSS + lazy-loaded Three.js 3D Trading Floor (`Workspace3D`) + D3.js Equity/PnL charts + VitePWA (`vite-plugin-pwa` with `NetworkFirst` navigation & `NetworkOnly` `/api/*`).
- **Fast Cold-Load Pipeline**:
  - Non-render-blocking font loading (`index.html`).
  - Two-stage bootstrap (`GET /api/sync/bootstrap` fast hydration followed by background `?full=1` agents/signals/logs fetch and WebSocket `/ws` live upgrade).
  - Idle-deferred 3D WebGL bundle initialization (`CommandCenter.tsx`) and Service Worker activation (`PWAContext.tsx`).
- **API & WebSocket Server (`server.ts`, `api/index.ts`)**:
  - Express + `ws` dual-server exposing public market data, authenticated quant/risk/execution endpoints, autonomous 9-gate scheduler (`node` timer + external `/api/auto-trade/cron`), and role-scoped WebSocket streams (`/ws`, `/ws/live-voice`) authenticated via HTTP headers or first-frame JSON `{ type: 'AUTH', token }`.
- **Database & Distributed Coordination (`server/dbAdapter.ts`, `server/db.ts`)**:
  - Primary local operational persistence via SQLite WAL with automated corruption quarantine/recovery, 10 operational indexes, persistent `auth_sessions`, and append-only `audit_logs` triggers.
  - Real `pg` PostgreSQL `Pool`, transaction helper, migration runner (`server/migrations/postgres/*.sql`), and Upstash Redis REST session/lock/rate-limit adapter (`server/security.ts`, `server/dbAdapter.ts`) ready for managed cloud provisioning.
- **Execution Safety Boundary**:
  - Boot & reset mode strictly defaults to **`PAPER`**.
  - **`LiveExchangeExecutionAdapter`** (`server/executionAdapter.ts`) remains fail-closed while `OMNISENT_LIVE_EXECUTION_ENABLED="false"`.
  - **`PaperSimulatedExecutionAdapter`** routes all orders through contract precision normalization (`src/engine/precision.ts`), the deterministic Risk Engine (`src/engine/riskEngine.ts`), pre-trade live re-quoting (`validateLiveRequotedAutoOrder`), and the 13-state order lifecycle state machine (`src/engine/orderStateMachine.ts`).

## 2. Quant, Data Quality & Multi-Agent Pipeline

1. **Market Data & Quality Engine (`server/marketFeed.ts`, `src/engine/priceFeedGuard.ts`)**:
   - Multi-exchange ingestion across Binance Spot/FAPI, Bybit V5, OKX, Gate.io, Kraken, and Coinbase with per-host circuit breakers, monotonic WS timestamp validation, sub-80ms duplicate tick suppression, crossed-book rejection, and 5-tier feed classification (`LIVE`, `AGING`, `STALE`, `OFFLINE`, `ERROR`).
2. **Causal Quantitative Engine (`src/engine/*`)**:
   - NaN/Infinity-sanitized indicators (`indicators.ts`), Huber-robust adaptive Kalman filter, interval-aware Garman-Klass volatility, VPIN & L2 micro-price, CUSUM breakout detection, Conformal calibration, Cross-venue basis radar, Monte Carlo CVaR 99% guard, and strict causal historical backtesting (`backtester.ts`).
3. **Adversarial Multi-Agent Council (`src/engine/multiAgentPipeline.ts`)**:
   - 19 specialized agents debating across 7 structured steps (`Propose -> Challenge -> Verdict`), independently audited by Risk Engine veto gates and tracked with empirical Vector Regime Memory (`vectorMemory.ts`).
