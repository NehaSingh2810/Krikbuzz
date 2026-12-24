import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';

const tmpDb = path.join(os.tmpdir(), `krikbuzz-verify-${Date.now()}.db`);

const ctx = await createApp({
  dbPath: tmpDb,
  port: 0,
  simulatorEnabled: true,
  simulatorIntervalMs: 1200,
  redisUrl: '',
  jwtSecret: 'verify-secret-123',
});

const addr = await ctx.start();
const port = addr.port;
const baseUrl = `http://127.0.0.1:${port}`;
const wsUrl = `ws://127.0.0.1:${port}`;

const results = [];
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - t0, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, ms: Date.now() - t0, detail: err.message });
  }
}

async function req(urlPath, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json
  }
  return { status: res.status, headers: res.headers, json, text };
}

function openWs(query) {
  return new Promise((resolve, reject) => {
    const messages = [];
    const ws = new WebSocket(`${wsUrl}/ws${query}`);
    ws.on('message', (raw) => messages.push(JSON.parse(String(raw))));
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

try {
  await check('Auto-simulator drives always-live demo match', async () => {
    await waitFor(() => ctx.db.getCycleBalls('demo', 1).length >= 2, 4000);
    const balls = ctx.db.getCycleBalls('demo', 1);
    assert.ok(balls.length >= 2);
    for (let i = 1; i < balls.length; i++) {
      assert.ok(balls[i].seq > balls[i - 1].seq, 'seq must strictly increase');
    }
    return `${balls.length} balls generated, latest seq=${balls[balls.length - 1].seq}`;
  });

  await check('GET /api/health', async () => {
    const r = await req('/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.json.status, 'ok');
    return JSON.stringify(r.json);
  });

  await check('GET /api/system/status', async () => {
    const r = await req('/api/system/status');
    assert.equal(r.status, 200);
    assert.equal(r.json.status, 'ok');
    assert.equal(r.json.simulator.demoRunning, true);
    return `pubsub=${r.json.ws.pubsub.mode}, ai=${r.json.ai.provider}`;
  });

  await check('PWA static assets (/, manifest, sw, icon)', async () => {
    for (const p of ['/', '/manifest.webmanifest', '/sw.js', '/icon.svg']) {
      const r = await fetch(`${baseUrl}${p}`);
      assert.equal(r.status, 200, `${p} returned ${r.status}`);
    }
    const manifest = await (await fetch(`${baseUrl}/manifest.webmanifest`)).json();
    assert.equal(manifest.name, 'Krikbuzz Live');
    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.match(html, /Krikbuzz Live/);
    return '4/4 assets 200 OK';
  });

  let fanToken = '';
  let adminToken = '';

  await check('Auth signup/login/me & role escalation prevention', async () => {
    const badLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: config.adminEmail, password: 'wrongpassword' },
    });
    assert.equal(badLogin.status, 401);

    const signup = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'verifyfan@krikbuzz.live', password: 'password123', name: 'Verify Fan', role: 'admin' },
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.json.user.role, 'fan');
    fanToken = signup.json.token;

    const dup = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'verifyfan@krikbuzz.live', password: 'password123', name: 'Verify Fan' },
    });
    assert.equal(dup.status, 409);

    const me = await req('/api/auth/me', { token: fanToken });
    assert.equal(me.status, 200);
    assert.equal(me.json.user.email, 'verifyfan@krikbuzz.live');

    const adminLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: config.adminEmail, password: config.adminPassword },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.json.user.role, 'admin');
    adminToken = adminLogin.json.token;
    return 'fan & admin verified, escalation blocked';
  });

  await check('Admin-only /simulate enforcement (401/403/200)', async () => {
    const noAuth = await req('/api/matches/demo/simulate', { method: 'POST' });
    assert.equal(noAuth.status, 401);
    const asFan = await req('/api/matches/demo/simulate', { method: 'POST', token: fanToken });
    assert.equal(asFan.status, 403);
    const pause = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'pause' },
    });
    assert.equal(pause.status, 200);
    assert.equal(pause.json.simulatorRunning, false);
    return '401/403/200 OK';
  });

  await check('GET /api/matches & /api/matches/demo/balls?since=', async () => {
    const m = await req('/api/matches');
    assert.equal(m.status, 200);
    assert.ok(m.json.matches.some((x) => x.id === 'demo'));
    assert.ok(m.json.matches.some((x) => x.id === 'mi-csk'));

    const all = await req('/api/matches/demo/balls?since=0');
    assert.equal(all.status, 200);
    assert.ok(all.json.balls.length >= 2);
    const since1 = await req('/api/matches/demo/balls?since=1');
    assert.equal(since1.status, 200);
    assert.ok(since1.json.balls.every((b) => b.seq > 1));
    for (let i = 1; i < since1.json.balls.length; i++) {
      assert.ok(since1.json.balls[i].seq > since1.json.balls[i - 1].seq);
    }
    return `matches=${m.json.matches.length}, replay since=1 -> ${since1.json.balls.length} balls`;
  });

  await check('Predictions validation, lock, duplicate, and scoring', async () => {
    const invalidBucket = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 5, bucket: '99+' },
    });
    assert.equal(invalidBucket.status, 400);

    const locked = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    assert.equal(locked.status, 409);

    const matchInfo = await req('/api/matches/demo');
    const slot = matchInfo.json.scoreboard.predictionSlot;
    assert.ok(slot, 'expected an open prediction slot');

    const okPick = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: slot.innings, over: slot.over, bucket: '6-10' },
    });
    assert.equal(okPick.status, 201);

    const dupPick = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: slot.innings, over: slot.over, bucket: '11+' },
    });
    assert.equal(dupPick.status, 409);

    const mine = await req('/api/matches/demo/predictions/me', { token: fanToken });
    assert.equal(mine.status, 200);
    assert.equal(mine.json.predictions.length, 1);

    const lb = await req('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.json.leaderboard.length, 1);
    return `slot Inn ${slot.innings} Ov ${slot.over} accepted, dup/lock/invalid rejected`;
  });

  await check('Chat moderation (422), banter allowed (201), rate limit (429)', async () => {
    const enAbuse = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'you are a stupid fucking idiot' },
    });
    assert.equal(enAbuse.status, 422);

    const hiAbuse = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'tu chutiya hai' },
    });
    assert.equal(hiAbuse.status, 422);

    const banter = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'What a killer yorker! Smash him for six!' },
    });
    assert.equal(banter.status, 201);

    for (let i = 2; i <= 5; i++) {
      const r = await req('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: `Go India! Msg ${i}` },
      });
      assert.equal(r.status, 201, `msg ${i} should succeed`);
    }

    const r6 = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'Too fast msg 6' },
    });
    assert.equal(r6.status, 429);
    assert.ok(r6.headers.get('retry-after'), 'Retry-After header expected');
    return '422 EN+HI blocked, banter 201, 5/10s limit 429 OK';
  });

  await check('Ask the Match grounding & out-of-scope refusals', async () => {
    const a1 = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' },
    });
    assert.equal(a1.status, 200);
    assert.equal(a1.json.grounded, true);
    assert.equal(a1.json.refused, false);

    const a2 = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Where is the match being played?' },
    });
    assert.equal(a2.status, 200);
    assert.match(a2.json.answer, /Wankhede/i);

    const refuse1 = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What will the weather be tomorrow?' },
    });
    assert.equal(refuse1.status, 200);
    assert.equal(refuse1.json.refused, true);

    const refuse2 = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is Virat Kohli career salary and ticket price?' },
    });
    assert.equal(refuse2.status, 200);
    assert.equal(refuse2.json.refused, true);
    return 'grounded answers + 2/2 refusals OK';
  });

  await check('WS reconnect replay (since=1) before live ball + dedup', async () => {
    const { ws, messages } = await openWs('?matchId=demo&since=1');
    try {
      await waitFor(() => messages.some((m) => m.type === 'replay_complete'));
      const replayed = messages.filter((m) => m.type === 'ball').map((b) => b.seq);
      assert.ok(replayed.length >= 1);
      assert.ok(replayed.every((s) => s > 1));
      for (let i = 1; i < replayed.length; i++) assert.ok(replayed[i] > replayed[i - 1]);

      const sim = await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { event: 'six' },
      });
      const liveSeq = sim.json.ball.seq;
      await waitFor(() => messages.some((m) => m.type === 'ball' && m.seq === liveSeq));
      const allSeqs = messages.filter((m) => m.type === 'ball').map((b) => b.seq);
      assert.equal(new Set(allSeqs).size, allSeqs.length, 'no duplicate seqs allowed');
      assert.equal(allSeqs[allSeqs.length - 1], liveSeq);
      return `replayed [${replayed.join(',')}] -> live #${liveSeq}`;
    } finally {
      ws.close();
    }
  });

  await check('Full match loop keeps seq strictly monotonic across cycle 1 -> cycle 2 + G2 summaries', async () => {
    const beforeMax = ctx.db.getNextSeq('demo') - 1;
    let cycleChanged = false;
    let maxSeq = beforeMax;
    for (let i = 0; i < 80; i++) {
      const r = await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { event: 6, loopImmediately: true },
      });
      assert.equal(r.status, 200);
      assert.ok(r.json.ball.seq > maxSeq, `seq must stay strictly monotonic (${r.json.ball.seq} > ${maxSeq})`);
      maxSeq = r.json.ball.seq;
      if (r.json.scoreboard.cycle >= 2) {
        cycleChanged = true;
        break;
      }
    }
    assert.equal(cycleChanged, true, 'demo match should loop to cycle 2');
    await waitFor(() => ctx.db.getInningsSummaries('demo', 1).length === 2, 3000);
    const sums = ctx.db.getInningsSummaries('demo', 1);
    assert.equal(sums[0].highlights.length, 3);
    assert.equal(sums[1].highlights.length, 3);
    return `cycle 1 -> cycle 2 cleanly, seq ${beforeMax} -> ${maxSeq}, 2x3 highlights`;
  });

  await check('Push public-key & subscription endpoints', async () => {
    const k = await req('/api/push/public-key');
    assert.equal(k.status, 200);
    assert.equal(k.json.vapidEnabled, true);
    assert.ok(k.json.publicKey && k.json.publicKey.length > 10);

    const r = await req('/api/push/subscribe', {
      method: 'POST',
      token: fanToken,
      body: { endpoint: 'https://example.push/sub-1', keys: { p256dh: 'abc', auth: 'def' } },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.subscribed, true);
    return 'VAPID public key + 201 subscribed';
  });

  await check('50 concurrent WS clients live fan-out < 1000ms', async () => {
    const sockets = await Promise.all(Array.from({ length: 50 }, () => openWs('?matchId=demo')));
    try {
      await waitFor(() => sockets.every((s) => s.messages.some((m) => m.type === 'snapshot')));
      const arrivals = new Map();
      const t0 = Date.now();
      sockets.forEach((s, idx) => {
        s.ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw));
          if (msg.type === 'ball') {
            if (!arrivals.has(msg.seq)) arrivals.set(msg.seq, new Map());
            arrivals.get(msg.seq).set(idx, Date.now() - t0);
          }
        });
      });
      const sim = await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { event: 'four' },
      });
      const targetSeq = sim.json.ball.seq;
      await waitFor(() => (arrivals.get(targetSeq)?.size || 0) === 50, 1000);
      const times = Array.from(arrivals.get(targetSeq).values()).sort((a, b) => a - b);
      return `50/50 delivered (min=${times[0]}ms, p95=${times[47]}ms, max=${times[49]}ms)`;
    } finally {
      sockets.forEach((s) => s.ws.close());
    }
  });
} finally {
  await ctx.close();
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(tmpDb + suffix, { force: true });
  }
}

let passed = 0;
let failed = 0;
for (const r of results) {
  if (r.ok) passed++;
  else failed++;
  console.log(`${r.ok ? 'PASS' : 'FAIL'} | ${r.ms}ms | ${r.name}${r.detail ? ` :: ${r.detail}` : ''}`);
}
console.log(`\nSUMMARY: ${passed}/${results.length} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
