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

export interface ExecutionFillResult {
  ok: boolean;
  executionVenue: 'PAPER_SIMULATOR' | 'LIVE_EXCHANGE';
  isSimulated: boolean;
  orderId: string;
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

export function isLiveExecutionEnabled(): boolean {
  return process.env.OMNISENT_LIVE_EXECUTION_ENABLED === 'true';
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

export class LiveExchangeExecutionAdapter {
  executeOrder(): never {
    if (!isLiveExecutionEnabled()) {
      throw new Error(
        'LIVE EXCHANGE EXECUTION DISABLED: OMNISENT_LIVE_EXECUTION_ENABLED=false. Chỉ cho phép khớp lệnh mô phỏng PAPER.',
      );
    }
    throw new Error(
      'LIVE EXCHANGE EXECUTION BLOCKED: Real-money order transmission is intentionally locked pending institutional exchange custody sign-off.',
    );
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
