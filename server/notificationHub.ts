import {
  formatOrderNotification,
  formatWhaleAlertNotification,
  maskDiscordWebhookUrl,
  maskSecretValue,
  shouldDispatchNotification,
  validateDiscordWebhookUrl,
  validateTelegramBotToken,
  validateTelegramChatId,
} from '../src/engine/notificationEngine.ts';
import type {
  NotificationChannelConfig,
  NotificationDeliveryReceipt,
  NotificationEventType,
  NotificationPriority,
  OrderSide,
  TradingSignal,
  SmartWhaleTransferAlert,
} from '../src/engine/types.ts';
import { decryptSecretPayload, encryptSecretPayload, rotateEncryptedSecretPayload } from './cryptoVault.ts';
import {
  deactivateWebPushSubscription,
  getAppStateJson,
  getTodayUsageMetric,
  incrementUsageMetric,
  listActiveWebPushSubscriptions,
  recordWebPushDeliveryAttempt,
  setAppStateJson,
} from './db.ts';
import {
  DEFAULT_FREE_TIER_LIMITS,
  evaluateFreeTierBudget,
} from '../src/engine/cloudTaskEngine.ts';
import { getVapidKeyState, sendEncryptedWebPush } from './webPushCrypto.ts';
import { redactSecrets } from './security.ts';

const NOTIFICATION_STATE_KEY = 'notification_channels_v1';

interface StoredNotificationPreferences {
  telegramEnabled: boolean;
  discordEnabled: boolean;
  webPushEnabled: boolean;
  minPriority: NotificationPriority;
  cooldownSec: number;
  events: {
    whaleTransfers: boolean;
    highEvSignals: boolean;
    orderFills: boolean;
    riskEmergency: boolean;
  };
  encryptedSecrets: string | null;
  updatedAtUtc: string | null;
}

const DEFAULT_NOTIFICATION_PREFS: StoredNotificationPreferences = {
  telegramEnabled: false,
  discordEnabled: false,
  webPushEnabled: false,
  minPriority: 'HIGH_ONLY',
  cooldownSec: 45,
  events: {
    whaleTransfers: true,
    highEvSignals: true,
    orderFills: true,
    riskEmergency: true,
  },
  encryptedSecrets: null,
  updatedAtUtc: null,
};

interface DecryptedNotificationSecrets {
  telegramBotToken: string;
  telegramChatId: string;
  discordWebhookUrl: string;
}

const lastSentByKey = new Map<string, number>();
const deliveryReceipts: NotificationDeliveryReceipt[] = [];
const MAX_RECEIPTS = 50;

function recordReceipt(entry: Omit<NotificationDeliveryReceipt, 'id' | 'timestampUtc'>): void {
  const receipt: NotificationDeliveryReceipt = {
    id: `NTF-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    ...entry,
    timestampUtc: new Date().toISOString(),
  };
  deliveryReceipts.unshift(receipt);
  if (deliveryReceipts.length > MAX_RECEIPTS) {
    deliveryReceipts.length = MAX_RECEIPTS;
  }
}

function loadPrefs(): StoredNotificationPreferences {
  const stored = getAppStateJson<Partial<StoredNotificationPreferences>>(
    NOTIFICATION_STATE_KEY,
    DEFAULT_NOTIFICATION_PREFS,
  );
  return {
    ...DEFAULT_NOTIFICATION_PREFS,
    ...stored,
    events: {
      ...DEFAULT_NOTIFICATION_PREFS.events,
      ...(stored.events ?? {}),
    },
  };
}

function decryptSecrets(prefs: StoredNotificationPreferences): DecryptedNotificationSecrets {
  if (!prefs.encryptedSecrets) {
    return { telegramBotToken: '', telegramChatId: '', discordWebhookUrl: '' };
  }
  try {
    const dec = decryptSecretPayload(prefs.encryptedSecrets);
    return {
      telegramBotToken: dec.apiKey === '__NONE__' ? '' : dec.apiKey,
      discordWebhookUrl: dec.apiSecret === '__NONE__' ? '' : dec.apiSecret,
      telegramChatId: dec.passphrase && dec.passphrase !== '__NONE__' ? dec.passphrase : '',
    };
  } catch {
    return { telegramBotToken: '', telegramChatId: '', discordWebhookUrl: '' };
  }
}

export function getNotificationChannelConfigSummary(): NotificationChannelConfig {
  const prefs = loadPrefs();
  const secrets = decryptSecrets(prefs);
  return {
    telegramEnabled: Boolean(prefs.telegramEnabled && secrets.telegramBotToken && secrets.telegramChatId),
    discordEnabled: Boolean(prefs.discordEnabled && secrets.discordWebhookUrl),
    webPushEnabled: Boolean(prefs.webPushEnabled),
    minPriority: prefs.minPriority,
    cooldownSec: prefs.cooldownSec,
    events: { ...prefs.events },
    hasTelegramToken: Boolean(secrets.telegramBotToken),
    telegramChatIdMasked: maskSecretValue(secrets.telegramChatId, 4),
    hasDiscordWebhook: Boolean(secrets.discordWebhookUrl),
    discordWebhookMasked: maskDiscordWebhookUrl(secrets.discordWebhookUrl),
    updatedAtUtc: prefs.updatedAtUtc,
  };
}

export function getNotificationDeliveryReceipts(limit = 30): NotificationDeliveryReceipt[] {
  return deliveryReceipts.slice(0, Math.max(1, Math.min(MAX_RECEIPTS, limit)));
}

export interface UpdateNotificationConfigInput {
  telegramEnabled?: boolean;
  discordEnabled?: boolean;
  webPushEnabled?: boolean;
  minPriority?: NotificationPriority;
  cooldownSec?: number;
  events?: Partial<NotificationChannelConfig['events']>;
  telegramBotToken?: string;
  telegramChatId?: string;
  discordWebhookUrl?: string;
  clearTelegram?: boolean;
  clearDiscord?: boolean;
}

export function updateNotificationChannelConfig(
  input: UpdateNotificationConfigInput,
): NotificationChannelConfig {
  const current = loadPrefs();
  const prevSecrets = decryptSecrets(current);

  let telegramBotToken = prevSecrets.telegramBotToken;
  let telegramChatId = prevSecrets.telegramChatId;
  let discordWebhookUrl = prevSecrets.discordWebhookUrl;

  if (input.clearTelegram) {
    telegramBotToken = '';
    telegramChatId = '';
  } else {
    const rawToken = typeof input.telegramBotToken === 'string' ? input.telegramBotToken.trim() : '';
    const rawChat = typeof input.telegramChatId === 'string' ? input.telegramChatId.trim() : '';
    if (rawToken && !rawToken.includes('••••')) {
      const check = validateTelegramBotToken(rawToken);
      if (!check.valid) {
        throw new Error(check.reason || 'Telegram Bot Token không hợp lệ.');
      }
      telegramBotToken = check.normalizedToken;
    }
    if (rawChat && !rawChat.includes('••••')) {
      const check = validateTelegramChatId(rawChat);
      if (!check.valid) {
        throw new Error(check.reason || 'Telegram Chat ID không hợp lệ.');
      }
      telegramChatId = check.normalizedChatId;
    }
  }

  if (input.clearDiscord) {
    discordWebhookUrl = '';
  } else {
    const rawHook = typeof input.discordWebhookUrl === 'string' ? input.discordWebhookUrl.trim() : '';
    if (rawHook && !rawHook.includes('••••')) {
      const check = validateDiscordWebhookUrl(rawHook);
      if (!check.valid) {
        throw new Error(check.reason || 'Discord Webhook URL không hợp lệ.');
      }
      discordWebhookUrl = check.normalizedUrl;
    }
  }

  const nextPriority: NotificationPriority =
    input.minPriority === 'ALL' ||
    input.minPriority === 'HIGH_ONLY' ||
    input.minPriority === 'CRITICAL_ONLY'
      ? input.minPriority
      : current.minPriority;

  const cooldownRaw = Number(input.cooldownSec);
  const nextCooldown = Number.isFinite(cooldownRaw)
    ? Math.max(5, Math.min(3600, Math.round(cooldownRaw)))
    : current.cooldownSec;

  const hasAnySecret = Boolean(telegramBotToken || telegramChatId || discordWebhookUrl);
  const encryptedSecrets = hasAnySecret
    ? encryptSecretPayload({
        apiKey: telegramBotToken || '__NONE__',
        apiSecret: discordWebhookUrl || '__NONE__',
        passphrase: telegramChatId || '__NONE__',
      })
    : null;

  const nextPrefs: StoredNotificationPreferences = {
    telegramEnabled:
      typeof input.telegramEnabled === 'boolean' ? input.telegramEnabled : current.telegramEnabled,
    discordEnabled:
      typeof input.discordEnabled === 'boolean' ? input.discordEnabled : current.discordEnabled,
    webPushEnabled:
      typeof input.webPushEnabled === 'boolean' ? input.webPushEnabled : current.webPushEnabled,
    minPriority: nextPriority,
    cooldownSec: nextCooldown,
    events: {
      whaleTransfers:
        typeof input.events?.whaleTransfers === 'boolean'
          ? input.events.whaleTransfers
          : current.events.whaleTransfers,
      highEvSignals:
        typeof input.events?.highEvSignals === 'boolean'
          ? input.events.highEvSignals
          : current.events.highEvSignals,
      orderFills:
        typeof input.events?.orderFills === 'boolean'
          ? input.events.orderFills
          : current.events.orderFills,
      riskEmergency:
        typeof input.events?.riskEmergency === 'boolean'
          ? input.events.riskEmergency
          : current.events.riskEmergency,
    },
    encryptedSecrets,
    updatedAtUtc: new Date().toISOString(),
  };

  setAppStateJson(NOTIFICATION_STATE_KEY, nextPrefs, true);
  return getNotificationChannelConfigSummary();
}

export function rotateNotificationSecretsInVault(
  env: NodeJS.ProcessEnv = process.env,
): { rotated: boolean; failed: boolean } {
  const current = loadPrefs();
  if (!current.encryptedSecrets) {
    return { rotated: false, failed: false };
  }
  try {
    const res = rotateEncryptedSecretPayload(current.encryptedSecrets, env);
    if (!res.rotated) {
      return { rotated: false, failed: false };
    }
    setAppStateJson(
      NOTIFICATION_STATE_KEY,
      {
        ...current,
        encryptedSecrets: res.encryptedJson,
        updatedAtUtc: new Date().toISOString(),
      },
      true,
    );
    return { rotated: true, failed: false };
  } catch {
    return { rotated: false, failed: true };
  }
}

export async function dispatchNotificationEvent(params: {
  eventType: NotificationEventType;
  priority: 'CRITICAL' | 'HIGH' | 'INFO';
  dedupeKey: string;
  title: string;
  body: string;
  url?: string;
}): Promise<{
  dispatched: boolean;
  results: Array<{
    channel: 'TELEGRAM' | 'DISCORD' | 'WEB_PUSH';
    ok: boolean;
    httpStatus: number | null;
    error?: string;
  }>;
}> {
  const prefs = loadPrefs();
  const secrets = decryptSecrets(prefs);
  const summary = getNotificationChannelConfigSummary();

  const results: Array<{
    channel: 'TELEGRAM' | 'DISCORD' | 'WEB_PUSH';
    ok: boolean;
    httpStatus: number | null;
    error?: string;
  }> = [];

  if (!summary.telegramEnabled && !summary.discordEnabled && !summary.webPushEnabled) {
    return { dispatched: false, results };
  }

  const nowMs = Date.now();
  const gate = shouldDispatchNotification({
    config: summary,
    eventType: params.eventType,
    priority: params.priority,
    dedupeKey: params.dedupeKey,
    lastSentByKey,
    nowMs,
  });

  if (!gate.allowed) {
    if (gate.reason === 'COOLDOWN_THROTTLED') {
      recordReceipt({
        channel: summary.telegramEnabled ? 'TELEGRAM' : 'DISCORD',
        eventType: params.eventType,
        priority: params.priority,
        title: params.title,
        status: 'SKIPPED_THROTTLED',
        error: 'Chặn spam theo chu kỳ Cooldown.',
      });
    }
    return { dispatched: false, results };
  }

  lastSentByKey.set(params.dedupeKey, nowMs);
  if (lastSentByKey.size > 400) {
    const cutoff = nowMs - 3600_000;
    for (const [k, ts] of lastSentByKey.entries()) {
      if (ts < cutoff) lastSentByKey.delete(k);
    }
  }

  const jobs: Array<Promise<void>> = [];

  if (summary.telegramEnabled && secrets.telegramBotToken && secrets.telegramChatId) {
    jobs.push(
      (async () => {
        const tokenCheck = validateTelegramBotToken(secrets.telegramBotToken);
        const chatCheck = validateTelegramChatId(secrets.telegramChatId);
        if (!tokenCheck.valid || !chatCheck.valid) {
          recordReceipt({
            channel: 'TELEGRAM',
            eventType: params.eventType,
            priority: params.priority,
            title: params.title,
            status: 'FAILED',
            error: tokenCheck.reason || chatCheck.reason || 'Telegram credentials invalid.',
          });
          results.push({
            channel: 'TELEGRAM',
            ok: false,
            httpStatus: null,
            error: 'Telegram credentials invalid.',
          });
          return;
        }
        try {
          const endpoint = `https://api.telegram.org/bot${encodeURIComponent(tokenCheck.normalizedToken)}/sendMessage`;
          const text = `${params.title}\n\n${params.body}`;
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatCheck.normalizedChatId,
              text: text.slice(0, 3900),
              disable_web_page_preview: true,
            }),
            signal: AbortSignal.timeout(4500),
          });
          if (resp.ok) {
            recordReceipt({
              channel: 'TELEGRAM',
              eventType: params.eventType,
              priority: params.priority,
              title: params.title,
              status: 'DELIVERED',
              httpStatus: resp.status,
            });
            results.push({ channel: 'TELEGRAM', ok: true, httpStatus: resp.status });
          } else {
            const errMsg = `Telegram HTTP ${resp.status}`;
            recordReceipt({
              channel: 'TELEGRAM',
              eventType: params.eventType,
              priority: params.priority,
              title: params.title,
              status: 'FAILED',
              httpStatus: resp.status,
              error: errMsg,
            });
            results.push({ channel: 'TELEGRAM', ok: false, httpStatus: resp.status, error: errMsg });
          }
        } catch (err) {
          const msg = redactSecrets(err instanceof Error ? err.message : 'Telegram request error').slice(0, 160);
          recordReceipt({
            channel: 'TELEGRAM',
            eventType: params.eventType,
            priority: params.priority,
            title: params.title,
            status: 'FAILED',
            httpStatus: null,
            error: msg,
          });
          results.push({ channel: 'TELEGRAM', ok: false, httpStatus: null, error: msg });
        }
      })(),
    );
  }

  if (summary.discordEnabled && secrets.discordWebhookUrl) {
    jobs.push(
      (async () => {
        const hookCheck = validateDiscordWebhookUrl(secrets.discordWebhookUrl);
        if (!hookCheck.valid) {
          recordReceipt({
            channel: 'DISCORD',
            eventType: params.eventType,
            priority: params.priority,
            title: params.title,
            status: 'FAILED',
            error: hookCheck.reason || 'Invalid Discord webhook URL.',
          });
          results.push({
            channel: 'DISCORD',
            ok: false,
            httpStatus: null,
            error: 'Invalid Discord webhook URL.',
          });
          return;
        }
        try {
          const color =
            params.priority === 'CRITICAL'
              ? 0xef4444
              : params.priority === 'HIGH'
                ? 0xf59e0b
                : 0x10b981;
          const resp = await fetch(hookCheck.normalizedUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: 'OMNISENT AI Command Center',
              embeds: [
                {
                  title: params.title.slice(0, 250),
                  description: params.body.slice(0, 3500),
                  color,
                  timestamp: new Date().toISOString(),
                },
              ],
            }),
            signal: AbortSignal.timeout(4500),
          });
          if (resp.ok || resp.status === 204) {
            recordReceipt({
              channel: 'DISCORD',
              eventType: params.eventType,
              priority: params.priority,
              title: params.title,
              status: 'DELIVERED',
              httpStatus: resp.status,
            });
            results.push({ channel: 'DISCORD', ok: true, httpStatus: resp.status });
          } else {
            const errMsg = `Discord HTTP ${resp.status}`;
            recordReceipt({
              channel: 'DISCORD',
              eventType: params.eventType,
              priority: params.priority,
              title: params.title,
              status: 'FAILED',
              httpStatus: resp.status,
              error: errMsg,
            });
            results.push({ channel: 'DISCORD', ok: false, httpStatus: resp.status, error: errMsg });
          }
        } catch (err) {
          const msg = redactSecrets(err instanceof Error ? err.message : 'Discord webhook error').slice(0, 160);
          recordReceipt({
            channel: 'DISCORD',
            eventType: params.eventType,
            priority: params.priority,
            title: params.title,
            status: 'FAILED',
            httpStatus: null,
            error: msg,
          });
          results.push({ channel: 'DISCORD', ok: false, httpStatus: null, error: msg });
        }
      })(),
    );
  }

  if (summary.webPushEnabled) {
    jobs.push(
      (async () => {
        const subs = listActiveWebPushSubscriptions(50);
        if (subs.length === 0) {
          return;
        }
        const pushDailyLimit = Number(process.env.PUSH_MAX_PER_DAY || DEFAULT_FREE_TIER_LIMITS.pushDailyLimit);
        const budget = evaluateFreeTierBudget({
          usage: getTodayUsageMetric(),
          pushDailyLimit,
        });
        if (budget.pushSentUsed >= budget.pushDailyLimit && params.priority !== 'CRITICAL') {
          const msg = `Free-First Push ceiling reached (${budget.pushSentUsed}/${budget.pushDailyLimit})`;
          recordReceipt({
            channel: 'WEB_PUSH',
            eventType: params.eventType,
            priority: params.priority,
            title: params.title,
            status: 'SKIPPED_THROTTLED',
            error: msg,
          });
          results.push({ channel: 'WEB_PUSH', ok: false, httpStatus: 429, error: msg });
          return;
        }

        const vapidState = getVapidKeyState();
        if (!vapidState.available || !vapidState.bundle) {
          const msg = vapidState.error || 'PUSH_VAPID_NOT_CONFIGURED';
          recordReceipt({
            channel: 'WEB_PUSH',
            eventType: params.eventType,
            priority: params.priority,
            title: params.title,
            status: 'FAILED',
            httpStatus: 503,
            error: msg,
          });
          results.push({ channel: 'WEB_PUSH', ok: false, httpStatus: 503, error: msg });
          return;
        }
        const vapid = vapidState.bundle;
        const deliveries = await Promise.all(
          subs.map(async (sub) => {
            const res = await sendEncryptedWebPush(
              sub,
              {
                title: params.title,
                body: params.body,
                tag: params.dedupeKey,
                url: params.url ?? '/?tab=command',
                priority: params.priority,
              },
              vapid,
            );
            recordWebPushDeliveryAttempt(sub.endpoint, res.ok);
            if (res.gone) {
              deactivateWebPushSubscription(sub.endpoint);
            }
            return res;
          }),
        );

        const okCount = deliveries.filter((d) => d.ok).length;
        if (okCount > 0) {
          incrementUsageMetric({ pushSent: okCount });
        }
        const firstSuccess = deliveries.find((d) => d.ok);
        const firstFailure = deliveries.find((d) => !d.ok);
        if (okCount > 0) {
          recordReceipt({
            channel: 'WEB_PUSH',
            eventType: params.eventType,
            priority: params.priority,
            title: `${params.title} (${okCount}/${subs.length} thiết bị)`,
            status: 'DELIVERED',
            httpStatus: firstSuccess?.httpStatus ?? 201,
          });
          results.push({
            channel: 'WEB_PUSH',
            ok: true,
            httpStatus: firstSuccess?.httpStatus ?? 201,
          });
        } else {
          const errMsg = firstFailure?.error ?? 'Web Push delivery failed';
          recordReceipt({
            channel: 'WEB_PUSH',
            eventType: params.eventType,
            priority: params.priority,
            title: params.title,
            status: 'FAILED',
            httpStatus: firstFailure?.httpStatus ?? null,
            error: errMsg,
          });
          results.push({
            channel: 'WEB_PUSH',
            ok: false,
            httpStatus: firstFailure?.httpStatus ?? null,
            error: errMsg,
          });
        }
      })(),
    );
  }

  await Promise.all(jobs);
  return { dispatched: results.some((r) => r.ok), results };
}

export function notifyWhaleAlertsAsync(alerts: SmartWhaleTransferAlert[]): void {
  if (!alerts || alerts.length === 0) return;
  const top = alerts.find((a) => a.severity === 'CRITICAL') ?? alerts.find((a) => a.severity === 'HIGH') ?? alerts[0];
  if (!top) return;
  const formatted = formatWhaleAlertNotification(top);
  void dispatchNotificationEvent({
    eventType: 'WHALE_ALERT',
    ...formatted,
  });
}

export function notifyOrderEventAsync(params: {
  action: 'OPENED' | 'CLOSED';
  symbol: string;
  side: OrderSide;
  quantity: number;
  price: number;
  venue: 'PAPER_SIMULATOR' | 'LIVE_EXCHANGE';
  exchange: string;
  realizedNetUsd?: number;
  rMultiple?: number;
}): void {
  const formatted = formatOrderNotification(params);
  void dispatchNotificationEvent({
    eventType: 'ORDER_FILL',
    ...formatted,
  });
}

export function notifyHighEvSignalAsync(signal: TradingSignal): void {
  if (signal.state !== 'APPROVED' || signal.direction === 'NO_TRADE') return;
  const ev = signal.expectedValueR ?? 0;
  if (ev < 0.35 && signal.confidenceScore < 80) return;
  void dispatchNotificationEvent({
    eventType: 'HIGH_EV_SIGNAL',
    priority: ev >= 0.65 || signal.confidenceScore >= 86 ? 'HIGH' : 'INFO',
    dedupeKey: `SIGNAL:${signal.symbol}:${signal.direction}`,
    title: `Tín hiệu AI EV Cao: ${signal.symbol} ${signal.direction}`,
    body: `Confidence ${signal.confidenceScore}/100 · EV +${ev.toFixed(2)}R · R:R ${signal.riskReward.toFixed(2)}x\nEntry $${signal.entryRange[0]} · SL $${signal.stopLoss} · TP $${signal.takeProfitLevels[1] ?? signal.takeProfitLevels[0]}`,
  });
}

export function notifyEmergencyRiskAsync(reason: string): void {
  void dispatchNotificationEvent({
    eventType: 'EMERGENCY_RISK',
    priority: 'CRITICAL',
    dedupeKey: 'EMERGENCY_STOP_RISK',
    title: 'KHẨN CẤP: OMNISENT EMERGENCY_STOP ĐÃ KÍCH HOẠT',
    body: reason,
  });
}
