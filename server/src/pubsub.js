import { EventEmitter } from 'node:events';

/**
 * Dual-mode Pub/Sub adapter (G1):
 * - Uses Redis pub/sub when REDIS_URL is configured so multiple Node instances
 *   fan out every live ball, commentary update, chat message, and leaderboard update.
 * - Falls back seamlessly to an in-process EventEmitter when running single-instance.
 */
export async function createPubSub({ redisUrl = '', instanceId = 'node-1', RedisClient = null } = {}) {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(100);

  if (!redisUrl) {
    return {
      mode: 'memory',
      instanceId,
      async publish(channel, message) {
        const envelope = JSON.stringify({ ...message, originInstance: instanceId });
        setImmediate(() => emitter.emit(channel, envelope));
      },
      async subscribe(channel, handler) {
        const listener = (raw) => {
          try {
            handler(JSON.parse(raw));
          } catch (err) {
            console.error('[pubsub] Failed to parse local message:', err);
          }
        };
        emitter.on(channel, listener);
        return () => emitter.off(channel, listener);
      },
      status() {
        return { mode: 'memory', connected: true, instanceId };
      },
      async close() {
        emitter.removeAllListeners();
      },
    };
  }

  const Redis = RedisClient || (await import('ioredis')).default;
  const pub = new Redis(redisUrl, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: false,
  });
  const sub = new Redis(redisUrl, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: false,
  });

  const handlers = new Map();
  let connected = false;

  pub.on('ready', () => {
    connected = true;
  });
  pub.on('error', (err) => {
    connected = false;
    console.error('[pubsub:redis:pub] error:', err.message);
  });
  sub.on('error', (err) => {
    console.error('[pubsub:redis:sub] error:', err.message);
  });

  sub.on('message', (channel, raw) => {
    const channelHandlers = handlers.get(channel);
    if (!channelHandlers) return;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      console.error('[pubsub:redis] Invalid JSON payload:', err.message);
      return;
    }
    for (const fn of channelHandlers) {
      try {
        fn(parsed);
      } catch (err) {
        console.error('[pubsub:redis] Handler error:', err.message);
      }
    }
  });

  return {
    mode: 'redis',
    instanceId,
    async publish(channel, message) {
      const envelope = JSON.stringify({ ...message, originInstance: instanceId });
      await pub.publish(channel, envelope);
    },
    async subscribe(channel, handler) {
      if (!handlers.has(channel)) {
        handlers.set(channel, new Set());
        await sub.subscribe(channel);
      }
      handlers.get(channel).add(handler);
      return async () => {
        const set = handlers.get(channel);
        if (!set) return;
        set.delete(handler);
        if (set.size === 0) {
          handlers.delete(channel);
          await sub.unsubscribe(channel);
        }
      };
    },
    status() {
      return {
        mode: 'redis',
        connected: connected || (pub.status === 'ready' && sub.status === 'ready'),
        instanceId,
      };
    },
    async close() {
      handlers.clear();
      await Promise.allSettled([pub.quit(), sub.quit()]);
    },
  };
}
