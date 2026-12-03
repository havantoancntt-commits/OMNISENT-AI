import { computePortfolioTailRisk } from '../engine/institutionalAlphaV3';
import type {
  Candle,
  PortfolioCorrelationGuard,
  PortfolioSummary,
  PortfolioTailRiskSnapshot,
  Position,
  RiskConfig,
} from '../engine/types';
import type {
  QuantWorkerTailRiskRequest,
  QuantWorkerTailRiskResponse,
} from '../workers/quantWorker';

export interface TailRiskWorkerInput {
  positions: Position[];
  portfolio: PortfolioSummary;
  candlesBySymbol: Record<string, Candle[]>;
  riskConfig: RiskConfig;
  correlationGuard?: PortfolioCorrelationGuard | null;
  simulations?: number;
  horizonHours?: number;
}

export interface TailRiskWorkerOutput {
  snapshot: PortfolioTailRiskSnapshot;
  computeMs: number;
  executedInWorker: boolean;
}

let workerInstance: Worker | null = null;
let workerFailed = false;
let reqCounter = 0;

const pendingRequests = new Map<
  string,
  {
    resolve: (val: TailRiskWorkerOutput) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();

function getQuantWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;

  try {
    const worker = new Worker(new URL('../workers/quantWorker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (event: MessageEvent<QuantWorkerTailRiskResponse>) => {
      const data = event.data;
      if (!data || !data.id) return;
      const pending = pendingRequests.get(data.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingRequests.delete(data.id);
      pending.resolve({
        snapshot: data.result,
        computeMs: data.computeMs,
        executedInWorker: true,
      });
    };

    worker.onerror = () => {
      workerFailed = true;
      workerInstance = null;
      for (const [id, pending] of pendingRequests.entries()) {
        clearTimeout(pending.timer);
        pendingRequests.delete(id);
        pending.reject(new Error('Quant Web Worker failed'));
      }
      try {
        worker.terminate();
      } catch {
        // ignore termination failures
      }
    };

    workerInstance = worker;
    return workerInstance;
  } catch {
    workerFailed = true;
    return null;
  }
}

export async function computeTailRiskInWorker(
  input: TailRiskWorkerInput,
): Promise<TailRiskWorkerOutput> {
  const worker = getQuantWorker();
  if (!worker) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const snapshot = computePortfolioTailRisk(input);
    const computeMs = Math.max(
      0.1,
      Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(1)),
    );
    return { snapshot, computeMs, executedInWorker: false };
  }

  const id = `qwrk-${++reqCounter}`;
  const reqMsg: QuantWorkerTailRiskRequest = {
    id,
    type: 'COMPUTE_TAIL_RISK',
    payload: input,
  };

  try {
    return await new Promise<TailRiskWorkerOutput>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRequests.delete(id);
        reject(new Error('Quant Web Worker timeout'));
      }, 4500);

      pendingRequests.set(id, { resolve, reject, timer });
      worker.postMessage(reqMsg);
    });
  } catch {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const snapshot = computePortfolioTailRisk(input);
    const computeMs = Math.max(
      0.1,
      Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(1)),
    );
    return { snapshot, computeMs, executedInWorker: false };
  }
}

export function terminateQuantWorker(): void {
  if (!workerInstance) return;
  for (const [, pending] of pendingRequests.entries()) {
    clearTimeout(pending.timer);
  }
  pendingRequests.clear();
  try {
    workerInstance.terminate();
  } catch {
    // ignore
  }
  workerInstance = null;
}
