# Krikbuzz Live 🏏

A real-time, mobile-first cricket match centre with AI commentary, grounded match Q&A, over-by-over predictions, live leaderboard, AI-moderated fan chat, resilient WebSocket replay, offline PWA scorecard, closed-tab VAPID wicket push alerts, and voice "Ask the Match".

## Features Built

### Mandatory (M1–M7)
- **M1 · Auth & Roles**: Secure `scrypt` password hashing (per-user random salt + `timingSafeEqual`), HMAC-SHA256 Bearer JWT auth, server-enforced `fan` and `admin` roles (`POST /api/auth/signup` always forces `fan`; `POST /api/matches/:id/simulate` returns `401` unauthenticated, `403` for `fan`). Logs a production startup warning if `NODE_ENV=production` uses the default dev `JWT_SECRET`.
- **M2 · Live Sequenced Feed**: Persistent SQLite (`node:sqlite`, WAL mode) storage with strictly monotonic `seq` per match (preserved even as the `demo` match loops across cycles). Scoreboard computes exact runs, wickets, overs (**legal balls only** — wides and no-balls never increment over ball counts), extras breakdown, batters/bowlers, fall of wickets, and run rate to the ball.
- **M3 · Realtime & Replay**: Native `ws` WebSocket hub at `/ws?matchId=<id>&since=<seq>`. Pre-serialized JSON fan-out delivers live balls to 50+ concurrent clients in well under 1 s (`25–96 ms` measured). Reconnecting clients send `since=<lastSeq>` and receive every missed ball strictly in ascending order with `replaying: true` (suppressing delayed wicket/six/four chimes and notifications) **before** live balls, using per-socket buffering and `seq` deduplication. Stale `since > maxSeq` triggers a `sync_reset` so future live balls are never silently dropped.
- **M4 · Predictions & Leaderboard**: Predict `0-5`, `6-10`, or `11+` runs for any upcoming over. Locked immediately on the first ball of that over (`409`), one prediction per fan per over (`UNIQUE` constraint + `409`), scored immediately on over completion (**10 pts** exact, **3 pts** adjacent, **0 pts** opposite), with live WebSocket leaderboard updates.
- **M5 · Fan Chat**: Realtime WebSocket chat per match, **5 messages per 10 seconds** sliding-window rate limit (`HTTP 429` with `Retry-After`) — backed by **shared Redis sorted sets** when `REDIS_URL` is configured (so limits hold across `app1` and `app2`) or in-memory otherwise — and AI moderation blocking English + Hinglish abuse/slurs/harassment/threats/spam (`HTTP 422` without burning a valid message slot).
- **M6 · Grounded AI**:
  - **(a) Non-blocking commentary**: Instant broadcast line stored & pushed immediately so the live feed is never blocked. When an LLM key is configured, an async `setImmediate` worker generates a single crisp commentary line from the ball JSON only and pushes a `type: "commentary"` update.
  - **(b) Ask the Match**: Computes authoritative stats directly from SQLite. Out-of-scope questions (weather, salary, tickets, schedules, gossip) are explicitly refused. When an LLM key is set, a post-generation **numeric verifier** checks every number in the LLM output against the facts JSON and falls back to the deterministic DB engine if any ungrounded number appears.
- **M7 · Product Quality**: Mobile-first Stadium Broadcast dark UI (390 px phone + widescreen desktop desk), tabular numerals, loading/empty/error states, ARIA live regions/tabs/dialogs, Escape-key modal handling, keyboard focus rings.

### Good to Have (G1–G2)
- **G1 · Redis Pub/Sub Scaling**: Dual-mode pub/sub adapter ([pubsub.js](server/src/pubsub.js)) and shared Redis rate limiter ([rateLimiter.js](server/src/rateLimiter.js)). Set `REDIS_URL` to fan out WebSocket events and enforce global chat rate limits across 2+ Node instances. Includes [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml) (with Redis `healthcheck`), and hardened [nginx.conf](nginx.conf) (`Upgrade`, `proxy_read_timeout` / `proxy_send_timeout 86400`, `X-Forwarded-*`).
- **G2 · AI Innings Summary**: Automatically generates and broadcasts an innings recap with **3 grounded highlights** asynchronously when each innings finishes.

### Bonus (+30)
- **Wicket Push Notifications (In-Tab + Closed-Tab VAPID)**: `web-push` VAPID service ([pushService.js](server/src/pushService.js)) with `GET /api/push/public-key`, `POST /api/push/subscribe`, automatic pruning of expired `404`/`410` subscriptions, async non-blocking dispatch on wickets, Service Worker `push` / `notificationclick` handlers, in-tab `Notification` API fallback, and optional Web Audio stadium chime toggle.
- **Offline PWA Scorecard**: `manifest.webmanifest`, `sw.js` Service Worker caching app shell and `/api/matches/*` responses, plus `localStorage` snapshot fallback and offline banner.
- **Voice "Ask the Match"**: Web Speech API (`SpeechRecognition`) microphone input inside the Ask AI panel with optional `speechSynthesis` read-aloud toggle.

---

## Architecture

```text
Browser / Mobile PWA (React 19 + Vite + Tailwind v4 + Service Worker)
        │ REST (Bearer JWT)         │ WebSocket (/ws?matchId=demo&since=<seq>)
        ▼                           ▼
Nginx Proxy ──► Express API + Native ws Hub (Node.js 22) ◄──► Redis (Pub/Sub + Rate Limiter, G1)
                      │              ├──► Ball Simulator (always-live `demo`, ~2.5s/ball, monotonic seq)
                      │              ├──► Async AI Service (Gemini / Groq / OpenAI / OpenRouter + fallback)
                      │              └──► Async Web Push (VAPID wicket alerts, auto-prunes 404/410)
                      ▼
SQLite (node:sqlite, WAL mode): users, matches, balls, predictions, chat_messages, innings_summaries, push_subscriptions
```

### Reconnect Replay Flow (M3)

```mermaid
sequenceDiagram
    participant C as Client (lastSeq=10)
    participant H as WS Hub (/ws)
    participant D as SQLite (balls)
    C->>H: Connect ?matchId=demo&since=10
    H->>H: Mark replaying=true, start pendingQueue
    H-->>C: snapshot (latest scoreboard, chat, leaderboard)
    alt since > currentMaxSeq (e.g. DB reset)
        H-->>C: sync_reset (lastSeq=currentMaxSeq)
        H-->>C: replay_complete (replayedCount=0, reset=true)
    else normal catch-up
        H->>D: SELECT * FROM balls WHERE seq > 10 ORDER BY seq ASC
        D-->>H: Balls 11, 12
        H-->>C: ball #11 (replaying: true)
        H-->>C: ball #12 (replaying: true)
        H-->>C: replay_complete (replayedCount=2, lastSeq=12)
    end
    H->>H: Drain pendingQueue (deduped by seq), mark replaying=false
    H-->>C: ball #13 (live — triggers toast/chime/push)
```

---

## Quick Start

Requires **Node.js 22+**.

```bash
# 1. Install dependencies
npm run install:all

# 2. (Optional) Configure environment
cp .env.example .env

# 3. Build the React PWA frontend
npm run build

# 4. Start the server (serves API + WebSocket + built PWA on http://localhost:3001)
npm start
```

### Default Seeded Accounts
- **Admin**: `admin@krikbuzz.live` / `Admin@1234` (configurable via `ADMIN_EMAIL` / `ADMIN_PASSWORD`)
- **Fans**: Sign up via the UI or `POST /api/auth/signup` (always receives role `fan`).

### Enabling Live LLM & Persistent Push Keys (Optional)
Set any one LLM key in `.env`:
- `GEMINI_API_KEY` (default model: `gemini-2.0-flash`)
- `GROQ_API_KEY` (default model: `llama-3.3-70b-versatile`)
- `OPENAI_API_KEY` (default model: `gpt-4o-mini`)
- `OPENROUTER_API_KEY` (default model: `google/gemini-2.0-flash-001`)

Without a key, Krikbuzz Live runs in `deterministic-grounded` mode so every contract endpoint, commentary line, moderation check (`422`), innings summary, and Ask the Match query works offline with zero hallucinations.

For restart-persistent closed-tab Web Push notifications:
```bash
npx web-push generate-vapid-keys
```
Add `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` to `.env` (otherwise ephemeral keys are generated automatically on startup).

---

## Required API & WebSocket Contract

| Method | Endpoint | Auth | Response |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `{ "status": "ok" }` |
| `GET` | `/api/system/status` | Public | WS stats, pub/sub mode, rate limiter mode, AI & push status |
| `POST` | `/api/auth/signup` | Public | `201 { "token", "user" }` (role always `fan`) |
| `POST` | `/api/auth/login` | Public | `200 { "token", "user" }` |
| `GET` | `/api/matches` | Public | `{ "matches": [...] }` |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `{ "balls": [...] }` (all balls with `seq > since`, ascending) |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Replay missed `{ "type": "ball", "seq": ... }` then live |
| `POST` | `/api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/leaderboard` | Public | `{ "leaderboard": [...] }` |
| `POST` | `/api/matches/:id/chat` | Bearer | `201` ok · `422` moderated · `429` rate limited (5/10s) |
| `POST` | `/api/matches/:id/ask` | Optional | `{ "answer", "grounded", "refused", "sources" }` |
| `POST` | `/api/matches/:id/simulate` | Admin | `401` no token · `403` fan · `200` simulated |
| `GET` | `/api/push/public-key` | Public | `{ "publicKey", "vapidEnabled", "persistent" }` |
| `POST` | `/api/push/subscribe` | Optional | `201 { "subscribed": true, "id" }` |

---

## Testing & Verified Results

```bash
# Unit, contract, G1 pub/sub + Redis rate limiter, G2 innings summary, VAPID push, and 50-client WS tests
npm test

# Full 14-check end-to-end verification script (auto-sim, PWA assets, loop cycle 1→2, moderation, 50-client WS)
npm run test:verify

# Standalone 50-client load probe against a running server
npm run test:load
```

| Suite | Result |
| --- | --- |
| `npm run build --prefix client` | Passed (`0` errors, JS `91.85 kB` gzip) |
| `npm test --prefix server` | **17/17 passed, 0 failed** |
| `npm run test:verify` | **14/14 passed, 0 failed** (`50/50` WS clients delivered in `25–96 ms`) |

## Scaling Across 2 Instances (G1)

```bash
docker compose up --build
```
Launches Redis (with healthcheck), two Krikbuzz Live nodes (`node-1` running the simulator, `node-2` consuming via Redis pub/sub and sharing the Redis chat rate limiter), and Nginx load balancing HTTP + WebSockets on `http://localhost:3001`.

---

## Walkthrough Notes

1. **How does a reconnecting fan get missed balls?**
   The client tracks its highest received `seq` in memory and `localStorage`. On reconnect, it opens `/ws?matchId=<id>&since=<lastSeq>`. The hub marks the socket `replaying = true`, buffers live arrivals into `pendingQueue`, streams every stored ball with `seq > lastSeq` from SQLite (`idx_balls_match_seq`) in ascending order tagged with `replaying: true` (so the UI suppresses stale wicket/six alerts), sends `replay_complete`, then drains queued live balls deduplicated by `seq`. If a client holds a stale `since > currentMaxSeq`, the hub emits `sync_reset` and resets the cursor to `currentMaxSeq`.

2. **How do we stop the AI from inventing stats?**
   Three layers: (a) all stats (runs, wickets, legal-ball overs, strike rates, economies, fall of wickets) are computed deterministically in code from SQLite; (b) out-of-scope questions are refused by guardrails before hitting the LLM; (c) the LLM only sees the verified JSON snapshot at `temperature: 0`, and a post-generation numeric verifier checks every number in the output against the allowed facts set — automatically falling back to the deterministic DB answer if any ungrounded number appears.

3. **What breaks first at 100,000 fans?**
   (a) Single-process OS file descriptors / TCP socket memory and Node event-loop CPU during per-socket `ws.send()` loops; (b) single-writer SQLite lock contention under simultaneous predictions/chat writes; (c) Redis single-channel pub/sub fan-out saturation and replay storms (thundering herd). Mitigation: shard WebSocket hubs horizontally behind L4 load balancers (sticky by edge POP), replace SQLite with Postgres (+ read replicas & connection pool) + Redis Cluster/Streams for replay cache, use hierarchical fan-out (edge relay / SSE/CDN coalescing for read-only score updates), add jittered reconnect backoff, and offload replay batches to CDN-cached `/balls?since=` range chunks.
