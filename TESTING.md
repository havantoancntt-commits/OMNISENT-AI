# Testing & Verification Matrix

## 1. Automated Test Suites

Run the full suite using Node's built-in test runner via `tsx`:

```bash
npx tsx --test src/engine/engine.test.ts server/audit.test.ts server/security.test.ts server/cloudEngine.test.ts
```

### Suite Coverage
1. **`src/engine/engine.test.ts` (99 tests)**:
   - Technical indicators (including flat-series neutral RSI=50), Data Integrity checks, crossed-orderbook Multi-Agent veto enforcement, deterministic Risk Engine vetoes (including `requireFreshTimestamp` and `tickerTimestampUtc <= 0` fail-closed checks), Backtester causality & corrupt OHLCV candle sanitization, Walk-Forward Optimization, Full-Market 2-tier Screener & Ranker, Quant Intelligence (Hurst, Kelly, Correlation Guard), Precision & Contract Filters (`roundToTick`, `roundToStep`, unified fees, isolated liquidation estimates), 13-State Order Lifecycle Machine, 5-state Feed Health classification, i18n key parity (`vi`/`en`), PWA helpers & direct price sync, and UTC daily/weekly PnL baseline calculations.
2. **`server/audit.test.ts` (11 tests)**:
   - SQLite `BEGIN IMMEDIATE` atomic position closing & double-close prevention, HTTP security headers & `/api/sync/bootstrap` `Cache-Control: no-store`, `OMNISENT_ADMIN_TOKEN` guard, SHA-256 audit hash-chain & immutability, PostgreSQL repository hydration/sync parity, atomic migration outer transaction stripping (`stripOuterTransactionSql` & `runPostgresMigrationsOnClient`), and `openDatabaseWithRecovery()` corruption quarantine.
3. **`server/security.test.ts` (21 tests)**:
   - `redactSecrets()`, `validateSecurityStartupConfig()` fail-closed production enforcement, 5-role RBAC matrix (`PUBLIC_READ` / `TRADER` / `RISK_OFFICER` / `EXCHANGE_ADMIN` / `SYSTEM_ADMIN`), `/api/auth/claim` + `/api/auth/login` + `/api/auth/logout` + `/api/auth/rotate-passphrase` scrypt sessions & lockout, WebSocket first-frame `AUTH` handshake, AES-256-GCM Vault `kid` v2 key rotation & `VAULT_ENCRYPTION_KEY_PREVIOUS` recovery (`POST /api/admin/vault/rotate`), persistent Live Execution Arm store recovery, SSRF/XSS URL validation (`isSafeExternalGroundingUrl`), prompt-injection delimiter scrubbing (`sanitizeUntrustedText`), untrusted CORS preflight denial (`403`), malformed JSON clean `400` response, invalid candle interval rejection (`400`), Emergency Stop unlock governance (`confirmEmergencyReset` + `unlockReason`), strict production config placeholder scanner (`verifyProductionConfiguration`), and execution reconciliation parity (`/api/execution/reconcile`).
4. **`server/cloudEngine.test.ts` (17 tests)**:
   - Zero-VPS autonomous cloud engine tasks, Web Push VAPID validation & subscription handling, canonical workspace export/import signature verification, HTTP idempotency + gzip compression parity (`>= 1536` bytes), strict interval validation on radar & backtest endpoints, and `LiveExchangeExecutionAdapter` 13-state `NEW` resting vs `FILLED` lifecycle transitions.

## 2. Verification Honesty Policy

| Target Component | Status | Notes |
|---|---|---|
| Pure Engine + Precision + Risk + Order Machine + Pipeline Vetoes | **PASS** | Automated in `src/engine/engine.test.ts` (`99 / 99`) |
| SQLite WAL Transactions, Hash Chain, PG Migrations & Corruption Recovery | **PASS** | Automated in `server/audit.test.ts` (`11 / 11`) |
| RBAC, Auth, WS Handshake, Vault Key Rotation, SSRF, CORS, Config Gate | **PASS** | Automated in `server/security.test.ts` (`21 / 21`) |
| Zero-VPS Cloud Engine, Gzip Idempotency, Workspace HMAC, Live Adapter | **PASS** | Automated in `server/cloudEngine.test.ts` (`17 / 17`) |
| TypeScript (`tsc --noEmit`), ESLint, Node 22 Native Start & Vite PWA Build | **PASS** | Zero errors; `dist/` + `sw.js` generated |
| Live External PostgreSQL (`DATABASE_URL`) | **BLOCKED** | External PostgreSQL server not provisioned in sandbox |
| Live External Redis (`UPSTASH_REDIS_REST_URL`) | **BLOCKED** | External Redis server not provisioned in sandbox |
