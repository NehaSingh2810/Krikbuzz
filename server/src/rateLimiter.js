import crypto from 'node:crypto';

export class SlidingWindowRateLimiter {
  constructor({ maxRequests = 5, windowMs = 10_000 } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.buckets = new Map();
    this.cleanupCounter = 0;
    this.mode = 'memory';
  }

  peek(key, now = Date.now()) {
    const cutoff = now - this.windowMs;
    const timestamps = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(100, oldest + this.windowMs - now);
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      retryAfterMs: 0,
      retryAfterSeconds: 0,
    };
  }

  check(key, now = Date.now()) {
    const cutoff = now - this.windowMs;
    let timestamps = this.buckets.get(key) || [];
    timestamps = timestamps.filter((ts) => ts > cutoff);

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(100, oldest + this.windowMs - now);
      this.buckets.set(key, timestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    timestamps.push(now);
    this.buckets.set(key, timestamps);

    // Periodic pruning to keep memory bounded
    if (++this.cleanupCounter % 500 === 0) {
      for (const [k, list] of this.buckets.entries()) {
        const fresh = list.filter((ts) => ts > cutoff);
        if (fresh.length === 0) this.buckets.delete(k);
        else this.buckets.set(k, fresh);
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      retryAfterMs: 0,
      retryAfterSeconds: 0,
    };
  }

  reset(key) {
    if (key) this.buckets.delete(key);
    else this.buckets.clear();
  }

  async close() {
    // No external resources in memory mode
  }
}

/**
 * Dual-mode sliding-window rate limiter (M5 + G1):
 * - Uses Redis sorted sets when REDIS_URL is set so the 5 msgs / 10s limit is
 *   enforced globally across all scaled server instances (app1, app2, ...).
 * - Falls back seamlessly to in-memory SlidingWindowRateLimiter otherwise.
 */
export async function createRateLimiter({
  redisUrl = '',
  maxRequests = 5,
  windowMs = 10_000,
  keyPrefix = 'krikbuzz:rl:',
  RedisClient = null,
} = {}) {
  if (!redisUrl) {
    return new SlidingWindowRateLimiter({ maxRequests, windowMs });
  }

  const Redis = RedisClient || (await import('ioredis')).default;
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: false,
  });

  const buildKey = (key) => `${keyPrefix}${key}`;

  return {
    mode: 'redis',
    maxRequests,
    windowMs,
    async peek(key, now = Date.now()) {
      const rKey = buildKey(key);
      const cutoff = now - windowMs;
      await client.zremrangebyscore(rKey, 0, cutoff);
      const count = Number(await client.zcard(rKey));
      if (count >= maxRequests) {
        const oldest = await client.zrange(rKey, 0, 0, 'WITHSCORES');
        const oldestTs = Number(oldest?.[1] ?? now);
        const retryAfterMs = Math.max(100, oldestTs + windowMs - now);
        return {
          allowed: false,
          remaining: 0,
          retryAfterMs,
          retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        };
      }
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - count),
        retryAfterMs: 0,
        retryAfterSeconds: 0,
      };
    },
    async check(key, now = Date.now()) {
      const rKey = buildKey(key);
      const cutoff = now - windowMs;
      await client.zremrangebyscore(rKey, 0, cutoff);
      const count = Number(await client.zcard(rKey));
      if (count >= maxRequests) {
        const oldest = await client.zrange(rKey, 0, 0, 'WITHSCORES');
        const oldestTs = Number(oldest?.[1] ?? now);
        const retryAfterMs = Math.max(100, oldestTs + windowMs - now);
        return {
          allowed: false,
          remaining: 0,
          retryAfterMs,
          retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        };
      }
      const member = `${now}-${crypto.randomBytes(4).toString('hex')}`;
      await client.zadd(rKey, now, member);
      await client.pexpire(rKey, windowMs + 1000);
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - (count + 1)),
        retryAfterMs: 0,
        retryAfterSeconds: 0,
      };
    },
    async reset(key) {
      if (key) await client.del(buildKey(key));
    },
    async close() {
      await client.quit();
    },
  };
}
