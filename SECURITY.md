# Security Architecture & Hardening Guide — OMNISENT-AI

## 1. Zero Frontend Secret Exposure
- All sensitive keys (`GEMINI_API_KEY`, `OMNISENT_ADMIN_TOKEN`, `VAULT_ENCRYPTION_KEY`, `CRON_SECRET`, `DATABASE_URL`, `UPSTASH_REDIS_REST_TOKEN`, `VAPID_PRIVATE_KEY`, Exchange API secrets) reside strictly on the server or in Cloud Secrets.
- Only the public **VAPID public key** (explicitly designed to be public per RFC 8292) is fetched by the client from `GET /api/notifications/push/vapid-key` to subscribe via `PushManager.subscribe()`.

---

## 2. Authentication, RBAC & Brute-Force Protection

Hierarchical roles enforced in `/server/security.ts`:

| Role | Key Capabilities |
|---|---|
| `PUBLIC_READ` | Health checks (`/api/health`), public market tickers/candles/quotes, VAPID public key (`GET /api/notifications/push/vapid-key`) |
| `TRADER` | Order preview/submit (`PAPER`), position management, Smart Run, AI synthesis/copilot, cloud status (`GET /api/cloud/status`), manual cloud task trigger (`POST /api/cloud/tasks/:id/run`), push subscribe/test (`POST /api/notifications/push/subscribe\|unsubscribe\|test`), user settings (`GET/PUT /api/settings/user`) |
| `RISK_OFFICER` | Risk parameters, auto-execution config, reconciliation, emergency stop, trading mode changes, cloud task toggle (`POST /api/cloud/tasks/:id/toggle`) |
| `EXCHANGE_ADMIN` | Exchange credential verification, AES-256-GCM vault storage, disconnect |
| `SYSTEM_ADMIN` | Full access including session reset (`/api/session/reset`), DB migrate/sync (`/api/admin/db/*`), manual cloud cron cycle (`POST /api/cloud/cron`), and passphrase/revoke-all |

- **Timing-Safe Cron Auth**: External schedulers (`POST /api/cloud/cron`, `POST /api/auto-trade/cron`) accept `X-Cron-Secret` or `Authorization: Bearer` validated against `CRON_SECRET` via `crypto.timingSafeEqual`, or a `SYSTEM_ADMIN` Bearer token. Fails closed (`503`/`401`) if unconfigured in production.
- **Brute-Force Lockout & Session Security**: 5 failed `/api/auth/login` attempts trigger a 5-minute `429` lockout + `CRITICAL AUTH_BRUTE_FORCE_LOCKOUT` audit record. Client tokens live solely in JS RAM (`src/lib/apiClient.ts`) and never touch `localStorage`.

---

## 3. Web Push Cryptography & SSRF Guard (`server/webPushCrypto.ts`)
- **Zero External Push Dependencies**: Implements RFC 8292 (`ES256` VAPID JWT signed with P-256 ECDSA) and RFC 8291 (`aes128gcm` HTTP ECE with ephemeral ECDH P-256, HKDF-SHA256, and AES-128-GCM authenticated encryption) using Node's native `node:crypto`.
- **Push Endpoint SSRF Guard (`validateWebPushEndpoint`)**: Rejects non-`https:` URLs, embedded credentials, `localhost`, loopback (`127.0.0.1`, `::1`), cloud metadata (`169.254.169.254`), `.local`/`.internal`, and private RFC1918/IPv6 ranges before persisting or transmitting any push payload.
- **Auto-Hygiene**: Subscriptions returning `404`/`410` or `>= 3` consecutive delivery errors are automatically deactivated (`enabled = 0`).

---

## 4. Database, Audit Immutability & Fail-Closed Guards
- **PostgreSQL Row Level Security (RLS)**: Enabled in `004_always_on_cloud_engine.sql` on all user settings, cloud task queues, results, metrics, push subscriptions, and auth tables to block anonymous PostgREST access.
- **Cryptographic SHA-256 Audit Chain**: `audit_logs` records store `prev_hash` and `record_hash` protected by SQLite & PostgreSQL `BEFORE UPDATE`/`DELETE` abort triggers (`GET /api/audit-logs/verify`).
- **Exchange Vault & AI Safety**: AES-256-GCM vault rejects withdrawal-capable API keys; Gemini prompts isolate untrusted data inside XML fences and sanitize grounding URLs; `redactSecrets()` masks tokens, keys, and DB URLs before logging or error responses.
