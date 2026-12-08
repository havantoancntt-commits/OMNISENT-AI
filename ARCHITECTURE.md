# OMNISENT-AI — System Architecture (Zero-VPS Serverless Cloud & Always-On PWA)

## 1. High-Level Topology

OMNISENT AI operates as an **Offline-First Progressive Web App** backed by a **Zero-VPS Serverless Cloud** architecture capable of running on free-tier cloud services without renting or maintaining a dedicated VPS.

```text
[Android / Desktop PWA (src/)]
  ├── React 19 + TypeScript + Tailwind CSS + Lazy Three.js 3D Room + D3.js
  ├── Workbox injectManifest Service Worker (src/sw.ts -> dist/sw.mjs)
  │     ├── Static Asset CacheFirst + API Market StaleWhileRevalidate
  │     ├── Background Sync Queue ("omnisent-sync-queue") for offline mutations
  │     └── Web Push Listener ("push" & "notificationclick" deep-link)
  └── IndexedDB Local Store (src/pwa/indexedDbStore.ts)
        ├── Last-known portfolio/market/cloud snapshot cache
        └── Idempotent offline outbox drained on reconnect

        ▲  HTTPS REST + VAPID Web Push (RFC 8291/8292)
        ▼

[Serverless Backend API (api/index.ts -> Express app in server.ts)]
  ├── Vercel Serverless Function + Daily Vercel Cron (/api/cloud/cron)
  ├── Cloudflare Workers Cron Bridge (cloudflare/worker.ts, */5 * * * *)
  │     └── Edge Cache (CACHE_KV) + Edge Telemetry Log (OMNISENT_D1)
  ├── Always-On AI Engine (server/cloudEngine.ts + src/engine/cloudTaskEngine.ts)
  │     ├── Scheduler (ai_tasks) -> Deduplicated Queue (ai_task_queue)
  │     ├── Stale Lock Recovery + Exponential Backoff + DEAD_LETTER state
  │     ├── Daily Free-First Quota Gate (usage_metrics)
  │     └── Execution Logs, System Events & 7-day TTL Pruning (ai_results)
  ├── Notification Hub (server/notificationHub.ts + server/webPushCrypto.ts)
  │     └── Pure-Node P-256 ECDH aes128gcm Web Push + Telegram/Discord/Slack
  └── Security & Quantitative Pipeline
        ├── Timing-safe CRON_SECRET, 5-role RBAC, Scrypt Auth, AES-256-GCM Vault
        └── 19-Agent Adversarial Debate + Deterministic Risk Engine
```

---

## 2. Zero-VPS Cloud Subsystems

1. **Always-On Task Scheduler & Queue (`server/cloudEngine.ts`, `src/engine/cloudTaskEngine.ts`)**:
   - Independent of the browser/PWA lifecycle: when the user closes Chrome Android or turns off the phone screen, external Serverless Cron triggers (`cloudflare/worker.ts` every 5 minutes or Vercel Cron) invoke `POST /api/cloud/cron` authenticated via `CRON_SECRET`.
   - Default seeded tasks (`ai_tasks`):
     - `WHALE_ONCHAIN_POLL` (`*/5 * * * *`, 180s) — monitors large exchange inflows/outflows.
     - `MARKET_SCAN_DEEP` (`*/5 * * * *`, 300s) — scans multi-exchange market opportunities.
     - `PORTFOLIO_RECONCILE` (`*/5 * * * *`, 120s) — checks PnL, equity health, and open position SL/TP integrity.
     - `AI_SIGNAL_PIPELINE` (`*/15 * * * *`, 900s) — evaluates high-confluence setups within daily AI quota (`AI_MAX_CALLS_PER_DAY`).
     - `RETENTION_PRUNE` (`0 3 * * *`, 21600s) — purges expired `ai_results`, `execution_logs`, `system_events`, and finished queue items.
   - Resilience: `idempotency_key` deduplication, distributed cycle locking (`acquireDistributedLock`), stale worker lock release (`> 120s`), exponential backoff retries (`max_retries = 3`) before `DEAD_LETTER`, and honest `PERSISTENT_NODE_LOOP` vs `SERVERLESS_CLOUD_CRON` runtime reporting.

2. **Cloudflare Workers Edge Bridge (`cloudflare/`)**:
   - `cloudflare/worker.ts` runs `scheduled()` on `*/5 * * * *`, retries transient `5xx`/network failures (with `AbortSignal.timeout(15000)` and zero retries on `4xx`), caches status in `CACHE_KV` (`omnisent:latest_cron_status`), and logs worker runs into Cloudflare D1 (`cloudflare/d1_schema.sql`).

3. **PWA Offline-First & Android-First Engine (`src/sw.ts`, `src/pwa/*`)**:
   - Compiled via `vite-plugin-pwa` `injectManifest` strategy into `dist/sw.mjs`.
   - Handles precaching, runtime asset caching, offline HTML fallback, `BackgroundSyncPlugin` retry queue (`omnisent-sync-queue`) for critical non-destructive POST mutations, IndexedDB state snapshots (`omnisent-pwa-db`), online/offline state banner, and responsive mobile-first layouts (`1440x900` desktop down to `390x844` Android viewports).
   - **Strict Integrity Rule**: The Service Worker never runs background `setInterval` keep-alive loops. Persistent background scanning happens exclusively on the server side via Cloud Cron.

4. **Command Center Smart Compaction (`WhaleTransferPanel.tsx`)**:
   - Defaults to a compact Executive Summary Strip (`defaultExpanded={false}`) displaying total crypto inflows, outflows, stablecoin inflows, net buy/sell pressure bar, top 2 urgent alerts, sound toggle, manual On-Chain scan button, and an `Expand Analytics` (`whale-tx-expand-btn`) toggle to reveal full filters, analytics breakdown, and transaction history without cluttering mobile viewports.

---

## 3. Execution Safety & Multi-Agent Quantitative Core
- **Paper-First Safety Boundary**: Boot & session reset default strictly to `PAPER` (`OMNISENT_LIVE_EXECUTION_ENABLED="false"`).
- **19-Agent Council & Risk Veto (`src/engine/multiAgentPipeline.ts`, `src/engine/riskEngine.ts`)**: All signals pass deterministic Risk Engine checks (SL/TP presence, R:R floor, max leverage `3x`, drawdown limit, cross-venue feed freshness) and 13-state order lifecycle tracking.
- **Market Data Quality (`server/marketFeed.ts`, `src/engine/priceFeedGuard.ts`)**: Multi-exchange ingestion (Binance, Bybit, OKX, Gate.io, Kraken, Coinbase) with per-host circuit breakers, sub-80ms WS deduplication, crossed-book rejection, and candle integrity validation.
