import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnisent-audit-test-'));
process.env.OMNISENT_DATA_DIR = tempDataDir;
process.env.OMNISENT_SKIP_LISTEN = '1';

let serverModule: typeof import('../server.ts');
let dbModule: typeof import('../server/db.ts');
let httpServer: import('node:http').Server;
let baseUrl = '';

before(async () => {
  dbModule = await import('../server/db.ts');
  serverModule = await import('../server.ts');
  httpServer = serverModule.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => {
    httpServer.once('listening', resolve);
  });
  const addr = httpServer.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  delete process.env.OMNISENT_ADMIN_TOKEN;
  try {
    serverModule?.clearAutonomousReplenishmentTimer?.();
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

test('SQLite atomic closePositionAtomically prevents double-close race and computes exact settlement receipt', () => {
  dbModule.resetTradingSession('PAPER');
  const posId = 'POS-ATOMIC-RACE-1';
  dbModule.upsertPosition({
    id: posId,
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    quantity: 0.1,
    entryPrice: 90_000,
    markPrice: 92_000,
    stopLoss: 89_000,
    initialStopLoss: 89_000,
    takeProfit: 94_000,
    leverage: 2,
    marginUsd: 4_500,
    unrealizedPnlUsd: 200,
    unrealizedPnlPct: 4.44,
    liquidationPrice: 45_450,
    fundingPaidUsd: 0,
    strategyName: 'Atomic Close Test',
    mode: 'PAPER',
    openedAtUtc: new Date().toISOString(),
  });

  const firstClose = dbModule.closePositionAtomically({
    positionId: posId,
    resolveClosePrice: () => 92_000,
    closeReason: 'MANUAL_CLOSE',
    idempotencyPrefix: 'CLOSE-TEST',
    actor: 'USER',
    auditAction: 'CLOSE_POSITION',
  });
  assert.equal(firstClose.closed, true);
  if (firstClose.closed) {
    assert.equal(firstClose.grossPnlUsd, 200);
    assert.equal(firstClose.closeFeeUsd, 4.6); // 0.1 * 92000 * 0.0005
    assert.equal(firstClose.realizedNetUsd, 195.4);
    assert.ok(firstClose.rMultiple > 1.8);
  }

  // Concurrent/duplicate close attempt on the same position ID must fail cleanly without double crediting PnL
  const secondClose = dbModule.closePositionAtomically({
    positionId: posId,
    resolveClosePrice: () => 92_000,
    closeReason: 'MANUAL_CLOSE',
    idempotencyPrefix: 'CLOSE-TEST',
    actor: 'USER',
    auditAction: 'CLOSE_POSITION',
  });
  assert.equal(secondClose.closed, false);

  const portfolio = dbModule.getPortfolioSummary();
  assert.equal(portfolio.realizedPnlUsd, 195.4);
  assert.equal(portfolio.totalClosedTrades, 1);
  assert.equal(portfolio.winCount, 1);
  assert.equal(portfolio.winRatePct, 100);
  assert.equal(dbModule.getOpenPositions().length, 0);
});

test('HTTP security headers, diagnostics, atomic POST /api/positions/:id/close receipt, and optional OMNISENT_ADMIN_TOKEN guard', async () => {
  dbModule.resetTradingSession('PAPER');

  // 1. Verify /api/health & security headers
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(healthRes.headers.get('x-powered-by'), null);
  const healthJson = (await healthRes.json()) as {
    status: string;
    database: { healthy: boolean; journalMode: string };
  };
  assert.equal(healthJson.status, 'OK');
  assert.equal(healthJson.database.healthy, true);
  assert.equal(healthJson.database.journalMode, 'wal');

  // 2. Seed open position and verify HTTP close endpoint returns receipt and rejects second close with 404
  dbModule.upsertPosition({
    id: 'POS-HTTP-CLOSE-1',
    symbol: 'ETH/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'SHORT',
    quantity: 2,
    entryPrice: 3_000,
    markPrice: 2_900,
    stopLoss: 3_100,
    initialStopLoss: 3_100,
    takeProfit: 2_800,
    leverage: 2,
    marginUsd: 3_000,
    unrealizedPnlUsd: 200,
    unrealizedPnlPct: 6.67,
    liquidationPrice: 4_485,
    fundingPaidUsd: 0,
    strategyName: 'HTTP Receipt Test',
    mode: 'PAPER',
    openedAtUtc: new Date().toISOString(),
  });

  const closeRes1 = await fetch(`${baseUrl}/api/positions/POS-HTTP-CLOSE-1/close`, {
    method: 'POST',
  });
  assert.equal(closeRes1.status, 200);
  const closeBody1 = (await closeRes1.json()) as {
    ok: boolean;
    closedNetPnlUsd: number;
    receipt: { symbol: string; closeFeeUsd: number; realizedNetUsd: number; rMultiple: number };
    positions: unknown[];
  };
  assert.equal(closeBody1.ok, true);
  assert.equal(closeBody1.receipt.symbol, 'ETH/USDT');
  assert.ok(closeBody1.receipt.closeFeeUsd > 0);
  assert.equal(closeBody1.closedNetPnlUsd, closeBody1.receipt.realizedNetUsd);
  assert.equal(closeBody1.positions.length, 0);

  const closeRes2 = await fetch(`${baseUrl}/api/positions/POS-HTTP-CLOSE-1/close`, {
    method: 'POST',
  });
  assert.equal(closeRes2.status, 409);
  const closeBody2 = (await closeRes2.json()) as { ok: boolean; alreadyClosed?: boolean };
  assert.equal(closeBody2.ok, false);
  assert.equal(closeBody2.alreadyClosed, true);

  const closeResMissing = await fetch(`${baseUrl}/api/positions/POS-NON-EXISTENT-999/close`, {
    method: 'POST',
  });
  assert.equal(closeResMissing.status, 404);

  // 3. Verify optional OMNISENT_ADMIN_TOKEN bearer guard blocks unauthorized mutations and allows authorized ones
  process.env.OMNISENT_ADMIN_TOKEN = 'audit-secret-token-xyz';
  const unauthRes = await fetch(`${baseUrl}/api/session/reset`, { method: 'POST' });
  assert.equal(unauthRes.status, 401);

  const wrongTokenRes = await fetch(`${baseUrl}/api/session/reset`, {
    method: 'POST',
    headers: { Authorization: 'Bearer wrong-token' },
  });
  assert.equal(wrongTokenRes.status, 401);

  const validTokenRes = await fetch(`${baseUrl}/api/session/reset`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer audit-secret-token-xyz',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ mode: 'PAPER' }),
  });
  assert.equal(validTokenRes.status, 200);
  delete process.env.OMNISENT_ADMIN_TOKEN;

  // 4. Verify single-trip PWA bootstrap sync endpoint & strict no-store cache-control header
  const bootstrapRes = await fetch(`${baseUrl}/api/sync/bootstrap`);
  assert.equal(bootstrapRes.status, 200);
  const cacheControl = bootstrapRes.headers.get('cache-control') || '';
  assert.ok(cacheControl.includes('no-store'));
  assert.ok(cacheControl.includes('no-cache'));
  const bootstrapJson = (await bootstrapRes.json()) as {
    stateRevision: number;
    wsSupported: boolean;
    feedAgeMs: number | null;
    tradingMode: string;
    portfolio: { totalEquityUsd: number };
    positions: unknown[];
    tickers: unknown[];
    serverUtc: string;
  };
  assert.equal(typeof bootstrapJson.stateRevision, 'number');
  assert.equal(typeof bootstrapJson.wsSupported, 'boolean');
  assert.ok(bootstrapJson.feedAgeMs === null || typeof bootstrapJson.feedAgeMs === 'number');
  assert.equal(bootstrapJson.tradingMode, 'PAPER');
  assert.ok(Array.isArray(bootstrapJson.positions));
  assert.ok(Array.isArray(bootstrapJson.tickers));
  assert.ok(typeof bootstrapJson.serverUtc === 'string' && bootstrapJson.serverUtc.length > 0);

  // 5. Verify /api/portfolio and mode/config mutations emit monotonic stateRevision
  const portRes = await fetch(`${baseUrl}/api/portfolio`);
  assert.equal(portRes.status, 200);
  const portJson = (await portRes.json()) as { stateRevision: number };
  assert.equal(typeof portJson.stateRevision, 'number');
  assert.ok(portJson.stateRevision >= bootstrapJson.stateRevision);

  const modeRes = await fetch(`${baseUrl}/api/mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'SEMI_AUTO' }),
  });
  assert.equal(modeRes.status, 200);
  const modeJson = (await modeRes.json()) as { tradingMode: string; stateRevision: number };
  assert.equal(modeJson.tradingMode, 'SEMI_AUTO');
  assert.ok(modeJson.stateRevision > portJson.stateRevision);
});

test('openDatabaseWithRecovery quarantines corrupted SQLite files and recovers a clean writable DB', () => {
  const corruptPath = path.join(tempDataDir, 'corrupt-probe.db');
  fs.writeFileSync(corruptPath, Buffer.from('not-a-valid-sqlite-database-image-corrupted-bytes'));
  const recovered = dbModule.openDatabaseWithRecovery(corruptPath);
  try {
    recovered.exec('CREATE TABLE IF NOT EXISTS probe (id INTEGER PRIMARY KEY);');
    recovered.exec('INSERT INTO probe (id) VALUES (1);');
    const row = recovered.prepare('SELECT id FROM probe WHERE id = 1').get() as { id?: number };
    assert.equal(row?.id, 1);
    const quarantined = fs
      .readdirSync(tempDataDir)
      .filter((name) => name.startsWith('corrupt-probe.db.corrupt.'));
    assert.equal(quarantined.length, 1);
  } finally {
    recovered.close();
  }
});

test('SQLite ledgerEpoch rotates on session reset, rejected orders do not poison idempotency keys, and close returns authoritative state beyond 20 orders', async () => {
  dbModule.resetTradingSession('PAPER');
  const epochBefore = dbModule.getLedgerEpoch();
  const revBefore = dbModule.getStateRevision();
  assert.ok(typeof epochBefore === 'string' && epochBefore.length >= 16);
  assert.ok(revBefore >= 1);

  // 1. openPositionAtomically enforces maxOpenPositions concurrency invariant inside SQLite transaction
  const riskCfg = { ...dbModule.getRiskConfig(), maxOpenPositions: 1 };
  dbModule.saveRiskConfig(riskCfg);

  dbModule.openPositionAtomically({
    order: {
      id: 'ORD-CONC-1',
      idempotencyKey: 'CONC-KEY-1',
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'MARKET',
      quantity: 0.05,
      price: 90_000,
      stopLoss: 88_000,
      takeProfit: 94_000,
      leverage: 2,
      feesUsd: 2.25,
      slippageUsd: 1,
      status: 'FILLED',
      lifecycleState: 'FILLED',
      mode: 'PAPER',
      strategyName: 'AutoAlpha Test',
      riskDecision: 'APPROVE',
      createdAtUtc: new Date().toISOString(),
    },
    position: {
      id: 'POS-CONC-1',
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      quantity: 0.05,
      entryPrice: 90_000,
      markPrice: 90_000,
      stopLoss: 88_000,
      initialStopLoss: 88_000,
      takeProfit: 94_000,
      leverage: 2,
      marginUsd: 2_250,
      unrealizedPnlUsd: 0,
      unrealizedPnlPct: 0,
      liquidationPrice: 45_450,
      fundingPaidUsd: 0,
      strategyName: 'AutoAlpha Test',
      mode: 'PAPER',
      openedAtUtc: new Date().toISOString(),
    },
    feeUsd: 2.25,
    auditActor: 'AUTO_EXECUTION_ENGINE',
    auditAction: 'AUTO_EXEC_ORDER_FILLED',
    auditDetails: 'Slot 1 filled',
  });

  // 2nd concurrent autonomous open must be rejected atomically by SQLite transaction at cap=1
  assert.throws(() =>
    dbModule.openPositionAtomically({
      order: {
        id: 'ORD-CONC-2',
        idempotencyKey: 'CONC-KEY-2',
        symbol: 'ETH/USDT',
        exchange: 'Binance',
        marketType: 'PERPETUAL',
        side: 'LONG',
        orderType: 'MARKET',
        quantity: 0.5,
        price: 3_000,
        stopLoss: 2_900,
        takeProfit: 3_300,
        leverage: 2,
        feesUsd: 0.75,
        slippageUsd: 0.3,
        status: 'FILLED',
        lifecycleState: 'FILLED',
        mode: 'PAPER',
        strategyName: 'AutoAlpha Test',
        riskDecision: 'APPROVE',
        createdAtUtc: new Date().toISOString(),
      },
      position: {
        id: 'POS-CONC-2',
        symbol: 'ETH/USDT',
        exchange: 'Binance',
        marketType: 'PERPETUAL',
        side: 'LONG',
        quantity: 0.5,
        entryPrice: 3_000,
        markPrice: 3_000,
        stopLoss: 2_900,
        initialStopLoss: 2_900,
        takeProfit: 3_300,
        leverage: 2,
        marginUsd: 750,
        unrealizedPnlUsd: 0,
        unrealizedPnlPct: 0,
        liquidationPrice: 1_515,
        fundingPaidUsd: 0,
        strategyName: 'AutoAlpha Test',
        mode: 'PAPER',
        openedAtUtc: new Date().toISOString(),
      },
      feeUsd: 0.75,
      auditActor: 'AUTO_EXECUTION_ENGINE',
      auditAction: 'AUTO_EXEC_ORDER_FILLED',
      auditDetails: 'Should exceed slot cap',
    }),
  );

  // 2. Rejected orders must NOT poison getRecentIdempotencyKeys
  dbModule.insertOrder({
    id: 'ORD-REJ-POISON',
    idempotencyKey: 'KEY-NOT-POISONED',
    symbol: 'SOL/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    orderType: 'MARKET',
    quantity: 1,
    price: 150,
    stopLoss: 145,
    takeProfit: 165,
    leverage: 2,
    feesUsd: 0,
    slippageUsd: 0,
    status: 'REJECTED',
    lifecycleState: 'RISK_REJECTED',
    mode: 'PAPER',
    strategyName: 'Test',
    riskDecision: 'REJECT',
    createdAtUtc: new Date().toISOString(),
  });
  const activeKeys = dbModule.getRecentIdempotencyKeys(50);
  assert.equal(activeKeys.includes('CONC-KEY-1'), true);
  assert.equal(activeKeys.includes('KEY-NOT-POISONED'), false);

  // 3. Close POS-CONC-1, push 25 filler orders, and confirm POST /close returns 409 alreadyClosed with authoritative portfolio & ledgerEpoch
  const closed = dbModule.closePositionAtomically({
    positionId: 'POS-CONC-1',
    resolveClosePrice: () => 91_000,
    closeReason: 'STOP_LOSS',
    idempotencyPrefix: 'CLOSE',
    actor: 'EXIT_STRATEGY',
    auditAction: 'AUTO_STOP_LOSS',
  });
  assert.equal(closed.closed, true);

  for (let i = 0; i < 25; i++) {
    dbModule.insertOrder({
      id: `ORD-FILLER-${i}`,
      idempotencyKey: `FILLER-${i}`,
      symbol: 'XRP/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'MARKET',
      quantity: 10,
      price: 1.5,
      stopLoss: 1.4,
      takeProfit: 1.8,
      leverage: 2,
      feesUsd: 0,
      slippageUsd: 0,
      status: 'CANCELLED',
      lifecycleState: 'CANCELLED',
      mode: 'PAPER',
      strategyName: 'Filler',
      riskDecision: 'APPROVE',
      createdAtUtc: new Date(Date.now() + i + 10).toISOString(),
    });
  }

  const closeAgainRes = await fetch(`${baseUrl}/api/positions/POS-CONC-1/close`, {
    method: 'POST',
  });
  assert.equal(closeAgainRes.status, 409);
  const closeAgainBody = (await closeAgainRes.json()) as {
    alreadyClosed: boolean;
    positions: unknown[];
    portfolio: { totalEquityUsd: number };
    ledgerEpoch: string;
    stateRevision: number;
  };
  assert.equal(closeAgainBody.alreadyClosed, true);
  assert.equal(closeAgainBody.positions.length, 0);
  assert.equal(closeAgainBody.ledgerEpoch, epochBefore);

  // Unknown ghost ID returns 404 with alreadyClosed: true & authoritative empty positions
  const ghostCloseRes = await fetch(`${baseUrl}/api/positions/POS-NON-EXISTENT-999/close`, {
    method: 'POST',
  });
  assert.equal(ghostCloseRes.status, 404);
  const ghostCloseBody = (await ghostCloseRes.json()) as {
    alreadyClosed: boolean;
    positions: unknown[];
    ledgerEpoch: string;
  };
  assert.equal(ghostCloseBody.alreadyClosed, true);
  assert.equal(ghostCloseBody.positions.length, 0);

  // 4. Resetting trading session rotates ledgerEpoch and sync bootstrap exposes it
  const resetRes = await fetch(`${baseUrl}/api/session/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'PAPER' }),
  });
  assert.equal(resetRes.status, 200);
  const resetJson = (await resetRes.json()) as { ledgerEpoch: string; stateRevision: number };
  assert.notEqual(resetJson.ledgerEpoch, epochBefore);

  const bootRes = await fetch(`${baseUrl}/api/sync/bootstrap`);
  assert.equal(bootRes.status, 200);
  const bootJson = (await bootRes.json()) as { ledgerEpoch: string; stateRevision: number };
  assert.equal(bootJson.ledgerEpoch, resetJson.ledgerEpoch);
});

test('Execution reconciliation verifies margin & mark-price parity and POST /api/orders enforces quote integrity and MARKET drift limits', async () => {
  const { reconcileExecutionState } = await import('./executionAdapter.ts');
  const { marketFeed } = await import('./marketFeed.ts');
  dbModule.resetTradingSession('PAPER');

  const now = Date.now();
  const basePortfolio = dbModule.getPortfolioSummary();
  const samplePos = {
    id: 'POS-RECON-1',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL' as const,
    side: 'LONG' as const,
    quantity: 0.1,
    entryPrice: 90_000,
    markPrice: 91_000,
    stopLoss: 88_000,
    initialStopLoss: 88_000,
    takeProfit: 95_000,
    leverage: 2,
    marginUsd: 4_500,
    unrealizedPnlUsd: 100,
    unrealizedPnlPct: 2.22,
    liquidationPrice: 45_450,
    fundingPaidUsd: 0,
    strategyName: 'Recon Parity',
    mode: 'PAPER' as const,
    openedAtUtc: new Date(now).toISOString(),
  };

  const liveTicker = {
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL' as const,
    lastPrice: 91_000,
    bidPrice: 90_995,
    askPrice: 91_005,
    change24hPct: 1.5,
    high24h: 92_000,
    low24h: 89_000,
    volume24hUsd: 2_000_000_000,
    openInterestUsd: 500_000_000,
    fundingRatePct: 0.01,
    spreadBps: 1.1,
    volatility24hPct: 3.2,
    rsi14: 58,
    regime: 'BULL' as const,
    liquidityScore: 98,
    dataStatus: 'LIVE_EXCHANGE' as const,
    sourceLabel: 'Test Feed',
    timestampUtc: now,
    latencyMs: 25,
    tickSize: 0.01,
    lotSize: 0.001,
    minOrderUsd: 10,
    maxLeverage: 20,
    tradingStatus: 'TRADING' as const,
  };

  // 1. Clean reconciliation when equity, margin, formula PnL, and live ticker all agree
  const cleanReport = reconcileExecutionState({
    portfolio: {
      ...basePortfolio,
      usedMarginUsd: 4_500,
      unrealizedPnlUsd: 100,
      totalEquityUsd: 100_100,
    },
    positions: [samplePos],
    orders: [],
    tickers: [liveTicker],
  });
  assert.equal(cleanReport.status, 'CLEAN');
  assert.equal(cleanReport.usedMarginDeltaUsd, 0);
  assert.equal(cleanReport.unsyncedPositionIds.length, 0);

  // 2. Detects discrepancy when live ticker diverges >0.5% or usedMargin mismatches
  const driftedReport = reconcileExecutionState({
    portfolio: {
      ...basePortfolio,
      usedMarginUsd: 1_000,
      unrealizedPnlUsd: 100,
      totalEquityUsd: 100_100,
    },
    positions: [samplePos],
    orders: [],
    tickers: [{ ...liveTicker, lastPrice: 93_000 }],
  });
  assert.equal(driftedReport.status, 'DISCREPANCY_FOUND');
  assert.equal(driftedReport.usedMarginDeltaUsd, 3_500);
  assert.equal(driftedReport.unsyncedPositionIds.includes('POS-RECON-1'), true);

  // 3. Inject live ticker into marketFeed cache & verify strict marketType getTicker + POST /api/orders drift guard
  const feedTickers = marketFeed.getTickers();
  const btcIdx = feedTickers.findIndex(
    (t) => t.symbol === 'BTC/USDT' && t.marketType === 'PERPETUAL' && t.exchange === 'Binance',
  );
  assert.ok(btcIdx >= 0);
  const prevBtc = feedTickers[btcIdx];
  feedTickers[btcIdx] = { ...liveTicker, timestampUtc: Date.now() };

  try {
    // getTicker for non-present LINK/USD PERPETUAL must NOT cross into LINK/USD SPOT
    assert.equal(marketFeed.getTicker('LINK/USD', 'PERPETUAL'), undefined);
    assert.equal(marketFeed.getTicker('BTC/USDT', 'PERPETUAL', 'Binance')?.lastPrice, 91_000);

    // MARKET order with >2.5% stale submitted entryPrice returns 409 conflict instead of silent drift fill
    const driftRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'BTC/USDT',
        marketType: 'PERPETUAL',
        exchange: 'Binance',
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: 80_000,
        stopLoss: 78_000,
        takeProfit: 86_000,
        leverage: 2,
      }),
    });
    assert.equal(driftRes.status, 409);

    // Valid MARKET order fills cleanly and reconciles immediately
    const validRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'BTC/USDT',
        marketType: 'PERPETUAL',
        exchange: 'Binance',
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: 91_000,
        stopLoss: 89_500,
        takeProfit: 94_000,
        leverage: 2,
      }),
    });
    assert.equal(validRes.status, 200);
    const validBody = (await validRes.json()) as {
      orderId: string;
      position: { id: string; markPrice: number; stopLoss: number };
      orders: Array<{ id: string }>;
      ticker: { lastPrice: number };
    };
    assert.equal(validBody.ticker.lastPrice, 91_000);
    assert.equal(validBody.orders.some((o) => o.id === validBody.orderId), true);

    const reconRes = await fetch(`${baseUrl}/api/execution/reconcile`);
    assert.equal(reconRes.status, 200);
    const reconJson = (await reconRes.json()) as { status: string; unsyncedPositionIds: string[] };
    assert.equal(reconJson.status, 'CLEAN');
    assert.equal(reconJson.unsyncedPositionIds.length, 0);
  } finally {
    feedTickers[btcIdx] = prevBtc;
  }
});

test('marketFeed.applyLiveQuoteTick rejects out-of-order stale exchange clocks and sub-80ms identical duplicate ticks', async () => {
  const { marketFeed } = await import('./marketFeed.ts');
  const feedTickers = marketFeed.getTickers();
  const btcIdx = feedTickers.findIndex(
    (t) => t.symbol === 'BTC/USDT' && t.marketType === 'PERPETUAL' && t.exchange === 'Binance',
  );
  assert.ok(btcIdx >= 0);
  const prevBtc = feedTickers[btcIdx];
  const baseNow = Date.now();
  feedTickers[btcIdx] = {
    ...prevBtc,
    lastPrice: 90_000,
    bidPrice: 89_995,
    askPrice: 90_005,
    dataStatus: 'LIVE_EXCHANGE',
    timestampUtc: baseNow - 500,
  };

  try {
    const freshAccepted = marketFeed.applyLiveQuoteTick({
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      nativeSymbol: 'BTCUSDT',
      lastPrice: 90_050,
      bidPrice: 90_045,
      askPrice: 90_055,
      sourceLabel: 'Test WS',
      eventTimeMs: baseNow,
    });
    assert.equal(freshAccepted, true);

    // Identical quote within 80ms -> deduplicated
    const dupRejected = marketFeed.applyLiveQuoteTick({
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      nativeSymbol: 'BTCUSDT',
      lastPrice: 90_050,
      bidPrice: 90_045,
      askPrice: 90_055,
      sourceLabel: 'Test WS',
      eventTimeMs: baseNow + 10,
    });
    assert.equal(dupRejected, false);

    // Out-of-order clock >1.5s older than already processed frame -> rejected
    const staleClockRejected = marketFeed.applyLiveQuoteTick({
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      nativeSymbol: 'BTCUSDT',
      lastPrice: 90_020,
      bidPrice: 90_015,
      askPrice: 90_025,
      sourceLabel: 'Test WS',
      eventTimeMs: baseNow - 5000,
    });
    assert.equal(staleClockRejected, false);
  } finally {
    feedTickers[btcIdx] = prevBtc;
  }
});

test('Cryptographic SHA-256 audit log hash chain verifies valid ledgers and detects row tampering', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  dbModule.resetTradingSession('PAPER');
  dbModule.appendAuditLog({
    category: 'SYSTEM',
    severity: 'INFO',
    actor: 'TEST_AUDITOR',
    action: 'CHAIN_CHECK_1',
    details: 'First verified chain entry',
  });
  dbModule.appendAuditLog({
    category: 'RISK',
    severity: 'WARNING',
    actor: 'RISK_ENGINE',
    action: 'CHAIN_CHECK_2',
    details: 'Second chained audit entry',
  });

  const validCheck = dbModule.verifyAuditLogChainIntegrity();
  assert.equal(validCheck.valid, true);
  assert.equal(validCheck.brokenIds.length, 0);
  assert.equal(validCheck.genesisHashPresent, true);
  assert.ok(validCheck.checkedCount >= 3);
  assert.ok(typeof validCheck.latestHash === 'string' && validCheck.latestHash.length === 64);

  // Tamper simulation on an isolated SQLite DB to prove broken row detection
  const probeDb = new DatabaseSync(':memory:');
  try {
    probeDb.exec(`
      CREATE TABLE audit_logs (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        details TEXT NOT NULL,
        timestamp_utc TEXT NOT NULL,
        prev_hash TEXT,
        record_hash TEXT
      );
    `);
    const ts = new Date().toISOString();
    const h1 = dbModule.computeAuditRecordHash({
      prevHash: 'GENESIS',
      id: 'A-1',
      category: 'ORDER',
      severity: 'INFO',
      actor: 'TRADER',
      action: 'OPEN',
      details: 'Bought 1 BTC',
      timestampUtc: ts,
    });
    const h2 = dbModule.computeAuditRecordHash({
      prevHash: h1,
      id: 'A-2',
      category: 'ORDER',
      severity: 'INFO',
      actor: 'TRADER',
      action: 'CLOSE',
      details: 'Sold 1 BTC +$500',
      timestampUtc: ts,
    });
    probeDb
      .prepare('INSERT INTO audit_logs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('A-1', 'ORDER', 'INFO', 'TRADER', 'OPEN', 'Bought 1 BTC', ts, 'GENESIS', h1);
    probeDb
      .prepare('INSERT INTO audit_logs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('A-2', 'ORDER', 'INFO', 'TRADER', 'CLOSE', 'Sold 1 BTC +$500', ts, h1, h2);

    assert.equal(dbModule.verifyAuditLogChainIntegrity(probeDb).valid, true);

    // Tamper details on A-1 -> both A-1 fails hash check (A-2 still links to original h1)
    probeDb.prepare('UPDATE audit_logs SET details = ? WHERE id = ?').run('Bought 99 BTC', 'A-1');
    const broken = dbModule.verifyAuditLogChainIntegrity(probeDb);
    assert.equal(broken.valid, false);
    assert.deepEqual(broken.brokenIds, ['A-1']);
  } finally {
    probeDb.close();
  }
});

test('pgRepository parameterized SQL transactions, rollback safety, snapshot push, and cold hydration', async () => {
  const pgRepo = await import('../server/pgRepository.ts');
  const recordedQueries: Array<{ sql: string; params: unknown[] }> = [];

  const mockQueryable = {
    async query<T>(sql: string, params: unknown[] = []): Promise<{ rows: T[]; rowCount: number }> {
      recordedQueries.push({ sql: sql.trim(), params });
      return { rows: [], rowCount: 0 };
    },
  };

  // 1. Atomic openPosition PG tx emits BEGIN -> parameterized INSERT/UPSERT -> COMMIT
  dbModule.resetTradingSession('PAPER');
  const portfolio = dbModule.getPortfolioSummary();
  const nowIso = new Date().toISOString();
  await pgRepo.withPgRepoTransaction(mockQueryable, (q) =>
    pgRepo.syncOpenPositionTxInPg(q, {
      order: {
        id: 'ORD-PG-1',
        idempotencyKey: 'PG-KEY-1',
        symbol: 'BTC/USDT',
        exchange: 'Binance',
        marketType: 'PERPETUAL',
        side: 'LONG',
        orderType: 'MARKET',
        quantity: 0.1,
        price: 90_000,
        stopLoss: 88_000,
        takeProfit: 94_000,
        leverage: 2,
        feesUsd: 4.5,
        slippageUsd: 1,
        status: 'FILLED',
        lifecycleState: 'FILLED',
        mode: 'PAPER',
        strategyName: 'PG Sync Test',
        riskDecision: 'APPROVE',
        createdAtUtc: nowIso,
      },
      position: {
        id: 'POS-PG-1',
        symbol: 'BTC/USDT',
        exchange: 'Binance',
        marketType: 'PERPETUAL',
        side: 'LONG',
        quantity: 0.1,
        entryPrice: 90_000,
        markPrice: 90_000,
        stopLoss: 88_000,
        initialStopLoss: 88_000,
        takeProfit: 94_000,
        leverage: 2,
        marginUsd: 4_500,
        unrealizedPnlUsd: 0,
        unrealizedPnlPct: 0,
        liquidationPrice: 45_450,
        fundingPaidUsd: 0,
        strategyName: 'PG Sync Test',
        mode: 'PAPER',
        openedAtUtc: nowIso,
      },
      portfolio,
      auditEntry: {
        id: 'AUD-PG-1',
        category: 'ORDER',
        severity: 'INFO',
        actor: 'TRADER',
        action: 'OPEN_POSITION',
        details: 'PG tx test',
        timestampUtc: nowIso,
        prevHash: 'GENESIS',
        recordHash: 'abc123',
      },
      stateRevision: 7,
    }),
  );

  assert.equal(recordedQueries[0]?.sql, 'BEGIN');
  assert.equal(recordedQueries[recordedQueries.length - 1]?.sql, 'COMMIT');
  const dmlQueries = recordedQueries.filter((q) => !['BEGIN', 'COMMIT', 'ROLLBACK'].includes(q.sql));
  assert.ok(dmlQueries.length >= 5);
  for (const q of dmlQueries) {
    assert.ok(q.sql.includes('$1'), `Expected parameterized SQL, got: ${q.sql}`);
    assert.ok(q.params.length >= 1);
  }

  // 2. Transaction failure rolls back cleanly
  const rollbackQueries: string[] = [];
  const failingQueryable = {
    async query<T>(sql: string): Promise<{ rows: T[]; rowCount: number }> {
      rollbackQueries.push(sql.trim());
      if (sql.includes('INSERT INTO orders')) {
        throw new Error('simulated PG constraint violation');
      }
      return { rows: [], rowCount: 0 };
    },
  };
  await assert.rejects(
    pgRepo.withPgRepoTransaction(failingQueryable, (q) =>
      pgRepo.insertOrderInPg(q, {
        id: 'ORD-FAIL',
        idempotencyKey: 'FAIL-KEY',
        symbol: 'BTC/USDT',
        exchange: 'Binance',
        marketType: 'PERPETUAL',
        side: 'LONG',
        orderType: 'MARKET',
        quantity: 0.1,
        price: 90_000,
        stopLoss: 88_000,
        takeProfit: 94_000,
        leverage: 2,
        feesUsd: 0,
        slippageUsd: 0,
        status: 'FILLED',
        mode: 'PAPER',
        strategyName: 'Fail',
        riskDecision: 'APPROVE',
        createdAtUtc: nowIso,
      }),
    ),
    /simulated PG constraint violation/,
  );
  assert.equal(rollbackQueries[0], 'BEGIN');
  assert.equal(rollbackQueries[rollbackQueries.length - 1], 'ROLLBACK');

  // 3. Seeded Postgres snapshot hydrates empty SQLite cleanly
  const pushRes = await pgRepo.pushSqliteSnapshotToPostgres(dbModule.db, mockQueryable);
  assert.ok(pushRes.rowsSynced >= 10);

  const hydratedQueryable = {
    async query<T>(sql: string): Promise<{ rows: T[]; rowCount: number }> {
      if (sql.includes('FROM app_state')) {
        return {
          rows: [
            { key: 'trading_mode', value: JSON.stringify('PAPER'), updated_at: nowIso },
            { key: 'ledger_epoch', value: JSON.stringify('PG-EPOCH-999'), updated_at: nowIso },
            { key: 'state_revision', value: '42', updated_at: nowIso },
            {
              key: 'portfolio_summary',
              value: JSON.stringify({ ...portfolio, totalEquityUsd: 105_250, realizedPnlUsd: 5_250 }),
              updated_at: nowIso,
            },
          ] as T[],
          rowCount: 4,
        };
      }
      if (sql.includes('COUNT(*)::int AS c FROM auth_credentials')) {
        return { rows: [{ c: 0 } as T], rowCount: 1 };
      }
      return { rows: [] as T[], rowCount: 0 };
    },
  };

  const hydOut = await pgRepo.hydrateSqliteFromPostgres(dbModule.db, {
    pool: hydratedQueryable,
    skipMigrations: true,
  });
  assert.equal(hydOut.hydrated, true);
  assert.equal(dbModule.getPortfolioSummary().totalEquityUsd, 105_250);
  assert.equal(dbModule.getStateRevision(), 42);
  assert.equal(dbModule.getLedgerEpoch(), 'PG-EPOCH-999');
  dbModule.resetTradingSession('PAPER');
});

test('Verified track-record, audit-chain verification, and admin DB endpoints compute honest KPIs and enforce RBAC', async () => {
  dbModule.resetTradingSession('PAPER');

  // 1. Fresh session has 0 closed trades -> null winRatePct / profitFactor & INSUFFICIENT_SAMPLE
  const emptyRes = await fetch(`${baseUrl}/api/analytics/verified-track-record`);
  assert.equal(emptyRes.status, 200);
  const emptyJson = (await emptyRes.json()) as {
    verifiedFromLedger: boolean;
    executionMode: string;
    statisticalConfidence: string;
    sampleSize: { closedTradesCount: number };
    performance: { winRatePct: number | null; profitFactor: number | null; expectancyUsd: number | null };
    auditSeal: { chainValid: boolean; proofDigestSha256: string };
  };
  assert.equal(emptyJson.verifiedFromLedger, true);
  assert.equal(emptyJson.executionMode, 'PAPER');
  assert.equal(emptyJson.statisticalConfidence, 'INSUFFICIENT_SAMPLE');
  assert.equal(emptyJson.sampleSize.closedTradesCount, 0);
  assert.equal(emptyJson.performance.winRatePct, null);
  assert.equal(emptyJson.performance.profitFactor, null);
  assert.equal(emptyJson.performance.expectancyUsd, null);
  assert.equal(emptyJson.auditSeal.chainValid, true);
  assert.equal(emptyJson.auditSeal.proofDigestSha256.length, 64);

  // 2. Open + close 2 real ledger positions (1 win, 1 loss) and verify deterministic math
  const nowIso = new Date().toISOString();
  dbModule.upsertPosition({
    id: 'POS-TR-WIN',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    quantity: 0.1,
    entryPrice: 90_000,
    markPrice: 93_000,
    stopLoss: 89_000,
    initialStopLoss: 89_000,
    takeProfit: 95_000,
    leverage: 2,
    marginUsd: 4_500,
    unrealizedPnlUsd: 300,
    unrealizedPnlPct: 6.67,
    liquidationPrice: 45_450,
    fundingPaidUsd: 0,
    strategyName: 'TrackRecord Test',
    mode: 'PAPER',
    openedAtUtc: nowIso,
  });
  dbModule.closePositionAtomically({
    positionId: 'POS-TR-WIN',
    resolveClosePrice: () => 93_000,
    closeReason: 'TAKE_PROFIT',
    idempotencyPrefix: 'TR-CLOSE',
    actor: 'USER',
    auditAction: 'CLOSE_POSITION',
  });

  dbModule.upsertPosition({
    id: 'POS-TR-LOSS',
    symbol: 'ETH/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    quantity: 1,
    entryPrice: 3_000,
    markPrice: 2_900,
    stopLoss: 2_900,
    initialStopLoss: 2_900,
    takeProfit: 3_300,
    leverage: 2,
    marginUsd: 1_500,
    unrealizedPnlUsd: -100,
    unrealizedPnlPct: -6.67,
    liquidationPrice: 1_515,
    fundingPaidUsd: 0,
    strategyName: 'TrackRecord Test',
    mode: 'PAPER',
    openedAtUtc: nowIso,
  });
  dbModule.closePositionAtomically({
    positionId: 'POS-TR-LOSS',
    resolveClosePrice: () => 2_900,
    closeReason: 'STOP_LOSS',
    idempotencyPrefix: 'TR-CLOSE',
    actor: 'USER',
    auditAction: 'CLOSE_POSITION',
  });

  const populatedRes = await fetch(`${baseUrl}/api/analytics/verified-track-record`);
  assert.equal(populatedRes.status, 200);
  const popJson = (await populatedRes.json()) as {
    sampleSize: { closedTradesCount: number };
    performance: {
      winCount: number;
      lossCount: number;
      winRatePct: number | null;
      profitFactor: number | null;
      expectancyUsd: number | null;
      expectancyR: number | null;
    };
  };
  assert.equal(popJson.sampleSize.closedTradesCount, 2);
  assert.equal(popJson.performance.winCount, 1);
  assert.equal(popJson.performance.lossCount, 1);
  assert.equal(popJson.performance.winRatePct, 50);
  assert.ok(typeof popJson.performance.profitFactor === 'number' && popJson.performance.profitFactor > 2);
  assert.ok(typeof popJson.performance.expectancyUsd === 'number' && popJson.performance.expectancyUsd > 90);
  assert.ok(typeof popJson.performance.expectancyR === 'number' && popJson.performance.expectancyR > 0.5);

  // 3. Audit verify endpoint & /api/health pgSync diagnostics
  const verifyRes = await fetch(`${baseUrl}/api/audit-logs/verify`);
  assert.equal(verifyRes.status, 200);
  const verifyJson = (await verifyRes.json()) as { valid: boolean; checkedCount: number };
  assert.equal(verifyJson.valid, true);
  assert.ok(verifyJson.checkedCount >= 2);

  const healthRes = await fetch(`${baseUrl}/api/health`);
  const healthJson = (await healthRes.json()) as {
    database: { pgSync: { configured: boolean; completedJobs: number } };
  };
  assert.equal(healthJson.database.pgSync.configured, false);
  assert.equal(typeof healthJson.database.pgSync.completedJobs, 'number');

  // 4. RBAC checks for TRADER vs SYSTEM_ADMIN on /api/admin/db/migrate & /api/admin/db/sync
  process.env.OMNISENT_ADMIN_TOKEN = 'admin-db-token-12345';
  process.env.OMNISENT_TRADER_TOKEN = 'trader-db-token-12345';
  try {
    const traderAnalytics = await fetch(`${baseUrl}/api/analytics/verified-track-record`, {
      headers: { Authorization: 'Bearer trader-db-token-12345' },
    });
    assert.equal(traderAnalytics.status, 200);

    const traderMigrate = await fetch(`${baseUrl}/api/admin/db/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer trader-db-token-12345' },
    });
    assert.equal(traderMigrate.status, 403);

    const adminMigrate = await fetch(`${baseUrl}/api/admin/db/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-db-token-12345' },
    });
    assert.equal(adminMigrate.status, 503);
    const adminMigrateBody = (await adminMigrate.json()) as { code: string };
    assert.equal(adminMigrateBody.code, 'POSTGRES_NOT_CONFIGURED');

    const adminSync = await fetch(`${baseUrl}/api/admin/db/sync`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-db-token-12345' },
    });
    assert.equal(adminSync.status, 503);
  } finally {
    delete process.env.OMNISENT_ADMIN_TOKEN;
    delete process.env.OMNISENT_TRADER_TOKEN;
  }
});

test('Audit regression: period baseline rollover updates portfolio daily/weekly metrics, idempotency replay avoids SQLite crashes, and whale asset pricing falls back to directory', async () => {
  const { resolveWhaleAssetUsdPrice } = await import('../server/whaleTransferCollector.ts');
  const { marketFeed } = await import('../server/marketFeed.ts');

  // 1. Whale USD pricing resolves from tickers first, then falls back to highest-volume directory pair
  const resolvedUni = resolveWhaleAssetUsdPrice(
    'UNI',
    [
      { baseAsset: 'BTC', quoteAsset: 'USDT', lastPrice: 91_000 },
    ],
    [
      { baseAsset: 'UNI', quoteAsset: 'USDT', lastPrice: 12.2, volume24hUsd: 25_000_000 },
      { baseAsset: 'UNI', quoteAsset: 'USDT', lastPrice: 12.5, volume24hUsd: 95_000_000 },
    ],
  );
  assert.equal(resolvedUni, 12.5);
  assert.equal(resolveWhaleAssetUsdPrice('USDC', [], []), 1);

  // 2. Period baseline rollover in syncPortfolioAndPositions (/api/state) updates and persists daily/weekly baselines
  dbModule.resetTradingSession('PAPER');
  const seeded = dbModule.getPortfolioSummary();
  dbModule.savePortfolioSummary({
    ...seeded,
    realizedPnlUsd: 2_500,
    totalEquityUsd: seeded.initialEquityUsd + 2_500,
    dailyBaselineDateUtc: '2020-01-01',
    dailyBaselineEquityUsd: 10_000,
    weeklyBaselineIsoWeek: '2020-W01',
    weeklyBaselineEquityUsd: 10_000,
  });

  const stateRes = await fetch(`${baseUrl}/api/portfolio`);
  assert.equal(stateRes.status, 200);
  const stateJson = (await stateRes.json()) as {
    portfolio: {
      dailyBaselineDateUtc?: string;
      weeklyBaselineIsoWeek?: string;
      dailyPnlPct: number;
      weeklyPnlPct: number;
    };
  };
  assert.notEqual(stateJson.portfolio.dailyBaselineDateUtc, '2020-01-01');
  assert.notEqual(stateJson.portfolio.weeklyBaselineIsoWeek, '2020-W01');
  assert.equal(stateJson.portfolio.dailyPnlPct, 0);
  assert.equal(stateJson.portfolio.weeklyPnlPct, 0);

  const persisted = dbModule.getPortfolioSummary();
  assert.equal(persisted.dailyBaselineDateUtc, stateJson.portfolio.dailyBaselineDateUtc);
  assert.equal(persisted.weeklyBaselineIsoWeek, stateJson.portfolio.weeklyBaselineIsoWeek);

  // 3. POST /api/orders idempotency collision & rejected-key retry never crash SQLite UNIQUE constraint
  const feedTickers = marketFeed.getTickers();
  const btcIdx = feedTickers.findIndex(
    (t) => t.symbol === 'BTC/USDT' && t.marketType === 'PERPETUAL' && t.exchange === 'Binance',
  );
  assert.ok(btcIdx >= 0);
  const prevBtc = feedTickers[btcIdx];
  feedTickers[btcIdx] = {
    ...prevBtc,
    lastPrice: 91_000,
    bidPrice: 90_995,
    askPrice: 91_005,
    dataStatus: 'LIVE_EXCHANGE',
    tradingStatus: 'TRADING',
    timestampUtc: Date.now(),
  };

  try {
    // 3a. First rejected order with a fixed idempotencyKey
    const rej1 = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey: 'AUDIT-IDEM-RETRY-KEY',
        symbol: 'BTC/USDT',
        marketType: 'PERPETUAL',
        exchange: 'Binance',
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: 91_000,
        stopLoss: 89_000,
        takeProfit: 91_200, // weak R:R -> rejected
        leverage: 2,
      }),
    });
    assert.equal(rej1.status, 400);

    // 3b. Retrying a still-rejected order with the SAME idempotencyKey returns clean 400 (no SQLite crash)
    const rej2 = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey: 'AUDIT-IDEM-RETRY-KEY',
        symbol: 'BTC/USDT',
        marketType: 'PERPETUAL',
        exchange: 'Binance',
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: 91_000,
        stopLoss: 89_000,
        takeProfit: 91_250,
        leverage: 2,
      }),
    });
    assert.equal(rej2.status, 400);

    // 3c. Fixing parameters and retrying the SAME idempotencyKey succeeds cleanly (HTTP 200)
    const fill1 = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey: 'AUDIT-IDEM-RETRY-KEY',
        symbol: 'BTC/USDT',
        marketType: 'PERPETUAL',
        exchange: 'Binance',
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: 91_000,
        stopLoss: 89_500,
        takeProfit: 95_000,
        leverage: 2,
      }),
    });
    assert.equal(fill1.status, 200);

    // 3d. Replaying the already-filled idempotencyKey returns clean HTTP 409 duplicateIdempotency (no SQLite crash)
    const replay = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey: 'AUDIT-IDEM-RETRY-KEY',
        symbol: 'BTC/USDT',
        marketType: 'PERPETUAL',
        exchange: 'Binance',
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: 91_000,
        stopLoss: 89_500,
        takeProfit: 95_000,
        leverage: 2,
      }),
    });
    assert.equal(replay.status, 409);
    const replayJson = (await replay.json()) as { duplicateIdempotency?: boolean };
    assert.equal(replayJson.duplicateIdempotency, true);
  } finally {
    feedTickers[btcIdx] = prevBtc;
  }
});

test('stripOuterTransactionSql & runPostgresMigrationsOnClient prevent nested BEGIN/COMMIT inside migration transactions', async () => {
  const { stripOuterTransactionSql, runPostgresMigrationsOnClient } = await import(
    '../server/dbAdapter.ts'
  );
  const { withPgRepoTransaction } = await import('../server/pgRepository.ts');

  const rawSql = `
    -- Comment header
    BEGIN;
    CREATE TABLE IF NOT EXISTS sample_mig (id TEXT PRIMARY KEY);
    COMMIT;
  `;
  const stripped = stripOuterTransactionSql(rawSql);
  assert.ok(!/^\s*BEGIN\b/i.test(stripped));
  assert.ok(!/\bCOMMIT\s*;?\s*$/i.test(stripped));
  assert.ok(stripped.includes('CREATE TABLE IF NOT EXISTS sample_mig'));

  const executedSql: string[] = [];
  const mockPg = {
    async query<T>(sql: string): Promise<{ rows: T[]; rowCount: number }> {
      const trimmed = sql.trim();
      executedSql.push(trimmed);
      if (trimmed.startsWith('SELECT version FROM schema_migrations')) {
        return { rows: [] as T[], rowCount: 0 };
      }
      return { rows: [] as T[], rowCount: 0 };
    },
  };

  const res = await withPgRepoTransaction(mockPg, (client) =>
    runPostgresMigrationsOnClient(
      client,
      path.join(process.cwd(), 'server', 'migrations', 'postgres'),
    ),
  );
  assert.equal(res.appliedVersions.length, 4);
  assert.equal(res.currentVersion, 4);

  let txDepth = 0;
  for (const stmt of executedSql) {
    if (stmt === 'BEGIN') {
      txDepth += 1;
      assert.equal(txDepth, 1, 'Nested BEGIN statement detected during migration');
    } else if (stmt === 'COMMIT' || stmt === 'ROLLBACK') {
      txDepth -= 1;
      assert.equal(txDepth, 0, 'Unbalanced COMMIT/ROLLBACK statement detected');
    } else if (txDepth > 0) {
      assert.equal(
        /^\s*BEGIN\b/im.test(stmt),
        false,
        `Migration DDL leaked standalone BEGIN: ${stmt.slice(0, 60)}`,
      );
      assert.equal(
        /^\s*COMMIT\b/im.test(stmt),
        false,
        `Migration DDL leaked standalone COMMIT: ${stmt.slice(0, 60)}`,
      );
    }
  }
  assert.equal(txDepth, 0);
});

test('Gemini AI integration uses supported models, v1beta for Live/TTS/Decisions, and no scheduling alongside ThinkingLevel', async () => {
  const { GEMINI_MODELS, parseValidatedSynthesisJson } = await import(
    '../server/geminiService.ts'
  );

  assert.equal(GEMINI_MODELS.synthesisPrimary, 'gemini-4-hydrogen');
  assert.equal(GEMINI_MODELS.synthesisFallback, 'gemini-3.5-flash-lite');
  assert.equal(GEMINI_MODELS.copilotPrimary, 'gemini-4-hydrogen');
  assert.equal(GEMINI_MODELS.copilotFallback, 'gemini-3.5-flash-lite');
  assert.equal(GEMINI_MODELS.tts, 'gemini-3.8-flash-lite-tts');
  assert.equal(GEMINI_MODELS.liveVoice, 'gemini-4-live');
  assert.equal(GEMINI_MODELS.decisions, 'gemini-decision-1');
  assert.equal(GEMINI_MODELS.embedding, 'gemini-embedding-2');

  const geminiSrc = fs.readFileSync(
    path.join(process.cwd(), 'server', 'geminiService.ts'),
    'utf8',
  );
  assert.equal(geminiSrc.includes('gemini-3.1-flash-lite'), false);
  assert.equal(geminiSrc.includes('gemini-3.8-live-extended-thinking'), false);
  assert.equal(geminiSrc.includes('FunctionResponseScheduling'), false);

  const parsed = parseValidatedSynthesisJson(
    '```json\n{"executiveThesis":"Strong HTF bull trend","regimeAssessment":"Hurst persistent","keyRisks":["Funding elevated"],"recommendedAction":"FOLLOW_SIGNAL"}\n```',
    'fallback',
    'BULL',
  );
  assert.equal(parsed.recommendedAction, 'FOLLOW_SIGNAL');
  assert.deepEqual(parsed.keyRisks, ['Funding elevated']);
});

