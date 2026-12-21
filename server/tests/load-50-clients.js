import WebSocket from 'ws';
import { config } from '../src/config.js';

const BASE_URL = process.env.BASE_URL || `http://127.0.0.1:${config.port}`;
const WS_URL = process.env.WS_URL || BASE_URL.replace(/^http/, 'ws');
const CLIENT_COUNT = Number(process.env.CLIENTS || 50);

async function run() {
  console.log(`\nConnecting ${CLIENT_COUNT} WebSocket fans to ${WS_URL}/ws?matchId=demo ...`);

  // Authenticate as admin to trigger a controlled delivery
  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
  });
  if (!loginRes.ok) {
    throw new Error(`Admin login failed (${loginRes.status}). Start the server first.`);
  }
  const { token } = await loginRes.json();

  const arrivalsBySeq = new Map();
  const sockets = [];
  let startTime = 0;

  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, idx) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(`${WS_URL}/ws?matchId=demo`);
        sockets.push(ws);
        ws.on('open', resolve);
        ws.on('error', reject);
        ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw));
          if (msg.type === 'ball' && startTime > 0) {
            if (!arrivalsBySeq.has(msg.seq)) arrivalsBySeq.set(msg.seq, new Map());
            const seqMap = arrivalsBySeq.get(msg.seq);
            if (!seqMap.has(idx)) seqMap.set(idx, Date.now() - startTime);
          }
        });
      })
    )
  );

  console.log(`All ${CLIENT_COUNT} clients connected. Triggering live delivery...`);

  startTime = Date.now();
  const simRes = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ event: 'six' }),
  });
  const simData = await simRes.json();
  const targetSeq = simData.ball.seq;

  const deadline = Date.now() + 3000;
  while ((arrivalsBySeq.get(targetSeq)?.size || 0) < CLIENT_COUNT && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10));
  }

  sockets.forEach((ws) => ws.close());

  const received = arrivalsBySeq.get(targetSeq) || new Map();
  const latencies = Array.from(received.values()).sort((a, b) => a - b);
  const maxLatency = latencies[latencies.length - 1] ?? -1;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? -1;
  const avg = latencies.length ? (latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(1) : -1;

  console.log(`\nResults for seq #${targetSeq}:`);
  console.log(`  Delivered : ${received.size}/${CLIENT_COUNT}`);
  console.log(`  Avg       : ${avg} ms`);
  console.log(`  P95       : ${p95} ms`);
  console.log(`  Max       : ${maxLatency} ms`);
  console.log(`  SLA <1000 : ${received.size === CLIENT_COUNT && maxLatency < 1000 ? 'PASS ✅' : 'FAIL ❌'}\n`);

  process.exit(received.size === CLIENT_COUNT && maxLatency < 1000 ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
