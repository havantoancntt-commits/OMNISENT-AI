# AI SIGNAL & QUANTITATIVE VALIDATION REPORT — OMNISENT AI

- **Scope**: 19-Agent Adversarial Decision Pipeline, Quantitative Confluence Scoring, Risk Engine Vetoes, Cloud Scheduled Task Queue, and Cost/Quota Guardrails
- **Sources**: `src/engine/`, `server/cloudEngine.ts`, `src/engine/engine.test.ts` (95 tests), `server/cloudEngine.test.ts` (9 tests)

---

## 1. Signal Generation & Adversarial Gating Verification

| Capability | Verification Evidence | Status |
|---|---|---|
| **Data Integrity Agent Veto** | Disabling `DATA_INTEGRITY` agent immediately forces `NO_TRADE` / `REJECTED` regardless of bullish alignment (`engine.test.ts` lines 1201-1215). | **PASS** |
| **Insufficient Directional Quorum** | Disabling `TECHNICAL_ANALYSIS`, `QUANT_AI`, and `ORDER_BOOK_LIQUIDITY` yields `< 2` directional votes and triggers deterministic `NO_TRADE` + `STANDBY` verdict (`engine.test.ts` lines 1160-1199). | **PASS** |
| **Shock & Outlier Bar Veto** | `5x ATR` shock bar triggers `shockVeto: true` and `direction: 'NO_TRADE'` in Adaptive Confluence Alpha (`engine.test.ts` lines 1291-1308). | **PASS** |
| **Zero Look-Ahead Causality** | Verified causal consistency of EMA200, Hurst exponent, TTM Squeeze, and divergence filters without future-bar leakage (`engine.test.ts` Test 114). | **PASS** |
| **Spot vs OI/Funding Trap Detection** | Accurately distinguishes `ORGANIC_SPOT_BREAKOUT` from `LEVERAGED_PUMP_TRAP`, halving leverage caps and blocking FOMO long entries (`engine.test.ts` Tests 115-116). | **PASS** |
| **Fractional Quarter-Kelly & Exposure Limits** | Positive edge allocations strictly respect `maxRiskPerTradePct` and `maxSingleAssetExposurePct`; negative expected edge sets `volAdjustedRiskPct = 0`; `NaN` entries reject safely (`engine.test.ts` lines 962-1048 & 2148-2169). | **PASS** |
| **Live Bayesian Session Calibration** | Shrinkage win-rate calibration dynamically blocks losing UTC sessions (`ASIA` losing sample) and bounds risk multipliers (`0.5x–1.25x`) (`engine.test.ts` Test 131). | **PASS** |
| **Cloud AI Task Queue & Dead-Letter** | Exponential backoff retries (`retryCount`, `nextAttemptAtUtc`), bounded batch execution (`CLOUD_CRON_MAX_TASKS_PER_RUN`), `DEAD_LETTER` transition, deduplication keys, and quota pressure throttling verified (`cloudEngine.test.ts` Tests 1, 3, 4). | **PASS** |
| **Live Gemini API External Synthesis** | Requires runtime `GEMINI_API_KEY`; unit tests validate deterministic rule/quant engine fallback without inventing external LLM prose. Live external Gemini latency under production load was not exercised in offline/container test runs. | **NOT TESTED** |

---

## 2. Live Runtime Observation
- Headless Chromium desktop session (`r1-desktop.png`) displayed live 19-agent adversarial debate (`TECH TA -> L2 BOOK`, `NO_TRADE (71/100)`, `REJECTED` conflict notice, `R:R 1.8 · EV +0.45R`, `Hurst H=0.57 · Squeeze 1.29x · 1/4 Kelly 0.50%`), confirming honest non-trading conflict stand-downs on neutral/conflicting orderbook imbalance.
- Default trading safety configuration remains `PAPER` simulation (`liveExecutionEnabled: false`).
