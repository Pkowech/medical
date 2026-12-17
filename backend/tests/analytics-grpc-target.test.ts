import assert from 'node:assert/strict';
import test from 'node:test';
import { validateAnalyticsGrpcTarget } from '../src/infrastructure/grpc/grpc.module';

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
    validateAnalyticsGrpcTarget('rust-analytics.onrender.com:50051', 'development'),
  );
});
