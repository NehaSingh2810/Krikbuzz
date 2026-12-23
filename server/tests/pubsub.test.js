import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createPubSub } from '../src/pubsub.js';
import { createRateLimiter } from '../src/rateLimiter.js';

/**
 * Verifies G1 horizontal scaling contract:
 * Two independent server instances connected via a shared Redis-compatible pub/sub
 * broker both receive events published by either instance.
 */
describe('G1 Redis pub/sub multi-instance adapter', () => {
  it('fans out events across two independent instances via pub/sub broker', async () => {
    const broker = new EventEmitter();

    class MockRedis {
      constructor() {
        this.status = 'ready';
        this.handlers = new Map();
        this.subscriptions = new Set();
      }
      on(ev, fn) {
        if (!this.handlers.has(ev)) this.handlers.set(ev, []);
        this.handlers.get(ev).push(fn);
      }
      async subscribe(channel) {
        this.subscriptions.add(channel);
        broker.on(channel, (raw) => {
          for (const fn of this.handlers.get('message') || []) {
            fn(channel, raw);
          }
        });
      }
      async unsubscribe(channel) {
        this.subscriptions.delete(channel);
      }
      async publish(channel, raw) {
        broker.emit(channel, raw);
      }
      async quit() {}
    }

    const instanceA = await createPubSub({
      redisUrl: 'redis://mock:6379',
      instanceId: 'node-A',
      RedisClient: MockRedis,
    });
    const instanceB = await createPubSub({
      redisUrl: 'redis://mock:6379',
      instanceId: 'node-B',
      RedisClient: MockRedis,
    });

    const receivedA = [];
    const receivedB = [];

    await instanceA.subscribe('krikbuzz:events', (msg) => receivedA.push(msg));
    await instanceB.subscribe('krikbuzz:events', (msg) => receivedB.push(msg));

    await instanceA.publish('krikbuzz:events', { type: 'ball', matchId: 'demo', seq: 42 });

    assert.equal(receivedA.length, 1);
    assert.equal(receivedB.length, 1);
    assert.equal(receivedA[0].seq, 42);
    assert.equal(receivedB[0].seq, 42);
    assert.equal(receivedB[0].originInstance, 'node-A');

    await instanceA.close();
    await instanceB.close();
  });

  it('enforces shared 5 msg/10s sliding-window chat rate limit across two instances', async () => {
    const store = new Map();

    class MockRedisZSet {
      async zremrangebyscore(key, min, max) {
        const list = (store.get(key) || []).filter((e) => e.score > max || e.score < min);
        store.set(key, list);
      }
      async zcard(key) {
        return (store.get(key) || []).length;
      }
      async zrange(key, start, stop, withScores) {
        const list = [...(store.get(key) || [])].sort((a, b) => a.score - b.score);
        const slice = list.slice(start, stop + 1);
        if (withScores === 'WITHSCORES') {
          return slice.flatMap((e) => [e.member, String(e.score)]);
        }
        return slice.map((e) => e.member);
      }
      async zadd(key, score, member) {
        const list = store.get(key) || [];
        list.push({ score, member });
        store.set(key, list);
      }
      async pexpire() {}
      async del(key) {
        store.delete(key);
      }
      async quit() {}
    }

    const rlA = await createRateLimiter({ redisUrl: 'redis://mock:6379', RedisClient: MockRedisZSet });
    const rlB = await createRateLimiter({ redisUrl: 'redis://mock:6379', RedisClient: MockRedisZSet });
    const now = 1_000_000;

    // 3 messages hit instance A, 2 hit instance B -> total 5 allowed
    assert.equal((await rlA.check('user1:demo', now)).allowed, true);
    assert.equal((await rlA.check('user1:demo', now + 100)).allowed, true);
    assert.equal((await rlA.check('user1:demo', now + 200)).allowed, true);
    assert.equal((await rlB.check('user1:demo', now + 300)).allowed, true);
    assert.equal((await rlB.check('user1:demo', now + 400)).allowed, true);

    // 6th message hitting instance A must be blocked globally!
    assert.equal((await rlA.peek('user1:demo', now + 500)).allowed, false);
    assert.equal((await rlB.check('user1:demo', now + 500)).allowed, false);

    // After 10s window passes, next message is allowed again
    assert.equal((await rlA.check('user1:demo', now + 10_100)).allowed, true);

    await rlA.close();
    await rlB.close();
  });
});
