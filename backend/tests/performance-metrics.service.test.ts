import assert from 'node:assert/strict';
import test from 'node:test';
import { PerformanceMetricsService } from '../src/infrastructure/monitoring/performance-metrics.service';

test('getStats refreshes aggregate data on demand', async () => {
  const values = new Map<string, string>();
  const redis = {
    get: async <T>(key: string) => values.get(key) as T | undefined,
    getList: async () => [
      JSON.stringify({ responseTimeMs: 12, success: true, cacheHit: false }),
      JSON.stringify({ responseTimeMs: 28, success: false, cacheHit: true }),
    ],
    set: async (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const service = new PerformanceMetricsService(redis as never);
  const key = 'perf_stats:trainingFeatureCapture:GET:grpc';
  values.set(
    key,
    JSON.stringify({ endpoint: 'trainingFeatureCapture', totalRequests: 1 }),
  );

  const stats = await service.getStats(
    'trainingFeatureCapture',
    'GET',
    'grpc',
    true,
  );

  assert.equal(stats?.totalRequests, 2);
  assert.equal(stats?.successRate, 0.5);
  assert.equal(stats?.averageResponseTimeMs, 20);
  assert.equal(stats?.cacheHitRate, 0.5);
});

test('getStats creates stats when no cached aggregate exists', async () => {
  const values = new Map<string, string>();
  const redis = {
    get: async <T>(key: string) => values.get(key) as T | undefined,
    getList: async () => [
      JSON.stringify({ responseTimeMs: 9, success: true, cacheHit: false }),
    ],
    set: async (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const service = new PerformanceMetricsService(redis as never);

  const stats = await service.getStats('trainingFeatureCapture', 'GET', 'grpc');

  assert.equal(stats?.totalRequests, 1);
  assert.equal(stats?.successRate, 1);
});
