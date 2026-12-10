import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import {
  buildTaskDedupeKey,
  evaluateFreeTierBudget,
  resolveNextQueueStateOnFailure,
  selectDueScheduledTasks,
  validateWebPushSubscriptionInput,
} from '../src/engine/cloudTaskEngine.ts';
import { TRANSLATIONS } from '../src/i18n/translations.ts';
import { computeWhaleBullRatioPct } from '../src/components/WhaleTransferPanel.tsx';
import type { CloudAiTaskDefinition, CloudAiTaskQueueItem } from '../src/engine/types.ts';

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnisent-cloud-test-'));
process.env.OMNISENT_DATA_DIR = tempDataDir;
process.env.OMNISENT_SKIP_LISTEN = '1';

let serverModule: typeof import('../server.ts');
let dbModule: typeof import('../server/db.ts');
let webPushModule: typeof import('../server/webPushCrypto.ts');
let securityModule: typeof import('../server/security.ts');
let httpServer: import('node:http').Server;
let baseUrl = '';
let wsHandles: ReturnType<typeof serverModule.attachWebSocketServers> | null = null;

function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function makeFakeBrowserPushKeys(): { p256dh: string; auth: string } {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    p256dh: toBase64Url(ecdh.getPublicKey()),
    auth: toBase64Url(crypto.randomBytes(16)),
  };
}

before(async () => {
  dbModule = await import('../server/db.ts');
  webPushModule = await import('../server/webPushCrypto.ts');
  securityModule = await import('../server/security.ts');
  serverModule = await import('../server.ts');

  httpServer = serverModule.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => {
    httpServer.once('listening', resolve);
  });
  wsHandles = serverModule.attachWebSocketServers(httpServer);
  const addr = httpServer.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  delete process.env.CRON_SECRET;
  delete process.env.OMNISENT_ADMIN_TOKEN;
  delete process.env.OMNISENT_TRADER_TOKEN;
  delete process.env.OMNISENT_EXCHANGE_TOKEN;
  securityModule?.clearAllInMemorySessions?.();
  try {
    serverModule?.clearAutonomousReplenishmentTimer?.();
  } catch {
    // ignore
  }
  try {
    wsHandles?.wss.close();
    wsHandles?.liveVoiceWss.close();
  } catch {
    // ignore
  }
  await new Promise<void>((resolve) => {
    httpServer.close(() => resolve());
  });
  try {
    dbModule.db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

test('1. Pure Cloud Task Engine: dedupe keys, due sorting, exponential backoff + DEAD_LETTER, quota pressure & Web Push SSRF guard', () => {
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 10);
  const k1 = buildTaskDedupeKey('task-1', 'WHALE_ONCHAIN_POLL', t0, 60);
  const k2 = buildTaskDedupeKey('task-1', 'WHALE_ONCHAIN_POLL', t0 + 30_000, 60);
  const k3 = buildTaskDedupeKey('task-1', 'WHALE_ONCHAIN_POLL', t0 + 70_000, 60);
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);

  const tasks: CloudAiTaskDefinition[] = [
    {
      id: 't-low',
      taskType: 'RETENTION_PRUNE',
      symbol: 'ALL',
      exchange: 'ALL',
      marketType: 'SPOT',
      interval: '1d',
      scheduleCron: '0 3 * * *',
      intervalSec: 86400,
      enabled: true,
      priority: 8,
      payloadJson: '{}',
      nextRunAtUtc: new Date(t0 - 1000).toISOString(),
      lastRunAtUtc: null,
      lastStatus: 'IDLE',
      updatedAtUtc: new Date(t0).toISOString(),
    },
    {
      id: 't-disabled',
      taskType: 'AI_SIGNAL_PIPELINE',
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      interval: '1h',
      scheduleCron: '*/15 * * * *',
      intervalSec: 900,
      enabled: false,
      priority: 1,
      payloadJson: '{}',
      nextRunAtUtc: new Date(t0 - 5000).toISOString(),
      lastRunAtUtc: null,
      lastStatus: 'IDLE',
      updatedAtUtc: new Date(t0).toISOString(),
    },
    {
      id: 't-high',
      taskType: 'WHALE_ONCHAIN_POLL',
      symbol: 'ALL',
      exchange: 'ALL',
      marketType: 'PERPETUAL',
      interval: '5m',
      scheduleCron: '*/5 * * * *',
      intervalSec: 180,
      enabled: true,
      priority: 1,
      payloadJson: '{}',
      nextRunAtUtc: new Date(t0 - 2000).toISOString(),
      lastRunAtUtc: null,
      lastStatus: 'IDLE',
      updatedAtUtc: new Date(t0).toISOString(),
    },
  ];
  const due = selectDueScheduledTasks(tasks, t0);
  assert.deepEqual(
    due.map((d) => d.id),
    ['t-high', 't-low'],
  );

  const retry1 = resolveNextQueueStateOnFailure({ retryCount: 0, maxRetries: 3, nowMs: t0 });
  assert.equal(retry1.status, 'RETRY');
  assert.equal(retry1.nextRetryCount, 1);
  assert.ok(Date.parse(retry1.nextRetryAtUtc) > t0);

  const retryDead = resolveNextQueueStateOnFailure({ retryCount: 3, maxRetries: 3, nowMs: t0 });
  assert.equal(retryDead.status, 'DEAD_LETTER');
  assert.equal(retryDead.nextRetryCount, 4);

  const budgetWarn = evaluateFreeTierBudget({
    usage: {
      metricDate: '2026-12-08',
      scope: 'global',
      aiCallsCount: 86,
      exchangeProbesCount: 100,
      pushSentCount: 10,
      dbWritesCount: 20,
      estimatedUnits: 50,
      updatedAtUtc: new Date(t0).toISOString(),
    },
    aiCallsDailyLimit: 100,
    pushDailyLimit: 200,
  });
  assert.equal(budgetWarn.quotaPressurePct, 86);
  assert.equal(budgetWarn.throttleLowPriority, true);

  const budgetMax = evaluateFreeTierBudget({
    usage: {
      metricDate: '2026-12-08',
      scope: 'global',
      aiCallsCount: 100,
      exchangeProbesCount: 100,
      pushSentCount: 10,
      dbWritesCount: 20,
      estimatedUnits: 100,
      updatedAtUtc: new Date(t0).toISOString(),
    },
    aiCallsDailyLimit: 100,
    pushDailyLimit: 200,
  });
  assert.equal(budgetMax.quotaPressurePct, 100);

  const keys = makeFakeBrowserPushKeys();
  assert.equal(
    validateWebPushSubscriptionInput({
      endpoint: 'http://fcm.googleapis.com/fcm/send/abc',
      keys,
    }).valid,
    false,
  );
  assert.equal(
    validateWebPushSubscriptionInput({
      endpoint: 'https://192.168.1.50/push',
      keys,
    }).valid,
    false,
  );
  assert.equal(
    validateWebPushSubscriptionInput({
      endpoint: 'https://10.0.0.5/push',
      keys,
    }).valid,
    false,
  );
  assert.equal(
    validateWebPushSubscriptionInput({
      endpoint: 'https://fcm.googleapis.com/fcm/send/valid-endpoint-token',
      keys,
    }).valid,
    true,
  );
});

test('2. RFC 8291/8292 Web Push Crypto generates P-256 VAPID keys, signs ES256 JWT, and encrypts aes128gcm payload', () => {
  const vapidPair = webPushModule.generateVapidKeyPair();
  assert.ok(vapidPair.publicKey.length >= 80);
  assert.ok(vapidPair.privateKeyPem.includes('BEGIN PRIVATE KEY'));

  const bundle = {
    publicKey: vapidPair.publicKey,
    privateKeyPem: vapidPair.privateKeyPem,
    subject: 'mailto:ops@omnisent.ai',
    source: 'PERSISTED_LOCAL' as const,
  };
  const authHeader = webPushModule.buildVapidAuthorizationHeader({
    endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/sample-id',
    vapid: bundle,
    ttlSec: 3600,
  });
  assert.ok(authHeader.authorization.startsWith('vapid t='));
  assert.ok(authHeader.authorization.includes(`, k=${vapidPair.publicKey}`));

  const browserKeys = makeFakeBrowserPushKeys();
  const payload = JSON.stringify({ title: 'OMNISENT AI Alert', body: 'BTC Whale Surge' });
  const encrypted = webPushModule.encryptWebPushPayload({
    payloadJson: payload,
    p256dhBase64Url: browserKeys.p256dh,
    authBase64Url: browserKeys.auth,
  });

  // RFC 8188 record header: 16B salt + 4B rs + 1B idlen(65) + 65B AS public key = 86 bytes
  assert.ok(encrypted.length > 86 + Buffer.byteLength(payload) + 16);
  assert.equal(encrypted.readUInt32BE(16), 4096);
  assert.equal(encrypted[20], 65);
  assert.equal(encrypted[21], 0x04);
});

test('3. Database v4 Always-On Engine repositories: seeding, queue idempotency, stale-lock recovery, push failure deactivation, TTL pruning, and user_settings', () => {
  dbModule.seedDefaultCloudTasksIfEmpty();
  const tasks = dbModule.listCloudTasks();
  assert.ok(tasks.length >= 5);

  const nowIso = new Date().toISOString();
  const itemA: CloudAiTaskQueueItem = {
    id: 'Q-TEST-A',
    taskId: tasks[0].id,
    taskType: tasks[0].taskType,
    idempotencyKey: 'dedupe-key-test-1',
    status: 'PENDING',
    priority: 1,
    payloadJson: '{}',
    retryCount: 0,
    maxRetries: 3,
    nextRetryAtUtc: new Date(Date.now() - 5000).toISOString(),
    lockedBy: null,
    lockExpiresAtUtc: null,
    createdAtUtc: nowIso,
    startedAtUtc: null,
    completedAtUtc: null,
    lastError: null,
  };
  const firstEnqueue = dbModule.enqueueCloudQueueItem(itemA);
  assert.equal(firstEnqueue.enqueued, true);
  const dupEnqueue = dbModule.enqueueCloudQueueItem({ ...itemA, id: 'Q-TEST-B' });
  assert.equal(dupEnqueue.enqueued, false);
  assert.equal(dupEnqueue.item.id, 'Q-TEST-A');

  const claimed = dbModule.claimNextDueCloudQueueItems('RUNNER-1', 4, 25_000);
  assert.ok(claimed.some((c) => c.id === 'Q-TEST-A' && c.status === 'RUNNING'));

  // Simulate expired lock on RUNNING item -> claimNextDueCloudQueueItems recovers it
  dbModule.updateCloudQueueItemState({
    ...itemA,
    status: 'RUNNING',
    lockedBy: 'CRASHED-RUNNER',
    lockExpiresAtUtc: new Date(Date.now() - 10_000).toISOString(),
  });
  const recovered = dbModule.claimNextDueCloudQueueItems('RUNNER-2', 4, 25_000);
  assert.ok(recovered.some((c) => c.id === 'Q-TEST-A' && c.lockedBy === 'RUNNER-2'));

  dbModule.updateCloudQueueItemState({
    ...itemA,
    status: 'COMPLETED',
    lockedBy: null,
    lockExpiresAtUtc: null,
    completedAtUtc: nowIso,
  });

  // Web Push auto-disable after 3 failures
  const fakeKeys = makeFakeBrowserPushKeys();
  const endpoint = 'https://fcm.googleapis.com/fcm/send/unit-test-sub-1';
  dbModule.upsertWebPushSubscription({
    endpoint,
    p256dh: fakeKeys.p256dh,
    authSecret: fakeKeys.auth,
    platform: 'android',
    actor: 'TESTER',
  });
  assert.ok(dbModule.listActiveWebPushSubscriptions(20).some((s) => s.endpoint === endpoint));
  dbModule.recordWebPushDeliveryAttempt(endpoint, false);
  dbModule.recordWebPushDeliveryAttempt(endpoint, false);
  assert.ok(dbModule.listActiveWebPushSubscriptions(20).some((s) => s.endpoint === endpoint));
  dbModule.recordWebPushDeliveryAttempt(endpoint, false);
  assert.equal(
    dbModule.listActiveWebPushSubscriptions(20).some((s) => s.endpoint === endpoint),
    false,
  );

  // User settings round-trip
  const savedSettings = dbModule.saveUserSettings({
    id: 'default',
    actor: 'ANDROID_OPS',
    locale: 'en',
    timezone: 'Asia/Ho_Chi_Minh',
    defaultSymbol: 'ETH/USDT',
    whaleAlertMinUsd: 500_000,
    backgroundSyncEnabled: true,
    lowBandwidthMode: true,
    updatedAtUtc: nowIso,
  });
  assert.equal(savedSettings.locale, 'en');
  assert.equal(savedSettings.lowBandwidthMode, true);
  assert.equal(dbModule.getUserSettings('default').defaultSymbol, 'ETH/USDT');

  // Retention pruning removes expired results and old logs
  const oldIso = new Date(Date.now() - 20 * 86_400_000).toISOString();
  dbModule.insertCloudResult({
    id: 'RES-EXPIRED-1',
    taskId: tasks[0].id,
    queueId: null,
    taskType: 'WHALE_ONCHAIN_POLL',
    symbol: 'BTC/USDT',
    verdict: 'NOMINAL',
    confidenceScore: 80,
    summaryText: 'Expired result fixture',
    payloadJson: '{}',
    expiresAtUtc: oldIso,
    createdAtUtc: oldIso,
  });
  const pruned = dbModule.pruneExpiredCloudRecords(7);
  assert.ok(pruned.deletedResults >= 1);
});

test('4. HTTP Cloud, Web Push, Health, Settings API routes + Whale Ratio Helper + vi/en Translation Parity', async () => {
  // 1. /api/health reports cloudEngine diagnostics
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as {
    status: string;
    cloudEngine?: { tasksCount: number; vapidConfigured: boolean; runtimeMode: string };
  };
  assert.equal(healthJson.status, 'OK');
  assert.ok(healthJson.cloudEngine && healthJson.cloudEngine.tasksCount >= 5);
  assert.equal(healthJson.cloudEngine.vapidConfigured, true);

  // 2. /api/cloud/status returns tasks, queue summary, and free-first quota
  const statusRes = await fetch(`${baseUrl}/api/cloud/status`);
  assert.equal(statusRes.status, 200);
  const statusJson = (await statusRes.json()) as {
    tasks: CloudAiTaskDefinition[];
    quota: { aiCallsDailyLimit: number; pushDailyLimit: number };
    vapidConfigured: boolean;
  };
  assert.ok(statusJson.tasks.length >= 5);
  assert.ok(statusJson.quota.aiCallsDailyLimit >= 10);
  assert.equal(statusJson.vapidConfigured, true);

  // 3. /api/cloud/cron enforces CRON_SECRET when configured and executes cycle on match
  process.env.CRON_SECRET = 'cloudflare-vercel-cron-secret-2026';
  try {
    const unauthGet = await fetch(`${baseUrl}/api/cloud/cron`);
    assert.equal(unauthGet.status, 401);

    const badPost = await fetch(`${baseUrl}/api/cloud/cron`, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-cron-secret' },
    });
    assert.equal(badPost.status, 401);

    const validCron = await fetch(`${baseUrl}/api/cloud/cron`, {
      method: 'POST',
      headers: {
        'X-Cron-Secret': 'cloudflare-vercel-cron-secret-2026',
        'X-Cloud-Runner': 'CLOUDFLARE_CRON',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ maxBatch: 1 }),
    });
    assert.equal(validCron.status, 200);
    const cronBody = (await validCron.json()) as {
      ok: boolean;
      cycleResult: { ok: boolean; runnerId: string };
    };
    assert.equal(cronBody.ok, true);
    assert.ok(cronBody.cycleResult.runnerId.startsWith('CLOUDFLARE_CRON-'));
  } finally {
    delete process.env.CRON_SECRET;
  }

  // 4. Web Push subscribe / vapid-key / unsubscribe validation
  const vapidRes = await fetch(`${baseUrl}/api/notifications/push/vapid-key`);
  assert.equal(vapidRes.status, 200);
  const vapidJson = (await vapidRes.json()) as { ok: boolean; publicKey: string };
  assert.equal(vapidJson.ok, true);
  assert.ok(vapidJson.publicKey.length >= 80);

  const pushKeys = makeFakeBrowserPushKeys();
  const badSub = await fetch(`${baseUrl}/api/notifications/push/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: 'https://10.0.0.8/internal-webhook',
      keys: pushKeys,
    }),
  });
  assert.equal(badSub.status, 400);

  const validEndpoint = 'https://fcm.googleapis.com/fcm/send/http-route-sub-test';
  const goodSub = await fetch(`${baseUrl}/api/notifications/push/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      platform: 'android',
      subscription: {
        endpoint: validEndpoint,
        keys: pushKeys,
      },
    }),
  });
  assert.equal(goodSub.status, 200);
  const goodSubJson = (await goodSub.json()) as { ok: boolean; activeSubscriptionsCount: number };
  assert.equal(goodSubJson.ok, true);
  assert.ok(goodSubJson.activeSubscriptionsCount >= 1);

  const unsubRes = await fetch(`${baseUrl}/api/notifications/push/unsubscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: validEndpoint }),
  });
  assert.equal(unsubRes.status, 200);

  // 5. /api/settings/user GET & POST
  const setPost = await fetch(`${baseUrl}/api/settings/user`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ defaultSymbol: 'SOL/USDT', lowBandwidthMode: false }),
  });
  assert.equal(setPost.status, 200);
  const setGet = await fetch(`${baseUrl}/api/settings/user`);
  assert.equal(setGet.status, 200);
  const setJson = (await setGet.json()) as { ok: boolean; settings: { defaultSymbol: string } };
  assert.equal(setJson.ok, true);
  assert.equal(setJson.settings.defaultSymbol, 'SOL/USDT');

  // 6. Whale Transfer Ratio Helper & i18n Key Parity
  assert.equal(computeWhaleBullRatioPct(0, 0), 50);
  assert.equal(computeWhaleBullRatioPct(750_000, 250_000), 75);
  assert.equal(computeWhaleBullRatioPct(100, 99_900), 4);
  assert.equal(computeWhaleBullRatioPct(99_900, 100), 96);

  const viKeys = Object.keys(TRANSLATIONS.vi).sort();
  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  assert.deepEqual(enKeys, viKeys);
});

test('5. Regression Guards: v4 PG snapshot sync (17 tables) + Notification RBAC split + /vapid-key privacy + PUT settings & CORS', async () => {
  const { pushSqliteSnapshotToPostgres, hydrateSqliteFromPostgres } = await import('../server/pgRepository.ts');

  // Ensure v4 tables have representative rows before snapshot sync
  dbModule.insertSystemEvent({
    id: 'EV-SYNC-TEST-1',
    eventType: 'CLOUD_TEST_EVENT',
    severity: 'INFO',
    source: 'REGRESSION_TEST',
    title: 'Sync Snapshot Event',
    details: 'Verify v4 table sync',
    payloadJson: '{}',
    dedupeKey: 'EV-SYNC-DEDUPE-1',
    createdAtUtc: new Date().toISOString(),
  });
  dbModule.incrementUsageMetric({ aiCalls: 1, exchangeProbes: 2, pushSent: 1, dbWrites: 3 });

  const capturedSql: string[] = [];
  const mockQueryable = {
    async query<T>(sql: string): Promise<{ rows: T[]; rowCount?: number | null }> {
      capturedSql.push(sql);
      if (sql.includes('SELECT COUNT(*)::int AS c FROM auth_credentials')) {
        return { rows: [{ c: 1 } as unknown as T], rowCount: 1 };
      }
      if (sql.includes('FROM app_state')) {
        return {
          rows: [{ key: 'ledger_epoch', value: '"epoch-1"', updated_at: new Date().toISOString() } as unknown as T],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM user_settings')) {
        return {
          rows: [
            {
              id: 'default',
              actor: 'PG_HYDRATE_ACTOR',
              preferences_json: JSON.stringify({
                id: 'default',
                actor: 'PG_HYDRATE_ACTOR',
                locale: 'en',
                timezone: 'UTC',
                defaultSymbol: 'BTC/USDT',
                whaleAlertMinUsd: 750000,
                backgroundSyncEnabled: true,
                lowBandwidthMode: true,
                updatedAtUtc: new Date().toISOString(),
              }),
              updated_at_utc: new Date().toISOString(),
            } as unknown as T,
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const syncResult = await pushSqliteSnapshotToPostgres(dbModule.db, mockQueryable);
  assert.equal(syncResult.tablesSynced, 17);
  assert.ok(syncResult.rowsSynced >= 8);
  assert.ok(capturedSql.some((s) => s.includes('INSERT INTO user_settings')));
  assert.ok(capturedSql.some((s) => s.includes('INSERT INTO ai_tasks')));
  assert.ok(capturedSql.some((s) => s.includes('INSERT INTO system_events')));
  assert.ok(capturedSql.some((s) => s.includes('INSERT INTO usage_metrics')));
  assert.ok(capturedSql.some((s) => s.includes('INSERT INTO web_push_subscriptions')));

  const hydRes = await hydrateSqliteFromPostgres(dbModule.db, {
    pool: mockQueryable,
    skipMigrations: true,
  });
  assert.equal(hydRes.hydrated, true);
  assert.equal(dbModule.getUserSettings('default').whaleAlertMinUsd, 750000);

  // Notification RBAC boundary + /vapid-key unauth redaction
  process.env.OMNISENT_ADMIN_TOKEN = 'admin-reg-token-2026';
  process.env.OMNISENT_TRADER_TOKEN = 'trader-reg-token-2026';
  process.env.OMNISENT_EXCHANGE_TOKEN = 'exchange-reg-token-2026';
  try {
    const pubVapid = await fetch(`${baseUrl}/api/notifications/push/vapid-key`);
    assert.equal(pubVapid.status, 200);
    const pubJson = (await pubVapid.json()) as Record<string, unknown>;
    assert.equal(pubJson.ok, true);
    assert.ok(typeof pubJson.publicKey === 'string');
    assert.equal(pubJson.subscriptions, undefined);
    assert.equal(pubJson.activeSubscriptionsCount, undefined);

    const traderNotifCfg = await fetch(`${baseUrl}/api/notifications/config`, {
      headers: { Authorization: 'Bearer trader-reg-token-2026' },
    });
    assert.equal(traderNotifCfg.status, 403);

    const traderNotifTest = await fetch(`${baseUrl}/api/notifications/test`, {
      method: 'POST',
      headers: { Authorization: 'Bearer trader-reg-token-2026' },
    });
    assert.equal(traderNotifTest.status, 403);

    const keys = makeFakeBrowserPushKeys();
    const traderPushSub = await fetch(`${baseUrl}/api/notifications/push/subscribe`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer trader-reg-token-2026',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        platform: 'android',
        subscription: {
          endpoint: 'https://fcm.googleapis.com/fcm/send/trader-rbac-ok',
          keys,
        },
      }),
    });
    assert.equal(traderPushSub.status, 200);

    const traderListSubs = await fetch(`${baseUrl}/api/notifications/push/subscriptions`, {
      headers: { Authorization: 'Bearer trader-reg-token-2026' },
    });
    assert.equal(traderListSubs.status, 200);
    const listJson = (await traderListSubs.json()) as {
      ok: boolean;
      subscriptions: Array<{ id: string }>;
    };
    assert.equal(listJson.ok, true);
    assert.ok(listJson.subscriptions.length >= 1);

    const unsub = await fetch(`${baseUrl}/api/notifications/push/unsubscribe`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer trader-reg-token-2026',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/trader-rbac-ok' }),
    });
    assert.equal(unsub.status, 200);

    // CORS preflight allows PUT and custom headers; PUT /api/settings/user validates fields
    const preflight = await fetch(`${baseUrl}/api/settings/user`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:3000' },
    });
    assert.equal(preflight.status, 204);
    assert.ok((preflight.headers.get('access-control-allow-methods') || '').includes('PUT'));
    assert.ok((preflight.headers.get('access-control-allow-headers') || '').includes('X-Cron-Secret'));

    const putSettings = await fetch(`${baseUrl}/api/settings/user`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer trader-reg-token-2026',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        locale: 'vi',
        defaultSymbol: 'ETH/USDT',
        whaleAlertMinUsd: 1_200_000,
        lowBandwidthMode: false,
      }),
    });
    assert.equal(putSettings.status, 200);
    const putJson = (await putSettings.json()) as {
      ok: boolean;
      settings: { locale: string; defaultSymbol: string; whaleAlertMinUsd: number };
    };
    assert.equal(putJson.ok, true);
    assert.equal(putJson.settings.locale, 'vi');
    assert.equal(putJson.settings.defaultSymbol, 'ETH/USDT');
    assert.equal(putJson.settings.whaleAlertMinUsd, 1_200_000);
  } finally {
    delete process.env.OMNISENT_ADMIN_TOKEN;
    delete process.env.OMNISENT_TRADER_TOKEN;
    delete process.env.OMNISENT_EXCHANGE_TOKEN;
  }
});

test('10. PostgreSQL migration list excludes *_rollback.sql files and preserves forward order', async () => {
  const { listPostgresMigrationFiles } = await import('../server/dbAdapter.ts');
  const files = listPostgresMigrationFiles();
  assert.deepEqual(files, [
    '001_initial.sql',
    '002_sessions_and_audit_immutability.sql',
    '003_audit_hash_chain_and_sync.sql',
    '004_always_on_cloud_engine.sql',
  ]);
  for (const f of files) {
    assert.ok(!f.includes('rollback'), `Migration list must exclude rollback script ${f}`);
  }
  const rollbackFiles = ['001_rollback.sql', '002_rollback.sql', '003_rollback.sql', '004_rollback.sql'];
  for (const rb of rollbackFiles) {
    assert.ok(
      fs.existsSync(path.resolve(process.cwd(), 'server/migrations/postgres', rb)),
      `Expected rollback script ${rb} to exist`,
    );
  }
});

test('11. Placeholder detector and Zero-VPS readiness truthfully surface unconfigured blockers', async () => {
  const { inspectCloudInfraReadiness } = await import('../server/dbAdapter.ts');
  const { scanProductionPlaceholders } = await import('../scripts/verify-prod-config.mjs');

  const configScan = scanProductionPlaceholders(process.cwd());
  assert.equal(configScan.ok, false);
  const blockerIds = configScan.blockers.map((b) => b.id);
  assert.ok(blockerIds.includes('CF_PLACEHOLDER_APP_ORIGIN'));
  assert.ok(blockerIds.includes('CF_PLACEHOLDER_D1_ID'));
  assert.ok(blockerIds.includes('CF_PLACEHOLDER_KV_ID'));

  const prevVercel = process.env.VERCEL;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevRedisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevCronSecret = process.env.CRON_SECRET;
  try {
    process.env.VERCEL = '1';
    delete process.env.DATABASE_URL;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.CRON_SECRET;

    const readiness = inspectCloudInfraReadiness();
    assert.equal(readiness.zeroVpsReadiness, 'BLOCKED');
    assert.equal(readiness.cloudBindings.postgres, 'BLOCKED');
    assert.equal(readiness.cloudBindings.redis, 'BLOCKED');
    assert.equal(readiness.cloudBindings.cronSecret, 'BLOCKED');
    assert.equal(readiness.cloudBindings.cloudflareWrangler, 'BLOCKED');
    assert.ok(readiness.zeroVpsBlockers.length >= 4);

    const statusRes = await fetch(`${baseUrl}/api/cloud/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      runtimeMode: string;
      zeroVpsReadiness: string;
      zeroVpsBlockers: string[];
    };
    assert.equal(statusJson.runtimeMode, 'SERVERLESS_BLOCKED');
    assert.equal(statusJson.zeroVpsReadiness, 'BLOCKED');
    assert.ok(statusJson.zeroVpsBlockers.length >= 3);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      cloudEngine: { zeroVpsReadiness: string; zeroVpsBlockers: string[] };
    };
    assert.equal(healthJson.cloudEngine.zeroVpsReadiness, 'BLOCKED');
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    if (prevRedisUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevRedisUrl;
    if (prevCronSecret !== undefined) process.env.CRON_SECRET = prevCronSecret;
  }
});

test('12. Workspace import validates SHA-256 integrityHash and rejects tampered snapshots', async () => {
  const prevAdmin = process.env.OMNISENT_ADMIN_TOKEN;
  process.env.OMNISENT_ADMIN_TOKEN = 'test-admin-sync-secret';
  try {
    const exportRes = await fetch(`${baseUrl}/api/sync/workspace-export`, {
      headers: { 'x-admin-token': 'test-admin-sync-secret' },
    });
    assert.equal(exportRes.status, 200);
    const exportJson = (await exportRes.json()) as {
      schemaVersion: number;
      exportedAtUtc: string;
      integrityHash: string;
      riskConfig: Record<string, unknown>;
      autoExecutionConfig: Record<string, unknown>;
    };
    assert.equal(exportJson.schemaVersion, 1);
    assert.equal(exportJson.integrityHash.length, 64);

    // Tampered integrityHash must fail with 400 INTEGRITY_MISMATCH
    const tamperedRes = await fetch(`${baseUrl}/api/sync/workspace-import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-token': 'test-admin-sync-secret',
      },
      body: JSON.stringify({
        ...exportJson,
        integrityHash: '0'.repeat(64),
      }),
    });
    assert.equal(tamperedRes.status, 400);
    const tamperedJson = (await tamperedRes.json()) as { code: string };
    assert.equal(tamperedJson.code, 'INTEGRITY_MISMATCH');

    // Valid exported payload + matching hash succeeds
    const validRes = await fetch(`${baseUrl}/api/sync/workspace-import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-token': 'test-admin-sync-secret',
      },
      body: JSON.stringify(exportJson),
    });
    assert.equal(validRes.status, 200);
    const validJson = (await validRes.json()) as { ok: boolean };
    assert.equal(validJson.ok, true);
  } finally {
    if (prevAdmin === undefined) delete process.env.OMNISENT_ADMIN_TOKEN;
    else process.env.OMNISENT_ADMIN_TOKEN = prevAdmin;
  }
});

test('13. Cloudflare Worker reports BLOCKED when unconfigured and refuses placeholder APP_ORIGIN cron dispatch', async () => {
  const workerMod = await import('../cloudflare/worker.ts');
  const worker = workerMod.default;
  const ctx = { waitUntil: () => {} };

  const blockedHealth = await worker.fetch(
    new Request('https://worker.example.com/health'),
    {
      APP_ORIGIN: 'https://your-omnisent-app.vercel.app',
      CRON_SECRET: 'cron-secret-test',
    },
    ctx,
  );
  assert.equal(blockedHealth.status, 200);
  const blockedBody = (await blockedHealth.json()) as {
    status: string;
    zeroVpsReadiness: string;
    appOriginConfigured: boolean;
    d1Bound: boolean;
    kvBound: boolean;
  };
  assert.equal(blockedBody.status, 'BLOCKED');
  assert.equal(blockedBody.zeroVpsReadiness, 'BLOCKED');
  assert.equal(blockedBody.appOriginConfigured, false);
  assert.equal(blockedBody.d1Bound, false);
  assert.equal(blockedBody.kvBound, false);

  const rejectedCron = await worker.fetch(
    new Request('https://worker.example.com/cron', {
      method: 'POST',
      headers: { 'x-cron-secret': 'cron-secret-test' },
    }),
    {
      APP_ORIGIN: 'https://your-omnisent-app.vercel.app',
      CRON_SECRET: 'cron-secret-test',
    },
    ctx,
  );
  assert.equal(rejectedCron.status, 502);
  const cronJson = (await rejectedCron.json()) as { ok: boolean; error: string };
  assert.equal(cronJson.ok, false);
  assert.ok(cronJson.error.includes('BLOCKED'));
});

test('14. HTTP X-Idempotency-Key deduplicates replays and rejects payload conflict with 409', async () => {
  const key = `IDEM-SETTINGS-${Date.now()}`;
  const firstRes = await fetch(`${baseUrl}/api/settings/user`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Idempotency-Key': key,
    },
    body: JSON.stringify({ locale: 'en', defaultSymbol: 'ETH/USDT' }),
  });
  assert.equal(firstRes.status, 200);
  const firstJson = (await firstRes.json()) as { ok: boolean; settings: { locale: string; defaultSymbol: string } };
  assert.equal(firstJson.ok, true);
  assert.equal(firstJson.settings.locale, 'en');

  // Change state via another request
  const midRes = await fetch(`${baseUrl}/api/settings/user`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ locale: 'vi', defaultSymbol: 'SOL/USDT' }),
  });
  assert.equal(midRes.status, 200);

  // Replay with SAME key & SAME body -> returns cached original response without re-mutating
  const replayRes = await fetch(`${baseUrl}/api/settings/user`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Idempotency-Key': key,
    },
    body: JSON.stringify({ defaultSymbol: 'ETH/USDT', locale: 'en' }),
  });
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.headers.get('x-idempotent-replay'), 'true');
  const replayJson = (await replayRes.json()) as { settings: { locale: string; defaultSymbol: string } };
  assert.equal(replayJson.settings.defaultSymbol, 'ETH/USDT');

  // Verify stored settings were NOT overwritten back to ETH/USDT
  const curRes = await fetch(`${baseUrl}/api/settings/user`);
  const curJson = (await curRes.json()) as { settings: { defaultSymbol: string } };
  assert.equal(curJson.settings.defaultSymbol, 'SOL/USDT');

  // Replay with SAME key & DIFFERENT payload -> 409 Conflict
  const conflictRes = await fetch(`${baseUrl}/api/settings/user`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Idempotency-Key': key,
    },
    body: JSON.stringify({ locale: 'en', defaultSymbol: 'BTC/USDT' }),
  });
  assert.equal(conflictRes.status, 409);
  const conflictJson = (await conflictRes.json()) as { code: string };
  assert.equal(conflictJson.code, 'IDEMPOTENCY_KEY_CONFLICT');
});

test('15. Strict production VAPID guard refuses local key generation and returns 503 on push endpoints', async () => {
  const prevVercel = process.env.VERCEL;
  const prevPub = process.env.VAPID_PUBLIC_KEY;
  const prevPriv = process.env.VAPID_PRIVATE_KEY;
  try {
    process.env.VERCEL = '1';
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;

    const vapidRes = await fetch(`${baseUrl}/api/notifications/push/vapid-key`);
    assert.equal(vapidRes.status, 503);
    const vapidJson = (await vapidRes.json()) as { ok: boolean; code: string; source: string };
    assert.equal(vapidJson.ok, false);
    assert.equal(vapidJson.code, 'PUSH_VAPID_NOT_CONFIGURED');
    assert.equal(vapidJson.source, 'UNCONFIGURED_BLOCKED');

    const subRes = await fetch(`${baseUrl}/api/notifications/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/example-blocked',
        keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) },
      }),
    });
    assert.equal(subRes.status, 503);
    const subJson = (await subRes.json()) as { code: string };
    assert.equal(subJson.code, 'PUSH_VAPID_NOT_CONFIGURED');

    const statusRes = await fetch(`${baseUrl}/api/cloud/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as { vapidConfigured: boolean; vapidSource: string };
    assert.equal(statusJson.vapidConfigured, false);
    assert.equal(statusJson.vapidSource, 'UNCONFIGURED_BLOCKED');
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevPub !== undefined) process.env.VAPID_PUBLIC_KEY = prevPub;
    if (prevPriv !== undefined) process.env.VAPID_PRIVATE_KEY = prevPriv;
  }
});

test('16. Distributed lock fails closed in strict prod without Redis and on simulated Upstash outage', async () => {
  const { acquireDistributedLock, verifyRedisConnection } = await import('../server/dbAdapter.ts');
  const prevNodeEnv = process.env.NODE_ENV;
  const prevUpstashUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevUpstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const prevFetch = globalThis.fetch;

  try {
    process.env.NODE_ENV = 'production';
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    const missingRes = await acquireDistributedLock('cloud_cron_cycle', 'test-owner', 5000);
    assert.equal(missingRes.acquired, false);
    assert.equal(missingRes.degraded, true);
    assert.equal(missingRes.reason, 'REDIS_NOT_CONFIGURED_IN_PRODUCTION');

    // Simulate Upstash 503 outage
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.example.com';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'test-upstash-secret-token-123';
    globalThis.fetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    const outageLock = await acquireDistributedLock('cloud_cron_cycle', 'test-owner', 5000);
    assert.equal(outageLock.acquired, false);
    assert.equal(outageLock.backend, 'redis_rest');
    assert.equal(outageLock.degraded, true);
    assert.equal(outageLock.reason, 'REDIS_OUTAGE');

    const probe = await verifyRedisConnection(500);
    assert.equal(probe.configured, true);
    assert.equal(probe.connected, false);
    assert.ok(probe.error?.includes('503'));
  } finally {
    globalThis.fetch = prevFetch;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevUpstashUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUpstashUrl;
    if (prevUpstashToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevUpstashToken;
  }
});

test('17. Cloudflare Worker /health performs active D1/KV/backend probes cleanly without leaking CRON_SECRET', async () => {
  const workerMod = await import('../cloudflare/worker.ts');
  const worker = workerMod.default;
  const ctx = { waitUntil: () => {} };
  const prevFetch = globalThis.fetch;
  const secretValue = 'super-secret-cf-cron-token-999';

  try {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (u === 'https://prod.omnisent.example/api/health') {
        return new Response(JSON.stringify({ status: 'OK' }), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const kvMap = new Map<string, string>();
    const readyRes = await worker.fetch(
      new Request('https://worker.example.com/health'),
      {
        APP_ORIGIN: 'https://prod.omnisent.example',
        CRON_SECRET: secretValue,
        OMNISENT_D1: {
          prepare: () => {
            const stmt = {
              bind: () => stmt,
              run: async <T = unknown>() => ({ success: true, results: [] as T[] }),
              all: async <T = unknown>() => ({ success: true, results: [{ ok: 1 }] as unknown as T[] }),
            };
            return stmt;
          },
        },
        CACHE_KV: {
          get: async (k: string) => kvMap.get(k) ?? null,
          put: async (k: string, v: string) => {
            kvMap.set(k, v);
          },
        },
      },
      ctx,
    );
    const readyText = await readyRes.text();
    assert.ok(!readyText.includes(secretValue));
    const readyBody = JSON.parse(readyText) as {
      status: string;
      zeroVpsReadiness: string;
      probes: { d1: { ok: boolean }; kv: { ok: boolean }; backend: { ok: boolean } };
    };
    assert.equal(readyBody.status, 'READY');
    assert.equal(readyBody.zeroVpsReadiness, 'READY');
    assert.equal(readyBody.probes.d1.ok, true);
    assert.equal(readyBody.probes.kv.ok, true);
    assert.equal(readyBody.probes.backend.ok, true);

    // Degraded state when KV read-back fails
    const degradedRes = await worker.fetch(
      new Request('https://worker.example.com/health'),
      {
        APP_ORIGIN: 'https://prod.omnisent.example',
        CRON_SECRET: secretValue,
        OMNISENT_D1: {
          prepare: () => {
            const stmt = {
              bind: () => stmt,
              run: async <T = unknown>() => ({ success: true, results: [] as T[] }),
              all: async <T = unknown>() => ({ success: true, results: [{ ok: 1 }] as unknown as T[] }),
            };
            return stmt;
          },
        },
        CACHE_KV: {
          get: async () => 'stale-wrong-value',
          put: async () => {},
        },
      },
      ctx,
    );
    const degradedBody = (await degradedRes.json()) as {
      status: string;
      probes: { kv: { ok: boolean } };
    };
    assert.equal(degradedBody.status, 'DEGRADED');
    assert.equal(degradedBody.probes.kv.ok, false);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('18. Production config validator fails on missing env vars and passes clean config without leaking secret values', async () => {
  const { verifyProductionConfiguration } = await import('../scripts/verify-prod-config.mjs');
  const os = await import('node:os');

  const failReport = verifyProductionConfiguration({
    rootDir: process.cwd(),
    env: {},
    strict: true,
  });
  assert.equal(failReport.ok, false);
  assert.ok(failReport.blockers.length >= 10);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'omnisent-cfg-ok-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'cloudflare'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, 'cloudflare', 'wrangler.toml'),
      'APP_ORIGIN = "https://omnisent-prod.example"\ndatabase_id = "11111111-2222-3333-4444-555555555555"\nid = "abcdef0123456789abcdef0123456789"\n',
      'utf8',
    );
    fs.writeFileSync(path.join(tmpRoot, 'vercel.json'), '{"rewrites":[]}', 'utf8');

    const secretSentinel = 'SECRET_VALUE_MUST_NEVER_APPEAR_IN_OUTPUT';
    const okReport = verifyProductionConfiguration({
      rootDir: tmpRoot,
      strict: true,
      env: {
        DATABASE_URL: `postgres://user:${secretSentinel}@db.neon.tech/omnisent`,
        UPSTASH_REDIS_REST_URL: 'https://redis.upstash.example',
        UPSTASH_REDIS_REST_TOKEN: secretSentinel,
        CRON_SECRET: secretSentinel,
        VAPID_PUBLIC_KEY: 'B'.repeat(87),
        VAPID_PRIVATE_KEY: secretSentinel,
        VAULT_ENCRYPTION_KEY: secretSentinel,
        OMNISENT_ADMIN_TOKEN: secretSentinel,
        ALLOWED_ORIGIN: 'https://omnisent-prod.example',
        ALLOW_UNAUTH_DEV: '0',
        OMNISENT_LIVE_EXECUTION_ENABLED: 'false',
      },
    });
    assert.equal(okReport.ok, true);
    assert.equal(okReport.blockers.length, 0);
    assert.ok(!JSON.stringify(okReport).includes(secretSentinel));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('19. Workspace import enforces signature presence & canonical key-order immunity, and gzip responses preserve HTTP idempotency replay', async () => {
  const prevAdmin = process.env.OMNISENT_ADMIN_TOKEN;
  process.env.OMNISENT_ADMIN_TOKEN = 'test-admin-sync-secret';
  try {
    // 1. Missing integrityHash must fail closed with 400 INTEGRITY_SIGNATURE_REQUIRED
    const missingSigRes = await fetch(`${baseUrl}/api/sync/workspace-import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-token': 'test-admin-sync-secret',
      },
      body: JSON.stringify({
        riskConfig: { riskPerTradePct: 0.5 },
      }),
    });
    assert.equal(missingSigRes.status, 400);
    const missingSigJson = (await missingSigRes.json()) as { code: string };
    assert.equal(missingSigJson.code, 'INTEGRITY_SIGNATURE_REQUIRED');

    // 2. Key-reordered exported snapshot validates identically via canonical stableJsonString
    const exportRes = await fetch(`${baseUrl}/api/sync/workspace-export`, {
      headers: { 'x-admin-token': 'test-admin-sync-secret' },
    });
    assert.equal(exportRes.status, 200);
    const exp = (await exportRes.json()) as Record<string, unknown>;
    const reorderedKeys = Object.keys(exp).reverse();
    const reorderedBody: Record<string, unknown> = {};
    for (const k of reorderedKeys) {
      reorderedBody[k] = exp[k];
    }

    const reorderedRes = await fetch(`${baseUrl}/api/sync/workspace-import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-token': 'test-admin-sync-secret',
      },
      body: JSON.stringify(reorderedBody),
    });
    assert.equal(reorderedRes.status, 200);
    const reorderedJson = (await reorderedRes.json()) as { ok: boolean };
    assert.equal(reorderedJson.ok, true);

    // 3. Large (>= 1536 bytes) gzip-encoded response still records X-Idempotency-Key for replay
    const tasks = dbModule.listCloudTasks();
    assert.ok(tasks.length > 0);
    const idemKey = `gzip-idem-${Date.now()}`;
    const firstGzipRes = await fetch(`${baseUrl}/api/cloud/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Encoding': 'gzip',
        'x-admin-token': 'test-admin-sync-secret',
        'X-Idempotency-Key': idemKey,
      },
      body: JSON.stringify({ taskId: tasks[0].id, enabled: tasks[0].enabled }),
    });
    assert.equal(firstGzipRes.status, 200);
    const firstGzipBody = (await firstGzipRes.json()) as { ok: boolean; tasks: unknown[] };
    assert.equal(firstGzipBody.ok, true);

    const replayRes = await fetch(`${baseUrl}/api/cloud/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Encoding': 'gzip',
        'x-admin-token': 'test-admin-sync-secret',
        'X-Idempotency-Key': idemKey,
      },
      body: JSON.stringify({ taskId: tasks[0].id, enabled: tasks[0].enabled }),
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.headers.get('x-idempotent-replay'), 'true');
  } finally {
    if (prevAdmin === undefined) delete process.env.OMNISENT_ADMIN_TOKEN;
    else process.env.OMNISENT_ADMIN_TOKEN = prevAdmin;
  }
});

test('20. Market liquidation-radar and backtest routes reject unsupported intervals with 400 INVALID_INTERVAL', async () => {
  const radarRes = await fetch(`${baseUrl}/api/market/liquidation-radar?symbol=BTC/USDT&interval=999d`);
  assert.equal(radarRes.status, 400);
  const radarJson = (await radarRes.json()) as { code: string };
  assert.equal(radarJson.code, 'INVALID_INTERVAL');

  for (const endpoint of ['/api/backtest', '/api/backtest/benchmark', '/api/backtest/optimize']) {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'BTC/USDT', timeframe: 'invalid_tf' }),
    });
    assert.equal(res.status, 400);
    const json = (await res.json()) as { code: string };
    assert.equal(json.code, 'INVALID_INTERVAL');
  }
});

test('21. LiveExchangeExecutionAdapter maps resting NEW LIMIT orders to ACKNOWLEDGED/OPEN and only creates filled positions when venue fills', async () => {
  const {
    LiveExchangeExecutionAdapter,
    armLiveExecutionGate,
    disarmLiveExecutionGate,
  } = await import('./executionAdapter.ts');
  const { DEFAULT_RISK_CONFIG } = await import('../src/engine/riskEngine.ts');
  const prevFetch = globalThis.fetch;
  try {
    const nowMs = Date.now();
    armLiveExecutionGate({
      exchangeId: 'binance',
      exchanges: [
        {
          id: 'binance',
          name: 'Binance',
          connectionStatus: 'CONNECTED',
          apiStatus: 'OPERATIONAL',
          supportedMarkets: ['SPOT', 'PERPETUAL'],
          wsStatus: 'CONNECTED',
          apiLatencyMs: 25,
          lastSyncUtc: new Date(nowMs).toISOString(),
          dataHealth: 'HEALTHY',
          makerFeeBps: 2,
          takerFeeBps: 5,
          hasApiKeyConfigured: true,
          maskedApiKey: 'test***',
          environment: 'TESTNET',
          verificationStatus: 'VERIFIED_TESTNET',
          lastVerifiedUtc: new Date(nowMs).toISOString(),
          verificationNote: 'Testnet verified',
          accountEquitySummaryUsd: 10_000,
          permissions: {
            read: true,
            spotTrade: true,
            futuresTrade: true,
            withdrawalBlocked: true,
          },
        },
      ],
      actor: 'TEST_ADMIN',
      ttlMinutes: 10,
      nowMs,
    });

    const adapter = new LiveExchangeExecutionAdapter();
    const baseOrderReq = {
      idempotencyKey: `live-test-${nowMs}`,
      symbol: 'BTC/USDT',
      exchange: 'binance',
      marketType: 'PERPETUAL' as const,
      side: 'LONG' as const,
      orderType: 'LIMIT' as const,
      entryPrice: 95000,
      stopLoss: 93000,
      takeProfit: 99000,
      leverage: 2,
      tickerTimestampUtc: nowMs,
      dataStatus: 'LIVE_EXCHANGE' as const,
      mode: 'LIVE' as const,
      nowMs,
    };
    const portfolio = dbModule.getPortfolioSummary();
    const riskContext = {
      accountEquityUsd: portfolio.totalEquityUsd,
      availableBalanceUsd: portfolio.availableBalanceUsd,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      currentDrawdownPct: portfolio.currentDrawdownPct,
      portfolio,
      openPositions: [],
      tradingMode: 'SEMI_AUTO' as const,
      recentIdempotencyKeys: [],
    };

    // Resting NEW LIMIT response -> must remain ACKNOWLEDGED / OPEN with no fabricated filled position
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          orderId: 987654,
          status: 'NEW',
          price: '95000',
          executedQty: '0',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const restingRes = await adapter.executeOrder({
      orderRequest: baseOrderReq,
      riskConfig: DEFAULT_RISK_CONFIG,
      riskContext,
      credentials: {
        exchangeId: 'binance',
        environment: 'TESTNET',
        apiKey: 'test-key',
        apiSecret: 'test-secret',
        withdrawalBlocked: true,
      },
      actor: 'TEST_ADMIN',
    });
    assert.equal(restingRes.ok, true);
    assert.equal(restingRes.lifecycleState, 'ACKNOWLEDGED');
    assert.equal(restingRes.orderRecord.status, 'OPEN');
    assert.equal(restingRes.executedQty, 0);
    assert.equal(restingRes.position, undefined);

    // Confirmed FILLED MARKET response -> transitions to FILLED and constructs Position
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          orderId: 987655,
          status: 'FILLED',
          avgPrice: '95120',
          executedQty: '0.025',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const filledRes = await adapter.executeOrder({
      orderRequest: {
        ...baseOrderReq,
        idempotencyKey: `live-fill-${nowMs}`,
        orderType: 'MARKET',
      },
      riskConfig: DEFAULT_RISK_CONFIG,
      riskContext,
      credentials: {
        exchangeId: 'binance',
        environment: 'TESTNET',
        apiKey: 'test-key',
        apiSecret: 'test-secret',
        withdrawalBlocked: true,
      },
      actor: 'TEST_ADMIN',
    });
    assert.equal(filledRes.ok, true);
    assert.equal(filledRes.lifecycleState, 'FILLED');
    assert.equal(filledRes.orderRecord.status, 'FILLED');
    assert.ok(filledRes.position);
    assert.equal(filledRes.position?.entryPrice, 95120);
  } finally {
    disarmLiveExecutionGate();
    globalThis.fetch = prevFetch;
  }
});



