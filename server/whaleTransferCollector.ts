import https from 'node:https';
import { URL } from 'node:url';
import {
  attributeKnownAddress,
  buildSmartTransferAlert,
  classifyWhaleTransfer,
  computeWhaleTransferFeedSummary,
} from '../src/engine/whaleTransferMonitor.ts';
import type { MarketDirectoryEntry } from '../src/engine/symbolSearch.ts';
import type {
  MarketTicker,
  OnChainWhaleTransfer,
  SmartWhaleTransferAlert,
  WhaleTransferFeedSnapshot,
} from '../src/engine/types.ts';
import { marketFeed } from './marketFeed.ts';

export function resolveWhaleAssetUsdPrice(
  asset: string,
  tickers: readonly Pick<MarketTicker, 'baseAsset' | 'quoteAsset' | 'lastPrice'>[],
  directory: readonly Pick<MarketDirectoryEntry, 'baseAsset' | 'quoteAsset' | 'lastPrice' | 'volume24hUsd'>[],
): number {
  const upper = asset.trim().toUpperCase();
  if (upper === 'USDT' || upper === 'USDC' || upper === 'FDUSD' || upper === 'DAI') {
    return 1;
  }
  const baseLookup = upper === 'WBTC' ? 'BTC' : upper;
  const matched = tickers.find(
    (t) =>
      t.baseAsset.toUpperCase() === baseLookup &&
      (t.quoteAsset.toUpperCase() === 'USDT' || t.quoteAsset.toUpperCase() === 'USD') &&
      Number.isFinite(t.lastPrice) &&
      t.lastPrice > 0,
  );
  if (matched) return matched.lastPrice;

  const dirCandidates = directory
    .filter(
      (d) =>
        d.baseAsset.toUpperCase() === baseLookup &&
        (d.quoteAsset.toUpperCase() === 'USDT' || d.quoteAsset.toUpperCase() === 'USD') &&
        Number.isFinite(d.lastPrice) &&
        d.lastPrice > 0,
    )
    .sort((a, b) => (b.volume24hUsd || 0) - (a.volume24hUsd || 0));

  return dirCandidates[0]?.lastPrice ?? 0;
}

const MEMPOOL_BASE = 'https://mempool.space/api';
const ETH_RPC_ENDPOINTS = [
  'https://ethereum-rpc.publicnode.com',
  'https://eth.llamarpc.com',
];
const ERC20_TRANSFER_TOPIC =
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

const MIN_WHALE_USD = 50_000;
const MIN_ALERT_USD = 100_000;
const MAX_TRANSFERS_BUFFER = 140;
const MAX_ALERTS_BUFFER = 48;

interface Erc20WatchToken {
  address: string;
  symbol: string;
  decimals: number;
  stablecoin: boolean;
}

const WATCHED_ERC20_TOKENS: Erc20WatchToken[] = [
  {
    address: '0xdac17f958d2ee523a2206206994597c13d831ec7',
    symbol: 'USDT',
    decimals: 6,
    stablecoin: true,
  },
  {
    address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
    symbol: 'USDC',
    decimals: 6,
    stablecoin: true,
  },
  {
    address: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599',
    symbol: 'WBTC',
    decimals: 8,
    stablecoin: false,
  },
  {
    address: '0x514910771af9ca656af840dff83e8264ecf986ca',
    symbol: 'LINK',
    decimals: 18,
    stablecoin: false,
  },
  {
    address: '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9',
    symbol: 'AAVE',
    decimals: 18,
    stablecoin: false,
  },
  {
    address: '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984',
    symbol: 'UNI',
    decimals: 18,
    stablecoin: false,
  },
  {
    address: '0x6982508145454ce325ddbe47a25d4ec3d2311933',
    symbol: 'PEPE',
    decimals: 18,
    stablecoin: false,
  },
];

const TOKEN_BY_ADDRESS = new Map<string, Erc20WatchToken>(
  WATCHED_ERC20_TOKENS.map((t) => [t.address.toLowerCase(), t]),
);

async function httpJsonV4<T>(
  rawUrl: string,
  options?: {
    method?: 'GET' | 'POST';
    body?: string;
    timeoutMs?: number;
  },
): Promise<{ ok: boolean; data: T | null }> {
  const timeoutMs = options?.timeoutMs ?? 4000;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean, data: T | null) => {
      if (settled) return;
      settled = true;
      resolve({ ok, data });
    };

    try {
      const parsed = new URL(rawUrl);
      const bodyStr = options?.body;
      const req = https.request(
        {
          hostname: parsed.hostname,
          port: parsed.port ? Number(parsed.port) : 443,
          path: `${parsed.pathname}${parsed.search}`,
          method: options?.method ?? 'GET',
          family: 4,
          timeout: timeoutMs,
          headers: {
            Accept: 'application/json',
            'User-Agent': 'OMNISENT-WhaleMonitor/1.0',
            ...(bodyStr
              ? {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(bodyStr),
                }
              : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
              finish(false, null);
              return;
            }
            try {
              const rawText = Buffer.concat(chunks).toString('utf8');
              const json = JSON.parse(rawText) as T;
              finish(true, json);
            } catch {
              finish(false, null);
            }
          });
        },
      );

      req.on('timeout', () => {
        req.destroy();
        finish(false, null);
      });
      req.on('error', () => {
        finish(false, null);
      });
      if (bodyStr) {
        req.write(bodyStr);
      }
      req.end();
    } catch {
      finish(false, null);
    }
  });
}

async function ethRpcCall<T>(method: string, params: unknown[]): Promise<T | null> {
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method,
    params,
  });

  for (const endpoint of ETH_RPC_ENDPOINTS) {
    const res = await httpJsonV4<{ result?: T; error?: unknown }>(endpoint, {
      method: 'POST',
      body,
      timeoutMs: 4200,
    });
    if (res.ok && res.data && res.data.result !== undefined && !res.data.error) {
      return res.data.result;
    }
  }
  return null;
}

function bigIntUnitsToFloat(rawHex: string, decimals: number): number {
  try {
    const clean = rawHex && rawHex !== '0x' ? rawHex : '0x0';
    const val = BigInt(clean);
    if (val <= 0n) return 0;
    const base = 10n ** BigInt(decimals);
    const whole = Number(val / base);
    const fracScale = Math.min(6, decimals);
    const fracDiv = 10n ** BigInt(Math.max(0, decimals - fracScale));
    const frac = fracDiv > 0n ? Number((val % base) / fracDiv) / 10 ** fracScale : 0;
    return whole + frac;
  } catch {
    return 0;
  }
}

function decodeTopicAddress(topic?: string): string {
  if (!topic || typeof topic !== 'string' || !topic.startsWith('0x') || topic.length < 42) {
    return '';
  }
  return `0x${topic.slice(-40).toLowerCase()}`;
}

interface MempoolRecentTx {
  txid: string;
  fee: number;
  vsize: number;
  value: number;
}

interface MempoolBlockHeader {
  id: string;
  height: number;
  timestamp: number;
  tx_count: number;
}

interface MempoolFullTx {
  txid: string;
  vin: Array<{
    prevout?: {
      scriptpubkey_address?: string;
      value?: number;
    } | null;
  }>;
  vout: Array<{
    scriptpubkey_address?: string;
    value?: number;
  }>;
  status?: {
    confirmed?: boolean;
    block_height?: number;
    block_time?: number;
  };
}

interface EthRpcLog {
  address?: string;
  topics?: string[];
  data?: string;
  transactionHash?: string;
  blockNumber?: string;
  logIndex?: string;
}

interface EthRpcBlock {
  number?: string;
  timestamp?: string;
  transactions?: Array<{
    hash?: string;
    from?: string;
    to?: string | null;
    value?: string;
  }>;
}

export class WhaleTransferCollector {
  private transfers: OnChainWhaleTransfer[] = [];
  private transferIds = new Set<string>();
  private seenBtcTxIds = new Set<string>();
  private knownAlertIds = new Set<string>();
  private lastBtcBlockHeight = 0;
  private lastEthBlockScanned = 0;
  private btcMempoolActive = false;
  private ethRpcActive = false;
  private lastSyncAtMs = 0;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private onNewAlertsCallback:
    | ((snapshot: WhaleTransferFeedSnapshot, newAlerts: SmartWhaleTransferAlert[]) => void)
    | null = null;

  private resolveAssetUsdPrice(asset: string): number {
    return resolveWhaleAssetUsdPrice(
      asset,
      marketFeed.getTickers(),
      marketFeed.getMarketDirectory(),
    );
  }

  private mergeTransfers(incoming: OnChainWhaleTransfer[]): SmartWhaleTransferAlert[] {
    if (incoming.length === 0) return [];

    let addedAny = false;
    for (const item of incoming) {
      if (this.transferIds.has(item.id)) continue;
      this.transferIds.add(item.id);
      this.transfers.push(item);
      addedAny = true;
    }

    if (!addedAny) return [];

    this.transfers.sort((a, b) => {
      if (b.timestampMs !== a.timestampMs) return b.timestampMs - a.timestampMs;
      return b.amountUsd - a.amountUsd;
    });

    if (this.transfers.length > MAX_TRANSFERS_BUFFER) {
      this.transfers = this.transfers.slice(0, MAX_TRANSFERS_BUFFER);
      this.transferIds = new Set(this.transfers.map((t) => t.id));
    }

    const newlyTriggeredAlerts: SmartWhaleTransferAlert[] = [];
    for (const tr of incoming) {
      const alert = buildSmartTransferAlert(tr, MIN_ALERT_USD);
      if (alert && !this.knownAlertIds.has(alert.id)) {
        this.knownAlertIds.add(alert.id);
        newlyTriggeredAlerts.push(alert);
      }
    }

    if (this.knownAlertIds.size > 300) {
      const currentAlerts = this.buildAlertsList();
      this.knownAlertIds = new Set(currentAlerts.map((a) => a.id));
    }

    return newlyTriggeredAlerts.sort((a, b) => b.amountUsd - a.amountUsd);
  }

  private buildAlertsList(): SmartWhaleTransferAlert[] {
    const alerts: SmartWhaleTransferAlert[] = [];
    for (const tr of this.transfers) {
      const alert = buildSmartTransferAlert(tr, MIN_ALERT_USD);
      if (alert) alerts.push(alert);
      if (alerts.length >= MAX_ALERTS_BUFFER) break;
    }
    return alerts;
  }

  private parseMempoolFullTx(
    tx: MempoolFullTx,
    btcPriceUsd: number,
    latestBlockHeight: number,
  ): OnChainWhaleTransfer | null {
    if (!tx || !tx.txid || !Array.isArray(tx.vin) || !Array.isArray(tx.vout)) return null;

    const inputAddrs = new Set<string>();
    const inputValueByAddr = new Map<string, number>();
    let bestInputAddr = '';
    let bestInputSats = -1;

    for (const vin of tx.vin) {
      const addr = vin.prevout?.scriptpubkey_address;
      const val = vin.prevout?.value ?? 0;
      if (addr) {
        inputAddrs.add(addr);
        inputValueByAddr.set(addr, (inputValueByAddr.get(addr) ?? 0) + val);
      }
    }

    for (const [addr, val] of inputValueByAddr.entries()) {
      const attr = attributeKnownAddress(addr, 'BTC');
      // Prefer attributed exchange/custody source if present; otherwise largest input
      const score = attr.kind !== 'WHALE_WALLET' ? val + 1e13 : val;
      if (score > bestInputSats) {
        bestInputSats = score;
        bestInputAddr = addr;
      }
    }

    // Aggregate non-change outputs by destination address
    const nonChangeByAddr = new Map<string, number>();
    for (const vout of tx.vout) {
      const addr = vout.scriptpubkey_address;
      const sats = vout.value ?? 0;
      if (!addr || sats <= 0) continue;
      if (inputAddrs.has(addr)) continue; // Exclude change returning to sender
      nonChangeByAddr.set(addr, (nonChangeByAddr.get(addr) ?? 0) + sats);
    }

    let bestDestAddr = '';
    let bestDestSats = 0;

    if (nonChangeByAddr.size > 0) {
      let bestPriority = -1;
      for (const [addr, sats] of nonChangeByAddr.entries()) {
        const usd = (sats / 1e8) * btcPriceUsd;
        if (usd < MIN_WHALE_USD) continue;
        const attr = attributeKnownAddress(addr, 'BTC');
        const priority = attr.kind !== 'WHALE_WALLET' ? sats + 1e13 : sats;
        if (priority > bestPriority) {
          bestPriority = priority;
          bestDestAddr = addr;
          bestDestSats = sats;
        }
      }
    } else if (tx.vin.length >= 8 && tx.vout.length <= 2) {
      // Self-consolidation of 8+ UTXOs -> 1-2 outputs (classic exchange deposit sweeping)
      const mainOut = tx.vout[0];
      if (mainOut?.scriptpubkey_address && (mainOut.value ?? 0) > 0) {
        bestDestAddr = mainOut.scriptpubkey_address;
        bestDestSats = mainOut.value ?? 0;
      }
    }

    if (!bestDestAddr || bestDestSats <= 0) return null;

    const amountBtc = bestDestSats / 1e8;
    const amountUsd = amountBtc * btcPriceUsd;
    if (amountUsd < MIN_WHALE_USD) return null;

    const confirmed = Boolean(tx.status?.confirmed);
    const blockHeight = tx.status?.block_height ?? null;
    const confirmations =
      confirmed && blockHeight && latestBlockHeight >= blockHeight
        ? latestBlockHeight - blockHeight + 1
        : confirmed
          ? 1
          : 0;
    const timestampMs =
      confirmed && tx.status?.block_time
        ? tx.status.block_time * 1000
        : Date.now();

    return classifyWhaleTransfer({
      txHash: tx.txid,
      chain: 'BTC',
      asset: 'BTC',
      amountAsset: amountBtc,
      priceUsd: btcPriceUsd,
      fromAddress: bestInputAddr,
      toAddress: bestDestAddr,
      confirmations,
      blockNumber: blockHeight,
      timestampMs,
      source: 'MEMPOOL_SPACE',
      utxoInputCount: tx.vin.length,
      utxoOutputCount: tx.vout.length,
    });
  }

  private async pollBitcoinNetwork(): Promise<OnChainWhaleTransfer[]> {
    const btcPriceUsd = this.resolveAssetUsdPrice('BTC');
    if (btcPriceUsd <= 0) return [];

    const [blocksRes, mempoolRes] = await Promise.all([
      httpJsonV4<MempoolBlockHeader[]>(`${MEMPOOL_BASE}/v1/blocks`, { timeoutMs: 3800 }),
      httpJsonV4<MempoolRecentTx[]>(`${MEMPOOL_BASE}/mempool/recent`, { timeoutMs: 3800 }),
    ]);

    if (!blocksRes.ok && !mempoolRes.ok) {
      this.btcMempoolActive = false;
      return [];
    }
    this.btcMempoolActive = true;

    const latestHeight =
      blocksRes.ok && Array.isArray(blocksRes.data) && blocksRes.data.length > 0
        ? blocksRes.data[0].height
        : this.lastBtcBlockHeight;

    const results: OnChainWhaleTransfer[] = [];

    // Inspect confirmed block txs when a new block arrives (or on first boot)
    if (
      blocksRes.ok &&
      Array.isArray(blocksRes.data) &&
      blocksRes.data[0] &&
      blocksRes.data[0].height > this.lastBtcBlockHeight
    ) {
      const topBlock = blocksRes.data[0];
      this.lastBtcBlockHeight = topBlock.height;
      const blockTxsRes = await httpJsonV4<MempoolFullTx[]>(
        `${MEMPOOL_BASE}/block/${encodeURIComponent(topBlock.id)}/txs/0`,
        { timeoutMs: 4200 },
      );
      if (blockTxsRes.ok && Array.isArray(blockTxsRes.data)) {
        for (const tx of blockTxsRes.data) {
          if (!tx?.txid || this.seenBtcTxIds.has(tx.txid)) continue;
          this.seenBtcTxIds.add(tx.txid);
          const classified = this.parseMempoolFullTx(tx, btcPriceUsd, latestHeight);
          if (classified) results.push(classified);
        }
      }
    }

    // Inspect largest unconfirmed mempool txs (>= $50K gross)
    if (mempoolRes.ok && Array.isArray(mempoolRes.data)) {
      const candidates = mempoolRes.data
        .filter((tx) => {
          if (!tx?.txid || this.seenBtcTxIds.has(tx.txid)) return false;
          const grossUsd = (tx.value / 1e8) * btcPriceUsd;
          return grossUsd >= MIN_WHALE_USD;
        })
        .sort((a, b) => b.value - a.value)
        .slice(0, 6);

      for (const c of candidates) {
        this.seenBtcTxIds.add(c.txid);
        const detail = await httpJsonV4<MempoolFullTx>(
          `${MEMPOOL_BASE}/tx/${encodeURIComponent(c.txid)}`,
          { timeoutMs: 3200 },
        );
        if (detail.ok && detail.data) {
          const classified = this.parseMempoolFullTx(detail.data, btcPriceUsd, latestHeight);
          if (classified) results.push(classified);
        }
      }
    }

    if (this.seenBtcTxIds.size > 600) {
      this.seenBtcTxIds = new Set(Array.from(this.seenBtcTxIds).slice(-300));
    }

    return results;
  }

  private async pollEthereumNetwork(): Promise<OnChainWhaleTransfer[]> {
    const blockHex = await ethRpcCall<string>('eth_blockNumber', []);
    if (!blockHex) {
      this.ethRpcActive = false;
      return [];
    }
    const latestBlock = Number.parseInt(blockHex, 16);
    if (!Number.isFinite(latestBlock) || latestBlock <= 0) {
      this.ethRpcActive = false;
      return [];
    }
    this.ethRpcActive = true;

    const fromBlock =
      this.lastEthBlockScanned === 0
        ? Math.max(1, latestBlock - 24)
        : Math.max(this.lastEthBlockScanned + 1, latestBlock - 4);

    if (fromBlock > latestBlock) {
      return [];
    }

    const fromHex = `0x${fromBlock.toString(16)}`;
    const toHex = `0x${latestBlock.toString(16)}`;

    const [logs, latestBlockObj] = await Promise.all([
      ethRpcCall<EthRpcLog[]>('eth_getLogs', [
        {
          fromBlock: fromHex,
          toBlock: toHex,
          address: WATCHED_ERC20_TOKENS.map((t) => t.address),
          topics: [ERC20_TRANSFER_TOPIC],
        },
      ]),
      ethRpcCall<EthRpcBlock>('eth_getBlockByNumber', [toHex, true]),
    ]);

    this.lastEthBlockScanned = latestBlock;

    const blockTimestampMs =
      latestBlockObj?.timestamp && Number.isFinite(Number.parseInt(latestBlockObj.timestamp, 16))
        ? Number.parseInt(latestBlockObj.timestamp, 16) * 1000
        : Date.now();

    const results: OnChainWhaleTransfer[] = [];
    const seenTransferSignatures = new Set<string>();

    // 1. Native ETH whale transfers from latest block
    const ethPriceUsd = this.resolveAssetUsdPrice('ETH');
    if (ethPriceUsd > 0 && Array.isArray(latestBlockObj?.transactions)) {
      for (const tx of latestBlockObj.transactions) {
        if (!tx.hash || !tx.from || !tx.to || !tx.value || tx.value === '0x0') continue;
        const amountEth = bigIntUnitsToFloat(tx.value, 18);
        const amountUsd = amountEth * ethPriceUsd;
        if (amountUsd < MIN_WHALE_USD) continue;

        const classified = classifyWhaleTransfer({
          txHash: tx.hash,
          chain: 'ETH',
          asset: 'ETH',
          amountAsset: amountEth,
          priceUsd: ethPriceUsd,
          fromAddress: tx.from,
          toAddress: tx.to,
          confirmations: 1,
          blockNumber: latestBlock,
          timestampMs: blockTimestampMs,
          source: 'ETHEREUM_RPC',
        });
        results.push(classified);
        seenTransferSignatures.add(`${tx.hash}:ETH:${tx.to.toLowerCase()}`);
      }
    }

    // 2. ERC-20 whale transfers (USDT, USDC, WBTC, LINK, AAVE, UNI, PEPE)
    if (Array.isArray(logs)) {
      for (const log of logs) {
        const contractAddr = (log.address ?? '').toLowerCase();
        const token = TOKEN_BY_ADDRESS.get(contractAddr);
        if (!token || !log.transactionHash || !Array.isArray(log.topics) || log.topics.length < 3) {
          continue;
        }
        const priceUsd = token.stablecoin ? 1 : this.resolveAssetUsdPrice(token.symbol);
        if (priceUsd <= 0) continue;

        const amountAsset = bigIntUnitsToFloat(log.data ?? '0x0', token.decimals);
        const amountUsd = amountAsset * priceUsd;
        if (amountUsd < MIN_WHALE_USD) continue;

        const fromAddress = decodeTopicAddress(log.topics[1]);
        const toAddress = decodeTopicAddress(log.topics[2]);
        if (!fromAddress || !toAddress || fromAddress === toAddress) continue;

        const sig = `${log.transactionHash}:${token.symbol}:${toAddress}`;
        if (seenTransferSignatures.has(sig)) continue;
        seenTransferSignatures.add(sig);

        const blockNum = log.blockNumber ? Number.parseInt(log.blockNumber, 16) : latestBlock;
        const confirmations = Math.max(1, latestBlock - blockNum + 1);
        const approxTimeMs = blockTimestampMs - Math.max(0, latestBlock - blockNum) * 12_000;

        const base = classifyWhaleTransfer({
          txHash: log.transactionHash,
          chain: 'ERC20',
          asset: token.symbol,
          amountAsset,
          priceUsd,
          fromAddress,
          toAddress,
          confirmations,
          blockNumber: blockNum,
          timestampMs: approxTimeMs,
          source: 'ETHEREUM_RPC',
        });

        const logIdx = log.logIndex ? Number.parseInt(log.logIndex, 16) : 0;
        results.push({
          ...base,
          id: `ERC20-${token.symbol}-${log.transactionHash}-${logIdx}`,
        });
      }
    }

    return results;
  }

  public async pollOnce(): Promise<WhaleTransferFeedSnapshot> {
    if (this.polling) return this.getSnapshot();
    this.polling = true;
    try {
      const [btcTransfers, ethTransfers] = await Promise.all([
        this.pollBitcoinNetwork().catch(() => []),
        this.pollEthereumNetwork().catch(() => []),
      ]);
      this.lastSyncAtMs = Date.now();
      const newlyTriggeredAlerts = this.mergeTransfers([...btcTransfers, ...ethTransfers]);
      const snapshot = this.getSnapshot();
      if (newlyTriggeredAlerts.length > 0 && this.onNewAlertsCallback) {
        this.onNewAlertsCallback(snapshot, newlyTriggeredAlerts);
      }
      return snapshot;
    } finally {
      this.polling = false;
    }
  }

  public start(
    onNewAlerts?: (snapshot: WhaleTransferFeedSnapshot, newAlerts: SmartWhaleTransferAlert[]) => void,
    intervalMs = 14_000,
  ): void {
    this.onNewAlertsCallback = onNewAlerts ?? null;
    if (process.env.OMNISENT_SKIP_LISTEN === '1') return;
    if (this.pollTimer) return;

    void this.pollOnce().catch(() => null);
    this.pollTimer = setInterval(() => {
      void this.pollOnce().catch(() => null);
    }, Math.max(8_000, intervalMs));
    this.pollTimer.unref?.();
  }

  public stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public getSnapshot(): WhaleTransferFeedSnapshot {
    const nowMs = Date.now();
    const alerts = this.buildAlertsList();
    return {
      transfers: this.transfers.slice(0, 80),
      alerts,
      summary: computeWhaleTransferFeedSummary(this.transfers, alerts, nowMs),
      chainStatus: {
        btc: this.btcMempoolActive ? 'LIVE' : this.lastSyncAtMs > 0 ? 'DEGRADED' : 'SYNCING',
        eth: this.ethRpcActive ? 'LIVE' : this.lastSyncAtMs > 0 ? 'DEGRADED' : 'SYNCING',
        btcLatestBlock: this.lastBtcBlockHeight || null,
        ethLatestBlock: this.lastEthBlockScanned || null,
        lastPollMs: this.lastSyncAtMs || nowMs,
        lastError: null,
      },
      updatedAtUtc: new Date(nowMs).toISOString(),
    };
  }
}

export const whaleTransferCollector = new WhaleTransferCollector();
