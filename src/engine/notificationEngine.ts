import type {
  NotificationChannelConfig,
  NotificationEventType,
  NotificationPriority,
  OrderSide,
  SmartWhaleTransferAlert,
} from './types.ts';

export const ALLOWED_DISCORD_WEBHOOK_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

export function validateDiscordWebhookUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string;
  reason?: string;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, normalizedUrl: '', reason: 'Discord Webhook URL không được để trống.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: '', reason: 'Discord Webhook URL không đúng định dạng URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, normalizedUrl: '', reason: 'Discord Webhook bắt buộc dùng HTTPS.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!ALLOWED_DISCORD_WEBHOOK_HOSTS.has(hostname)) {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'Chỉ chấp nhận hostname chính thức của Discord (discord.com / discordapp.com).',
    };
  }
  if (parsed.port && parsed.port !== '443') {
    return { valid: false, normalizedUrl: '', reason: 'Discord Webhook không cho phép cổng tùy chỉnh.' };
  }

  // Strict path format: /api/webhooks/<numeric_id>/<token>
  const match = /^\/api\/(?:v\d+\/)?webhooks\/(\d{15,24})\/([A-Za-z0-9_-]{24,128})$/.exec(
    parsed.pathname,
  );
  if (!match) {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'Đường dẫn Discord Webhook phải khớp mẫu /api/webhooks/{id}/{token}.',
    };
  }

  // Strip query parameters/fragments so only verified webhook URL is stored
  const normalizedUrl = `https://${hostname}/api/webhooks/${match[1]}/${match[2]}`;
  return { valid: true, normalizedUrl };
}

export function validateTelegramBotToken(rawToken: string): {
  valid: boolean;
  normalizedToken: string;
  reason?: string;
} {
  const token = String(rawToken || '').trim();
  if (!token) {
    return { valid: false, normalizedToken: '', reason: 'Telegram Bot Token không được để trống.' };
  }
  if (!/^\d{6,14}:[A-Za-z0-9_-]{20,80}$/.test(token)) {
    return {
      valid: false,
      normalizedToken: '',
      reason: 'Telegram Bot Token phải đúng định dạng <bot_id>:<secret>.',
    };
  }
  return { valid: true, normalizedToken: token };
}

export function validateTelegramChatId(rawChatId: string): {
  valid: boolean;
  normalizedChatId: string;
  reason?: string;
} {
  const chatId = String(rawChatId || '').trim();
  if (!chatId) {
    return { valid: false, normalizedChatId: '', reason: 'Telegram Chat ID không được để trống.' };
  }
  if (!/^(-?\d{5,20}|@[A-Za-z0-9_]{4,36})$/.test(chatId)) {
    return {
      valid: false,
      normalizedChatId: '',
      reason: 'Telegram Chat ID phải là số ID (vd: -1001234567890) hoặc @channel_name.',
    };
  }
  return { valid: true, normalizedChatId: chatId };
}

export function maskSecretValue(raw: string | null | undefined, visibleTail = 4): string | null {
  const clean = String(raw ?? '').trim();
  if (!clean) return null;
  if (clean.length <= visibleTail + 4) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-visibleTail)}`;
}

export function maskDiscordWebhookUrl(rawUrl: string | null | undefined): string | null {
  const clean = String(rawUrl ?? '').trim();
  if (!clean) return null;
  const check = validateDiscordWebhookUrl(clean);
  if (!check.valid) return 'https://discord.com/api/webhooks/••••';
  try {
    const parsed = new URL(check.normalizedUrl);
    const parts = parsed.pathname.split('/');
    const id = parts[parts.length - 2] ?? '';
    const tok = parts[parts.length - 1] ?? '';
    return `https://${parsed.hostname}/api/webhooks/${id.slice(0, 4)}••••${id.slice(-3)}/${tok.slice(0, 4)}••••`;
  } catch {
    return 'https://discord.com/api/webhooks/••••';
  }
}

export function shouldDispatchNotification(params: {
  config: NotificationChannelConfig;
  eventType: NotificationEventType;
  priority: 'CRITICAL' | 'HIGH' | 'INFO';
  dedupeKey: string;
  lastSentByKey: Map<string, number>;
  nowMs?: number;
}): { allowed: boolean; reason?: string } {
  const { config, eventType, priority, dedupeKey, lastSentByKey, nowMs = Date.now() } = params;

  if (eventType !== 'SYSTEM_TEST') {
    if (eventType === 'WHALE_ALERT' && !config.events.whaleTransfers) {
      return { allowed: false, reason: 'EVENT_DISABLED' };
    }
    if (eventType === 'HIGH_EV_SIGNAL' && !config.events.highEvSignals) {
      return { allowed: false, reason: 'EVENT_DISABLED' };
    }
    if (eventType === 'ORDER_FILL' && !config.events.orderFills) {
      return { allowed: false, reason: 'EVENT_DISABLED' };
    }
    if (eventType === 'EMERGENCY_RISK' && !config.events.riskEmergency) {
      return { allowed: false, reason: 'EVENT_DISABLED' };
    }

    const minPriority: NotificationPriority = config.minPriority;
    if (minPriority === 'CRITICAL_ONLY' && priority !== 'CRITICAL') {
      return { allowed: false, reason: 'PRIORITY_BELOW_CRITICAL' };
    }
    if (minPriority === 'HIGH_ONLY' && priority === 'INFO') {
      return { allowed: false, reason: 'PRIORITY_BELOW_HIGH' };
    }

    const cooldownMs = Math.max(5, Math.min(3600, config.cooldownSec)) * 1000;
    const prevMs = lastSentByKey.get(dedupeKey) ?? 0;
    if (prevMs > 0 && nowMs - prevMs < cooldownMs) {
      return { allowed: false, reason: 'COOLDOWN_THROTTLED' };
    }
  }

  return { allowed: true };
}

export function formatWhaleAlertNotification(alert: SmartWhaleTransferAlert): {
  title: string;
  body: string;
  priority: 'CRITICAL' | 'HIGH' | 'INFO';
  dedupeKey: string;
} {
  const priority: 'CRITICAL' | 'HIGH' | 'INFO' =
    alert.severity === 'CRITICAL' ? 'CRITICAL' : alert.severity === 'HIGH' ? 'HIGH' : 'INFO';
  const venueSuffix = alert.venue ? ` · ${alert.venue}` : '';
  const title = `[${alert.severity}] Cá mập ${alert.asset} · ${alert.direction}${venueSuffix}`;
  const body = `${alert.headline}\n${alert.rationale}\nImpact: ${alert.impact} ($${Math.round(alert.amountUsd).toLocaleString('en-US')})`;
  return {
    title,
    body,
    priority,
    dedupeKey: `WHALE:${alert.asset}:${alert.direction}:${alert.severity}`,
  };
}

export function formatOrderNotification(params: {
  action: 'OPENED' | 'CLOSED';
  symbol: string;
  side: OrderSide;
  quantity: number;
  price: number;
  venue: 'PAPER_SIMULATOR' | 'LIVE_EXCHANGE';
  exchange: string;
  realizedNetUsd?: number;
  rMultiple?: number;
}): {
  title: string;
  body: string;
  priority: 'HIGH' | 'INFO';
  dedupeKey: string;
} {
  const venueLabel = params.venue === 'LIVE_EXCHANGE' ? `LIVE (${params.exchange.toUpperCase()})` : 'PAPER';
  if (params.action === 'OPENED') {
    return {
      title: `Khớp lệnh ${venueLabel}: ${params.symbol} ${params.side}`,
      body: `Khối lượng ${params.quantity} @ $${params.price} trên ${params.exchange.toUpperCase()}.`,
      priority: params.venue === 'LIVE_EXCHANGE' ? 'HIGH' : 'INFO',
      dedupeKey: `ORDER_OPEN:${params.symbol}:${params.side}:${params.venue}`,
    };
  }
  const pnl = params.realizedNetUsd ?? 0;
  const rVal = params.rMultiple ?? 0;
  return {
    title: `Đóng vị thế ${venueLabel}: ${params.symbol} (${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)})`,
    body: `Giá đóng $${params.price} · R-Multiple ${rVal >= 0 ? '+' : ''}${rVal.toFixed(2)}R.`,
    priority: Math.abs(rVal) >= 1.5 || params.venue === 'LIVE_EXCHANGE' ? 'HIGH' : 'INFO',
    dedupeKey: `ORDER_CLOSE:${params.symbol}:${params.side}`,
  };
}
