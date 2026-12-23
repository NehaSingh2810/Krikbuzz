import { WebSocketServer, WebSocket } from 'ws';

const PUBSUB_CHANNEL = 'krikbuzz:events';

/**
 * High-performance WebSocket Hub with:
 *  - Strict replay-before-live ordering for reconnecting clients (?matchId=<id>&since=<seq>)
 *  - Per-socket buffering & seq deduplication so zero balls are missed or duplicated
 *  - Pre-serialized JSON fan-out for sub-10ms delivery to 50+ (or thousands of) clients
 *  - Redis pub/sub readiness (G1) via injected pubsub adapter
 */
export function createWsHub({ server, db, pubsub, getMatchSnapshot }) {
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    perMessageDeflate: false, // Faster low-latency fan-out under high concurrency
  });

  // matchId -> Set<ClientState>
  const rooms = new Map();

  function addClientToRoom(matchId, client) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    rooms.get(matchId).add(client);
  }

  function removeClient(client) {
    const room = rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) rooms.delete(client.matchId);
  }

  function sendJson(ws, obj) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  function sendBallToClient(client, ballPayload, serializedPayload) {
    const seq = Number(ballPayload.seq);
    if (Number.isFinite(seq) && seq <= client.lastSentSeq) {
      return; // Deduplicate strictly by monotonic seq
    }
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serializedPayload || JSON.stringify(ballPayload));
      if (Number.isFinite(seq)) {
        client.lastSentSeq = seq;
      }
    }
  }

  function fanOutToLocalRoom(matchId, message) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;

    // Strip internal routing tag before sending to clients
    const { originInstance: _origin, ...clientPayload } = message;
    const serialized = JSON.stringify(clientPayload);
    const isBall = clientPayload.type === 'ball' && Number.isFinite(Number(clientPayload.seq));

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.replaying) {
        // Buffer live events while historical replay drains to preserve strict ordering
        client.pendingQueue.push({ payload: clientPayload, serialized, isBall });
        continue;
      }

      if (isBall) {
        sendBallToClient(client, clientPayload, serialized);
      } else {
        client.ws.send(serialized);
      }
    }
  }

  // Subscribe to pub/sub channel so ALL instances (via Redis) fan out events
  const unsubscribePromise = pubsub.subscribe(PUBSUB_CHANNEL, (envelope) => {
    if (!envelope?.matchId) return;
    fanOutToLocalRoom(envelope.matchId, envelope);
  });

  wss.on('connection', (ws, req) => {
    let url;
    try {
      url = new URL(req.url || '/ws', 'http://localhost');
    } catch {
      ws.close(1008, 'Invalid WebSocket URL');
      return;
    }

    const matchId = (url.searchParams.get('matchId') || 'demo').trim();
    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const sinceSeq = hasSince ? Math.max(0, Math.floor(Number(sinceParam) || 0)) : null;

    const match = db.getMatch(matchId);
    if (!match) {
      sendJson(ws, { type: 'error', error: `Match "${matchId}" not found.` });
      ws.close(1008, 'Match not found');
      return;
    }

    const client = {
      ws,
      matchId,
      isAlive: true,
      replaying: true,
      lastSentSeq: sinceSeq !== null ? sinceSeq : -1,
      pendingQueue: [],
    };

    addClientToRoom(matchId, client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      removeClient(client);
    });

    ws.on('error', () => {
      removeClient(client);
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ping') {
          sendJson(ws, { type: 'pong', ts: Date.now() });
        } else if (msg.type === 'replay' && Number.isFinite(Number(msg.since))) {
          // Support in-band replay requests over an existing socket
          const fromSeq = Math.max(0, Math.floor(Number(msg.since)));
          const missed = db.getBallsSince(matchId, fromSeq);
          for (const ball of missed) {
            sendBallToClient(client, ball);
          }
          sendJson(ws, {
            type: 'replay_complete',
            matchId,
            replayedCount: missed.length,
            lastSeq: Math.max(fromSeq, client.lastSentSeq),
          });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    // Step 1: Send authoritative initial snapshot (scoreboard, summaries, recent chat, leaderboard)
    try {
      const snapshot = getMatchSnapshot(matchId);
      const currentMaxSeq = Math.max(0, Number(snapshot.scoreboard?.lastSeq || 0));

      sendJson(ws, {
        type: 'snapshot',
        matchId,
        ...snapshot,
        instanceId: pubsub.instanceId,
        pubsubMode: pubsub.mode,
      });

      // Step 2: If client provided ?since=<seq>, strictly replay every missed ball in order
      if (sinceSeq !== null) {
        if (sinceSeq > currentMaxSeq) {
          // Guard: DB was reset or client holds a stale seq ahead of server head.
          // Reset cursor so future live deliveries are never silently dropped.
          client.lastSentSeq = currentMaxSeq;
          sendJson(ws, {
            type: 'sync_reset',
            matchId,
            previousSince: sinceSeq,
            lastSeq: currentMaxSeq,
          });
          sendJson(ws, {
            type: 'replay_complete',
            matchId,
            since: sinceSeq,
            replayedCount: 0,
            lastSeq: currentMaxSeq,
            reset: true,
          });
        } else {
          const missedBalls = db.getBallsSince(matchId, sinceSeq);
          for (const ball of missedBalls) {
            // Tag replayed deliveries so clients suppress live alerts/chimes for old events
            sendBallToClient(client, { ...ball, replaying: true });
          }
          sendJson(ws, {
            type: 'replay_complete',
            matchId,
            since: sinceSeq,
            replayedCount: missedBalls.length,
            lastSeq: client.lastSentSeq,
          });
        }
      } else {
        // Keep lastSentSeq synced to current match head if client joined fresh without replay
        client.lastSentSeq = currentMaxSeq;
      }

      // Step 3: Drain any live events buffered during replay (strictly after missed balls, deduped!)
      client.replaying = false;
      while (client.pendingQueue.length > 0) {
        const item = client.pendingQueue.shift();
        if (item.isBall) {
          sendBallToClient(client, item.payload, item.serialized);
        } else if (ws.readyState === WebSocket.OPEN) {
          ws.send(item.serialized);
        }
      }
    } catch (err) {
      client.replaying = false;
      console.error('[wsHub] Error initializing client:', err);
      ws.close(1011, 'Server error');
    }
  });

  // Heartbeat keep-alive every 25s
  const heartbeatInterval = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          removeClient(client);
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, 25_000);
  heartbeatInterval.unref?.();

  return {
    async broadcast(matchId, event) {
      const message = { ...event, matchId };
      if (pubsub.mode === 'memory') {
        // Fast path in single-instance mode: fan out synchronously within the tick (<1ms)
        fanOutToLocalRoom(matchId, message);
      } else {
        // Multi-instance Redis pub/sub path: all subscribed instances receive and fan out
        await pubsub.publish(PUBSUB_CHANNEL, message);
      }
    },
    getStats() {
      let totalConnections = 0;
      const byMatch = {};
      for (const [matchId, set] of rooms.entries()) {
        byMatch[matchId] = set.size;
        totalConnections += set.size;
      }
      return {
        totalConnections,
        byMatch,
        pubsub: pubsub.status(),
      };
    },
    async close() {
      clearInterval(heartbeatInterval);
      const unsub = await unsubscribePromise;
      if (typeof unsub === 'function') await unsub();
      for (const room of rooms.values()) {
        for (const client of room) {
          client.ws.close(1001, 'Server shutting down');
        }
      }
      rooms.clear();
      await new Promise((resolve) => wss.close(() => resolve()));
    },
  };
}
