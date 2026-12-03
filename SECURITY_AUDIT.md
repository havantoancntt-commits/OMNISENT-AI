# Security Audit Report — OMNISENT-AI

## 1. Authentication, Session Lifecycle & Access Control
- **Password & Token Verification**:
  - Operator credentials in SQLite `auth_credentials` use `crypto.scryptSync` with 16-byte random salts (`hashPasswordScrypt` / `verifyPasswordScrypt`) and constant-time equality (`crypto.timingSafeEqual`).
  - Environment tokens (`OMNISENT_ADMIN_TOKEN`, `OMNISENT_RISK_TOKEN`, `OMNISENT_EXCHANGE_TOKEN`, `OMNISENT_TRADER_TOKEN`) and `CRON_SECRET` are validated via `timingSafeTokenEqual()`.
- **Persistent Revocable Sessions (`server/security.ts`, `server/db.ts`, `server/dbAdapter.ts`)**:
  - Issued `omn_*` session tokens are stored exclusively as **SHA-256 hashes** in in-memory cache (`activeSessions`), persistent SQLite table `auth_sessions`, and Upstash Redis REST (`omnisent:sess:<hash>`, when configured).
  - Client-side browser authentication keeps tokens **strictly in JS runtime memory** (`/src/lib/apiClient.ts`) — zero credentials are stored in `localStorage`, `sessionStorage`, or non-HttpOnly cookies.
  - `POST /api/auth/logout` immediately deletes session hashes across memory, SQLite, and Redis.
- **Role-Based Access Control (RBAC)**:
  - Five explicit tiers (`PUBLIC_READ < TRADER < RISK_OFFICER < EXCHANGE_ADMIN < SYSTEM_ADMIN`).
  - Sensitive read endpoints (`/api/portfolio`, `/api/exchanges`, `/api/audit-logs`, `/api/audit-logs/verify`, `/api/analytics/verified-track-record`, `/api/auto-trade/status`, `/api/ai/memory`) enforce `requireTrader`; `/api/risk/config` & `/api/emergency-stop` enforce `requireRiskOfficer`; exchange credential endpoints enforce `requireExchangeAdmin`; reset, agent control, and `/api/admin/db/*` migration/sync endpoints enforce `requireSystemAdmin`.
  - `GET /api/sync/bootstrap` strips `portfolio`, `positions`, `orders`, `exchanges`, and `auditLogs` when authentication is active and the request is unauthenticated.

## 2. WebSocket Transport Security
- **Zero-URL-Token Enforcement**: `server.ts` rejects any WebSocket upgrade request to `/ws` or `/ws/live-voice` containing a `?token=` query parameter with immediate HTTP `401 Unauthorized` (`X-Auth-Error: URL_TOKEN_FORBIDDEN`). Client URL helpers (`buildAuthenticatedWsUrl`) strip any `?token=` parameters.
- **First-Frame Authentication**:
  - `/ws`: Accepts `Authorization` / `X-Admin-Token` headers or an in-band JSON frame `{ "type": "AUTH", "token": "..." }` (`AUTH_ACK`). Unauthenticated sockets receive only public market ticker frames (`portfolio: null`, `positions: []`, `autoExecutionStatus: null`).
  - `/ws/live-voice`: Fail-closed — when auth is enforced, closes (`1008 UNAUTHORIZED`) after a 3s timeout unless valid credentials are proven via headers or `{ "type": "AUTH", "token": "..." }`.

## 3. Vault Cryptography, SSRF Defense & Prompt Hardening
- **Exchange Vault (`server/cryptoVault.ts`, `server/exchangeAuth.ts`)**:
  - Credentials are encrypted with AES-256-GCM (`VAULT_ENCRYPTION_KEY >= 16 chars` required fail-closed in production). Zero-Withdrawal verification probes reject exchange API keys carrying withdrawal/transfer permissions before persistence.
- **AI Grounding & Prompt Hygiene (`server/geminiService.ts`)**:
  - External grounding URLs pass `isSafeExternalGroundingUrl()` requiring `https:` and blocking `localhost`, loopback (`127.0.0.0/8`), link-local metadata (`169.254.0.0/16`), and RFC1918 private networks (`10/8`, `172.16/12`, `192.168/16`).
  - User/market untrusted strings are fenced inside `<UNTRUSTED_*>` blocks with tag stripping.
- **Database Audit Integrity & Cryptographic Hash Chain**:
  - SQLite triggers (`trg_audit_logs_immutable_update`, `trg_audit_logs_immutable_delete`) and Postgres DDL trigger (`reject_audit_mutation`) prevent modification or deletion of persisted `audit_logs` records.
  - Every `audit_logs` entry computes a deterministic SHA-256 `record_hash` chaining `prev_hash` (`GENESIS` -> latest entry), verifiable at runtime via `GET /api/audit-logs/verify` (`verifyAuditLogChainIntegrity()`).
- **Log Redaction & Security Headers**:
  - `redactSecrets()` masks Bearer tokens, API keys, signatures, and Postgres/Redis connection strings in logs, `/api/admin/db/*` error details, and global error responses (`globalErrorMiddleware` hides stack traces).
  - HTTP responses enforce `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, CSP, and HSTS (over HTTPS in strict production).

## 4. Dependency Vulnerability Audit (`npm audit`)
Executed after installing `pg` and `@types/pg`:
- **Production Runtime Dependencies (`npm audit --omit=dev --json`)**: **0 vulnerabilities** across 226 production dependencies (`total: 0`).
- **Full Dependency Tree (`npm audit --json`)**: **6 vulnerabilities** (1 low, 4 moderate, 1 critical) — **all 6 reside strictly inside build/dev-only toolchain packages**:
  - `cross-spawn` (critical, transitive dev build tool)
  - `esbuild` (low, direct dev bundler `0.28.x` fix is major semver)
  - `vite-plugin-pwa`, `workbox-build`, `glob`, `minimatch` (moderate, dev PWA asset generator toolchain; upgradeable via `vite-plugin-pwa@1.1.0` major bump verification).
- **Mitigation**: None of the 6 dev advisories are bundled into or executed by the production server runtime (`node server.ts`).
