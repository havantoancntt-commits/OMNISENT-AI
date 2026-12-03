import { computePortfolioTailRisk } from '../engine/institutionalAlphaV3';
import type {
  Candle,
  PortfolioCorrelationGuard,
  PortfolioSummary,
  PortfolioTailRiskSnapshot,
  Position,
  RiskConfig,
} from '../engine/types';

export interface QuantWorkerTailRiskRequest {
  id: string;
  type: 'COMPUTE_TAIL_RISK';
  payload: {
    positions: Position[];
    portfolio: PortfolioSummary;
    candlesBySymbol: Record<string, Candle[]>;
    riskConfig: RiskConfig;
    correlationGuard?: PortfolioCorrelationGuard | null;
    simulations?: number;
    horizonHours?: number;
  };
}

export interface QuantWorkerTailRiskResponse {
  id: string;
  type: 'TAIL_RISK_RESULT';
  result: PortfolioTailRiskSnapshot;
  computeMs: number;
  error?: string;
}

self.onmessage = (event: MessageEvent<QuantWorkerTailRiskRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== 'COMPUTE_TAIL_RISK') return;

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const result = computePortfolioTailRisk(msg.payload);
    const computeMs = Math.max(0.1, Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(1)));
    const reply: QuantWorkerTailRiskResponse = {
      id: msg.id,
      type: 'TAIL_RISK_RESULT',
      result,
      computeMs,
    };
    self.postMessage(reply);
  } catch (err) {
    const computeMs = Math.max(0.1, Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(1)));
    const fallback = computePortfolioTailRisk({
      positions: [],
      portfolio: msg.payload.portfolio,
      candlesBySymbol: {},
      riskConfig: msg.payload.riskConfig,
      simulations: msg.payload.simulations,
      horizonHours: msg.payload.horizonHours,
    });
    const reply: QuantWorkerTailRiskResponse = {
      id: msg.id,
      type: 'TAIL_RISK_RESULT',
      result: fallback,
      computeMs,
      error: err instanceof Error ? err.message : 'Worker simulation error',
    };
    self.postMessage(reply);
  }
};
