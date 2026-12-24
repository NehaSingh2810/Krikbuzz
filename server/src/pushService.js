import * as webpush from 'web-push';

/**
 * Closed-tab Web Push service (Bonus feature) using VAPID (RFC 8292).
 * - Uses VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY from env when configured (persistent across restarts).
 * - Generates an ephemeral keypair otherwise so the endpoint & signing stay functional out of the box.
 * - Never blocks the live ball feed; prunes expired (404/410) push subscriptions automatically.
 */
export function createPushService({
  publicKey = '',
  privateKey = '',
  subject = 'mailto:alerts@krikbuzz.live',
  db = null,
  client = webpush,
} = {}) {
  const hasEnvKeys = Boolean(publicKey && privateKey);
  const keys = hasEnvKeys
    ? { publicKey, privateKey }
    : client.generateVAPIDKeys();

  if (!hasEnvKeys) {
    console.warn(
      '[push] Using ephemeral VAPID keys. Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in .env for restart-persistent background push.'
    );
  }

  client.setVapidDetails(subject, keys.publicKey, keys.privateKey);

  return {
    getPublicKey() {
      return keys.publicKey;
    },
    isPersistent() {
      return hasEnvKeys;
    },
    status() {
      return {
        enabled: true,
        persistent: hasEnvKeys,
        subject,
      };
    },
    async sendWicketPush({ matchId, ball, title, body }) {
      if (!db?.listPushSubscriptions) return { sent: 0, pruned: 0, skipped: 0 };

      const subs = db.listPushSubscriptions();
      if (!subs.length) return { sent: 0, pruned: 0, skipped: 0 };

      const payload = JSON.stringify({
        title: title || `WICKET! ${ball?.dismissedBatter || ball?.batter || 'Wicket'}`,
        body: body || ball?.commentary || 'A wicket just fell on Krikbuzz Live!',
        tag: `krikbuzz-wicket-${matchId}-${ball?.seq ?? Date.now()}`,
        matchId,
        seq: ball?.seq,
        url: '/',
      });

      let sent = 0;
      let pruned = 0;
      let skipped = 0;

      await Promise.all(
        subs.map(async (sub) => {
          // Skip in-tab fallback marker subscriptions (no remote push gateway endpoint)
          if (!sub.endpoint || !sub.endpoint.startsWith('http') || !sub.keys?.p256dh || !sub.keys?.auth) {
            skipped += 1;
            return;
          }
          try {
            await client.sendNotification(
              { endpoint: sub.endpoint, keys: sub.keys },
              payload,
              { TTL: 60 }
            );
            sent += 1;
          } catch (err) {
            const code = Number(err?.statusCode || 0);
            if ((code === 404 || code === 410) && db.deletePushSubscription) {
              db.deletePushSubscription(sub.endpoint);
              pruned += 1;
            }
          }
        })
      );

      return { sent, pruned, skipped };
    },
  };
}
