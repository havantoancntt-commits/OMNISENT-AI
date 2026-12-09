export const IDB_NAME = 'omnisent-ai-db';
export const IDB_VERSION = 1;
export const OFFLINE_SYNC_TAG = 'omnisent-offline-outbox-sync';

export interface OfflineOutboxItem {
  id: string;
  url: string;
  method: 'POST' | 'PUT' | 'DELETE';
  headers: Record<string, string>;
  bodyJson: string;
  idempotencyKey: string;
  retryCount: number;
  createdAtMs: number;
  lastError: string | null;
}

interface SnapshotRecord {
  id: string;
  payload: unknown;
  savedAtMs: number;
}

const FALLBACK_OUTBOX_KEY = 'omnisent_offline_outbox_fallback_v1';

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

function readFallbackOutbox(): OfflineOutboxItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FALLBACK_OUTBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineOutboxItem[]) : [];
  } catch {
    return [];
  }
}

function writeFallbackOutbox(items: OfflineOutboxItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FALLBACK_OUTBOX_KEY, JSON.stringify(items.slice(0, 50)));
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

const SENSITIVE_OUTBOX_HEADER_NAMES = new Set([
  'authorization',
  'x-admin-token',
  'cookie',
  'set-cookie',
  'x-api-key',
]);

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

export async function enqueueOfflineMutation(params: {
  url: string;
  method?: 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body: unknown;
  idempotencyKey?: string;
}): Promise<OfflineOutboxItem> {
  const nowMs = Date.now();
  const idempotencyKey =
    params.idempotencyKey || `IDB-OFF-${nowMs}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const item: OfflineOutboxItem = {
    id: idempotencyKey,
    url: params.url,
    method: params.method ?? 'POST',
    headers: sanitizeOutboxHeaders(params.headers),
    bodyJson: typeof params.body === 'string' ? params.body : JSON.stringify(params.body ?? {}),
    idempotencyKey,
    retryCount: 0,
    createdAtMs: nowMs,
    lastError: null,
  };

  if (!hasIndexedDb()) {
    const existing = readFallbackOutbox();
    writeFallbackOutbox([...existing, item]);
    return item;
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
    writeFallbackOutbox([...existing, item]);
  }
  return item;
}

export async function listPendingOfflineMutations(): Promise<OfflineOutboxItem[]> {
  if (!hasIndexedDb()) {
    return readFallbackOutbox().sort((a, b) => a.createdAtMs - b.createdAtMs);
  }
  try {
    const db = await openOmnisentIdb();
    const rows = await new Promise<OfflineOutboxItem[]>((resolve, reject) => {
      const tx = db.transaction('offlineOutbox', 'readonly');
      const req = tx.objectStore('offlineOutbox').getAll();
      req.onsuccess = () => resolve((req.result as OfflineOutboxItem[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows.sort((a, b) => a.createdAtMs - b.createdAtMs);
  } catch {
    return readFallbackOutbox().sort((a, b) => a.createdAtMs - b.createdAtMs);
  }
}

export async function getOutboxCount(): Promise<number> {
  const list = await listPendingOfflineMutations();
  return list.length;
}

export async function markOfflineMutationCompleted(id: string): Promise<void> {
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

export async function updateOfflineMutationRetry(item: OfflineOutboxItem): Promise<void> {
  if (!hasIndexedDb()) {
    writeFallbackOutbox(readFallbackOutbox().map((i) => (i.id === item.id ? item : i)));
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
    writeFallbackOutbox(readFallbackOutbox().map((i) => (i.id === item.id ? item : i)));
  }
}

export const MAX_OUTBOX_RETRIES = 8;

export async function flushOfflineOutbox(
  fetcher: typeof fetch = (...args) => fetch(...args),
  getDynamicHeaders?: () => Record<string, string> | undefined,
): Promise<{
  attempted: number;
  synced: number;
  remaining: number;
}> {
  const queue = await listPendingOfflineMutations();
  if (queue.length === 0) {
    return { attempted: 0, synced: 0, remaining: 0 };
  }

  let synced = 0;
  for (const item of queue) {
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
      const isDeterministicClientReject =
        resp.status >= 400 &&
        resp.status < 500 &&
        resp.status !== 401 &&
        resp.status !== 403 &&
        resp.status !== 408 &&
        resp.status !== 429;
      if (resp.ok || isDeterministicClientReject || item.retryCount + 1 >= MAX_OUTBOX_RETRIES) {
        await markOfflineMutationCompleted(item.id);
        if (resp.ok) synced += 1;
      } else {
        await updateOfflineMutationRetry({
          ...item,
          retryCount: item.retryCount + 1,
          lastError: `HTTP ${resp.status}`,
        });
      }
    } catch (err) {
      if (item.retryCount + 1 >= MAX_OUTBOX_RETRIES) {
        await markOfflineMutationCompleted(item.id);
      } else {
        await updateOfflineMutationRetry({
          ...item,
          retryCount: item.retryCount + 1,
          lastError: err instanceof Error ? err.message.slice(0, 120) : 'Network offline',
        });
      }
    }
  }

  const remaining = await getOutboxCount();
  return { attempted: queue.length, synced, remaining };
}
