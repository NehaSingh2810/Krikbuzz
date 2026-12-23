import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';

let ctx;
let baseUrl;
let wsUrl;
let fanToken;
let fan2Token;
let adminToken;

async function jsonReq(path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, headers: res.headers, data };
}

function openWs(query) {
  return new Promise((resolve, reject) => {
    const messages = [];
    const ws = new WebSocket(`${wsUrl}/ws${query}`);
    ws.on('message', (raw) => {
      try {
        messages.push(JSON.parse(String(raw)));
      } catch {
        // ignore
      }
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(predicate, timeoutMs = 2500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

before(async () => {
  ctx = await createApp({
    dbPath: ':memory:',
    port: 0,
    simulatorEnabled: false,
    redisUrl: '',
    jwtSecret: 'test-secret-key-for-contract-tests',
  });
  const addr = await ctx.start();
  const port = addr.port;
  baseUrl = `http://127.0.0.1:${port}`;
  wsUrl = `ws://127.0.0.1:${port}`;
});

after(async () => {
  await ctx.close();
});

describe('Krikbuzz Live contract & integration tests', () => {
  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await jsonReq('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
  });

  it('M1: signup enforces fan role, login issues Bearer token, admin role enforced', async () => {
    const signup = await jsonReq('/api/auth/signup', {
      method: 'POST',
      body: { email: 'virat.fan@example.com', password: 'password123', name: 'Virat Fan', role: 'admin' },
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.data.token);
    assert.equal(signup.data.user.role, 'fan', 'Server must ignore client-supplied admin role');
    fanToken = signup.data.token;

    const dup = await jsonReq('/api/auth/signup', {
      method: 'POST',
      body: { email: 'virat.fan@example.com', password: 'password123', name: 'Dup Fan' },
    });
    assert.equal(dup.status, 409);

    const signup2 = await jsonReq('/api/auth/signup', {
      method: 'POST',
      body: { email: 'rohit.fan@example.com', password: 'password123', name: 'Rohit Fan' },
    });
    assert.equal(signup2.status, 201);
    fan2Token = signup2.data.token;

    // Unauthenticated simulate -> 401
    const unauthSim = await jsonReq('/api/matches/demo/simulate', { method: 'POST' });
    assert.equal(unauthSim.status, 401);

    // Fan simulate -> 403
    const fanSim = await jsonReq('/api/matches/demo/simulate', { method: 'POST', token: fanToken });
    assert.equal(fanSim.status, 403);

    // Admin login succeeds
    const adminLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: { email: config.adminEmail, password: config.adminPassword },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    adminToken = adminLogin.data.token;
  });

  it('M4: predictions lock on over start, prevent duplicates, score accurately (10 / 3 / 0), and update leaderboard', async () => {
    // Predict Over 1 BEFORE any ball is bowled
    const p1 = await jsonReq('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    assert.equal(p1.status, 201);

    // Duplicate prediction -> 409
    const dup = await jsonReq('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '11+' },
    });
    assert.equal(dup.status, 409);

    // Fan 2 predicts 0-5 for Over 1
    const p2 = await jsonReq('/api/matches/demo/predictions', {
      method: 'POST',
      token: fan2Token,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    assert.equal(p2.status, 201);

    // Admin bowls first ball (1 run) -> Over 1 is now LOCKED
    const b1 = await jsonReq('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { event: 1 },
    });
    assert.equal(b1.status, 200);
    assert.equal(b1.data.ball.seq, 1);

    // Predict Over 1 after it started -> 409 locked
    const latePick = await jsonReq('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    assert.equal(latePick.status, 409);

    // Admin bowls 5 more legal balls (1 four + 4 singles = 8 runs -> total Over 1 = 9 runs => bucket "6-10")
    await jsonReq('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { event: 'four' } });
    await jsonReq('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { event: 1 } });
    await jsonReq('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { event: 1 } });
    await jsonReq('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { event: 1 } });
    await jsonReq('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { event: 1 } });

    const lb = await jsonReq('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.leaderboard[0].name, 'Virat Fan');
    assert.equal(lb.data.leaderboard[0].points, 10); // exact "6-10"
    assert.equal(lb.data.leaderboard[1].name, 'Rohit Fan');
    assert.equal(lb.data.leaderboard[1].points, 3); // adjacent "0-5"
  });

  it('M2 & M3: balls?since=<seq> and WS reconnect replay deliver missed balls strictly in order before live ones', async () => {
    const restReplay = await jsonReq('/api/matches/demo/balls?since=2');
    assert.equal(restReplay.status, 200);
    assert.equal(restReplay.data.balls.length, 4);
    assert.deepEqual(
      restReplay.data.balls.map((b) => b.seq),
      [3, 4, 5, 6]
    );

    // Reconnect WS with since=2 -> expects seq 3,4,5,6 replayed BEFORE live seq 7
    const { ws, messages } = await openWs('?matchId=demo&since=2');
    try {
      await waitFor(() => messages.some((m) => m.type === 'replay_complete'));

      const replayedBalls = messages.filter((m) => m.type === 'ball');
      assert.deepEqual(
        replayedBalls.map((b) => b.seq),
        [3, 4, 5, 6]
      );
      assert.ok(
        replayedBalls.every((b) => b.replaying === true),
        'Replayed balls must carry replaying: true to suppress delayed alerts'
      );

      // Now simulate live ball #7
      await jsonReq('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { event: 'six' },
      });

      await waitFor(() => messages.some((m) => m.type === 'ball' && m.seq === 7));
      const liveBall = messages.find((m) => m.type === 'ball' && m.seq === 7);
      assert.ok(!liveBall.replaying, 'Live balls must not be flagged as replaying');
      const allBallSeqs = messages.filter((m) => m.type === 'ball').map((b) => b.seq);
      assert.deepEqual(allBallSeqs, [3, 4, 5, 6, 7]);
    } finally {
      ws.close();
    }
  });

  it('M3 resilience: stale since > server max seq emits sync_reset and still delivers live balls', async () => {
    const { ws, messages } = await openWs('?matchId=demo&since=9999');
    try {
      await waitFor(() => messages.some((m) => m.type === 'replay_complete'));
      const syncReset = messages.find((m) => m.type === 'sync_reset');
      assert.ok(syncReset, 'Expected sync_reset when since exceeds current max seq');
      assert.equal(syncReset.previousSince, 9999);

      const sim = await jsonReq('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { event: 1 },
      });
      const liveSeq = sim.data.ball.seq;
      await waitFor(() => messages.some((m) => m.type === 'ball' && m.seq === liveSeq));
      const received = messages.find((m) => m.type === 'ball' && m.seq === liveSeq);
      assert.equal(received.seq, liveSeq);
    } finally {
      ws.close();
    }
  });

  it('M5: chat enforces AI moderation (HTTP 422), realtime WS fan-out, and 5 msg/10s rate limit (HTTP 429)', async () => {
    const { ws, messages } = await openWs('?matchId=demo');
    try {
      await waitFor(() => messages.some((m) => m.type === 'snapshot'));

      // Abusive message -> 422
      const abusive = await jsonReq('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: 'You are a fucking idiot go die' },
      });
      assert.equal(abusive.status, 422);
      assert.equal(abusive.data.flagged, true);

      // Wait clean window: valid messages (note cricket excitement allowed!)
      const ok1 = await jsonReq('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: 'What a killer yorker! Go India!' },
      });
      assert.equal(ok1.status, 201);
      await waitFor(() => messages.some((m) => m.type === 'chat' && m.message.text.includes('killer yorker')));

      // Send 4 more (total 5 in 10s allowed)
      for (let i = 2; i <= 5; i++) {
        const res = await jsonReq('/api/matches/demo/chat', {
          method: 'POST',
          token: fanToken,
          body: { text: `Great shot #${i}` },
        });
        assert.equal(res.status, 201);
      }

      // 6th message within 10s -> 429
      const limited = await jsonReq('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: 'Too fast message #6' },
      });
      assert.equal(limited.status, 429);
    } finally {
      ws.close();
    }
  });

  it('M6b: Ask the match answers grounded stats accurately and refuses out-of-scope questions', async () => {
    const topScorer = await jsonReq('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' },
    });
    assert.equal(topScorer.status, 200);
    assert.equal(topScorer.data.grounded, true);
    assert.equal(topScorer.data.refused, false);
    assert.match(topScorer.data.answer, /top scorer/i);

    const outOfScope = await jsonReq('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the weather tomorrow and player salary?' },
    });
    assert.equal(outOfScope.status, 200);
    assert.equal(outOfScope.data.refused, true);
    assert.match(outOfScope.data.answer, /can't answer|recorded match data/i);
  });

  it('M3 performance: fans out a live ball to 50 concurrent WebSocket clients within 1 second', async () => {
    const clients = await Promise.all(Array.from({ length: 50 }, () => openWs('?matchId=demo')));
    try {
      await waitFor(() => clients.every((c) => c.messages.some((m) => m.type === 'snapshot')));

      const t0 = Date.now();
      const sim = await jsonReq('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { event: 'four' },
      });
      const targetSeq = sim.data.ball.seq;

      await waitFor(
        () => clients.every((c) => c.messages.some((m) => m.type === 'ball' && m.seq === targetSeq)),
        1000
      );
      const elapsedMs = Date.now() - t0;
      assert.ok(elapsedMs < 1000, `Expected fan-out <1000ms, got ${elapsedMs}ms`);
    } finally {
      clients.forEach((c) => c.ws.close());
    }
  });

  it('G2: generates AI innings summary with 3 highlights when innings 1 completes', async () => {
    // Finish remaining overs of innings 1 quickly
    for (let i = 0; i < 4; i++) {
      await jsonReq('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { action: 'complete_over', event: 'run' },
      });
    }

    await waitFor(async () => {
      const m = await jsonReq('/api/matches/demo');
      return m.data.summaries && m.data.summaries.length >= 1;
    }, 2500);

    const matchState = await jsonReq('/api/matches/demo');
    assert.equal(matchState.data.summaries[0].innings, 1);
    assert.equal(matchState.data.summaries[0].highlights.length, 3);
  });
});
