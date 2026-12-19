import { createHash } from 'crypto';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { RedisService } from './redis.service';

interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}

type ThrottlerRedis = Pick<
  RedisService,
  'exists' | 'get' | 'incrementWithExpiry' | 'set' | 'ttl'
>;

export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redis: ThrottlerRedis) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const storageKey = `throttler:${createHash('sha256')
      .update(`${throttlerName}:${key}`)
      .digest('hex')}`;
    const blockKey = `${storageKey}:blocked`;

    if (await this.redis.exists(blockKey)) {
      const [storedHits, timeToExpire, timeToBlockExpire] = await Promise.all([
        this.redis.get<string>(storageKey),
        this.redis.ttl(storageKey),
        this.redis.ttl(blockKey),
      ]);

      return {
        totalHits: Number.parseInt(storedHits ?? '0', 10),
        timeToExpire: Math.max(0, timeToExpire),
        isBlocked: true,
        timeToBlockExpire: Math.max(0, timeToBlockExpire),
      };
    }

    const ttlSeconds = Math.max(1, Math.ceil(ttl / 1000));
    const totalHits = await this.redis.incrementWithExpiry(
      storageKey,
      ttlSeconds,
    );
    const timeToExpire = Math.max(0, await this.redis.ttl(storageKey));
    const isBlocked = totalHits > limit;

    if (isBlocked && blockDuration > 0) {
      await this.redis.set(
        blockKey,
        'blocked',
        Math.max(1, Math.ceil(blockDuration / 1000)),
      );
    }

    return {
      totalHits,
      timeToExpire,
      isBlocked,
      timeToBlockExpire: isBlocked
        ? Math.max(
            0,
            blockDuration > 0
              ? await this.redis.ttl(blockKey)
              : timeToExpire,
          )
        : 0,
    };
  }
}
