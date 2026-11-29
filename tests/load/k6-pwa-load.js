import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

/**
 * Standalone k6 Load Test Suite — OMNISENT AI PWA
 *
 * SAFETY GUARDRAILS:
 * - Never run directly against production without explicit authorization, isolated staging credentials,
 *   and upstream exchange mock/cache isolation (never flood external exchange REST APIs).
 * - Target Tier selection via TIER env var:
 *   TIER=100    -> 100 concurrent VUs
 *   TIER=500    -> 500 concurrent VUs
 *   TIER=1000   -> 1,000 concurrent VUs
 *   TIER=5000   -> 5,000 concurrent VUs (requires load-generator ulimit + dedicated staging cluster)
 *   TIER=10000  -> 10,000 concurrent VUs (requires distributed k6 Cloud / multi-node runner)
 *
 * Example:
 *   k6 run -e BASE_URL=http://127.0.0.1:3000 -e TIER=100 tests/load/k6-pwa-load.js
 */

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:3000';
const AUTH_TOKEN = __ENV.OMNISENT_TOKEN || '';
const TIER = Number(__ENV.TIER || '100');

function buildStagesForTier(targetVus) {
  const safeMax = Math.max(10, Math.min(10000, Number.isFinite(targetVus) ? targetVus : 100));
  return [
    { duration: '20s', target: Math.max(10, Math.round(safeMax * 0.2)) },
    { duration: '30s', target: Math.max(20, Math.round(safeMax * 0.5)) },
    { duration: '45s', target: safeMax },
    { duration: '20s', target: safeMax },
    { duration: '15s', target: 0 },
  ];
}

export const options = {
  stages: buildStagesForTier(TIER),
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<350', 'p(99)<900'],
    public_read_latency_ms: ['p(95)<200'],
    bootstrap_sync_latency_ms: ['p(95)<350'],
    cache_headers_valid_rate: ['rate>0.99'],
  },
};

const publicReadTrend = new Trend('public_read_latency_ms');
const bootstrapTrend = new Trend('bootstrap_sync_latency_ms');
const cacheValidRate = new Rate('cache_headers_valid_rate');

export default function () {
  const baseHeaders = {
    'Accept-Encoding': 'gzip',
    ...(AUTH_TOKEN ? { Authorization: `Bearer ${AUTH_TOKEN}` } : {}),
  };

  group('PWA Static Shell & Health', () => {
    const shellRes = http.get(`${BASE_URL}/`, { headers: baseHeaders });
    check(shellRes, {
      'shell status 200': (r) => r.status === 200,
    });

    const healthRes = http.get(`${BASE_URL}/api/health`, { headers: baseHeaders });
    const cc = String(healthRes.headers['Cache-Control'] || healthRes.headers['cache-control'] || '');
    cacheValidRate.add(cc.includes('public') && cc.includes('s-maxage'));
    check(healthRes, {
      'health status 200': (r) => r.status === 200,
    });
  });

  group('Shared Public Market Telemetry (CDN Cacheable)', () => {
    const tickersRes = http.get(`${BASE_URL}/api/market/tickers`, { headers: baseHeaders });
    publicReadTrend.add(tickersRes.timings.duration);
    const tickersCc = String(
      tickersRes.headers['Cache-Control'] || tickersRes.headers['cache-control'] || '',
    );
    cacheValidRate.add(tickersCc.includes('public') && tickersCc.includes('s-maxage'));
    check(tickersRes, {
      'tickers status 200': (r) => r.status === 200,
    });

    // FAST mode full-market scan hits single-flight SWR cache instead of upstream exchange burst
    const fastScanRes = http.get(
      `${BASE_URL}/api/market/scan?marketType=ALL&minVolumeUsd=1000000&limit=18`,
      { headers: baseHeaders },
    );
    publicReadTrend.add(fastScanRes.timings.duration);
    check(fastScanRes, {
      'fast scan 200 or rate-limited cleanly': (r) => r.status === 200 || r.status === 429,
    });
  });

  group('Single-Request Client Sync Bootstrap (Private No-Store)', () => {
    const bootRes = http.get(`${BASE_URL}/api/sync/bootstrap?full=1`, { headers: baseHeaders });
    bootstrapTrend.add(bootRes.timings.duration);
    const bootCc = String(bootRes.headers['Cache-Control'] || bootRes.headers['cache-control'] || '');
    cacheValidRate.add(bootCc.includes('no-store'));
    check(bootRes, {
      'bootstrap full status 200': (r) => r.status === 200,
      'bootstrap cache-control private no-store': () =>
        bootCc.includes('private') && bootCc.includes('no-store'),
    });
  });

  sleep(0.6);
}
