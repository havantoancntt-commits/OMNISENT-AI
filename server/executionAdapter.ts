import {
  transitionOrderState,
  mapLifecycleToLegacyOrderStatus,
  type OrderLifecycleState,
  type OrderStateEvent,
} from '../src/engine/orderStateMachine.ts';
import {
  buildLiquidationEstimate,
  computeUnifiedOrderCosts,
  inferContractFilter,
  roundDecimal,
  roundToTick,
  validateContractFilters,
} from '../src/engine/precision.ts';
import { evaluateOrderRisk } from '../src/engine/riskEngine.ts';
import { matchTickerForPosition } from '../src/engine/positionMetrics.ts';
import type {
  ExchangeEnvironment,
  ExchangeInfo,
  LiveExecutionArmStatus,
  MarketTicker,
  OrderRecord,
  OrderRequest,
  PortfolioSummary,
  Position,
  RiskCheckResult,
  RiskConfig,
  RiskContext,
  SmartExecutionRoutePlan,
} from '../src/engine/types.ts';
import {
  sanitizeExchangeErrorText,
  signBinanceQuery,
  signBitgetV2,
  signBybitV5,
  signOkxV5,
} from './exchangeAuth.ts';

export interface ExecutionFillResult {
  ok: boolean;
  executionVenue: 'PAPER_SIMULATOR' | 'LIVE_EXCHANGE';
  isSimulated: boolean;
  orderId: string;
  exchangeOrderId?: string;
  rawVenueStatus?: string;
  lifecycleState: OrderLifecycleState;
  events: OrderStateEvent[];
  executedPrice: number;
  executedQty: number;
  feeUsd: number;
  slippageUsd: number;
  riskCheck: RiskCheckResult;
  orderRecord: OrderRecord;
  position?: Position;
  smartPlan?: SmartExecutionRoutePlan;
  error?: string;
}

export interface ExecutionReconciliationReport {
  status: 'CLEAN' | 'DISCREPANCY_FOUND';
  checkedAtUtc: string;
  openPositionsCount: number;
  ordersCount: number;
  expectedEquityUsd: number;
  recordedEquityUsd: number;
  equityDeltaUsd: number;
  usedMarginDeltaUsd: number;
  unsyncedPositionIds: string[];
  reconciliationRequiredOrderIds: string[];
  notes: string[];
}

export const SUPPORTED_LIVE_EXCHANGES = ['binance', 'bybit', 'okx', 'bitget'] as const;

export function isLiveExecutionEnabled(): boolean {
  return process.env.OMNISENT_LIVE_EXECUTION_ENABLED === 'true';
}

export interface InternalLiveArmState {
  armed: boolean;
  exchangeId: string | null;
  environment: ExchangeEnvironment | null;
  armedAtMs: number;
  expiresAtMs: number;
  armedBy: string | null;
}

const DEFAULT_LIVE_ARM_STATE: InternalLiveArmState = {
  armed: false,
  exchangeId: null,
  environment: null,
  armedAtMs: 0,
  expiresAtMs: 0,
  armedBy: null,
};

interface LiveArmStateStore {
  load: () => InternalLiveArmState | null;
  save: (state: InternalLiveArmState) => void;
}

let liveArmStore: LiveArmStateStore | null = null;
let liveArmState: InternalLiveArmState = { ...DEFAULT_LIVE_ARM_STATE };

export function registerLiveArmStateStore(store: LiveArmStateStore | null): void {
  liveArmStore = store;
  if (store) {
    try {
      const persisted = store.load();
      if (persisted && typeof persisted.armed === 'boolean') {
        liveArmState = {
          armed: Boolean(persisted.armed),
          exchangeId: persisted.exchangeId ?? null,
          environment: persisted.environment ?? null,
          armedAtMs: Number(persisted.armedAtMs) || 0,
          expiresAtMs: Number(persisted.expiresAtMs) || 0,
          armedBy: persisted.armedBy ?? null,
        };
      }
    } catch {
      // Keep default disarmed state on cold load failure
    }
  }
}

export function setInMemoryLiveArmStateFromExternal(next: InternalLiveArmState | null): void {
  if (!next || typeof next.armed !== 'boolean') return;
  liveArmState = {
    armed: Boolean(next.armed),
    exchangeId: next.exchangeId ?? null,
    environment: next.environment ?? null,
    armedAtMs: Number(next.armedAtMs) || 0,
    expiresAtMs: Number(next.expiresAtMs) || 0,
    armedBy: next.armedBy ?? null,
  };
  try {
    liveArmStore?.save(liveArmState);
  } catch {
    // Non-fatal local sync failure
  }
}

function readCurrentLiveArmState(nowMs: number = Date.now()): InternalLiveArmState {
  if (liveArmStore) {
    try {
      const persisted = liveArmStore.load();
      if (persisted && typeof persisted.armed === 'boolean') {
        liveArmState = {
          armed: Boolean(persisted.armed),
          exchangeId: persisted.exchangeId ?? null,
          environment: persisted.environment ?? null,
          armedAtMs: Number(persisted.armedAtMs) || 0,
          expiresAtMs: Number(persisted.expiresAtMs) || 0,
          armedBy: persisted.armedBy ?? null,
        };
      }
    } catch {
      // Fallback to in-memory cache
    }
  }
  if (liveArmState.armed && liveArmState.expiresAtMs > 0 && nowMs >= liveArmState.expiresAtMs) {
    liveArmState = { ...DEFAULT_LIVE_ARM_STATE };
    try {
      liveArmStore?.save(liveArmState);
    } catch {
      // Ignore prune persistence error
    }
  }
  return liveArmState;
}

function persistLiveArmState(next: InternalLiveArmState): void {
  liveArmState = { ...next };
  try {
    liveArmStore?.save(liveArmState);
  } catch {
    // Non-fatal store persistence error
  }
}

export function getLiveExecutionArmStatus(params: {
  exchanges: ExchangeInfo[];
  authEnforced: boolean;
  nowMs?: number;
}): LiveExecutionArmStatus {
  const nowMs = params.nowMs ?? Date.now();
  const current = readCurrentLiveArmState(nowMs);
  const envEnabled = isLiveExecutionEnabled();

  const supportedConfigured = params.exchanges.filter(
    (ex) =>
      SUPPORTED_LIVE_EXCHANGES.includes(ex.id as (typeof SUPPORTED_LIVE_EXCHANGES)[number]) &&
      ex.hasApiKeyConfigured &&
      (ex.verificationStatus === 'VERIFIED_LIVE' || ex.verificationStatus === 'VERIFIED_TESTNET'),
  );
  const zeroWithdrawalOk =
    supportedConfigured.length > 0 &&
    supportedConfigured.every((ex) => ex.permissions.withdrawalBlocked !== false);

  const remainingSeconds =
    current.armed && current.expiresAtMs > nowMs
      ? Math.max(0, Math.ceil((current.expiresAtMs - nowMs) / 1000))
      : 0;

  return {
    envEnabled,
    armed: current.armed && remainingSeconds > 0,
    armedEnvironment: current.armed ? current.environment : null,
    armedExchangeId: current.armed ? current.exchangeId : null,
    armedAtUtc: current.armed && current.armedAtMs > 0 ? new Date(current.armedAtMs).toISOString() : null,
    expiresAtUtc:
      current.armed && current.expiresAtMs > 0
        ? new Date(current.expiresAtMs).toISOString()
        : null,
    remainingSeconds,
    armedBy: current.armed ? current.armedBy : null,
    supportedExchanges: [...SUPPORTED_LIVE_EXCHANGES],
    readyChecks: {
      envMainnetEnabled: envEnabled,
      vaultHasVerifiedExchange: supportedConfigured.length > 0,
      zeroWithdrawalVerified: zeroWithdrawalOk,
      authEnforcedOrOperatorConfirmed: params.authEnforced,
    },
  };
}

export function armLiveExecutionGate(params: {
  exchangeId: string;
  exchanges: ExchangeInfo[];
  actor: string;
  ttlMinutes?: number;
  nowMs?: number;
}): { ok: true; status: LiveExecutionArmStatus } | { ok: false; error: string } {
  const nowMs = params.nowMs ?? Date.now();
  const exId = String(params.exchangeId || '').trim().toLowerCase();
  if (!SUPPORTED_LIVE_EXCHANGES.includes(exId as (typeof SUPPORTED_LIVE_EXCHANGES)[number])) {
    return {
      ok: false,
      error: `Sàn "${exId}" chưa hỗ trợ đặt lệnh Live REST (hỗ trợ: ${SUPPORTED_LIVE_EXCHANGES.join(', ')}).`,
    };
  }
  const ex = params.exchanges.find((e) => e.id === exId);
  if (!ex || !ex.hasApiKeyConfigured) {
    return { ok: false, error: `Sàn ${exId.toUpperCase()} chưa nạp API Key vào Security Vault.` };
  }
  if (
    ex.verificationStatus !== 'VERIFIED_LIVE' &&
    ex.verificationStatus !== 'VERIFIED_TESTNET'
  ) {
    return {
      ok: false,
      error: `API Key ${exId.toUpperCase()} chưa vượt qua kiểm tra Verify Live thành công.`,
    };
  }
  if (ex.permissions.withdrawalBlocked === false) {
    return {
      ok: false,
      error: `TỪ CHỐI MỞ KHÓA: API Key ${exId.toUpperCase()} có quyền Rút tiền (Withdrawal). Chỉ chấp nhận key tắt Withdrawal.`,
    };
  }
  if (!ex.permissions.spotTrade && !ex.permissions.futuresTrade) {
    return {
      ok: false,
      error: `API Key ${exId.toUpperCase()} chỉ có quyền Read-Only — chưa bật quyền Trade trên sàn.`,
    };
  }
  if (ex.environment === 'MAINNET' && !isLiveExecutionEnabled()) {
    return {
      ok: false,
      error:
        'OMNISENT_LIVE_EXECUTION_ENABLED=false — Mainnet Live bị khóa bởi biến môi trường. Chỉ cho phép Testnet Sandbox hoặc bật flag trên server.',
    };
  }

  const ttlMs = Math.max(5, Math.min(120, Math.round(params.ttlMinutes ?? 30))) * 60_000;
  persistLiveArmState({
    armed: true,
    exchangeId: ex.id,
    environment: ex.environment,
    armedAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
    armedBy: params.actor,
  });

  return {
    ok: true,
    status: getLiveExecutionArmStatus({ exchanges: params.exchanges, authEnforced: true, nowMs }),
  };
}

export function disarmLiveExecutionGate(): void {
  persistLiveArmState({ ...DEFAULT_LIVE_ARM_STATE });
}

export class PaperSimulatedExecutionAdapter {
  executeOrder(params: {
    orderRequest: OrderRequest;
    riskConfig: RiskConfig;
    riskContext: RiskContext;
    actor: string;
    slippageBpsOverride?: number;
    smartPlan?: SmartExecutionRoutePlan;
  }): ExecutionFillResult {
    const { orderRequest, riskConfig, riskContext, actor, smartPlan } = params;
    const nowMs = orderRequest.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const orderId = `ORD-${nowMs}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const events: OrderStateEvent[] = [];

    events.push(
      transitionOrderState({
        orderId,
        fromState: null,
        toState: 'CREATED',
        reason: `Khởi tạo lệnh PAPER_SIMULATOR cho ${orderRequest.symbol} (${orderRequest.side})`,
        actor,
        nowIso,
      }),
    );

    events.push(
      transitionOrderState({
        orderId,
        fromState: 'CREATED',
        toState: 'VALIDATING',
        reason: 'Kiểm định bộ lọc hợp đồng (tickSize/stepSize) & Deterministic Risk Engine',
        actor: 'RISK_MANAGEMENT',
        nowIso,
      }),
    );

    const riskCheck = evaluateOrderRisk(
      {
        ...orderRequest,
        requireFreshTimestamp: orderRequest.requireFreshTimestamp ?? true,
        nowMs,
      },
      riskConfig,
      riskContext,
    );

    const effectiveLeverage =
      orderRequest.marketType === 'SPOT' ? 1 : Math.max(1, orderRequest.leverage);

    if (!riskCheck.approved || riskCheck.recommendedQuantity <= 0) {
      events.push(
        transitionOrderState({
          orderId,
          fromState: 'VALIDATING',
          toState: 'RISK_REJECTED',
          reason: riskCheck.reasons[0] ?? 'Risk Engine từ chối lệnh.',
          actor: 'RISK_MANAGEMENT',
          metadata: { reasons: riskCheck.reasons },
          nowIso,
        }),
      );
      const orderRecord: OrderRecord = {
        id: orderId,
        idempotencyKey: orderRequest.idempotencyKey,
        symbol: orderRequest.symbol,
        exchange: orderRequest.exchange,
        marketType: orderRequest.marketType,
        side: orderRequest.side,
        orderType: orderRequest.orderType,
        quantity: riskCheck.recommendedQuantity,
        price: orderRequest.entryPrice,
        stopLoss: orderRequest.stopLoss,
        takeProfit: orderRequest.takeProfit,
        leverage: effectiveLeverage,
        feesUsd: 0,
        slippageUsd: 0,
        status: mapLifecycleToLegacyOrderStatus('RISK_REJECTED'),
        lifecycleState: 'RISK_REJECTED',
        mode: 'PAPER',
        strategyName: orderRequest.strategyName ?? 'Manual Risk Order',
        riskDecision: riskCheck.decision,
        createdAtUtc: nowIso,
      };
      return {
        ok: false,
        executionVenue: 'PAPER_SIMULATOR',
        isSimulated: true,
        orderId,
        lifecycleState: 'RISK_REJECTED',
        events,
        executedPrice: orderRequest.entryPrice,
        executedQty: riskCheck.recommendedQuantity,
        feeUsd: 0,
        slippageUsd: 0,
        riskCheck,
        orderRecord,
        error: riskCheck.reasons[0] ?? 'Risk Engine rejected order.',
      };
    }

    const filter = inferContractFilter(orderRequest.entryPrice, orderRequest.marketType);
    const isSmartSliced =
      smartPlan?.routeMode === 'SMART_SLICED' && smartPlan.sliceCount > 1;
    const slipRate =
      isSmartSliced
        ? (smartPlan.expectedSlippageBps / 10_000)
        : orderRequest.orderType === 'MARKET'
          ? (params.slippageBpsOverride ?? 3) / 10_000
          : 0;
    const referencePrice =
      isSmartSliced && smartPlan.microPrice > 0
        ? smartPlan.microPrice
        : orderRequest.entryPrice;
    const rawExecPrice =
      orderRequest.side === 'LONG'
        ? referencePrice * (1 + slipRate)
        : referencePrice * (1 - slipRate);
    const execPrice = roundToTick(rawExecPrice, filter.tickSize) || orderRequest.entryPrice;

    const filterCheck = validateContractFilters({
      price: execPrice,
      quantity: riskCheck.recommendedQuantity,
      filter,
    });
    const finalQty = filterCheck.valid ? filterCheck.normalizedQty : riskCheck.recommendedQuantity;

    events.push(
      transitionOrderState({
        orderId,
        fromState: 'VALIDATING',
        toState: 'SUBMITTED',
        reason: isSmartSliced
          ? `VPIN Smart Slicer gửi ${smartPlan.sliceCount} lát cắt bám Micro-Price $${smartPlan.microPrice} (VPIN ${(smartPlan.vpinScore * 100).toFixed(0)}% · ${smartPlan.vpinGuardState})`
          : 'Gửi lệnh tới Paper Simulated Execution Venue (NOT REAL EXCHANGE)',
        actor: 'EXECUTION_AGENT',
        metadata: isSmartSliced ? { smartPlan } : undefined,
        nowIso,
      }),
    );

    events.push(
      transitionOrderState({
        orderId,
        fromState: 'SUBMITTED',
        toState: 'ACKNOWLEDGED',
        reason: isSmartSliced
          ? `Paper Venue xác nhận ${smartPlan.sliceCount} lát cắt (tiết kiệm ước tính ~${smartPlan.estimatedSavingsBps} bps)`
          : 'Paper Execution Venue xác nhận nhận lệnh',
        actor: 'EXECUTION_AGENT',
        nowIso,
      }),
    );

    const effectiveOrderType =
      isSmartSliced && smartPlan.vpinGuardState === 'PAUSED_TOXIC'
        ? 'LIMIT'
        : orderRequest.orderType;
    const costs = computeUnifiedOrderCosts({
      quantity: finalQty,
      price: execPrice,
      orderType: effectiveOrderType,
    });
    const feeUsd = costs.entryFeeUsd;
    const slippageUsd = roundDecimal(Math.abs(execPrice - orderRequest.entryPrice) * finalQty, 2);

    events.push(
      transitionOrderState({
        orderId,
        fromState: 'ACKNOWLEDGED',
        toState: 'FILLED',
        reason: isSmartSliced
          ? `Khớp Smart-Sliced PAPER ${finalQty} ${orderRequest.symbol} @ VWAP $${execPrice} (${smartPlan.sliceCount} slices)`
          : `Khớp mô phỏng PAPER ${finalQty} ${orderRequest.symbol} @ $${execPrice}`,
        actor: 'EXECUTION_AGENT',
        metadata: {
          feeUsd,
          slippageUsd,
          isSimulated: true,
          executionRoute: smartPlan?.routeMode ?? orderRequest.executionRoute ?? 'DIRECT',
          sliceCount: smartPlan?.sliceCount ?? 1,
        },
        nowIso,
      }),
    );

    const notional = roundDecimal(finalQty * execPrice, 2);
    const marginUsd = roundDecimal(notional / Math.max(1, effectiveLeverage), 2);
    const liqEst = buildLiquidationEstimate({
      side: orderRequest.side,
      entryPrice: execPrice,
      leverage: effectiveLeverage,
      marketType: orderRequest.marketType,
    });

    const positionId = `POS-${nowMs}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const position: Position = {
      id: positionId,
      symbol: orderRequest.symbol,
      exchange: orderRequest.exchange,
      marketType: orderRequest.marketType,
      side: orderRequest.side,
      quantity: finalQty,
      entryPrice: execPrice,
      markPrice: orderRequest.entryPrice,
      stopLoss: orderRequest.stopLoss,
      initialStopLoss: orderRequest.stopLoss,
      takeProfit: orderRequest.takeProfit,
      leverage: effectiveLeverage,
      marginUsd,
      unrealizedPnlUsd: roundDecimal(
        orderRequest.side === 'LONG'
          ? (orderRequest.entryPrice - execPrice) * finalQty
          : (execPrice - orderRequest.entryPrice) * finalQty,
        2,
      ),
      unrealizedPnlPct: 0,
      liquidationPrice: liqEst.price,
      liquidationIsEstimate: true,
      liquidationMarginMode: liqEst.marginMode,
      fundingPaidUsd: 0,
      strategyName: orderRequest.strategyName ?? 'Manual Risk Order',
      mode: 'PAPER',
      openedAtUtc: nowIso,
    };

    const orderRecord: OrderRecord = {
      id: orderId,
      idempotencyKey: orderRequest.idempotencyKey,
      symbol: orderRequest.symbol,
      exchange: orderRequest.exchange,
      marketType: orderRequest.marketType,
      side: orderRequest.side,
      orderType: orderRequest.orderType,
      quantity: finalQty,
      price: execPrice,
      stopLoss: orderRequest.stopLoss,
      takeProfit: orderRequest.takeProfit,
      leverage: effectiveLeverage,
      feesUsd: feeUsd,
      slippageUsd,
      status: mapLifecycleToLegacyOrderStatus('FILLED'),
      lifecycleState: 'FILLED',
      mode: 'PAPER',
      strategyName: position.strategyName,
      riskDecision: riskCheck.decision,
      createdAtUtc: nowIso,
      executionRoute: smartPlan?.routeMode ?? orderRequest.executionRoute ?? 'DIRECT',
      executionSummary: smartPlan,
    };

    return {
      ok: true,
      executionVenue: 'PAPER_SIMULATOR',
      isSimulated: true,
      orderId,
      lifecycleState: 'FILLED',
      events,
      executedPrice: execPrice,
      executedQty: finalQty,
      feeUsd,
      slippageUsd,
      riskCheck,
      orderRecord,
      position,
      smartPlan,
    };
  }
}

export interface LiveOrderCredentials {
  exchangeId: string;
  environment: ExchangeEnvironment;
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
  withdrawalBlocked: boolean;
}

function normalizeExchangeSymbol(symbol: string, exchangeId: string, marketType: OrderRequest['marketType']): string {
  const [baseRaw, quoteRaw] = symbol.toUpperCase().split('/');
  const base = baseRaw || 'BTC';
  const quote = quoteRaw || 'USDT';
  if (exchangeId === 'okx') {
    return marketType === 'SPOT' ? `${base}-${quote}` : `${base}-${quote}-SWAP`;
  }
  return `${base}${quote}`;
}

export class LiveExchangeExecutionAdapter {
  validateGate(params: {
    exchangeId: string;
    environment: ExchangeEnvironment;
    withdrawalBlocked: boolean;
    nowMs?: number;
  }): { allowed: boolean; reason?: string } {
    const nowMs = params.nowMs ?? Date.now();
    const current = readCurrentLiveArmState(nowMs);
    if (!params.withdrawalBlocked) {
      return {
        allowed: false,
        reason: 'LIVE_BLOCKED_WITHDRAWAL_PERMISSION: API Key có quyền Rút tiền bị từ chối tuyệt đối.',
      };
    }
    if (params.environment === 'MAINNET' && !isLiveExecutionEnabled()) {
      return {
        allowed: false,
        reason: 'LIVE_BLOCKED_ENV_FLAG: OMNISENT_LIVE_EXECUTION_ENABLED=false cho Mainnet.',
      };
    }
    if (!current.armed || current.expiresAtMs <= nowMs) {
      return {
        allowed: false,
        reason: 'LIVE_BLOCKED_NOT_ARMED: Chưa mở khóa cổng 2 lớp (2-Step Live Arm Gate).',
      };
    }
    if (current.exchangeId && current.exchangeId !== params.exchangeId.toLowerCase()) {
      return {
        allowed: false,
        reason: `LIVE_BLOCKED_EXCHANGE_MISMATCH: Cổng đang arm cho ${current.exchangeId.toUpperCase()}, không phải ${params.exchangeId.toUpperCase()}.`,
      };
    }
    return { allowed: true };
  }

  async executeOrder(params: {
    orderRequest: OrderRequest;
    riskConfig: RiskConfig;
    riskContext: RiskContext;
    credentials: LiveOrderCredentials;
    actor: string;
    smartPlan?: SmartExecutionRoutePlan;
  }): Promise<ExecutionFillResult> {
    const { orderRequest, riskConfig, riskContext, credentials, actor, smartPlan } = params;
    const nowMs = orderRequest.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const orderId = `LIVE-${nowMs}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const events: OrderStateEvent[] = [];

    const gateCheck = this.validateGate({
      exchangeId: credentials.exchangeId,
      environment: credentials.environment,
      withdrawalBlocked: credentials.withdrawalBlocked,
      nowMs,
    });
    if (!gateCheck.allowed) {
      throw new Error(gateCheck.reason || 'Live Execution Gate blocked request.');
    }

    const riskCheck = evaluateOrderRisk(
      { ...orderRequest, requireFreshTimestamp: orderRequest.requireFreshTimestamp ?? true, nowMs },
      riskConfig,
      riskContext,
    );

    if (!riskCheck.approved || riskCheck.recommendedQuantity <= 0) {
      events.push(
        transitionOrderState({
          orderId,
          fromState: null,
          toState: 'CREATED',
          reason: `Khởi tạo lệnh LIVE (${credentials.exchangeId.toUpperCase()} ${credentials.environment})`,
          actor,
          nowIso,
        }),
        transitionOrderState({
          orderId,
          fromState: 'CREATED',
          toState: 'RISK_REJECTED',
          reason: riskCheck.reasons[0] || 'Risk Engine từ chối lệnh Live.',
          actor: 'RISK_MANAGEMENT',
          nowIso,
        }),
      );
      return {
        ok: false,
        executionVenue: 'LIVE_EXCHANGE',
        isSimulated: false,
        orderId,
        lifecycleState: 'RISK_REJECTED',
        events,
        executedPrice: orderRequest.entryPrice,
        executedQty: riskCheck.recommendedQuantity,
        feeUsd: 0,
        slippageUsd: 0,
        riskCheck,
        orderRecord: {
          id: orderId,
          idempotencyKey: orderRequest.idempotencyKey,
          symbol: orderRequest.symbol,
          exchange: credentials.exchangeId,
          marketType: orderRequest.marketType,
          side: orderRequest.side,
          orderType: orderRequest.orderType,
          quantity: riskCheck.recommendedQuantity,
          price: orderRequest.entryPrice,
          stopLoss: orderRequest.stopLoss,
          takeProfit: orderRequest.takeProfit,
          leverage: orderRequest.marketType === 'SPOT' ? 1 : Math.max(1, orderRequest.leverage),
          feesUsd: 0,
          slippageUsd: 0,
          status: 'REJECTED',
          lifecycleState: 'RISK_REJECTED',
          mode: 'LIVE',
          strategyName: orderRequest.strategyName ?? 'Live Risk Order',
          riskDecision: riskCheck.decision,
          createdAtUtc: nowIso,
        },
        error: riskCheck.reasons[0] || 'Risk Engine rejected Live order.',
      };
    }

    const filter = inferContractFilter(orderRequest.entryPrice, orderRequest.marketType);
    const filterCheck = validateContractFilters({
      price: orderRequest.entryPrice,
      quantity: riskCheck.recommendedQuantity,
      filter,
    });
    const qty = filterCheck.valid ? filterCheck.normalizedQty : riskCheck.recommendedQuantity;
    const priceRounded = roundToTick(orderRequest.entryPrice, filter.tickSize) || orderRequest.entryPrice;

    const placed = await this.submitSignedRestOrder({
      exchangeId: credentials.exchangeId.toLowerCase(),
      environment: credentials.environment,
      apiKey: credentials.apiKey,
      apiSecret: credentials.apiSecret,
      passphrase: credentials.passphrase,
      symbol: orderRequest.symbol,
      marketType: orderRequest.marketType,
      side: orderRequest.side,
      orderType: orderRequest.orderType,
      quantity: qty,
      price: priceRounded,
      clientOrderId: orderRequest.idempotencyKey.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32),
    });

    if (!placed.ok) {
      throw new Error(placed.error || 'Sàn giao dịch từ chối lệnh Live.');
    }

    const normalizedVenueStatus = String(placed.rawStatus || 'SUBMITTED').toUpperCase();
    const isVenueFilled =
      normalizedVenueStatus === 'FILLED' ||
      (orderRequest.orderType === 'MARKET' &&
        Boolean(placed.avgFillPrice && placed.avgFillPrice > 0) &&
        normalizedVenueStatus !== 'NEW' &&
        normalizedVenueStatus !== 'SUBMITTED' &&
        normalizedVenueStatus !== 'ACCEPTED');
    const isPartiallyFilled = normalizedVenueStatus === 'PARTIALLY_FILLED';
    const targetLifecycleState: OrderLifecycleState = isVenueFilled
      ? 'FILLED'
      : isPartiallyFilled
        ? 'PARTIALLY_FILLED'
        : 'ACKNOWLEDGED';

    const execQty =
      placed.filledQty && placed.filledQty > 0
        ? Math.min(qty, placed.filledQty)
        : isVenueFilled
          ? qty
          : 0;
    const execPrice = placed.avgFillPrice && placed.avgFillPrice > 0 ? placed.avgFillPrice : priceRounded;
    const effectiveLeverage =
      orderRequest.marketType === 'SPOT' ? 1 : Math.max(1, orderRequest.leverage);
    const costs = computeUnifiedOrderCosts({
      quantity: isVenueFilled ? qty : execQty,
      price: execPrice,
      orderType: orderRequest.orderType,
    });
    const feeUsd = placed.feeUsd ?? (isVenueFilled || execQty > 0 ? costs.entryFeeUsd : 0);

    events.push(
      transitionOrderState({
        orderId,
        fromState: null,
        toState: 'CREATED',
        reason: `Khởi tạo lệnh LIVE (${credentials.exchangeId.toUpperCase()} ${credentials.environment})`,
        actor,
        nowIso,
      }),
      transitionOrderState({
        orderId,
        fromState: 'CREATED',
        toState: 'VALIDATING',
        reason: 'Kiểm định Risk Engine, Live Execution Gate & chữ ký hợp đồng sàn',
        actor: 'RISK_MANAGEMENT',
        nowIso,
      }),
      transitionOrderState({
        orderId,
        fromState: 'VALIDATING',
        toState: 'SUBMITTED',
        reason: `Gửi lệnh REST đã ký HMAC lên ${credentials.exchangeId.toUpperCase()} (${credentials.environment})`,
        actor: 'EXECUTION_AGENT',
        metadata: { exchangeOrderId: placed.exchangeOrderId, rawVenueStatus: placed.rawStatus },
        nowIso,
      }),
      transitionOrderState({
        orderId,
        fromState: 'SUBMITTED',
        toState: 'ACKNOWLEDGED',
        reason: `Sàn ${credentials.exchangeId.toUpperCase()} xác nhận tiếp nhận lệnh #${placed.exchangeOrderId ?? 'LIVE'} (${normalizedVenueStatus})`,
        actor: 'EXECUTION_AGENT',
        nowIso,
      }),
    );

    if (targetLifecycleState === 'FILLED' || targetLifecycleState === 'PARTIALLY_FILLED') {
      events.push(
        transitionOrderState({
          orderId,
          fromState: 'ACKNOWLEDGED',
          toState: targetLifecycleState,
          reason: `Sàn ${credentials.exchangeId.toUpperCase()} xác nhận khớp ${targetLifecycleState} #${placed.exchangeOrderId ?? 'LIVE'} (${normalizedVenueStatus})`,
          actor: 'EXECUTION_AGENT',
          nowIso,
        }),
      );
    }

    const positionQty = isVenueFilled ? qty : execQty;
    const notional = roundDecimal(positionQty * execPrice, 2);
    const marginUsd = roundDecimal(notional / Math.max(1, effectiveLeverage), 2);
    const liqEst = buildLiquidationEstimate({
      side: orderRequest.side,
      entryPrice: execPrice,
      leverage: effectiveLeverage,
      marketType: orderRequest.marketType,
    });

    const position: Position | undefined =
      positionQty > 0
        ? {
            id: `POS-${nowMs}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
            symbol: orderRequest.symbol,
            exchange: credentials.exchangeId,
            marketType: orderRequest.marketType,
            side: orderRequest.side,
            quantity: positionQty,
            entryPrice: execPrice,
            markPrice: execPrice,
            stopLoss: orderRequest.stopLoss,
            initialStopLoss: orderRequest.stopLoss,
            takeProfit: orderRequest.takeProfit,
            leverage: effectiveLeverage,
            marginUsd,
            unrealizedPnlUsd: 0,
            unrealizedPnlPct: 0,
            liquidationPrice: liqEst.price,
            liquidationIsEstimate: true,
            liquidationMarginMode: liqEst.marginMode,
            fundingPaidUsd: 0,
            strategyName: `${orderRequest.strategyName ?? 'Live Execution'} [LIVE ${credentials.environment}]`,
            mode: 'LIVE',
            openedAtUtc: nowIso,
          }
        : undefined;

    const legacyStatus = mapLifecycleToLegacyOrderStatus(targetLifecycleState);
    const orderRecord: OrderRecord = {
      id: orderId,
      idempotencyKey: orderRequest.idempotencyKey,
      symbol: orderRequest.symbol,
      exchange: credentials.exchangeId,
      marketType: orderRequest.marketType,
      side: orderRequest.side,
      orderType: orderRequest.orderType,
      quantity: qty,
      price: execPrice,
      stopLoss: orderRequest.stopLoss,
      takeProfit: orderRequest.takeProfit,
      leverage: effectiveLeverage,
      feesUsd: feeUsd,
      slippageUsd: 0,
      status: legacyStatus,
      lifecycleState: targetLifecycleState,
      mode: 'LIVE',
      strategyName: `${orderRequest.strategyName ?? 'Live Execution'} [LIVE ${credentials.environment}]`,
      riskDecision: riskCheck.decision,
      createdAtUtc: nowIso,
      executionRoute: smartPlan?.routeMode ?? orderRequest.executionRoute ?? 'DIRECT',
      executionSummary: smartPlan,
    };

    return {
      ok: true,
      executionVenue: 'LIVE_EXCHANGE',
      isSimulated: false,
      orderId,
      exchangeOrderId: placed.exchangeOrderId,
      rawVenueStatus: placed.rawStatus,
      lifecycleState: targetLifecycleState,
      events,
      executedPrice: execPrice,
      executedQty: positionQty,
      feeUsd,
      slippageUsd: 0,
      riskCheck,
      orderRecord,
      position,
      smartPlan,
    };
  }

  private async submitSignedRestOrder(params: {
    exchangeId: string;
    environment: ExchangeEnvironment;
    apiKey: string;
    apiSecret: string;
    passphrase?: string;
    symbol: string;
    marketType: OrderRequest['marketType'];
    side: OrderRequest['side'];
    orderType: OrderRequest['orderType'];
    quantity: number;
    price: number;
    clientOrderId: string;
  }): Promise<{
    ok: boolean;
    exchangeOrderId?: string;
    rawStatus?: string;
    avgFillPrice?: number;
    filledQty?: number;
    feeUsd?: number;
    error?: string;
  }> {
    const venueSym = normalizeExchangeSymbol(params.symbol, params.exchangeId, params.marketType);
    const exSide = params.side === 'LONG' ? 'BUY' : 'SELL';
    const exOrdType = params.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';

    try {
      if (params.exchangeId === 'binance') {
        const isSpot = params.marketType === 'SPOT';
        const baseHost = isSpot
          ? params.environment === 'TESTNET'
            ? 'https://testnet.binance.vision'
            : 'https://api.binance.com'
          : params.environment === 'TESTNET'
            ? 'https://testnet.binancefuture.com'
            : 'https://fapi.binance.com';
        const endpointPath = isSpot ? '/api/v3/order' : '/fapi/v1/order';
        const qsParams = new URLSearchParams({
          symbol: venueSym,
          side: exSide,
          type: exOrdType,
          quantity: String(params.quantity),
          newClientOrderId: params.clientOrderId,
          recvWindow: '5000',
          timestamp: String(Date.now()),
        });
        if (exOrdType === 'LIMIT') {
          qsParams.set('price', String(params.price));
          qsParams.set('timeInForce', 'GTC');
        }
        const sig = signBinanceQuery(qsParams.toString(), params.apiSecret);
        const resp = await fetch(`${baseHost}${endpointPath}?${qsParams.toString()}&signature=${sig}`, {
          method: 'POST',
          headers: { 'X-MBX-APIKEY': params.apiKey },
          signal: AbortSignal.timeout(6500),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          orderId?: number | string;
          status?: string;
          avgPrice?: string;
          price?: string;
          executedQty?: string;
          msg?: string;
        };
        if (!resp.ok) {
          return { ok: false, error: sanitizeExchangeErrorText(data.msg || `Binance HTTP ${resp.status}`) };
        }
        const avgPx = Number(data.avgPrice || data.price || 0);
        const filledQty = Number(data.executedQty || 0);
        return {
          ok: true,
          exchangeOrderId: data.orderId !== undefined ? String(data.orderId) : undefined,
          rawStatus: data.status || 'SUBMITTED',
          avgFillPrice: Number.isFinite(avgPx) && avgPx > 0 ? avgPx : undefined,
          filledQty: Number.isFinite(filledQty) && filledQty > 0 ? filledQty : undefined,
        };
      }

      if (params.exchangeId === 'bybit') {
        const baseHost =
          params.environment === 'TESTNET' ? 'https://api-testnet.bybit.com' : 'https://api.bybit.com';
        const category = params.marketType === 'SPOT' ? 'spot' : 'linear';
        const bodyObj: Record<string, string> = {
          category,
          symbol: venueSym,
          side: params.side === 'LONG' ? 'Buy' : 'Sell',
          orderType: exOrdType === 'LIMIT' ? 'Limit' : 'Market',
          qty: String(params.quantity),
          orderLinkId: params.clientOrderId,
        };
        if (exOrdType === 'LIMIT') {
          bodyObj.price = String(params.price);
        }
        const bodyStr = JSON.stringify(bodyObj);
        const ts = String(Date.now());
        const recv = '5000';
        const sig = signBybitV5({
          timestampMs: ts,
          apiKey: params.apiKey,
          recvWindow: recv,
          queryOrBody: bodyStr,
          apiSecret: params.apiSecret,
        });
        const resp = await fetch(`${baseHost}/v5/order/create`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-BAPI-API-KEY': params.apiKey,
            'X-BAPI-SIGN': sig,
            'X-BAPI-TIMESTAMP': ts,
            'X-BAPI-RECV-WINDOW': recv,
          },
          body: bodyStr,
          signal: AbortSignal.timeout(6500),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          retCode?: number;
          retMsg?: string;
          result?: { orderId?: string };
        };
        if (!resp.ok || (data.retCode !== undefined && data.retCode !== 0)) {
          return {
            ok: false,
            error: sanitizeExchangeErrorText(data.retMsg || `Bybit V5 HTTP ${resp.status}`),
          };
        }
        return {
          ok: true,
          exchangeOrderId: data.result?.orderId,
          rawStatus: 'SUBMITTED',
        };
      }

      if (params.exchangeId === 'okx') {
        const reqPath = '/api/v5/trade/order';
        const bodyStr = JSON.stringify({
          instId: venueSym,
          tdMode: params.marketType === 'SPOT' ? 'cash' : 'cross',
          side: params.side === 'LONG' ? 'buy' : 'sell',
          ordType: exOrdType === 'LIMIT' ? 'limit' : 'market',
          sz: String(params.quantity),
          ...(exOrdType === 'LIMIT' ? { px: String(params.price) } : {}),
          clOrdId: params.clientOrderId,
        });
        const tsIso = new Date().toISOString();
        const sig = signOkxV5({
          timestampIso: tsIso,
          method: 'POST',
          requestPath: reqPath,
          body: bodyStr,
          apiSecret: params.apiSecret,
        });
        const resp = await fetch(`https://www.okx.com${reqPath}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'OK-ACCESS-KEY': params.apiKey,
            'OK-ACCESS-SIGN': sig,
            'OK-ACCESS-TIMESTAMP': tsIso,
            'OK-ACCESS-PASSPHRASE': params.passphrase ?? '',
            ...(params.environment === 'TESTNET' ? { 'x-simulated-trading': '1' } : {}),
          },
          body: bodyStr,
          signal: AbortSignal.timeout(6500),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          code?: string;
          msg?: string;
          data?: Array<{ ordId?: string; sMsg?: string; sCode?: string }>;
        };
        if (!resp.ok || (data.code && data.code !== '0')) {
          return {
            ok: false,
            error: sanitizeExchangeErrorText(data.data?.[0]?.sMsg || data.msg || `OKX HTTP ${resp.status}`),
          };
        }
        return {
          ok: true,
          exchangeOrderId: data.data?.[0]?.ordId,
          rawStatus: 'SUBMITTED',
        };
      }

      if (params.exchangeId === 'bitget') {
        const isSpot = params.marketType === 'SPOT';
        const reqPath = isSpot ? '/api/v2/spot/trade/place-order' : '/api/v2/mix/order/place-order';
        const bodyStr = JSON.stringify(
          isSpot
            ? {
                symbol: venueSym,
                side: params.side === 'LONG' ? 'buy' : 'sell',
                orderType: exOrdType.toLowerCase(),
                size: String(params.quantity),
                force: 'gtc',
                clientOid: params.clientOrderId,
                ...(exOrdType === 'LIMIT' ? { price: String(params.price) } : {}),
              }
            : {
                symbol: venueSym,
                productType: 'USDT-FUTURES',
                marginMode: 'crossed',
                marginCoin: 'USDT',
                size: String(params.quantity),
                side: params.side === 'LONG' ? 'buy' : 'sell',
                orderType: exOrdType.toLowerCase(),
                force: 'gtc',
                clientOid: params.clientOrderId,
                ...(exOrdType === 'LIMIT' ? { price: String(params.price) } : {}),
              },
        );
        const ts = String(Date.now());
        const sig = signBitgetV2({
          timestampMs: ts,
          method: 'POST',
          requestPath: reqPath,
          queryString: '',
          body: bodyStr,
          apiSecret: params.apiSecret,
        });
        const resp = await fetch(`https://api.bitget.com${reqPath}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'ACCESS-KEY': params.apiKey,
            'ACCESS-SIGN': sig,
            'ACCESS-TIMESTAMP': ts,
            'ACCESS-PASSPHRASE': params.passphrase ?? '',
            ...(params.environment === 'TESTNET' ? { paptrading: '1' } : {}),
          },
          body: bodyStr,
          signal: AbortSignal.timeout(6500),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          code?: string;
          msg?: string;
          data?: { orderId?: string };
        };
        if (!resp.ok || (data.code && data.code !== '00000')) {
          return {
            ok: false,
            error: sanitizeExchangeErrorText(data.msg || `Bitget HTTP ${resp.status}`),
          };
        }
        return {
          ok: true,
          exchangeOrderId: data.data?.orderId,
          rawStatus: 'SUBMITTED',
        };
      }

      return { ok: false, error: `Unsupported exchange adapter: ${params.exchangeId}` };
    } catch (err) {
      return {
        ok: false,
        error: sanitizeExchangeErrorText(
          err instanceof Error ? err.message : 'Lỗi mạng khi gửi lệnh Live lên sàn.',
        ),
      };
    }
  }
}

export function reconcileExecutionState(params: {
  portfolio: PortfolioSummary;
  positions: Position[];
  orders: OrderRecord[];
  tickers?: readonly MarketTicker[];
}): ExecutionReconciliationReport {
  const { portfolio, positions, orders, tickers } = params;
  const notes: string[] = [];
  let hasDiscrepancy = false;

  const unrealizedSum = positions.reduce((s, p) => s + p.unrealizedPnlUsd, 0);
  const usedMarginSum = positions.reduce((s, p) => s + p.marginUsd, 0);
  const expectedEquityUsd = roundDecimal(
    portfolio.initialEquityUsd + portfolio.realizedPnlUsd + unrealizedSum,
    2,
  );
  const equityDeltaUsd = roundDecimal(Math.abs(portfolio.totalEquityUsd - expectedEquityUsd), 2);
  if (equityDeltaUsd > 0.05) {
    hasDiscrepancy = true;
    notes.push(
      `Chênh lệch Equity $${equityDeltaUsd.toFixed(2)} (Expected $${expectedEquityUsd.toFixed(2)} vs Recorded $${portfolio.totalEquityUsd.toFixed(2)}).`,
    );
  }

  const usedMarginDeltaUsd = roundDecimal(Math.abs(portfolio.usedMarginUsd - usedMarginSum), 2);
  if (usedMarginDeltaUsd > 0.05) {
    hasDiscrepancy = true;
    notes.push(
      `Chênh lệch Used Margin $${usedMarginDeltaUsd.toFixed(2)} (Sum $${usedMarginSum.toFixed(2)} vs Recorded $${portfolio.usedMarginUsd.toFixed(2)}).`,
    );
  }

  const unsyncedPositionIds: string[] = [];
  const hasLiveFeed = Boolean(
    tickers && tickers.some((t) => t.dataStatus === 'LIVE_EXCHANGE' && t.lastPrice > 0),
  );

  for (const pos of positions) {
    const dir = pos.side === 'LONG' ? 1 : -1;
    const formulaPnl = roundDecimal((pos.markPrice - pos.entryPrice) * dir * pos.quantity, 2);
    if (Math.abs(formulaPnl - pos.unrealizedPnlUsd) > 0.1) {
      hasDiscrepancy = true;
      unsyncedPositionIds.push(pos.id);
      notes.push(
        `PnL chưa khớp công thức tại ${pos.symbol} (${pos.marketType}): Recorded $${pos.unrealizedPnlUsd.toFixed(2)} vs Computed $${formulaPnl.toFixed(2)}.`,
      );
    }

    if (hasLiveFeed && tickers) {
      const matched = matchTickerForPosition(pos, tickers);
      if (!matched || matched.dataStatus !== 'LIVE_EXCHANGE') {
        hasDiscrepancy = true;
        if (!unsyncedPositionIds.includes(pos.id)) unsyncedPositionIds.push(pos.id);
        notes.push(
          `Vị thế ${pos.symbol} (${pos.marketType}) thiếu nguồn giá Live đồng bộ.`,
        );
      } else if (Math.abs(pos.markPrice - matched.lastPrice) > Math.max(1e-6, matched.lastPrice * 0.005)) {
        hasDiscrepancy = true;
        if (!unsyncedPositionIds.includes(pos.id)) unsyncedPositionIds.push(pos.id);
        notes.push(
          `Giá Mark ${pos.symbol} (${pos.marketType}) lệch nguồn Live ($${pos.markPrice} vs $${matched.lastPrice}).`,
        );
      }
    }
  }

  const reconciliationRequiredOrderIds = orders
    .filter((o) => o.lifecycleState === 'RECONCILIATION_REQUIRED' || o.status === 'OPEN')
    .map((o) => o.id);
  if (reconciliationRequiredOrderIds.length > 0) {
    hasDiscrepancy = true;
    notes.push(`${reconciliationRequiredOrderIds.length} lệnh đang chờ đối soát trạng thái.`);
  }

  if (!hasDiscrepancy && notes.length === 0) {
    notes.push('Sổ cái Paper Simulator, giá Mark Live, vị thế mở và Equity khớp chính xác 100%.');
  }

  return {
    status: hasDiscrepancy ? 'DISCREPANCY_FOUND' : 'CLEAN',
    checkedAtUtc: new Date().toISOString(),
    openPositionsCount: positions.length,
    ordersCount: orders.length,
    expectedEquityUsd,
    recordedEquityUsd: portfolio.totalEquityUsd,
    equityDeltaUsd,
    usedMarginDeltaUsd,
    unsyncedPositionIds,
    reconciliationRequiredOrderIds,
    notes,
  };
}
