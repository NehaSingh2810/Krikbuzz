import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createPubSub } from '../src/pubsub.js';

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
});
