import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyAnalyticsGrpcDeadline,
  resolveAnalyticsGrpcMaxCallMs,
  validateAnalyticsGrpcTarget,
} from '../src/infrastructure/grpc/grpc.module';
import type { InterceptorOptions } from '@grpc/grpc-js';

test('production rejects public Render hostnames for backend gRPC', () => {
  assert.throws(
    () =>
      validateAnalyticsGrpcTarget(
        'https://rust-analytics.onrender.com:50051',
        'production',
      ),
    /internal hostname/,
  );
});

test('production accepts the configured internal gRPC hostname', () => {
  assert.doesNotThrow(() =>
    validateAnalyticsGrpcTarget('rust-analytics-internal:50051', 'production'),
  );
});

test('development can use a public Render target for local diagnostics', () => {
  assert.doesNotThrow(() =>
    validateAnalyticsGrpcTarget(
      'rust-analytics.onrender.com:50051',
      'development',
    ),
  );
});

test('gRPC max call timeout defaults to 30 seconds and validates configuration', () => {
  assert.equal(resolveAnalyticsGrpcMaxCallMs(undefined), 30000);
  assert.equal(resolveAnalyticsGrpcMaxCallMs('15000'), 15000);
  assert.throws(
    () => resolveAnalyticsGrpcMaxCallMs('99'),
    /between 100 and 120000/,
  );
  assert.throws(
    () => resolveAnalyticsGrpcMaxCallMs('120001'),
    /between 100 and 120000/,
  );
  assert.throws(
    () => resolveAnalyticsGrpcMaxCallMs('1.5'),
    /between 100 and 120000/,
  );
});

test('gRPC interceptor applies a maximum deadline without extending a shorter one', () => {
  const now = 1_000_000;
  const options = {} as InterceptorOptions;
  assert.equal(
    applyAnalyticsGrpcDeadline(options, 30000, now).deadline,
    now + 30000,
  );
  assert.equal(
    applyAnalyticsGrpcDeadline(
      { ...options, deadline: new Date(now + 5000) },
      30000,
      now,
    ).deadline,
    now + 5000,
  );
  assert.equal(
    applyAnalyticsGrpcDeadline(
      { ...options, deadline: now + 60000 },
      30000,
      now,
    ).deadline,
    now + 30000,
  );
});
