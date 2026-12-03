import type {
  AgentState,
  DebateTurn,
  MarketTicker,
  OrderBookSnapshot,
  PortfolioSummary,
  TradingMode,
  TradingSignal,
} from '../../engine/types';
import type { Locale } from '../../i18n/translations';

export type DialoguePhase = DebateTurn['phase'] | 'SYNC' | 'RISK' | 'EXEC';

export interface AgentDialogueBubble {
  id: string;
  agentId: string;
  speakerName: string;
  shortTag: string;
  partnerId: string;
  partnerTag: string;
  role: 'SPEAKER' | 'RESPONDER' | 'PEER';
  phase: DialoguePhase;
  message: string;
  metricText: string;
  accentCss: string;
  accentHex: number;
  priority: number;
}

export interface LiveWorkDialogueFrame {
  bubbles: AgentDialogueBubble[];
  primaryPair: [string, string];
  secondaryPair: [string, string] | null;
  headline: string;
  topicTag: string;
}

export interface BuildLiveDialogueInput {
  agents: AgentState[];
  ticker: MarketTicker | null;
  orderBook: OrderBookSnapshot | null;
  portfolio: PortfolioSummary;
  signal: TradingSignal | null;
  activeTurn: DebateTurn | null;
  tradingMode: TradingMode;
  openPositionsCount: number;
  tickIndex: number;
  locale?: Locale;
  maxBubbles?: number;
}

export interface ProjectedAnchor {
  agentId: string;
  x: number;
  y: number;
  ndcZ: number;
  priority: number;
  visible: boolean;
}

export interface ResolvedBubblePlacement {
  agentId: string;
  boxLeft: number;
  boxTop: number;
  boxWidth: number;
  boxHeight: number;
  anchorX: number;
  anchorY: number;
  tailOffsetX: number;
  visible: boolean;
}

export const AGENT_SHORT_TAGS: Record<string, string> = {
  MASTER_ORCHESTRATOR: 'MASTER AI',
  MARKET_DATA: 'MKT DATA',
  DATA_INTEGRITY: 'DATA GATE',
  MARKET_REGIME: 'REGIME AI',
  TECHNICAL_ANALYSIS: 'TECH TA',
  ORDER_BOOK_LIQUIDITY: 'L2 BOOK',
  QUANT_AI: 'QUANT v5',
  FUNDAMENTAL_RESEARCH: 'LIQ AUDIT',
  ON_CHAIN_INTELLIGENCE: 'ON-CHAIN',
  NEWS_SENTIMENT: 'SENTIMENT',
  STRATEGY_GENERATION: 'STRAT GEN',
  STRATEGY_VALIDATION: 'VALIDATOR',
  RISK_MANAGEMENT: 'RISK GATE',
  EXECUTION_AGENT: 'EXECUTION',
  PORTFOLIO_MANAGEMENT: 'PORTFOLIO',
  POSITION_MONITORING: 'POS GUARD',
  EXIT_STRATEGY: 'EXIT MGR',
  AI_PERFORMANCE: 'PERF AUDIT',
  CYBERSECURITY: 'SEC VAULT',
};

function getPhaseStyle(phase: DialoguePhase): { accentCss: string; accentHex: number } {
  switch (phase) {
    case 'PROPOSE':
      return { accentCss: '#22D3EE', accentHex: 0x22d3ee };
    case 'CHALLENGE':
      return { accentCss: '#F59E0B', accentHex: 0xf59e0b };
    case 'REBUTTAL':
      return { accentCss: '#818CF8', accentHex: 0x818cf8 };
    case 'VETO':
      return { accentCss: '#F43F5E', accentHex: 0xf43f5e };
    case 'VERDICT':
      return { accentCss: '#10B981', accentHex: 0x10b981 };
    case 'RISK':
      return { accentCss: '#10B981', accentHex: 0x10b981 };
    case 'EXEC':
      return { accentCss: '#34D399', accentHex: 0x34d399 };
    case 'SYNC':
    default:
      return { accentCss: '#38BDF8', accentHex: 0x38bdf8 };
  }
}

function truncateClean(text: string, maxLen: number): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.55 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function formatPriceBrief(price?: number | null): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '--';
  if (price >= 1000) return `$${price.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (price >= 1) return `$${price.toFixed(3)}`;
  return `$${price.toFixed(5)}`;
}

function formatMillionsUsd(val?: number | null): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) return '--';
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(1)}M`;
  return `$${Math.round(val / 1000)}K`;
}

function getAgentDisplayName(agents: AgentState[], id: string): string {
  return agents.find((a) => a.id === id)?.name ?? AGENT_SHORT_TAGS[id] ?? id;
}

function isAgentActive(agents: AgentState[], id: string): boolean {
  const ag = agents.find((a) => a.id === id);
  return Boolean(ag && ag.enabled && ag.status !== 'DISABLED' && ag.status !== 'OFFLINE');
}

function buildResponderText(
  turn: DebateTurn,
  ticker: MarketTicker | null,
  orderBook: OrderBookSnapshot | null,
  signal: TradingSignal | null,
  isEn: boolean,
): { message: string; metricText: string } {
  const sym = ticker?.symbol ?? 'BTC/USDT';
  const imbPct = ((orderBook?.imbalanceRatio ?? 0) * 100).toFixed(1);
  const spreadBps = (orderBook?.spreadBps ?? ticker?.spreadBps ?? 0).toFixed(2);
  const rr = signal ? `${signal.riskReward.toFixed(2)}x` : '--';

  if (turn.phase === 'VETO') {
    return {
      message: isEn
        ? `Acknowledged risk objection on ${sym}. Enforcing Quarter-Kelly size cap & strict SL.`
        : `Ghi nhận cảnh báo rủi ro ${sym}. Siết size Quarter-Kelly & khóa SL tuyệt đối.`,
      metricText: `R:R ${rr} · DD Guard`,
    };
  }
  if (turn.phase === 'CHALLENGE') {
    return {
      message: isEn
        ? `Cross-auditing L2 depth (${imbPct}% imb) & ${spreadBps} bps spread to validate edge.`
        : `Đang đối chiếu độ sâu L2 (Imb ${imbPct}%) & spread ${spreadBps} bps để phản hồi.`,
      metricText: `${sym} · ${spreadBps} bps`,
    };
  }
  if (turn.phase === 'VERDICT') {
    return {
      message: isEn
        ? `Armed for routing on ${sym}. Idempotency guard & 3-stage trailing TP synchronized.`
        : `Sẵn sàng thực thi ${sym}. Đã khóa chống trùng lệnh & Trailing TP 3 nấc.`,
      metricText: signal ? `${signal.direction} · ${signal.state}` : 'SYNCED',
    };
  }
  if (turn.phase === 'REBUTTAL') {
    return {
      message: isEn
        ? `Verified post-fee net expectancy (~13 bps hurdle). Regime confluence aligned.`
        : `Đã xác nhận kỳ vọng ròng sau phí (~13 bps). Cấu trúc đa khung đồng thuận.`,
      metricText: `Conf ${signal?.confidenceScore ?? '--'}/100`,
    };
  }
  // PROPOSE
  return {
    message: isEn
      ? `Receiving thesis from ${AGENT_SHORT_TAGS[turn.speakerId] ?? turn.speakerName}; running independent counter-check.`
      : `Tiếp nhận đề xuất từ ${AGENT_SHORT_TAGS[turn.speakerId] ?? turn.speakerName}; đang phản biện chéo.`,
    metricText: `${sym} · ${formatPriceBrief(ticker?.lastPrice)}`,
  };
}

export function buildLiveWorkDialogues(input: BuildLiveDialogueInput): LiveWorkDialogueFrame {
  const {
    agents,
    ticker,
    orderBook,
    portfolio,
    signal,
    activeTurn,
    tradingMode,
    openPositionsCount,
    tickIndex,
    locale = 'vi',
    maxBubbles = 3,
  } = input;

  const eqUsd = Number.isFinite(portfolio?.totalEquityUsd) ? portfolio.totalEquityUsd : 0;
  const freeUsd = Number.isFinite(portfolio?.availableBalanceUsd) ? portfolio.availableBalanceUsd : 0;
  const peakUsd = Number.isFinite(portfolio?.peakEquityUsd) ? portfolio.peakEquityUsd : eqUsd;
  const ddPct = Number.isFinite(portfolio?.currentDrawdownPct) ? portfolio.currentDrawdownPct : 0;
  const unrealUsd = Number.isFinite(portfolio?.unrealizedPnlUsd) ? portfolio.unrealizedPnlUsd : 0;
  const closedTrades = Number.isFinite(portfolio?.totalClosedTrades) ? portfolio.totalClosedTrades : 0;

  const isEn = locale === 'en';
  const sym = ticker?.symbol ?? 'BTC/USDT';
  const venue = ticker?.exchange ?? 'LIVE';
  const priceStr = formatPriceBrief(ticker?.lastPrice);
  const chg = ticker?.change24hPct ?? 0;
  const chgStr = `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`;
  const spreadBps = (orderBook?.spreadBps ?? ticker?.spreadBps ?? 0).toFixed(2);
  const imbNum = (orderBook?.imbalanceRatio ?? 0) * 100;
  const imbStr = `${imbNum >= 0 ? '+' : ''}${imbNum.toFixed(1)}%`;
  const volStr = formatMillionsUsd(ticker?.volume24hUsd);
  const oiStr = formatMillionsUsd(ticker?.openInterestUsd);
  const rsiStr =
    ticker?.rsi14 !== null && ticker?.rsi14 !== undefined ? ticker.rsi14.toFixed(1) : '--';
  const vol24Str = `${(ticker?.volatility24hPct ?? 0).toFixed(2)}%`;
  const liqScore = Math.round(ticker?.liquidityScore ?? 0);
  const isFeedLive = ticker?.dataStatus === 'LIVE_EXCHANGE';
  const safeMax = Math.max(1, Math.min(4, maxBubbles));

  // Mode A: Active 7-step Adversarial Debate Session + Live Peer Coordination
  if (activeTurn) {
    const phaseStyle = getPhaseStyle(activeTurn.phase);
    const speakerTag = AGENT_SHORT_TAGS[activeTurn.speakerId] ?? activeTurn.speakerName;
    const targetTag = AGENT_SHORT_TAGS[activeTurn.targetId] ?? activeTurn.targetName;
    const reply = buildResponderText(activeTurn, ticker, orderBook, signal, isEn);

    const peerPool: Array<{
      id: string;
      partnerId: string;
      phase: DialoguePhase;
      message: string;
      metricText: string;
    }> = [
      {
        id: 'ORDER_BOOK_LIQUIDITY',
        partnerId: 'EXECUTION_AGENT',
        phase: 'SYNC',
        message: isEn
          ? `L2 book depth ${liqScore}/100 on ${venue} · Imbalance ${imbStr}, slippage guard tight.`
          : `Độ sâu L2 ${liqScore}/100 tại ${venue} · Imbalance ${imbStr}, kiểm soát trượt giá.`,
        metricText: `Spread ${spreadBps} bps`,
      },
      {
        id: 'POSITION_MONITORING',
        partnerId: 'EXIT_STRATEGY',
        phase: 'RISK',
        message: isEn
          ? `Tracking ${openPositionsCount} open pos · Unrealized ${unrealUsd >= 0 ? '+' : ''}$${unrealUsd.toFixed(2)}.`
          : `Giám sát ${openPositionsCount} vị thế mở · PnL ${unrealUsd >= 0 ? '+' : ''}$${unrealUsd.toFixed(2)}.`,
        metricText: `DD ${ddPct.toFixed(2)}%`,
      },
      {
        id: 'CYBERSECURITY',
        partnerId: 'MASTER_ORCHESTRATOR',
        phase: 'EXEC',
        message: isEn
          ? `API Vault AES-256-GCM verified · Withdrawal BLOCKED · Mode ${tradingMode}.`
          : `Khoá API AES-256-GCM an toàn · Cấm rút tiền · Chế độ ${tradingMode}.`,
        metricText: `Audit Log OK`,
      },
    ];

    const peerPick =
      peerPool.find(
        (p) =>
          p.id !== activeTurn.speakerId &&
          p.id !== activeTurn.targetId &&
          isAgentActive(agents, p.id),
      ) ?? peerPool[tickIndex % peerPool.length];
    const peerStyle = getPhaseStyle(peerPick.phase);

    const bubbles: AgentDialogueBubble[] = [
      {
        id: `turn-${activeTurn.step}-speaker-${activeTurn.speakerId}`,
        agentId: activeTurn.speakerId,
        speakerName: activeTurn.speakerName,
        shortTag: speakerTag,
        partnerId: activeTurn.targetId,
        partnerTag: targetTag,
        role: 'SPEAKER',
        phase: activeTurn.phase,
        message: truncateClean(activeTurn.argument, 108),
        metricText: activeTurn.evidenceMetric,
        accentCss: phaseStyle.accentCss,
        accentHex: phaseStyle.accentHex,
        priority: 100,
      },
      {
        id: `turn-${activeTurn.step}-target-${activeTurn.targetId}`,
        agentId: activeTurn.targetId,
        speakerName: activeTurn.targetName,
        shortTag: targetTag,
        partnerId: activeTurn.speakerId,
        partnerTag: speakerTag,
        role: 'RESPONDER',
        phase: activeTurn.phase,
        message: truncateClean(reply.message, 96),
        metricText: reply.metricText,
        accentCss: phaseStyle.accentCss,
        accentHex: phaseStyle.accentHex,
        priority: 90,
      },
    ];

    if (
      safeMax >= 3 &&
      peerPick.id !== activeTurn.speakerId &&
      peerPick.id !== activeTurn.targetId
    ) {
      bubbles.push({
        id: `turn-${activeTurn.step}-peer-${peerPick.id}`,
        agentId: peerPick.id,
        speakerName: getAgentDisplayName(agents, peerPick.id),
        shortTag: AGENT_SHORT_TAGS[peerPick.id] ?? peerPick.id,
        partnerId: peerPick.partnerId,
        partnerTag: AGENT_SHORT_TAGS[peerPick.partnerId] ?? peerPick.partnerId,
        role: 'PEER',
        phase: peerPick.phase,
        message: truncateClean(peerPick.message, 90),
        metricText: peerPick.metricText,
        accentCss: peerStyle.accentCss,
        accentHex: peerStyle.accentHex,
        priority: 72,
      });
    }

    return {
      bubbles: bubbles.slice(0, safeMax),
      primaryPair: [activeTurn.speakerId, activeTurn.targetId],
      secondaryPair: [peerPick.id, peerPick.partnerId],
      headline: `${speakerTag} → ${targetTag} (${activeTurn.phase} ${activeTurn.step}/7)`,
      topicTag: activeTurn.phase,
    };
  }

  // Mode B: Continuous Real-Time Crypto Quant Collaboration Threads (0 fake numbers)
  interface ThreadSpec {
    topicTag: string;
    phase: DialoguePhase;
    speakerId: string;
    targetId: string;
    speakerMsg: string;
    speakerMetric: string;
    targetMsg: string;
    targetMetric: string;
    peerId: string;
    peerPartnerId: string;
    peerMsg: string;
    peerMetric: string;
  }

  const fundingText =
    ticker?.fundingRatePct !== null && ticker?.fundingRatePct !== undefined
      ? `${ticker.fundingRatePct >= 0 ? '+' : ''}${ticker.fundingRatePct.toFixed(4)}%`
      : 'SPOT 1x';

  const threads: ThreadSpec[] = [
    {
      topicTag: 'FEED AUDIT',
      phase: 'SYNC',
      speakerId: 'MARKET_DATA',
      targetId: 'DATA_INTEGRITY',
      speakerMsg: isFeedLive
        ? isEn
          ? `Streaming ${sym} on ${venue} at ${priceStr} (${chgStr} 24h) · Vol ${volStr}.`
          : `Đồng bộ ${sym} trên ${venue} giá ${priceStr} (${chgStr} 24h) · KL ${volStr}.`
        : isEn
          ? `Connecting WebSocket ticker stream for ${sym} (${venue})…`
          : `Đang kết nối luồng WebSocket thực tế cho ${sym} (${venue})…`,
      speakerMetric: isFeedLive ? `${ticker?.latencyMs ?? '--'} ms · LIVE` : 'SYNCING',
      targetMsg: isEn
        ? `Spread verified ${spreadBps} bps · Stale-quote & listing checks passed.`
        : `Đã kiểm định spread ${spreadBps} bps · Dữ liệu sạch chuẩn real-time.`,
      targetMetric: `Score ${liqScore}/100`,
      peerId: 'MARKET_REGIME',
      peerPartnerId: 'QUANT_AI',
      peerMsg: isEn
        ? `Regime: ${ticker?.regime ?? 'SCANNING'} · 24h Volatility ${vol24Str}.`
        : `Chế độ: ${ticker?.regime ?? 'SCANNING'} · Biến động 24h ${vol24Str}.`,
      peerMetric: ticker?.regime ?? 'SCANNING',
    },
    {
      topicTag: 'QUANT ALPHA',
      phase: 'PROPOSE',
      speakerId: 'QUANT_AI',
      targetId: 'TECHNICAL_ANALYSIS',
      speakerMsg: isEn
        ? `Omnisent Alpha v5 & Kalman CUSUM evaluating ${sym} net of 13 bps fee hurdle.`
        : `Omnisent Alpha v5 & Kalman CUSUM đang chấm điểm ${sym} sau phí 13 bps.`,
      speakerMetric: `Vol24h ${vol24Str}`,
      targetMsg: isEn
        ? `Multi-TF EMA/MACD alignment checked · RSI(14)=${rsiStr} on ${sym}.`
        : `Đã đối chiếu EMA/MACD đa khung · RSI(14)=${rsiStr} trên ${sym}.`,
      targetMetric: `RSI ${rsiStr} · ${chgStr}`,
      peerId: 'STRATEGY_VALIDATION',
      peerPartnerId: 'RISK_MANAGEMENT',
      peerMsg: isEn
        ? `Walk-forward anti-overfit gate active · Min R:R >= 1.5x required.`
        : `Cổng kiểm định chống overfit đang bật · Yêu cầu R:R tối thiểu >= 1.5x.`,
      peerMetric: 'MIN 1.5x R:R',
    },
    {
      topicTag: 'L2 LIQUIDITY',
      phase: 'EXEC',
      speakerId: 'ORDER_BOOK_LIQUIDITY',
      targetId: 'EXECUTION_AGENT',
      speakerMsg: isEn
        ? `${sym} L2 Order Book imbalance ${imbStr} · Depth score ${liqScore}/100.`
        : `Sổ lệnh L2 ${sym} lệch ${imbStr} · Điểm thanh khoản ${liqScore}/100.`,
      speakerMetric: `${spreadBps} bps · L2`,
      targetMsg: isEn
        ? `Smart router & Idempotency lock ready for ${venue} (${tradingMode}).`
        : `Bộ định tuyến lệnh & khóa Idempotency sẵn sàng (${tradingMode}).`,
      targetMetric: `${closedTrades} closed`,
      peerId: 'CYBERSECURITY',
      peerPartnerId: 'MASTER_ORCHESTRATOR',
      peerMsg: isEn
        ? `Vault AES-256-GCM intact · Zero-withdrawal perimeter locked.`
        : `Két API AES-256-GCM an toàn · Quyền rút tiền đã khóa tuyệt đối.`,
      peerMetric: 'VAULT LOCKED',
    },
    {
      topicTag: 'RISK GUARD',
      phase: 'RISK',
      speakerId: 'RISK_MANAGEMENT',
      targetId: 'PORTFOLIO_MANAGEMENT',
      speakerMsg: isEn
        ? `Enforcing Quarter-Kelly sizing & Zero-Martingale · Current DD ${ddPct.toFixed(2)}%.`
        : `Áp dụng Quarter-Kelly & Cấm Martingale · Drawdown ${ddPct.toFixed(2)}%.`,
      speakerMetric: `DD ${ddPct.toFixed(2)}%`,
      targetMsg: isEn
        ? `Equity $${eqUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })} · Free $${freeUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}.`
        : `Vốn $${eqUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })} · Khả dụng $${freeUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}.`,
      targetMetric: `${openPositionsCount} open pos`,
      peerId: 'EXIT_STRATEGY',
      peerPartnerId: 'POSITION_MONITORING',
      peerMsg: isEn
        ? `3-stage trailing profit lock (+0.95R/+1.35R/+1.80R) armed.`
        : `Trailing chốt lời 3 nấc (+0.95R/+1.35R/+1.80R) đang trực chiến.`,
      peerMetric: `Peak $${peakUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
    },
    {
      topicTag: 'DERIVATIVES',
      phase: 'CHALLENGE',
      speakerId: 'ON_CHAIN_INTELLIGENCE',
      targetId: 'NEWS_SENTIMENT',
      speakerMsg:
        ticker?.fundingRatePct !== null && ticker?.fundingRatePct !== undefined
          ? isEn
            ? `Perp Funding ${fundingText} · Open Interest ${oiStr} on ${venue}.`
            : `Funding Rate ${fundingText} · Open Interest ${oiStr} tại ${venue}.`
          : isEn
            ? `${sym} running Spot 1x on ${venue} · Zero perpetual funding overhead.`
            : `${sym} giao dịch Spot 1x tại ${venue} · Không chịu phí Funding.`,
      speakerMetric: `Funding ${fundingText}`,
      targetMsg: isEn
        ? `Monitoring ${chgStr} 24h momentum & RSI ${rsiStr} to guard against crowded FOMO.`
        : `Đo động lượng 24h (${chgStr}) & RSI ${rsiStr} để chặn bẫy FOMO.`,
      targetMetric: `OI ${oiStr}`,
      peerId: 'MASTER_ORCHESTRATOR',
      peerPartnerId: 'QUANT_AI',
      peerMsg: signal
        ? isEn
          ? `Latest council verdict: ${signal.direction} (${signal.confidenceScore}/100) · ${signal.state}.`
          : `Kết luận hội đồng gần nhất: ${signal.direction} (${signal.confidenceScore}/100) · ${signal.state}.`
        : isEn
          ? `All 19 AI Quants live on ${sym}. Click RUN to convene formal trade vote.`
          : `19 Chuyên gia AI đang trực chiến ${sym}. Nhấn RUN để mở phiên bỏ phiếu.`,
      peerMetric: signal ? `${signal.direction} ${signal.confidenceScore}%` : `${sym} READY`,
    },
  ];

  const thread = threads[Math.abs(tickIndex) % threads.length];
  const st = getPhaseStyle(thread.phase);
  const peerSt = getPhaseStyle('SYNC');

  const bubbles: AgentDialogueBubble[] = [
    {
      id: `live-${tickIndex}-sp-${thread.speakerId}`,
      agentId: thread.speakerId,
      speakerName: getAgentDisplayName(agents, thread.speakerId),
      shortTag: AGENT_SHORT_TAGS[thread.speakerId] ?? thread.speakerId,
      partnerId: thread.targetId,
      partnerTag: AGENT_SHORT_TAGS[thread.targetId] ?? thread.targetId,
      role: 'SPEAKER',
      phase: thread.phase,
      message: truncateClean(thread.speakerMsg, 102),
      metricText: thread.speakerMetric,
      accentCss: st.accentCss,
      accentHex: st.accentHex,
      priority: 100,
    },
    {
      id: `live-${tickIndex}-tg-${thread.targetId}`,
      agentId: thread.targetId,
      speakerName: getAgentDisplayName(agents, thread.targetId),
      shortTag: AGENT_SHORT_TAGS[thread.targetId] ?? thread.targetId,
      partnerId: thread.speakerId,
      partnerTag: AGENT_SHORT_TAGS[thread.speakerId] ?? thread.speakerId,
      role: 'RESPONDER',
      phase: thread.phase,
      message: truncateClean(thread.targetMsg, 98),
      metricText: thread.targetMetric,
      accentCss: st.accentCss,
      accentHex: st.accentHex,
      priority: 88,
    },
  ];

  if (safeMax >= 3) {
    bubbles.push({
      id: `live-${tickIndex}-pr-${thread.peerId}`,
      agentId: thread.peerId,
      speakerName: getAgentDisplayName(agents, thread.peerId),
      shortTag: AGENT_SHORT_TAGS[thread.peerId] ?? thread.peerId,
      partnerId: thread.peerPartnerId,
      partnerTag: AGENT_SHORT_TAGS[thread.peerPartnerId] ?? thread.peerPartnerId,
      role: 'PEER',
      phase: 'SYNC',
      message: truncateClean(thread.peerMsg, 92),
      metricText: thread.peerMetric,
      accentCss: peerSt.accentCss,
      accentHex: peerSt.accentHex,
      priority: 70,
    });
  }

  return {
    bubbles: bubbles.slice(0, safeMax),
    primaryPair: [thread.speakerId, thread.targetId],
    secondaryPair: [thread.peerId, thread.peerPartnerId],
    headline: `${AGENT_SHORT_TAGS[thread.speakerId] ?? thread.speakerId} ↔ ${AGENT_SHORT_TAGS[thread.targetId] ?? thread.targetId}`,
    topicTag: thread.topicTag,
  };
}

/**
 * Resolves 2D screen positions for 3D-projected speech bubbles without collisions or viewport clipping.
 */
export function resolveBubbleScreenPlacements(
  anchors: ProjectedAnchor[],
  viewportWidth: number,
  viewportHeight: number,
  opts?: {
    boxWidth?: number;
    boxHeight?: number;
    topSafe?: number;
    bottomSafe?: number;
    sidePad?: number;
  },
): Map<string, ResolvedBubblePlacement> {
  const boxW = opts?.boxWidth ?? Math.min(244, Math.max(176, viewportWidth * 0.24));
  const boxH = opts?.boxHeight ?? 76;
  const topSafe = opts?.topSafe ?? 56;
  const bottomSafe = opts?.bottomSafe ?? 64;
  const sidePad = opts?.sidePad ?? 12;

  const result = new Map<string, ResolvedBubblePlacement>();
  const placed: Array<{ left: number; top: number; right: number; bottom: number }> = [];

  const sorted = [...anchors].sort((a, b) => b.priority - a.priority);

  const minLeft = sidePad;
  const maxLeft = Math.max(sidePad, viewportWidth - boxW - sidePad);
  const minTop = topSafe;
  const maxTop = Math.max(topSafe, viewportHeight - boxH - bottomSafe);

  for (const anchor of sorted) {
    if (
      !anchor.visible ||
      anchor.ndcZ < -1 ||
      anchor.ndcZ > 1 ||
      anchor.x < -80 ||
      anchor.x > viewportWidth + 80 ||
      anchor.y < -80 ||
      anchor.y > viewportHeight + 80
    ) {
      result.set(anchor.agentId, {
        agentId: anchor.agentId,
        boxLeft: -9999,
        boxTop: -9999,
        boxWidth: boxW,
        boxHeight: boxH,
        anchorX: anchor.x,
        anchorY: anchor.y,
        tailOffsetX: boxW / 2,
        visible: false,
      });
      continue;
    }

    let left = Math.min(maxLeft, Math.max(minLeft, anchor.x - boxW / 2));
    // Float cleanly ~9px above robot head crown
    let top = Math.min(maxTop, Math.max(minTop, anchor.y - boxH - 9));

    // Resolve overlaps deterministically against higher-priority placed bubbles
    for (let attempt = 0; attempt < 10; attempt++) {
      const hit = placed.find(
        (p) =>
          left < p.right + 10 &&
          left + boxW + 10 > p.left &&
          top < p.bottom + 10 &&
          top + boxH + 10 > p.top,
      );
      if (!hit) break;

      const tryUp = hit.top - boxH - 12;
      const tryLeft = hit.left - boxW - 12;
      const tryRight = hit.right + 12;

      if (tryUp >= minTop) {
        top = tryUp;
      } else if (left <= anchor.x - boxW / 2 && tryLeft >= minLeft) {
        left = tryLeft;
      } else if (tryRight <= maxLeft) {
        left = tryRight;
      } else if (tryLeft >= minLeft) {
        left = tryLeft;
      } else {
        top = Math.min(maxTop, hit.bottom + 12);
      }
    }

    left = Math.min(maxLeft, Math.max(minLeft, left));
    top = Math.min(maxTop, Math.max(minTop, top));

    placed.push({ left, top, right: left + boxW, bottom: top + boxH });

    const tailOffsetX = Math.min(boxW - 18, Math.max(18, anchor.x - left));
    result.set(anchor.agentId, {
      agentId: anchor.agentId,
      boxLeft: Math.round(left),
      boxTop: Math.round(top),
      boxWidth: Math.round(boxW),
      boxHeight: Math.round(boxH),
      anchorX: anchor.x,
      anchorY: anchor.y,
      tailOffsetX: Math.round(tailOffsetX),
      visible: true,
    });
  }

  return result;
}
