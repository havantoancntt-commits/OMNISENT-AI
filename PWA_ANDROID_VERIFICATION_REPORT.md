# PWA & ANDROID VERIFICATION REPORT — OMNISENT AI

- **Scope**: Service Worker lifecycle (`src/sw.ts`), Workbox precache & routing (`vite.config.ts`), Manifest & Vercel headers (`vercel.json`), IndexedDB offline snapshot & outbox (`src/pwa/indexedDbStore.ts`), Web Push (`server/webPushCrypto.ts`)

---

## 1. Browser & Automated Verification Results

| Component / Flow | Verification Method & Evidence | Status |
|---|---|---|
| **Built PWA Bundle & Precache Manifest** | `npm run build` produced `dist/sw.js`, `dist/manifest.webmanifest`, and precached `index.html` (`.github/workflows/ci.yml` check passes). | **PASS** |
| **Vercel Header & Rewrite Safety** | `vercel.json` serves `/sw.js` & `/index.html` with `no-cache, no-store, must-revalidate`, immutable `/workbox-*.js`, `Service-Worker-Allowed: /`, and rewrites non-asset SPA paths to `/index.html` while keeping `/api/*` `NetworkOnly` in `src/sw.ts:63-66`. | **PASS** |
| **Live Service Worker Activation (Desktop Chromium)** | `playwright-cli` on `vite preview` (`http://localhost:4173/`) confirmed `navigator.serviceWorker.ready` resolved with `activeScript: "http://localhost:4173/sw.js"`, `state: "activated"`. | **PASS** |
| **Offline Shell Reload (`setOffline(true)`)** | Under Chromium offline mode (`context.setOffline(true)`) on `http://localhost:4173/`, page reload returned HTTP/SW cached `"OMNISENT AI — Autonomous Trading Intelligence"` and displayed visible `"Offline Mode"` banner cleanly (`r2-offline.png`). | **PASS** |
| **IndexedDB Offline Snapshot Store (`omnisent-ai-db`)** | Live Chromium evaluation after wiring `saveTelemetrySnapshotIdb` in `src/App.tsx` confirmed database `"omnisent-ai-db"` created with stores `["offlineOutbox", "snapshots", "taskResults"]` and `hasSnapshot: true` for `"latest_telemetry"`. | **PASS** |
| **Offline Outbox Security & Replay** | `src/engine/engine.test.ts` Test 95 confirmed `sanitizeOutboxHeaders` strips `Authorization`, `X-Admin-Token`, `Cookie`, `X-API-Key` prior to persistence, preserves `401` across unauthenticated SW sync, and forwards `X-Idempotency-Key` + dynamic `Authorization: Bearer ...` on foreground replay (`PWAContext.tsx`). | **PASS** |
| **No Fake Background Polling Loop in SW** | Inspected `src/sw.ts`: uses purely event-driven `push`, `notificationclick`, and `sync` (`OFFLINE_SYNC_TAG`); contains zero `setInterval` background wake-locks. | **PASS** |
| **RFC 8291/8292 Web Push Crypto & Subscription Persistence** | `server/cloudEngine.test.ts` Tests 2–5 & 9 verified P-256 VAPID generation, ES256 JWT signing, `aes128gcm` encryption, DB v4 persistence, `critical: true` PG sync priority, and `flushPgSyncQueue` on subscribe/unsubscribe/VAPID routes. | **PASS** |
| **Android Chrome Background Delivery (Closed App / Screen Off)** | Requires deployed HTTPS Vercel + Cloudflare Worker Cron + real Android Chrome FCM push delivery verification on physical device/emulator outside container network. | **NOT TESTED** |
| **Production Static VAPID Env Stability** | `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` env variables are currently unset; serverless cold starts rely on DB/env persistence until configured in Vercel Secrets. | **BLOCKED** |
