# MARKET DATA VALIDATION REPORT — OMNISENT AI

- **Verification Date**: 2026-12-09
- **Primary Sources**: `server/marketFeed.ts`, live local endpoint `http://localhost:3000/api/market/tickers`, `src/engine/engine.test.ts` (Integrity / Provenance tests)

---

## 1. Provenance, Freshness & Circuit Breaker Verification

| Check | Observed Mechanism / Evidence | Status |
|---|---|---|
| **Multi-Venue Real-Time Ticker Retrieval** | Live query `GET http://localhost:3000/api/market/tickers?limit=3` returned HTTP `200` with live orderbook-backed quotes (e.g., `BTC/USDT` on `Binance` at `48487.05` / `48510.755`) plus `feedHealth` and `integritySummary` provenance metadata. | **PASS** |
| **Orderbook & Exchange WebSocket Coverage** | Live Chromium terminal render (`r1-desktop.png`) showed `LIVE EXCHANGE`, `WS 16/19 · 111ms`, and `Độ tươi dữ liệu: 1ms`. | **PASS** |
| **Fail-Closed Zero-Fabrication Policy** | Verified across `engine.test.ts` (e.g. `LiquidationRadar` refuses fake SPOT Open Interest or hardcoded fallback prices; `validateCandleSeriesIntegrity` blocks stale/divergent/zero-price candles; cross-exchange spread checks reject anomalous outlier prints). | **PASS** |
| **Per-Host HTTP Circuit Breakers & Timeout Caps** | `server/marketFeed.ts` (`fetchJsonWithTimeout` lines 107+) enforces `AbortController` timeouts (`6500ms` default) and bounded circuit breaker state (`hostCircuitState`). | **PASS** |
| **Vercel Serverless SWR Caching Headers** | `vercel.json:29-35` caches read-only market endpoints safely (`public, max-age=3, s-maxage=5, stale-while-revalidate=15`) while strictly preventing proxy caching (`private, no-store...`) on account/order/auth/sync endpoints (`vercel.json:38-44`). | **PASS** |
| **Cold-Start Serverless Exchange Latency** | On ephemeral serverless functions (`VERCEL=1`), WebSocket persistent streams are unavailable across invocations (`wsSupported: false`), making edge/mobile freshness rely on REST polls + `stale-while-revalidate` and direct browser WS streams (`directPriceSync.ts`). Full serverless production latency profile cannot run in container. | **BLOCKED** (Production Serverless URL not provisioned) |

---

## 2. Adversarial Data Integrity Checks (`src/engine/engine.test.ts`)
- NaN / `Infinity` price inputs in indicators (`EMA`, `RSI`, `ATR`, `Bollinger`, `VWAP`) are sanitized cleanly without NaN propagation (`engine.test.ts` Tests 111 & 113 — **PASS**).
- Missing or `UNAVAILABLE` orderbook snapshots downgrade liquidity confidence and trigger execution gating rather than fabricating depth (`engine.test.ts` Test 108 — **PASS**).
- Micro-cap pricing (`SHIB/USDT`, `PEPE/USDT` < `1e-5`) retains full floating precision in position telemetry & backtesting (`engine.test.ts` — **PASS**).
