import type {
  OnChainWhaleTransfer,
  SmartWhaleTransferAlert,
  WalletEntityKind,
  WhaleTransferChain,
  WhaleTransferDirection,
  WhaleTransferFeedSummary,
  WhaleTransferFlowBucket,
  WhaleTransferImpact,
  WhaleTransferSeverity,
} from './types.ts';

interface WalletAttributionEntry {
  label: string;
  venue: string;
  kind: WalletEntityKind;
}

const KNOWN_BTC_WALLETS: Record<string, WalletAttributionEntry> = {
  '34xp4vrocgjym3xr7ycvpfhocnxv4twseo': { label: 'Binance Cold Wallet', venue: 'Binance', kind: 'EXCHANGE' },
  'bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3h': { label: 'Binance Hot Wallet', venue: 'Binance', kind: 'EXCHANGE' },
  '1ndyjtntjmwk5xpnhjgamu4hdhigtobu1s': { label: 'Binance Hot Reserve', venue: 'Binance', kind: 'EXCHANGE' },
  '3m219kr5vectsnb4k8gtqjtpj2vryj4z6c': { label: 'Binance Deposit Hot', venue: 'Binance', kind: 'EXCHANGE' },
  'bc1qgdjqv0av3q56jvd82tkdjpy7gdp9ut8tlqmgrpmv24sq90ecnvqqjwvw97': { label: 'Bitfinex Cold Reserve', venue: 'Bitfinex', kind: 'EXCHANGE' },
  '3kzh9qaqvwqhesfqz7zeql1eusx5tynlns': { label: 'Coinbase Prime Cold', venue: 'Coinbase', kind: 'EXCHANGE' },
  'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh': { label: 'Coinbase Hot Wallet', venue: 'Coinbase', kind: 'EXCHANGE' },
  'bc1qa5wkgaew2dkv56kfvj49j0av5nml45x9ek9hz6': { label: 'Coinbase Custody', venue: 'Coinbase', kind: 'CUSTODY' },
  'bc1q2s3rjwvam9dt2ftt4sqxqjf3twav0gd0k0q2et': { label: 'OKX Hot Reserve', venue: 'OKX', kind: 'EXCHANGE' },
  '1lanf8h3qmgx3tswnuhvnezuepwg4gu3d': { label: 'OKX Cold Reserve', venue: 'OKX', kind: 'EXCHANGE' },
  'bc1qjasf9z3h7w3jspkhtgatgpyvvzgpa2wwd2lr0eh5tx44reyn2k7sfc27a4': { label: 'Bybit Hot Wallet', venue: 'Bybit', kind: 'EXCHANGE' },
  'bc1qr4dl5wa7kl8yu792dceg9z5knl2gkn220lk7a9': { label: 'Kraken Cold Wallet', venue: 'Kraken', kind: 'EXCHANGE' },
  'bc1qchctnvmdva5z9vrpxkkxck64v7nmzdtyxsrq64': { label: 'Robinhood Custody', venue: 'Robinhood', kind: 'CUSTODY' },
  'bc1q9d4ywgfnd8h43da5tpcxcn6ajv590cg6d3tg6axemvljvt2k76zs50tv4q': { label: 'Binance Hot SegWit', venue: 'Binance', kind: 'EXCHANGE' },
  '1fzwlkaahhoov3kztgyx6qsswxj6scxksr': { label: 'Coinbase Hot Reserve', venue: 'Coinbase', kind: 'EXCHANGE' },
};

const KNOWN_EVM_WALLETS: Record<string, WalletAttributionEntry> = {
  '0x0000000000000000000000000000000000000000': { label: 'Mint / Burn Null', venue: 'On-Chain Mint/Burn', kind: 'TREASURY' },
  '0x28c6c06298d514db089934071355e5743bf21d60': { label: 'Binance Hot 14', venue: 'Binance', kind: 'EXCHANGE' },
  '0x21a31ee1afc51d94c2efccaa2092ad1028285549': { label: 'Binance Hot 15', venue: 'Binance', kind: 'EXCHANGE' },
  '0xdfd5293d8e347dfe59e90efd55b2956a1343963d': { label: 'Binance Hot 16', venue: 'Binance', kind: 'EXCHANGE' },
  '0x56eddb7aa87536c09ccc2793473599fd21a8b17f': { label: 'Binance Hot 17', venue: 'Binance', kind: 'EXCHANGE' },
  '0x9696f59e4d72e237be84ffd425dcad154bf96976': { label: 'Binance Hot 18', venue: 'Binance', kind: 'EXCHANGE' },
  '0x4976a4a02f38326660d17bf34b431dc6e2eb2327': { label: 'Binance Hot 19', venue: 'Binance', kind: 'EXCHANGE' },
  '0xd551234ae421e3bcba99a0da6d736074f22192ff': { label: 'Binance Hot 11', venue: 'Binance', kind: 'EXCHANGE' },
  '0x0681d8db095565fe8a346fa0277bffde9c0edbbf': { label: 'Binance Hot 12', venue: 'Binance', kind: 'EXCHANGE' },
  '0xfe9e8709d3215310075d67e3ed32a380ccf451c8': { label: 'Binance Hot 7', venue: 'Binance', kind: 'EXCHANGE' },
  '0x3f5ce5fbfe3e9af3971dd833d26ba9b5c936f0be': { label: 'Binance Hot 1', venue: 'Binance', kind: 'EXCHANGE' },
  '0xb38e8c17e38363af6ebdcb3dae12e0243582891d': { label: 'Binance Hot Reserve', venue: 'Binance', kind: 'EXCHANGE' },
  '0x8894e0a0c962cb723c1976a4421c95949be2d4e3': { label: 'Binance Hot Wallet', venue: 'Binance', kind: 'EXCHANGE' },
  '0xf977814e90da44bfa03b6295a0616a897441acec': { label: 'Binance Cold 8', venue: 'Binance', kind: 'EXCHANGE' },
  '0xbe0eb53f46cd790cd13851d5eff43d12404d33e8': { label: 'Binance Cold 7', venue: 'Binance', kind: 'EXCHANGE' },
  '0x5a52e96bacdabb82fd05763e25335261b270efcb': { label: 'Binance Cold 28', venue: 'Binance', kind: 'EXCHANGE' },
  '0x47ac0fb4f2d84898e4d9e7b4dab3c24507a6d503': { label: 'Binance Peg Reserve', venue: 'Binance', kind: 'EXCHANGE' },
  '0x71660c4005ba85c37ccec55d0c4493e66fe775d3': { label: 'Coinbase Hot 1', venue: 'Coinbase', kind: 'EXCHANGE' },
  '0x503828976d22510aad0201ac7ec88293211d23da': { label: 'Coinbase Cold 2', venue: 'Coinbase', kind: 'EXCHANGE' },
  '0xddfabcdc4d8ffc6d5beaf154f18b778f892a0740': { label: 'Coinbase Hot 3', venue: 'Coinbase', kind: 'EXCHANGE' },
  '0xa9d1e08c7793af67e9d92fe308d5697fb81d3e43': { label: 'Coinbase Hot 10', venue: 'Coinbase', kind: 'EXCHANGE' },
  '0xb5d85cbf7cb3ee0d56b3bb207d5fc4b82f43f511': { label: 'Coinbase Cold 5', venue: 'Coinbase', kind: 'EXCHANGE' },
  '0xcd531ae9efcce479654c4926dec5f6209531ca7b': { label: 'Coinbase Prime Hot', venue: 'Coinbase', kind: 'EXCHANGE' },
  '0xb739d0895772dbb71a59a3155a2c69e52bd15498': { label: 'Coinbase Hot 6', venue: 'Coinbase', kind: 'EXCHANGE' },
  '0x02466e547bfdab679fc49e96bbfc62b9747d997a': { label: 'Coinbase Hot 7', venue: 'Coinbase', kind: 'EXCHANGE' },
  '0xeb2629a2734e272bcc07bda959863f316f4bd4cf': { label: 'Coinbase Commerce', venue: 'Coinbase', kind: 'EXCHANGE' },
  '0x6cc5f688a315f3dc28a7781717a9a798a59fda7b': { label: 'OKX Hot 1', venue: 'OKX', kind: 'EXCHANGE' },
  '0x98ec059dc3adfbdd63429454aeb0c990fba4a128': { label: 'OKX Cold', venue: 'OKX', kind: 'EXCHANGE' },
  '0x5041ed759dd4afc3a72b8192c143f72f4724081a': { label: 'OKX Hot 9', venue: 'OKX', kind: 'EXCHANGE' },
  '0x236f9f97e0e62388479bf9e5ba4889e46b0273c3': { label: 'OKX Hot 15', venue: 'OKX', kind: 'EXCHANGE' },
  '0xa7efae728d2936e78bda97dc267687568dd593f3': { label: 'OKX Hot Reserve', venue: 'OKX', kind: 'EXCHANGE' },
  '0x59a5208b32e627891c389ebafc644145224006e8': { label: 'OKX Settlement', venue: 'OKX', kind: 'EXCHANGE' },
  '0xf89d7b9c864f589bbf53a82105107622b35eaa40': { label: 'Bybit Hot Wallet', venue: 'Bybit', kind: 'EXCHANGE' },
  '0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4': { label: 'Bybit Cold Reserve', venue: 'Bybit', kind: 'EXCHANGE' },
  '0xba826fec900d6124596e0790e1f578e27c694a3d': { label: 'Bybit Hot 2', venue: 'Bybit', kind: 'EXCHANGE' },
  '0x0d0707963952f2fba59dd06f2b425ace40b492fe': { label: 'Gate.io Hot 1', venue: 'Gate.io', kind: 'EXCHANGE' },
  '0x1c4b70a3968436b9a0a9cf52050787b296e028a2': { label: 'Gate.io Hot 2', venue: 'Gate.io', kind: 'EXCHANGE' },
  '0x97b9d2102a9a65a26e1ee82d59e42d1133b058ab': { label: 'Bitget Hot 6', venue: 'Bitget', kind: 'EXCHANGE' },
  '0x1ab4973a48dc892cd9971ece8e01dcc7688f8f23': { label: 'Bitget Hot 4', venue: 'Bitget', kind: 'EXCHANGE' },
  '0x5bdf85216ec1e38d6458c870992a69e38e03f7ef': { label: 'Bitget Deposit', venue: 'Bitget', kind: 'EXCHANGE' },
  '0xd6216fc19db775df9774a6e33526131da7d19a2c': { label: 'KuCoin Hot 6', venue: 'KuCoin', kind: 'EXCHANGE' },
  '0xeb2d2f1b8c558a40207669291fda468e50c8a0bb': { label: 'KuCoin Hot 8', venue: 'KuCoin', kind: 'EXCHANGE' },
  '0x58edf78281334335effa23101bbe3371b6a36a51': { label: 'KuCoin Cold', venue: 'KuCoin', kind: 'EXCHANGE' },
  '0x2910543af39aba0cd09dbb2d50200b3e800a63d2': { label: 'Kraken Hot 13', venue: 'Kraken', kind: 'EXCHANGE' },
  '0x89e51fa8ca5d66cd220baed62ed01e8951aa7c40': { label: 'Kraken Hot 7', venue: 'Kraken', kind: 'EXCHANGE' },
  '0x267be1c1d684f78cb4f6a176c4911b741e4ffdc0': { label: 'Kraken Hot 4', venue: 'Kraken', kind: 'EXCHANGE' },
  '0x53d284357ec70ce289d6d64134dfac8e511c8a3d': { label: 'Kraken Hot 6', venue: 'Kraken', kind: 'EXCHANGE' },
  '0x876eabf441b2ee5b5b0554fd502a8e0600950cfa': { label: 'Bitfinex Hot', venue: 'Bitfinex', kind: 'EXCHANGE' },
  '0x742d35cc6634c0532925a3b844bc454e4438f44e': { label: 'Bitfinex Cold', venue: 'Bitfinex', kind: 'EXCHANGE' },
  '0xab5c66752a9e8167967685f1450532fb96d5d24f': { label: 'HTX Hot 1', venue: 'HTX', kind: 'EXCHANGE' },
  '0xe93381fb4c4f14bda253907b18fad305d799241a': { label: 'HTX Hot 3', venue: 'HTX', kind: 'EXCHANGE' },
  '0x75e89d5979e4f6fba9f97c104c2f0afb3f1dcb88': { label: 'MEXC Hot 1', venue: 'MEXC', kind: 'EXCHANGE' },
  '0x3cc936b795a188f0e246cbb2d74c5bd190aecf18': { label: 'MEXC Hot 16', venue: 'MEXC', kind: 'EXCHANGE' },
  '0x6262998ced04146fa42253a5c0af90ca02dfd2a3': { label: 'Crypto.com Hot', venue: 'Crypto.com', kind: 'EXCHANGE' },
  '0x46340b20830761efd32832a74d7169b29feb9758': { label: 'Crypto.com Vault', venue: 'Crypto.com', kind: 'EXCHANGE' },
  '0x5754284f345afc66a98fbb0a0afe71e0f007b949': { label: 'Tether Treasury', venue: 'Tether Treasury', kind: 'TREASURY' },
  '0x55fe002aeff02f77364de339a1292923a15844b8': { label: 'Circle Treasury', venue: 'Circle Treasury', kind: 'TREASURY' },
  '0xdbf5e9c5206d0db70a90108bf936da60221dc080': { label: 'Wintermute MM', venue: 'Wintermute', kind: 'MARKET_MAKER' },
  '0x40b38765696e3d5d8d9d834d8aad4bb6e418e489': { label: 'Robinhood Wallet', venue: 'Robinhood', kind: 'CUSTODY' },
};

const STABLECOINS = new Set(['USDT', 'USDC', 'FDUSD', 'DAI', 'TUSD']);

export function isStablecoinAsset(asset: string): boolean {
  return STABLECOINS.has(asset.trim().toUpperCase());
}

export function shortenWalletAddress(address: string): string {
  const clean = address.trim();
  if (clean.length <= 12) return clean || 'Unknown';
  return `${clean.slice(0, 6)}…${clean.slice(-4)}`;
}

export function attributeKnownAddress(
  address: string,
  chain: WhaleTransferChain,
): { label: string; venue: string | null; kind: WalletEntityKind } {
  const norm = address.trim().toLowerCase();
  if (!norm) {
    return { label: 'Ví Ẩn Danh', venue: null, kind: 'WHALE_WALLET' };
  }
  if (chain === 'BTC') {
    const match = KNOWN_BTC_WALLETS[norm];
    if (match) return match;
    return {
      label: `Ví BTC (${shortenWalletAddress(address)})`,
      venue: null,
      kind: 'WHALE_WALLET',
    };
  }
  const evm = KNOWN_EVM_WALLETS[norm];
  if (evm) return evm;
  return {
    label: `Ví EVM (${shortenWalletAddress(address)})`,
    venue: null,
    kind: 'WHALE_WALLET',
  };
}

export interface ClassifyTransferInput {
  txHash: string;
  chain: WhaleTransferChain;
  asset: string;
  amountAsset: number;
  priceUsd: number;
  fromAddress: string;
  toAddress: string;
  confirmations: number;
  blockNumber: number | null;
  timestampMs: number;
  source: 'MEMPOOL_SPACE' | 'ETHEREUM_RPC';
  /** Optional structural UTXO heuristics for BTC: inputCount >= 6 & outputCount <= 2 hints exchange deposit consolidation */
  utxoInputCount?: number;
  utxoOutputCount?: number;
}

export function classifyWhaleTransfer(input: ClassifyTransferInput): OnChainWhaleTransfer {
  const assetUpper = input.asset.trim().toUpperCase();
  const amountUsd = Math.round(input.amountAsset * input.priceUsd);
  const fromAttr = attributeKnownAddress(input.fromAddress, input.chain);
  const toAttr = attributeKnownAddress(input.toAddress, input.chain);

  const fromEx = fromAttr.kind === 'EXCHANGE' || fromAttr.kind === 'CUSTODY';
  const toEx = toAttr.kind === 'EXCHANGE' || toAttr.kind === 'CUSTODY';
  const isTreasuryInvolved =
    fromAttr.kind === 'TREASURY' ||
    toAttr.kind === 'TREASURY' ||
    fromAttr.kind === 'MARKET_MAKER' ||
    toAttr.kind === 'MARKET_MAKER';

  let direction: WhaleTransferDirection = 'WALLET_TO_WALLET';
  let heuristicNote: string | null = null;

  if (fromEx && toEx) {
    direction =
      fromAttr.venue && toAttr.venue && fromAttr.venue === toAttr.venue
        ? 'INTERNAL_EXCHANGE'
        : 'CROSS_EXCHANGE';
  } else if (toEx && !fromEx) {
    direction = 'EXCHANGE_DEPOSIT';
  } else if (fromEx && !toEx) {
    direction = 'EXCHANGE_WITHDRAWAL';
  } else if (isTreasuryInvolved) {
    direction = toEx ? 'EXCHANGE_DEPOSIT' : 'TREASURY_SHIFT';
  } else if (input.chain === 'BTC' && (input.utxoInputCount ?? 0) >= 8 && (input.utxoOutputCount ?? 0) <= 2) {
    direction = 'EXCHANGE_DEPOSIT';
    heuristicNote = `Gom ${input.utxoInputCount} UTXO vào ${input.utxoOutputCount ?? 1} địa chỉ đích (dấu hiệu gom ví nạp sàn)`;
  } else if (input.chain === 'BTC' && (input.utxoInputCount ?? 0) <= 2 && (input.utxoOutputCount ?? 0) >= 8) {
    direction = 'EXCHANGE_WITHDRAWAL';
    heuristicNote = `Batch chi trả 1→${input.utxoOutputCount} ví (dấu hiệu rút hàng loạt khỏi sàn/custody)`;
  }

  const stable = isStablecoinAsset(assetUpper);
  let impact: WhaleTransferImpact = 'NEUTRAL_REPOSITION';

  if (direction === 'EXCHANGE_DEPOSIT') {
    impact = stable ? 'BULLISH_BUYING_POWER' : 'BEARISH_SELL_PRESSURE';
  } else if (direction === 'EXCHANGE_WITHDRAWAL') {
    impact = stable ? 'BEARISH_LIQUIDITY_DRAIN' : 'BULLISH_COLD_ACCUMULATION';
  } else if (direction === 'TREASURY_SHIFT' && stable) {
    const isNullBurn = input.toAddress.toLowerCase() === '0x0000000000000000000000000000000000000000';
    const isNullMint = input.fromAddress.toLowerCase() === '0x0000000000000000000000000000000000000000';
    impact = isNullBurn
      ? 'BEARISH_LIQUIDITY_DRAIN'
      : isNullMint || toEx
        ? 'BULLISH_BUYING_POWER'
        : 'NEUTRAL_REPOSITION';
  }

  let severity: WhaleTransferSeverity = 'INFO';
  if (amountUsd >= 2_500_000 || (direction === 'EXCHANGE_DEPOSIT' && !stable && amountUsd >= 1_000_000)) {
    severity = 'CRITICAL';
  } else if (amountUsd >= 500_000 || (direction !== 'WALLET_TO_WALLET' && amountUsd >= 250_000)) {
    severity = 'HIGH';
  } else if (amountUsd >= 100_000) {
    severity = 'ELEVATED';
  }

  const tradingSymbol = stable
    ? 'BTC/USDT'
    : assetUpper === 'WBTC'
      ? 'BTC/USDT'
      : `${assetUpper}/USDT`;

  const explorerUrl =
    input.chain === 'BTC'
      ? `https://mempool.space/tx/${input.txHash}`
      : `https://etherscan.io/tx/${input.txHash}`;

  return {
    id: `${input.chain}-${input.txHash}`,
    txHash: input.txHash,
    chain: input.chain,
    asset: assetUpper,
    tradingSymbol,
    amountAsset: Number(input.amountAsset.toFixed(assetUpper === 'BTC' || assetUpper === 'WBTC' || assetUpper === 'ETH' ? 4 : 0)),
    amountUsd,
    priceUsd: input.priceUsd,
    direction,
    impact,
    severity,
    fromAddress: input.fromAddress,
    fromLabel: fromAttr.label,
    fromKind: fromAttr.kind,
    fromVenue: fromAttr.venue,
    toAddress: input.toAddress,
    toLabel: toAttr.label,
    toKind: toAttr.kind,
    toVenue: toAttr.venue,
    confirmations: input.confirmations,
    blockNumber: input.blockNumber,
    timestampMs: input.timestampMs,
    source: input.source,
    explorerUrl,
    heuristicNote,
  };
}

export function formatCompactTransferUsd(usd: number): string {
  const abs = Math.abs(usd);
  if (abs >= 1_000_000_000) return `$${(usd / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(usd / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${Math.round(usd / 1_000)}K`;
  return `$${Math.round(usd)}`;
}

export function buildSmartTransferAlert(
  transfer: OnChainWhaleTransfer,
  minAlertUsd = 150_000,
): SmartWhaleTransferAlert | null {
  if (transfer.amountUsd < minAlertUsd) return null;

  const isActionableExchangeMove =
    transfer.direction === 'EXCHANGE_DEPOSIT' ||
    transfer.direction === 'EXCHANGE_WITHDRAWAL' ||
    transfer.direction === 'CROSS_EXCHANGE';
  if (!isActionableExchangeMove && transfer.amountUsd < Math.max(500_000, minAlertUsd * 2)) {
    return null;
  }

  const venue = transfer.toVenue ?? transfer.fromVenue ?? null;
  const usdStr = formatCompactTransferUsd(transfer.amountUsd);
  const assetQtyStr = `${transfer.amountAsset.toLocaleString('en-US', {
    maximumFractionDigits: transfer.amountAsset >= 100 ? 0 : 2,
  })} ${transfer.asset}`;

  let headline = '';
  let rationale = '';

  if (transfer.direction === 'EXCHANGE_DEPOSIT') {
    if (isStablecoinAsset(transfer.asset)) {
      headline = `Đạn mua ${usdStr} ${transfer.asset} nạp lên ${venue ?? 'Sàn'}`;
      rationale = `Cá mập bơm ${assetQtyStr} (${usdStr}) Stablecoin từ ${transfer.fromLabel} lên ${transfer.toLabel} — dấu hiệu chuẩn bị lực mua Spot.`;
    } else {
      headline = `Cảnh báo Xả: ${assetQtyStr} (${usdStr}) nạp lên ${venue ?? 'Sàn'}`;
      rationale = `${transfer.fromLabel} vừa chuyển ${assetQtyStr} lên ${transfer.toLabel}${transfer.confirmations === 0 ? ' (Mempool 0-conf)' : ''} — cẩn trọng áp lực bán ngắn hạn.`;
    }
  } else if (transfer.direction === 'EXCHANGE_WITHDRAWAL') {
    if (isStablecoinAsset(transfer.asset)) {
      headline = `Rút thanh khoản ${usdStr} ${transfer.asset} khỏi ${venue ?? 'Sàn'}`;
      rationale = `${assetQtyStr} rời ${transfer.fromLabel} về ${transfer.toLabel} — rút vốn khỏi sổ lệnh giao ngay.`;
    } else {
      headline = `Gom Ví Lạnh: ${assetQtyStr} (${usdStr}) rút khỏi ${venue ?? 'Sàn'}`;
      rationale = `${assetQtyStr} (${usdStr}) rút ròng từ ${transfer.fromLabel} sang ${transfer.toLabel} — giảm nguồn cung bán trên sàn.`;
    }
  } else if (transfer.direction === 'CROSS_EXCHANGE') {
    headline = `Chuyển liên sàn ${assetQtyStr} (${usdStr})`;
    rationale = `Luân chuyển giữa ${transfer.fromLabel} → ${transfer.toLabel} phục vụ thanh khoản/arbitrage liên sàn.`;
  } else {
    headline = `Di chuyển Cá Mập ${assetQtyStr} (${usdStr})`;
    rationale = `${transfer.fromLabel} → ${transfer.toLabel}${transfer.heuristicNote ? ` · ${transfer.heuristicNote}` : ''}.`;
  }

  return {
    id: `ALT-${transfer.id}`,
    transferId: transfer.id,
    txHash: transfer.txHash,
    asset: transfer.asset,
    tradingSymbol: transfer.tradingSymbol,
    chain: transfer.chain,
    direction: transfer.direction,
    impact: transfer.impact,
    severity: transfer.severity,
    amountAsset: transfer.amountAsset,
    amountUsd: transfer.amountUsd,
    venue,
    headline,
    rationale,
    timestampMs: transfer.timestampMs,
    explorerUrl: transfer.explorerUrl,
  };
}

export function computeTransferFlowBuckets(
  transfers: OnChainWhaleTransfer[],
  bucketCount = 12,
  bucketMinutes = 5,
  nowMs = Date.now(),
): WhaleTransferFlowBucket[] {
  const stepMs = Math.max(1, bucketMinutes) * 60_000;
  const count = Math.max(4, Math.min(36, bucketCount));
  const alignedEnd = Math.floor(nowMs / stepMs) * stepMs;
  const startBase = alignedEnd - (count - 1) * stepMs;

  const buckets: WhaleTransferFlowBucket[] = Array.from({ length: count }, (_, idx) => {
    const bucketStartMs = startBase + idx * stepMs;
    const d = new Date(bucketStartMs);
    const label = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    return {
      bucketStartMs,
      label,
      bullishFlowUsd: 0,
      bearishFlowUsd: 0,
      neutralMoveUsd: 0,
      netPressureUsd: 0,
      txCount: 0,
    };
  });

  for (const tr of transfers) {
    const idx = Math.floor((tr.timestampMs - startBase) / stepMs);
    if (idx < 0 || idx >= count) continue;
    const b = buckets[idx];
    b.txCount += 1;
    if (tr.impact === 'BULLISH_COLD_ACCUMULATION' || tr.impact === 'BULLISH_BUYING_POWER') {
      b.bullishFlowUsd += tr.amountUsd;
    } else if (tr.impact === 'BEARISH_SELL_PRESSURE' || tr.impact === 'BEARISH_LIQUIDITY_DRAIN') {
      b.bearishFlowUsd += tr.amountUsd;
    } else {
      b.neutralMoveUsd += tr.amountUsd;
    }
    b.netPressureUsd = b.bullishFlowUsd - b.bearishFlowUsd;
  }

  return buckets;
}

export function computeWhaleTransferFeedSummary(
  transfers: OnChainWhaleTransfer[],
  alerts: SmartWhaleTransferAlert[],
  nowMs = Date.now(),
): WhaleTransferFeedSummary {
  let cryptoDepositUsd = 0;
  let cryptoWithdrawalUsd = 0;
  let stablecoinInflowUsd = 0;
  let stablecoinOutflowUsd = 0;
  let walletToWalletUsd = 0;
  let depositCount = 0;
  let withdrawalCount = 0;
  let cryptoDepositCount = 0;
  let cryptoWithdrawalCount = 0;
  let stablecoinInflowCount = 0;
  let stablecoinOutflowCount = 0;

  const venueMap = new Map<
    string,
    {
      venue: string;
      cryptoDepositUsd: number;
      cryptoWithdrawalUsd: number;
      stablecoinInflowUsd: number;
      txCount: number;
    }
  >();

  const touchVenue = (venueName: string) => {
    const existing = venueMap.get(venueName) ?? {
      venue: venueName,
      cryptoDepositUsd: 0,
      cryptoWithdrawalUsd: 0,
      stablecoinInflowUsd: 0,
      txCount: 0,
    };
    venueMap.set(venueName, existing);
    return existing;
  };

  for (const tr of transfers) {
    const stable = isStablecoinAsset(tr.asset);
    if (tr.direction === 'EXCHANGE_DEPOSIT') {
      depositCount += 1;
      if (stable) {
        stablecoinInflowUsd += tr.amountUsd;
        stablecoinInflowCount += 1;
      } else {
        cryptoDepositUsd += tr.amountUsd;
        cryptoDepositCount += 1;
      }
      if (tr.toVenue) {
        const v = touchVenue(tr.toVenue);
        v.txCount += 1;
        if (stable) v.stablecoinInflowUsd += tr.amountUsd;
        else v.cryptoDepositUsd += tr.amountUsd;
      }
    } else if (tr.direction === 'EXCHANGE_WITHDRAWAL') {
      withdrawalCount += 1;
      if (stable) {
        stablecoinOutflowUsd += tr.amountUsd;
        stablecoinOutflowCount += 1;
      } else {
        cryptoWithdrawalUsd += tr.amountUsd;
        cryptoWithdrawalCount += 1;
      }
      if (tr.fromVenue) {
        const v = touchVenue(tr.fromVenue);
        v.txCount += 1;
        if (!stable) v.cryptoWithdrawalUsd += tr.amountUsd;
      }
    } else if (tr.direction === 'CROSS_EXCHANGE' || tr.direction === 'INTERNAL_EXCHANGE') {
      const venueName = tr.toVenue ?? tr.fromVenue;
      if (venueName) {
        const v = touchVenue(venueName);
        v.txCount += 1;
      }
    } else {
      walletToWalletUsd += tr.amountUsd;
    }
  }

  const netSmartPressureUsd =
    cryptoWithdrawalUsd + stablecoinInflowUsd - (cryptoDepositUsd + stablecoinOutflowUsd);

  const venueNetFlows = Array.from(venueMap.values())
    .map((v) => {
      const bull = v.cryptoWithdrawalUsd + v.stablecoinInflowUsd;
      const bear = v.cryptoDepositUsd;
      const denom = Math.max(1, bull + bear);
      const netSignalScore = Math.round(((bull - bear) / denom) * 100);
      return {
        ...v,
        netSignalScore,
      };
    })
    .sort((a, b) => (b.cryptoDepositUsd + b.cryptoWithdrawalUsd + b.stablecoinInflowUsd) - (a.cryptoDepositUsd + a.cryptoWithdrawalUsd + a.stablecoinInflowUsd))
    .slice(0, 6);

  // Adaptive bucket span depending on age of transfers so chart shows resolution even on first minutes
  const oldestTs = transfers.length > 0 ? Math.min(...transfers.map((t) => t.timestampMs)) : nowMs;
  const spanMin = Math.max(10, Math.ceil((nowMs - oldestTs) / 60_000));
  const bucketMinutes = spanMin <= 24 ? 2 : spanMin <= 90 ? 5 : 15;

  return {
    cryptoDepositUsd: Math.round(cryptoDepositUsd),
    cryptoWithdrawalUsd: Math.round(cryptoWithdrawalUsd),
    stablecoinInflowUsd: Math.round(stablecoinInflowUsd),
    stablecoinOutflowUsd: Math.round(stablecoinOutflowUsd),
    walletToWalletUsd: Math.round(walletToWalletUsd),
    netSmartPressureUsd: Math.round(netSmartPressureUsd),
    depositCount,
    withdrawalCount,
    cryptoDepositCount,
    cryptoWithdrawalCount,
    stablecoinInflowCount,
    stablecoinOutflowCount,
    totalTrackedCount: transfers.length,
    criticalAlertsCount: alerts.filter((a) => a.severity === 'CRITICAL' || a.severity === 'HIGH').length,
    venueNetFlows,
    buckets: computeTransferFlowBuckets(transfers, 12, bucketMinutes, nowMs),
  };
}
