import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  CloudCog,
  Database,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  TestTube2,
  Unplug,
  Upload,
  Zap,
} from 'lucide-react';
import { getLocalizedExchangeSpec } from '../engine/exchangeCatalog';
import type {
  AlwaysOnCloudStatusResponse,
  AuditChainVerifyResponse,
  AuditLogEntry,
  ExchangeEnvironment,
  ExchangeInfo,
  ExchangeVerificationStatus,
  LiveExecutionArmStatus,
  NotificationChannelConfig,
  NotificationDeliveryReceipt,
  NotificationPriority,
  SystemHealthDiagnosticsResponse,
} from '../engine/types';
import { useI18n } from '../i18n/I18nContext';
import { apiFetch, clearAuthSession, getAuthToken, setAuthSession } from '../lib/apiClient';

interface ExchangeSecurityHubProps {
  exchanges: ExchangeInfo[];
  auditLogs: AuditLogEntry[];
  liveFeedActive: boolean;
  onRefreshExchanges: () => void;
}

type RegistryFilter = 'ALL' | 'CONFIGURED' | 'TESTNET' | 'SPOT' | 'FUTURES';

interface FeedbackState {
  tone: 'success' | 'warning' | 'error';
  text: string;
  latencyMs?: number;
  detectedEquityUsd?: number | null;
}

function getVerificationLabel(
  ex: ExchangeInfo,
  t: ReturnType<typeof useI18n>['t'],
): {
  label: string;
  colorClass: string;
} {
  if (!ex.hasApiKeyConfigured) {
    return ex.connectionStatus === 'PUBLIC_ONLY'
      ? { label: t('sec.status.publicFeed'), colorClass: 'text-cyan-400' }
      : { label: t('sec.status.notConnected'), colorClass: 'text-slate-500' };
  }
  switch (ex.verificationStatus as ExchangeVerificationStatus) {
    case 'VERIFIED_LIVE':
      return { label: t('sec.status.verifiedLive'), colorClass: 'text-emerald-400' };
    case 'VERIFIED_TESTNET':
      return { label: t('sec.status.verifiedTestnet'), colorClass: 'text-cyan-300' };
    case 'VAULT_STORED_UNVERIFIED':
      return { label: t('sec.status.vaultUnverified'), colorClass: 'text-amber-400' };
    case 'AUTH_FAILED':
      return { label: t('sec.status.authFailed'), colorClass: 'text-rose-400' };
    default:
      return { label: t('sec.status.vaultStored'), colorClass: 'text-slate-300' };
  }
}

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray.buffer;
}

export const ExchangeSecurityHub: React.FC<ExchangeSecurityHubProps> = ({
  exchanges,
  auditLogs,
  liveFeedActive,
  onRefreshExchanges,
}) => {
  const { locale, t } = useI18n();
  const [selectedId, setSelectedId] = useState<string>(exchanges[0]?.id ?? 'binance');
  const [environment, setEnvironment] = useState<ExchangeEnvironment>('MAINNET');
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<RegistryFilter>('ALL');

  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);

  const [spotTrade, setSpotTrade] = useState(true);
  const [futuresTrade, setFuturesTrade] = useState(true);

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [batchVerifying, setBatchVerifying] = useState(false);
  const [canStageUnverified, setCanStageUnverified] = useState(false);
  const [allowUnverifiedStage, setAllowUnverifiedStage] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);

  const [auditVerify, setAuditVerify] = useState<AuditChainVerifyResponse | null>(null);
  const [auditVerifying, setAuditVerifying] = useState(false);
  const [infraHealth, setInfraHealth] = useState<SystemHealthDiagnosticsResponse | null>(null);
  const [infraLoading, setInfraLoading] = useState(false);
  const [infraActionBusy, setInfraActionBusy] = useState<'migrate' | 'sync' | 'revoke' | null>(null);
  const [infraFeedback, setInfraFeedback] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [authSessionMeta, setAuthSessionMeta] = useState<{
    hasClaimedCredential: boolean;
    activeSessionsCount: number | null;
    authenticated: boolean;
  } | null>(null);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [currentPassphrase, setCurrentPassphrase] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [rotateBusy, setRotateBusy] = useState(false);
  const [rotateFeedback, setRotateFeedback] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Multi-Channel Smart Alert Console state
  const [notifConfig, setNotifConfig] = useState<NotificationChannelConfig | null>(null);
  const [notifReceipts, setNotifReceipts] = useState<NotificationDeliveryReceipt[]>([]);
  const [telegramEnabled, setTelegramEnabled] = useState(false);
  const [discordEnabled, setDiscordEnabled] = useState(false);
  const [webPushEnabled, setWebPushEnabled] = useState(false);
  const [notifPriority, setNotifPriority] = useState<NotificationPriority>('HIGH_ONLY');
  const [notifCooldownSec, setNotifCooldownSec] = useState(45);
  const [notifEvents, setNotifEvents] = useState({
    whaleTransfers: true,
    highEvSignals: true,
    orderFills: true,
    riskEmergency: true,
  });
  const [telegramBotTokenInput, setTelegramBotTokenInput] = useState('');
  const [telegramChatIdInput, setTelegramChatIdInput] = useState('');
  const [discordWebhookInput, setDiscordWebhookInput] = useState('');
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifTesting, setNotifTesting] = useState(false);
  const [notifFeedback, setNotifFeedback] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [pushPermission, setPushPermission] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );
  const [pushSubscribedEndpoint, setPushSubscribedEndpoint] = useState<string | null>(null);
  const [pushSubscribing, setPushSubscribing] = useState(false);

  // Always-On Cloud Engine & Free-First Quota state
  const [cloudStatus, setCloudStatus] = useState<AlwaysOnCloudStatusResponse | null>(null);
  const [cloudRunning, setCloudRunning] = useState(false);

  // Live Exchange 2-Step Arming Gate state
  const [liveArmStatus, setLiveArmStatus] = useState<LiveExecutionArmStatus | null>(null);
  const [liveArmRemainingSec, setLiveArmRemainingSec] = useState(0);
  const [armExchangeId, setArmExchangeId] = useState('binance');
  const [armTtlMinutes, setArmTtlMinutes] = useState(30);
  const [armPassphrase, setArmPassphrase] = useState('');
  const [armBusy, setArmBusy] = useState<'arm' | 'disarm' | null>(null);
  const [armFeedback, setArmFeedback] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Multi-Device Workspace Sync Snapshot import ref
  const snapshotInputRef = useRef<HTMLInputElement | null>(null);

  const applyNotifConfigState = useCallback((cfg: NotificationChannelConfig) => {
    setNotifConfig(cfg);
    setTelegramEnabled(cfg.telegramEnabled);
    setDiscordEnabled(cfg.discordEnabled);
    setWebPushEnabled(cfg.webPushEnabled);
    setNotifPriority(cfg.minPriority);
    setNotifCooldownSec(cfg.cooldownSec);
    setNotifEvents({ ...cfg.events });
    window.dispatchEvent(new CustomEvent('omnisent:notif-config-updated', { detail: cfg }));
  }, []);

  const loadInfraHealth = useCallback(async (probePg = false) => {
    setInfraLoading(true);
    try {
      const [healthRes, authRes, cloudRes] = await Promise.all([
        apiFetch(probePg ? '/api/health?probe=1' : '/api/health'),
        apiFetch('/api/auth/status'),
        apiFetch('/api/cloud/status'),
      ]);
      if (healthRes.ok) {
        const data = (await healthRes.json()) as SystemHealthDiagnosticsResponse;
        setInfraHealth(data);
        if (data.liveArmStatus) {
          setLiveArmStatus(data.liveArmStatus);
          setLiveArmRemainingSec(data.liveArmStatus.remainingSeconds ?? 0);
        }
      }
      if (cloudRes.ok) {
        const cData = (await cloudRes.json()) as AlwaysOnCloudStatusResponse;
        setCloudStatus(cData);
      }
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.ready
          .then((reg) => reg.pushManager?.getSubscription())
          .then((sub) => setPushSubscribedEndpoint(sub?.endpoint ?? null))
          .catch(() => null);
      }
      let canQueryProtected = true;
      if (authRes.ok) {
        const authData = (await authRes.json()) as {
          authEnforced?: boolean;
          hasClaimedCredential?: boolean;
          activeSessionsCount?: number | null;
          authenticated?: boolean;
        };
        setAuthSessionMeta({
          hasClaimedCredential: Boolean(authData.hasClaimedCredential),
          activeSessionsCount:
            typeof authData.activeSessionsCount === 'number' ? authData.activeSessionsCount : null,
          authenticated: Boolean(authData.authenticated),
        });
        canQueryProtected = !authData.authEnforced || Boolean(authData.authenticated);
      }
      if (canQueryProtected) {
        const headers: Record<string, string> = {};
        const tok = getAuthToken();
        if (tok) headers.Authorization = `Bearer ${tok}`;
        const [notifRes, armRes] = await Promise.all([
          fetch('/api/notifications/config', { cache: 'no-store', headers }),
          fetch('/api/execution/live-status', { cache: 'no-store', headers }),
        ]);
        if (notifRes.ok) {
          const nData = (await notifRes.json()) as {
            config?: NotificationChannelConfig;
            receipts?: NotificationDeliveryReceipt[];
          };
          if (nData.config) applyNotifConfigState(nData.config);
          if (Array.isArray(nData.receipts)) setNotifReceipts(nData.receipts);
        }
        if (armRes.ok) {
          const aData = (await armRes.json()) as LiveExecutionArmStatus;
          setLiveArmStatus(aData);
          setLiveArmRemainingSec(aData.remainingSeconds ?? 0);
        }
      }
    } catch {
      // ignore network error cleanly
    } finally {
      setInfraLoading(false);
    }
  }, [applyNotifConfigState]);

  useEffect(() => {
    void loadInfraHealth(false);
  }, [loadInfraHealth]);

  useEffect(() => {
    if (!liveArmStatus?.armed || liveArmRemainingSec <= 0) return;
    const timer = window.setInterval(() => {
      setLiveArmRemainingSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [liveArmStatus?.armed, liveArmRemainingSec]);

  const handleVerifyAuditChain = async () => {
    setAuditVerifying(true);
    try {
      const res = await apiFetch('/api/audit-logs/verify');
      if (res.ok) {
        const data = (await res.json()) as AuditChainVerifyResponse;
        setAuditVerify(data);
      }
    } finally {
      setAuditVerifying(false);
    }
  };

  const handleAdminInfraAction = async (action: 'migrate' | 'sync' | 'revoke') => {
    setInfraActionBusy(action);
    setInfraFeedback(null);
    try {
      const endpoint =
        action === 'migrate'
          ? '/api/admin/db/migrate'
          : action === 'sync'
            ? '/api/admin/db/sync'
            : '/api/auth/revoke-all';
      const res = await apiFetch(endpoint, { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        detail?: string;
        revokedCount?: number;
        snapshotSync?: { rowsSynced?: number };
        migration?: { currentVersion?: number };
      };
      if (!res.ok) {
        setInfraFeedback({
          tone: res.status === 503 ? 'warning' : 'error',
          text: data.error || `HTTP ${res.status}`,
        });
      } else if (action === 'migrate') {
        setInfraFeedback({
          tone: 'success',
          text: `PostgreSQL schema v${data.migration?.currentVersion ?? 3} ready.`,
        });
      } else if (action === 'sync') {
        setInfraFeedback({
          tone: 'success',
          text: `PostgreSQL snapshot sync completed (${data.snapshotSync?.rowsSynced ?? 0} rows).`,
        });
      } else {
        clearAuthSession();
        setInfraFeedback({
          tone: 'warning',
          text: `Revoked ${data.revokedCount ?? 0} active operator session(s).`,
        });
      }
      await loadInfraHealth(action !== 'revoke');
      onRefreshExchanges();
    } catch {
      setInfraFeedback({ tone: 'error', text: 'Network error communicating with backend.' });
    } finally {
      setInfraActionBusy(null);
    }
  };

  const handleRotatePassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setRotateFeedback(null);
    if (newPassphrase.trim().length < 10) {
      setRotateFeedback({ tone: 'error', text: t('sec.rotate.minLengthErr') });
      return;
    }
    setRotateBusy(true);
    try {
      const res = await apiFetch('/api/auth/rotate-passphrase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassphrase: currentPassphrase.trim(),
          newPassphrase: newPassphrase.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        token?: string;
        actor?: string;
        role?: string;
      };
      if (!res.ok) {
        setRotateFeedback({
          tone: res.status === 409 ? 'warning' : 'error',
          text: data.error || `HTTP ${res.status}`,
        });
        return;
      }
      if (data.token && data.actor && data.role) {
        setAuthSession({
          token: data.token,
          actor: data.actor,
          role: data.role,
        });
      }
      setCurrentPassphrase('');
      setNewPassphrase('');
      setRotateFeedback({ tone: 'success', text: t('sec.rotate.successMsg') });
      await loadInfraHealth(false);
      onRefreshExchanges();
    } catch {
      setRotateFeedback({ tone: 'error', text: 'Network error communicating with backend.' });
    } finally {
      setRotateBusy(false);
    }
  };

  const handleRequestBrowserPush = async () => {
    if (typeof Notification === 'undefined') {
      setPushPermission('unsupported');
      return;
    }
    setPushSubscribing(true);
    try {
      const perm = await Notification.requestPermission();
      setPushPermission(perm);
      if (perm !== 'granted') return;

      setWebPushEnabled(true);
      if (!('serviceWorker' in navigator)) return;

      const reg = await navigator.serviceWorker.ready;
      if (!reg.pushManager) return;

      const vapidRes = await apiFetch('/api/notifications/push/vapid-key');
      if (!vapidRes.ok) return;
      const vapidData = (await vapidRes.json()) as { publicKey?: string };
      if (!vapidData.publicKey) return;

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidData.publicKey),
        });
      }
      const subJson = sub.toJSON();
      const saveRes = await apiFetch('/api/notifications/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscription: subJson,
          platform: navigator.userAgent.includes('Android') ? 'android' : 'web',
        }),
      });
      if (saveRes.ok) {
        const saved = (await saveRes.json()) as { config?: NotificationChannelConfig };
        if (saved.config) applyNotifConfigState(saved.config);
        setPushSubscribedEndpoint(sub.endpoint);
        setNotifFeedback({ tone: 'success', text: t('sec.alerts.webPushSubOk') });
        await loadInfraHealth(false);
      } else {
        setNotifFeedback({ tone: 'warning', text: t('sec.alerts.webPushSubErr') });
      }
    } catch {
      setNotifFeedback({ tone: 'warning', text: t('sec.alerts.webPushSubErr') });
    } finally {
      setPushSubscribing(false);
    }
  };

  const handleUnsubscribeBrowserPush = async () => {
    if (!('serviceWorker' in navigator)) return;
    setPushSubscribing(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager?.getSubscription();
      const endpoint = sub?.endpoint ?? pushSubscribedEndpoint;
      if (sub) await sub.unsubscribe().catch(() => false);
      if (endpoint) {
        await apiFetch('/api/notifications/push/unsubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
        });
      }
      setPushSubscribedEndpoint(null);
      await loadInfraHealth(false);
    } finally {
      setPushSubscribing(false);
    }
  };

  const handleRunCloudCycleNow = async (forceTaskId?: string) => {
    setCloudRunning(true);
    setInfraFeedback(null);
    try {
      const res = forceTaskId
        ? await apiFetch('/api/cloud/tasks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ taskId: forceTaskId, runNow: true }),
          })
        : await apiFetch('/api/cloud/cron', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ maxBatch: 4 }),
          });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        cloudStatus?: AlwaysOnCloudStatusResponse;
        status?: AlwaysOnCloudStatusResponse;
        cycleResult?: { processedCount: number; succeededCount: number };
        triggerSummary?: { processedCount: number; succeededCount: number };
      };
      if (!res.ok) {
        setInfraFeedback({ tone: 'error', text: data.error || `HTTP ${res.status}` });
        return;
      }
      if (data.cloudStatus) setCloudStatus(data.cloudStatus);
      else if (data.status) setCloudStatus(data.status);
      const summary = data.cycleResult ?? data.triggerSummary;
      if (summary) {
        setInfraFeedback({
          tone: 'success',
          text: t('sec.cloud.cronDoneOk', {
            processed: summary.processedCount,
            ok: summary.succeededCount,
          }),
        });
      }
    } catch {
      setInfraFeedback({ tone: 'error', text: 'Network error triggering Cloud Engine.' });
    } finally {
      setCloudRunning(false);
    }
  };

  const handleToggleCloudTask = async (taskId: string, enabled: boolean) => {
    try {
      const res = await apiFetch('/api/cloud/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, enabled }),
      });
      if (res.ok) {
        const data = (await res.json()) as { status?: AlwaysOnCloudStatusResponse };
        if (data.status) setCloudStatus(data.status);
      }
    } catch {
      // ignore toggle network failure cleanly
    }
  };

  const handleSaveNotifConfig = async (
    e?: React.FormEvent,
    overrides?: { clearTelegram?: boolean; clearDiscord?: boolean },
  ) => {
    if (e) e.preventDefault();
    setNotifSaving(true);
    setNotifFeedback(null);
    try {
      const res = await apiFetch('/api/notifications/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telegramEnabled: overrides?.clearTelegram ? false : telegramEnabled,
          discordEnabled: overrides?.clearDiscord ? false : discordEnabled,
          webPushEnabled,
          minPriority: notifPriority,
          cooldownSec: notifCooldownSec,
          events: notifEvents,
          telegramBotToken: telegramBotTokenInput.trim() || undefined,
          telegramChatId: telegramChatIdInput.trim() || undefined,
          discordWebhookUrl: discordWebhookInput.trim() || undefined,
          clearTelegram: overrides?.clearTelegram,
          clearDiscord: overrides?.clearDiscord,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        config?: NotificationChannelConfig;
        receipts?: NotificationDeliveryReceipt[];
      };
      if (!res.ok) {
        setNotifFeedback({ tone: 'error', text: data.error || `HTTP ${res.status}` });
        return;
      }
      if (data.config) applyNotifConfigState(data.config);
      if (Array.isArray(data.receipts)) setNotifReceipts(data.receipts);
      setTelegramBotTokenInput('');
      setTelegramChatIdInput('');
      setDiscordWebhookInput('');
      setNotifFeedback({ tone: 'success', text: t('sec.alerts.savedOk') });
    } catch {
      setNotifFeedback({ tone: 'error', text: t('sec.msg.vaultNetworkErr') });
    } finally {
      setNotifSaving(false);
    }
  };

  const handleSendTestAlert = async () => {
    setNotifTesting(true);
    setNotifFeedback(null);
    try {
      const res = await apiFetch('/api/notifications/test', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        receipts?: NotificationDeliveryReceipt[];
        error?: string;
      };
      if (Array.isArray(data.receipts)) setNotifReceipts(data.receipts);
      if (!res.ok) {
        setNotifFeedback({ tone: 'error', text: data.error || `HTTP ${res.status}` });
        return;
      }
      if (webPushEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification('OMNISENT AI · Test Alert', {
            body: t('sec.alerts.testSentOk'),
          });
        } catch {
          // ignore
        }
      }
      setNotifFeedback({
        tone: data.ok ? 'success' : 'warning',
        text: data.ok ? t('sec.alerts.testSentOk') : t('sec.alerts.testNoChannel'),
      });
    } catch {
      setNotifFeedback({ tone: 'error', text: t('sec.msg.vaultNetworkErr') });
    } finally {
      setNotifTesting(false);
    }
  };

  const handleArmLiveGate = async (e: React.FormEvent) => {
    e.preventDefault();
    setArmBusy('arm');
    setArmFeedback(null);
    try {
      const res = await apiFetch('/api/execution/live-arm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          exchangeId: armExchangeId,
          passphrase: armPassphrase,
          ttlMinutes: armTtlMinutes,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        status?: LiveExecutionArmStatus;
      };
      if (!res.ok || !data.status) {
        setArmFeedback({ tone: 'error', text: data.error || `HTTP ${res.status}` });
        return;
      }
      setLiveArmStatus(data.status);
      setLiveArmRemainingSec(data.status.remainingSeconds ?? 0);
      setArmPassphrase('');
      setArmFeedback({
        tone: 'success',
        text: t('sec.liveGate.armedOk', {
          exchange: (data.status.armedExchangeId ?? armExchangeId).toUpperCase(),
          env: data.status.armedEnvironment ?? 'TESTNET',
        }),
      });
      onRefreshExchanges();
    } catch {
      setArmFeedback({ tone: 'error', text: t('sec.msg.vaultNetworkErr') });
    } finally {
      setArmBusy(null);
    }
  };

  const handleDisarmLiveGate = async () => {
    setArmBusy('disarm');
    setArmFeedback(null);
    try {
      const res = await apiFetch('/api/execution/live-disarm', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        status?: LiveExecutionArmStatus;
      };
      if (!res.ok) {
        setArmFeedback({ tone: 'error', text: data.error || `HTTP ${res.status}` });
        return;
      }
      if (data.status) {
        setLiveArmStatus(data.status);
        setLiveArmRemainingSec(0);
      }
      setArmFeedback({ tone: 'warning', text: t('sec.liveGate.disarmedOk') });
      onRefreshExchanges();
    } catch {
      setArmFeedback({ tone: 'error', text: t('sec.msg.vaultNetworkErr') });
    } finally {
      setArmBusy(null);
    }
  };

  const handleExportWorkspace = async () => {
    setInfraFeedback(null);
    try {
      const res = await apiFetch('/api/sync/workspace-export');
      if (!res.ok) {
        setInfraFeedback({ tone: 'error', text: `HTTP ${res.status}` });
        return;
      }
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `omnisent-workspace-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setInfraFeedback({ tone: 'success', text: t('sec.infra.exportOk') });
    } catch {
      setInfraFeedback({ tone: 'error', text: t('sec.infra.importErr') });
    }
  };

  const handleImportWorkspaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setInfraFeedback(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const res = await apiFetch('/api/sync/workspace-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        setInfraFeedback({ tone: 'error', text: errData.error || t('sec.infra.importErr') });
        return;
      }
      setInfraFeedback({ tone: 'success', text: t('sec.infra.importOk') });
      window.dispatchEvent(new CustomEvent('omnisent:force-refresh-all'));
      onRefreshExchanges();
    } catch {
      setInfraFeedback({ tone: 'error', text: t('sec.infra.importErr') });
    }
  };

  const selectedSpec = useMemo(() => getLocalizedExchangeSpec(selectedId, locale), [selectedId, locale]);
  const selectedExchange = useMemo(
    () => exchanges.find((ex) => ex.id === selectedId) ?? exchanges[0],
    [exchanges, selectedId],
  );

  const effectiveEnv: ExchangeEnvironment =
    environment === 'TESTNET' && selectedSpec.supportsTestnet ? 'TESTNET' : 'MAINNET';

  const configuredExchanges = useMemo(
    () => exchanges.filter((ex) => ex.hasApiKeyConfigured),
    [exchanges],
  );
  const verifiedCount = useMemo(
    () =>
      configuredExchanges.filter(
        (ex) =>
          ex.verificationStatus === 'VERIFIED_LIVE' ||
          ex.verificationStatus === 'VERIFIED_TESTNET',
      ).length,
    [configuredExchanges],
  );

  const filteredExchanges = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exchanges.filter((ex) => {
      const spec = getLocalizedExchangeSpec(ex.id, locale);
      if (filter === 'CONFIGURED' && !ex.hasApiKeyConfigured) return false;
      if (filter === 'TESTNET' && !spec.supportsTestnet) return false;
      if (filter === 'SPOT' && !ex.supportedMarkets.includes('SPOT')) return false;
      if (
        filter === 'FUTURES' &&
        !ex.supportedMarkets.includes('FUTURES') &&
        !ex.supportedMarkets.includes('PERPETUAL')
      ) {
        return false;
      }
      if (!q) return true;
      return (
        ex.name.toLowerCase().includes(q) ||
        ex.id.toLowerCase().includes(q) ||
        spec.tierLabel.toLowerCase().includes(q) ||
        spec.authLabel.toLowerCase().includes(q)
      );
    });
  }, [exchanges, filter, searchQuery, locale]);

  const handleSelectExchange = (id: string) => {
    const nextSpec = getLocalizedExchangeSpec(id, locale);
    const ex = exchanges.find((item) => item.id === id);
    setSelectedId(id);
    if (!nextSpec.supportsTestnet) {
      setEnvironment('MAINNET');
    } else if (ex?.hasApiKeyConfigured) {
      setEnvironment(ex.environment);
    }
    setCanStageUnverified(false);
    setAllowUnverifiedStage(false);
    setFeedback(null);
  };

  const handleTestAuth = async () => {
    setTesting(true);
    setFeedback(null);
    setCanStageUnverified(false);
    try {
      const res = await apiFetch('/api/exchanges/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          exchangeId: selectedId,
          apiKey,
          apiSecret,
          passphrase,
          environment: effectiveEnv,
          allowWithdrawal: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ tone: 'error', text: data.error || t('sec.msg.testFailed') });
        onRefreshExchanges();
        return;
      }

      const v = data.verification as {
        ok: boolean;
        outcome: string;
        latencyMs: number;
        message: string;
        detectedEquityUsd?: number | null;
      };
      if (v.ok) {
        setFeedback({
          tone: 'success',
          text: v.message,
          latencyMs: v.latencyMs,
          detectedEquityUsd: v.detectedEquityUsd ?? null,
        });
      } else if (v.outcome === 'REGION_OR_NETWORK_RESTRICTED') {
        setCanStageUnverified(true);
        setFeedback({
          tone: 'warning',
          text: v.message,
          latencyMs: v.latencyMs,
        });
      } else {
        setFeedback({
          tone: 'error',
          text: v.message,
          latencyMs: v.latencyMs,
        });
      }
      onRefreshExchanges();
    } catch {
      setFeedback({ tone: 'error', text: t('sec.msg.testNetworkErr') });
    } finally {
      setTesting(false);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/exchanges/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          exchangeId: selectedId,
          apiKey,
          apiSecret,
          passphrase,
          spotTrade,
          futuresTrade,
          environment: effectiveEnv,
          allowWithdrawal: false,
          allowUnverifiedVaultStage: allowUnverifiedStage,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.canStageUnverified) {
          setCanStageUnverified(true);
          setFeedback({
            tone: 'warning',
            text: data.error || t('sec.msg.regionRestricted'),
          });
        } else {
          setFeedback({
            tone: 'error',
            text: data.error || t('sec.msg.connectFailed'),
          });
        }
        onRefreshExchanges();
        return;
      }

      const v = data.verification as {
        ok: boolean;
        latencyMs: number;
        message: string;
        detectedEquityUsd?: number | null;
      };
      setApiKey('');
      setApiSecret('');
      setPassphrase('');
      setCanStageUnverified(false);
      setAllowUnverifiedStage(false);
      setFeedback({
        tone: v?.ok ? 'success' : 'warning',
        text: v?.ok
          ? t('sec.msg.vaultEncryptedOk', { msg: v.message })
          : t('sec.msg.vaultStagedWarn', { msg: v?.message ?? '' }),
        latencyMs: v?.latencyMs,
        detectedEquityUsd: v?.detectedEquityUsd ?? null,
      });
      onRefreshExchanges();
    } catch {
      setFeedback({ tone: 'error', text: t('sec.msg.vaultNetworkErr') });
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyOne = async (id: string) => {
    setVerifyingId(id);
    try {
      const res = await apiFetch(`/api/exchanges/${id}/verify`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          tone: 'error',
          text: data.error || t('sec.msg.reverifyFail', { id }),
        });
      } else if (data.verification) {
        const v = data.verification as {
          ok: boolean;
          outcome: string;
          latencyMs: number;
          message: string;
          detectedEquityUsd?: number | null;
        };
        setFeedback({
          tone: v.ok
            ? 'success'
            : v.outcome === 'REGION_OR_NETWORK_RESTRICTED'
              ? 'warning'
              : 'error',
          text: v.message,
          latencyMs: v.latencyMs,
          detectedEquityUsd: v.detectedEquityUsd ?? null,
        });
      }
      onRefreshExchanges();
    } catch {
      setFeedback({ tone: 'error', text: t('sec.msg.reverifyErr', { id }) });
    } finally {
      setVerifyingId(null);
    }
  };

  const handleVerifyAll = async () => {
    setBatchVerifying(true);
    try {
      const res = await apiFetch('/api/exchanges/verify-all', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ tone: 'error', text: data.error || t('sec.msg.batchFail') });
      } else {
        const count = Array.isArray(data.results) ? data.results.length : 0;
        setFeedback({
          tone: 'success',
          text: t('sec.msg.batchSuccess', { count }),
        });
      }
      onRefreshExchanges();
    } catch {
      setFeedback({ tone: 'error', text: t('sec.msg.batchErr') });
    } finally {
      setBatchVerifying(false);
    }
  };

  const handleDisconnect = async (id: string) => {
    const res = await apiFetch(`/api/exchanges/${id}/disconnect`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFeedback({ tone: 'error', text: data.error || t('sec.msg.connectFailed') });
      return;
    }
    setFeedback({
      tone: 'success',
      text: t('sec.msg.disconnected', { name: getLocalizedExchangeSpec(id, locale).name }),
    });
    onRefreshExchanges();
  };

  return (
    <div className="space-y-6">
      {/* Top Security Vault KPI Strip */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            {t('sec.kpi.supportedTitle')}
          </p>
          <p className="mt-1.5 font-display text-xl font-semibold tabular-nums text-slate-100 whitespace-nowrap">
            {t('sec.kpi.supportedVal', { count: exchanges.length })}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            HMAC-SHA256 / SHA512 / Passphrase / CDP
          </p>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            {t('sec.kpi.vaultTitle')}
          </p>
          <p className="mt-1.5 font-display text-2xl font-semibold tabular-nums text-cyan-300">
            {configuredExchanges.length} / {exchanges.length}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-400">
            {t('sec.kpi.verifiedDesc', { count: verifiedCount })}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            {t('sec.kpi.withdrawTitle')}
          </p>
          <p className="mt-1.5 flex items-center gap-1.5 font-display text-lg font-semibold text-emerald-400">
            <ShieldCheck className="h-5 w-5" />
            <span>{t('sec.kpi.withdrawVal')}</span>
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {t('sec.kpi.withdrawDesc')}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            {t('sec.kpi.publicFeedTitle')}
          </p>
          <p
            className={`mt-1.5 font-display text-lg font-semibold ${
              liveFeedActive ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            {liveFeedActive ? t('sec.kpi.feedConnected') : t('sec.kpi.feedOffline')}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {t('sec.kpi.publicFeedDesc')}
          </p>
        </div>
      </section>

      {/* Main Split: 11-Exchange Registry + Vault Setup Console */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Exchange Registry */}
        <div className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                {t('sec.registryTitle')}
              </h2>
              <p className="text-xs text-slate-400">
                {t('sec.registrySubtitle')}
              </p>
            </div>
            {configuredExchanges.length > 0 && (
              <button
                type="button"
                disabled={batchVerifying}
                onClick={handleVerifyAll}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${batchVerifying ? 'animate-spin' : ''}`} />
                <span>{batchVerifying ? t('sec.verifyingAllBtn') : t('sec.verifyAllBtn')}</span>
              </button>
            )}
          </div>

          {/* Search & Filter Toolbar */}
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('sec.searchPlaceholder')}
                className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#070B12] pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-[#070B12] p-1 text-[11px]">
              {(
                [
                  { id: 'ALL', label: t('sec.filter.ALL') },
                  { id: 'CONFIGURED', label: t('sec.filter.CONFIGURED') },
                  { id: 'TESTNET', label: t('sec.filter.TESTNET') },
                  { id: 'SPOT', label: t('sec.filter.SPOT') },
                  { id: 'FUTURES', label: t('sec.filter.FUTURES') },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap transition-colors ${
                    filter === tab.id
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Exchange Cards */}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {filteredExchanges.map((ex) => {
              const spec = getLocalizedExchangeSpec(ex.id, locale);
              const badge = getVerificationLabel(ex, t);
              const isSelected = ex.id === selectedId;
              const isVerifyingThis = verifyingId === ex.id;

              return (
                <div
                  key={ex.id}
                  className={`flex flex-col justify-between rounded-xl border p-3.5 text-xs transition-colors ${
                    isSelected
                      ? 'border-cyan-500/70 bg-[#0D192B]'
                      : 'border-slate-800 bg-[#0A101B] hover:border-slate-700'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => handleSelectExchange(ex.id)}
                          className="text-left font-display text-sm font-semibold text-slate-100 hover:text-cyan-300"
                        >
                          {ex.name}
                        </button>
                        <p className="text-[11px] text-slate-400">{spec.tierLabel}</p>
                      </div>
                      <span className={`font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 ${badge.colorClass}`}>
                        {badge.label}
                      </span>
                    </div>

                    <div className="mt-2 space-y-1 font-mono text-[11px] text-slate-400">
                      <p className="text-slate-300">{spec.authLabel}</p>
                      <p className="tabular-nums text-slate-500">
                        {ex.supportedMarkets.join(' · ')}
                      </p>
                      <p className="tabular-nums text-slate-500">
                        RTT {ex.apiLatencyMs}ms · Fee {ex.makerFeeBps}/{ex.takerFeeBps} bps
                        {spec.supportsTestnet ? ' · Testnet OK' : ''}
                      </p>
                    </div>

                    {ex.hasApiKeyConfigured && (
                      <div className="mt-2 border-t border-slate-800/70 pt-2 text-[11px]">
                        <div className="flex items-center justify-between font-mono text-slate-300">
                          <span>
                            Key: {ex.maskedApiKey} ·{' '}
                            <span className="text-cyan-400">{ex.environment}</span>
                          </span>
                          {ex.accountEquitySummaryUsd !== null && (
                            <span className="tabular-nums text-emerald-400">
                              ${ex.accountEquitySummaryUsd.toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}{' '}
                              USDT
                            </span>
                          )}
                        </div>
                        {ex.verificationNote && (
                          <p className="mt-1 line-clamp-2 text-slate-400">{ex.verificationNote}</p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2.5">
                    {ex.hasApiKeyConfigured ? (
                      <>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isVerifyingThis}
                            onClick={() => handleVerifyOne(ex.id)}
                            className="flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-700 px-2.5 text-[11px] text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50 whitespace-nowrap"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${isVerifyingThis ? 'animate-spin' : ''}`}
                            />
                            <span>{isVerifyingThis ? t('sec.verifyingBtn') : t('sec.reverifyBtn')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSelectExchange(ex.id)}
                            className="flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-700 px-2.5 text-[11px] text-cyan-300 hover:bg-cyan-500/10 whitespace-nowrap"
                          >
                            <KeyRound className="h-3 w-3" />
                            <span>{t('sec.updateBtn')}</span>
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDisconnect(ex.id)}
                          className="flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-700 px-2.5 text-[11px] text-rose-300 hover:bg-rose-500/10 whitespace-nowrap"
                        >
                          <Unplug className="h-3 w-3" />
                          <span>{t('sec.disconnectBtn')}</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSelectExchange(ex.id)}
                        className="flex min-h-[32px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 px-3 text-[11px] font-medium text-cyan-300 hover:border-cyan-500/50 hover:bg-cyan-500/10 whitespace-nowrap"
                      >
                        <KeyRound className="h-3 w-3" />
                        <span>{t('sec.connectBtn')}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {filteredExchanges.length === 0 && (
              <div className="col-span-full rounded-xl border border-slate-800 bg-[#0A101B] p-6 text-center text-xs text-slate-400">
                {t('sec.noExchangeMatch')}
              </div>
            )}
          </div>
        </div>

        {/* Right: Institutional Encrypted API Vault Console */}
        <form
          onSubmit={handleConnect}
          className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 lg:col-span-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-cyan-400" />
              <h2 className="font-display text-base font-semibold text-slate-100">
                {t('sec.vaultConsoleTitle')}
              </h2>
            </div>
            <span className="font-mono text-[11px] text-slate-400">AES-256-GCM</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {t('sec.vaultConsoleDesc')}
          </p>

          <div className="mt-4 space-y-3 text-xs">
            {/* Exchange Selector */}
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="ex-select">
                {t('sec.fieldExchange')}
              </label>
              <select
                id="ex-select"
                value={selectedId}
                onChange={(e) => handleSelectExchange(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 text-sm text-slate-100 focus:border-cyan-500/60 focus:outline-none"
              >
                {exchanges.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name} ({getLocalizedExchangeSpec(ex.id, locale).authLabel})
                  </option>
                ))}
              </select>
            </div>

            {/* Environment Toggle */}
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-slate-400">{t('sec.fieldEnv')}</span>
                {!selectedSpec.supportsTestnet && (
                  <span className="text-[11px] text-slate-500">
                    {t('sec.mainnetOnlyNote', { name: selectedSpec.name })}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-[#070B12] p-1">
                <button
                  type="button"
                  onClick={() => setEnvironment('MAINNET')}
                  className={`min-h-[34px] rounded-md text-xs font-medium transition-colors ${
                    effectiveEnv === 'MAINNET'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t('sec.envMainnet')}
                </button>
                <button
                  type="button"
                  disabled={!selectedSpec.supportsTestnet}
                  onClick={() => setEnvironment('TESTNET')}
                  className={`min-h-[34px] rounded-md text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    effectiveEnv === 'TESTNET'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t('sec.envTestnet')}
                </button>
              </div>
            </div>

            {/* Exchange Auth & Security Guide */}
            <div className="rounded-lg border border-slate-800 bg-[#0A101B] p-3 text-[11px]">
              <div className="flex items-center justify-between font-mono text-cyan-300">
                <span>{selectedSpec.authLabel}</span>
                {selectedExchange?.hasApiKeyConfigured && (
                  <span className="text-emerald-400">
                    {t('sec.currentlyStored', { key: selectedExchange.maskedApiKey ?? '--' })}
                  </span>
                )}
              </div>
              <p className="mt-1 font-mono text-[10px] text-slate-500">
                Endpoint:{' '}
                {effectiveEnv === 'TESTNET' && selectedSpec.testnetProbeLabel
                  ? selectedSpec.testnetProbeLabel
                  : selectedSpec.mainnetProbeLabel}
              </p>
              <ul className="mt-2 space-y-1 text-slate-300">
                {selectedSpec.permissionChecklist.map((item) => (
                  <li key={item} className="flex items-start gap-1.5">
                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-cyan-400" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-slate-400">{selectedSpec.ipWhitelistTip}</p>
            </div>

            {/* API Key */}
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="ex-apikey">
                {selectedId === 'deribit' ? t('sec.clientIdLabel') : 'API Key'}
              </label>
              <div className="relative">
                <input
                  id="ex-apikey"
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={t('sec.apiKeyPlaceholder')}
                  className="min-h-[42px] w-full rounded-lg border border-slate-800 bg-[#070B12] pl-3 pr-10 font-mono text-sm text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                />
                <button
                  type="button"
                  aria-label={showKey ? t('sec.hideApiKeyAria') : t('sec.showApiKeyAria')}
                  onClick={() => setShowKey((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {/* API Secret */}
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="ex-secret">
                {selectedId === 'deribit'
                  ? t('sec.clientSecretLabel')
                  : selectedId === 'coinbase'
                    ? t('sec.coinbaseSecretLabel')
                    : 'API Secret'}
              </label>
              <div className="relative">
                <input
                  id="ex-secret"
                  type={showSecret ? 'text' : 'password'}
                  autoComplete="off"
                  value={apiSecret}
                  onChange={(e) => setApiSecret(e.target.value)}
                  placeholder={t('sec.apiSecretPlaceholder')}
                  className="min-h-[42px] w-full rounded-lg border border-slate-800 bg-[#070B12] pl-3 pr-10 font-mono text-sm text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                />
                <button
                  type="button"
                  aria-label={showSecret ? t('sec.hideSecretAria') : t('sec.showSecretAria')}
                  onClick={() => setShowSecret((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                >
                  {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {/* Passphrase (highlighted when required) */}
            {(selectedSpec.requiresPassphrase || passphrase.length > 0) && (
              <div>
                <label className="mb-1 flex items-center justify-between text-slate-300" htmlFor="ex-pass">
                  <span>{t('sec.passphraseLabel', { name: selectedSpec.name })}</span>
                  <span className="font-mono text-[11px] text-amber-400">{t('sec.requiredTag')}</span>
                </label>
                <div className="relative">
                  <input
                    id="ex-pass"
                    type={showPassphrase ? 'text' : 'password'}
                    autoComplete="off"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder={t('sec.passphrasePlaceholder', { name: selectedSpec.name })}
                    className="min-h-[42px] w-full rounded-lg border border-amber-500/40 bg-[#070B12] pl-3 pr-10 font-mono text-sm text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={showPassphrase ? t('sec.hidePassAria') : t('sec.showPassAria')}
                    onClick={() => setShowPassphrase((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                  >
                    {showPassphrase ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            {/* Granular Permissions */}
            <div className="space-y-1.5 pt-1">
              <label className="flex min-h-[32px] items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={spotTrade}
                  onChange={(e) => setSpotTrade(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-900"
                />
                <span>{t('sec.allowSpot')}</span>
              </label>
              <label className="flex min-h-[32px] items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={futuresTrade}
                  onChange={(e) => setFuturesTrade(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-900"
                />
                <span>{t('sec.allowFutures')}</span>
              </label>
              <div className="flex items-center gap-2 pt-0.5 text-emerald-400">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>{t('sec.withdrawGuardLine')}</span>
              </div>
            </div>

            {canStageUnverified && (
              <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                <input
                  type="checkbox"
                  checked={allowUnverifiedStage}
                  onChange={(e) => setAllowUnverifiedStage(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-amber-500 bg-slate-900"
                />
                <span>{t('sec.stageUnverifiedNote')}</span>
              </label>
            )}
          </div>

          {feedback && (
            <div
              className={`mt-3 rounded-lg border p-2.5 text-xs ${
                feedback.tone === 'success'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : feedback.tone === 'warning'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
              }`}
            >
              <p>{feedback.text}</p>
              {(feedback.latencyMs !== undefined || feedback.detectedEquityUsd !== undefined) && (
                <p className="mt-1 font-mono text-[11px] tabular-nums opacity-85">
                  {feedback.latencyMs !== undefined ? `RTT: ${feedback.latencyMs}ms` : ''}
                  {feedback.detectedEquityUsd !== null && feedback.detectedEquityUsd !== undefined
                    ? t('sec.detectedEquity', {
                        equity: feedback.detectedEquityUsd.toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        }),
                      })
                    : ''}
                </p>
              )}
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={testing || saving || apiKey.trim().length < 8 || apiSecret.trim().length < 8}
              onClick={handleTestAuth}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#0A101B] px-3 py-2 text-xs font-semibold text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-45"
            >
              <TestTube2 className="h-4 w-4" />
              <span>{testing ? t('sec.testingAuthBtn') : t('sec.testAuthBtn')}</span>
            </button>

            <button
              type="submit"
              disabled={saving || testing || apiKey.trim().length < 8 || apiSecret.trim().length < 8}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-45"
            >
              <Lock className="h-4 w-4" />
              <span>
                {saving
                  ? t('sec.savingVaultBtn')
                  : selectedExchange?.hasApiKeyConfigured
                    ? t('sec.updateVaultBtn')
                    : t('sec.connectVaultBtn')}
              </span>
            </button>
          </div>
        </form>
      </section>

      {/* Multi-Channel Smart Alert Console & Live 2-Step Arming Gate */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Multi-Channel Smart Alert Console */}
        <form
          onSubmit={(e) => void handleSaveNotifConfig(e)}
          data-testid="notification-hub-panel"
          className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 lg:col-span-7"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 shrink-0 text-cyan-400" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-100">
                  {t('sec.alerts.title')}
                </h2>
                <p className="text-xs text-slate-400">{t('sec.alerts.subtitle')}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="request-web-push-btn"
                disabled={pushSubscribing}
                onClick={() => void handleRequestBrowserPush()}
                className={`flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium disabled:opacity-60 ${
                  pushSubscribedEndpoint
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : pushPermission === 'granted'
                      ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
                      : pushPermission === 'denied'
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                        : 'border-slate-700 bg-[#070B12] text-slate-200 hover:border-cyan-500/50'
                }`}
              >
                <Smartphone className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {pushSubscribedEndpoint
                    ? t('sec.alerts.webPushSubscribed', {
                        count: cloudStatus?.pushSubscriptionsActive ?? 1,
                      })
                    : pushPermission === 'granted'
                      ? t('sec.alerts.webPushGranted')
                      : pushPermission === 'denied'
                        ? t('sec.alerts.webPushDenied')
                        : pushPermission === 'unsupported'
                          ? t('sec.alerts.webPushUnsupported')
                          : t('sec.alerts.webPushRequest')}
                </span>
              </button>
              {pushSubscribedEndpoint && (
                <button
                  type="button"
                  disabled={pushSubscribing}
                  onClick={() => void handleUnsubscribeBrowserPush()}
                  className="min-h-[34px] rounded-lg border border-slate-700 bg-[#070B12] px-2.5 text-[11px] font-medium text-slate-300 hover:border-rose-500/40 hover:text-rose-300"
                >
                  {t('sec.alerts.webPushUnsubscribe')}
                </button>
              )}
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
            <label className="flex min-h-[40px] cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-[#070B12] px-3">
              <span className="font-medium text-slate-200">{t('sec.alerts.telegramToggle')}</span>
              <input
                type="checkbox"
                checked={telegramEnabled}
                onChange={(e) => setTelegramEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-cyan-500"
              />
            </label>
            <label className="flex min-h-[40px] cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-[#070B12] px-3">
              <span className="font-medium text-slate-200">{t('sec.alerts.discordToggle')}</span>
              <input
                type="checkbox"
                checked={discordEnabled}
                onChange={(e) => setDiscordEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-cyan-500"
              />
            </label>
            <label className="flex min-h-[40px] cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-[#070B12] px-3">
              <span className="font-medium text-slate-200">{t('sec.alerts.webPushToggle')}</span>
              <input
                type="checkbox"
                checked={webPushEnabled}
                onChange={(e) => setWebPushEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-cyan-500"
              />
            </label>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="text-slate-400" htmlFor="notif-tg-token">
                  {t('sec.alerts.botTokenLabel')}
                </label>
                {notifConfig?.hasTelegramToken && (
                  <span className="font-mono text-[10px] text-emerald-400">SET</span>
                )}
              </div>
              <input
                id="notif-tg-token"
                type="password"
                value={telegramBotTokenInput}
                onChange={(e) => setTelegramBotTokenInput(e.target.value)}
                placeholder={t('sec.alerts.botTokenPlaceholder')}
                className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="text-slate-400" htmlFor="notif-tg-chat">
                  {t('sec.alerts.chatIdLabel')}
                </label>
                {notifConfig?.telegramChatIdMasked && (
                  <span className="font-mono text-[10px] text-cyan-400">
                    {t('sec.alerts.configuredMask', { mask: notifConfig.telegramChatIdMasked })}
                  </span>
                )}
              </div>
              <input
                id="notif-tg-chat"
                type="text"
                value={telegramChatIdInput}
                onChange={(e) => setTelegramChatIdInput(e.target.value)}
                placeholder={t('sec.alerts.chatIdPlaceholder')}
                className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-3 text-xs">
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-slate-400" htmlFor="notif-discord-url">
                {t('sec.alerts.discordUrlLabel')}
              </label>
              {notifConfig?.discordWebhookMasked && (
                <span className="font-mono text-[10px] text-cyan-400">
                  {t('sec.alerts.configuredMask', { mask: notifConfig.discordWebhookMasked })}
                </span>
              )}
            </div>
            <input
              id="notif-discord-url"
              type="password"
              value={discordWebhookInput}
              onChange={(e) => setDiscordWebhookInput(e.target.value)}
              placeholder={t('sec.alerts.discordUrlPlaceholder')}
              className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
            />
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="notif-priority">
                {t('sec.alerts.minPriorityLabel')}
              </label>
              <select
                id="notif-priority"
                value={notifPriority}
                onChange={(e) => setNotifPriority(e.target.value as NotificationPriority)}
                className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 text-xs text-slate-100"
              >
                <option value="ALL">{t('sec.alerts.priority.ALL')}</option>
                <option value="HIGH_ONLY">{t('sec.alerts.priority.HIGH_ONLY')}</option>
                <option value="CRITICAL_ONLY">{t('sec.alerts.priority.CRITICAL_ONLY')}</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="notif-cooldown">
                {t('sec.alerts.cooldownLabel')}
              </label>
              <input
                id="notif-cooldown"
                type="number"
                min={5}
                max={3600}
                value={notifCooldownSec}
                onChange={(e) => setNotifCooldownSec(Number(e.target.value))}
                className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono text-xs tabular-nums text-slate-100"
              />
            </div>
          </div>

          <div className="mt-3 text-xs">
            <p className="mb-1.5 text-slate-400">{t('sec.alerts.eventsLabel')}</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-800 bg-[#070B12] px-2.5 py-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={notifEvents.whaleTransfers}
                  onChange={(e) => setNotifEvents((p) => ({ ...p, whaleTransfers: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-700 bg-slate-900 text-cyan-500"
                />
                <span>{t('sec.alerts.evWhale')}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-800 bg-[#070B12] px-2.5 py-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={notifEvents.highEvSignals}
                  onChange={(e) => setNotifEvents((p) => ({ ...p, highEvSignals: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-700 bg-slate-900 text-cyan-500"
                />
                <span>{t('sec.alerts.evSignal')}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-800 bg-[#070B12] px-2.5 py-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={notifEvents.orderFills}
                  onChange={(e) => setNotifEvents((p) => ({ ...p, orderFills: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-700 bg-slate-900 text-cyan-500"
                />
                <span>{t('sec.alerts.evOrder')}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-800 bg-[#070B12] px-2.5 py-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={notifEvents.riskEmergency}
                  onChange={(e) => setNotifEvents((p) => ({ ...p, riskEmergency: e.target.checked }))}
                  className="h-3.5 w-3.5 rounded border-slate-700 bg-slate-900 text-cyan-500"
                />
                <span>{t('sec.alerts.evRisk')}</span>
              </label>
            </div>
          </div>

          {notifFeedback && (
            <p
              className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
                notifFeedback.tone === 'success'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : notifFeedback.tone === 'warning'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
              }`}
            >
              {notifFeedback.text}
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              data-testid="save-notif-config-btn"
              disabled={notifSaving || notifTesting}
              className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{notifSaving ? t('sec.alerts.savingBtn') : t('sec.alerts.saveBtn')}</span>
            </button>
            <button
              type="button"
              data-testid="test-notif-btn"
              disabled={notifSaving || notifTesting}
              onClick={() => void handleSendTestAlert()}
              className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#070B12] px-3.5 text-xs font-semibold text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{notifTesting ? t('sec.alerts.testingBtn') : t('sec.alerts.testBtn')}</span>
            </button>
            {notifConfig?.hasTelegramToken && (
              <button
                type="button"
                disabled={notifSaving}
                onClick={() => void handleSaveNotifConfig(undefined, { clearTelegram: true })}
                className="min-h-[38px] rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20"
              >
                {t('sec.alerts.clearTelegramBtn')}
              </button>
            )}
            {notifConfig?.hasDiscordWebhook && (
              <button
                type="button"
                disabled={notifSaving}
                onClick={() => void handleSaveNotifConfig(undefined, { clearDiscord: true })}
                className="min-h-[38px] rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20"
              >
                {t('sec.alerts.clearDiscordBtn')}
              </button>
            )}
          </div>

          <div className="mt-4 rounded-lg border border-slate-800 bg-[#070B12] p-3">
            <p className="text-[11px] font-semibold text-slate-300">
              {t('sec.alerts.receiptsTitle', { count: notifReceipts.length })}
            </p>
            {notifReceipts.length === 0 ? (
              <p className="mt-1 text-[11px] text-slate-500">{t('sec.alerts.receiptsEmpty')}</p>
            ) : (
              <div className="mt-2 max-h-36 overflow-y-auto">
                <table className="w-full text-left font-mono text-[11px] tabular-nums">
                  <tbody className="divide-y divide-slate-800/70">
                    {notifReceipts.slice(0, 10).map((r) => (
                      <tr key={r.id}>
                        <td className="py-1 pr-2 text-slate-500">{r.timestampUtc.slice(11, 19)}</td>
                        <td className="py-1 pr-2 text-cyan-300">{r.channel}</td>
                        <td className="py-1 pr-2 font-sans text-slate-300 truncate max-w-[180px]">
                          {r.title}
                        </td>
                        <td
                          className={`py-1 text-right font-semibold ${
                            r.status === 'DELIVERED'
                              ? 'text-emerald-400'
                              : r.status === 'SKIPPED_THROTTLED'
                                ? 'text-amber-300'
                                : 'text-rose-400'
                          }`}
                        >
                          {r.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </form>

        {/* Live Exchange 2-Step Arming Gate */}
        <div
          data-testid="live-execution-gate-panel"
          className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 lg:col-span-5"
        >
          <div className="flex items-start justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-100">
                  {t('sec.liveGate.title')}
                </h2>
                <p className="text-xs text-slate-400">{t('sec.liveGate.subtitle')}</p>
              </div>
            </div>
          </div>

          <div
            className={`mt-3 rounded-lg border px-3 py-2 font-mono text-xs font-semibold tabular-nums ${
              liveArmStatus?.armed
                ? 'border-amber-500/45 bg-amber-500/10 text-amber-300'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            {liveArmStatus?.armed
              ? t('sec.liveGate.badgeArmed', {
                  exchange: (liveArmStatus.armedExchangeId ?? armExchangeId).toUpperCase(),
                  env: liveArmStatus.armedEnvironment ?? 'TESTNET',
                  remaining: `${Math.floor(liveArmRemainingSec / 60)}m ${liveArmRemainingSec % 60}s`,
                })
              : t('sec.liveGate.badgeLocked')}
          </div>

          {liveArmStatus && (
            <div className="mt-3 space-y-1.5 rounded-lg border border-slate-800 bg-[#070B12] p-3 text-xs">
              {(
                [
                  ['checkEnv', liveArmStatus.readyChecks.envMainnetEnabled],
                  ['checkVault', liveArmStatus.readyChecks.vaultHasVerifiedExchange],
                  ['checkWithdraw', liveArmStatus.readyChecks.zeroWithdrawalVerified],
                  ['checkAuth', liveArmStatus.readyChecks.authEnforcedOrOperatorConfirmed],
                ] as const
              ).map(([key, ok]) => (
                <div key={key} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 text-slate-300">{t(`sec.liveGate.${key}`)}</span>
                  <span
                    className={`shrink-0 whitespace-nowrap font-mono text-[11px] font-semibold ${
                      ok ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {ok ? t('sec.liveGate.pass') : t('sec.liveGate.fail')}
                  </span>
                </div>
              ))}
              <p className="pt-1 text-[11px] text-slate-500">{t('sec.liveGate.testnetNote')}</p>
            </div>
          )}

          {armFeedback && (
            <p
              className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
                armFeedback.tone === 'success'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : armFeedback.tone === 'warning'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
              }`}
            >
              {armFeedback.text}
            </p>
          )}

          {liveArmStatus?.armed ? (
            <button
              type="button"
              data-testid="live-gate-disarm-btn"
              disabled={armBusy !== null}
              onClick={() => void handleDisarmLiveGate()}
              className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-rose-500/50 bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              <Lock className="h-4 w-4" />
              <span>{armBusy === 'disarm' ? t('sec.liveGate.disarmingBtn') : t('sec.liveGate.disarmBtn')}</span>
            </button>
          ) : (
            <form onSubmit={(e) => void handleArmLiveGate(e)} className="mt-3 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-slate-400" htmlFor="arm-exchange-select">
                    {t('sec.liveGate.exchangeLabel')}
                  </label>
                  <select
                    id="arm-exchange-select"
                    value={armExchangeId}
                    onChange={(e) => setArmExchangeId(e.target.value)}
                    className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-2.5 text-xs text-slate-100 uppercase"
                  >
                    {(liveArmStatus?.supportedExchanges ?? ['binance', 'bybit', 'okx', 'bitget']).map((ex) => (
                      <option key={ex} value={ex}>
                        {ex.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-slate-400" htmlFor="arm-ttl-select">
                    {t('sec.liveGate.ttlLabel')}
                  </label>
                  <select
                    id="arm-ttl-select"
                    value={armTtlMinutes}
                    onChange={(e) => setArmTtlMinutes(Number(e.target.value))}
                    className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-2.5 font-mono text-xs text-slate-100"
                  >
                    {[15, 30, 60, 120].map((m) => (
                      <option key={m} value={m}>
                        {t('sec.liveGate.ttlMin', { min: m })}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-slate-400" htmlFor="arm-passphrase-input">
                  {t('sec.liveGate.passphraseLabel')}
                </label>
                <input
                  id="arm-passphrase-input"
                  type="password"
                  value={armPassphrase}
                  onChange={(e) => setArmPassphrase(e.target.value)}
                  placeholder={t('sec.liveGate.passphrasePlaceholder')}
                  className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono text-xs text-slate-100 focus:border-amber-500/60 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                data-testid="live-gate-arm-btn"
                disabled={armBusy !== null || !armPassphrase.trim()}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-amber-500/50 bg-amber-600/90 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-45"
              >
                <KeyRound className="h-4 w-4" />
                <span>{armBusy === 'arm' ? t('sec.liveGate.armingBtn') : t('sec.liveGate.armBtn')}</span>
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Infrastructure, Database & Session Security Diagnostics */}
      <section
        data-testid="infra-diagnostics-panel"
        className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 shrink-0 text-cyan-400" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                {t('sec.infra.title')}
              </h2>
              <p className="text-xs text-slate-400">{t('sec.infra.subtitle')}</p>
            </div>
          </div>

          <button
            type="button"
            data-testid="probe-infra-btn"
            onClick={() => void loadInfraHealth(true)}
            disabled={infraLoading}
            className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#070B12] px-3 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${infraLoading ? 'animate-spin' : ''}`} />
            <span>{t('sec.infra.refreshBtn')}</span>
          </button>
        </div>

        {infraHealth && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 font-mono tabular-nums text-xs">
            <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
              <p className="font-sans text-[11px] text-slate-400">{t('sec.infra.dbEngine')}</p>
              <p className="mt-1 font-semibold text-slate-100">
                {infraHealth.database.storageBackend.activeDriver}
              </p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
              <p className="font-sans text-[11px] text-slate-400">{t('sec.infra.schemaVer')}</p>
              <p className="mt-1 font-semibold text-cyan-300">
                v{infraHealth.database.schemaVersion} · {infraHealth.database.journalMode.toUpperCase()}
              </p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
              <p className="font-sans text-[11px] text-slate-400">{t('sec.infra.pgSync')}</p>
              <p
                className={`mt-1 font-semibold ${
                  infraHealth.database.storageBackend.postgresConnected
                    ? 'text-emerald-400'
                    : infraHealth.database.storageBackend.postgresConfigured
                      ? 'text-amber-300'
                      : 'text-slate-400'
                }`}
              >
                {infraHealth.database.storageBackend.postgresConnected
                  ? 'PG CONNECTED'
                  : infraHealth.database.storageBackend.postgresConfigured
                    ? 'PG CONFIGURED'
                    : t('sec.infra.notConfigured')}
              </p>
            </div>
            <div className="min-w-0 rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
              <p className="font-sans text-[11px] text-slate-400">{t('sec.infra.rateLimit')}</p>
              <p className="mt-1 break-all font-semibold text-[11px] text-slate-200">
                {infraHealth.rateLimitBackend}
              </p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
              <p className="font-sans text-[11px] text-slate-400">{t('sec.infra.vaultKey')}</p>
              <p
                className={`mt-1 font-semibold ${
                  infraHealth.vaultPersistentKeyConfigured ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {infraHealth.vaultPersistentKeyConfigured
                  ? t('sec.infra.configured')
                  : t('sec.infra.ephemeral')}
              </p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
              <p className="font-sans text-[11px] text-slate-400">{t('sec.infra.connectedDevices')}</p>
              <p data-testid="connected-devices-count" className="mt-1 font-semibold text-emerald-400">
                {infraHealth.connectedDevicesCount ?? 1} WS
              </p>
            </div>
          </div>
        )}

        {infraHealth?.database.pgSync && (
          <p className="mt-2.5 font-mono text-[11px] text-slate-400">
            {t('sec.infra.pgQueue', {
              pending: infraHealth.database.pgSync.pendingJobs,
              synced: infraHealth.database.pgSync.completedJobs,
              failed: infraHealth.database.pgSync.failedJobs,
            })}
            {authSessionMeta?.activeSessionsCount !== null && authSessionMeta?.activeSessionsCount !== undefined
              ? ` · ${t('sec.infra.sessionsActive', { count: authSessionMeta.activeSessionsCount })}`
              : ''}
          </p>
        )}

        {infraFeedback && (
          <p
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              infraFeedback.tone === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : infraFeedback.tone === 'warning'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {infraFeedback.text}
          </p>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="admin-db-migrate-btn"
            disabled={infraActionBusy !== null}
            onClick={() => void handleAdminInfraAction('migrate')}
            className="min-h-[36px] rounded-lg border border-slate-700 bg-[#070B12] px-3 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
          >
            {t('sec.infra.migrateBtn')}
          </button>
          <button
            type="button"
            data-testid="admin-db-sync-btn"
            disabled={infraActionBusy !== null}
            onClick={() => void handleAdminInfraAction('sync')}
            className="min-h-[36px] rounded-lg border border-slate-700 bg-[#070B12] px-3 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
          >
            {t('sec.infra.syncBtn')}
          </button>
          <button
            type="button"
            data-testid="export-workspace-snapshot-btn"
            onClick={() => void handleExportWorkspace()}
            className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t('sec.infra.exportSnapshotBtn')}</span>
          </button>
          <button
            type="button"
            data-testid="import-workspace-snapshot-btn"
            onClick={() => snapshotInputRef.current?.click()}
            className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#070B12] px-3 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{t('sec.infra.importSnapshotBtn')}</span>
          </button>
          <input
            ref={snapshotInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleImportWorkspaceFile(e)}
            className="hidden"
          />
          <button
            type="button"
            data-testid="admin-revoke-sessions-btn"
            disabled={infraActionBusy !== null}
            onClick={() => void handleAdminInfraAction('revoke')}
            className="min-h-[36px] rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
          >
            {t('sec.infra.revokeSessionsBtn')}
          </button>
          <button
            type="button"
            data-testid="toggle-rotate-passphrase-btn"
            aria-expanded={rotateOpen}
            onClick={() => {
              setRotateOpen((prev) => !prev);
              setRotateFeedback(null);
            }}
            className="min-h-[36px] rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
          >
            {t('sec.rotate.toggleBtn')}
          </button>
        </div>

        {cloudStatus && (
          <div
            data-testid="always-on-cloud-panel"
            className="mt-4 rounded-xl border border-slate-800/90 bg-[#070B12] p-3.5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
              <div className="flex items-center gap-2">
                <CloudCog className="h-4 w-4 shrink-0 text-cyan-400" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-100">
                    {t('sec.cloud.title')}
                  </h3>
                  <p className="text-[11px] text-slate-400">{t('sec.cloud.subtitle')}</p>
                </div>
              </div>
              <button
                type="button"
                data-testid="run-cloud-cycle-btn"
                disabled={cloudRunning}
                onClick={() => void handleRunCloudCycleNow()}
                className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-60"
              >
                <Play className={`h-3.5 w-3.5 transition-opacity ${cloudRunning ? 'opacity-60' : ''}`} />
                <span>{cloudRunning ? t('sec.cloud.runningBtn') : t('sec.cloud.runNowBtn')}</span>
              </button>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 font-mono tabular-nums">
              <div className="min-w-0 rounded-lg border border-slate-800/80 bg-[#0E1522] px-3 py-2">
                <p className="font-sans text-[11px] text-slate-400">{t('sec.cloud.runtimeLabel')}</p>
                <p className="mt-0.5 break-all text-xs font-semibold text-cyan-300">{cloudStatus.runtimeMode}</p>
              </div>
              <div className="min-w-0 rounded-lg border border-slate-800/80 bg-[#0E1522] px-3 py-2">
                <p className="font-sans text-[11px] text-slate-400">{t('sec.cloud.queueLabel')}</p>
                <p className="mt-0.5 font-semibold text-slate-100">
                  {cloudStatus.queueSummary.pending}P · {cloudStatus.queueSummary.retry}R ·{' '}
                  <span className={cloudStatus.queueSummary.deadLetter > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                    {cloudStatus.queueSummary.deadLetter} DLQ
                  </span>
                </p>
              </div>
              <div className="min-w-0 rounded-lg border border-slate-800/80 bg-[#0E1522] px-3 py-2">
                <p className="font-sans text-[11px] text-slate-400">{t('sec.cloud.aiQuotaLabel')}</p>
                <p className="mt-0.5 font-semibold text-emerald-400">
                  {cloudStatus.quota.aiCallsUsed}/{cloudStatus.quota.aiCallsDailyLimit}
                </p>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full ${
                      cloudStatus.quota.quotaPressurePct >= 85 ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (cloudStatus.quota.aiCallsUsed / Math.max(1, cloudStatus.quota.aiCallsDailyLimit)) * 100,
                        ),
                      )}%`,
                    }}
                  />
                </div>
              </div>
              <div className="min-w-0 rounded-lg border border-slate-800/80 bg-[#0E1522] px-3 py-2">
                <p className="font-sans text-[11px] text-slate-400">{t('sec.cloud.pushDevicesLabel')}</p>
                <p className="mt-0.5 font-semibold text-slate-100">
                  {cloudStatus.pushSubscriptionsActive} VAPID ·{' '}
                  <span className="text-slate-400">
                    {cloudStatus.quota.pushSentUsed}/{cloudStatus.quota.pushDailyLimit}
                  </span>
                </p>
              </div>
            </div>

            <div className="mt-3 overflow-x-auto rounded-lg border border-slate-800/80">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-[#0E1522] text-slate-400">
                  <tr>
                    <th className="px-2.5 py-2 font-medium sm:px-3">{t('sec.cloud.taskCol')}</th>
                    <th className="hidden px-3 py-2 font-medium sm:table-cell">{t('sec.cloud.cadenceCol')}</th>
                    <th className="px-2.5 py-2 font-medium sm:px-3">{t('sec.cloud.statusCol')}</th>
                    <th className="px-2.5 py-2 text-right font-medium sm:px-3">{t('sec.cloud.runTaskBtn')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono">
                  {cloudStatus.tasks.map((task) => (
                    <tr key={task.id} className="hover:bg-slate-900/40">
                      <td className="px-2.5 py-2 text-slate-200 sm:px-3">
                        <label className="flex cursor-pointer items-start gap-2 sm:items-center">
                          <input
                            type="checkbox"
                            checked={task.enabled}
                            onChange={(e) => void handleToggleCloudTask(task.id, e.target.checked)}
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-700 bg-slate-900 text-cyan-500 sm:mt-0"
                          />
                          <div className="min-w-0">
                            <span className="block break-all text-[10px] font-semibold sm:text-[11px]">{task.taskType}</span>
                            <span className="mt-0.5 block text-[10px] text-slate-400 sm:hidden">
                              {task.scheduleCron} ({task.intervalSec}s)
                            </span>
                          </div>
                        </label>
                      </td>
                      <td className="hidden px-3 py-2 text-slate-400 sm:table-cell">
                        {task.scheduleCron} ({task.intervalSec}s)
                      </td>
                      <td className="px-2.5 py-2 sm:px-3">
                        <span
                          className={
                            task.lastStatus === 'SUCCESS'
                              ? 'text-emerald-400'
                              : task.lastStatus === 'DEAD_LETTER'
                                ? 'text-rose-400'
                                : 'text-slate-300'
                          }
                        >
                          {task.lastStatus}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 text-right sm:px-3">
                        <button
                          type="button"
                          disabled={cloudRunning}
                          onClick={() => void handleRunCloudCycleNow(task.id)}
                          className="min-h-[30px] whitespace-nowrap rounded border border-slate-700 bg-[#0E1522] px-2 py-1 text-[10px] font-medium text-cyan-300 hover:border-cyan-500/50 disabled:opacity-50"
                        >
                          {t('sec.cloud.runTaskBtn')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {cloudStatus.recentResults.length > 0 && (
              <div className="mt-2.5 space-y-1">
                <p className="text-[11px] font-medium text-slate-400">
                  {t('sec.cloud.lastResultsTitle', { count: cloudStatus.recentResults.length })}
                </p>
                {cloudStatus.recentResults.slice(0, 3).map((res) => (
                  <div
                    key={res.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800/70 bg-[#0E1522] px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="font-mono font-semibold text-cyan-300">{res.taskType}</span>
                    <span className="min-w-0 flex-1 truncate text-slate-300">{res.summaryText}</span>
                    <span className="font-mono text-[10px] text-slate-500">
                      {new Date(res.createdAtUtc).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {rotateOpen && (
          <form
            onSubmit={handleRotatePassphrase}
            data-testid="rotate-passphrase-form"
            className="mt-4 rounded-xl border border-slate-800 bg-[#070B12] p-3.5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                {t('sec.rotate.title')}
              </h3>
              {authSessionMeta && !authSessionMeta.hasClaimedCredential && (
                <span className="text-[11px] text-amber-300">{t('sec.rotate.unclaimedNote')}</span>
              )}
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-slate-400" htmlFor="rotate-current-pass">
                  {t('sec.rotate.currentLabel')}
                </label>
                <input
                  id="rotate-current-pass"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassphrase}
                  onChange={(e) => setCurrentPassphrase(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#0E1522] px-3 font-mono text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400" htmlFor="rotate-new-pass">
                  {t('sec.rotate.newLabel')}
                </label>
                <input
                  id="rotate-new-pass"
                  type="password"
                  autoComplete="new-password"
                  value={newPassphrase}
                  onChange={(e) => setNewPassphrase(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-800 bg-[#0E1522] px-3 font-mono text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                />
              </div>
            </div>

            {rotateFeedback && (
              <p
                className={`mt-2.5 rounded-lg border px-3 py-2 text-xs ${
                  rotateFeedback.tone === 'success'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : rotateFeedback.tone === 'warning'
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                }`}
              >
                {rotateFeedback.text}
              </p>
            )}

            <div className="mt-3 flex justify-end">
              <button
                type="submit"
                disabled={rotateBusy || !currentPassphrase.trim() || !newPassphrase.trim()}
                className="min-h-[36px] rounded-lg bg-cyan-600 px-3.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-45"
              >
                {rotateBusy ? t('sec.rotate.submittingBtn') : t('sec.rotate.submitBtn')}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Immutable Audit Trail with Cryptographic SHA-256 Chain Verifier */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-slate-100">
            {t('sec.auditTitle', { count: auditLogs.length })}
          </h2>
          <button
            type="button"
            data-testid="verify-audit-chain-btn"
            disabled={auditVerifying}
            onClick={() => void handleVerifyAuditChain()}
            className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>
              {auditVerifying ? t('sec.audit.verifyingBtn') : t('sec.audit.verifyBtn')}
            </span>
          </button>
        </div>

        {auditVerify && (
          <div
            data-testid="audit-chain-verify-banner"
            className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
              auditVerify.valid
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            <span className="font-medium">
              {auditVerify.valid
                ? t('sec.audit.verifiedOk', { count: auditVerify.checkedCount })
                : t('sec.audit.verifiedFail', { broken: auditVerify.brokenIds.length })}
            </span>
            {auditVerify.latestHash && (
              <span className="font-mono text-[11px] opacity-85">
                Head: {auditVerify.latestHash.slice(0, 16)}…
              </span>
            )}
          </div>
        )}

        <div className="max-h-72 overflow-x-auto overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-3 font-medium">UTC</th>
                <th className="py-2 pr-3 font-medium">{t('sec.auditGroupCol')}</th>
                <th className="py-2 pr-3 font-medium">Actor</th>
                <th className="py-2 pr-3 font-medium">{t('sec.auditActionCol')}</th>
                <th className="py-2 pr-3 font-medium">{t('sec.audit.hashCol')}</th>
                <th className="py-2 font-medium">{t('sec.auditDetailCol')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono text-[11px]">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-2 pr-3 tabular-nums text-slate-400">
                    {log.timestampUtc.replace('T', ' ').slice(0, 19)}
                  </td>
                  <td
                    className={`py-2 pr-3 font-semibold ${
                      log.severity === 'CRITICAL'
                        ? 'text-rose-400'
                        : log.severity === 'WARNING'
                          ? 'text-amber-400'
                          : 'text-cyan-400'
                    }`}
                  >
                    {log.category}
                  </td>
                  <td className="py-2 pr-3 text-slate-300">{log.actor}</td>
                  <td className="py-2 pr-3 text-slate-200">{log.action}</td>
                  <td className="py-2 pr-3 text-slate-500">
                    {log.recordHash ? `${log.recordHash.slice(0, 10)}…` : '—'}
                  </td>
                  <td className="py-2 font-sans text-xs text-slate-400">{log.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
