import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPushService } from '../src/pushService.js';

describe('Bonus: VAPID Web Push service', () => {
  it('generates ephemeral VAPID keys, sends real push payloads, skips local markers, and prunes 410 subscriptions', async () => {
    const sentCalls = [];
    const deleted = [];

    const subs = [
      {
        endpoint: 'https://push.example/valid',
        keys: { p256dh: 'pub-key-1', auth: 'auth-1' },
      },
      {
        endpoint: 'https://push.example/expired',
        keys: { p256dh: 'pub-key-2', auth: 'auth-2' },
      },
      {
        endpoint: 'browser-local://guest-123',
        keys: {},
      },
    ];

    const mockDb = {
      listPushSubscriptions: () => subs,
      deletePushSubscription: (endpoint) => deleted.push(endpoint),
    };

    const mockWebPush = {
      generateVAPIDKeys: () => ({ publicKey: 'mock-pub', privateKey: 'mock-priv' }),
      setVapidDetails: () => {},
      async sendNotification(sub, payload) {
        if (sub.endpoint.includes('expired')) {
          const err = new Error('Gone');
          err.statusCode = 410;
          throw err;
        }
        sentCalls.push({ sub, payload: JSON.parse(payload) });
      },
    };

    const push = createPushService({ db: mockDb, client: mockWebPush });
    assert.equal(push.getPublicKey(), 'mock-pub');
    assert.equal(push.isPersistent(), false);

    const res = await push.sendWicketPush({
      matchId: 'demo',
      ball: { seq: 14, dismissedBatter: 'Rohit Sharma', commentary: 'BOWLED! Timber!' },
    });

    assert.equal(res.sent, 1);
    assert.equal(res.pruned, 1);
    assert.equal(res.skipped, 1);
    assert.deepEqual(deleted, ['https://push.example/expired']);
    assert.equal(sentCalls[0].payload.title, 'WICKET! Rohit Sharma');
    assert.equal(sentCalls[0].payload.seq, 14);
  });
});
