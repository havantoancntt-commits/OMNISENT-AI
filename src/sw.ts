import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst, NetworkOnly } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { flushOfflineOutbox, OFFLINE_SYNC_TAG } from './pwa/indexedDbStore';

function sanitizeNotificationTargetUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '/?tab=command';
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/?tab=command';
  }
  return trimmed.slice(0, 256);
}

interface SwPushEvent extends Event {
  data?: {
    text(): string;
    json(): unknown;
  } | null;
  waitUntil(promise: Promise<unknown>): void;
}

interface SwNotificationClickEvent extends Event {
  notification: Notification & { data?: { url?: string } };
  action: string;
  waitUntil(promise: Promise<unknown>): void;
}

interface SwSyncEvent extends Event {
  tag: string;
  waitUntil(promise: Promise<unknown>): void;
}

interface SwWindowClient {
  url: string;
  focus(): Promise<SwWindowClient>;
  navigate?(url: string): Promise<SwWindowClient | null>;
}

interface SwGlobalScope {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
  location: Location;
  registration: ServiceWorkerRegistration;
  clients: {
    matchAll(opts?: { type?: string; includeUncontrolled?: boolean }): Promise<SwWindowClient[]>;
    openWindow(url: string): Promise<SwWindowClient | null>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: string, listener: (event: Event) => void): void;
}

const sw = self as unknown as SwGlobalScope;

cleanupOutdatedCaches();
precacheAndRoute((self as unknown as SwGlobalScope).__WB_MANIFEST || []);
void sw.skipWaiting();
clientsClaim();

// Never cache authenticated or dynamic API payloads in SW HTTP cache
registerRoute(
  ({ url }) => url.pathname.startsWith('/api/'),
  new NetworkOnly(),
);

// App shell navigation fallback (NetworkFirst -> cached navigation -> precached index.html offline)
const appShellStrategy = new NetworkFirst({
  cacheName: 'app-shell-navigation',
  networkTimeoutSeconds: 4,
  plugins: [
    new CacheableResponsePlugin({ statuses: [200] }),
    new ExpirationPlugin({ maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 7 }),
  ],
});

registerRoute(
  ({ request, url }) =>
    request.mode === 'navigate' &&
    !url.pathname.startsWith('/api/') &&
    !url.pathname.startsWith('/ws'),
  async (context) => {
    try {
      const response = await appShellStrategy.handle(context);
      if (response) return response;
    } catch {
      // Fall through to precached offline shell
    }
    const precached =
      (await matchPrecache('/index.html')) ??
      (await matchPrecache('index.html'));
    return precached ?? Response.error();
  },
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new CacheFirst({
    cacheName: 'google-fonts-stylesheets',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
    ],
  }),
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'google-fonts-webfonts',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 }),
    ],
  }),
);

sw.addEventListener('message', (event: Event) => {
  const msgEvent = event as MessageEvent<{ type?: string }>;
  if (msgEvent.data?.type === 'SKIP_WAITING') {
    void sw.skipWaiting();
  }
});

// Event-driven Web Push handler (no background polling loop inside Service Worker)
sw.addEventListener('push', (event: Event) => {
  const pushEvent = event as SwPushEvent;
  let title = 'OMNISENT AI Alert';
  let body = 'Cảnh báo thông minh từ hệ thống đám mây Always-On.';
  let tag = 'omnisent-cloud-alert';
  let url = '/?tab=command';
  let priority: 'CRITICAL' | 'HIGH' | 'INFO' = 'INFO';

  if (pushEvent.data) {
    try {
      const parsed = pushEvent.data.json() as {
        title?: string;
        body?: string;
        tag?: string;
        url?: string;
        priority?: 'CRITICAL' | 'HIGH' | 'INFO';
      };
      if (parsed.title) title = parsed.title;
      if (parsed.body) body = parsed.body;
      if (parsed.tag) tag = parsed.tag;
      if (parsed.url) url = sanitizeNotificationTargetUrl(parsed.url);
      if (parsed.priority) priority = parsed.priority;
    } catch {
      const text = pushEvent.data.text();
      if (text) body = text;
    }
  }

  pushEvent.waitUntil(
    sw.registration.showNotification(title, {
      body,
      tag,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      requireInteraction: priority === 'CRITICAL',
      data: { url },
    }),
  );
});

sw.addEventListener('notificationclick', (event: Event) => {
  const notifEvent = event as SwNotificationClickEvent;
  notifEvent.notification.close();
  const targetUrl = sanitizeNotificationTargetUrl(notifEvent.notification.data?.url);

  notifEvent.waitUntil(
    (async () => {
      const windowClients = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of windowClients) {
        if (client.url.startsWith(sw.location.origin)) {
          await client.focus();
          if (typeof client.navigate === 'function' && targetUrl) {
            await client.navigate(targetUrl).catch(() => null);
          }
          return;
        }
      }
      await sw.clients.openWindow(targetUrl);
    })(),
  );
});

// Chrome Android Background Sync flush for offline outbox mutations stored in IndexedDB
sw.addEventListener('sync', (event: Event) => {
  const syncEvent = event as SwSyncEvent;
  if (syncEvent.tag !== OFFLINE_SYNC_TAG) return;
  syncEvent.waitUntil(
    (async () => {
      const res = await flushOfflineOutbox();
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          const ch = new BroadcastChannel('omnisent-pwa-sync-v1');
          ch.postMessage({
            type: res.synced > 0 ? 'FORCE_SYNC' : 'OUTBOX_UPDATED',
            ts: Date.now(),
            outboxSynced: res.synced,
            requiresLogin: res.requiresLogin,
            conflict: res.conflict,
            deadLetter: res.deadLetter,
          });
          ch.close();
        } catch {
          // ignore
        }
      }
    })(),
  );
});
