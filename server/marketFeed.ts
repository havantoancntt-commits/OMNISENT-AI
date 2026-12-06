import WebSocket from 'ws';
import { computeAllIndicators, detectMarketRegime } from '../src/engine/indicators.ts';
import {
  mergeLiveTickIntoCandles,
  validateCandleSeriesIntegrity,
  validateLiveQuoteTick,
} from '../src/engine/priceFeedGuard.ts';
import {
  getSmartPriceDecimals,
  type MarketDirectoryEntry,
  normalizeSymbolInput,
  parseMarketSearchQuery,
  searchMarketDirectory,
} from '../src/engine/symbolSearch.ts';
import {
  evictDynamicPairConfigsPreservingPinned,
  makePositionPairKey,
} from '../src/engine/positionMetrics.ts';
import type {
  Candle,
  DataSourceStatus,
  DerivativeOiPoint,
  ExchangeTradePrint,
  MarketRegime,
  MarketTicker,
  MarketType,
  OrderBookLevel,
  OrderBookSnapshot,
  Position,
  WhalePositioningRatioPoint,
} from '../src/engine/types.ts';

const ALLOWED_CANDLE_INTERVALS = new Set(['1m', '5m', '15m', '30m', '1h', '4h', '1d']);
const VALID_SYMBOL_PATTERN = /^[A-Z0-9]{1,12}(?:[/-][A-Z0-9]{1,10})?$/;

export function isValidMarketInterval(interval: string): boolean {
  return ALLOWED_CANDLE_INTERVALS.has(interval.trim().toLowerCase());
}

export function sanitizeMarketSymbolInput(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned || cleaned.length > 24) return null;
  if (/[?#&%\\\s]|(\.\.)/.test(cleaned)) return null;
  if (!VALID_SYMBOL_PATTERN.test(cleaned)) return null;
  return normalizeSymbolInput(cleaned);
}

interface UniversePairConfig {
  symbol: string;
  base: string;
  quote: string;
  exchange: 'Binance' | 'Bybit' | 'OKX' | 'Kraken' | 'Coinbase Advanced';
  exchangeId: 'binance' | 'bybit' | 'okx' | 'kraken' | 'coinbase';
  marketType: MarketType;
  nativeSymbol: string;
  maxLeverage: number;
}

export interface ExchangeProbeTelemetry {
  exchangeId: string;
  apiStatus: 'OPERATIONAL' | 'DEGRADED' | 'UNREACHABLE';
  wsStatus: 'CONNECTED' | 'RECONNECTING' | 'FALLBACK_POLLING' | 'OFFLINE';
  apiLatencyMs: number;
  lastSyncUtc: string;
  dataHealth: 'HEALTHY' | 'DEGRADED' | 'UNKNOWN';
}

const MARKET_UNIVERSE: UniversePairConfig[] = [
  { symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', exchange: 'Binance', exchangeId: 'binance', marketType: 'PERPETUAL', nativeSymbol: 'BTCUSDT', maxLeverage: 20 },
  { symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', exchange: 'Binance', exchangeId: 'binance', marketType: 'SPOT', nativeSymbol: 'BTCUSDT', maxLeverage: 1 },
  { symbol: 'ETH/USDT', base: 'ETH', quote: 'USDT', exchange: 'Binance', exchangeId: 'binance', marketType: 'PERPETUAL', nativeSymbol: 'ETHUSDT', maxLeverage: 20 },
  { symbol: 'ETH/USDT', base: 'ETH', quote: 'USDT', exchange: 'OKX', exchangeId: 'okx', marketType: 'SPOT', nativeSymbol: 'ETH-USDT', maxLeverage: 1 },
  { symbol: 'SOL/USDT', base: 'SOL', quote: 'USDT', exchange: 'Bybit', exchangeId: 'bybit', marketType: 'PERPETUAL', nativeSymbol: 'SOLUSDT', maxLeverage: 15 },
  { symbol: 'SOL/USDT', base: 'SOL', quote: 'USDT', exchange: 'Binance', exchangeId: 'binance', marketType: 'SPOT', nativeSymbol: 'SOLUSDT', maxLeverage: 1 },
  { symbol: 'BNB/USDT', base: 'BNB', quote: 'USDT', exchange: 'Binance', exchangeId: 'binance', marketType: 'PERPETUAL', nativeSymbol: 'BNBUSDT', maxLeverage: 15 },
  { symbol: 'XRP/USDT', base: 'XRP', quote: 'USDT', exchange: 'Binance', exchangeId: 'binance', marketType: 'PERPETUAL', nativeSymbol: 'XRPUSDT', maxLeverage: 10 },
  { symbol: 'AVAX/USDT', base: 'AVAX', quote: 'USDT', exchange: 'Bybit', exchangeId: 'bybit', marketType: 'PERPETUAL', nativeSymbol: 'AVAXUSDT', maxLeverage: 10 },
  { symbol: 'LINK/USD', base: 'LINK', quote: 'USD', exchange: 'Coinbase Advanced', exchangeId: 'coinbase', marketType: 'SPOT', nativeSymbol: 'LINK-USD', maxLeverage: 1 },
  { symbol: 'SUI/USDT', base: 'SUI', quote: 'USDT', exchange: 'OKX', exchangeId: 'okx', marketType: 'PERPETUAL', nativeSymbol: 'SUI-USDT-SWAP', maxLeverage: 10 },
  { symbol: 'TON/USDT', base: 'TON', quote: 'USDT', exchange: 'Binance', exchangeId: 'binance', marketType: 'SPOT', nativeSymbol: 'TONUSDT', maxLeverage: 1 },
  { symbol: 'ADA/USDT', base: 'ADA', quote: 'USDT', exchange: 'Kraken', exchangeId: 'kraken', marketType: 'SPOT', nativeSymbol: 'ADAUSDT', maxLeverage: 1 },
  { symbol: 'DOGE/USDT', base: 'DOGE', quote: 'USDT', exchange: 'Binance', exchangeId: 'binance', marketType: 'PERPETUAL', nativeSymbol: 'DOGEUSDT', maxLeverage: 10 },
  { symbol: 'NEAR/USDT', base: 'NEAR', quote: 'USDT', exchange: 'Binance', exchangeId: 'binance', marketType: 'PERPETUAL', nativeSymbol: 'NEARUSDT', maxLeverage: 10 },
  { symbol: 'ARB/USDT', base: 'ARB', quote: 'USDT', exchange: 'OKX', exchangeId: 'okx', marketType: 'PERPETUAL', nativeSymbol: 'ARB-USDT-SWAP', maxLeverage: 10 },
  { symbol: 'AAVE/USDT', base: 'AAVE', quote: 'USDT', exchange: 'Binance', exchangeId: 'binance', marketType: 'SPOT', nativeSymbol: 'AAVEUSDT', maxLeverage: 1 },
  { symbol: 'INJ/USDT', base: 'INJ', quote: 'USDT', exchange: 'Bybit', exchangeId: 'bybit', marketType: 'PERPETUAL', nativeSymbol: 'INJUSDT', maxLeverage: 10 },
  { symbol: 'DOT/USDT', base: 'DOT', quote: 'USDT', exchange: 'Kraken', exchangeId: 'kraken', marketType: 'SPOT', nativeSymbol: 'DOTUSDT', maxLeverage: 1 },
  { symbol: 'LTC/USD', base: 'LTC', quote: 'USD', exchange: 'Coinbase Advanced', exchangeId: 'coinbase', marketType: 'SPOT', nativeSymbol: 'LTC-USD', maxLeverage: 1 },
];

const MAX_CANDLE_CACHE_ENTRIES = 160;
const MAX_ORDERBOOK_CACHE_ENTRIES = 120;
const hostCircuitState = new Map<string, { consecutiveFailures: number; openUntilMs: number }>();

function setBoundedMapEntry<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 6500): Promise<{ ok: boolean; data: T | null; latencyMs: number }> {
  const t0 = Date.now();
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    host = '';
  }
  const now = Date.now();
  const circuit = host ? hostCircuitState.get(host) : undefined;
  if (circuit && circuit.openUntilMs > now) {
    return { ok: false, data: null, latencyMs: 1 };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      if (host && (res.status === 429 || res.status === 451 || res.status >= 500)) {
        const nextFails = (circuit?.consecutiveFailures ?? 0) + 1;
        const threshold = res.status === 451 ? 2 : 4;
        const cooldownMs = res.status === 451 ? 30_000 : 15_000;
        hostCircuitState.set(host, {
          consecutiveFailures: nextFails,
          openUntilMs: nextFails >= threshold ? Date.now() + cooldownMs : 0,
        });
      }
      return { ok: false, data: null, latencyMs };
    }
    if (host && circuit) {
      hostCircuitState.delete(host);
    }
    const data = (await res.json()) as T;
    return { ok: true, data, latencyMs };
  } catch {
    if (host) {
      const nextFails = (circuit?.consecutiveFailures ?? 0) + 1;
      hostCircuitState.set(host, {
        consecutiveFailures: nextFails,
        openUntilMs: nextFails >= 4 ? Date.now() + 15_000 : 0,
      });
    }
    return { ok: false, data: null, latencyMs: Date.now() - t0 };
  } finally {
    clearTimeout(timer);
  }
}

function computeLiquidityScore(volume24hUsd: number, spreadBps: number): number {
  const volPts =
    volume24hUsd <= 0
      ? 0
      : Math.min(65, Math.max(8, Math.round((Math.log10(Math.max(10_000, volume24hUsd)) - 4) * 12.5)));
  const spreadPts =
    spreadBps <= 0
      ? 0
      : spreadBps <= 1.5
        ? 35
        : spreadBps <= 4
          ? 30
          : spreadBps <= 10
            ? 23
            : spreadBps <= 25
              ? 14
              : 6;
  return Math.max(0, Math.min(100, volPts + spreadPts));
}

function normalizePricePrecision(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0.01;
  if (price < 0.0001) return 0.00000001;
  if (price < 0.01) return 0.000001;
  if (price < 2) return 0.0001;
  if (price < 100) return 0.001;
  return 0.01;
}

function tickerKey(symbol: string, marketType: MarketType, exchange?: string): string {
  return `${symbol.toUpperCase()}|${marketType}|${(exchange ?? '').toUpperCase()}`;
}

export function safeDisposeWebSocket(ws: WebSocket): void {
  try {
    ws.removeAllListeners();
    // Re-attach error listener after removeAllListeners() so terminate() during CONNECTING
    // ("WebSocket was closed before the connection was established") cannot crash Node.js.
    ws.on('error', () => {
      // ignore teardown errors
    });
    if (ws.readyState !== WebSocket.CLOSED) {
      ws.terminate();
    }
  } catch {
    // ignore
  }
}

export class MarketFeedManager {
  private tickers: MarketTicker[] = [];
  private dynamicConfigs: UniversePairConfig[] = [];
  private pinnedPairKeys = new Set<string>();
  private marketDirectory: MarketDirectoryEntry[] = [];
  private candleCache = new Map<
    string,
    { candles: Candle[]; fetchedAt: number; status: DataSourceStatus; source: string }
  >();
  private inFlightCandles = new Map<
    string,
    Promise<{ candles: Candle[]; status: DataSourceStatus; source: string }>
  >();
  private orderBookCache = new Map<string, { book: OrderBookSnapshot; fetchedAt: number }>();
  private inFlightOrderBooks = new Map<string, Promise<OrderBookSnapshot>>();
  private orderBookHistory = new Map<string, OrderBookSnapshot[]>();
  private tradeTapeCache = new Map<string, { trades: ExchangeTradePrint[]; fetchedAt: number }>();
  private inFlightTradeTape = new Map<string, Promise<ExchangeTradePrint[]>>();
  private positioningCache = new Map<string, { points: WhalePositioningRatioPoint[]; fetchedAt: number }>();
  private inFlightPositioning = new Map<string, Promise<WhalePositioningRatioPoint[]>>();
  private oiObservedHistory = new Map<string, DerivativeOiPoint[]>();
  private oiHistApiCache = new Map<string, { points: DerivativeOiPoint[]; fetchedAt: number }>();
  private inFlightOiHist = new Map<string, Promise<DerivativeOiPoint[]>>();
  private coinbaseStatsCache = new Map<string, { open: string; high: string; low: string; last: string; volume: string; fetchedAt: number }>();
  private exchangeTelemetry = new Map<string, ExchangeProbeTelemetry>();
  private wsSockets = new Map<string, WebSocket>();
  private wsReconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private wsPingTimers = new Map<string, ReturnType<typeof setInterval>>();
  private wsLastMsgMs = new Map<string, number>();
  private wsStreamSignatures = new Map<string, string>();
  private wsStarted = false;
  private priceDirty = false;
  private lastProbeMs = 0;
  private lastSuccessRefreshMs = 0;
  private refreshing = false;
  private refreshInFlight: Promise<void> | null = null;
  private lastWsEventMeta = new Map<
    string,
    { eventTimeMs: number; localMs: number; lastPrice: number; bidPrice: number; askPrice: number }
  >();

  private recordOiSnapshot(
    symbol: string,
    marketType: MarketType,
    exchange: string,
    openInterestUsd: number | null,
    fundingRatePct: number | null,
    price: number,
    timestampMs: number,
  ): void {
    if (
      (marketType !== 'PERPETUAL' && marketType !== 'FUTURES') ||
      !openInterestUsd ||
      !Number.isFinite(openInterestUsd) ||
      openInterestUsd <= 0
    ) {
      return;
    }
    const key = tickerKey(symbol, marketType, exchange);
    const existing = this.oiObservedHistory.get(key) ?? [];
    const last = existing[existing.length - 1];
    if (
      last &&
      timestampMs - last.timestamp < 20_000 &&
      Math.abs(openInterestUsd - last.openInterestUsd) / Math.max(1, last.openInterestUsd) < 0.0025
    ) {
      return;
    }
    const nextPoint: DerivativeOiPoint = {
      timestamp: Math.max(timestampMs, last ? last.timestamp + 1 : timestampMs),
      openInterestUsd: Math.round(openInterestUsd),
      fundingRatePct,
      price: price > 0 ? price : undefined,
    };
    const next = existing.length >= 96 ? [...existing.slice(-95), nextPoint] : [...existing, nextPoint];
    setBoundedMapEntry(this.oiObservedHistory, key, next, 240);
  }

  constructor() {
    this.initEmptyUniverse();
  }

  public getFeedAgeMs(): number {
    if (this.lastSuccessRefreshMs <= 0) return Number.POSITIVE_INFINITY;
    return Math.max(0, Date.now() - this.lastSuccessRefreshMs);
  }

  public setPinnedPairs(
    pairs: ReadonlyArray<Pick<Position, 'symbol' | 'marketType'>>,
  ): void {
    const nextPinned = new Set<string>();
    for (const p of pairs) {
      nextPinned.add(makePositionPairKey(p.symbol, p.marketType));
    }
    this.pinnedPairKeys = nextPinned;
  }

  public async ensurePinnedPairsActivated(
    pairs: ReadonlyArray<Pick<Position, 'symbol' | 'marketType' | 'exchange'>>,
  ): Promise<void> {
    this.setPinnedPairs(pairs);
    if (pairs.length === 0) return;

    const seen = new Set<string>();
    const tasks: Array<Promise<void>> = [];
    for (const pos of pairs) {
      const key = `${pos.symbol.toUpperCase()}|${pos.marketType}|${pos.exchange.toUpperCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      tasks.push(
        (async () => {
          const existing = this.getTicker(pos.symbol, pos.marketType, pos.exchange);
          if (!existing || existing.lastPrice <= 0) {
            await this.activatePair(pos.symbol, pos.marketType, pos.exchange);
          }
          const after = this.getTicker(pos.symbol, pos.marketType, pos.exchange);
          if (!after || after.lastPrice <= 0 || after.dataStatus !== 'LIVE_EXCHANGE') {
            await this.refreshPairQuote(pos.symbol, pos.marketType, pos.exchange);
          }
        })(),
      );
    }

    await Promise.allSettled(tasks);
  }

  private initEmptyUniverse(): void {
    const now = Date.now();
    this.tickers = MARKET_UNIVERSE.map((cfg) => ({
      symbol: cfg.symbol,
      baseAsset: cfg.base,
      quoteAsset: cfg.quote,
      exchange: cfg.exchange,
      marketType: cfg.marketType,
      lastPrice: 0,
      bidPrice: 0,
      askPrice: 0,
      change24hPct: 0,
      high24h: 0,
      low24h: 0,
      volume24hUsd: 0,
      openInterestUsd: null,
      fundingRatePct: null,
      spreadBps: 0,
      volatility24hPct: 0,
      rsi14: null,
      regime: 'UNKNOWN_REGIME',
      liquidityScore: 0,
      dataStatus: 'UNAVAILABLE',
      sourceLabel: `${cfg.exchange} REST (Pending Sync)`,
      timestampUtc: now,
      latencyMs: 0,
      tickSize: 0.01,
      lotSize: 0.001,
      minOrderUsd: 10,
      maxLeverage: cfg.maxLeverage,
      tradingStatus: 'TRADING',
    }));
  }

  private resolveWsStatusForExchange(exchangeId: string, apiOk: boolean): ExchangeProbeTelemetry['wsStatus'] {
    const now = Date.now();
    if (exchangeId === 'binance') {
      const fapiAge = now - (this.wsLastMsgMs.get('binance_fapi') ?? 0);
      const spotAge = now - (this.wsLastMsgMs.get('binance_spot') ?? 0);
      if (fapiAge < 15_000 || spotAge < 15_000) return 'CONNECTED';
      if (this.wsStarted) return 'RECONNECTING';
    } else if (exchangeId === 'bybit' || exchangeId === 'okx') {
      const age = now - (this.wsLastMsgMs.get(exchangeId) ?? 0);
      if (age < 15_000) return 'CONNECTED';
      if (this.wsStarted) return 'RECONNECTING';
    }
    return apiOk ? 'FALLBACK_POLLING' : 'OFFLINE';
  }

  private setExchangeProbe(
    exchangeId: string,
    ok: boolean,
    latencyMs: number,
  ): void {
    this.exchangeTelemetry.set(exchangeId, {
      exchangeId,
      apiStatus: ok ? (latencyMs > 1800 ? 'DEGRADED' : 'OPERATIONAL') : 'UNREACHABLE',
      wsStatus: this.resolveWsStatusForExchange(exchangeId, ok),
      apiLatencyMs: latencyMs,
      lastSyncUtc: new Date().toISOString(),
      dataHealth: ok ? (latencyMs > 1800 ? 'DEGRADED' : 'HEALTHY') : 'UNKNOWN',
    });
  }

  public getExchangeTelemetry(): ExchangeProbeTelemetry[] {
    return Array.from(this.exchangeTelemetry.values()).map((t) => {
      const wsStatus = this.resolveWsStatusForExchange(t.exchangeId, t.apiStatus !== 'UNREACHABLE');
      return {
        ...t,
        wsStatus,
      };
    });
  }

  public consumePriceDirty(): boolean {
    const dirty = this.priceDirty;
    this.priceDirty = false;
    return dirty;
  }

  public applyLiveQuoteTick(params: {
    exchangeId: UniversePairConfig['exchangeId'];
    marketType?: MarketType;
    nativeSymbol: string;
    lastPrice?: number;
    bidPrice?: number;
    askPrice?: number;
    high24h?: number;
    low24h?: number;
    change24hPct?: number;
    volume24hUsd?: number;
    fundingRatePct?: number | null;
    openInterestUsd?: number | null;
    sourceLabel: string;
    eventTimeMs?: number;
  }): boolean {
    const now = Date.now();
    const nativeUpper = params.nativeSymbol.toUpperCase();
    const matchingCfgs = this.getActiveConfigs().filter(
      (c) =>
        c.exchangeId === params.exchangeId &&
        c.nativeSymbol.toUpperCase() === nativeUpper &&
        (!params.marketType || c.marketType === params.marketType),
    );
    if (matchingCfgs.length === 0) return false;

    let applied = false;
    for (const cfg of matchingCfgs) {
      const idx = this.tickers.findIndex(
        (t) =>
          t.symbol.toUpperCase() === cfg.symbol.toUpperCase() &&
          t.marketType === cfg.marketType &&
          t.exchange.toUpperCase() === cfg.exchange.toUpperCase(),
      );
      if (idx < 0) continue;
      const prev = this.tickers[idx];
      const bid = params.bidPrice && params.bidPrice > 0 ? params.bidPrice : prev.bidPrice;
      const ask = params.askPrice && params.askPrice > 0 ? params.askPrice : prev.askPrice;
      const derivedLast =
        params.lastPrice && params.lastPrice > 0
          ? params.lastPrice
          : bid > 0 && ask >= bid
            ? Number(((bid + ask) / 2).toFixed(Math.min(10, getSmartPriceDecimals(bid) + 1)))
            : prev.lastPrice;

      const validation = validateLiveQuoteTick({
        lastPrice: derivedLast,
        bidPrice: bid,
        askPrice: ask,
        prevPrice: prev.lastPrice,
        prevTimestampMs: prev.timestampUtc,
        timestampMs: now,
      });
      if (!validation.valid) continue;

      const metaKey = `${cfg.exchangeId}|${cfg.marketType}|${cfg.nativeSymbol}`;
      const prevMeta = this.lastWsEventMeta.get(metaKey);
      if (prevMeta) {
        if (
          params.eventTimeMs &&
          params.eventTimeMs > 0 &&
          prevMeta.eventTimeMs > 0 &&
          params.eventTimeMs + 1500 < prevMeta.eventTimeMs
        ) {
          // Out-of-order stale frame behind already-processed exchange clock
          continue;
        }
        if (
          now - prevMeta.localMs < 80 &&
          prevMeta.lastPrice === derivedLast &&
          prevMeta.bidPrice === bid &&
          prevMeta.askPrice === ask
        ) {
          // Sub-80ms identical duplicate tick
          continue;
        }
      }
      setBoundedMapEntry(
        this.lastWsEventMeta,
        metaKey,
        {
          eventTimeMs: params.eventTimeMs && params.eventTimeMs > 0 ? params.eventTimeMs : prevMeta?.eventTimeMs ?? 0,
          localMs: now,
          lastPrice: derivedLast,
          bidPrice: bid,
          askPrice: ask,
        },
        320,
      );

      const finalBid = bid > 0 ? bid : derivedLast;
      const finalAsk = ask >= finalBid ? ask : derivedLast;
      const spreadBps = validation.spreadBps > 0 ? validation.spreadBps : prev.spreadBps;
      const nextHigh24 = Math.max(prev.high24h, derivedLast, params.high24h ?? 0);
      const nextLow24 =
        prev.low24h > 0
          ? Math.min(prev.low24h, derivedLast, params.low24h && params.low24h > 0 ? params.low24h : prev.low24h)
          : params.low24h && params.low24h > 0
            ? Math.min(params.low24h, derivedLast)
            : derivedLast;
      const volPct =
        derivedLast > 0 && nextHigh24 >= nextLow24
          ? Number((((nextHigh24 - nextLow24) / derivedLast) * 100).toFixed(2))
          : prev.volatility24hPct;
      const nextVol24Usd =
        params.volume24hUsd && params.volume24hUsd > 0 ? Math.round(params.volume24hUsd) : prev.volume24hUsd;
      const computedLatency =
        params.eventTimeMs && params.eventTimeMs > 0
          ? Math.max(12, Math.min(950, now - params.eventTimeMs))
          : Math.min(prev.latencyMs > 0 ? prev.latencyMs : 55, 120);

      this.tickers[idx] = {
        ...prev,
        lastPrice: derivedLast,
        bidPrice: finalBid,
        askPrice: finalAsk,
        spreadBps,
        high24h: nextHigh24,
        low24h: nextLow24,
        change24hPct:
          params.change24hPct !== undefined && Number.isFinite(params.change24hPct)
            ? Number(params.change24hPct.toFixed(2))
            : prev.change24hPct,
        volume24hUsd: nextVol24Usd,
        volatility24hPct: volPct,
        liquidityScore: computeLiquidityScore(nextVol24Usd, spreadBps) || prev.liquidityScore,
        fundingRatePct:
          params.fundingRatePct !== undefined ? params.fundingRatePct : prev.fundingRatePct,
        openInterestUsd:
          params.openInterestUsd !== undefined ? params.openInterestUsd : prev.openInterestUsd,
        dataStatus: 'LIVE_EXCHANGE',
        sourceLabel: params.sourceLabel,
        timestampUtc: now,
        latencyMs: computedLatency,
        tickSize: normalizePricePrecision(derivedLast),
      };

      this.recordOiSnapshot(
        cfg.symbol,
        cfg.marketType,
        cfg.exchange,
        this.tickers[idx].openInterestUsd,
        this.tickers[idx].fundingRatePct,
        derivedLast,
        now,
      );

      // Stitch live tick onto active cached candles so charts & indicators reflect sub-second ticks
      const cachePrefix = `${cfg.symbol.toUpperCase()}|${cfg.marketType}|${cfg.exchange.toUpperCase()}|`;
      for (const [cKey, cached] of this.candleCache.entries()) {
        if (!cKey.startsWith(cachePrefix) || cached.candles.length === 0) continue;
        const iv = cKey.slice(cachePrefix.length);
        cached.candles = mergeLiveTickIntoCandles(cached.candles, derivedLast, now, iv);
      }

      applied = true;
      this.priceDirty = true;
    }

    return applied;
  }

  public startRealtimeStreams(): void {
    if (
      this.wsStarted ||
      process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.OMNISENT_SKIP_LISTEN
    ) {
      return;
    }
    this.wsStarted = true;
    this.syncRealtimeStreamSubscriptions();
  }

  private syncRealtimeStreamSubscriptions(): void {
    if (!this.wsStarted) return;
    this.connectBinanceStream('binance_fapi', 'PERPETUAL');
    this.connectBinanceStream('binance_spot', 'SPOT');
    this.connectBybitStream();
    this.connectOkxStream();
  }

  private clearStreamTimers(streamKey: string): void {
    const t = this.wsReconnectTimers.get(streamKey);
    if (t) {
      clearTimeout(t);
      this.wsReconnectTimers.delete(streamKey);
    }
    const p = this.wsPingTimers.get(streamKey);
    if (p) {
      clearInterval(p);
      this.wsPingTimers.delete(streamKey);
    }
  }

  private scheduleStreamReconnect(streamKey: string, reconnectFn: () => void, delayMs = 3500): void {
    if (!this.wsStarted) return;
    this.clearStreamTimers(streamKey);
    this.wsReconnectTimers.set(
      streamKey,
      setTimeout(() => {
        reconnectFn();
      }, delayMs),
    );
  }

  private connectBinanceStream(streamKey: 'binance_fapi' | 'binance_spot', marketType: MarketType): void {
    const pairs = Array.from(
      new Set(
        this.getActiveConfigs()
          .filter((c) => c.exchangeId === 'binance' && c.marketType === marketType)
          .map((c) => c.nativeSymbol.toLowerCase()),
      ),
    );
    if (pairs.length === 0) return;

    const streams: string[] = [];
    for (const sym of pairs) {
      streams.push(`${sym}@bookTicker`);
      if (marketType === 'PERPETUAL') {
        streams.push(`${sym}@markPrice@1s`);
      }
    }
    const sig = streams.join('/');
    const existing = this.wsSockets.get(streamKey);
    if (existing && this.wsStreamSignatures.get(streamKey) === sig && existing.readyState <= WebSocket.OPEN) {
      return;
    }
    if (existing) {
      safeDisposeWebSocket(existing);
      this.wsSockets.delete(streamKey);
    }
    this.clearStreamTimers(streamKey);
    this.wsStreamSignatures.set(streamKey, sig);

    const host =
      marketType === 'PERPETUAL'
        ? 'wss://fstream.binance.com/stream'
        : 'wss://stream.binance.com:9443/stream';
    const url = `${host}?streams=${sig}`;

    try {
      const ws = new WebSocket(url, { handshakeTimeout: 8000 });
      this.wsSockets.set(streamKey, ws);

      ws.on('message', (raw) => {
        this.wsLastMsgMs.set(streamKey, Date.now());
        try {
          const parsed = JSON.parse(raw.toString()) as {
            stream?: string;
            data?: {
              s?: string;
              b?: string;
              a?: string;
              p?: string;
              r?: string;
              E?: number;
            };
          };
          const d = parsed.data;
          if (!d?.s) return;
          if (parsed.stream?.endsWith('@bookTicker')) {
            const bid = Number(d.b);
            const ask = Number(d.a);
            if (bid > 0 && ask >= bid) {
              this.applyLiveQuoteTick({
                exchangeId: 'binance',
                marketType,
                nativeSymbol: d.s,
                bidPrice: bid,
                askPrice: ask,
                sourceLabel: marketType === 'PERPETUAL' ? 'Binance FAPI WS' : 'Binance Spot WS',
                eventTimeMs: d.E,
              });
            }
          } else if (parsed.stream?.includes('@markPrice') && marketType === 'PERPETUAL') {
            const mark = Number(d.p);
            const fr = Number(d.r);
            this.applyLiveQuoteTick({
              exchangeId: 'binance',
              marketType: 'PERPETUAL',
              nativeSymbol: d.s,
              lastPrice: mark > 0 ? mark : undefined,
              fundingRatePct: Number.isFinite(fr) ? Number((fr * 100).toFixed(4)) : undefined,
              sourceLabel: 'Binance FAPI WS',
              eventTimeMs: d.E,
            });
          }
        } catch {
          // ignore malformed frame
        }
      });

      ws.on('error', () => {
        // handled by close
      });

      ws.on('close', () => {
        if (this.wsSockets.get(streamKey) === ws) {
          this.wsSockets.delete(streamKey);
          this.scheduleStreamReconnect(streamKey, () => this.connectBinanceStream(streamKey, marketType));
        }
      });
    } catch {
      this.scheduleStreamReconnect(streamKey, () => this.connectBinanceStream(streamKey, marketType), 5000);
    }
  }

  private connectBybitStream(): void {
    const streamKey = 'bybit';
    const pairs = Array.from(
      new Set(
        this.getActiveConfigs()
          .filter((c) => c.exchangeId === 'bybit')
          .map((c) => `tickers.${c.nativeSymbol}`),
      ),
    );
    if (pairs.length === 0) return;

    const sig = pairs.join(',');
    const existing = this.wsSockets.get(streamKey);
    if (existing && this.wsStreamSignatures.get(streamKey) === sig && existing.readyState <= WebSocket.OPEN) {
      return;
    }
    if (existing) {
      safeDisposeWebSocket(existing);
      this.wsSockets.delete(streamKey);
    }
    this.clearStreamTimers(streamKey);
    this.wsStreamSignatures.set(streamKey, sig);

    try {
      const ws = new WebSocket('wss://stream.bybit.com/v5/public/linear', { handshakeTimeout: 8000 });
      this.wsSockets.set(streamKey, ws);

      ws.on('open', () => {
        for (let i = 0; i < pairs.length; i += 10) {
          ws.send(JSON.stringify({ op: 'subscribe', args: pairs.slice(i, i + 10) }));
        }
        const ping = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ op: 'ping' }));
          }
        }, 20_000);
        this.wsPingTimers.set(streamKey, ping);
      });

      ws.on('message', (raw) => {
        this.wsLastMsgMs.set(streamKey, Date.now());
        try {
          const parsed = JSON.parse(raw.toString()) as {
            topic?: string;
            ts?: number;
            data?: {
              symbol?: string;
              lastPrice?: string;
              bid1Price?: string;
              ask1Price?: string;
              highPrice24h?: string;
              lowPrice24h?: string;
              price24hPcnt?: string;
              turnover24h?: string;
              fundingRate?: string;
              openInterestValue?: string;
            };
          };
          const d = parsed.data;
          if (!parsed.topic?.startsWith('tickers.') || !d) return;
          const native = d.symbol || parsed.topic.slice('tickers.'.length);
          const fr = d.fundingRate !== undefined ? Number(d.fundingRate) : NaN;
          const oi = d.openInterestValue !== undefined ? Number(d.openInterestValue) : NaN;
          const pcnt = d.price24hPcnt !== undefined ? Number(d.price24hPcnt) : NaN;
          this.applyLiveQuoteTick({
            exchangeId: 'bybit',
            marketType: 'PERPETUAL',
            nativeSymbol: native,
            lastPrice: d.lastPrice ? Number(d.lastPrice) : undefined,
            bidPrice: d.bid1Price ? Number(d.bid1Price) : undefined,
            askPrice: d.ask1Price ? Number(d.ask1Price) : undefined,
            high24h: d.highPrice24h ? Number(d.highPrice24h) : undefined,
            low24h: d.lowPrice24h ? Number(d.lowPrice24h) : undefined,
            change24hPct: Number.isFinite(pcnt) ? pcnt * 100 : undefined,
            volume24hUsd: d.turnover24h ? Number(d.turnover24h) : undefined,
            fundingRatePct: Number.isFinite(fr) ? Number((fr * 100).toFixed(4)) : undefined,
            openInterestUsd: Number.isFinite(oi) && oi > 0 ? Math.round(oi) : undefined,
            sourceLabel: 'Bybit V5 WS',
            eventTimeMs: parsed.ts,
          });
        } catch {
          // ignore
        }
      });

      ws.on('error', () => {
        // handled on close
      });

      ws.on('close', () => {
        this.clearStreamTimers(streamKey);
        if (this.wsSockets.get(streamKey) === ws) {
          this.wsSockets.delete(streamKey);
          this.scheduleStreamReconnect(streamKey, () => this.connectBybitStream());
        }
      });
    } catch {
      this.scheduleStreamReconnect(streamKey, () => this.connectBybitStream(), 5000);
    }
  }

  private connectOkxStream(): void {
    const streamKey = 'okx';
    const pairs = Array.from(
      new Set(
        this.getActiveConfigs()
          .filter((c) => c.exchangeId === 'okx')
          .map((c) => c.nativeSymbol),
      ),
    );
    if (pairs.length === 0) return;

    const sig = pairs.join(',');
    const existing = this.wsSockets.get(streamKey);
    if (existing && this.wsStreamSignatures.get(streamKey) === sig && existing.readyState <= WebSocket.OPEN) {
      return;
    }
    if (existing) {
      safeDisposeWebSocket(existing);
      this.wsSockets.delete(streamKey);
    }
    this.clearStreamTimers(streamKey);
    this.wsStreamSignatures.set(streamKey, sig);

    try {
      const ws = new WebSocket('wss://ws.okx.com:8443/ws/v5/public', { handshakeTimeout: 8000 });
      this.wsSockets.set(streamKey, ws);

      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            op: 'subscribe',
            args: pairs.map((instId) => ({ channel: 'tickers', instId })),
          }),
        );
        const ping = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send('ping');
          }
        }, 22_000);
        this.wsPingTimers.set(streamKey, ping);
      });

      ws.on('message', (raw) => {
        this.wsLastMsgMs.set(streamKey, Date.now());
        const text = raw.toString();
        if (text === 'pong') return;
        try {
          const parsed = JSON.parse(text) as {
            arg?: { channel?: string; instId?: string };
            data?: Array<{
              instId: string;
              last: string;
              bidPx: string;
              askPx: string;
              open24h: string;
              high24h: string;
              low24h: string;
              volCcy24h: string;
              ts?: string;
            }>;
          };
          const d = parsed.data?.[0];
          if (!d?.instId) return;
          const isSwap = d.instId.endsWith('-SWAP');
          const last = Number(d.last);
          const open24 = Number(d.open24h);
          const volCcy = Number(d.volCcy24h);
          this.applyLiveQuoteTick({
            exchangeId: 'okx',
            marketType: isSwap ? 'PERPETUAL' : 'SPOT',
            nativeSymbol: d.instId,
            lastPrice: last,
            bidPrice: Number(d.bidPx),
            askPrice: Number(d.askPx),
            high24h: Number(d.high24h),
            low24h: Number(d.low24h),
            change24hPct: open24 > 0 && last > 0 ? ((last - open24) / open24) * 100 : undefined,
            volume24hUsd: volCcy > 0 ? (isSwap ? volCcy * last : volCcy) : undefined,
            sourceLabel: isSwap ? 'OKX V5 Swap WS' : 'OKX V5 Spot WS',
            eventTimeMs: d.ts ? Number(d.ts) : undefined,
          });
        } catch {
          // ignore
        }
      });

      ws.on('error', () => {
        // handled on close
      });

      ws.on('close', () => {
        this.clearStreamTimers(streamKey);
        if (this.wsSockets.get(streamKey) === ws) {
          this.wsSockets.delete(streamKey);
          this.scheduleStreamReconnect(streamKey, () => this.connectOkxStream());
        }
      });
    } catch {
      this.scheduleStreamReconnect(streamKey, () => this.connectOkxStream(), 5000);
    }
  }

  public async refreshPairQuote(
    symbol: string,
    marketType?: MarketType,
    exchange?: string,
  ): Promise<MarketTicker | undefined> {
    const cfg = this.findUniverseConfig(symbol, marketType, exchange);
    if (!cfg) return this.getTicker(symbol, marketType, exchange);

    if (cfg.exchangeId === 'binance') {
      const url =
        cfg.marketType === 'PERPETUAL'
          ? `https://fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=${encodeURIComponent(cfg.nativeSymbol)}`
          : `https://api.binance.com/api/v3/ticker/bookTicker?symbol=${encodeURIComponent(cfg.nativeSymbol)}`;
      const res = await fetchJsonWithTimeout<{ bidPrice?: string; askPrice?: string }>(url, 2200);
      if (res.ok && res.data) {
        const bid = Number(res.data.bidPrice);
        const ask = Number(res.data.askPrice);
        if (bid > 0 && ask >= bid) {
          this.applyLiveQuoteTick({
            exchangeId: 'binance',
            marketType: cfg.marketType,
            nativeSymbol: cfg.nativeSymbol,
            bidPrice: bid,
            askPrice: ask,
            sourceLabel: cfg.marketType === 'PERPETUAL' ? 'Binance FAPI Fast' : 'Binance Spot Fast',
            eventTimeMs: Date.now() - Math.min(250, res.latencyMs),
          });
        }
      }
    } else if (cfg.exchangeId === 'bybit') {
      const res = await fetchJsonWithTimeout<{
        retCode: number;
        result?: { list?: Array<{ lastPrice: string; bid1Price: string; ask1Price: string }> };
      }>(
        `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${encodeURIComponent(cfg.nativeSymbol)}`,
        2200,
      );
      const item = res.ok && res.data?.retCode === 0 ? res.data.result?.list?.[0] : undefined;
      if (item) {
        this.applyLiveQuoteTick({
          exchangeId: 'bybit',
          marketType: 'PERPETUAL',
          nativeSymbol: cfg.nativeSymbol,
          lastPrice: Number(item.lastPrice),
          bidPrice: Number(item.bid1Price),
          askPrice: Number(item.ask1Price),
          sourceLabel: 'Bybit V5 Fast',
          eventTimeMs: Date.now() - Math.min(250, res.latencyMs),
        });
      }
    } else if (cfg.exchangeId === 'okx') {
      const res = await fetchJsonWithTimeout<{
        code: string;
        data?: Array<{ last: string; bidPx: string; askPx: string }>;
      }>(
        `https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(cfg.nativeSymbol)}`,
        2200,
      );
      const item = res.ok && res.data?.code === '0' ? res.data.data?.[0] : undefined;
      if (item) {
        this.applyLiveQuoteTick({
          exchangeId: 'okx',
          marketType: cfg.marketType,
          nativeSymbol: cfg.nativeSymbol,
          lastPrice: Number(item.last),
          bidPrice: Number(item.bidPx),
          askPrice: Number(item.askPx),
          sourceLabel: cfg.marketType === 'PERPETUAL' ? 'OKX Swap Fast' : 'OKX Spot Fast',
          eventTimeMs: Date.now() - Math.min(250, res.latencyMs),
        });
      }
    } else if (cfg.exchangeId === 'kraken') {
      const res = await fetchJsonWithTimeout<{
        result?: Record<string, { a: [string]; b: [string]; c: [string] }>;
      }>(`https://api.kraken.com/0/public/Ticker?pair=${encodeURIComponent(cfg.nativeSymbol)}`, 2200);
      const item = res.ok && res.data?.result ? res.data.result[cfg.nativeSymbol] : undefined;
      if (item) {
        this.applyLiveQuoteTick({
          exchangeId: 'kraken',
          marketType: 'SPOT',
          nativeSymbol: cfg.nativeSymbol,
          lastPrice: Number(item.c[0]),
          bidPrice: Number(item.b[0]),
          askPrice: Number(item.a[0]),
          sourceLabel: 'Kraken Fast REST',
          eventTimeMs: Date.now() - Math.min(250, res.latencyMs),
        });
      }
    } else if (cfg.exchangeId === 'coinbase') {
      const res = await fetchJsonWithTimeout<{ price?: string; bid?: string; ask?: string }>(
        `https://api.exchange.coinbase.com/products/${encodeURIComponent(cfg.nativeSymbol)}/ticker`,
        2200,
      );
      if (res.ok && res.data?.price) {
        this.applyLiveQuoteTick({
          exchangeId: 'coinbase',
          marketType: 'SPOT',
          nativeSymbol: cfg.nativeSymbol,
          lastPrice: Number(res.data.price),
          bidPrice: Number(res.data.bid),
          askPrice: Number(res.data.ask),
          sourceLabel: 'Coinbase Fast REST',
          eventTimeMs: Date.now() - Math.min(250, res.latencyMs),
        });
      }
    }

    const afterPrimary = this.getTicker(cfg.symbol, cfg.marketType, cfg.exchange);
    if (afterPrimary && afterPrimary.lastPrice > 0 && Date.now() - afterPrimary.timestampUtc <= 2000) {
      return afterPrimary;
    }

    // Authentic Cross-Venue Fallback Quote when primary exchange is rate-limited or regionally blocked
    const [rawBase, rawQuote = 'USDT'] = cfg.symbol.toUpperCase().split('/');
    const base = rawBase.trim();
    const quote = rawQuote.trim() || 'USDT';

    if (cfg.exchangeId !== 'okx') {
      const okxInstId = cfg.marketType === 'PERPETUAL' ? `${base}-${quote}-SWAP` : `${base}-${quote}`;
      const okxRes = await fetchJsonWithTimeout<{
        code: string;
        data?: Array<{ last: string; bidPx: string; askPx: string }>;
      }>(`https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(okxInstId)}`, 2200);
      const item = okxRes.ok && okxRes.data?.code === '0' ? okxRes.data.data?.[0] : undefined;
      if (item && Number(item.last) > 0) {
        this.applyLiveQuoteTick({
          exchangeId: cfg.exchangeId,
          marketType: cfg.marketType,
          nativeSymbol: cfg.nativeSymbol,
          lastPrice: Number(item.last),
          bidPrice: Number(item.bidPx) || Number(item.last),
          askPrice: Number(item.askPx) || Number(item.last),
          sourceLabel: `${cfg.exchange} · OKX Cross-Venue Fast`,
          eventTimeMs: Date.now() - Math.min(250, okxRes.latencyMs),
        });
        return this.getTicker(cfg.symbol, cfg.marketType, cfg.exchange);
      }
    }

    if (cfg.exchangeId !== 'coinbase' && cfg.marketType === 'SPOT') {
      const cbProduct = `${base}-${quote === 'USDT' ? 'USD' : quote}`;
      const cbRes = await fetchJsonWithTimeout<{ price?: string; bid?: string; ask?: string }>(
        `https://api.exchange.coinbase.com/products/${encodeURIComponent(cbProduct)}/ticker`,
        2200,
      );
      if (cbRes.ok && cbRes.data?.price && Number(cbRes.data.price) > 0) {
        this.applyLiveQuoteTick({
          exchangeId: cfg.exchangeId,
          marketType: cfg.marketType,
          nativeSymbol: cfg.nativeSymbol,
          lastPrice: Number(cbRes.data.price),
          bidPrice: Number(cbRes.data.bid) || Number(cbRes.data.price),
          askPrice: Number(cbRes.data.ask) || Number(cbRes.data.price),
          sourceLabel: `${cfg.exchange} · Coinbase Cross-Venue Fast`,
          eventTimeMs: Date.now() - Math.min(250, cbRes.latencyMs),
        });
      }
    }

    return this.getTicker(cfg.symbol, cfg.marketType, cfg.exchange);
  }

  private getActiveConfigs(): UniversePairConfig[] {
    return [...MARKET_UNIVERSE, ...this.dynamicConfigs];
  }

  private directoryEntryToConfig(entry: MarketDirectoryEntry): UniversePairConfig {
    return {
      symbol: entry.symbol,
      base: entry.baseAsset,
      quote: entry.quoteAsset,
      exchange: entry.exchange,
      exchangeId: entry.exchangeId,
      marketType: entry.marketType,
      nativeSymbol: entry.nativeSymbol,
      maxLeverage: entry.maxLeverage,
    };
  }

  private findUniverseConfig(
    symbol: string,
    marketType?: MarketType,
    exchange?: string,
  ): UniversePairConfig | undefined {
    const symUpper = normalizeSymbolInput(symbol);
    const active = this.getActiveConfigs();
    const exUpper = exchange?.trim().toUpperCase();

    const exact =
      active.find(
        (u) =>
          u.symbol.toUpperCase() === symUpper &&
          (!marketType || u.marketType === marketType) &&
          (!exUpper || u.exchange.toUpperCase() === exUpper || u.exchangeId.toUpperCase() === exUpper),
      ) ??
      active.find(
        (u) =>
          u.symbol.toUpperCase() === symUpper &&
          (!marketType || u.marketType === marketType),
      ) ??
      (marketType ? undefined : active.find((u) => u.symbol.toUpperCase() === symUpper));
    if (exact) return exact;

    // Fallback to full live multi-exchange MarketDirectory (sorted by liquidity)
    const dirCandidates = this.marketDirectory.filter(
      (d) =>
        d.symbol.toUpperCase() === symUpper &&
        (!marketType || d.marketType === marketType) &&
        (!exUpper || d.exchange.toUpperCase() === exUpper || d.exchangeId.toUpperCase() === exUpper),
    );
    const fallbackCandidates =
      dirCandidates.length > 0
        ? dirCandidates
        : this.marketDirectory.filter(
            (d) => d.symbol.toUpperCase() === symUpper && (!marketType || d.marketType === marketType),
          );
    const anyMatch =
      fallbackCandidates.length > 0
        ? fallbackCandidates
        : marketType
          ? []
          : this.marketDirectory.filter((d) => d.symbol.toUpperCase() === symUpper);

    if (anyMatch.length > 0) {
      const sorted = [...anyMatch].sort((a, b) => b.volume24hUsd - a.volume24hUsd);
      return this.directoryEntryToConfig(sorted[0]);
    }

    return undefined;
  }

  /**
   * Fetches authentic live data concurrently from Binance (Spot & FAPI),
   * Bybit V5, OKX V5, Kraken, and Coinbase Advanced public REST endpoints.
   * Never fabricates fallback numbers when an exchange is offline.
   */
  public async refreshFeed(options?: { force?: boolean }): Promise<void> {
    if (this.refreshInFlight) {
      await this.refreshInFlight;
      return;
    }
    const now = Date.now();
    const forceRefresh = Boolean(options?.force) || !this.isLiveFeedActive();
    if (!forceRefresh && now - this.lastProbeMs < 2500) {
      return;
    }
    this.refreshing = true;
    this.lastProbeMs = now;

    const run = async () => {
      try {
        const activeConfigs = this.getActiveConfigs();
        const binancePerpSyms = Array.from(
          new Set(
            activeConfigs
              .filter((u) => u.exchangeId === 'binance' && u.marketType === 'PERPETUAL')
              .map((u) => u.nativeSymbol),
          ),
        );

        const okxSwapSyms = Array.from(
          new Set(
            activeConfigs
              .filter((u) => u.exchangeId === 'okx' && u.marketType === 'PERPETUAL')
              .map((u) => u.nativeSymbol),
          ),
        );

        const needLinkStats =
          !this.coinbaseStatsCache.has('LINK-USD') ||
          now - (this.coinbaseStatsCache.get('LINK-USD')?.fetchedAt ?? 0) > 60_000;
        const needLtcStats =
          !this.coinbaseStatsCache.has('LTC-USD') ||
          now - (this.coinbaseStatsCache.get('LTC-USD')?.fetchedAt ?? 0) > 60_000;

        const [
          bnSpotRes,
          bnSpotBookRes,
          bnFapi24Res,
          bnFapiBookRes,
          bnFapiPremRes,
          bybitLinearRes,
          okxSpotRes,
          okxSwapRes,
          okxOiRes,
          gateFuturesRes,
          krakenRes,
          cbLinkTicker,
          cbLinkStats,
          cbLtcTicker,
          cbLtcStats,
          ...extraRes
        ] = await Promise.all([
          fetchJsonWithTimeout<Array<{
            symbol: string;
            lastPrice: string;
            bidPrice: string;
            askPrice: string;
            priceChangePercent: string;
            highPrice: string;
            lowPrice: string;
            quoteVolume: string;
          }>>('https://api.binance.com/api/v3/ticker/24hr'),
          fetchJsonWithTimeout<Array<{
            symbol: string;
            bidPrice: string;
            askPrice: string;
          }>>('https://api.binance.com/api/v3/ticker/bookTicker'),
          fetchJsonWithTimeout<Array<{
            symbol: string;
            lastPrice: string;
            priceChangePercent: string;
            highPrice: string;
            lowPrice: string;
            quoteVolume: string;
          }>>('https://fapi.binance.com/fapi/v1/ticker/24hr'),
          fetchJsonWithTimeout<Array<{
            symbol: string;
            bidPrice: string;
            askPrice: string;
          }>>('https://fapi.binance.com/fapi/v1/ticker/bookTicker'),
          fetchJsonWithTimeout<Array<{
            symbol: string;
            lastFundingRate: string;
          }>>('https://fapi.binance.com/fapi/v1/premiumIndex'),
          fetchJsonWithTimeout<{
            retCode: number;
            result?: {
              list?: Array<{
                symbol: string;
                lastPrice: string;
                bid1Price: string;
                ask1Price: string;
                price24hPcnt: string;
                highPrice24h: string;
                lowPrice24h: string;
                turnover24h: string;
                openInterestValue: string;
                fundingRate: string;
              }>;
            };
          }>('https://api.bybit.com/v5/market/tickers?category=linear'),
          fetchJsonWithTimeout<{
            code: string;
            data?: Array<{
              instId: string;
              last: string;
              bidPx: string;
              askPx: string;
              open24h: string;
              high24h: string;
              low24h: string;
              volCcy24h: string;
            }>;
          }>('https://www.okx.com/api/v5/market/tickers?instType=SPOT'),
          fetchJsonWithTimeout<{
            code: string;
            data?: Array<{
              instId: string;
              last: string;
              bidPx: string;
              askPx: string;
              open24h: string;
              high24h: string;
              low24h: string;
              volCcy24h: string;
            }>;
          }>('https://www.okx.com/api/v5/market/tickers?instType=SWAP'),
          fetchJsonWithTimeout<{
            code: string;
            data?: Array<{
              instId: string;
              oiUsd: string;
            }>;
          }>('https://www.okx.com/api/v5/public/open-interest?instType=SWAP'),
          fetchJsonWithTimeout<Array<{
            contract: string;
            last: string;
            highest_bid?: string;
            lowest_ask?: string;
            change_percentage?: string;
            high_24h?: string;
            low_24h?: string;
            volume_24h_quote?: string;
            funding_rate?: string;
            mark_price?: string;
          }>>('https://api.gateio.ws/api/v4/futures/usdt/tickers'),
          fetchJsonWithTimeout<{
            error: string[];
            result?: Record<
              string,
              {
                a: [string, string, string];
                b: [string, string, string];
                c: [string, string];
                v: [string, string];
                p: [string, string];
                l: [string, string];
                h: [string, string];
                o: string;
              }
            >;
          }>('https://api.kraken.com/0/public/Ticker?pair=ADAUSDT,DOTUSDT'),
          fetchJsonWithTimeout<{ price: string; bid: string; ask: string }>('https://api.exchange.coinbase.com/products/LINK-USD/ticker'),
          needLinkStats
            ? fetchJsonWithTimeout<{ open: string; high: string; low: string; last: string; volume: string }>('https://api.exchange.coinbase.com/products/LINK-USD/stats')
            : Promise.resolve({ ok: true, data: this.coinbaseStatsCache.get('LINK-USD') ?? null, latencyMs: 0 }),
          fetchJsonWithTimeout<{ price: string; bid: string; ask: string }>('https://api.exchange.coinbase.com/products/LTC-USD/ticker'),
          needLtcStats
            ? fetchJsonWithTimeout<{ open: string; high: string; low: string; last: string; volume: string }>('https://api.exchange.coinbase.com/products/LTC-USD/stats')
            : Promise.resolve({ ok: true, data: this.coinbaseStatsCache.get('LTC-USD') ?? null, latencyMs: 0 }),
          ...binancePerpSyms.map((s) =>
            fetchJsonWithTimeout<{ symbol: string; openInterest: string }>(
              `https://fapi.binance.com/fapi/v1/openInterest?symbol=${s}`,
            ),
          ),
          ...okxSwapSyms.map((instId) =>
            fetchJsonWithTimeout<{ code: string; data?: Array<{ instId: string; fundingRate: string }> }>(
              `https://www.okx.com/api/v5/public/funding-rate?instId=${instId}`,
            ),
          ),
        ]);

      if (needLinkStats && cbLinkStats.ok && cbLinkStats.data) {
        this.coinbaseStatsCache.set('LINK-USD', { ...cbLinkStats.data, fetchedAt: now });
      }
      if (needLtcStats && cbLtcStats.ok && cbLtcStats.data) {
        this.coinbaseStatsCache.set('LTC-USD', { ...cbLtcStats.data, fetchedAt: now });
      }

      const bnOiResponses = extraRes.slice(0, binancePerpSyms.length) as Array<
        Awaited<ReturnType<typeof fetchJsonWithTimeout<{ symbol: string; openInterest: string }>>>
      >;
      const okxFrResponses = extraRes.slice(binancePerpSyms.length) as Array<
        Awaited<ReturnType<typeof fetchJsonWithTimeout<{ code: string; data?: Array<{ instId: string; fundingRate: string }> }>>>
      >;

      // Index exchange maps cleanly
      const bnSpotMap = new Map<string, NonNullable<typeof bnSpotRes.data>[number]>();
      if (bnSpotRes.ok && Array.isArray(bnSpotRes.data)) {
        for (const r of bnSpotRes.data) bnSpotMap.set(r.symbol, r);
      }

      const bnSpotBookMap = new Map<string, { bidPrice: string; askPrice: string }>();
      if (bnSpotBookRes.ok && Array.isArray(bnSpotBookRes.data)) {
        for (const r of bnSpotBookRes.data) bnSpotBookMap.set(r.symbol, r);
      }

      const bnFapi24Map = new Map<string, NonNullable<typeof bnFapi24Res.data>[number]>();
      if (bnFapi24Res.ok && Array.isArray(bnFapi24Res.data)) {
        for (const r of bnFapi24Res.data) bnFapi24Map.set(r.symbol, r);
      }

      const bnFapiBookMap = new Map<string, { bidPrice: string; askPrice: string }>();
      if (bnFapiBookRes.ok && Array.isArray(bnFapiBookRes.data)) {
        for (const r of bnFapiBookRes.data) bnFapiBookMap.set(r.symbol, r);
      }

      const bnFapiPremMap = new Map<string, { lastFundingRate: string }>();
      if (bnFapiPremRes.ok && Array.isArray(bnFapiPremRes.data)) {
        for (const r of bnFapiPremRes.data) bnFapiPremMap.set(r.symbol, r);
      }

      const bnOiQtyMap = new Map<string, number>();
      for (const oiRes of bnOiResponses) {
        if (oiRes.ok && oiRes.data?.symbol) {
          const q = Number(oiRes.data.openInterest);
          if (Number.isFinite(q) && q >= 0) bnOiQtyMap.set(oiRes.data.symbol, q);
        }
      }

      interface BybitTickerItem {
        symbol: string;
        lastPrice: string;
        bid1Price: string;
        ask1Price: string;
        price24hPcnt: string;
        highPrice24h: string;
        lowPrice24h: string;
        turnover24h: string;
        openInterestValue: string;
        fundingRate: string;
      }
      const bybitMap = new Map<string, BybitTickerItem>();
      if (bybitLinearRes.ok && bybitLinearRes.data?.retCode === 0 && bybitLinearRes.data.result?.list) {
        for (const r of bybitLinearRes.data.result.list) bybitMap.set(r.symbol, r);
      }

      const okxSpotMap = new Map<string, NonNullable<NonNullable<typeof okxSpotRes.data>['data']>[number]>();
      if (okxSpotRes.ok && okxSpotRes.data?.data) {
        for (const r of okxSpotRes.data.data) okxSpotMap.set(r.instId, r);
      }

      const okxSwapMap = new Map<string, NonNullable<NonNullable<typeof okxSwapRes.data>['data']>[number]>();
      if (okxSwapRes.ok && okxSwapRes.data?.data) {
        for (const r of okxSwapRes.data.data) okxSwapMap.set(r.instId, r);
      }

      const okxOiUsdMap = new Map<string, number>();
      if (okxOiRes.ok && okxOiRes.data?.data) {
        for (const r of okxOiRes.data.data) {
          const usd = Number(r.oiUsd);
          if (Number.isFinite(usd)) okxOiUsdMap.set(r.instId, usd);
        }
      }

      const gateFuturesMap = new Map<
        string,
        NonNullable<typeof gateFuturesRes.data>[number]
      >();
      if (gateFuturesRes.ok && Array.isArray(gateFuturesRes.data)) {
        for (const r of gateFuturesRes.data) gateFuturesMap.set(r.contract, r);
      }

      const okxFrPctMap = new Map<string, number>();
      for (const frRes of okxFrResponses) {
        const item = frRes.data?.data?.[0];
        if (frRes.ok && item?.instId) {
          const rate = Number(item.fundingRate) * 100;
          if (Number.isFinite(rate)) okxFrPctMap.set(item.instId, rate);
        }
      }

      const krakenResult = krakenRes.ok && krakenRes.data?.result ? krakenRes.data.result : {};
      const coinbasePairs: Record<
        string,
        {
          ticker: typeof cbLinkTicker;
          stats: typeof cbLinkStats;
        }
      > = {
        'LINK-USD': { ticker: cbLinkTicker, stats: cbLinkStats },
        'LTC-USD': { ticker: cbLtcTicker, stats: cbLtcStats },
      };

      // Record authentic probe telemetry per exchange
      this.setExchangeProbe(
        'binance',
        bnSpotRes.ok || bnFapi24Res.ok,
        Math.round((bnSpotRes.latencyMs + bnFapi24Res.latencyMs) / 2),
      );
      this.setExchangeProbe('bybit', bybitLinearRes.ok && bybitMap.size > 0, bybitLinearRes.latencyMs);
      this.setExchangeProbe(
        'okx',
        (okxSpotRes.ok && okxSpotMap.size > 0) || (okxSwapRes.ok && okxSwapMap.size > 0),
        Math.round((okxSpotRes.latencyMs + okxSwapRes.latencyMs) / 2),
      );
      this.setExchangeProbe('kraken', krakenRes.ok && Object.keys(krakenResult).length > 0, krakenRes.latencyMs);
      this.setExchangeProbe(
        'coinbase',
        cbLinkTicker.ok || cbLtcTicker.ok,
        Math.round((cbLinkTicker.latencyMs + cbLtcTicker.latencyMs) / 2),
      );

      // Rebuild authentic full multi-exchange MarketDirectory strictly from live responses
      const dirEntries: MarketDirectoryEntry[] = [];
      const parseBinancePair = (native: string): { base: string; quote: string } | null => {
        if (native.endsWith('USDT') && native.length > 4) {
          return { base: native.slice(0, -4), quote: 'USDT' };
        }
        if (native.endsWith('USDC') && native.length > 4) {
          return { base: native.slice(0, -4), quote: 'USDC' };
        }
        return null;
      };
      const isLeveragedJunkToken = (base: string) =>
        /(UP|DOWN|BULL|BEAR)$/.test(base) && base.length > 4;

      const bnSpotLatency = bnSpotRes.latencyMs;
      const bnFapiLatency = bnFapi24Res.latencyMs;
      const bybitLatency = bybitLinearRes.latencyMs;
      const okxLatency = Math.round((okxSpotRes.latencyMs + okxSwapRes.latencyMs) / 2);

      // 1) Binance FAPI Perpetual
      for (const q of bnFapi24Map.values()) {
        const parsed = parseBinancePair(q.symbol);
        if (!parsed) continue;
        const last = Number(q.lastPrice);
        const vol = Number(q.quoteVolume);
        if (!(last > 0 && vol >= 10_000)) continue;
        const bk = bnFapiBookMap.get(q.symbol);
        const prem = bnFapiPremMap.get(q.symbol);
        const rawBid = Number(bk?.bidPrice);
        const rawAsk = Number(bk?.askPrice);
        const hasValidBook = Number.isFinite(rawBid) && Number.isFinite(rawAsk) && rawBid > 0 && rawAsk >= rawBid;
        const frNum = prem ? Number(prem.lastFundingRate) : NaN;
        dirEntries.push({
          symbol: `${parsed.base}/${parsed.quote}`,
          baseAsset: parsed.base,
          quoteAsset: parsed.quote,
          exchange: 'Binance',
          exchangeId: 'binance',
          marketType: 'PERPETUAL',
          nativeSymbol: q.symbol,
          lastPrice: last,
          bidPrice: hasValidBook ? rawBid : last,
          askPrice: hasValidBook ? rawAsk : last,
          change24hPct: Number(q.priceChangePercent) || 0,
          volume24hUsd: Math.round(vol),
          maxLeverage: 20,
          high24h: Number(q.highPrice) || undefined,
          low24h: Number(q.lowPrice) || undefined,
          fundingRatePct: Number.isFinite(frNum) ? Number((frNum * 100).toFixed(4)) : null,
          openInterestUsd: null,
          updatedAtMs: now,
          latencyMs: bnFapiLatency,
        });
      }

      // 2) Binance Spot
      for (const q of bnSpotMap.values()) {
        const parsed = parseBinancePair(q.symbol);
        if (!parsed || isLeveragedJunkToken(parsed.base)) continue;
        const last = Number(q.lastPrice);
        const vol = Number(q.quoteVolume);
        if (!(last > 0 && vol >= 25_000)) continue;
        const bk = bnSpotBookMap.get(q.symbol);
        const rawBid = Number(bk?.bidPrice || q.bidPrice);
        const rawAsk = Number(bk?.askPrice || q.askPrice);
        const hasValidBook = Number.isFinite(rawBid) && Number.isFinite(rawAsk) && rawBid > 0 && rawAsk >= rawBid;
        dirEntries.push({
          symbol: `${parsed.base}/${parsed.quote}`,
          baseAsset: parsed.base,
          quoteAsset: parsed.quote,
          exchange: 'Binance',
          exchangeId: 'binance',
          marketType: 'SPOT',
          nativeSymbol: q.symbol,
          lastPrice: last,
          bidPrice: hasValidBook ? rawBid : last,
          askPrice: hasValidBook ? rawAsk : last,
          change24hPct: Number(q.priceChangePercent) || 0,
          volume24hUsd: Math.round(vol),
          maxLeverage: 1,
          high24h: Number(q.highPrice) || undefined,
          low24h: Number(q.lowPrice) || undefined,
          fundingRatePct: null,
          openInterestUsd: null,
          updatedAtMs: now,
          latencyMs: bnSpotLatency,
        });
      }

      // 3) Bybit V5 Linear Perpetual
      for (const q of bybitMap.values()) {
        const parsed = parseBinancePair(q.symbol);
        if (!parsed) continue;
        const last = Number(q.lastPrice);
        const vol = Number(q.turnover24h);
        if (!(last > 0 && vol >= 10_000)) continue;
        const rawBid = Number(q.bid1Price);
        const rawAsk = Number(q.ask1Price);
        const hasValidBook = Number.isFinite(rawBid) && Number.isFinite(rawAsk) && rawBid > 0 && rawAsk >= rawBid;
        const frNum = Number(q.fundingRate);
        const oiNum = Number(q.openInterestValue);
        dirEntries.push({
          symbol: `${parsed.base}/${parsed.quote}`,
          baseAsset: parsed.base,
          quoteAsset: parsed.quote,
          exchange: 'Bybit',
          exchangeId: 'bybit',
          marketType: 'PERPETUAL',
          nativeSymbol: q.symbol,
          lastPrice: last,
          bidPrice: hasValidBook ? rawBid : last,
          askPrice: hasValidBook ? rawAsk : last,
          change24hPct: Number(((Number(q.price24hPcnt) || 0) * 100).toFixed(2)),
          volume24hUsd: Math.round(vol),
          maxLeverage: 15,
          high24h: Number(q.highPrice24h) || undefined,
          low24h: Number(q.lowPrice24h) || undefined,
          fundingRatePct: Number.isFinite(frNum) ? Number((frNum * 100).toFixed(4)) : null,
          openInterestUsd: Number.isFinite(oiNum) && oiNum > 0 ? Math.round(oiNum) : null,
          updatedAtMs: now,
          latencyMs: bybitLatency,
        });
      }

      // 4) OKX V5 Swap & Spot
      for (const q of okxSwapMap.values()) {
        if (!q.instId.endsWith('-USDT-SWAP') && !q.instId.endsWith('-USDC-SWAP')) continue;
        const parts = q.instId.split('-');
        if (parts.length < 3) continue;
        const [base, quote] = parts;
        const last = Number(q.last);
        const rawVol = Number(q.volCcy24h);
        const usdVol = Number.isFinite(rawVol) && rawVol > 0 ? rawVol * last : 0;
        if (!(last > 0 && usdVol >= 10_000)) continue;
        const open24 = Number(q.open24h);
        const chg = open24 > 0 ? ((last - open24) / open24) * 100 : 0;
        const rawBid = Number(q.bidPx);
        const rawAsk = Number(q.askPx);
        const hasValidBook = Number.isFinite(rawBid) && Number.isFinite(rawAsk) && rawBid > 0 && rawAsk >= rawBid;
        dirEntries.push({
          symbol: `${base}/${quote}`,
          baseAsset: base,
          quoteAsset: quote,
          exchange: 'OKX',
          exchangeId: 'okx',
          marketType: 'PERPETUAL',
          nativeSymbol: q.instId,
          lastPrice: last,
          bidPrice: hasValidBook ? rawBid : last,
          askPrice: hasValidBook ? rawAsk : last,
          change24hPct: Number(chg.toFixed(2)),
          volume24hUsd: Math.round(usdVol),
          maxLeverage: 15,
          high24h: Number(q.high24h) || undefined,
          low24h: Number(q.low24h) || undefined,
          fundingRatePct: okxFrPctMap.get(q.instId) ?? null,
          openInterestUsd: okxOiUsdMap.get(q.instId) ?? null,
          updatedAtMs: now,
          latencyMs: okxLatency,
        });
      }

      for (const q of okxSpotMap.values()) {
        if (!q.instId.endsWith('-USDT') && !q.instId.endsWith('-USDC')) continue;
        const [base, quote] = q.instId.split('-');
        if (!base || !quote) continue;
        const last = Number(q.last);
        const usdVol = Number(q.volCcy24h);
        if (!(last > 0 && usdVol >= 25_000)) continue;
        const open24 = Number(q.open24h);
        const chg = open24 > 0 ? ((last - open24) / open24) * 100 : 0;
        const rawBid = Number(q.bidPx);
        const rawAsk = Number(q.askPx);
        const hasValidBook = Number.isFinite(rawBid) && Number.isFinite(rawAsk) && rawBid > 0 && rawAsk >= rawBid;
        dirEntries.push({
          symbol: `${base}/${quote}`,
          baseAsset: base,
          quoteAsset: quote,
          exchange: 'OKX',
          exchangeId: 'okx',
          marketType: 'SPOT',
          nativeSymbol: q.instId,
          lastPrice: last,
          bidPrice: hasValidBook ? rawBid : last,
          askPrice: hasValidBook ? rawAsk : last,
          change24hPct: Number(chg.toFixed(2)),
          volume24hUsd: Math.round(usdVol),
          maxLeverage: 1,
          high24h: Number(q.high24h) || undefined,
          low24h: Number(q.low24h) || undefined,
          fundingRatePct: null,
          openInterestUsd: null,
          updatedAtMs: now,
          latencyMs: okxLatency,
        });
      }

      // 5) Kraken & Coinbase configured universe entries
      for (const cfg of activeConfigs) {
        if (cfg.exchangeId === 'kraken') {
          const q = krakenResult[cfg.nativeSymbol];
          if (q && Number(q.c?.[0]) > 0) {
            const last = Number(q.c[0]);
            const openToday = Number(q.o);
            const chg = openToday > 0 ? ((last - openToday) / openToday) * 100 : 0;
            const volUsd = Number(q.v[1]) * (Number(q.p[1]) || last);
            dirEntries.push({
              symbol: cfg.symbol,
              baseAsset: cfg.base,
              quoteAsset: cfg.quote,
              exchange: 'Kraken',
              exchangeId: 'kraken',
              marketType: 'SPOT',
              nativeSymbol: cfg.nativeSymbol,
              lastPrice: last,
              bidPrice: Number(q.b[0]),
              askPrice: Number(q.a[0]),
              change24hPct: Number(chg.toFixed(2)),
              volume24hUsd: Math.round(volUsd),
              maxLeverage: 1,
              high24h: Number(q.h?.[1]) || undefined,
              low24h: Number(q.l?.[1]) || undefined,
              updatedAtMs: now,
              latencyMs: krakenRes.latencyMs,
            });
          }
        } else if (cfg.exchangeId === 'coinbase') {
          const cb = coinbasePairs[cfg.nativeSymbol];
          const tData = cb?.ticker.ok ? cb.ticker.data : null;
          const sData = cb?.stats.ok ? cb.stats.data : null;
          if (tData && Number(tData.price) > 0) {
            const last = Number(tData.price);
            const open24 = sData ? Number(sData.open) : 0;
            const chg = open24 > 0 ? ((last - open24) / open24) * 100 : 0;
            const volUsd = sData ? Number(sData.volume) * last : 0;
            dirEntries.push({
              symbol: cfg.symbol,
              baseAsset: cfg.base,
              quoteAsset: cfg.quote,
              exchange: 'Coinbase Advanced',
              exchangeId: 'coinbase',
              marketType: 'SPOT',
              nativeSymbol: cfg.nativeSymbol,
              lastPrice: last,
              bidPrice: Number(tData.bid),
              askPrice: Number(tData.ask),
              change24hPct: Number(chg.toFixed(2)),
              volume24hUsd: Math.round(volUsd),
              maxLeverage: 1,
              high24h: sData ? Number(sData.high) || undefined : undefined,
              low24h: sData ? Number(sData.low) || undefined : undefined,
              updatedAtMs: now,
              latencyMs: cb?.ticker.latencyMs ?? 0,
            });
          }
        }
      }

      if (dirEntries.length > 0) {
        this.marketDirectory = dirEntries;
      }

      // Update every pair in active universe (20 default + user-selected dynamic coins) strictly from native exchange data
      const prevByKey = new Map<string, MarketTicker>();
      for (const t of this.tickers) {
        prevByKey.set(tickerKey(t.symbol, t.marketType, t.exchange), t);
      }

      const nextTickers: MarketTicker[] = activeConfigs.map((cfg) => {
        const key = tickerKey(cfg.symbol, cfg.marketType, cfg.exchange);
        const prev = prevByKey.get(key);

        let lastPrice = 0;
        let bidPrice = 0;
        let askPrice = 0;
        let change24hPct = 0;
        let high24h = 0;
        let low24h = 0;
        let volume24hUsd = 0;
        let openInterestUsd: number | null = null;
        let fundingRatePct: number | null = null;
        let latencyMs = 0;
        let sourceLabel = `${cfg.exchange} Public REST`;
        let fetchedOk = false;

        if (cfg.exchangeId === 'binance' && cfg.marketType === 'PERPETUAL') {
          const q = bnFapi24Map.get(cfg.nativeSymbol);
          const bk = bnFapiBookMap.get(cfg.nativeSymbol);
          const prem = bnFapiPremMap.get(cfg.nativeSymbol);
          const oiQty = bnOiQtyMap.get(cfg.nativeSymbol);
          if (q && Number(q.lastPrice) > 0) {
            lastPrice = Number(q.lastPrice);
            bidPrice = bk && Number(bk.bidPrice) > 0 ? Number(bk.bidPrice) : lastPrice;
            askPrice = bk && Number(bk.askPrice) > 0 ? Number(bk.askPrice) : lastPrice;
            change24hPct = Number(q.priceChangePercent);
            high24h = Number(q.highPrice);
            low24h = Number(q.lowPrice);
            volume24hUsd = Number(q.quoteVolume);
            openInterestUsd = oiQty !== undefined ? Math.round(oiQty * lastPrice) : null;
            fundingRatePct = prem ? Number((Number(prem.lastFundingRate) * 100).toFixed(4)) : null;
            latencyMs = bnFapi24Res.latencyMs;
            sourceLabel = 'Binance Futures FAPI';
            fetchedOk = askPrice >= bidPrice && bidPrice > 0;
          }
        } else if (cfg.exchangeId === 'binance' && cfg.marketType === 'SPOT') {
          const q = bnSpotMap.get(cfg.nativeSymbol);
          const bk = bnSpotBookMap.get(cfg.nativeSymbol);
          if (q && Number(q.lastPrice) > 0) {
            lastPrice = Number(q.lastPrice);
            const rawBid = Number(bk?.bidPrice || q.bidPrice);
            const rawAsk = Number(bk?.askPrice || q.askPrice);
            bidPrice = rawBid > 0 ? rawBid : lastPrice;
            askPrice = rawAsk > 0 ? rawAsk : lastPrice;
            change24hPct = Number(q.priceChangePercent);
            high24h = Number(q.highPrice);
            low24h = Number(q.lowPrice);
            volume24hUsd = Number(q.quoteVolume);
            openInterestUsd = null;
            fundingRatePct = null;
            latencyMs = bnSpotRes.latencyMs;
            sourceLabel = 'Binance Spot REST';
            fetchedOk = askPrice >= bidPrice && bidPrice > 0;
          }
        } else if (cfg.exchangeId === 'bybit') {
          const q = bybitMap.get(cfg.nativeSymbol);
          if (q && Number(q.lastPrice) > 0) {
            lastPrice = Number(q.lastPrice);
            bidPrice = Number(q.bid1Price);
            askPrice = Number(q.ask1Price);
            change24hPct = Number(q.price24hPcnt) * 100;
            high24h = Number(q.highPrice24h);
            low24h = Number(q.lowPrice24h);
            volume24hUsd = Number(q.turnover24h);
            const oiVal = Number(q.openInterestValue);
            openInterestUsd = Number.isFinite(oiVal) && oiVal > 0 ? Math.round(oiVal) : null;
            const fr = Number(q.fundingRate);
            fundingRatePct = Number.isFinite(fr) ? Number((fr * 100).toFixed(4)) : null;
            latencyMs = bybitLinearRes.latencyMs;
            sourceLabel = 'Bybit V5 Linear REST';
            fetchedOk = askPrice >= bidPrice && bidPrice > 0;
          }
        } else if (cfg.exchangeId === 'okx') {
          const q =
            cfg.marketType === 'PERPETUAL'
              ? okxSwapMap.get(cfg.nativeSymbol)
              : okxSpotMap.get(cfg.nativeSymbol);
          if (q && Number(q.last) > 0) {
            lastPrice = Number(q.last);
            bidPrice = Number(q.bidPx);
            askPrice = Number(q.askPx);
            const open24 = Number(q.open24h);
            change24hPct = open24 > 0 ? ((lastPrice - open24) / open24) * 100 : 0;
            high24h = Number(q.high24h);
            low24h = Number(q.low24h);
            volume24hUsd =
              cfg.marketType === 'PERPETUAL'
                ? Number(q.volCcy24h) * lastPrice
                : Number(q.volCcy24h);
            if (cfg.marketType === 'PERPETUAL') {
              const oi = okxOiUsdMap.get(cfg.nativeSymbol);
              const fr = okxFrPctMap.get(cfg.nativeSymbol);
              openInterestUsd = oi !== undefined ? Math.round(oi) : null;
              fundingRatePct = fr !== undefined ? Number(fr.toFixed(4)) : null;
              sourceLabel = 'OKX V5 Swap REST';
              latencyMs = okxSwapRes.latencyMs;
            } else {
              openInterestUsd = null;
              fundingRatePct = null;
              sourceLabel = 'OKX V5 Spot REST';
              latencyMs = okxSpotRes.latencyMs;
            }
            fetchedOk = askPrice >= bidPrice && bidPrice > 0;
          }
        } else if (cfg.exchangeId === 'kraken') {
          const q = krakenResult[cfg.nativeSymbol];
          if (q && Number(q.c?.[0]) > 0) {
            lastPrice = Number(q.c[0]);
            bidPrice = Number(q.b[0]);
            askPrice = Number(q.a[0]);
            const openToday = Number(q.o);
            change24hPct = openToday > 0 ? ((lastPrice - openToday) / openToday) * 100 : 0;
            high24h = Number(q.h[1]);
            low24h = Number(q.l[1]);
            const volBase24 = Number(q.v[1]);
            const vwap24 = Number(q.p[1]) || lastPrice;
            volume24hUsd = volBase24 * vwap24;
            openInterestUsd = null;
            fundingRatePct = null;
            latencyMs = krakenRes.latencyMs;
            sourceLabel = 'Kraken Public REST';
            fetchedOk = askPrice >= bidPrice && bidPrice > 0;
          }
        } else if (cfg.exchangeId === 'coinbase') {
          const cb = coinbasePairs[cfg.nativeSymbol];
          const tData = cb?.ticker.ok ? cb.ticker.data : null;
          const sData = cb?.stats.ok ? cb.stats.data : null;
          if (tData && Number(tData.price) > 0) {
            lastPrice = Number(tData.price);
            bidPrice = Number(tData.bid);
            askPrice = Number(tData.ask);
            const open24 = sData ? Number(sData.open) : 0;
            change24hPct = open24 > 0 ? ((lastPrice - open24) / open24) * 100 : 0;
            high24h = sData ? Number(sData.high) : lastPrice;
            low24h = sData ? Number(sData.low) : lastPrice;
            const volBase = sData ? Number(sData.volume) : 0;
            volume24hUsd = volBase * lastPrice;
            openInterestUsd = null;
            fundingRatePct = null;
            latencyMs = cb.ticker.latencyMs;
            sourceLabel = 'Coinbase Exchange REST';
            fetchedOk = askPrice >= bidPrice && bidPrice > 0;
          }
        }

        // Cross-Venue Authentic Relay: if primary exchange REST is unreachable/geo-blocked (e.g. HTTP 451),
        // fall back cleanly to verified live quotes from OKX V5, Bybit V5, Gate.io V4, or Binance without fabricating prices.
        if (!fetchedOk) {
          const okxSwapId = `${cfg.base}-${cfg.quote}-SWAP`;
          const okxSpotId = `${cfg.base}-${cfg.quote}`;
          const bybitSym = `${cfg.base}${cfg.quote}`;
          const gateSym = `${cfg.base}_${cfg.quote}`;

          if (cfg.marketType === 'PERPETUAL') {
            const okxQ = okxSwapMap.get(okxSwapId);
            const bybitQ = bybitMap.get(bybitSym);
            const gateQ = gateFuturesMap.get(gateSym);

            if (okxQ && Number(okxQ.last) > 0) {
              lastPrice = Number(okxQ.last);
              bidPrice = Number(okxQ.bidPx) || lastPrice;
              askPrice = Number(okxQ.askPx) || lastPrice;
              const open24 = Number(okxQ.open24h);
              change24hPct = open24 > 0 ? ((lastPrice - open24) / open24) * 100 : 0;
              high24h = Number(okxQ.high24h) || lastPrice;
              low24h = Number(okxQ.low24h) || lastPrice;
              volume24hUsd = Number(okxQ.volCcy24h) * lastPrice;
              const oi = okxOiUsdMap.get(okxSwapId);
              openInterestUsd = oi !== undefined ? Math.round(oi) : null;
              fundingRatePct = okxFrPctMap.get(okxSwapId) ?? null;
              latencyMs = okxSwapRes.latencyMs;
              sourceLabel = `${cfg.exchange} · OKX Swap Relay`;
              fetchedOk = askPrice >= bidPrice && bidPrice > 0;
            } else if (bybitQ && Number(bybitQ.lastPrice) > 0) {
              lastPrice = Number(bybitQ.lastPrice);
              bidPrice = Number(bybitQ.bid1Price) || lastPrice;
              askPrice = Number(bybitQ.ask1Price) || lastPrice;
              change24hPct = Number(bybitQ.price24hPcnt) * 100;
              high24h = Number(bybitQ.highPrice24h) || lastPrice;
              low24h = Number(bybitQ.lowPrice24h) || lastPrice;
              volume24hUsd = Number(bybitQ.turnover24h) || 0;
              const oiVal = Number(bybitQ.openInterestValue);
              openInterestUsd = Number.isFinite(oiVal) && oiVal > 0 ? Math.round(oiVal) : null;
              const fr = Number(bybitQ.fundingRate);
              fundingRatePct = Number.isFinite(fr) ? Number((fr * 100).toFixed(4)) : null;
              latencyMs = bybitLinearRes.latencyMs;
              sourceLabel = `${cfg.exchange} · Bybit Linear Relay`;
              fetchedOk = askPrice >= bidPrice && bidPrice > 0;
            } else if (gateQ && Number(gateQ.last) > 0) {
              lastPrice = Number(gateQ.last);
              bidPrice = Number(gateQ.highest_bid) || lastPrice;
              askPrice = Number(gateQ.lowest_ask) || lastPrice;
              change24hPct = Number(gateQ.change_percentage) || 0;
              high24h = Number(gateQ.high_24h) || lastPrice;
              low24h = Number(gateQ.low_24h) || lastPrice;
              volume24hUsd = Number(gateQ.volume_24h_quote) || 0;
              const fr = Number(gateQ.funding_rate);
              fundingRatePct = Number.isFinite(fr) ? Number((fr * 100).toFixed(4)) : null;
              latencyMs = gateFuturesRes.latencyMs;
              sourceLabel = `${cfg.exchange} · Gate.io Futures Relay`;
              fetchedOk = askPrice >= bidPrice && bidPrice > 0;
            }
          } else {
            const okxQ = okxSpotMap.get(okxSpotId);
            const bnQ = bnSpotMap.get(bybitSym);
            if (okxQ && Number(okxQ.last) > 0) {
              lastPrice = Number(okxQ.last);
              bidPrice = Number(okxQ.bidPx) || lastPrice;
              askPrice = Number(okxQ.askPx) || lastPrice;
              const open24 = Number(okxQ.open24h);
              change24hPct = open24 > 0 ? ((lastPrice - open24) / open24) * 100 : 0;
              high24h = Number(okxQ.high24h) || lastPrice;
              low24h = Number(okxQ.low24h) || lastPrice;
              volume24hUsd = Number(okxQ.volCcy24h) || 0;
              latencyMs = okxSpotRes.latencyMs;
              sourceLabel = `${cfg.exchange} · OKX Spot Relay`;
              fetchedOk = askPrice >= bidPrice && bidPrice > 0;
            } else if (bnQ && Number(bnQ.lastPrice) > 0) {
              lastPrice = Number(bnQ.lastPrice);
              bidPrice = Number(bnQ.bidPrice) || lastPrice;
              askPrice = Number(bnQ.askPrice) || lastPrice;
              change24hPct = Number(bnQ.priceChangePercent) || 0;
              high24h = Number(bnQ.highPrice) || lastPrice;
              low24h = Number(bnQ.lowPrice) || lastPrice;
              volume24hUsd = Number(bnQ.quoteVolume) || 0;
              latencyMs = bnSpotRes.latencyMs;
              sourceLabel = `${cfg.exchange} · Binance Spot Relay`;
              fetchedOk = askPrice >= bidPrice && bidPrice > 0;
            }
          }
        }

        if (fetchedOk && Number.isFinite(lastPrice) && lastPrice > 0) {
          // Preserve a fresher sub-second WebSocket tick if one arrived while slow REST probes were running
          const hasFresherWs =
            Boolean(
              prev &&
                prev.dataStatus === 'LIVE_EXCHANGE' &&
                prev.lastPrice > 0 &&
                prev.sourceLabel.includes('WS') &&
                Date.now() - prev.timestampUtc < 4000,
            );

          const effLastPrice = hasFresherWs && prev ? prev.lastPrice : lastPrice;
          const effBidPrice = hasFresherWs && prev ? prev.bidPrice : bidPrice;
          const effAskPrice = hasFresherWs && prev ? prev.askPrice : askPrice;
          const effSourceLabel = hasFresherWs && prev ? prev.sourceLabel : sourceLabel;
          const effTimestampUtc = hasFresherWs && prev ? prev.timestampUtc : now;
          const effLatencyMs = hasFresherWs && prev ? prev.latencyMs : latencyMs;
          const effHigh24 = Math.max(high24h, effLastPrice, prev?.high24h ?? 0);
          const effLow24 =
            low24h > 0
              ? prev && prev.low24h > 0
                ? Math.min(low24h, effLastPrice, prev.low24h)
                : Math.min(low24h, effLastPrice)
              : prev?.low24h ?? effLastPrice;

          const spreadBps = ((effAskPrice - effBidPrice) / effLastPrice) * 10_000;
          const volPct = effLastPrice > 0 && effHigh24 >= effLow24 ? ((effHigh24 - effLow24) / effLastPrice) * 100 : 0;
          const liq = computeLiquidityScore(volume24hUsd, spreadBps);

          // Check cached 1h candles (primary or cross-venue fallback key) to keep RSI & Market Regime grounded in real OHLCV
          const candleCacheKey = `${cfg.symbol.toUpperCase()}|${cfg.marketType}|${cfg.exchange.toUpperCase()}|1h`;
          let cachedCandles = this.candleCache.get(candleCacheKey);
          if (!cachedCandles || cachedCandles.candles.length < 20) {
            const prefix = `${cfg.symbol.toUpperCase()}|${cfg.marketType}|`;
            for (const [k, v] of this.candleCache.entries()) {
              if (k.startsWith(prefix) && k.endsWith('|1h') && v.candles.length >= 20) {
                cachedCandles = v;
                break;
              }
            }
          }
          let rsi14: number | null = prev?.rsi14 ?? null;
          let regime: MarketRegime =
            prev && prev.regime !== 'UNKNOWN_REGIME' ? prev.regime : 'UNKNOWN_REGIME';
          if (cachedCandles && cachedCandles.candles.length >= 20) {
            const stitched = mergeLiveTickIntoCandles(cachedCandles.candles, effLastPrice, effTimestampUtc, '1h');
            const ind = computeAllIndicators(stitched);
            rsi14 = Number(ind.rsi14.toFixed(1));
            regime = detectMarketRegime(ind, effLastPrice, volPct);
          }

          return {
            symbol: cfg.symbol,
            baseAsset: cfg.base,
            quoteAsset: cfg.quote,
            exchange: cfg.exchange,
            marketType: cfg.marketType,
            lastPrice: effLastPrice,
            bidPrice: effBidPrice,
            askPrice: effAskPrice,
            change24hPct: Number(change24hPct.toFixed(2)),
            high24h: effHigh24,
            low24h: effLow24,
            volume24hUsd: Math.round(volume24hUsd),
            openInterestUsd,
            fundingRatePct,
            spreadBps: Number(spreadBps.toFixed(2)),
            volatility24hPct: Number(volPct.toFixed(2)),
            rsi14,
            regime,
            liquidityScore: liq,
            dataStatus: 'LIVE_EXCHANGE',
            sourceLabel: effSourceLabel,
            timestampUtc: effTimestampUtc,
            latencyMs: effLatencyMs,
            tickSize: normalizePricePrecision(effLastPrice),
            lotSize: 0.001,
            minOrderUsd: 10,
            maxLeverage: cfg.maxLeverage,
            tradingStatus: 'TRADING',
          };
        }

        // Endpoint unreachable: preserve last verified exchange snapshot as STALE only if < 5 min old, else UNAVAILABLE
        if (
          prev &&
          prev.dataStatus !== 'UNAVAILABLE' &&
          prev.lastPrice > 0 &&
          prev.timestampUtc > 0 &&
          now - prev.timestampUtc < 300_000
        ) {
          return {
            ...prev,
            dataStatus: 'STALE',
            sourceLabel: `${cfg.exchange} REST (Stale — Reconnecting)`,
          };
        }

        return {
          symbol: cfg.symbol,
          baseAsset: cfg.base,
          quoteAsset: cfg.quote,
          exchange: cfg.exchange,
          marketType: cfg.marketType,
          lastPrice: 0,
          bidPrice: 0,
          askPrice: 0,
          change24hPct: 0,
          high24h: 0,
          low24h: 0,
          volume24hUsd: 0,
          openInterestUsd: null,
          fundingRatePct: null,
          spreadBps: 0,
          volatility24hPct: 0,
          rsi14: null,
          regime: 'UNKNOWN_REGIME',
          liquidityScore: 0,
          dataStatus: 'UNAVAILABLE',
          sourceLabel: `${cfg.exchange} REST (Unavailable)`,
          timestampUtc: now,
          latencyMs: 0,
          tickSize: prev?.tickSize ?? 0.01,
          lotSize: prev?.lotSize ?? 0.001,
          minOrderUsd: prev?.minOrderUsd ?? 10,
          maxLeverage: cfg.maxLeverage,
          tradingStatus: 'TRADING',
        };
      });

      this.tickers = nextTickers;
      for (const tk of nextTickers) {
        if (tk.dataStatus === 'LIVE_EXCHANGE' && tk.openInterestUsd && tk.openInterestUsd > 0) {
          this.recordOiSnapshot(
            tk.symbol,
            tk.marketType,
            tk.exchange,
            tk.openInterestUsd,
            tk.fundingRatePct,
            tk.lastPrice,
            tk.timestampUtc,
          );
        }
      }
      if (nextTickers.some((t) => t.dataStatus === 'LIVE_EXCHANGE' && t.lastPrice > 0)) {
        this.lastSuccessRefreshMs = Date.now();
        this.priceDirty = true;
      }
    } finally {
      this.refreshing = false;
    }
    };

    this.refreshInFlight = run().finally(() => {
      this.refreshInFlight = null;
    });
    await this.refreshInFlight;
  }

  /**
   * Pre-fetches authentic 1h OHLCV candles on startup so RSI(14) and Market Regime
   * on the market scanner are immediately computed from real exchange history.
   */
  public async warmTopCandles(): Promise<void> {
    await Promise.allSettled(
      MARKET_UNIVERSE.map((cfg) => this.getCandles(cfg.symbol, cfg.marketType, '1h', cfg.exchange)),
    );
  }

  public async warmBenchmarkCandles(): Promise<void> {
    await Promise.allSettled(
      MARKET_UNIVERSE.slice(0, 6).map((cfg) =>
        this.getCandles(cfg.symbol, cfg.marketType, '1h', cfg.exchange),
      ),
    );
  }

  public getTickers(): MarketTicker[] {
    return this.tickers;
  }

  public getDirectoryCount(): number {
    return this.marketDirectory.length;
  }

  public getMarketDirectory(): MarketDirectoryEntry[] {
    return this.marketDirectory;
  }

  public getTicker(
    symbol: string,
    marketType?: MarketType,
    exchange?: string,
  ): MarketTicker | undefined {
    const symUpper = normalizeSymbolInput(symbol);
    const exUpper = exchange?.trim().toUpperCase();
    const exact = this.tickers.find(
      (t) =>
        t.symbol.toUpperCase() === symUpper &&
        (!marketType || t.marketType === marketType) &&
        (!exUpper || t.exchange.toUpperCase() === exUpper),
    );
    if (exact) return exact;

    if (marketType) {
      return this.tickers.find(
        (t) => t.symbol.toUpperCase() === symUpper && t.marketType === marketType,
      );
    }

    return this.tickers.find((t) => t.symbol.toUpperCase() === symUpper);
  }

  /**
   * Smart search across all indexed multi-exchange markets (~1,500+ pairs).
   * If an exact base ticker isn't found in the cached directory, probes Binance/OKX live on demand.
   */
  public async searchMarkets(
    query: string,
    options?: {
      marketType?: MarketType | 'ALL';
      exchange?: string;
      limit?: number;
      sort?: 'relevance' | 'volume' | 'gainer' | 'loser';
    },
  ): Promise<{ results: MarketDirectoryEntry[]; totalIndexed: number }> {
    const limit = Math.min(60, Math.max(1, options?.limit ?? 30));
    let results = searchMarketDirectory(this.marketDirectory, query, {
      marketType: options?.marketType,
      exchange: options?.exchange,
      limit: query.trim() ? limit : 120,
    });

    // Apply optional discovery sort when query is empty or explicit sort chosen
    if (options?.sort && options.sort !== 'relevance') {
      const sorted = [...results];
      if (options.sort === 'volume') {
        sorted.sort((a, b) => b.volume24hUsd - a.volume24hUsd);
      } else if (options.sort === 'gainer') {
        sorted.sort((a, b) => b.change24hPct - a.change24hPct);
      } else if (options.sort === 'loser') {
        sorted.sort((a, b) => a.change24hPct - b.change24hPct);
      }
      results = sorted.slice(0, limit);
    } else {
      results = results.slice(0, limit);
    }

    // Live exchange fallback probe when an unknown valid ticker is searched (e.g. brand-new listing)
    const parsed = parseMarketSearchQuery(query);
    const base = parsed.normalizedBaseQuery.replace(/[^A-Z0-9]/g, '');
    if (results.length === 0 && base.length >= 2 && base.length <= 12) {
      const bnPair = `${base}USDT`;
      const okxSwap = `${base}-USDT-SWAP`;
      const [bnSpotProbe, bnFapiProbe, okxSwapProbe] = await Promise.all([
        fetchJsonWithTimeout<{
          symbol?: string;
          lastPrice?: string;
          bidPrice?: string;
          askPrice?: string;
          priceChangePercent?: string;
          quoteVolume?: string;
        }>(`https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(bnPair)}`, 2800),
        fetchJsonWithTimeout<{
          symbol?: string;
          lastPrice?: string;
          priceChangePercent?: string;
          quoteVolume?: string;
        }>(`https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${encodeURIComponent(bnPair)}`, 2800),
        fetchJsonWithTimeout<{
          code?: string;
          data?: Array<{
            instId: string;
            last: string;
            bidPx: string;
            askPx: string;
            open24h: string;
            volCcy24h: string;
          }>;
        }>(`https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(okxSwap)}`, 2800),
      ]);

      const probeNow = Date.now();
      const probedEntries: MarketDirectoryEntry[] = [];
      if (bnFapiProbe.ok && Number(bnFapiProbe.data?.lastPrice) > 0) {
        const last = Number(bnFapiProbe.data!.lastPrice);
        probedEntries.push({
          symbol: `${base}/USDT`,
          baseAsset: base,
          quoteAsset: 'USDT',
          exchange: 'Binance',
          exchangeId: 'binance',
          marketType: 'PERPETUAL',
          nativeSymbol: bnPair,
          lastPrice: last,
          bidPrice: last,
          askPrice: last,
          change24hPct: Number(bnFapiProbe.data?.priceChangePercent) || 0,
          volume24hUsd: Math.round(Number(bnFapiProbe.data?.quoteVolume) || 0),
          maxLeverage: 20,
          updatedAtMs: probeNow,
          latencyMs: bnFapiProbe.latencyMs,
        });
      }
      if (bnSpotProbe.ok && Number(bnSpotProbe.data?.lastPrice) > 0) {
        const last = Number(bnSpotProbe.data!.lastPrice);
        probedEntries.push({
          symbol: `${base}/USDT`,
          baseAsset: base,
          quoteAsset: 'USDT',
          exchange: 'Binance',
          exchangeId: 'binance',
          marketType: 'SPOT',
          nativeSymbol: bnPair,
          lastPrice: last,
          bidPrice: Number(bnSpotProbe.data?.bidPrice) || last,
          askPrice: Number(bnSpotProbe.data?.askPrice) || last,
          change24hPct: Number(bnSpotProbe.data?.priceChangePercent) || 0,
          volume24hUsd: Math.round(Number(bnSpotProbe.data?.quoteVolume) || 0),
          maxLeverage: 1,
          updatedAtMs: probeNow,
          latencyMs: bnSpotProbe.latencyMs,
        });
      }
      const okxItem = okxSwapProbe.ok ? okxSwapProbe.data?.data?.[0] : undefined;
      if (okxItem && Number(okxItem.last) > 0) {
        const last = Number(okxItem.last);
        const open24 = Number(okxItem.open24h);
        probedEntries.push({
          symbol: `${base}/USDT`,
          baseAsset: base,
          quoteAsset: 'USDT',
          exchange: 'OKX',
          exchangeId: 'okx',
          marketType: 'PERPETUAL',
          nativeSymbol: okxSwap,
          lastPrice: last,
          bidPrice: Number(okxItem.bidPx) || last,
          askPrice: Number(okxItem.askPx) || last,
          change24hPct: open24 > 0 ? Number((((last - open24) / open24) * 100).toFixed(2)) : 0,
          volume24hUsd: Math.round((Number(okxItem.volCcy24h) || 0) * last),
          maxLeverage: 15,
          updatedAtMs: probeNow,
          latencyMs: okxSwapProbe.latencyMs,
        });
      }

      if (probedEntries.length > 0) {
        this.marketDirectory.push(...probedEntries);
        results = searchMarketDirectory(this.marketDirectory, query, {
          marketType: options?.marketType,
          exchange: options?.exchange,
          limit,
        });
      }
    }

    return {
      results,
      totalIndexed: this.marketDirectory.length,
    };
  }

  /**
   * Activates ANY searched pair into the live tracking watchlist and hydrates real
   * 1h OHLCV candles, RSI(14), Market Regime, and derivatives telemetry immediately.
   */
  public async activatePair(
    rawSymbol: string,
    marketType?: MarketType,
    exchange?: string,
  ): Promise<MarketTicker | null> {
    const symbol = sanitizeMarketSymbolInput(rawSymbol);
    if (!symbol) return null;
    const existing = this.getTicker(symbol, marketType, exchange);
    if (existing && existing.lastPrice > 0 && (!exchange || existing.exchange.toUpperCase() === exchange.trim().toUpperCase())) {
      if (existing.rsi14 === null) {
        await this.getCandles(existing.symbol, existing.marketType, '1h', existing.exchange);
      }
      return this.getTicker(existing.symbol, existing.marketType, existing.exchange) ?? existing;
    }

    // Ensure directory has matching entry (run live search probe if needed)
    let cfg = this.findUniverseConfig(symbol, marketType, exchange);
    if (!cfg) {
      const searchRes = await this.searchMarkets(symbol, {
        marketType: marketType ?? 'ALL',
        exchange: exchange ?? 'ALL',
        limit: 5,
      });
      if (searchRes.results.length > 0) {
        cfg = this.directoryEntryToConfig(searchRes.results[0]);
      } else if (marketType || exchange) {
        cfg = this.findUniverseConfig(symbol, undefined, undefined);
        if (!cfg) {
          const wideSearch = await this.searchMarkets(symbol, {
            marketType: 'ALL',
            exchange: 'ALL',
            limit: 5,
          });
          if (wideSearch.results.length > 0) {
            cfg = this.directoryEntryToConfig(wideSearch.results[0]);
          }
        }
      }
    }
    if (!cfg) return null;

    // Register in dynamicConfigs if not already tracked in active configs
    const alreadyInConfigs = this.getActiveConfigs().some(
      (c) =>
        c.symbol.toUpperCase() === cfg!.symbol.toUpperCase() &&
        c.marketType === cfg!.marketType &&
        c.exchangeId === cfg!.exchangeId,
    );
    if (!alreadyInConfigs) {
      this.dynamicConfigs = evictDynamicPairConfigsPreservingPinned(
        [...this.dynamicConfigs, cfg],
        this.pinnedPairKeys,
        35,
      );
      this.syncRealtimeStreamSubscriptions();
    }

    // Build immediate MarketTicker snapshot from cached live marketDirectory entry
    const dirEntry =
      this.marketDirectory.find(
        (d) =>
          d.symbol.toUpperCase() === cfg!.symbol.toUpperCase() &&
          d.marketType === cfg!.marketType &&
          d.exchangeId === cfg!.exchangeId,
      ) ??
      this.marketDirectory.find(
        (d) => d.symbol.toUpperCase() === cfg!.symbol.toUpperCase() && d.marketType === cfg!.marketType,
      );

    const now = Date.now();
    const lastPrice = dirEntry?.lastPrice ?? 0;
    const bidPrice = dirEntry?.bidPrice ?? lastPrice;
    const askPrice = dirEntry?.askPrice ?? lastPrice;
    const spreadBps =
      lastPrice > 0 && askPrice >= bidPrice
        ? Number((((askPrice - bidPrice) / lastPrice) * 10_000).toFixed(2))
        : 0;
    const volume24hUsd = dirEntry?.volume24hUsd ?? 0;

    let openInterestUsd: number | null = null;
    let fundingRatePct: number | null = null;
    if (cfg.marketType === 'PERPETUAL' && lastPrice > 0) {
      if (cfg.exchangeId === 'binance') {
        const [oiRes, premRes] = await Promise.all([
          fetchJsonWithTimeout<{ openInterest?: string }>(
            `https://fapi.binance.com/fapi/v1/openInterest?symbol=${encodeURIComponent(cfg.nativeSymbol)}`,
            2500,
          ),
          fetchJsonWithTimeout<{ lastFundingRate?: string }>(
            `https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(cfg.nativeSymbol)}`,
            2500,
          ),
        ]);
        const oiQty = Number(oiRes.data?.openInterest);
        if (oiRes.ok && Number.isFinite(oiQty) && oiQty >= 0) {
          openInterestUsd = Math.round(oiQty * lastPrice);
        }
        const fr = Number(premRes.data?.lastFundingRate);
        if (premRes.ok && Number.isFinite(fr)) {
          fundingRatePct = Number((fr * 100).toFixed(4));
        }
      } else if (cfg.exchangeId === 'okx') {
        const [oiRes, frRes] = await Promise.all([
          fetchJsonWithTimeout<{ data?: Array<{ oiUsd?: string }> }>(
            `https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${encodeURIComponent(cfg.nativeSymbol)}`,
            2500,
          ),
          fetchJsonWithTimeout<{ data?: Array<{ fundingRate?: string }> }>(
            `https://www.okx.com/api/v5/public/funding-rate?instId=${encodeURIComponent(cfg.nativeSymbol)}`,
            2500,
          ),
        ]);
        const oiUsd = Number(oiRes.data?.data?.[0]?.oiUsd);
        if (oiRes.ok && Number.isFinite(oiUsd) && oiUsd >= 0) openInterestUsd = Math.round(oiUsd);
        const fr = Number(frRes.data?.data?.[0]?.fundingRate);
        if (frRes.ok && Number.isFinite(fr)) fundingRatePct = Number((fr * 100).toFixed(4));
      }
    }

    const sourceLabel =
      cfg.exchangeId === 'binance'
        ? cfg.marketType === 'PERPETUAL'
          ? 'Binance Futures FAPI'
          : 'Binance Spot REST'
        : cfg.exchangeId === 'bybit'
          ? 'Bybit V5 Linear REST'
          : cfg.exchangeId === 'okx'
            ? cfg.marketType === 'PERPETUAL'
              ? 'OKX V5 Swap REST'
              : 'OKX V5 Spot REST'
            : `${cfg.exchange} REST`;

    const activatedTimestamp = dirEntry?.updatedAtMs ?? Date.now();
    const initialHigh24 = dirEntry?.high24h && dirEntry.high24h > 0 ? dirEntry.high24h : lastPrice;
    const initialLow24 = dirEntry?.low24h && dirEntry.low24h > 0 ? dirEntry.low24h : lastPrice;
    const initialVol24 =
      lastPrice > 0 && initialHigh24 > initialLow24
        ? Number((((initialHigh24 - initialLow24) / lastPrice) * 100).toFixed(2))
        : 0;
    const quoteAgeMs = Math.max(0, Date.now() - activatedTimestamp);
    const dirStatus: DataSourceStatus =
      lastPrice <= 0
        ? 'UNAVAILABLE'
        : quoteAgeMs > 120_000
          ? 'STALE'
          : 'LIVE_EXCHANGE';

    const activated: MarketTicker = {
      symbol: cfg.symbol,
      baseAsset: cfg.base,
      quoteAsset: cfg.quote,
      exchange: cfg.exchange,
      marketType: cfg.marketType,
      lastPrice,
      bidPrice,
      askPrice,
      change24hPct: dirEntry?.change24hPct ?? 0,
      high24h: initialHigh24,
      low24h: initialLow24,
      volume24hUsd,
      openInterestUsd,
      fundingRatePct,
      spreadBps,
      volatility24hPct: initialVol24,
      rsi14: null,
      regime: 'UNKNOWN_REGIME',
      liquidityScore: computeLiquidityScore(volume24hUsd, spreadBps),
      dataStatus: dirStatus,
      sourceLabel,
      timestampUtc: activatedTimestamp,
      latencyMs: dirEntry?.latencyMs ?? this.exchangeTelemetry.get(cfg.exchangeId)?.apiLatencyMs ?? 0,
      tickSize: normalizePricePrecision(lastPrice),
      lotSize: 0.001,
      minOrderUsd: 10,
      maxLeverage: cfg.maxLeverage,
      tradingStatus: 'TRADING',
    };

    const tkIdx = this.tickers.findIndex(
      (t) =>
        t.symbol.toUpperCase() === activated.symbol.toUpperCase() &&
        t.marketType === activated.marketType &&
        t.exchange === activated.exchange,
    );
    if (tkIdx >= 0) {
      this.tickers[tkIdx] = activated;
    } else {
      this.tickers.push(activated);
    }
    this.recordOiSnapshot(
      activated.symbol,
      activated.marketType,
      activated.exchange,
      activated.openInterestUsd,
      activated.fundingRatePct,
      activated.lastPrice,
      activated.timestampUtc,
    );

    // Hydrate real 1h OHLCV candles immediately so high24h/low24h/RSI/Regime are accurate
    const candleRes = await this.getCandles(cfg.symbol, cfg.marketType, '1h', cfg.exchange);
    if (candleRes.candles.length >= 24) {
      const last24 = candleRes.candles.slice(-24);
      const high24 = Math.max(...last24.map((c) => c.high));
      const low24 = Math.min(...last24.map((c) => c.low));
      activated.high24h = high24;
      activated.low24h = low24;
      if (activated.lastPrice > 0 && high24 >= low24) {
        activated.volatility24hPct = Number(
          (((high24 - low24) / activated.lastPrice) * 100).toFixed(2),
        );
      }
      const ind = computeAllIndicators(candleRes.candles);
      activated.rsi14 = Number(ind.rsi14.toFixed(1));
      activated.regime = detectMarketRegime(ind, activated.lastPrice, activated.volatility24hPct);
    }

    if (this.wsStarted) {
      this.syncRealtimeStreamSubscriptions();
    }

    return activated;
  }

  public peekCachedCandles(
    symbol: string,
    marketType: MarketType = 'PERPETUAL',
    interval = '1h',
    exchange?: string,
  ): Candle[] {
    const cleanSymbol = sanitizeMarketSymbolInput(symbol);
    const normalizedInterval = interval.trim();
    const safeInterval =
      normalizedInterval === '1D' ? '1d' : normalizedInterval.toLowerCase();
    if (!cleanSymbol || !ALLOWED_CANDLE_INTERVALS.has(safeInterval)) {
      return [];
    }
    const cfg = this.findUniverseConfig(cleanSymbol, marketType, exchange);
    const resolvedExchange = (cfg?.exchange ?? exchange ?? '').toUpperCase();
    const exactKey = `${cleanSymbol.toUpperCase()}|${marketType}|${resolvedExchange}|${safeInterval}`;
    const exact = this.candleCache.get(exactKey);
    if (exact && exact.candles.length > 0) {
      return exact.candles;
    }
    const prefix = `${cleanSymbol.toUpperCase()}|${marketType}|`;
    const suffix = `|${safeInterval}`;
    for (const [k, v] of this.candleCache.entries()) {
      if (k.startsWith(prefix) && k.endsWith(suffix) && v.candles.length > 0) {
        return v.candles;
      }
    }
    return [];
  }

  public async getCandles(
    symbol: string,
    marketType: MarketType = 'PERPETUAL',
    interval = '1h',
    exchange?: string,
  ): Promise<{ candles: Candle[]; status: DataSourceStatus; source: string }> {
    const cleanSymbol = sanitizeMarketSymbolInput(symbol);
    const normalizedInterval = interval.trim();
    const safeInterval =
      normalizedInterval === '1D' ? '1d' : normalizedInterval.toLowerCase();
    if (!cleanSymbol || !ALLOWED_CANDLE_INTERVALS.has(safeInterval)) {
      return {
        candles: [],
        status: 'UNAVAILABLE',
        source: 'Invalid symbol or interval parameter',
      };
    }

    const cfg = this.findUniverseConfig(cleanSymbol, marketType, exchange);
    const resolvedExchange = (cfg?.exchange ?? exchange ?? '').toUpperCase();
    const key = `${cleanSymbol.toUpperCase()}|${marketType}|${resolvedExchange}|${safeInterval}`;
    const liveTicker = this.getTicker(cleanSymbol, marketType, cfg?.exchange ?? exchange);
    const cached = this.candleCache.get(key);
    if (cached && cached.candles.length > 0 && Date.now() - cached.fetchedAt < 30_000) {
      const stitched =
        liveTicker && liveTicker.dataStatus === 'LIVE_EXCHANGE' && liveTicker.lastPrice > 0
          ? mergeLiveTickIntoCandles(cached.candles, liveTicker.lastPrice, liveTicker.timestampUtc, safeInterval)
          : cached.candles;
      return { candles: stitched, status: cached.status, source: cached.source };
    }

    const activeFetch = this.inFlightCandles.get(key);
    if (activeFetch) {
      return activeFetch;
    }

    const fetchTask = (async (): Promise<{ candles: Candle[]; status: DataSourceStatus; source: string }> => {
    let candles: Candle[] = [];
    let sourceLabel = cfg ? `${cfg.exchange} Klines` : 'Exchange Klines';

    if (cfg) {
      if (cfg.exchangeId === 'binance') {
        const baseUrl =
          cfg.marketType === 'PERPETUAL'
            ? 'https://fapi.binance.com/fapi/v1/klines'
            : 'https://api.binance.com/api/v3/klines';
        const res = await fetchJsonWithTimeout<Array<[number, string, string, string, string, string]>>(
          `${baseUrl}?symbol=${encodeURIComponent(cfg.nativeSymbol)}&interval=${encodeURIComponent(safeInterval)}&limit=160`,
          3500,
        );
        if (res.ok && Array.isArray(res.data)) {
          candles = res.data.map((k) => ({
            timestamp: Number(k[0]),
            open: Number(k[1]),
            high: Number(k[2]),
            low: Number(k[3]),
            close: Number(k[4]),
            volume: Number(k[5]),
          }));
          sourceLabel =
            cfg.marketType === 'PERPETUAL' ? 'Binance Futures Klines' : 'Binance Spot Klines';
        }
      } else if (cfg.exchangeId === 'bybit') {
        const bybitIv =
          safeInterval === '1m'
            ? '1'
            : safeInterval === '5m'
              ? '5'
              : safeInterval === '15m'
                ? '15'
                : safeInterval === '30m'
                  ? '30'
                  : safeInterval === '4h'
                    ? '240'
                    : safeInterval === '1d'
                      ? 'D'
                      : '60';
        const res = await fetchJsonWithTimeout<{
          retCode: number;
          result?: { list?: Array<[string, string, string, string, string, string]> };
        }>(
          `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(cfg.nativeSymbol)}&interval=${bybitIv}&limit=160`,
          3500,
        );
        if (res.ok && res.data?.retCode === 0 && Array.isArray(res.data.result?.list)) {
          candles = [...res.data.result.list]
            .reverse()
            .map((k) => ({
              timestamp: Number(k[0]),
              open: Number(k[1]),
              high: Number(k[2]),
              low: Number(k[3]),
              close: Number(k[4]),
              volume: Number(k[5]),
            }));
          sourceLabel = 'Bybit V5 Linear Klines';
        }
      } else if (cfg.exchangeId === 'okx') {
        const okxBar =
          safeInterval === '1m'
            ? '1m'
            : safeInterval === '5m'
              ? '5m'
              : safeInterval === '15m'
                ? '15m'
                : safeInterval === '30m'
                  ? '30m'
                  : safeInterval === '4h'
                    ? '4H'
                    : safeInterval === '1d'
                      ? '1D'
                      : '1H';
        const res = await fetchJsonWithTimeout<{
          code: string;
          data?: Array<[string, string, string, string, string, string]>;
        }>(
          `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(cfg.nativeSymbol)}&bar=${okxBar}&limit=160`,
          3500,
        );
        if (res.ok && res.data?.code === '0' && Array.isArray(res.data.data)) {
          candles = [...res.data.data]
            .reverse()
            .map((k) => ({
              timestamp: Number(k[0]),
              open: Number(k[1]),
              high: Number(k[2]),
              low: Number(k[3]),
              close: Number(k[4]),
              volume: Number(k[5]),
            }));
          sourceLabel = `OKX V5 ${cfg.marketType} Candles`;
        }
      } else if (cfg.exchangeId === 'kraken') {
        const krIv =
          safeInterval === '1m'
            ? 1
            : safeInterval === '5m'
              ? 5
              : safeInterval === '15m'
                ? 15
                : safeInterval === '30m'
                  ? 30
                  : safeInterval === '4h'
                    ? 240
                    : safeInterval === '1d'
                      ? 1440
                      : 60;
        const res = await fetchJsonWithTimeout<{
          error: string[];
          result?: Record<string, Array<[number, string, string, string, string, string, string]>>;
        }>(
          `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(cfg.nativeSymbol)}&interval=${krIv}`,
          3500,
        );
        const series = res.ok && res.data?.result ? res.data.result[cfg.nativeSymbol] : undefined;
        if (Array.isArray(series)) {
          candles = series.slice(-160).map((k) => ({
            timestamp: Number(k[0]) * 1000,
            open: Number(k[1]),
            high: Number(k[2]),
            low: Number(k[3]),
            close: Number(k[4]),
            volume: Number(k[6]),
          }));
          sourceLabel = 'Kraken OHLC REST';
        }
      } else if (cfg.exchangeId === 'coinbase') {
        const gran =
          safeInterval === '1m'
            ? 60
            : safeInterval === '5m'
              ? 300
              : safeInterval === '15m'
                ? 900
                : safeInterval === '30m'
                  ? 1800
                  : safeInterval === '4h'
                    ? 14400
                    : safeInterval === '1d'
                      ? 86400
                      : 3600;
        const res = await fetchJsonWithTimeout<Array<[number, number, number, number, number, number]>>(
          `https://api.exchange.coinbase.com/products/${encodeURIComponent(cfg.nativeSymbol)}/candles?granularity=${gran}`,
          3500,
        );
        if (res.ok && Array.isArray(res.data)) {
          candles = [...res.data]
            .slice(0, 160)
            .reverse()
            .map((k) => ({
              timestamp: Number(k[0]) * 1000,
              low: Number(k[1]),
              high: Number(k[2]),
              open: Number(k[3]),
              close: Number(k[4]),
              volume: Number(k[5]),
            }));
          sourceLabel = 'Coinbase Exchange Candles';
        }
      }
    }

    // Authentic Cross-Venue Fallback: if the primary exchange endpoint timed out or is regionally blocked (e.g. HTTP 451),
    // try live OKX / Bybit / Coinbase klines for the exact same normalized asset before reporting unavailable.
    if (candles.length < 20) {
      const [rawBase, rawQuote = 'USDT'] = cleanSymbol.toUpperCase().split('/');
      const base = rawBase.trim();
      const quote = rawQuote.trim() || 'USDT';

      if (candles.length < 20 && cfg?.exchangeId !== 'okx') {
        const okxBar =
          safeInterval === '1m'
            ? '1m'
            : safeInterval === '5m'
              ? '5m'
              : safeInterval === '15m'
                ? '15m'
                : safeInterval === '30m'
                  ? '30m'
                  : safeInterval === '4h'
                    ? '4H'
                    : safeInterval === '1d'
                      ? '1D'
                      : '1H';
        const okxInstId =
          marketType === 'PERPETUAL' ? `${base}-${quote}-SWAP` : `${base}-${quote}`;
        const res = await fetchJsonWithTimeout<{
          code: string;
          data?: Array<[string, string, string, string, string, string]>;
        }>(
          `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(okxInstId)}&bar=${okxBar}&limit=160`,
          3500,
        );
        if (res.ok && res.data?.code === '0' && Array.isArray(res.data.data) && res.data.data.length >= 20) {
          candles = [...res.data.data]
            .reverse()
            .map((k) => ({
              timestamp: Number(k[0]),
              open: Number(k[1]),
              high: Number(k[2]),
              low: Number(k[3]),
              close: Number(k[4]),
              volume: Number(k[5]),
            }));
          sourceLabel = `${cfg?.exchange ?? 'Exchange'} · OKX Cross-Venue Fallback`;
        }
      }

      if (candles.length < 20 && cfg?.exchangeId !== 'bybit') {
        const bybitIv =
          safeInterval === '1m'
            ? '1'
            : safeInterval === '5m'
              ? '5'
              : safeInterval === '15m'
                ? '15'
                : safeInterval === '30m'
                  ? '30'
                  : safeInterval === '4h'
                    ? '240'
                    : safeInterval === '1d'
                      ? 'D'
                      : '60';
        const bybitCategory = marketType === 'PERPETUAL' ? 'linear' : 'spot';
        const res = await fetchJsonWithTimeout<{
          retCode: number;
          result?: { list?: Array<[string, string, string, string, string, string]> };
        }>(
          `https://api.bybit.com/v5/market/kline?category=${bybitCategory}&symbol=${encodeURIComponent(`${base}${quote}`)}&interval=${bybitIv}&limit=160`,
          3500,
        );
        if (
          res.ok &&
          res.data?.retCode === 0 &&
          Array.isArray(res.data.result?.list) &&
          res.data.result.list.length >= 20
        ) {
          candles = [...res.data.result.list]
            .reverse()
            .map((k) => ({
              timestamp: Number(k[0]),
              open: Number(k[1]),
              high: Number(k[2]),
              low: Number(k[3]),
              close: Number(k[4]),
              volume: Number(k[5]),
            }));
          sourceLabel = `${cfg?.exchange ?? 'Exchange'} · Bybit Cross-Venue Fallback`;
        }
      }

      if (candles.length < 20 && cfg?.exchangeId !== 'coinbase') {
        const gran =
          safeInterval === '1m'
            ? 60
            : safeInterval === '5m'
              ? 300
              : safeInterval === '15m'
                ? 900
                : safeInterval === '30m'
                  ? 1800
                  : safeInterval === '4h'
                    ? 14400
                    : safeInterval === '1d'
                      ? 86400
                      : 3600;
        const cbProduct = `${base}-${quote === 'USDT' ? 'USD' : quote}`;
        const res = await fetchJsonWithTimeout<Array<[number, number, number, number, number, number]>>(
          `https://api.exchange.coinbase.com/products/${encodeURIComponent(cbProduct)}/candles?granularity=${gran}`,
          3500,
        );
        if (res.ok && Array.isArray(res.data) && res.data.length >= 20) {
          candles = [...res.data]
            .slice(0, 160)
            .reverse()
            .map((k) => ({
              timestamp: Number(k[0]) * 1000,
              low: Number(k[1]),
              high: Number(k[2]),
              open: Number(k[3]),
              close: Number(k[4]),
              volume: Number(k[5]),
            }));
          sourceLabel = `${cfg?.exchange ?? 'Exchange'} · Coinbase Cross-Venue Fallback`;
        }
      }
    }

    // Enforce strict chronological monotonicity & finite positive OHLC values
    const cleanCandles: Candle[] = [];
    let lastTs = -1;
    candles.sort((a, b) => a.timestamp - b.timestamp);
    for (const c of candles) {
      if (
        c.timestamp > lastTs &&
        c.open > 0 &&
        c.high > 0 &&
        c.low > 0 &&
        c.close > 0 &&
        c.high >= Math.max(c.open, c.close) &&
        c.low <= Math.min(c.open, c.close) &&
        c.volume >= 0
      ) {
        cleanCandles.push(c);
        lastTs = c.timestamp;
      }
    }

    if (cleanCandles.length >= 20) {
      const seriesCheck = validateCandleSeriesIntegrity({
        candles: cleanCandles,
        interval: safeInterval,
        livePrice: liveTicker?.lastPrice,
        nowMs: Date.now(),
      });
      const stitchedCandles =
        liveTicker &&
        liveTicker.dataStatus === 'LIVE_EXCHANGE' &&
        liveTicker.lastPrice > 0 &&
        seriesCheck.safeToStitchLiveTick
          ? mergeLiveTickIntoCandles(cleanCandles, liveTicker.lastPrice, liveTicker.timestampUtc, safeInterval)
          : cleanCandles;
      setBoundedMapEntry(
        this.candleCache,
        key,
        {
          candles: stitchedCandles,
          fetchedAt: Date.now(),
          status: 'LIVE_EXCHANGE',
          source: sourceLabel,
        },
        MAX_CANDLE_CACHE_ENTRIES,
      );

      // Keep ticker RSI(14) & Market Regime synchronized with live 1h OHLCV
      if (safeInterval === '1h' && cfg) {
        const tk = this.getTicker(cfg.symbol, cfg.marketType, cfg.exchange);
        if (tk && tk.lastPrice > 0) {
          const ind = computeAllIndicators(stitchedCandles);
          tk.rsi14 = Number(ind.rsi14.toFixed(1));
          tk.regime = detectMarketRegime(ind, tk.lastPrice, tk.volatility24hPct);
        }
      }

      return { candles: stitchedCandles, status: 'LIVE_EXCHANGE', source: sourceLabel };
    }

    if (cached && cached.candles.length > 0) {
      return { candles: cached.candles, status: 'STALE', source: `${cached.source} (Cached)` };
    }

    return {
      candles: [],
      status: 'UNAVAILABLE',
      source: `${cfg?.exchange ?? 'Exchange'} OHLCV Unavailable`,
    };
    })();

    this.inFlightCandles.set(key, fetchTask);
    try {
      return await fetchTask;
    } finally {
      this.inFlightCandles.delete(key);
    }
  }

  /**
   * Fetches authentic Level-2 Order Book depth directly from the pair's exchange.
   * Never fabricates synthetic liquidity levels.
   */
  public async getOrderBook(
    symbol: string,
    marketType: MarketType = 'PERPETUAL',
    exchange?: string,
  ): Promise<OrderBookSnapshot> {
    const cleanSymbol = sanitizeMarketSymbolInput(symbol);
    if (!cleanSymbol) {
      return {
        symbol: 'INVALID',
        exchange: exchange ?? 'Exchange',
        timestampUtc: Date.now(),
        bids: [],
        asks: [],
        spreadBps: 0,
        imbalanceRatio: 0,
        dataStatus: 'UNAVAILABLE',
      };
    }
    const cfg = this.findUniverseConfig(cleanSymbol, marketType, exchange);
    const ticker = this.getTicker(cleanSymbol, marketType, cfg?.exchange ?? exchange);
    const resolvedExchange = (cfg?.exchange ?? ticker?.exchange ?? exchange ?? '').toUpperCase();
    const cacheKey = `${cleanSymbol.toUpperCase()}|${marketType}|${resolvedExchange}`;
    const cached = this.orderBookCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 2000) {
      return cached.book;
    }

    const activeOb = this.inFlightOrderBooks.get(cacheKey);
    if (activeOb) {
      return activeOb;
    }

    const fetchObTask = (async (): Promise<OrderBookSnapshot> => {
    const rawBids: Array<[number, number]> = [];
    const rawAsks: Array<[number, number]> = [];

    if (cfg) {
      if (cfg.exchangeId === 'binance') {
        const baseUrl =
          cfg.marketType === 'PERPETUAL'
            ? 'https://fapi.binance.com/fapi/v1/depth'
            : 'https://api.binance.com/api/v3/depth';
        const res = await fetchJsonWithTimeout<{
          bids?: Array<[string, string]>;
          asks?: Array<[string, string]>;
        }>(`${baseUrl}?symbol=${encodeURIComponent(cfg.nativeSymbol)}&limit=10`, 2800);
        if (res.ok && res.data?.bids && res.data?.asks) {
          for (const [p, q] of res.data.bids.slice(0, 10)) rawBids.push([Number(p), Number(q)]);
          for (const [p, q] of res.data.asks.slice(0, 10)) rawAsks.push([Number(p), Number(q)]);
        }
      } else if (cfg.exchangeId === 'bybit') {
        const res = await fetchJsonWithTimeout<{
          retCode: number;
          result?: { b?: Array<[string, string]>; a?: Array<[string, string]> };
        }>(
          `https://api.bybit.com/v5/market/orderbook?category=linear&symbol=${encodeURIComponent(cfg.nativeSymbol)}&limit=10`,
          2800,
        );
        if (res.ok && res.data?.retCode === 0 && res.data.result?.b && res.data.result?.a) {
          for (const [p, q] of res.data.result.b.slice(0, 10)) rawBids.push([Number(p), Number(q)]);
          for (const [p, q] of res.data.result.a.slice(0, 10)) rawAsks.push([Number(p), Number(q)]);
        }
      } else if (cfg.exchangeId === 'okx') {
        const res = await fetchJsonWithTimeout<{
          code: string;
          data?: Array<{ bids: Array<[string, string]>; asks: Array<[string, string]> }>;
        }>(
          `https://www.okx.com/api/v5/market/books?instId=${encodeURIComponent(cfg.nativeSymbol)}&sz=10`,
          2800,
        );
        const book = res.ok && res.data?.code === '0' ? res.data.data?.[0] : undefined;
        if (book?.bids && book?.asks) {
          for (const [p, q] of book.bids.slice(0, 10)) rawBids.push([Number(p), Number(q)]);
          for (const [p, q] of book.asks.slice(0, 10)) rawAsks.push([Number(p), Number(q)]);
        }
      } else if (cfg.exchangeId === 'kraken') {
        const res = await fetchJsonWithTimeout<{
          error: string[];
          result?: Record<string, { bids: Array<[string, string]>; asks: Array<[string, string]> }>;
        }>(
          `https://api.kraken.com/0/public/Depth?pair=${encodeURIComponent(cfg.nativeSymbol)}&count=10`,
          2800,
        );
        const book = res.ok && res.data?.result ? res.data.result[cfg.nativeSymbol] : undefined;
        if (book?.bids && book?.asks) {
          for (const [p, q] of book.bids.slice(0, 10)) rawBids.push([Number(p), Number(q)]);
          for (const [p, q] of book.asks.slice(0, 10)) rawAsks.push([Number(p), Number(q)]);
        }
      } else if (cfg.exchangeId === 'coinbase') {
        const res = await fetchJsonWithTimeout<{
          bids?: Array<[string, string]>;
          asks?: Array<[string, string]>;
        }>(
          `https://api.exchange.coinbase.com/products/${encodeURIComponent(cfg.nativeSymbol)}/book?level=2`,
          2800,
        );
        if (res.ok && res.data?.bids && res.data?.asks) {
          for (const [p, q] of res.data.bids.slice(0, 10)) rawBids.push([Number(p), Number(q)]);
          for (const [p, q] of res.data.asks.slice(0, 10)) rawAsks.push([Number(p), Number(q)]);
        }
      }
    }

    let resolvedObExchange = ticker?.exchange ?? cfg?.exchange ?? exchange ?? 'Exchange';

    // Authentic Cross-Venue L2 Fallback: if primary venue L2 is blocked/timeout, pull live L2 book
    // from OKX V5 or Bybit V5 for the exact symbol & marketType with transparent venue label.
    if (rawBids.length === 0 || rawAsks.length === 0) {
      const [rawBase, rawQuote = 'USDT'] = cleanSymbol.toUpperCase().split('/');
      const base = rawBase.trim();
      const quote = rawQuote.trim() || 'USDT';

      if (cfg?.exchangeId !== 'okx') {
        const okxInstId =
          marketType === 'PERPETUAL' ? `${base}-${quote}-SWAP` : `${base}-${quote}`;
        const res = await fetchJsonWithTimeout<{
          code: string;
          data?: Array<{ bids: Array<[string, string]>; asks: Array<[string, string]> }>;
        }>(
          `https://www.okx.com/api/v5/market/books?instId=${encodeURIComponent(okxInstId)}&sz=10`,
          2800,
        );
        const book = res.ok && res.data?.code === '0' ? res.data.data?.[0] : undefined;
        if (book?.bids?.length && book?.asks?.length) {
          for (const [p, q] of book.bids.slice(0, 10)) rawBids.push([Number(p), Number(q)]);
          for (const [p, q] of book.asks.slice(0, 10)) rawAsks.push([Number(p), Number(q)]);
          resolvedObExchange = `${ticker?.exchange ?? cfg?.exchange ?? 'OKX'} · OKX L2 Relay`;
        }
      }

      if ((rawBids.length === 0 || rawAsks.length === 0) && cfg?.exchangeId !== 'bybit') {
        const bybitCategory = marketType === 'PERPETUAL' ? 'linear' : 'spot';
        const res = await fetchJsonWithTimeout<{
          retCode: number;
          result?: { b?: Array<[string, string]>; a?: Array<[string, string]> };
        }>(
          `https://api.bybit.com/v5/market/orderbook?category=${bybitCategory}&symbol=${encodeURIComponent(`${base}${quote}`)}&limit=10`,
          2800,
        );
        if (res.ok && res.data?.retCode === 0 && res.data.result?.b?.length && res.data.result?.a?.length) {
          rawBids.length = 0;
          rawAsks.length = 0;
          for (const [p, q] of res.data.result.b.slice(0, 10)) rawBids.push([Number(p), Number(q)]);
          for (const [p, q] of res.data.result.a.slice(0, 10)) rawAsks.push([Number(p), Number(q)]);
          resolvedObExchange = `${ticker?.exchange ?? cfg?.exchange ?? 'Bybit'} · Bybit L2 Relay`;
        }
      }
    }

    const validBids = rawBids.filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0);
    const validAsks = rawAsks.filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0);

    if (validBids.length > 0 && validAsks.length > 0 && validAsks[0][0] >= validBids[0][0]) {
      let bidVolUsd = 0;
      let askVolUsd = 0;
      const bids: OrderBookLevel[] = validBids.map(([price, quantity]) => {
        const totalUsd = Math.round(price * quantity);
        bidVolUsd += price * quantity;
        return { price, quantity, totalUsd };
      });
      const asks: OrderBookLevel[] = validAsks.map(([price, quantity]) => {
        const totalUsd = Math.round(price * quantity);
        askVolUsd += price * quantity;
        return { price, quantity, totalUsd };
      });

      const bestBid = bids[0].price;
      const bestAsk = asks[0].price;
      const mid = (bestBid + bestAsk) / 2;
      const spreadBps = mid > 0 ? Number((((bestAsk - bestBid) / mid) * 10_000).toFixed(2)) : 0;
      const total = bidVolUsd + askVolUsd;
      const imbalanceRatio = total > 0 ? Number(((bidVolUsd - askVolUsd) / total).toFixed(3)) : 0;

      const snapshot: OrderBookSnapshot = {
        symbol: ticker?.symbol ?? cfg?.symbol ?? cleanSymbol,
        exchange: resolvedObExchange,
        timestampUtc: Date.now(),
        bids,
        asks,
        spreadBps,
        imbalanceRatio,
        dataStatus: 'LIVE_EXCHANGE',
      };
      setBoundedMapEntry(
        this.orderBookCache,
        cacheKey,
        { book: snapshot, fetchedAt: Date.now() },
        MAX_ORDERBOOK_CACHE_ENTRIES,
      );
      const existingHistory = this.orderBookHistory.get(cacheKey) ?? [];
      const lastSnap = existingHistory[existingHistory.length - 1];
      if (!lastSnap || snapshot.timestampUtc - lastSnap.timestampUtc >= 500) {
        const updatedHistory = [...existingHistory, snapshot].slice(-12);
        setBoundedMapEntry(
          this.orderBookHistory,
          cacheKey,
          updatedHistory,
          MAX_ORDERBOOK_CACHE_ENTRIES,
        );
      }
      return snapshot;
    }

    if (cached && Date.now() - cached.fetchedAt < 300_000) {
      return { ...cached.book, dataStatus: 'STALE' };
    }

    return {
      symbol: ticker?.symbol ?? cfg?.symbol ?? cleanSymbol,
      exchange: ticker?.exchange ?? cfg?.exchange ?? 'Exchange',
      timestampUtc: Date.now(),
      bids: [],
      asks: [],
      spreadBps: ticker && ticker.spreadBps > 0 ? ticker.spreadBps : 0,
      imbalanceRatio: 0,
      dataStatus: 'UNAVAILABLE',
    };
    })();

    this.inFlightOrderBooks.set(cacheKey, fetchObTask);
    try {
      return await fetchObTask;
    } finally {
      this.inFlightOrderBooks.delete(cacheKey);
    }
  }

  public async getOpenInterestHistory(
    symbol: string,
    marketType: MarketType = 'PERPETUAL',
    interval = '1h',
    exchange?: string,
  ): Promise<DerivativeOiPoint[]> {
    if (marketType !== 'PERPETUAL' && marketType !== 'FUTURES') {
      return [];
    }
    const cleanSymbol = sanitizeMarketSymbolInput(symbol);
    if (!cleanSymbol) return [];

    const cfg = this.findUniverseConfig(cleanSymbol, marketType, exchange);
    const liveTicker = this.getTicker(cleanSymbol, marketType, cfg?.exchange ?? exchange);
    const resolvedExchange = (cfg?.exchange ?? liveTicker?.exchange ?? exchange ?? '').toUpperCase();
    const safeInterval = interval.trim().toLowerCase() === '1d' ? '1d' : interval.trim().toLowerCase();
    const observedKey = tickerKey(cleanSymbol, marketType, cfg?.exchange ?? liveTicker?.exchange ?? exchange);
    const observed = this.oiObservedHistory.get(observedKey) ?? [];

    const mergeWithObserved = (apiPts: DerivativeOiPoint[]): DerivativeOiPoint[] => {
      const merged = new Map<number, DerivativeOiPoint>();
      for (const p of apiPts) {
        if (p.timestamp > 0 && p.openInterestUsd > 0) merged.set(p.timestamp, p);
      }
      for (const p of observed) {
        if (p.timestamp > 0 && p.openInterestUsd > 0) merged.set(p.timestamp, p);
      }
      if (
        liveTicker?.openInterestUsd &&
        liveTicker.openInterestUsd > 0 &&
        liveTicker.timestampUtc > 0
      ) {
        merged.set(liveTicker.timestampUtc, {
          timestamp: liveTicker.timestampUtc,
          openInterestUsd: Math.round(liveTicker.openInterestUsd),
          fundingRatePct: liveTicker.fundingRatePct,
          price: liveTicker.lastPrice,
        });
      }
      return Array.from(merged.values()).sort((a, b) => a.timestamp - b.timestamp).slice(-48);
    };

    const cacheKey = `${cleanSymbol.toUpperCase()}|${marketType}|${resolvedExchange}|${safeInterval}`;
    const cached = this.oiHistApiCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 180_000) {
      return mergeWithObserved(cached.points);
    }

    const activeReq = this.inFlightOiHist.get(cacheKey);
    if (activeReq) {
      return activeReq;
    }

    const fetchOiTask = (async (): Promise<DerivativeOiPoint[]> => {
      let apiPoints: DerivativeOiPoint[] = [];
      const [rawBase = '', rawQuote = 'USDT'] = cleanSymbol.split('/');
      const base = rawBase.trim();
      const quote = rawQuote.trim() || 'USDT';
      const bnPeriod =
        safeInterval === '1m' || safeInterval === '5m'
          ? '5m'
          : safeInterval === '15m'
            ? '15m'
            : safeInterval === '30m'
              ? '30m'
              : safeInterval === '4h'
                ? '4h'
                : safeInterval === '1d'
                  ? '1d'
                  : '1h';

      if (cfg?.exchangeId === 'bybit') {
        const bybitPeriod =
          bnPeriod === '5m'
            ? '5min'
            : bnPeriod === '15m'
              ? '15min'
              : bnPeriod === '30m'
                ? '30min'
                : bnPeriod === '4h'
                  ? '4h'
                  : bnPeriod === '1d'
                    ? '1d'
                    : '1h';
        const res = await fetchJsonWithTimeout<{
          retCode: number;
          result?: { list?: Array<{ openInterest?: string; timestamp?: string }> };
        }>(
          `https://api.bybit.com/v5/market/open-interest?category=linear&symbol=${encodeURIComponent(cfg.nativeSymbol)}&intervalTime=${bybitPeriod}&limit=24`,
          2500,
        );
        const list = res.ok && res.data?.retCode === 0 ? res.data.result?.list : undefined;
        if (Array.isArray(list) && list.length > 0) {
          const ordered = [...list].reverse();
          const newestQty = Number(ordered[ordered.length - 1]?.openInterest);
          const scale =
            liveTicker?.openInterestUsd && liveTicker.openInterestUsd > 0 && newestQty > 0
              ? liveTicker.openInterestUsd / newestQty
              : liveTicker?.lastPrice && liveTicker.lastPrice > 0
                ? liveTicker.lastPrice
                : 0;
          if (scale > 0) {
            apiPoints = ordered
              .map((row) => ({
                timestamp: Number(row.timestamp),
                openInterestUsd: Math.round(Number(row.openInterest) * scale),
              }))
              .filter((p) => Number.isFinite(p.timestamp) && p.timestamp > 0 && p.openInterestUsd > 0);
          }
        }
      } else {
        const bnSym =
          cfg?.exchangeId === 'binance'
            ? cfg.nativeSymbol
            : `${base}${quote}`;
        const res = await fetchJsonWithTimeout<
          Array<{ sumOpenInterest?: string; sumOpenInterestValue?: string; timestamp?: number }>
        >(
          `https://fapi.binance.com/futures/data/openInterestHist?symbol=${encodeURIComponent(bnSym)}&period=${bnPeriod}&limit=24`,
          2500,
        );
        if (res.ok && Array.isArray(res.data)) {
          apiPoints = res.data
            .map((row) => ({
              timestamp: Number(row.timestamp),
              openInterestUsd: Math.round(Number(row.sumOpenInterestValue)),
            }))
            .filter((p) => Number.isFinite(p.timestamp) && p.timestamp > 0 && p.openInterestUsd > 0);
        }
      }

      setBoundedMapEntry(
        this.oiHistApiCache,
        cacheKey,
        { points: apiPoints, fetchedAt: Date.now() },
        140,
      );
      return mergeWithObserved(apiPoints);
    })();

    this.inFlightOiHist.set(cacheKey, fetchOiTask);
    try {
      return await fetchOiTask;
    } finally {
      this.inFlightOiHist.delete(cacheKey);
    }
  }

  public getOrderBookHistory(
    symbol: string,
    marketType: MarketType = 'PERPETUAL',
    exchange?: string,
  ): OrderBookSnapshot[] {
    const cleanSymbol = sanitizeMarketSymbolInput(symbol);
    if (!cleanSymbol) return [];
    const cfg = this.findUniverseConfig(cleanSymbol, marketType, exchange);
    const ticker = this.getTicker(cleanSymbol, marketType, cfg?.exchange ?? exchange);
    const resolvedExchange = (cfg?.exchange ?? ticker?.exchange ?? exchange ?? '').toUpperCase();
    const exactKey = `${cleanSymbol.toUpperCase()}|${marketType}|${resolvedExchange}`;
    const exact = this.orderBookHistory.get(exactKey);
    if (exact && exact.length > 0) return exact;
    const prefix = `${cleanSymbol.toUpperCase()}|${marketType}|`;
    for (const [k, v] of this.orderBookHistory.entries()) {
      if (k.startsWith(prefix) && v.length > 0) return v;
    }
    return [];
  }

  /**
   * Fetches real executed trade tape prints (aggTrades / recent trades) directly from public exchange APIs.
   * Never fabricates prints; returns empty array if unavailable.
   */
  public async getRecentTrades(
    symbol: string,
    marketType: MarketType = 'PERPETUAL',
    exchange?: string,
  ): Promise<ExchangeTradePrint[]> {
    const cleanSymbol = sanitizeMarketSymbolInput(symbol);
    if (!cleanSymbol) return [];

    const cfg = this.findUniverseConfig(cleanSymbol, marketType, exchange);
    const liveTicker = this.getTicker(cleanSymbol, marketType, cfg?.exchange ?? exchange);
    const resolvedExchange = (cfg?.exchange ?? liveTicker?.exchange ?? exchange ?? '').toUpperCase();
    const cacheKey = `${cleanSymbol.toUpperCase()}|${marketType}|${resolvedExchange}`;
    const cached = this.tradeTapeCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 4_000) {
      return cached.trades;
    }

    const activeReq = this.inFlightTradeTape.get(cacheKey);
    if (activeReq) {
      return activeReq;
    }

    const fetchTapeTask = (async (): Promise<ExchangeTradePrint[]> => {
      let trades: ExchangeTradePrint[] = [];
      const [rawBase = '', rawQuote = 'USDT'] = cleanSymbol.split('/');
      const base = rawBase.trim();
      const quote = rawQuote.trim() || 'USDT';

      const parseBinanceTrades = (rows: Array<{ a?: number; p?: string; q?: string; T?: number; m?: boolean }>) =>
        rows
          .map((r, idx): ExchangeTradePrint => {
            const price = Number(r.p);
            const quantity = Number(r.q);
            return {
              id: String(r.a ?? `BN-${r.T ?? idx}-${idx}`),
              timestamp: Number(r.T),
              price,
              quantity,
              notionalUsd: Number((price * quantity).toFixed(2)),
              side: r.m ? 'SELL' : 'BUY',
            };
          })
          .filter(
            (t) =>
              Number.isFinite(t.timestamp) &&
              t.timestamp > 0 &&
              Number.isFinite(t.price) &&
              t.price > 0 &&
              Number.isFinite(t.quantity) &&
              t.quantity > 0,
          );

      if (cfg?.exchangeId === 'binance') {
        const url =
          cfg.marketType === 'PERPETUAL'
            ? `https://fapi.binance.com/fapi/v1/aggTrades?symbol=${encodeURIComponent(cfg.nativeSymbol)}&limit=250`
            : `https://api.binance.com/api/v3/aggTrades?symbol=${encodeURIComponent(cfg.nativeSymbol)}&limit=250`;
        const res = await fetchJsonWithTimeout<
          Array<{ a?: number; p?: string; q?: string; T?: number; m?: boolean }>
        >(url, 2600);
        if (res.ok && Array.isArray(res.data)) {
          trades = parseBinanceTrades(res.data);
        }
      } else if (cfg?.exchangeId === 'bybit') {
        const cat = cfg.marketType === 'PERPETUAL' ? 'linear' : 'spot';
        const res = await fetchJsonWithTimeout<{
          retCode: number;
          result?: { list?: Array<{ execId?: string; price?: string; size?: string; side?: string; time?: string }> };
        }>(
          `https://api.bybit.com/v5/market/recent-trade?category=${cat}&symbol=${encodeURIComponent(cfg.nativeSymbol)}&limit=250`,
          2600,
        );
        if (res.ok && res.data?.retCode === 0 && Array.isArray(res.data.result?.list)) {
          trades = res.data.result.list
            .map((r, idx): ExchangeTradePrint => {
              const price = Number(r.price);
              const quantity = Number(r.size);
              return {
                id: r.execId ?? `BY-${r.time ?? idx}-${idx}`,
                timestamp: Number(r.time),
                price,
                quantity,
                notionalUsd: Number((price * quantity).toFixed(2)),
                side: r.side?.toUpperCase() === 'BUY' ? 'BUY' : 'SELL',
              };
            })
            .filter((t) => Number.isFinite(t.timestamp) && t.timestamp > 0 && t.price > 0 && t.quantity > 0);
        }
      } else if (cfg?.exchangeId === 'okx') {
        const res = await fetchJsonWithTimeout<{
          code: string;
          data?: Array<{ tradeId?: string; px?: string; sz?: string; side?: string; ts?: string }>;
        }>(
          `https://www.okx.com/api/v5/market/trades?instId=${encodeURIComponent(cfg.nativeSymbol)}&limit=100`,
          2600,
        );
        if (res.ok && res.data?.code === '0' && Array.isArray(res.data.data)) {
          trades = res.data.data
            .map((r, idx): ExchangeTradePrint => {
              const price = Number(r.px);
              const quantity = Number(r.sz);
              return {
                id: r.tradeId ?? `OKX-${r.ts ?? idx}-${idx}`,
                timestamp: Number(r.ts),
                price,
                quantity,
                notionalUsd: Number((price * quantity).toFixed(2)),
                side: r.side?.toUpperCase() === 'BUY' ? 'BUY' : 'SELL',
              };
            })
            .filter((t) => Number.isFinite(t.timestamp) && t.timestamp > 0 && t.price > 0 && t.quantity > 0);
        }
      } else if (cfg?.exchangeId === 'kraken') {
        const res = await fetchJsonWithTimeout<{
          error: string[];
          result?: Record<string, Array<[string, string, number, string]>>;
        }>(`https://api.kraken.com/0/public/Trades?pair=${encodeURIComponent(cfg.nativeSymbol)}`, 2600);
        const list = res.ok && res.data?.result ? res.data.result[cfg.nativeSymbol] : undefined;
        if (Array.isArray(list)) {
          trades = list
            .slice(-200)
            .map((r, idx): ExchangeTradePrint => {
              const price = Number(r[0]);
              const quantity = Number(r[1]);
              return {
                id: `KR-${Math.round(Number(r[2]) * 1000)}-${idx}`,
                timestamp: Math.round(Number(r[2]) * 1000),
                price,
                quantity,
                notionalUsd: Number((price * quantity).toFixed(2)),
                side: r[3] === 'b' ? 'BUY' : 'SELL',
              };
            })
            .filter((t) => Number.isFinite(t.timestamp) && t.timestamp > 0 && t.price > 0 && t.quantity > 0);
        }
      } else if (cfg?.exchangeId === 'coinbase') {
        const res = await fetchJsonWithTimeout<
          Array<{ trade_id?: number; price?: string; size?: string; side?: string; time?: string }>
        >(
          `https://api.exchange.coinbase.com/products/${encodeURIComponent(cfg.nativeSymbol)}/trades?limit=100`,
          2600,
        );
        if (res.ok && Array.isArray(res.data)) {
          trades = res.data
            .map((r, idx): ExchangeTradePrint => {
              const price = Number(r.price);
              const quantity = Number(r.size);
              const ts = r.time ? Date.parse(r.time) : 0;
              return {
                id: String(r.trade_id ?? `CB-${idx}`),
                timestamp: ts,
                price,
                quantity,
                notionalUsd: Number((price * quantity).toFixed(2)),
                // Coinbase trades `side` is maker side ('sell' maker == taker BUY)
                side: r.side?.toLowerCase() === 'sell' ? 'BUY' : 'SELL',
              };
            })
            .filter((t) => Number.isFinite(t.timestamp) && t.timestamp > 0 && t.price > 0 && t.quantity > 0);
        }
      }

      // Authentic cross-venue fallback if primary exchange tape timed out or is regionally blocked
      if (trades.length < 15 && cfg?.exchangeId !== 'okx') {
        const okxInstId = marketType === 'PERPETUAL' ? `${base}-${quote}-SWAP` : `${base}-${quote}`;
        const res = await fetchJsonWithTimeout<{
          code: string;
          data?: Array<{ tradeId?: string; px?: string; sz?: string; side?: string; ts?: string }>;
        }>(
          `https://www.okx.com/api/v5/market/trades?instId=${encodeURIComponent(okxInstId)}&limit=100`,
          2400,
        );
        if (res.ok && res.data?.code === '0' && Array.isArray(res.data.data) && res.data.data.length >= 15) {
          trades = res.data.data
            .map((r, idx): ExchangeTradePrint => {
              const price = Number(r.px);
              const quantity = Number(r.sz);
              return {
                id: r.tradeId ?? `OKX-FB-${r.ts ?? idx}-${idx}`,
                timestamp: Number(r.ts),
                price,
                quantity,
                notionalUsd: Number((price * quantity).toFixed(2)),
                side: r.side?.toUpperCase() === 'BUY' ? 'BUY' : 'SELL',
              };
            })
            .filter((t) => Number.isFinite(t.timestamp) && t.timestamp > 0 && t.price > 0 && t.quantity > 0);
        }
      }

      if (trades.length < 15 && cfg?.exchangeId !== 'bybit') {
        const cat = marketType === 'PERPETUAL' ? 'linear' : 'spot';
        const res = await fetchJsonWithTimeout<{
          retCode: number;
          result?: { list?: Array<{ execId?: string; price?: string; size?: string; side?: string; time?: string }> };
        }>(
          `https://api.bybit.com/v5/market/recent-trade?category=${cat}&symbol=${encodeURIComponent(`${base}${quote}`)}&limit=250`,
          2400,
        );
        if (res.ok && res.data?.retCode === 0 && Array.isArray(res.data.result?.list) && res.data.result.list.length >= 15) {
          trades = res.data.result.list
            .map((r, idx): ExchangeTradePrint => {
              const price = Number(r.price);
              const quantity = Number(r.size);
              return {
                id: r.execId ?? `BY-FB-${r.time ?? idx}-${idx}`,
                timestamp: Number(r.time),
                price,
                quantity,
                notionalUsd: Number((price * quantity).toFixed(2)),
                side: r.side?.toUpperCase() === 'BUY' ? 'BUY' : 'SELL',
              };
            })
            .filter((t) => Number.isFinite(t.timestamp) && t.timestamp > 0 && t.price > 0 && t.quantity > 0);
        }
      }

      trades.sort((a, b) => a.timestamp - b.timestamp);
      setBoundedMapEntry(
        this.tradeTapeCache,
        cacheKey,
        { trades, fetchedAt: Date.now() },
        140,
      );
      return trades;
    })();

    this.inFlightTradeTape.set(cacheKey, fetchTapeTask);
    try {
      return await fetchTapeTask;
    } finally {
      this.inFlightTradeTape.delete(cacheKey);
    }
  }

  /**
   * Fetches real Top Trader vs Global Account Long/Short positioning ratios & Taker Buy/Sell ratio
   * from Binance Futures public analytics endpoints. Returns [] for SPOT or unlisted symbols.
   */
  public async getWhalePositioningHistory(
    symbol: string,
    marketType: MarketType = 'PERPETUAL',
    exchange?: string,
  ): Promise<WhalePositioningRatioPoint[]> {
    if (marketType !== 'PERPETUAL' && marketType !== 'FUTURES') {
      return [];
    }
    const cleanSymbol = sanitizeMarketSymbolInput(symbol);
    if (!cleanSymbol) return [];

    const cfg = this.findUniverseConfig(cleanSymbol, marketType, exchange);
    const resolvedExchange = (cfg?.exchange ?? exchange ?? '').toUpperCase();
    const cacheKey = `${cleanSymbol.toUpperCase()}|${marketType}|${resolvedExchange}`;
    const cached = this.positioningCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 90_000) {
      return cached.points;
    }

    const activeReq = this.inFlightPositioning.get(cacheKey);
    if (activeReq) {
      return activeReq;
    }

    const fetchPosTask = (async (): Promise<WhalePositioningRatioPoint[]> => {
      const [rawBase = '', rawQuote = 'USDT'] = cleanSymbol.split('/');
      const base = rawBase.trim();
      const quote = rawQuote.trim() || 'USDT';
      const bnSym = cfg?.exchangeId === 'binance' ? cfg.nativeSymbol : `${base}${quote}`;

      const [topRes, globalRes, takerRes] = await Promise.all([
        fetchJsonWithTimeout<Array<{ timestamp?: number; longShortRatio?: string }>>(
          `https://fapi.binance.com/futures/data/topLongShortPositionRatio?symbol=${encodeURIComponent(bnSym)}&period=15m&limit=12`,
          2400,
        ),
        fetchJsonWithTimeout<Array<{ timestamp?: number; longShortRatio?: string }>>(
          `https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${encodeURIComponent(bnSym)}&period=15m&limit=12`,
          2400,
        ),
        fetchJsonWithTimeout<Array<{ timestamp?: number; buySellRatio?: string }>>(
          `https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=${encodeURIComponent(bnSym)}&period=15m&limit=12`,
          2400,
        ),
      ]);

      const merged = new Map<number, WhalePositioningRatioPoint>();
      const ensure = (ts: number): WhalePositioningRatioPoint => {
        const cur = merged.get(ts) ?? {
          timestamp: ts,
          topTraderLongShortRatio: null,
          globalLongShortRatio: null,
          takerBuySellRatio: null,
        };
        merged.set(ts, cur);
        return cur;
      };

      if (topRes.ok && Array.isArray(topRes.data)) {
        for (const r of topRes.data) {
          const ts = Number(r.timestamp);
          const ratio = Number(r.longShortRatio);
          if (Number.isFinite(ts) && ts > 0 && Number.isFinite(ratio) && ratio > 0) {
            ensure(ts).topTraderLongShortRatio = ratio;
          }
        }
      }
      if (globalRes.ok && Array.isArray(globalRes.data)) {
        for (const r of globalRes.data) {
          const ts = Number(r.timestamp);
          const ratio = Number(r.longShortRatio);
          if (Number.isFinite(ts) && ts > 0 && Number.isFinite(ratio) && ratio > 0) {
            ensure(ts).globalLongShortRatio = ratio;
          }
        }
      }
      if (takerRes.ok && Array.isArray(takerRes.data)) {
        for (const r of takerRes.data) {
          const ts = Number(r.timestamp);
          const ratio = Number(r.buySellRatio);
          if (Number.isFinite(ts) && ts > 0 && Number.isFinite(ratio) && ratio > 0) {
            ensure(ts).takerBuySellRatio = ratio;
          }
        }
      }

      const points = Array.from(merged.values()).sort((a, b) => a.timestamp - b.timestamp);
      setBoundedMapEntry(
        this.positioningCache,
        cacheKey,
        { points, fetchedAt: Date.now() },
        140,
      );
      return points;
    })();

    this.inFlightPositioning.set(cacheKey, fetchPosTask);
    try {
      return await fetchPosTask;
    } finally {
      this.inFlightPositioning.delete(cacheKey);
    }
  }

  public async getWhaleFlowContext(
    symbol: string,
    marketType: MarketType = 'PERPETUAL',
    exchange?: string,
  ): Promise<{
    recentTrades: ExchangeTradePrint[];
    positioningHistory: WhalePositioningRatioPoint[];
    orderBookHistory: OrderBookSnapshot[];
  }> {
    const [recentTrades, positioningHistory] = await Promise.all([
      this.getRecentTrades(symbol, marketType, exchange).catch(() => []),
      this.getWhalePositioningHistory(symbol, marketType, exchange).catch(() => []),
    ]);
    const orderBookHistory = this.getOrderBookHistory(symbol, marketType, exchange);
    return {
      recentTrades,
      positioningHistory,
      orderBookHistory,
    };
  }

  public isLiveFeedActive(): boolean {
    return this.tickers.some((t) => t.dataStatus === 'LIVE_EXCHANGE');
  }
}

export const marketFeed = new MarketFeedManager();
