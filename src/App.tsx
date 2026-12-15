import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Cpu,
  FlaskConical,
  Globe,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  OctagonAlert,
  Radar,
  Search,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useI18n } from './i18n/I18nContext';
import {
  apiFetch,
  buildAuthenticatedWsUrl,
  buildWsAuthFrame,
  clearAuthSession,
  getAuthToken,
  setAuthSession,
  subscribeAuthRequired,
  subscribeAuthSession,
  type AuthSessionState,
} from './lib/apiClient';
import { DEFAULT_RISK_CONFIG } from './engine/riskEngine';
import type {
  AgentLogEntry,
  AgentState,
  AuditLogEntry,
  AutoExecutionConfig,
  AutoExecutionEngineStatus,
  ClosePositionResponse,
  ExchangeInfo,
  FullMarketScanResponse,
  MarketTicker,
  MarketType,
  OrderBookSnapshot,
  OrderRecord,
  PnlHistoryPoint,
  PortfolioCorrelationGuard,
  PortfolioSummary,
  Position,
  RiskConfig,
  SmartOpportunityCandidate,
  SmartWhaleTransferAlert,
  TradingMode,
  TradingSignal,
  WhaleTransferFeedSnapshot,
} from './engine/types';
import { appendPnlPoint } from './engine/pnlHistory';
import {
  findMatchingSignal,
  findMatchingTicker,
} from './engine/pairSelection';
import { CommandCenter } from './components/CommandCenter';
import { CommandPalette } from './components/CommandPalette';
import { usePWA } from './pwa/PWAContext';
import {
  PWA_DATA_SNAPSHOT_STORAGE_KEY,
  parseTelemetrySnapshot,
  serializeTelemetrySnapshot,
} from './pwa/pwaHelpers';
import {
  loadTelemetrySnapshotIdb,
  saveTelemetrySnapshotIdb,
} from './pwa/indexedDbStore';
import {
  applyDirectExchangeWsTick,
  buildOkxSubscriptionArgs,
  hasAnyLiveTickerPrice,
  parseOkxPublicTickerFrame,
  pickBestBenchmarkTicker,
  repricePortfolioAndPositions,
} from './pwa/directPriceSync';
import {
  createInitialDataFreshnessMetrics,
  createInitialSyncTracker,
  markDataFreshnessOffline,
  reconcileTelemetryState,
  recordReconciliationFreshness,
  shouldTriggerFullHydration,
  type DataFreshnessMetrics,
  type ReconcileTelemetryOutput,
  type SyncTrackerState,
} from './pwa/syncReconciliation';
import {
  OfflineIndicator,
  PWAInstallControl,
  PWAInstallModal,
  PWASmartBanner,
} from './components/PWAControls';
import {
  NextExecutionCountdown,
  SmartRunControl,
  type SmartRunMode,
  type SmartRunSummary,
} from './components/SmartRunControl';

const Workspace3D = React.lazy(() =>
  import('./components/Workspace3D').then((m) => ({ default: m.Workspace3D })),
);
const MarketScanner = React.lazy(() =>
  import('./components/MarketScanner').then((m) => ({ default: m.MarketScanner })),
);
const AgentControlCenter = React.lazy(() =>
  import('./components/AgentControlCenter').then((m) => ({ default: m.AgentControlCenter })),
);
const QuantLab = React.lazy(() =>
  import('./components/QuantLab').then((m) => ({ default: m.QuantLab })),
);
const PortfolioRisk = React.lazy(() =>
  import('./components/PortfolioRisk').then((m) => ({ default: m.PortfolioRisk })),
);
const ExchangeSecurityHub = React.lazy(() =>
  import('./components/ExchangeSecurityHub').then((m) => ({ default: m.ExchangeSecurityHub })),
);

type NavTab =
  | 'command'
  | 'workspace3d'
  | 'scanner'
  | 'agents'
  | 'quant'
  | 'portfolio'
  | 'exchanges';

const NAV_ITEM_DEFS: Array<{
  id: NavTab;
  labelKey: 'app.nav.command' | 'app.nav.space3d' | 'app.nav.scanner' | 'app.nav.agents' | 'app.nav.quant' | 'app.nav.portfolio' | 'app.nav.exchanges';
  shortKey?: 'app.nav.commandShort' | 'app.nav.space3dShort' | 'app.nav.scannerShort' | 'app.nav.agentsShort';
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'command', labelKey: 'app.nav.command', shortKey: 'app.nav.commandShort', icon: LayoutDashboard },
  { id: 'workspace3d', labelKey: 'app.nav.space3d', shortKey: 'app.nav.space3dShort', icon: Box },
  { id: 'scanner', labelKey: 'app.nav.scanner', shortKey: 'app.nav.scannerShort', icon: Radar },
  { id: 'agents', labelKey: 'app.nav.agents', shortKey: 'app.nav.agentsShort', icon: Cpu },
  { id: 'quant', labelKey: 'app.nav.quant', icon: FlaskConical },
  { id: 'portfolio', labelKey: 'app.nav.portfolio', icon: Wallet },
  { id: 'exchanges', labelKey: 'app.nav.exchanges', icon: ShieldCheck },
];

const INITIAL_PORTFOLIO: PortfolioSummary = {
  mode: 'PAPER',
  initialEquityUsd: 100_000,
  totalEquityUsd: 100_000,
  availableBalanceUsd: 100_000,
  usedMarginUsd: 0,
  realizedPnlUsd: 0,
  unrealizedPnlUsd: 0,
  totalFeesUsd: 0,
  dailyPnlPct: 0,
  weeklyPnlPct: 0,
  peakEquityUsd: 100_000,
  currentDrawdownPct: 0,
  winCount: 0,
  lossCount: 0,
  totalClosedTrades: 0,
  winRatePct: null,
};

export default function App() {
  const { locale, setLocale, t } = useI18n();
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    if (typeof window === 'undefined') return 'command';
    const param = new URLSearchParams(window.location.search).get('tab');
    const valid: NavTab[] = [
      'command',
      'workspace3d',
      'scanner',
      'agents',
      'quant',
      'portfolio',
      'exchanges',
    ];
    return param && valid.includes(param as NavTab) ? (param as NavTab) : 'command';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  const navItems = NAV_ITEM_DEFS.map((item) => ({
    id: item.id,
    label: t(item.labelKey),
    shortLabel: item.shortKey ? t(item.shortKey) : t(item.labelKey),
    icon: item.icon,
  }));

  const {
    registerDataSyncHandler,
    reportDataSync,
    beginSyncPulse,
    endSyncPulse,
    broadcastSyncEvent,
    queueOfflineAction,
  } = usePWA();
  const [cachedHydration] = useState(() => {
    if (typeof window === 'undefined') return null;
    try {
      return parseTelemetrySnapshot(window.localStorage.getItem(PWA_DATA_SNAPSHOT_STORAGE_KEY));
    } catch {
      return null;
    }
  });

  const [tickers, setTickers] = useState<MarketTicker[]>(() =>
    cachedHydration ? (cachedHydration.tickers as MarketTicker[]) : [],
  );
  const [selectedSymbol, setSelectedSymbol] = useState<string>(
    () => cachedHydration?.selectedPair?.symbol ?? 'BTC/USDT',
  );
  const [selectedMarketType, setSelectedMarketType] = useState<MarketType>(
    () => cachedHydration?.selectedPair?.marketType ?? 'PERPETUAL',
  );
  const [selectedExchange, setSelectedExchange] = useState<string>(
    () => cachedHydration?.selectedPair?.exchange ?? 'Binance',
  );
  const [orderBook, setOrderBook] = useState<OrderBookSnapshot | null>(null);

  const [portfolio, setPortfolio] = useState<PortfolioSummary>(() =>
    cachedHydration
      ? (cachedHydration.portfolio as unknown as PortfolioSummary)
      : INITIAL_PORTFOLIO,
  );
  const [positions, setPositions] = useState<Position[]>(() =>
    cachedHydration ? (cachedHydration.positions as Position[]) : [],
  );
  const [pnlHistory, setPnlHistory] = useState<PnlHistoryPoint[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [riskConfig, setRiskConfig] = useState<RiskConfig>(DEFAULT_RISK_CONFIG);
  const [correlationGuard, setCorrelationGuard] = useState<PortfolioCorrelationGuard | null>(null);
  const [tradingMode, setTradingMode] = useState<TradingMode>(() =>
    cachedHydration?.tradingMode
      ? (cachedHydration.tradingMode as TradingMode)
      : 'PAPER',
  );

  const [agents, setAgents] = useState<AgentState[]>(() =>
    cachedHydration && Array.isArray(cachedHydration.agents)
      ? (cachedHydration.agents as AgentState[])
      : [],
  );
  const [agentLogs, setAgentLogs] = useState<AgentLogEntry[]>([]);
  const [signals, setSignals] = useState<TradingSignal[]>([]);
  const [exchanges, setExchanges] = useState<ExchangeInfo[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  const [liveFeedActive, setLiveFeedActive] = useState(false);
  const [serverUtc, setServerUtc] = useState(() => cachedHydration?.serverUtc ?? '');
  const [pipelineLoading, setPipelineLoading] = useState(false);
  const [smartRunMode, setSmartRunMode] = useState<SmartRunMode>('SMART_SCAN_BEST');
  const [includeGeminiOnRun, setIncludeGeminiOnRun] = useState(false);
  const [runStage, setRunStage] = useState(0);
  const [lastRunSummary, setLastRunSummary] = useState<SmartRunSummary | null>(null);
  const [smartOpportunities, setSmartOpportunities] = useState<SmartOpportunityCandidate[]>([]);
  const [fullMarketScan, setFullMarketScan] = useState<FullMarketScanResponse | null>(null);
  const [whaleTransferFeed, setWhaleTransferFeed] = useState<WhaleTransferFeedSnapshot | null>(null);
  const [liveWhaleAlerts, setLiveWhaleAlerts] = useState<SmartWhaleTransferAlert[]>([]);
  const [activeWhaleToast, setActiveWhaleToast] = useState<SmartWhaleTransferAlert | null>(null);
  const [emergencyConfirmOpen, setEmergencyConfirmOpen] = useState(false);
  const [unlockReasonInput, setUnlockReasonInput] = useState('');
  const [unlockErrorMsg, setUnlockErrorMsg] = useState<string | null>(null);
  const [pendingUnlockMode, setPendingUnlockMode] = useState<TradingMode>('PAPER');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authSecretInput, setAuthSecretInput] = useState('');
  const [authActorInput, setAuthActorInput] = useState('SYSTEM_OPERATOR');
  const [authErrorMsg, setAuthErrorMsg] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authSession, setAuthSessionState] = useState<AuthSessionState>({
    token: null,
    actor: null,
    role: null,
    expiresAtUtc: null,
  });
  const [authStatus, setAuthStatus] = useState<{
    authEnforced: boolean;
    hasClaimedCredential: boolean;
    authenticated: boolean;
    role: string | null;
    actor: string | null;
  } | null>(null);
  const [autoExecutionStatus, setAutoExecutionStatus] = useState<AutoExecutionEngineStatus | null>(
    () =>
      cachedHydration?.autoExecutionStatus
        ? (cachedHydration.autoExecutionStatus as unknown as AutoExecutionEngineStatus)
        : null,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const webPushEnabledRef = useRef<boolean>(false);
  const wsSyncTimerRef = useRef<number | null>(null);
  const activeWsRef = useRef<WebSocket | null>(null);
  const fullRetryTimerRef = useRef<number | null>(null);
  const fullRetryAttemptRef = useRef<number>(0);
  const fullFetchSeqRef = useRef<number>(0);
  const inFlightFullFetchRef = useRef<Promise<boolean> | null>(null);
  const inFlightFullAbortRef = useRef<AbortController | null>(null);
  const inFlightFullStartedForceRef = useRef<boolean>(false);
  const hasHydratedFullStateRef = useRef<boolean>(false);
  const isFirstFastBootRef = useRef<boolean>(true);
  const lastSnapshotPersistMsRef = useRef<number>(0);
  const syncTrackerRef = useRef<SyncTrackerState>(
    createInitialSyncTracker({
      stateRevision: cachedHydration?.stateRevision ?? null,
      ledgerEpoch: cachedHydration?.ledgerEpoch ?? null,
      hasCachedHydration: Boolean(cachedHydration),
    }),
  );
  const initialCachedTsMs =
    typeof cachedHydration?.savedAtMs === 'number' && Number.isFinite(cachedHydration.savedAtMs)
      ? cachedHydration.savedAtMs
      : cachedHydration?.serverUtc && Number.isFinite(Date.parse(cachedHydration.serverUtc))
        ? Date.parse(cachedHydration.serverUtc)
        : null;
  const initialCachedTsMsRef = useRef<number | null>(initialCachedTsMs);
  const [dataFreshness, setDataFreshness] = useState<DataFreshnessMetrics>(() =>
    createInitialDataFreshnessMetrics({
      cachedTimestampMs: initialCachedTsMs,
      nowMs: Date.now(),
    }),
  );
  const freshnessMetricsRef = useRef<DataFreshnessMetrics>(dataFreshness);
  const offlineStartedAtMsRef = useRef<number | null>(
    typeof navigator !== 'undefined' && !navigator.onLine ? Date.now() : null,
  );
  const wsSupportedRef = useRef<boolean>(true);
  const tickersRef = useRef<MarketTicker[]>(tickers);
  const portfolioRef = useRef<PortfolioSummary>(portfolio);
  const positionsRef = useRef<Position[]>(positions);
  const agentsRef = useRef<AgentState[]>(agents);
  const selectedPairRef = useRef<{ symbol: string; marketType: MarketType; exchange: string }>({
    symbol: selectedSymbol,
    marketType: selectedMarketType,
    exchange: selectedExchange,
  });
  const autoExecutionStatusRef = useRef<AutoExecutionEngineStatus | null>(autoExecutionStatus);

  useEffect(() => {
    tickersRef.current = tickers;
  }, [tickers]);

  useEffect(() => {
    portfolioRef.current = portfolio;
  }, [portfolio]);

  useEffect(() => {
    positionsRef.current = positions;
  }, [positions]);

  useEffect(() => {
    agentsRef.current = agents;
  }, [agents]);

  useEffect(() => {
    selectedPairRef.current = {
      symbol: selectedSymbol,
      marketType: selectedMarketType,
      exchange: selectedExchange,
    };
  }, [selectedSymbol, selectedMarketType, selectedExchange]);

  useEffect(() => {
    autoExecutionStatusRef.current = autoExecutionStatus;
  }, [autoExecutionStatus]);

  const persistTelemetrySnapshotThrottled = useCallback(
    (meta: {
      stateRevision?: number | null;
      ledgerEpoch?: string | null;
      tradingMode: string;
      serverUtc: string;
      tickers: MarketTicker[];
      portfolio: PortfolioSummary;
      positions: Position[];
      agents?: AgentState[];
      force?: boolean;
    }) => {
      if (typeof window === 'undefined' || !hasAnyLiveTickerPrice(meta.tickers)) return;
      const now = Date.now();
      if (!meta.force && now - lastSnapshotPersistMsRef.current < 2500) return;
      lastSnapshotPersistMsRef.current = now;
      try {
        const serialized = serializeTelemetrySnapshot({
          nowMs: now,
          stateRevision: meta.stateRevision ?? syncTrackerRef.current.lastKnownRevision,
          ledgerEpoch: meta.ledgerEpoch ?? syncTrackerRef.current.lastKnownEpoch,
          tradingMode: meta.tradingMode,
          serverUtc: meta.serverUtc,
          tickers: meta.tickers,
          portfolio: meta.portfolio as unknown as Record<string, unknown>,
          positions: meta.positions,
          agents: meta.agents ?? agentsRef.current,
          selectedPair: selectedPairRef.current,
          autoExecutionStatus: autoExecutionStatusRef.current
            ? (autoExecutionStatusRef.current as unknown as Record<string, unknown>)
            : null,
        });
        window.localStorage.setItem(PWA_DATA_SNAPSHOT_STORAGE_KEY, serialized);
        void saveTelemetrySnapshotIdb(serialized, 'latest_telemetry');
      } catch {
        // ignore storage quota errors
      }
    },
    [],
  );

  useEffect(() => {
    if (cachedHydration) return;
    let cancelled = false;
    void loadTelemetrySnapshotIdb<string>('latest_telemetry')
      .then((raw) => {
        if (cancelled || !raw) return;
        const parsed = parseTelemetrySnapshot(raw);
        if (!parsed) return;
        if (hasAnyLiveTickerPrice(tickersRef.current)) return;
        setTickers(parsed.tickers as MarketTicker[]);
        if (parsed.portfolio) {
          setPortfolio(parsed.portfolio as unknown as PortfolioSummary);
        }
        if (Array.isArray(parsed.positions)) {
          setPositions(parsed.positions as Position[]);
        }
        if (Array.isArray(parsed.agents)) {
          setAgents(parsed.agents as AgentState[]);
        }
        if (parsed.serverUtc) {
          setServerUtc(parsed.serverUtc);
        }
        if (parsed.tradingMode) {
          setTradingMode(parsed.tradingMode as TradingMode);
        }
        if (parsed.selectedPair) {
          setSelectedSymbol(parsed.selectedPair.symbol);
          setSelectedMarketType(parsed.selectedPair.marketType as MarketType);
          setSelectedExchange(parsed.selectedPair.exchange);
        }
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [cachedHydration]);

  const reconcileMarketPortfolioPositions = useCallback(
    (params: {
      incomingTickers?: MarketTicker[];
      incomingPortfolio?: PortfolioSummary;
      incomingPositions?: Position[];
      incomingRevision?: number | null;
      incomingEpoch?: string | null;
      incomingServerUtc?: string | null;
      forceAuthoritative?: boolean;
      clearStaleRecovery?: boolean;
    }): ReconcileTelemetryOutput => {
      const perfNow = () =>
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      const tStart = perfNow();
      const wasBootCachePending =
        syncTrackerRef.current.staleCacheRecoveryPending &&
        freshnessMetricsRef.current.cachedTimestampMs !== null &&
        offlineStartedAtMsRef.current === null &&
        freshnessMetricsRef.current.lastTransition !== 'BOOT_CACHE_TO_LIVE' &&
        freshnessMetricsRef.current.lastTransition !== 'LIVE_TICK';
      const wasOfflinePending = offlineStartedAtMsRef.current !== null;

      const result = reconcileTelemetryState({
        currentTickers: tickersRef.current,
        currentPortfolio: portfolioRef.current,
        currentPositions: positionsRef.current,
        tracker: syncTrackerRef.current,
        incomingTickers: params.incomingTickers,
        incomingPortfolio: params.incomingPortfolio,
        incomingPositions: params.incomingPositions,
        incomingRevision: params.incomingRevision,
        incomingEpoch: params.incomingEpoch,
        forceAuthoritative: params.forceAuthoritative,
        clearStaleRecovery: params.clearStaleRecovery,
      });

      syncTrackerRef.current = result.tracker;

      if (params.incomingTickers) {
        tickersRef.current = result.tickers;
        setTickers(result.tickers);
      }
      if (result.portfolio !== portfolioRef.current) {
        portfolioRef.current = result.portfolio;
        setPortfolio(result.portfolio);
      }
      if (result.positions !== positionsRef.current) {
        positionsRef.current = result.positions;
        setPositions(result.positions);
      }

      const reconcileDurationMs = Math.max(0.01, perfNow() - tStart);
      const transition = wasOfflinePending
        ? 'OFFLINE_TO_LIVE'
        : wasBootCachePending
          ? 'BOOT_CACHE_TO_LIVE'
          : 'LIVE_TICK';

      const nextFreshness = recordReconciliationFreshness(freshnessMetricsRef.current, {
        nowMs: Date.now(),
        incomingServerUtc: params.incomingServerUtc,
        incomingTickers: params.incomingTickers,
        reconcileDurationMs,
        transition,
        offlineStartedAtMs: offlineStartedAtMsRef.current,
      });
      freshnessMetricsRef.current = nextFreshness;
      setDataFreshness(nextFreshness);

      if (transition === 'OFFLINE_TO_LIVE' || transition === 'BOOT_CACHE_TO_LIVE') {
        offlineStartedAtMsRef.current = null;
        console.info(
          `[SyncFreshness] transition=${transition} deltaCacheToLiveMs=${nextFreshness.cacheToLiveDeltaMs ?? 'n/a'} recoveryElapsedMs=${nextFreshness.recoveryElapsedMs ?? 'n/a'} reconcileMs=${nextFreshness.reconcileDurationMs} grade=${nextFreshness.grade}`,
        );
      }

      return result;
    },
    [],
  );

  const fetchAllState = useCallback(
    async (options?: { forceAuthoritative?: boolean }): Promise<boolean> => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        syncTrackerRef.current = {
          ...syncTrackerRef.current,
          staleCacheRecoveryPending: true,
        };
        if (offlineStartedAtMsRef.current === null) {
          offlineStartedAtMsRef.current = Date.now();
        }
        const nextOfflineFreshness = markDataFreshnessOffline(
          freshnessMetricsRef.current,
          Date.now(),
        );
        freshnessMetricsRef.current = nextOfflineFreshness;
        setDataFreshness(nextOfflineFreshness);
        reportDataSync({
          transport: 'OFFLINE_CACHED',
          dataFreshness: nextOfflineFreshness,
        });
        return false;
      }

      const forceFresh = Boolean(
        options?.forceAuthoritative || syncTrackerRef.current.staleCacheRecoveryPending,
      );
      if (inFlightFullFetchRef.current) {
        if (!options?.forceAuthoritative && (!forceFresh || inFlightFullStartedForceRef.current)) {
          return inFlightFullFetchRef.current;
        }
        if (inFlightFullAbortRef.current) {
          try {
            inFlightFullAbortRef.current.abort();
          } catch {
            // ignore abort errors
          }
          inFlightFullAbortRef.current = null;
        }
      }

      const requestSeq = ++fullFetchSeqRef.current;
      const controller =
        typeof AbortController !== 'undefined' ? new AbortController() : null;
      inFlightFullAbortRef.current = controller;
      inFlightFullStartedForceRef.current = forceFresh;

      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const scheduleRetry = () => {
        if (typeof window === 'undefined' || fullRetryTimerRef.current !== null) return;
        if (typeof navigator !== 'undefined' && !navigator.onLine) return;
        const attempt = fullRetryAttemptRef.current;
        fullRetryAttemptRef.current = Math.min(attempt + 1, 4);
        const delayMs = Math.min(12_000, 2200 * Math.pow(1.6, attempt));
        fullRetryTimerRef.current = window.setTimeout(() => {
          fullRetryTimerRef.current = null;
          void fetchAllState({ forceAuthoritative: true });
        }, delayMs);
      };

      const task = (async (): Promise<boolean> => {
        beginSyncPulse();
        try {
          const res = await apiFetch('/api/sync/bootstrap?full=1', {
            cache: 'no-store',
            ...(controller ? { signal: controller.signal } : {}),
          });
          if (requestSeq !== fullFetchSeqRef.current) {
            return false;
          }
          if (!res.ok) {
            syncTrackerRef.current = {
              ...syncTrackerRef.current,
              staleCacheRecoveryPending: true,
            };
            reportDataSync({
              transport: navigator.onLine ? 'SYNCING' : 'OFFLINE_CACHED',
            });
            scheduleRetry();
            return false;
          }

          const data = await res.json();
          if (requestSeq !== fullFetchSeqRef.current) {
            return false;
          }
          if (typeof data.wsSupported === 'boolean') {
            wsSupportedRef.current = data.wsSupported;
          }

          const parsedTickers: MarketTicker[] | undefined = Array.isArray(data.tickers)
            ? (data.tickers as MarketTicker[])
            : undefined;
          const latestUtc = typeof data.serverUtc === 'string' ? data.serverUtc : '';

          const incomingRevision =
            typeof data.stateRevision === 'number' ? data.stateRevision : null;
          const incomingEpoch =
            typeof data.ledgerEpoch === 'string' ? data.ledgerEpoch : null;
          const hasPrivatePortfolio = Boolean(data.portfolio);
          const incomingPortfolio = hasPrivatePortfolio
            ? (data.portfolio as PortfolioSummary)
            : undefined;
          const incomingPositions = Array.isArray(data.positions)
            ? (data.positions as Position[])
            : undefined;
          const latestMode = (data.tradingMode ?? incomingPortfolio?.mode ?? null) as TradingMode | null;

          const shouldForceAuthoritative = Boolean(
            options?.forceAuthoritative ||
              hasPrivatePortfolio ||
              isFirstFastBootRef.current ||
              syncTrackerRef.current.staleCacheRecoveryPending,
          );

          const reconciled = reconcileMarketPortfolioPositions({
            incomingTickers: parsedTickers,
            incomingPortfolio,
            incomingPositions,
            incomingRevision,
            incomingEpoch,
            incomingServerUtc: latestUtc,
            forceAuthoritative: shouldForceAuthoritative,
            clearStaleRecovery: true,
          });
          isFirstFastBootRef.current = false;

          if (typeof data.liveFeedActive === 'boolean' || parsedTickers) {
            setLiveFeedActive(
              Boolean(data.liveFeedActive) || hasAnyLiveTickerPrice(reconciled.tickers),
            );
          }
          if (latestUtc) setServerUtc(latestUtc);

          if (Array.isArray(data.pnlHistory)) setPnlHistory(data.pnlHistory);
          if (Array.isArray(data.orders)) setOrders(data.orders);
          if (data.riskConfig) setRiskConfig(data.riskConfig);
          if (data.correlationGuard) setCorrelationGuard(data.correlationGuard);
          if (latestMode && reconciled.acceptedStructuralState) {
            setTradingMode(latestMode);
          }

          const incomingAgents = Array.isArray(data.agents) ? (data.agents as AgentState[]) : null;
          if (incomingAgents) {
            agentsRef.current = incomingAgents;
            setAgents(incomingAgents);
          }
          if (Array.isArray(data.agentLogs)) setAgentLogs(data.agentLogs);
          if (Array.isArray(data.signals)) setSignals(data.signals);
          if (Array.isArray(data.exchanges)) setExchanges(data.exchanges);
          if (Array.isArray(data.auditLogs)) setAuditLogs(data.auditLogs);
          if (data.autoExecutionStatus && reconciled.acceptedStructuralState) {
            const autoData = data.autoExecutionStatus as AutoExecutionEngineStatus;
            autoExecutionStatusRef.current = autoData;
            setAutoExecutionStatus(autoData);
          }

          hasHydratedFullStateRef.current = true;
          if (incomingAgents && incomingAgents.length > 0) {
            fullRetryAttemptRef.current = 0;
            if (fullRetryTimerRef.current !== null) {
              window.clearTimeout(fullRetryTimerRef.current);
              fullRetryTimerRef.current = null;
            }
          } else {
            scheduleRetry();
          }

          const latencyMs = Math.max(
            1,
            Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0),
          );
          reportDataSync({
            transport: 'HTTP_FAST',
            syncedAtMs: Date.now(),
            latencyMs,
            dataFreshness: freshnessMetricsRef.current,
          });

          if (reconciled.tickers.length > 0 && reconciled.portfolio) {
            persistTelemetrySnapshotThrottled({
              stateRevision: reconciled.tracker.lastKnownRevision,
              ledgerEpoch: reconciled.tracker.lastKnownEpoch,
              tradingMode: latestMode ?? reconciled.portfolio.mode,
              serverUtc: latestUtc,
              tickers: reconciled.tickers,
              portfolio: reconciled.portfolio,
              positions: reconciled.positions,
              agents: incomingAgents ?? agentsRef.current,
              force:
                shouldForceAuthoritative ||
                Boolean(incomingAgents && incomingAgents.length > 0),
            });
          }
          return true;
        } catch (err) {
          if (
            (err instanceof DOMException && err.name === 'AbortError') ||
            requestSeq !== fullFetchSeqRef.current
          ) {
            return false;
          }
          syncTrackerRef.current = {
            ...syncTrackerRef.current,
            staleCacheRecoveryPending: true,
          };
          reportDataSync({
            transport: navigator.onLine ? 'SYNCING' : 'OFFLINE_CACHED',
          });
          scheduleRetry();
          return false;
        } finally {
          endSyncPulse();
          if (inFlightFullAbortRef.current === controller) {
            inFlightFullAbortRef.current = null;
          }
          if (requestSeq === fullFetchSeqRef.current) {
            inFlightFullFetchRef.current = null;
            inFlightFullStartedForceRef.current = false;
          }
        }
      })();

      inFlightFullFetchRef.current = task;
      return task;
    },
    [
      beginSyncPulse,
      endSyncPulse,
      persistTelemetrySnapshotThrottled,
      reconcileMarketPortfolioPositions,
      reportDataSync,
    ],
  );

  const fetchFastBootstrap = useCallback(async (): Promise<{ wsSupported?: boolean } | null> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      syncTrackerRef.current = {
        ...syncTrackerRef.current,
        staleCacheRecoveryPending: true,
      };
      reportDataSync({ transport: 'OFFLINE_CACHED' });
      return null;
    }
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    beginSyncPulse();
    try {
      const res = await apiFetch('/api/sync/bootstrap', { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      if (typeof data.wsSupported === 'boolean') {
        wsSupportedRef.current = data.wsSupported;
      }

      const prevRevision = syncTrackerRef.current.lastKnownRevision;
      const incomingRevision =
        typeof data.stateRevision === 'number' ? data.stateRevision : null;
      const incomingEpoch =
        typeof data.ledgerEpoch === 'string' ? data.ledgerEpoch : null;
      const hasPrivatePortfolio = Boolean(data.portfolio);
      const shouldForceBoot = Boolean(
        isFirstFastBootRef.current || syncTrackerRef.current.staleCacheRecoveryPending,
      );

      const reconciled = reconcileMarketPortfolioPositions({
        incomingTickers: Array.isArray(data.tickers) ? (data.tickers as MarketTicker[]) : undefined,
        incomingPortfolio: hasPrivatePortfolio ? (data.portfolio as PortfolioSummary) : undefined,
        incomingPositions: Array.isArray(data.positions) ? (data.positions as Position[]) : undefined,
        incomingRevision,
        incomingEpoch,
        incomingServerUtc: typeof data.serverUtc === 'string' ? data.serverUtc : null,
        forceAuthoritative: shouldForceBoot,
      });
      if (hasPrivatePortfolio) {
        isFirstFastBootRef.current = false;
      }

      if (typeof data.liveFeedActive === 'boolean') {
        setLiveFeedActive(data.liveFeedActive || hasAnyLiveTickerPrice(reconciled.tickers));
      }
      if (data.serverUtc) setServerUtc(data.serverUtc);
      if (data.tradingMode && reconciled.acceptedStructuralState) {
        setTradingMode(data.tradingMode);
      }
      if (data.autoExecutionStatus && reconciled.acceptedStructuralState) {
        const autoData = data.autoExecutionStatus as AutoExecutionEngineStatus;
        autoExecutionStatusRef.current = autoData;
        setAutoExecutionStatus(autoData);
      }

      const latencyMs = Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0),
      );
      reportDataSync({
        transport: 'HTTP_FAST',
        syncedAtMs: Date.now(),
        latencyMs,
        dataFreshness: freshnessMetricsRef.current,
      });

      if (
        shouldTriggerFullHydration({
          hasHydratedFullState: hasHydratedFullStateRef.current,
          agentCount: agentsRef.current.length,
          epochChanged: reconciled.epochChanged,
          staleCacheRecoveryPending: reconciled.tracker.staleCacheRecoveryPending,
          incomingRevision,
          previousRevision: prevRevision,
        })
      ) {
        void fetchAllState({
          forceAuthoritative: reconciled.epochChanged,
        });
      }

      if (reconciled.tickers.length > 0 && reconciled.portfolio) {
        persistTelemetrySnapshotThrottled({
          stateRevision: reconciled.tracker.lastKnownRevision,
          ledgerEpoch: reconciled.tracker.lastKnownEpoch,
          tradingMode: String(data.tradingMode ?? reconciled.portfolio.mode ?? 'PAPER'),
          serverUtc: String(data.serverUtc ?? ''),
          tickers: reconciled.tickers,
          portfolio: reconciled.portfolio,
          positions: reconciled.positions,
          agents: agentsRef.current,
          force: reconciled.epochChanged || shouldForceBoot,
        });
      }
      return {
        wsSupported: typeof data.wsSupported === 'boolean' ? data.wsSupported : undefined,
      };
    } catch {
      syncTrackerRef.current = {
        ...syncTrackerRef.current,
        staleCacheRecoveryPending: true,
      };
      reportDataSync({
        transport: navigator.onLine ? 'SYNCING' : 'OFFLINE_CACHED',
      });
      return null;
    } finally {
      endSyncPulse();
    }
  }, [
    beginSyncPulse,
    endSyncPulse,
    fetchAllState,
    persistTelemetrySnapshotThrottled,
    reconcileMarketPortfolioPositions,
    reportDataSync,
  ]);

  const refreshWhaleTransfers = useCallback(async (forceRefresh = false) => {
    try {
      const res = await apiFetch(
        forceRefresh ? '/api/market/whale-transfers?refresh=1' : '/api/market/whale-transfers',
        { cache: 'no-store' },
      );
      if (!res.ok) return;
      const data = (await res.json()) as WhaleTransferFeedSnapshot;
      if (data && Array.isArray(data.transfers)) {
        setWhaleTransferFeed(data);
      }
    } catch {
      // non-fatal
    }
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/auth/status');
      if (!res.ok) return;
      const data = await res.json();
      setAuthStatus({
        authEnforced: Boolean(data.authEnforced),
        hasClaimedCredential: Boolean(data.hasClaimedCredential),
        authenticated: Boolean(data.authenticated),
        role: typeof data.role === 'string' ? data.role : null,
        actor: typeof data.actor === 'string' ? data.actor : null,
      });
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void refreshAuthStatus();
    const unsubSession = subscribeAuthSession((next) => {
      setAuthSessionState(next);
      void refreshAuthStatus();
      if (next.token) {
        const frame = buildWsAuthFrame();
        const sock = activeWsRef.current;
        if (frame && sock && sock.readyState === WebSocket.OPEN) {
          try {
            sock.send(frame);
          } catch {
            // ignore
          }
        }
        void fetchAllState({ forceAuthoritative: true });
      }
    });
    const unsubRequired = subscribeAuthRequired((detail) => {
      setAuthErrorMsg(detail.message ?? null);
      setAuthModalOpen(true);
    });
    return () => {
      unsubSession();
      unsubRequired();
    };
  }, [refreshAuthStatus, fetchAllState]);

  // Register unified PWA Sync Now handler & cross-panel sync events
  useEffect(() => {
    const syncPushPref = async () => {
      try {
        const headers: Record<string, string> = {};
        const tok = getAuthToken();
        if (tok) headers.Authorization = `Bearer ${tok}`;
        const res = await fetch('/api/notifications/config', { cache: 'no-store', headers });
        if (res.ok) {
          const data = (await res.json()) as { config?: { webPushEnabled?: boolean } };
          if (typeof data?.config?.webPushEnabled === 'boolean') {
            webPushEnabledRef.current = data.config.webPushEnabled;
          }
        }
      } catch {
        // non-fatal
      }
    };
    void syncPushPref();

    const onNotifUpdated = (ev: Event) => {
      const custom = ev as CustomEvent<{ webPushEnabled?: boolean }>;
      if (typeof custom.detail?.webPushEnabled === 'boolean') {
        webPushEnabledRef.current = custom.detail.webPushEnabled;
      }
    };
    const onForceRefreshAll = () => {
      void fetchAllState({ forceAuthoritative: true });
    };
    window.addEventListener('omnisent:notif-config-updated', onNotifUpdated);
    window.addEventListener('omnisent:force-refresh-all', onForceRefreshAll);
    const unregisterSync = registerDataSyncHandler(fetchAllState);
    return () => {
      window.removeEventListener('omnisent:notif-config-updated', onNotifUpdated);
      window.removeEventListener('omnisent:force-refresh-all', onForceRefreshAll);
      unregisterSync();
    };
  }, [registerDataSyncHandler, fetchAllState]);

  const handleChangeLocale = useCallback(
    async (nextLocale: 'vi' | 'en') => {
      setLocale(nextLocale);
      const idempotencyKey = `LOCALE-${nextLocale.toUpperCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await queueOfflineAction({
          url: '/api/settings/user',
          method: 'PUT',
          body: { locale: nextLocale },
          idempotencyKey,
          operationType: 'USER_PREFERENCE_LOCALE',
        });
        return;
      }
      if (authStatus?.authEnforced && !authSession.token) {
        return;
      }
      try {
        const res = await apiFetch('/api/settings/user', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'X-Idempotency-Key': idempotencyKey,
          },
          body: JSON.stringify({ locale: nextLocale }),
        });
        if (res.status === 401 || res.status === 408 || res.status === 429 || res.status >= 500) {
          await queueOfflineAction({
            url: '/api/settings/user',
            method: 'PUT',
            body: { locale: nextLocale },
            idempotencyKey,
            operationType: 'USER_PREFERENCE_LOCALE',
          });
        }
      } catch {
        await queueOfflineAction({
          url: '/api/settings/user',
          method: 'PUT',
          body: { locale: nextLocale },
          idempotencyKey,
          operationType: 'USER_PREFERENCE_LOCALE',
        });
      }
    },
    [setLocale, queueOfflineAction, authStatus?.authEnforced, authSession.token],
  );

  // Bootstrap initial state, WebSocket telemetry stream, serverless Direct OKX WS & PWA lifecycle resume sync
  useEffect(() => {
    void fetchFastBootstrap();
    void refreshWhaleTransfers(false);

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;
    let ws: WebSocket | null = null;
    let directWs: WebSocket | null = null;
    let directPingTimer: number | null = null;
    let directReconnectTimer: number | null = null;
    let directConnected = false;
    let directFailCount = 0;
    let pollTickCount = 0;
    let closedByEffect = false;
    let wsConnected = false;
    let everOpened = false;
    let failedHandshakes = 0;
    let reconnectTimer: number | null = null;
    let initializedFromWs = false;
    let prevPosCount = 0;
    let prevAutoTradesCount = 0;
    let prevTradingMode: TradingMode | null = null;
    let prevEventTs = 0;
    let prevStateRevision: number | null = null;

    const safelyCloseSocket = (sock: WebSocket | null) => {
      if (!sock) return;
      sock.onmessage = null;
      sock.onclose = null;
      sock.onerror = null;
      if (sock.readyState === WebSocket.OPEN) {
        try {
          sock.close();
        } catch {
          // ignore
        }
      } else if (sock.readyState === WebSocket.CONNECTING) {
        sock.onopen = () => {
          try {
            sock.close();
          } catch {
            // ignore
          }
        };
      }
    };

    const stopDirectExchangeWs = () => {
      directConnected = false;
      if (directPingTimer !== null) {
        window.clearInterval(directPingTimer);
        directPingTimer = null;
      }
      if (directReconnectTimer !== null) {
        window.clearTimeout(directReconnectTimer);
        directReconnectTimer = null;
      }
      safelyCloseSocket(directWs);
      directWs = null;
    };

    const startDirectExchangeWs = () => {
      if (closedByEffect || wsConnected || directFailCount >= 3) return;
      if (document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (directWs && (directWs.readyState === WebSocket.OPEN || directWs.readyState === WebSocket.CONNECTING)) {
        return;
      }
      try {
        const sock = new WebSocket('wss://ws.okx.com:8443/ws/v5/public');
        directWs = sock;
        let directEverOpened = false;

        sock.onerror = () => {
          // fallback HTTP polling continues automatically
        };
        sock.onopen = () => {
          if (closedByEffect || wsConnected) {
            try {
              sock.close();
            } catch {
              // ignore
            }
            return;
          }
          directConnected = true;
          directEverOpened = true;
          directFailCount = 0;
          reportDataSync({ transport: 'WS_LIVE', syncedAtMs: Date.now() });
          try {
            sock.send(
              JSON.stringify({
                op: 'subscribe',
                args: buildOkxSubscriptionArgs(tickersRef.current, positionsRef.current),
              }),
            );
          } catch {
            // ignore
          }
          if (directPingTimer !== null) window.clearInterval(directPingTimer);
          directPingTimer = window.setInterval(() => {
            if (sock.readyState === WebSocket.OPEN) {
              try {
                sock.send('ping');
              } catch {
                // ignore
              }
            }
          }, 20_000);
        };
        sock.onmessage = (ev) => {
          if (closedByEffect || wsConnected) return;
          const parsedTick = parseOkxPublicTickerFrame(typeof ev.data === 'string' ? ev.data : '');
          if (!parsedTick) return;
          const updatedTickers = applyDirectExchangeWsTick(tickersRef.current, parsedTick);
          if (updatedTickers === tickersRef.current) return;

          tickersRef.current = updatedTickers;
          setTickers(updatedTickers);
          setLiveFeedActive(true);
          const utc = new Date(parsedTick.timestampUtc).toISOString();
          setServerUtc(utc);
          const nextFreshness = recordReconciliationFreshness(freshnessMetricsRef.current, {
            nowMs: Date.now(),
            incomingServerUtc: utc,
            reconcileDurationMs: 0.25,
            transition: 'LIVE_TICK',
          });
          freshnessMetricsRef.current = nextFreshness;
          setDataFreshness(nextFreshness);
          reportDataSync({
            transport: 'WS_LIVE',
            syncedAtMs: Date.now(),
            dataFreshness: nextFreshness,
          });

          const repriced = repricePortfolioAndPositions(
            portfolioRef.current,
            positionsRef.current,
            updatedTickers,
          );
          if (repriced.portfolio !== portfolioRef.current) {
            portfolioRef.current = repriced.portfolio;
            setPortfolio(repriced.portfolio);
          }
          if (repriced.positions !== positionsRef.current) {
            positionsRef.current = repriced.positions;
            setPositions(repriced.positions);
          }

          persistTelemetrySnapshotThrottled({
            stateRevision: syncTrackerRef.current.lastKnownRevision,
            ledgerEpoch: syncTrackerRef.current.lastKnownEpoch,
            tradingMode: repriced.portfolio.mode ?? 'PAPER',
            serverUtc: utc,
            tickers: updatedTickers,
            portfolio: repriced.portfolio,
            positions: repriced.positions,
          });
        };
        sock.onclose = () => {
          directConnected = false;
          if (directPingTimer !== null) {
            window.clearInterval(directPingTimer);
            directPingTimer = null;
          }
          if (!directEverOpened) {
            directFailCount += 1;
            if (directFailCount >= 3 || closedByEffect) return;
          }
          if (!closedByEffect && !wsConnected && document.visibilityState === 'visible') {
            directReconnectTimer = window.setTimeout(startDirectExchangeWs, 4000);
          }
        };
      } catch {
        directFailCount += 1;
      }
    };

    const scheduleFullRefresh = (forceAuthoritative = false) => {
      if (wsSyncTimerRef.current !== null) {
        window.clearTimeout(wsSyncTimerRef.current);
      }
      wsSyncTimerRef.current = window.setTimeout(() => {
        wsSyncTimerRef.current = null;
        void fetchAllState({ forceAuthoritative });
      }, 220);
    };

    // Adaptive fallback polling (paused when PWA is backgrounded to preserve battery)
    const fastBootstrapTimer = window.setInterval(() => {
      if (!wsConnected && !closedByEffect && document.visibilityState === 'visible') {
        pollTickCount += 1;
        if (directConnected && pollTickCount % 2 !== 0) return;
        void fetchFastBootstrap();
      }
    }, 2500);

    let fullPollCycles = 0;
    const pollTimer = window.setInterval(() => {
      if (closedByEffect || document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      fullPollCycles += 1;
      const needsUrgentFullSync =
        !wsConnected ||
        !hasHydratedFullStateRef.current ||
        agentsRef.current.length === 0 ||
        syncTrackerRef.current.staleCacheRecoveryPending;
      if (needsUrgentFullSync || fullPollCycles % 3 === 0) {
        void fetchAllState();
      }
    }, 15_000);

    const connect = () => {
      if (closedByEffect) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        syncTrackerRef.current = {
          ...syncTrackerRef.current,
          staleCacheRecoveryPending: true,
        };
        reportDataSync({ transport: 'OFFLINE_CACHED' });
        return;
      }
      if (wsSupportedRef.current === false || (!everOpened && failedHandshakes >= 2)) {
        startDirectExchangeWs();
        return;
      }
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      try {
        ws = new WebSocket(buildAuthenticatedWsUrl(wsUrl));
        activeWsRef.current = ws;
        ws.onerror = () => {
          // handled on close
        };
        ws.onopen = () => {
          const authFrame = buildWsAuthFrame();
          if (authFrame && ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(authFrame);
            } catch {
              // ignore transient send error
            }
          }
          const isReconnectOrRecovery =
            everOpened ||
            syncTrackerRef.current.staleCacheRecoveryPending ||
            !hasHydratedFullStateRef.current ||
            agentsRef.current.length === 0;
          wsConnected = true;
          everOpened = true;
          failedHandshakes = 0;
          initializedFromWs = false;
          stopDirectExchangeWs();
          reportDataSync({ transport: 'WS_LIVE', syncedAtMs: Date.now() });
          if (isReconnectOrRecovery) {
            scheduleFullRefresh(syncTrackerRef.current.staleCacheRecoveryPending);
          }
        };
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.type === 'AUTH_ACK') {
              return;
            }
            if (msg.type === 'STATE_REVISION_SYNC') {
              const incomingRev = typeof msg.stateRevision === 'number' ? msg.stateRevision : null;
              const currentKnownRev = syncTrackerRef.current.lastKnownRevision ?? 0;
              if (incomingRev !== null && incomingRev > currentKnownRev) {
                scheduleFullRefresh(true);
              }
              return;
            }
            if (msg.type === 'PRICE_TICK_UPDATE') {
              const incomingRev =
                typeof msg.stateRevision === 'number' ? msg.stateRevision : null;
              const incomingEpoch =
                typeof msg.ledgerEpoch === 'string' ? msg.ledgerEpoch : null;
              const wasPendingRecovery = syncTrackerRef.current.staleCacheRecoveryPending;
              const reconciled = reconcileMarketPortfolioPositions({
                incomingTickers: Array.isArray(msg.tickers) ? (msg.tickers as MarketTicker[]) : undefined,
                incomingPortfolio: msg.portfolio ? (msg.portfolio as PortfolioSummary) : undefined,
                incomingPositions:
                  msg.portfolio && Array.isArray(msg.positions) ? (msg.positions as Position[]) : undefined,
                incomingRevision: incomingRev,
                incomingEpoch,
                incomingServerUtc: typeof msg.serverUtc === 'string' ? msg.serverUtc : null,
              });
              if (msg.pnlPoint) {
                setPnlHistory((prev) => appendPnlPoint(prev, msg.pnlPoint as PnlHistoryPoint));
              }
              if (typeof msg.liveFeedActive === 'boolean') {
                setLiveFeedActive(msg.liveFeedActive || hasAnyLiveTickerPrice(reconciled.tickers));
              }
              if (msg.serverUtc) setServerUtc(msg.serverUtc);
              reportDataSync({
                transport: 'WS_LIVE',
                syncedAtMs: Date.now(),
                dataFreshness: freshnessMetricsRef.current,
              });

              if (reconciled.tickers.length > 0 && reconciled.portfolio) {
                persistTelemetrySnapshotThrottled({
                  stateRevision: reconciled.tracker.lastKnownRevision,
                  ledgerEpoch: reconciled.tracker.lastKnownEpoch,
                  tradingMode: reconciled.portfolio.mode ?? 'PAPER',
                  serverUtc: msg.serverUtc ?? '',
                  tickers: reconciled.tickers,
                  portfolio: reconciled.portfolio,
                  positions: reconciled.positions,
                  force: reconciled.epochChanged || wasPendingRecovery,
                });
              }

              const nextPosCount = reconciled.positions.length;
              const nextRevision = incomingRev ?? prevStateRevision;
              const pnlPt = msg.pnlPoint as PnlHistoryPoint | null | undefined;
              const eventTag = pnlPt?.eventTag;
              const eventTs = pnlPt?.timestampMs ?? 0;
              const isTradeEvent =
                Boolean(eventTag && ['ORDER_FILLED', 'AUTO_SL_TP', 'POSITION_CLOSED', 'EMERGENCY_STOP'].includes(eventTag)) &&
                eventTs !== prevEventTs;

              const needFullSync = shouldTriggerFullHydration({
                hasHydratedFullState: hasHydratedFullStateRef.current,
                agentCount: agentsRef.current.length,
                epochChanged: reconciled.epochChanged,
                staleCacheRecoveryPending: reconciled.tracker.staleCacheRecoveryPending,
                incomingRevision: nextRevision,
                previousRevision: prevStateRevision,
              });

              if (!initializedFromWs) {
                initializedFromWs = true;
                prevPosCount = nextPosCount;
                prevEventTs = eventTs;
                prevStateRevision = nextRevision;
                if (needFullSync) {
                  scheduleFullRefresh(true);
                }
              } else if (needFullSync || nextPosCount !== prevPosCount || isTradeEvent) {
                prevPosCount = nextPosCount;
                prevEventTs = eventTs;
                prevStateRevision = nextRevision;
                scheduleFullRefresh(
                  wasPendingRecovery ||
                    reconciled.epochChanged ||
                    isTradeEvent ||
                    nextPosCount !== prevPosCount ||
                    needFullSync,
                );
              }
              return;
            }
            if (msg.type === 'WHALE_TRANSFER_ALERT') {
              if (msg.whaleTransferFeed) {
                setWhaleTransferFeed(msg.whaleTransferFeed as WhaleTransferFeedSnapshot);
              }
              if (Array.isArray(msg.newAlerts) && msg.newAlerts.length > 0) {
                const incoming = msg.newAlerts as SmartWhaleTransferAlert[];
                setLiveWhaleAlerts((prev) => {
                  const seen = new Set(incoming.map((a) => a.id));
                  return [...incoming, ...prev.filter((a) => !seen.has(a.id))].slice(0, 40);
                });
                const urgent = incoming.find((a) => a.severity === 'CRITICAL' || a.severity === 'HIGH') ?? incoming[0];
                if (urgent) {
                  setActiveWhaleToast(urgent);
                  if (
                    (urgent.severity === 'CRITICAL' || urgent.severity === 'HIGH') &&
                    webPushEnabledRef.current &&
                    typeof Notification !== 'undefined' &&
                    Notification.permission === 'granted'
                  ) {
                    const notifTitle = `OMNISENT Whale Alert · ${urgent.asset} (${urgent.venue ?? urgent.chain})`;
                    const notifBody = urgent.headline || `${urgent.direction}: $${Math.round(urgent.amountUsd).toLocaleString('en-US')}`;
                    if ('serviceWorker' in navigator) {
                      navigator.serviceWorker.ready
                        .then((reg) =>
                          reg.showNotification(notifTitle, {
                            body: notifBody,
                            tag: urgent.id,
                            icon: '/pwa-192x192.png',
                          }),
                        )
                        .catch(() => {
                          try {
                            new Notification(notifTitle, { body: notifBody, tag: urgent.id });
                          } catch {
                            // ignore notification fallback errors
                          }
                        });
                    } else {
                      try {
                        new Notification(notifTitle, { body: notifBody, tag: urgent.id });
                      } catch {
                        // ignore
                      }
                    }
                  }
                }
              }
              return;
            }
            if (msg.type === 'TELEMETRY_UPDATE') {
              if (msg.whaleTransferFeed) {
                setWhaleTransferFeed(msg.whaleTransferFeed as WhaleTransferFeedSnapshot);
              }
              const incomingRev =
                typeof msg.stateRevision === 'number' ? msg.stateRevision : null;
              const incomingEpoch =
                typeof msg.ledgerEpoch === 'string' ? msg.ledgerEpoch : null;
              const wasPendingRecovery = syncTrackerRef.current.staleCacheRecoveryPending;
              const reconciled = reconcileMarketPortfolioPositions({
                incomingTickers: Array.isArray(msg.tickers) ? (msg.tickers as MarketTicker[]) : undefined,
                incomingPortfolio: msg.portfolio ? (msg.portfolio as PortfolioSummary) : undefined,
                incomingPositions:
                  msg.portfolio && Array.isArray(msg.positions) ? (msg.positions as Position[]) : undefined,
                incomingRevision: incomingRev,
                incomingEpoch,
                incomingServerUtc: typeof msg.serverUtc === 'string' ? msg.serverUtc : null,
              });
              if (msg.pnlPoint) {
                setPnlHistory((prev) => appendPnlPoint(prev, msg.pnlPoint as PnlHistoryPoint));
              }
              if (msg.correlationGuard) {
                setCorrelationGuard(msg.correlationGuard as PortfolioCorrelationGuard);
              }
              if (msg.tradingMode && reconciled.acceptedStructuralState) {
                setTradingMode(msg.tradingMode);
              }
              if (typeof msg.liveFeedActive === 'boolean') {
                setLiveFeedActive(msg.liveFeedActive || hasAnyLiveTickerPrice(reconciled.tickers));
              }
              if (msg.autoExecutionStatus && reconciled.acceptedStructuralState) {
                const autoData = msg.autoExecutionStatus as AutoExecutionEngineStatus;
                autoExecutionStatusRef.current = autoData;
                setAutoExecutionStatus(autoData);
              }
              if (msg.serverUtc) setServerUtc(msg.serverUtc);
              reportDataSync({
                transport: 'WS_LIVE',
                syncedAtMs: Date.now(),
                dataFreshness: freshnessMetricsRef.current,
              });

              if (reconciled.tickers.length > 0 && reconciled.portfolio) {
                persistTelemetrySnapshotThrottled({
                  stateRevision: reconciled.tracker.lastKnownRevision,
                  ledgerEpoch: reconciled.tracker.lastKnownEpoch,
                  tradingMode: String(msg.tradingMode ?? reconciled.portfolio.mode ?? 'PAPER'),
                  serverUtc: msg.serverUtc ?? '',
                  tickers: reconciled.tickers,
                  portfolio: reconciled.portfolio,
                  positions: reconciled.positions,
                  force: reconciled.epochChanged || wasPendingRecovery,
                });
              }

              const nextPosCount = reconciled.positions.length;
              const nextAutoCount =
                typeof msg.autoExecutionStatus?.autoTradesTotalCount === 'number'
                  ? msg.autoExecutionStatus.autoTradesTotalCount
                  : prevAutoTradesCount;
              const nextMode = (msg.tradingMode as TradingMode | undefined) ?? prevTradingMode;
              const pnlPt = msg.pnlPoint as PnlHistoryPoint | null | undefined;
              const eventTag = pnlPt?.eventTag;
              const eventTs = pnlPt?.timestampMs ?? 0;
              const isTradeEvent =
                Boolean(eventTag && ['ORDER_FILLED', 'AUTO_SL_TP', 'POSITION_CLOSED', 'EMERGENCY_STOP'].includes(eventTag)) &&
                eventTs !== prevEventTs;

              const nextRevision = incomingRev ?? prevStateRevision;
              const needFullSync = shouldTriggerFullHydration({
                hasHydratedFullState: hasHydratedFullStateRef.current,
                agentCount: agentsRef.current.length,
                epochChanged: reconciled.epochChanged,
                staleCacheRecoveryPending: reconciled.tracker.staleCacheRecoveryPending,
                incomingRevision: nextRevision,
                previousRevision: prevStateRevision,
              });

              if (!initializedFromWs) {
                initializedFromWs = true;
                prevPosCount = nextPosCount;
                prevAutoTradesCount = nextAutoCount;
                prevTradingMode = nextMode;
                prevEventTs = eventTs;
                prevStateRevision = nextRevision;
                if (needFullSync) {
                  scheduleFullRefresh(true);
                }
              } else if (
                needFullSync ||
                nextPosCount !== prevPosCount ||
                nextAutoCount !== prevAutoTradesCount ||
                (nextMode && nextMode !== prevTradingMode) ||
                isTradeEvent
              ) {
                prevPosCount = nextPosCount;
                prevAutoTradesCount = nextAutoCount;
                prevTradingMode = nextMode;
                prevEventTs = eventTs;
                prevStateRevision = nextRevision;
                scheduleFullRefresh(true);
              }
            }
          } catch {
            // ignore malformed frame
          }
        };
        ws.onclose = () => {
          wsConnected = false;
          if (!everOpened) {
            failedHandshakes += 1;
          }
          if (!closedByEffect && (everOpened || failedHandshakes < 2) && wsSupportedRef.current !== false) {
            reconnectTimer = window.setTimeout(connect, 3500);
          } else if (!closedByEffect) {
            startDirectExchangeWs();
          }
        };
      } catch {
        wsConnected = false;
        startDirectExchangeWs();
      }
    };

    void fetchFastBootstrap().then((boot) => {
      if (closedByEffect) return;
      if (boot?.wsSupported === false) {
        startDirectExchangeWs();
      } else {
        connect();
      }
    });

    // Immediate PWA Resume / Network Recovery Synchronization
    let lastResumeSyncMs = 0;
    const handleResumeSync = () => {
      if (closedByEffect) return;
      if (document.visibilityState === 'hidden') {
        stopDirectExchangeWs();
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        syncTrackerRef.current = {
          ...syncTrackerRef.current,
          staleCacheRecoveryPending: true,
        };
        reportDataSync({ transport: 'OFFLINE_CACHED' });
        return;
      }
      const now = Date.now();
      if (now - lastResumeSyncMs < 1500) return;
      lastResumeSyncMs = now;
      if (syncTrackerRef.current.staleCacheRecoveryPending || !hasHydratedFullStateRef.current) {
        void fetchAllState({ forceAuthoritative: true });
      } else {
        void fetchFastBootstrap();
      }
      if (!wsConnected) {
        if (wsSupportedRef.current !== false && (everOpened || failedHandshakes < 2)) {
          connect();
        } else {
          startDirectExchangeWs();
        }
      }
    };

    const handleOnlineRecovery = () => {
      failedHandshakes = 0;
      directFailCount = 0;
      fullRetryAttemptRef.current = 0;
      if (fullRetryTimerRef.current !== null) {
        window.clearTimeout(fullRetryTimerRef.current);
        fullRetryTimerRef.current = null;
      }
      syncTrackerRef.current = {
        ...syncTrackerRef.current,
        staleCacheRecoveryPending: true,
      };
      void fetchAllState({ forceAuthoritative: true });
      void refreshAuthStatus();
      if (!wsConnected) {
        if (wsSupportedRef.current === false) {
          startDirectExchangeWs();
        } else {
          connect();
        }
      }
    };

    const handleOffline = () => {
      wsConnected = false;
      if (offlineStartedAtMsRef.current === null) {
        offlineStartedAtMsRef.current = Date.now();
      }
      syncTrackerRef.current = {
        ...syncTrackerRef.current,
        staleCacheRecoveryPending: true,
      };
      if (inFlightFullAbortRef.current) {
        try {
          inFlightFullAbortRef.current.abort();
        } catch {
          // ignore
        }
        inFlightFullAbortRef.current = null;
      }
      stopDirectExchangeWs();
      const nextOfflineFreshness = markDataFreshnessOffline(
        freshnessMetricsRef.current,
        Date.now(),
        initialCachedTsMsRef.current,
      );
      freshnessMetricsRef.current = nextOfflineFreshness;
      setDataFreshness(nextOfflineFreshness);
      reportDataSync({
        transport: 'OFFLINE_CACHED',
        dataFreshness: nextOfflineFreshness,
      });
    };

    document.addEventListener('visibilitychange', handleResumeSync);
    window.addEventListener('focus', handleResumeSync);
    window.addEventListener('pageshow', handleResumeSync);
    window.addEventListener('online', handleOnlineRecovery);
    window.addEventListener('offline', handleOffline);

    return () => {
      closedByEffect = true;
      window.clearInterval(pollTimer);
      window.clearInterval(fastBootstrapTimer);
      document.removeEventListener('visibilitychange', handleResumeSync);
      window.removeEventListener('focus', handleResumeSync);
      window.removeEventListener('pageshow', handleResumeSync);
      window.removeEventListener('online', handleOnlineRecovery);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (wsSyncTimerRef.current !== null) {
        window.clearTimeout(wsSyncTimerRef.current);
      }
      if (fullRetryTimerRef.current !== null) {
        window.clearTimeout(fullRetryTimerRef.current);
        fullRetryTimerRef.current = null;
      }
      if (inFlightFullAbortRef.current) {
        try {
          inFlightFullAbortRef.current.abort();
        } catch {
          // ignore
        }
        inFlightFullAbortRef.current = null;
      }
      stopDirectExchangeWs();
      safelyCloseSocket(ws);
    };
  }, [
    fetchAllState,
    fetchFastBootstrap,
    persistTelemetrySnapshotThrottled,
    reconcileMarketPortfolioPositions,
    refreshAuthStatus,
    refreshWhaleTransfers,
    reportDataSync,
  ]);

  // Fetch Order Book for exact selected (symbol, marketType, exchange)
  useEffect(() => {
    let cancelled = false;
    const loadOb = () => {
      const params = new URLSearchParams({
        symbol: selectedSymbol,
        marketType: selectedMarketType,
      });
      if (selectedExchange) params.set('exchange', selectedExchange);
      apiFetch(`/api/market/orderbook?${params.toString()}`)
        .then((r) => r.json())
        .then((d) => {
          if (!cancelled && d.bids) setOrderBook(d);
        })
        .catch(() => {});
    };
    loadOb();
    const id = setInterval(loadOb, 3500);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [selectedSymbol, selectedMarketType, selectedExchange]);

  const rawSelectedTicker = findMatchingTicker(tickers, {
    symbol: selectedSymbol,
    marketType: selectedMarketType,
    exchange: selectedExchange,
  });
  const selectedTicker =
    rawSelectedTicker && rawSelectedTicker.lastPrice > 0
      ? rawSelectedTicker
      : pickBestBenchmarkTicker(tickers, selectedSymbol, selectedMarketType) ??
        rawSelectedTicker ??
        null;
  const selectedSignal = findMatchingSignal(signals, selectedTicker);

  const handleSelectSymbol = (
    symbol: string,
    marketType: MarketType,
    exchange?: string,
  ) => {
    const symUpper = symbol.trim().toUpperCase();
    const exUpper = (exchange ?? '').trim().toUpperCase();
    const exactMatch =
      tickers.find(
        (t) =>
          t.symbol.toUpperCase() === symUpper &&
          t.marketType === marketType &&
          (!exUpper || t.exchange.toUpperCase() === exUpper),
      ) ??
      (!exUpper
        ? tickers.find((t) => t.symbol.toUpperCase() === symUpper && t.marketType === marketType)
        : undefined);

    if (!exactMatch) {
      const nextEx = exchange ?? '';
      setSelectedSymbol(symbol);
      setSelectedMarketType(marketType);
      setSelectedExchange(nextEx);
      selectedPairRef.current = { symbol, marketType, exchange: nextEx };
      void handleSelectRemotePair(symbol, marketType, nextEx).catch((err) => {
        setActionError(
          err instanceof Error ? err.message : `Không thể kích hoạt cặp ${symbol}.`,
        );
      });
      return;
    }

    const nextSym = exactMatch.symbol;
    const nextMkt = exactMatch.marketType;
    const nextEx = exactMatch.exchange;
    setSelectedSymbol(nextSym);
    setSelectedMarketType(nextMkt);
    setSelectedExchange(nextEx);
    selectedPairRef.current = { symbol: nextSym, marketType: nextMkt, exchange: nextEx };
    persistTelemetrySnapshotThrottled({
      stateRevision: syncTrackerRef.current.lastKnownRevision,
      ledgerEpoch: syncTrackerRef.current.lastKnownEpoch,
      tradingMode,
      serverUtc,
      tickers: tickersRef.current,
      portfolio: portfolioRef.current,
      positions: positionsRef.current,
      force: true,
    });
  };

  const handleSelectRemotePair = async (
    symbol: string,
    marketType: MarketType,
    exchange: string,
    options?: { runAi?: boolean },
  ) => {
    const res = await apiFetch('/api/market/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol, marketType, exchange }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        typeof data?.error === 'string' && data.error.trim()
          ? data.error.trim()
          : 'Failed to activate remote market pair',
      );
    }
    const chosenSym = data.ticker?.symbol ?? symbol;
    const chosenMkt = (data.ticker?.marketType ?? marketType) as MarketType;
    const chosenEx = (data.ticker?.exchange ?? exchange ?? '') as string;
    setSelectedSymbol(chosenSym);
    setSelectedMarketType(chosenMkt);
    setSelectedExchange(chosenEx);
    selectedPairRef.current = { symbol: chosenSym, marketType: chosenMkt, exchange: chosenEx };
    if (Array.isArray(data.tickers)) {
      const reconciled = reconcileMarketPortfolioPositions({
        incomingTickers: data.tickers as MarketTicker[],
      });
      persistTelemetrySnapshotThrottled({
        stateRevision: reconciled.tracker.lastKnownRevision,
        ledgerEpoch: reconciled.tracker.lastKnownEpoch,
        tradingMode,
        serverUtc: data.serverUtc ?? serverUtc,
        tickers: reconciled.tickers,
        portfolio: reconciled.portfolio,
        positions: reconciled.positions,
        force: true,
      });
    }
    if (options?.runAi) {
      await handleSmartRun('ANALYZE_SINGLE', chosenSym, chosenMkt, chosenEx);
    }
  };

  const extractActionErrorMessage = (
    res: Response,
    data: Record<string, unknown>,
    fallback: string,
  ): string => {
    const serverMsg = typeof data?.error === 'string' ? data.error.trim() : '';
    if (serverMsg) return serverMsg;
    if (res.status === 401) {
      return `${fallback} (HTTP 401)`;
    }
    if (res.status >= 500) {
      return `${fallback} (HTTP ${res.status})`;
    }
    return `${fallback} (HTTP ${res.status})`;
  };

  const formatNetworkErrorMessage = (err: unknown, fallback: string): string => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return `${fallback} (Offline)`;
    }
    if (err instanceof Error && err.message && !/failed to fetch/i.test(err.message)) {
      return `${fallback} (${err.message})`;
    }
    return fallback;
  };

  const handleSmartRun = async (
    overrideMode?: SmartRunMode | 'ANALYZE_SINGLE',
    overrideSymbol?: string,
    overrideMarket?: MarketType,
    overrideExchange?: string,
  ) => {
    const activeMode = overrideMode ?? smartRunMode;
    setPipelineLoading(true);
    setActionError(null);
    setRunStage(1);
    const t2 = window.setTimeout(() => setRunStage(2), 180);
    const t3 = window.setTimeout(() => setRunStage(3), 420);
    try {
      const res = await apiFetch('/api/run/smart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: activeMode,
          symbol: overrideSymbol ?? selectedSymbol,
          marketType: overrideMarket ?? selectedMarketType,
          exchange: overrideExchange ?? (selectedTicker?.exchange || selectedExchange),
          includeGemini: includeGeminiOnRun,
          locale,
        }),
      });
      setRunStage(4);
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (res.ok) {
        if (data.chosenSymbol && data.chosenMarketType) {
          setSelectedSymbol(data.chosenSymbol);
          setSelectedMarketType(data.chosenMarketType);
          if (data.chosenExchange) {
            setSelectedExchange(data.chosenExchange);
          }
        }
        if (Array.isArray(data.opportunities)) {
          setSmartOpportunities(data.opportunities);
        }
        if (data.fullScan) {
          setFullMarketScan(data.fullScan as FullMarketScanResponse);
        }
        if (data.signal) {
          setLastRunSummary({
            chosenSymbol: data.chosenSymbol,
            chosenExchange: data.chosenExchange ?? data.signal.exchange,
            direction: data.signal.direction,
            state: data.signal.state,
            confidenceScore: data.signal.confidenceScore,
            scanCandidatesCount: data.scanCandidatesCount ?? 1,
            autoExecuted: Boolean(data.autoExecuted),
            executionMessage: data.executionMessage ?? '',
            timestampUtc: new Date().toISOString(),
          });
        }
        if (data.portfolio || Array.isArray(data.positions)) {
          reconcileMarketPortfolioPositions({
            incomingPortfolio: data.portfolio as PortfolioSummary | undefined,
            incomingPositions: Array.isArray(data.positions) ? (data.positions as Position[]) : undefined,
            incomingRevision: typeof data.stateRevision === 'number' ? data.stateRevision : null,
            incomingEpoch: typeof data.ledgerEpoch === 'string' ? data.ledgerEpoch : null,
            forceAuthoritative: true,
          });
        }
        await fetchAllState({ forceAuthoritative: true });
        broadcastSyncEvent('DATA_MUTATED');
      } else {
        setActionError(extractActionErrorMessage(res, data, t('app.error.actionFailed')));
      }
    } catch (err) {
      setActionError(formatNetworkErrorMessage(err, t('app.error.actionFailed')));
    } finally {
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      setPipelineLoading(false);
      window.setTimeout(() => setRunStage(0), 600);
    }
  };

  const handleRunPipeline = async (
    symbol: string,
    marketType: MarketType,
    exchange?: string,
  ) => {
    await handleSmartRun('ANALYZE_SINGLE', symbol, marketType, exchange);
  };

  const handleResetSession = async () => {
    setActionError(null);
    try {
      const res = await apiFetch('/api/session/reset', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (res.ok) {
        setLastRunSummary(null);
        setSmartOpportunities([]);
        setFullMarketScan(null);
        if (data.portfolio || Array.isArray(data.positions)) {
          reconcileMarketPortfolioPositions({
            incomingPortfolio: data.portfolio as PortfolioSummary | undefined,
            incomingPositions: Array.isArray(data.positions) ? (data.positions as Position[]) : undefined,
            incomingRevision: typeof data.stateRevision === 'number' ? data.stateRevision : null,
            incomingEpoch: typeof data.ledgerEpoch === 'string' ? data.ledgerEpoch : null,
            forceAuthoritative: true,
          });
        }
        await fetchAllState({ forceAuthoritative: true });
        broadcastSyncEvent('DATA_MUTATED');
      } else {
        setActionError(extractActionErrorMessage(res, data, t('app.error.actionFailed')));
      }
    } catch (err) {
      setActionError(formatNetworkErrorMessage(err, t('app.error.actionFailed')));
    }
  };

  const handleAgentAction = async (
    agentId: string,
    action: 'START' | 'STOP' | 'RESTART' | 'ENABLE' | 'DISABLE',
  ) => {
    setActionError(null);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!res.ok) {
        setActionError(extractActionErrorMessage(res, data, t('app.error.actionFailed')));
        return;
      }
      await fetchAllState({ forceAuthoritative: true });
      broadcastSyncEvent('DATA_MUTATED');
    } catch (err) {
      setActionError(formatNetworkErrorMessage(err, t('app.error.actionFailed')));
    }
  };

  const handleClosePosition = async (id: string): Promise<ClosePositionResponse> => {
    setActionError(null);
    try {
      const res = await apiFetch(`/api/positions/${encodeURIComponent(id)}/close`, { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!res.ok) {
        const errMsg = extractActionErrorMessage(res, data, t('app.error.actionFailed'));
        const alreadyClosed = Boolean(data.alreadyClosed || res.status === 404 || res.status === 409);
        if (data.portfolio || Array.isArray(data.positions)) {
          reconcileMarketPortfolioPositions({
            incomingPortfolio: data.portfolio as PortfolioSummary | undefined,
            incomingPositions: Array.isArray(data.positions) ? (data.positions as Position[]) : undefined,
            incomingRevision: typeof data.stateRevision === 'number' ? data.stateRevision : null,
            incomingEpoch: typeof data.ledgerEpoch === 'string' ? data.ledgerEpoch : null,
            forceAuthoritative: true,
          });
        }
        if (alreadyClosed) {
          await fetchAllState({ forceAuthoritative: true });
          broadcastSyncEvent('DATA_MUTATED');
        } else {
          setActionError(errMsg);
        }
        return { ok: false, alreadyClosed, error: errMsg };
      }
      reconcileMarketPortfolioPositions({
        incomingPortfolio: data.portfolio as PortfolioSummary | undefined,
        incomingPositions: Array.isArray(data.positions) ? (data.positions as Position[]) : undefined,
        incomingRevision: typeof data.stateRevision === 'number' ? data.stateRevision : null,
        incomingEpoch: typeof data.ledgerEpoch === 'string' ? data.ledgerEpoch : null,
        forceAuthoritative: true,
      });
      if (data.pnlPoint) {
        setPnlHistory((prev) => appendPnlPoint(prev, data.pnlPoint as PnlHistoryPoint));
      }
      await fetchAllState({ forceAuthoritative: true });
      broadcastSyncEvent('DATA_MUTATED');
      return {
        ok: true,
        closedNetPnlUsd: data.closedNetPnlUsd,
        receipt: data.receipt,
      };
    } catch (err) {
      const errMsg = formatNetworkErrorMessage(err, t('app.error.actionFailed'));
      setActionError(errMsg);
      return { ok: false, error: errMsg };
    }
  };

  const handleUpdatePositionSlTp = async (
    id: string,
    stopLoss: number,
    takeProfit: number,
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch(`/api/positions/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stopLoss, takeProfit }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!res.ok) {
        return { ok: false, error: extractActionErrorMessage(res, data, t('app.error.updateSlTpFailed')) };
      }
      if (data.portfolio || Array.isArray(data.positions)) {
        reconcileMarketPortfolioPositions({
          incomingPortfolio: data.portfolio as PortfolioSummary | undefined,
          incomingPositions: Array.isArray(data.positions) ? (data.positions as Position[]) : undefined,
          incomingRevision: typeof data.stateRevision === 'number' ? data.stateRevision : null,
          incomingEpoch: typeof data.ledgerEpoch === 'string' ? data.ledgerEpoch : null,
          forceAuthoritative: true,
        });
      }
      await fetchAllState({ forceAuthoritative: true });
      broadcastSyncEvent('DATA_MUTATED');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: formatNetworkErrorMessage(err, t('app.error.updateSlTpNetwork')) };
    }
  };

  const handleSaveRiskConfig = async (cfg: RiskConfig): Promise<boolean> => {
    setActionError(null);
    try {
      const res = await apiFetch('/api/risk/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!res.ok) {
        setActionError(extractActionErrorMessage(res, data, t('app.error.actionFailed')));
        return false;
      }
      if (data.autoExecutionStatus) {
        setAutoExecutionStatus(data.autoExecutionStatus as AutoExecutionEngineStatus);
      }
      await fetchAllState({ forceAuthoritative: true });
      broadcastSyncEvent('DATA_MUTATED');
      return true;
    } catch (err) {
      setActionError(formatNetworkErrorMessage(err, t('app.error.actionFailed')));
      return false;
    }
  };

  const handleChangeMode = async (
    mode: TradingMode,
    unlockGovernance?: { confirmEmergencyReset: boolean; unlockReason: string },
  ) => {
    if (tradingMode === 'EMERGENCY_STOP' && mode !== 'EMERGENCY_STOP' && !unlockGovernance) {
      setPendingUnlockMode(mode);
      setUnlockReasonInput('');
      setUnlockErrorMsg(null);
      setEmergencyConfirmOpen(true);
      return;
    }
    setActionError(null);
    try {
      const payload = unlockGovernance
        ? {
            mode,
            confirmEmergencyReset: unlockGovernance.confirmEmergencyReset,
            unlockReason: unlockGovernance.unlockReason,
          }
        : { mode };
      const res = await apiFetch('/api/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!res.ok) {
        if (data?.code === 'EMERGENCY_UNLOCK_GOVERNANCE_REQUIRED') {
          setPendingUnlockMode(mode);
          setUnlockErrorMsg(data.error || t('app.emergency.unlockReasonMinErr'));
          setEmergencyConfirmOpen(true);
          return;
        }
        setActionError(extractActionErrorMessage(res, data, t('app.error.actionFailed')));
        return;
      }
      setEmergencyConfirmOpen(false);
      setUnlockReasonInput('');
      setUnlockErrorMsg(null);
      await fetchAllState({ forceAuthoritative: true });
      broadcastSyncEvent('DATA_MUTATED');
    } catch (err) {
      setActionError(formatNetworkErrorMessage(err, t('app.error.actionFailed')));
    }
  };

  const handleEmergencyStop = async () => {
    setActionError(null);
    try {
      const res = await apiFetch('/api/emergency-stop', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!res.ok) {
        setActionError(extractActionErrorMessage(res, data, t('app.error.actionFailed')));
        return;
      }
      setEmergencyConfirmOpen(false);
      await fetchAllState({ forceAuthoritative: true });
      broadcastSyncEvent('DATA_MUTATED');
    } catch (err) {
      setActionError(formatNetworkErrorMessage(err, t('app.error.actionFailed')));
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErrorMsg(null);
    const cleanSecret = authSecretInput.trim();
    if (!cleanSecret) {
      setAuthErrorMsg(t('app.auth.secretPlaceholder'));
      return;
    }
    const isClaimFlow = Boolean(authStatus && !authStatus.authEnforced && !authStatus.hasClaimedCredential);
    setAuthSubmitting(true);
    try {
      const endpoint = isClaimFlow ? '/api/auth/claim' : '/api/auth/login';
      const bodyPayload = isClaimFlow
        ? { actor: authActorInput.trim() || 'SYSTEM_OPERATOR', passphrase: cleanSecret }
        : { token: cleanSecret, passphrase: cleanSecret };
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!res.ok || !data.token) {
        setAuthErrorMsg(extractActionErrorMessage(res, data, t('app.error.actionFailed')));
        return;
      }
      setAuthSession({
        token: String(data.token),
        actor: typeof data.actor === 'string' ? data.actor : null,
        role: typeof data.role === 'string' ? data.role : null,
        expiresAtUtc: typeof data.expiresAtUtc === 'string' ? data.expiresAtUtc : null,
      });
      setAuthSecretInput('');
      setAuthModalOpen(false);
      await fetchAllState({ forceAuthoritative: true });
    } catch (err) {
      setAuthErrorMsg(formatNetworkErrorMessage(err, t('app.error.actionFailed')));
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAuthLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network failures on logout
    }
    clearAuthSession();
    await refreshAuthStatus();
  };

  const handleUpdateAutoConfig = async (
    partial: Partial<AutoExecutionConfig>,
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/auto-trade/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || t('auto.err.updateFailed') };
      }
      setAutoExecutionStatus(data as AutoExecutionEngineStatus);
      if (data.tradingMode) {
        setTradingMode(data.tradingMode as TradingMode);
      }
      await fetchAllState({ forceAuthoritative: true });
      broadcastSyncEvent('DATA_MUTATED');
      return { ok: true };
    } catch {
      return { ok: false, error: t('auto.err.updateFailed') };
    }
  };

  const handleRunAutoCycle = async (): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/auto-trade/cycle', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || t('auto.err.actionFailed') };
      }
      if (data.status) setAutoExecutionStatus(data.status as AutoExecutionEngineStatus);
      if (data.portfolio || Array.isArray(data.positions)) {
        reconcileMarketPortfolioPositions({
          incomingPortfolio: data.portfolio as PortfolioSummary | undefined,
          incomingPositions: Array.isArray(data.positions) ? (data.positions as Position[]) : undefined,
          incomingRevision: typeof data.stateRevision === 'number' ? data.stateRevision : null,
          incomingEpoch: typeof data.ledgerEpoch === 'string' ? data.ledgerEpoch : null,
          forceAuthoritative: true,
        });
      }
      await fetchAllState({ forceAuthoritative: true });
      broadcastSyncEvent('DATA_MUTATED');
      return { ok: true };
    } catch {
      return { ok: false, error: t('auto.err.actionFailed') };
    }
  };

  const handleApproveAutoProposal = async (
    id: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch(`/api/auto-trade/proposals/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.portfolio || Array.isArray(data.positions)) {
          reconcileMarketPortfolioPositions({
            incomingPortfolio: data.portfolio as PortfolioSummary | undefined,
            incomingPositions: Array.isArray(data.positions) ? (data.positions as Position[]) : undefined,
            incomingRevision: typeof data.stateRevision === 'number' ? data.stateRevision : null,
            incomingEpoch: typeof data.ledgerEpoch === 'string' ? data.ledgerEpoch : null,
            forceAuthoritative: true,
          });
        }
        return { ok: false, error: data.error || t('auto.err.actionFailed') };
      }
      if (data.status) setAutoExecutionStatus(data.status as AutoExecutionEngineStatus);
      if (data.portfolio || Array.isArray(data.positions)) {
        reconcileMarketPortfolioPositions({
          incomingPortfolio: data.portfolio as PortfolioSummary | undefined,
          incomingPositions: Array.isArray(data.positions) ? (data.positions as Position[]) : undefined,
          incomingRevision: typeof data.stateRevision === 'number' ? data.stateRevision : null,
          incomingEpoch: typeof data.ledgerEpoch === 'string' ? data.ledgerEpoch : null,
          forceAuthoritative: true,
        });
      }
      await fetchAllState({ forceAuthoritative: true });
      broadcastSyncEvent('DATA_MUTATED');
      return { ok: true };
    } catch {
      return { ok: false, error: t('auto.err.actionFailed') };
    }
  };

  const handleRejectAutoProposal = async (
    id: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch(`/api/auto-trade/proposals/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || t('auto.err.actionFailed') };
      }
      if (data.status) setAutoExecutionStatus(data.status as AutoExecutionEngineStatus);
      await fetchAllState({ forceAuthoritative: true });
      broadcastSyncEvent('DATA_MUTATED');
      return { ok: true };
    } catch {
      return { ok: false, error: t('auto.err.actionFailed') };
    }
  };

  return (
    <div className="om-grid-backdrop min-h-screen bg-[#070B12] text-slate-100">
      {/* Top Bar Contract: [Brand] — [5 single-line nav links] — [1 Primary CTA] */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070B12]/96 pt-safe">
        <div className="mx-auto flex h-12 max-w-[1440px] items-center justify-between gap-1.5 px-2.5 sm:h-14 sm:gap-4 sm:px-6 lg:gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('command')}
            className="font-display text-[13px] font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0 sm:text-lg"
          >
            OMNISENT AI
          </button>

          {/* Zone 2: 5 Concise single-line nav links (Desktop) */}
          <nav
            aria-label={t('app.nav.mainAria')}
            className="hidden items-center gap-6 text-sm font-medium text-slate-400 lg:flex"
          >
            {navItems.slice(0, 5).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-100 ${
                  activeTab === item.id
                    ? 'text-cyan-400 underline decoration-cyan-400/70 underline-offset-8'
                    : ''
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Next Execution Countdown, Smart Run Command Control & Emergency Stop */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <NextExecutionCountdown
              autoExecutionStatus={autoExecutionStatus}
              tradingMode={tradingMode}
              onInspectQueue={() => setActiveTab('portfolio')}
            />
            <SmartRunControl
              tickers={tickers}
              tradingMode={tradingMode}
              runMode={smartRunMode}
              includeGemini={includeGeminiOnRun}
              running={pipelineLoading}
              runStage={runStage}
              lastSummary={lastRunSummary}
              onChangeRunMode={setSmartRunMode}
              onToggleGemini={setIncludeGeminiOnRun}
              onExecuteRun={(mode) => handleSmartRun(mode)}
              onResetSession={handleResetSession}
              autoExecutionStatus={autoExecutionStatus}
              openPositionsCount={positions.length}
              onUpdateAutoConfig={handleUpdateAutoConfig}
              onRunAutoCycle={handleRunAutoCycle}
              onApproveAutoProposal={handleApproveAutoProposal}
              onRejectAutoProposal={handleRejectAutoProposal}
              onOpenAutoConfig={() => setActiveTab('portfolio')}
            />
            <button
              type="button"
              onClick={() => setEmergencyConfirmOpen(true)}
              aria-label={
                tradingMode === 'EMERGENCY_STOP'
                  ? t('app.emergency.ariaStopped')
                  : t('app.emergencyStop')
              }
              className={`flex min-h-[36px] sm:min-h-[38px] items-center gap-1 sm:gap-1.5 rounded-lg px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                tradingMode === 'EMERGENCY_STOP'
                  ? 'bg-rose-600 text-white'
                  : 'border border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
              }`}
            >
              <OctagonAlert className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">
                {tradingMode === 'EMERGENCY_STOP'
                  ? t('app.emergency.stoppedLabel')
                  : t('app.emergencyStop')}
              </span>
              <span className="sm:hidden">
                {tradingMode === 'EMERGENCY_STOP'
                  ? t('app.emergency.stoppedLabel')
                  : t('app.emergency.stopShort')}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Layout: Desktop Left Sidebar + Content Viewport */}
      <div className="mx-auto flex max-w-[1440px] gap-6 px-3.5 pt-5 pb-24 sm:px-6 lg:pb-10">
        {/* Desktop Sidebar */}
        <aside
          aria-label={t('app.nav.sidebarAria')}
          className="hidden w-60 shrink-0 flex-col lg:flex"
        >
          {/* Global Command Search Launcher (Cmd/Ctrl+K) */}
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            aria-label={t('app.sidebar.quickSearchAria')}
            data-testid="sidebar-quick-search-btn"
            className="mb-4 flex min-h-[38px] items-center justify-between gap-2 rounded-lg border border-slate-800/90 bg-[#0B111C] px-3 text-xs text-slate-400 transition-colors hover:border-cyan-500/40 hover:text-slate-200"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
              <span className="truncate">{t('app.sidebar.quickSearchBtn')}</span>
            </span>
            <kbd className="rounded border border-slate-700/80 bg-[#070B12] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
              ⌘K
            </kbd>
          </button>

          {/* Trading Workspace Links */}
          <div className="space-y-1">
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {t('app.sidebar.sectionTrading')}
            </p>
            {navItems.slice(0, 5).map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex min-h-[40px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
                    active
                      ? 'bg-cyan-500/12 text-cyan-300 border border-cyan-500/30'
                      : 'text-slate-400 hover:bg-slate-900/80 hover:text-slate-100 border border-transparent'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* System & Governance Links */}
          <div className="mt-4 space-y-1 border-t border-slate-800/70 pt-3">
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {t('app.sidebar.sectionSystem')}
            </p>
            {navItems.slice(5).map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex min-h-[40px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
                    active
                      ? 'bg-cyan-500/12 text-cyan-300 border border-cyan-500/30'
                      : 'text-slate-400 hover:bg-slate-900/80 hover:text-slate-100 border border-transparent'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Unified System Summary, Language, Session & PWA Rail */}
          <div className="mt-4 rounded-xl border border-slate-800/75 bg-[#0B111C] p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">{t('app.sidebar.modeCurrent')}</span>
              <span className="font-mono text-[11px] font-semibold text-cyan-400">{tradingMode}</span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">{t('app.sidebar.marketFeed')}</span>
              <span className={`font-mono text-[11px] font-medium ${liveFeedActive ? 'text-emerald-400' : 'text-amber-400'}`}>
                {liveFeedActive ? t('app.sidebar.feedLive') : t('app.sidebar.feedOffline')}
              </span>
            </div>

            <div className="mt-3 border-t border-slate-800/75 pt-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                <Globe className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                <span>{t('app.sidebar.languageLabel')}</span>
              </div>
              <div
                role="group"
                aria-label={t('app.sidebar.languageLabel')}
                data-testid="lang-switcher"
                className="grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-[#070B12] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => void handleChangeLocale('vi')}
                  aria-pressed={locale === 'vi'}
                  data-testid="lang-btn-vi"
                  className={`min-h-[30px] rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    locale === 'vi'
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  VI · Tiếng Việt
                </button>
                <button
                  type="button"
                  onClick={() => void handleChangeLocale('en')}
                  aria-pressed={locale === 'en'}
                  data-testid="lang-btn-en"
                  className={`min-h-[30px] rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    locale === 'en'
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  EN · English
                </button>
              </div>
            </div>

            <div className="mt-3 border-t border-slate-800/75 pt-3">
              <p className="text-[11px] text-slate-400">{t('app.sidebar.authLabel')}</p>
              <p
                className={`mt-0.5 font-mono text-[11px] ${
                  authSession.token || authStatus?.authenticated
                    ? 'text-emerald-400'
                    : authStatus?.authEnforced
                      ? 'text-amber-400'
                      : 'text-slate-400'
                }`}
              >
                {authSession.token || authStatus?.authenticated
                  ? t('app.sidebar.authActive', {
                      role: authSession.role ?? authStatus?.role ?? 'OPERATOR',
                    })
                  : authStatus?.authEnforced
                    ? t('app.sidebar.authRequired')
                    : t('app.sidebar.authPublicDev')}
              </p>
              <div className="mt-2 flex gap-1.5">
                {authSession.token ? (
                  <button
                    type="button"
                    onClick={handleAuthLogout}
                    data-testid="auth-logout-btn"
                    className="flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#070B12] px-2 text-[11px] font-medium text-slate-300 hover:border-slate-500"
                  >
                    <LogOut className="h-3 w-3" />
                    <span>{t('app.sidebar.authBtnLogout')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthErrorMsg(null);
                      setAuthModalOpen(true);
                    }}
                    data-testid="auth-open-btn"
                    className="flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/20"
                  >
                    <KeyRound className="h-3 w-3" />
                    <span>{t('app.sidebar.authBtnLogin')}</span>
                  </button>
                )}
              </div>
            </div>

            <PWAInstallControl variant="sidebar" />
          </div>
        </aside>

        {/* Active Main Content */}
        <main className="min-w-0 flex-1">
          <PWASmartBanner />
          {activeWhaleToast && (
            <div
              role="status"
              data-testid="live-whale-alert-banner"
              className={`mb-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
                activeWhaleToast.impact === 'BEARISH_SELL_PRESSURE' ||
                activeWhaleToast.impact === 'BEARISH_LIQUIDITY_DRAIN'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              }`}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Radar className="h-4 w-4 shrink-0" />
                <span className="font-semibold">{activeWhaleToast.headline}</span>
                <span className="text-slate-300">{activeWhaleToast.rationale}</span>
                <a
                  href={activeWhaleToast.explorerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-[11px] font-semibold text-cyan-300 underline"
                >
                  {t('whaleTx.verifyExplorer')}
                </a>
              </div>
              <button
                type="button"
                onClick={() => setActiveWhaleToast(null)}
                aria-label={t('whaleTx.toastDismiss')}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg hover:bg-slate-800/60"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          {actionError && (
            <div
              role="alert"
              className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200"
            >
              <div className="flex items-center gap-2 min-w-0">
                <OctagonAlert className="h-4 w-4 shrink-0 text-rose-400" />
                <span className="break-words">{actionError}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionError(null)}
                aria-label={t('app.error.dismiss')}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-rose-300 hover:bg-rose-500/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          <div key={activeTab} className="animate-view-enter">
            {activeTab === 'command' && (
              <CommandCenter
              tickers={tickers}
              selectedTicker={selectedTicker}
              selectedSignal={selectedSignal}
              orderBook={orderBook}
              portfolio={portfolio}
              positions={positions}
              agents={agents}
              signals={signals}
              tradingMode={tradingMode}
              liveFeedActive={liveFeedActive}
              serverUtc={serverUtc}
              dataFreshness={dataFreshness}
              onSelectSymbol={handleSelectSymbol}
              onNavigate={(tab) => setActiveTab(tab as NavTab)}
              onRunPipeline={handleRunPipeline}
              onSmartScan={() => handleSmartRun('SMART_SCAN_BEST')}
              smartOpportunities={smartOpportunities}
              externalMarketFlow={fullMarketScan?.marketFlow ?? null}
              whaleTransferFeed={whaleTransferFeed}
              liveWhaleAlerts={liveWhaleAlerts}
              onRefreshWhaleTransfers={() => refreshWhaleTransfers(true)}
              onClosePosition={handleClosePosition}
              onUpdateSlTp={handleUpdatePositionSlTp}
              pipelineLoading={pipelineLoading}
            />
          )}

          <Suspense
            fallback={
              <div
                aria-busy="true"
                className="animate-scan-sweep min-h-[360px] rounded-xl border border-slate-800/80 bg-[#0E1522] p-6"
              />
            }
          >
            {activeTab === 'workspace3d' && (
              <div className="space-y-4">
                <div>
                  <h1 className="font-display text-lg font-semibold text-slate-50 sm:text-xl">
                    {t('app.room3d.title')}
                  </h1>
                  <p className="text-xs text-slate-400">
                    {t('app.room3d.subtitle')}
                  </p>
                </div>
                <Workspace3D
                  agents={agents}
                  selectedTicker={selectedTicker}
                  orderBook={orderBook}
                  portfolio={portfolio}
                  tradingMode={tradingMode}
                  latestSignal={selectedSignal}
                  openPositionsCount={positions.length}
                  debateRunning={pipelineLoading}
                  onRunDebate={() =>
                    selectedTicker &&
                    handleRunPipeline(
                      selectedTicker.symbol,
                      selectedTicker.marketType,
                      selectedTicker.exchange,
                    )
                  }
                />
              </div>
            )}

            {activeTab === 'scanner' && (
              <MarketScanner
                tickers={tickers}
                selectedTicker={selectedTicker}
                orderBook={orderBook}
                positions={positions}
                riskConfig={riskConfig}
                tradingMode={tradingMode}
                latestSignal={selectedSignal}
                externalScanResult={fullMarketScan}
                whaleTransferFeed={whaleTransferFeed}
                liveWhaleAlerts={liveWhaleAlerts}
                onScanComplete={setFullMarketScan}
                onSelectSymbol={handleSelectSymbol}
                onSelectRemotePair={handleSelectRemotePair}
                onRunPipeline={handleRunPipeline}
                pipelineLoading={pipelineLoading}
                onOrderPlaced={async (orderResult) => {
                  if (orderResult) {
                    if (orderResult.portfolio || Array.isArray(orderResult.positions) || orderResult.ticker) {
                      reconcileMarketPortfolioPositions({
                        incomingTickers: orderResult.ticker ? [orderResult.ticker] : undefined,
                        incomingPortfolio: orderResult.portfolio,
                        incomingPositions: Array.isArray(orderResult.positions) ? orderResult.positions : undefined,
                        incomingRevision:
                          typeof orderResult.stateRevision === 'number' ? orderResult.stateRevision : null,
                        incomingEpoch:
                          typeof orderResult.ledgerEpoch === 'string' ? orderResult.ledgerEpoch : null,
                        forceAuthoritative: true,
                      });
                    }
                    if (Array.isArray(orderResult.orders)) {
                      setOrders(orderResult.orders);
                    }
                    if (orderResult.correlationGuard) {
                      setCorrelationGuard(orderResult.correlationGuard);
                    }
                    if (orderResult.pnlPoint) {
                      setPnlHistory((prev) => appendPnlPoint(prev, orderResult.pnlPoint!));
                    }
                  }
                  await fetchAllState({ forceAuthoritative: true });
                  broadcastSyncEvent('DATA_MUTATED');
                }}
                onClosePosition={handleClosePosition}
                onUpdateSlTp={handleUpdatePositionSlTp}
              />
            )}

            {activeTab === 'agents' && (
              <AgentControlCenter
                agents={agents}
                agentLogs={agentLogs}
                tickers={tickers}
                selectedTicker={selectedTicker}
                selectedSignal={selectedSignal}
                signals={signals}
                onSelectSymbol={handleSelectSymbol}
                onAgentAction={handleAgentAction}
                onRunPipeline={handleRunPipeline}
                onRefreshState={async () => {
                  await fetchAllState();
                }}
                pipelineLoading={pipelineLoading}
              />
            )}

            {activeTab === 'quant' && (
              <QuantLab
                tickers={tickers}
                selectedTicker={selectedTicker}
                onSelectSymbol={handleSelectSymbol}
                onSelectRemotePair={handleSelectRemotePair}
              />
            )}

            {activeTab === 'portfolio' && (
              <PortfolioRisk
                portfolio={portfolio}
                positions={positions}
                pnlHistory={pnlHistory}
                orders={orders}
                riskConfig={riskConfig}
                correlationGuard={correlationGuard}
                tradingMode={tradingMode}
                onClosePosition={handleClosePosition}
                onUpdateSlTp={handleUpdatePositionSlTp}
                onInspectSymbol={(sym, mkt, ex) => {
                  handleSelectSymbol(sym, mkt, ex);
                  setActiveTab('scanner');
                }}
                onSaveRiskConfig={handleSaveRiskConfig}
                onChangeMode={handleChangeMode}
                onEmergencyStop={handleEmergencyStop}
                autoExecutionStatus={autoExecutionStatus}
                onUpdateAutoConfig={handleUpdateAutoConfig}
                onRunAutoCycle={handleRunAutoCycle}
                onApproveAutoProposal={handleApproveAutoProposal}
                onRejectAutoProposal={handleRejectAutoProposal}
              />
            )}

            {activeTab === 'exchanges' && (
              <ExchangeSecurityHub
                exchanges={exchanges}
                auditLogs={auditLogs}
                liveFeedActive={liveFeedActive}
                onRefreshExchanges={async () => {
                  await fetchAllState();
                }}
              />
            )}
          </Suspense>
          </div>
        </main>
      </div>

      {/* Smartphone Thumb-Zone Bottom Tab Bar (56px height, total sticky <= 13% viewport height) */}
      <nav
        aria-label={t('app.nav.mobileAria')}
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-slate-800 bg-[#070B12]/95 pb-safe lg:hidden"
      >
        <div className="grid h-14 grid-cols-5 items-center">
          {navItems.slice(0, 4).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                  active ? 'text-cyan-400' : 'text-slate-400'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-expanded={mobileMenuOpen}
            className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              ['quant', 'portfolio', 'exchanges'].includes(activeTab) || mobileMenuOpen
                ? 'text-cyan-400'
                : 'text-slate-400'
            }`}
          >
            <Menu className="h-5 w-5" />
            <span>{t('app.nav.moreShort')}</span>
          </button>
        </div>
      </nav>

      {/* Mobile Bottom Sheet Drawer for Quant Lab, Portfolio & Risk, Exchanges & Vault + Language */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex items-end bg-black/60 lg:hidden">
          <div className="w-full rounded-t-3xl border-t border-slate-800 bg-[#0E1522] p-5 pb-8">
            <div className="mb-4 flex items-center justify-between">
              <span className="font-display text-base font-semibold text-slate-100">
                {t('app.drawer.title')}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label={t('app.drawer.closeAria')}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:text-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setCommandPaletteOpen(true);
                }}
                className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-cyan-500/30 bg-[#070B12] px-4 text-sm font-medium text-cyan-300"
              >
                <span className="flex items-center gap-3">
                  <Search className="h-4 w-4 text-cyan-400" />
                  <span>{t('app.sidebar.quickSearchBtn')}</span>
                </span>
                <kbd className="font-mono text-[10px] text-slate-400">⌘K</kbd>
              </button>
              {navItems.slice(4).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className="flex min-h-[48px] w-full items-center gap-3 rounded-xl border border-slate-800 bg-[#070B12] px-4 text-sm font-medium text-slate-100"
                  >
                    <Icon className="h-4 w-4 text-cyan-400" />
                    <span>{item.label}</span>
                  </button>
                );
              })}

              <div className="mt-3 rounded-xl border border-slate-800 bg-[#070B12] p-3">
                <div className="mb-2 flex items-center gap-1.5 text-xs text-slate-400">
                  <Globe className="h-3.5 w-3.5 text-cyan-400" />
                  <span>{t('app.sidebar.languageLabel')}</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleChangeLocale('vi')}
                    aria-pressed={locale === 'vi'}
                    data-testid="mobile-lang-btn-vi"
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                      locale === 'vi'
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'bg-slate-900 text-slate-400 border border-slate-800'
                    }`}
                  >
                    VI · Tiếng Việt
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleChangeLocale('en')}
                    aria-pressed={locale === 'en'}
                    data-testid="mobile-lang-btn-en"
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                      locale === 'en'
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'bg-slate-900 text-slate-400 border border-slate-800'
                    }`}
                  >
                    EN · English
                  </button>
                </div>
              </div>

              <PWAInstallControl
                variant="drawer"
                onActionStart={() => setMobileMenuOpen(false)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Emergency Stop Confirmation / Unlock Governance Dialog */}
      {emergencyConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="em-stop-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-[#0E1522] p-5 shadow-2xl">
            <div className="flex items-center gap-2 text-rose-400">
              <OctagonAlert className="h-5 w-5" />
              <h2 id="em-stop-title" className="font-display text-base font-semibold">
                {tradingMode === 'EMERGENCY_STOP'
                  ? t('app.emergency.unlockTitle')
                  : t('app.emergency.dialogTitle')}
              </h2>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {tradingMode === 'EMERGENCY_STOP'
                ? t('app.emergency.unlockDesc')
                : t('app.emergency.dialogDesc')}
            </p>
            {tradingMode === 'EMERGENCY_STOP' && (
              <div className="mt-3 space-y-1.5">
                <label
                  htmlFor="em-unlock-reason"
                  className="block text-[11px] font-medium text-slate-300"
                >
                  {t('app.emergency.unlockReasonLabel')}
                </label>
                <input
                  id="em-unlock-reason"
                  type="text"
                  value={unlockReasonInput}
                  onChange={(e) => {
                    setUnlockReasonInput(e.target.value);
                    if (unlockErrorMsg) setUnlockErrorMsg(null);
                  }}
                  placeholder={t('app.emergency.unlockReasonPlaceholder')}
                  className="min-h-[42px] w-full rounded-lg border border-slate-700 bg-[#070B12] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
                {unlockErrorMsg && (
                  <p className="text-[11px] text-rose-400">{unlockErrorMsg}</p>
                )}
              </div>
            )}
            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => {
                  setEmergencyConfirmOpen(false);
                  setUnlockErrorMsg(null);
                }}
                className="min-h-[44px] rounded-lg border border-slate-700 px-4 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                {t('app.emergency.cancelBtn')}
              </button>
              {tradingMode === 'EMERGENCY_STOP' ? (
                <button
                  type="button"
                  onClick={() => {
                    const clean = unlockReasonInput.trim();
                    if (clean.length < 3) {
                      setUnlockErrorMsg(t('app.emergency.unlockReasonMinErr'));
                      return;
                    }
                    void handleChangeMode(pendingUnlockMode, {
                      confirmEmergencyReset: true,
                      unlockReason: clean,
                    });
                  }}
                  className="min-h-[44px] rounded-lg bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500"
                >
                  {t('app.emergency.restoreTargetBtn', { mode: pendingUnlockMode })}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleEmergencyStop}
                  className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  {t('app.emergency.activateBtn')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Operator In-Memory Authentication Modal */}
      {authModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <form
            onSubmit={handleAuthSubmit}
            className="w-full max-w-md rounded-2xl border border-cyan-500/35 bg-[#0E1522] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-cyan-300">
                <KeyRound className="h-5 w-5" />
                <h2 id="auth-modal-title" className="font-display text-base font-semibold text-slate-100">
                  {t('app.auth.modalTitle')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {authStatus && !authStatus.authEnforced && !authStatus.hasClaimedCredential
                ? t('app.auth.claimDesc')
                : t('app.auth.loginDesc')}
            </p>
            <p className="mt-1.5 text-[11px] text-slate-400">
              {t('app.auth.modalDesc')}
            </p>

            {authStatus && !authStatus.authEnforced && !authStatus.hasClaimedCredential && (
              <div className="mt-3 space-y-1">
                <label htmlFor="auth-actor-input" className="block text-[11px] font-medium text-slate-300">
                  {t('app.auth.actorLabel')}
                </label>
                <input
                  id="auth-actor-input"
                  type="text"
                  value={authActorInput}
                  onChange={(e) => setAuthActorInput(e.target.value)}
                  className="min-h-[40px] w-full rounded-lg border border-slate-700 bg-[#070B12] px-3 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </div>
            )}

            <div className="mt-3 space-y-1">
              <label htmlFor="auth-secret-input" className="block text-[11px] font-medium text-slate-300">
                {t('app.auth.secretLabel')}
              </label>
              <input
                id="auth-secret-input"
                type="password"
                value={authSecretInput}
                onChange={(e) => setAuthSecretInput(e.target.value)}
                placeholder={t('app.auth.secretPlaceholder')}
                className="min-h-[42px] w-full rounded-lg border border-slate-700 bg-[#070B12] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            {authErrorMsg && (
              <p className="mt-2 text-xs text-rose-400">{authErrorMsg}</p>
            )}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="min-h-[40px] rounded-lg border border-slate-700 px-4 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                {t('app.auth.cancel')}
              </button>
              <button
                type="submit"
                disabled={authSubmitting}
                className="min-h-[40px] rounded-lg bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
              >
                {authSubmitting
                  ? t('app.auth.submitting')
                  : authStatus && !authStatus.authEnforced && !authStatus.hasClaimedCredential
                    ? t('app.auth.claimSubmit')
                    : t('app.auth.loginSubmit')}
              </button>
            </div>
          </form>
        </div>
      )}

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        views={navItems}
        activeView={activeTab}
        tickers={tickers}
        selectedTicker={selectedTicker}
        onSelectView={(id) => setActiveTab(id as NavTab)}
        onSelectMarket={(symbol, marketType, exchange) => {
          handleSelectSymbol(symbol, marketType, exchange);
          setActiveTab('scanner');
        }}
        onSmartScan={() => void handleSmartRun('SMART_SCAN_BEST')}
        onRunPipeline={() => {
          if (selectedTicker) {
            void handleRunPipeline(
              selectedTicker.symbol,
              selectedTicker.marketType,
              selectedTicker.exchange,
            );
          }
        }}
        onToggleLocale={() => void handleChangeLocale(locale === 'vi' ? 'en' : 'vi')}
        onResetSession={() => void handleResetSession()}
        onOpenEmergency={() => setEmergencyConfirmOpen(true)}
      />
      <PWAInstallModal />
      <OfflineIndicator />
    </div>
  );
}
