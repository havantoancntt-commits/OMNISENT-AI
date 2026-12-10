export const IDB_NAME = 'omnisent-ai-db';
export const IDB_VERSION = 1;
export const OFFLINE_SYNC_TAG = 'omnisent-offline-outbox-sync';
export const MAX_OUTBOX_RETRIES = 5;
export const SYNCED_RETENTION_MS = 60 * 60 * 1000;
export const MAX_SYNCED_HISTORY = 12;

export type OfflineOutboxStatus =
  | 'PENDING'
  | 'SYNCING'
  | 'SYNCED'
  | 'FAILED'
  | 'REQUIRES_LOGIN'
  | 'CONFLICT'
  | 'DEAD_LETTER';

export interface OfflineOutboxItem {
  id: string;
  operationType: string;
  url: string;
  method: 'POST' | 'PUT' | 'DELETE';
  headers: Record<string, string>;
  bodyJson: string;
  idempotencyKey: string;
  status: OfflineOutboxStatus;
  retryCount: number;
  maxRetries: number;
  nextAttemptAtMs: number;
  httpStatus: number | null;
  createdAtMs: number;
  updatedAtMs: number;
  syncedAtMs: number | null;
  lastError: string | null;
}

export interface OfflineOutboxSummary {
  pending: number;
  syncing: number;
  synced: number;
  failed: number;
  requiresLogin: number;
  conflict: number;
  deadLetter: number;
  activeCount: number;
  totalCount: number;
}

interface SnapshotRecord {
  id: string;
  payload: unknown;
  savedAtMs: number;
}

const FALLBACK_OUTBOX_KEY = 'omnisent_offline_outbox_fallback_v1';

const SENSITIVE_OUTBOX_HEADER_NAMES = new Set([
  'authorization',
  'x-admin-token',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-cron-secret',
]);

const SENSITIVE_BODY_KEYS = new Set([
  'apikey',
  'apisecret',
  'passphrase',
  'password',
  'token',
  'refreshtoken',
  'accesstoken',
  'telegrambottoken',
  'discordwebhookurl',
  'privatekey',
  'privatekeypem',
]);

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
}

function openOmnisentIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('snapshots')) {
        db.createObjectStore('snapshots', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('offlineOutbox')) {
        const store = db.createObjectStore('offlineOutbox', { keyPath: 'id' });
        store.createIndex('createdAtMs', 'createdAtMs', { unique: false });
      }
      if (!db.objectStoreNames.contains('taskResults')) {
        db.createObjectStore('taskResults', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

function normalizeLegacyOutboxItem(raw: Partial<OfflineOutboxItem>): OfflineOutboxItem {
  const nowMs = Date.now();
  const idempotencyKey =
    typeof raw.idempotencyKey === 'string' && raw.idempotencyKey
      ? raw.idempotencyKey
      : typeof raw.id === 'string' && raw.id
        ? raw.id
        : `IDB-OFF-${nowMs}`;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : idempotencyKey,
    operationType:
      typeof raw.operationType === 'string' && raw.operationType
        ? raw.operationType
        : 'GENERIC_SYNC',
    url: typeof raw.url === 'string' ? raw.url : '/api/settings/user',
    method: raw.method === 'PUT' || raw.method === 'DELETE' ? raw.method : 'POST',
    headers: sanitizeOutboxHeaders(raw.headers),
    bodyJson: typeof raw.bodyJson === 'string' ? raw.bodyJson : '{}',
    idempotencyKey,
    status: raw.status ?? 'PENDING',
    retryCount: Number.isFinite(raw.retryCount) ? Number(raw.retryCount) : 0,
    maxRetries:
      Number.isFinite(raw.maxRetries) && Number(raw.maxRetries) > 0
        ? Number(raw.maxRetries)
        : MAX_OUTBOX_RETRIES,
    nextAttemptAtMs: Number.isFinite(raw.nextAttemptAtMs) ? Number(raw.nextAttemptAtMs) : 0,
    httpStatus: typeof raw.httpStatus === 'number' ? raw.httpStatus : null,
    createdAtMs: Number.isFinite(raw.createdAtMs) ? Number(raw.createdAtMs) : nowMs,
    updatedAtMs: Number.isFinite(raw.updatedAtMs) ? Number(raw.updatedAtMs) : nowMs,
    syncedAtMs: typeof raw.syncedAtMs === 'number' ? raw.syncedAtMs : null,
    lastError: typeof raw.lastError === 'string' ? raw.lastError : null,
  };
}

function readFallbackOutbox(): OfflineOutboxItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FALLBACK_OUTBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => normalizeLegacyOutboxItem(item as Partial<OfflineOutboxItem>));
  } catch {
    return [];
  }
}

function writeFallbackOutbox(items: OfflineOutboxItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FALLBACK_OUTBOX_KEY, JSON.stringify(items.slice(0, 80)));
  } catch {
    // ignore storage quota errors
  }
}

export async function saveTelemetrySnapshotIdb(snapshot: unknown, id = 'latest_telemetry'): Promise<void> {
  if (!hasIndexedDb()) return;
  try {
    const db = await openOmnisentIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('snapshots', 'readwrite');
      const store = tx.objectStore('snapshots');
      const rec: SnapshotRecord = { id, payload: snapshot, savedAtMs: Date.now() };
      store.put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal fallback; localStorage remains active
  }
}

export async function loadTelemetrySnapshotIdb<T = unknown>(id = 'latest_telemetry'): Promise<T | null> {
  if (!hasIndexedDb()) return null;
  try {
    const db = await openOmnisentIdb();
    const rec = await new Promise<SnapshotRecord | undefined>((resolve, reject) => {
      const tx = db.transaction('snapshots', 'readonly');
      const store = tx.objectStore('snapshots');
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result as SnapshotRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!rec) return null;
    return rec.payload as T;
  } catch {
    return null;
  }
}

export function sanitizeOutboxHeaders(
  headers?: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (!headers) return out;
  for (const [k, v] of Object.entries(headers)) {
    if (!k) continue;
    if (SENSITIVE_OUTBOX_HEADER_NAMES.has(k.trim().toLowerCase())) continue;
    out[k] = v;
  }
  return out;
}

export function sanitizeOutboxError(err: string): string {
  return err
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/omn_[A-Za-z0-9._-]+/gi, '[REDACTED]')
    .slice(0, 140);
}

function scrubSensitiveFieldsFromBody(rawBody: unknown): string {
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody);
      return JSON.stringify(scrubObjectRecursive(parsed));
    } catch {
      return rawBody.slice(0, 8192);
    }
  }
  return JSON.stringify(scrubObjectRecursive(rawBody ?? {}));
}

function scrubObjectRecursive(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(scrubObjectRecursive);
  if (val && typeof val === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_BODY_KEYS.has(k.toLowerCase())) continue;
      clean[k] = scrubObjectRecursive(v);
    }
    return clean;
  }
  return val;
}

export function parseRetryAfterMs(retryAfterHeader: string | null | undefined, nowMs = Date.now()): number | null {
  if (!retryAfterHeader) return null;
  const trimmed = retryAfterHeader.trim();
  if (!trimmed) return null;
  const sec = Number(trimmed);
  if (Number.isFinite(sec) && sec >= 0) {
    return Math.max(1000, Math.min(120_000, Math.round(sec * 1000)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(1000, Math.min(120_000, dateMs - nowMs));
  }
  return null;
}

export function computeBackoffDelayMs(
  retryCount: number,
  retryAfterHeader?: string | null,
  jitterFn: () => number = Math.random,
  nowMs = Date.now(),
): number {
  const explicit = parseRetryAfterMs(retryAfterHeader, nowMs);
  if (explicit !== null) return explicit;
  const baseMs = Math.min(60_000, 1000 * Math.pow(2, Math.max(0, Math.min(8, retryCount))));
  const jitterMs = Math.round(Math.max(0, Math.min(1, jitterFn())) * 500);
  return baseMs + jitterMs;
}

async function putOutboxItem(item: OfflineOutboxItem): Promise<void> {
  if (!hasIndexedDb()) {
    const existing = readFallbackOutbox();
    const exists = existing.some((i) => i.id === item.id);
    writeFallbackOutbox(exists ? existing.map((i) => (i.id === item.id ? item : i)) : [...existing, item]);
    return;
  }
  try {
    const db = await openOmnisentIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('offlineOutbox', 'readwrite');
      tx.objectStore('offlineOutbox').put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const existing = readFallbackOutbox();
    const exists = existing.some((i) => i.id === item.id);
    writeFallbackOutbox(exists ? existing.map((i) => (i.id === item.id ? item : i)) : [...existing, item]);
  }
}

async function deleteOutboxItem(id: string): Promise<void> {
  if (!hasIndexedDb()) {
    writeFallbackOutbox(readFallbackOutbox().filter((i) => i.id !== id));
    return;
  }
  try {
    const db = await openOmnisentIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('offlineOutbox', 'readwrite');
      tx.objectStore('offlineOutbox').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    writeFallbackOutbox(readFallbackOutbox().filter((i) => i.id !== id));
  }
}

export async function listAllOfflineMutations(): Promise<OfflineOutboxItem[]> {
  let rows: OfflineOutboxItem[];
  if (!hasIndexedDb()) {
    rows = readFallbackOutbox();
  } else {
    try {
      const db = await openOmnisentIdb();
      const rawRows = await new Promise<Partial<OfflineOutboxItem>[]>((resolve, reject) => {
        const tx = db.transaction('offlineOutbox', 'readonly');
        const req = tx.objectStore('offlineOutbox').getAll();
        req.onsuccess = () => resolve((req.result as Partial<OfflineOutboxItem>[]) ?? []);
        req.onerror = () => reject(req.error);
      });
      db.close();
      rows = rawRows.map(normalizeLegacyOutboxItem);
    } catch {
      rows = readFallbackOutbox();
    }
  }
  return rows.sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export async function listPendingOfflineMutations(): Promise<OfflineOutboxItem[]> {
  const all = await listAllOfflineMutations();
  return all.filter((i) => i.status !== 'SYNCED');
}

export function summarizeOutbox(items: OfflineOutboxItem[]): OfflineOutboxSummary {
  let pending = 0;
  let syncing = 0;
  let synced = 0;
  let failed = 0;
  let requiresLogin = 0;
  let conflict = 0;
  let deadLetter = 0;

  for (const item of items) {
    switch (item.status) {
      case 'PENDING':
        pending += 1;
        break;
      case 'SYNCING':
        syncing += 1;
        break;
      case 'SYNCED':
        synced += 1;
        break;
      case 'FAILED':
        failed += 1;
        break;
      case 'REQUIRES_LOGIN':
        requiresLogin += 1;
        break;
      case 'CONFLICT':
        conflict += 1;
        break;
      case 'DEAD_LETTER':
        deadLetter += 1;
        break;
    }
  }
  const activeCount = pending + syncing + failed + requiresLogin + conflict + deadLetter;
  return {
    pending,
    syncing,
    synced,
    failed,
    requiresLogin,
    conflict,
    deadLetter,
    activeCount,
    totalCount: items.length,
  };
}

export async function getOutboxStateSnapshot(): Promise<{
  summary: OfflineOutboxSummary;
  items: OfflineOutboxItem[];
}> {
  const items = await listAllOfflineMutations();
  return {
    summary: summarizeOutbox(items),
    items,
  };
}

export async function getOutboxCount(): Promise<number> {
  const list = await listPendingOfflineMutations();
  return list.length;
}

export async function enqueueOfflineMutation(params: {
  url: string;
  method?: 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body: unknown;
  idempotencyKey?: string;
  operationType?: string;
  maxRetries?: number;
}): Promise<OfflineOutboxItem> {
  const nowMs = Date.now();
  const idempotencyKey =
    params.idempotencyKey || `IDB-OFF-${nowMs}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

  // Deduplicate existing item with same idempotencyKey so offline clicks don't double-enqueue
  const existing = await listAllOfflineMutations();
  const duplicate = existing.find((item) => item.idempotencyKey === idempotencyKey);
  if (duplicate) {
    return duplicate;
  }

  const item: OfflineOutboxItem = {
    id: idempotencyKey,
    operationType: params.operationType || `${params.method ?? 'POST'} ${params.url}`,
    url: params.url,
    method: params.method ?? 'POST',
    headers: sanitizeOutboxHeaders(params.headers),
    bodyJson: scrubSensitiveFieldsFromBody(params.body),
    idempotencyKey,
    status: 'PENDING',
    retryCount: 0,
    maxRetries: Math.max(1, Math.min(10, params.maxRetries ?? MAX_OUTBOX_RETRIES)),
    nextAttemptAtMs: 0,
    httpStatus: null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    syncedAtMs: null,
    lastError: null,
  };

  await putOutboxItem(item);
  return item;
}

export async function markOfflineMutationCompleted(id: string): Promise<void> {
  await deleteOutboxItem(id);
}

export async function updateOfflineMutationRetry(item: OfflineOutboxItem): Promise<void> {
  await putOutboxItem(normalizeLegacyOutboxItem(item));
}

export async function retryOutboxItem(id: string): Promise<boolean> {
  const all = await listAllOfflineMutations();
  const target = all.find((i) => i.id === id);
  if (!target || target.status === 'SYNCED') return false;
  await putOutboxItem({
    ...target,
    status: 'PENDING',
    retryCount: target.status === 'DEAD_LETTER' || target.status === 'FAILED' ? 0 : target.retryCount,
    nextAttemptAtMs: 0,
    updatedAtMs: Date.now(),
    lastError: null,
  });
  return true;
}

export async function dismissOutboxItem(id: string): Promise<void> {
  await deleteOutboxItem(id);
}

export async function resumeRequiresLoginOutbox(): Promise<number> {
  const all = await listAllOfflineMutations();
  let resumed = 0;
  for (const item of all) {
    if (item.status === 'REQUIRES_LOGIN') {
      await putOutboxItem({
        ...item,
        status: 'PENDING',
        nextAttemptAtMs: 0,
        updatedAtMs: Date.now(),
        lastError: null,
      });
      resumed += 1;
    }
  }
  return resumed;
}

async function pruneOldSyncedMutations(nowMs = Date.now()): Promise<void> {
  const all = await listAllOfflineMutations();
  const synced = all
    .filter((i) => i.status === 'SYNCED')
    .sort((a, b) => (b.syncedAtMs ?? b.updatedAtMs) - (a.syncedAtMs ?? a.updatedAtMs));

  for (let idx = 0; idx < synced.length; idx += 1) {
    const item = synced[idx];
    const syncedAt = item.syncedAtMs ?? item.updatedAtMs;
    if (idx >= MAX_SYNCED_HISTORY || nowMs - syncedAt > SYNCED_RETENTION_MS) {
      await deleteOutboxItem(item.id);
    }
  }
}

let inMemoryOutboxChain: Promise<unknown> = Promise.resolve();

async function withOutboxLock<T>(fn: () => Promise<T>): Promise<T> {
  const runSerialized = async (): Promise<T> => {
    const locksApi =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & {
            locks?: {
              request: <R>(
                name: string,
                options: { ifAvailable?: boolean },
                callback: (lock: unknown) => Promise<R>,
              ) => Promise<R>;
            };
          }).locks
        : undefined;

    if (locksApi && typeof locksApi.request === 'function') {
      return locksApi.request('omnisent-offline-outbox-flush-lock', { ifAvailable: false }, async () =>
        fn(),
      );
    }
    return fn();
  };

  const next = inMemoryOutboxChain.then(runSerialized, runSerialized);
  inMemoryOutboxChain = next.catch(() => undefined);
  return next;
}

export async function flushOfflineOutbox(
  fetcher: typeof fetch = (...args) => fetch(...args),
  getDynamicHeaders?: () => Record<string, string> | undefined,
  options?: { forceRetry?: boolean; nowMs?: number },
): Promise<{
  attempted: number;
  synced: number;
  failed: number;
  requiresLogin: number;
  conflict: number;
  deadLetter: number;
  remaining: number;
  summary: OfflineOutboxSummary;
}> {
  return withOutboxLock(async () => {
    const nowMs = options?.nowMs ?? Date.now();
    const all = await listAllOfflineMutations();
    const candidates = all.filter((item) => {
      if (item.status === 'SYNCED' || item.status === 'DEAD_LETTER' || item.status === 'CONFLICT') {
        return false;
      }
      if (item.status === 'REQUIRES_LOGIN') {
        const dyn = getDynamicHeaders?.() ?? {};
        if (!dyn.Authorization && !options?.forceRetry) return false;
      }
      if (item.status === 'FAILED' && item.httpStatus && item.httpStatus < 500 && item.httpStatus !== 408 && item.httpStatus !== 429 && !options?.forceRetry) {
        return false;
      }
      if (!options?.forceRetry && item.nextAttemptAtMs > nowMs) {
        return false;
      }
      return true;
    });

    if (candidates.length === 0) {
      await pruneOldSyncedMutations(nowMs);
      const afterSnap = await getOutboxStateSnapshot();
      return {
        attempted: 0,
        synced: 0,
        failed: afterSnap.summary.failed,
        requiresLogin: afterSnap.summary.requiresLogin,
        conflict: afterSnap.summary.conflict,
        deadLetter: afterSnap.summary.deadLetter,
        remaining: afterSnap.summary.activeCount,
        summary: afterSnap.summary,
      };
    }

    let synced = 0;

    for (const item of candidates) {
      const syncingItem: OfflineOutboxItem = {
        ...item,
        status: 'SYNCING',
        updatedAtMs: Date.now(),
      };
      await putOutboxItem(syncingItem);

      try {
        const dynamicHeaders = getDynamicHeaders?.() ?? {};
        const replayHeaders: Record<string, string> = {
          ...sanitizeOutboxHeaders(item.headers),
          ...dynamicHeaders,
          'X-Idempotency-Key': item.idempotencyKey,
        };
        const resp = await fetcher(item.url, {
          method: item.method,
          headers: replayHeaders,
          body: item.bodyJson,
        });
        const ts = Date.now();

        if (resp.ok) {
          await putOutboxItem({
            ...syncingItem,
            status: 'SYNCED',
            httpStatus: resp.status,
            syncedAtMs: ts,
            updatedAtMs: ts,
            lastError: null,
          });
          synced += 1;
          continue;
        }

        if (resp.status === 401) {
          // Session expired / unauthenticated -> retain item safely without wasting retry budget
          await putOutboxItem({
            ...syncingItem,
            status: 'REQUIRES_LOGIN',
            httpStatus: 401,
            updatedAtMs: ts,
            lastError: 'Phiên đăng nhập hết hạn hoặc chưa xác thực (HTTP 401).',
          });
          continue;
        }

        if (resp.status === 403) {
          await putOutboxItem({
            ...syncingItem,
            status: 'FAILED',
            httpStatus: 403,
            updatedAtMs: ts,
            lastError: 'Không đủ quyền RBAC để đồng bộ tác vụ (HTTP 403).',
          });
          continue;
        }

        if (resp.status === 409) {
          await putOutboxItem({
            ...syncingItem,
            status: 'CONFLICT',
            httpStatus: 409,
            updatedAtMs: ts,
            lastError: 'Xung đột dữ liệu hoặc khóa Idempotency (HTTP 409).',
          });
          continue;
        }

        if (resp.status === 400 || resp.status === 404 || resp.status === 422) {
          await putOutboxItem({
            ...syncingItem,
            status: 'FAILED',
            httpStatus: resp.status,
            updatedAtMs: ts,
            lastError:
              resp.status === 404
                ? 'Không tìm thấy endpoint hoặc tài nguyên (HTTP 404).'
                : `Dữ liệu không hợp lệ (HTTP ${resp.status}).`,
          });
          continue;
        }

        // Transient server error (408, 429, 5xx) -> exponential backoff + jitter + Dead Letter cap
        const nextRetry = item.retryCount + 1;
        const retryAfterHeader = resp.headers?.get?.('retry-after') ?? null;
        if (nextRetry >= item.maxRetries) {
          await putOutboxItem({
            ...syncingItem,
            status: 'DEAD_LETTER',
            retryCount: nextRetry,
            httpStatus: resp.status,
            updatedAtMs: ts,
            lastError: `Vượt quá ${item.maxRetries} lần thử (HTTP ${resp.status}).`,
          });
        } else {
          const delayMs = computeBackoffDelayMs(nextRetry - 1, retryAfterHeader, Math.random, ts);
          await putOutboxItem({
            ...syncingItem,
            status: 'PENDING',
            retryCount: nextRetry,
            nextAttemptAtMs: ts + delayMs,
            httpStatus: resp.status,
            updatedAtMs: ts,
            lastError: `Thử lại sau ${Math.ceil(delayMs / 1000)}s (HTTP ${resp.status}).`,
          });
        }
      } catch (err) {
        const ts = Date.now();
        const nextRetry = item.retryCount + 1;
        const errMsg = sanitizeOutboxError(
          err instanceof Error ? err.message : 'Network offline or timeout',
        );
        if (nextRetry >= item.maxRetries) {
          await putOutboxItem({
            ...syncingItem,
            status: 'DEAD_LETTER',
            retryCount: nextRetry,
            httpStatus: null,
            updatedAtMs: ts,
            lastError: `Dead Letter sau ${item.maxRetries} lần: ${errMsg}`,
          });
        } else {
          const delayMs = computeBackoffDelayMs(nextRetry - 1, null, Math.random, ts);
          await putOutboxItem({
            ...syncingItem,
            status: 'PENDING',
            retryCount: nextRetry,
            nextAttemptAtMs: ts + delayMs,
            httpStatus: null,
            updatedAtMs: ts,
            lastError: `${errMsg} (thử lại sau ${Math.ceil(delayMs / 1000)}s)`,
          });
        }
      }
    }

    await pruneOldSyncedMutations(Date.now());
    const afterSnap = await getOutboxStateSnapshot();
    return {
      attempted: candidates.length,
      synced,
      failed: afterSnap.summary.failed,
      requiresLogin: afterSnap.summary.requiresLogin,
      conflict: afterSnap.summary.conflict,
      deadLetter: afterSnap.summary.deadLetter,
      remaining: afterSnap.summary.activeCount,
      summary: afterSnap.summary,
    };
  });
}
