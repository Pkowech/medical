from ts_runtime import run_typescript


def test_redis_throttler_storage_counts_and_blocks_per_key():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { RedisThrottlerStorage } = require('./src/infrastructure/redis/redis-throttler.storage.ts');

const values = new Map();
const expiries = new Map();
const redis = {
  exists: async key => {
    const expiresAt = expiries.get(key);
    if (expiresAt !== undefined && expiresAt <= Date.now()) {
      values.delete(key);
      expiries.delete(key);
    }
    return values.has(key);
  },
  get: async key => values.get(key) ?? null,
  incrementWithExpiry: async (key, ttlSeconds) => {
    const expiresAt = expiries.get(key);
    if (expiresAt !== undefined && expiresAt <= Date.now()) {
      values.delete(key);
      expiries.delete(key);
    }
    const next = Number(values.get(key) ?? 0) + 1;
    values.set(key, String(next));
    if (!expiries.has(key)) {
      expiries.set(key, Date.now() + ttlSeconds * 1000);
    }
    return next;
  },
  set: async (key, value, ttlSeconds) => {
    values.set(key, value);
    expiries.set(key, Date.now() + ttlSeconds * 1000);
  },
  ttl: async key => {
    const expiresAt = expiries.get(key);
    if (!values.has(key) || expiresAt === undefined) return -2;
    return Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  },
};

(async () => {
  const storage = new RedisThrottlerStorage(redis);
  const first = await storage.increment('client-a', 60_000, 2, 60_000, 'default');
  const second = await storage.increment('client-a', 60_000, 2, 60_000, 'default');
  const third = await storage.increment('client-a', 60_000, 2, 60_000, 'default');
  const blocked = await storage.increment('client-a', 60_000, 2, 60_000, 'default');
  const independent = await storage.increment('client-b', 60_000, 2, 60_000, 'default');

  assert.equal(first.totalHits, 1);
  assert.equal(second.isBlocked, false);
  assert.equal(third.isBlocked, true);
  assert.equal(blocked.isBlocked, true);
  assert.equal(independent.totalHits, 1);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
