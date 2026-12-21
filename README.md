# Krikbuzz Live 🏏

A real-time, mobile-first cricket match centre with AI commentary, grounded match Q&A, over-by-over predictions, live leaderboard, AI-moderated fan chat, resilient WebSocket replay, offline PWA scorecard, wicket push alerts, and voice "Ask the Match".

## Features Built

### Mandatory (M1–M7)
- **M1 · Auth & Roles**: Secure `scrypt` password hashing (per-user random salt + `timingSafeEqual`), HMAC-SHA256 Bearer JWT auth, server-enforced `fan` and `admin` roles (`POST /api/auth/signup` always forces `fan`; `POST /api/matches/:id/simulate` returns `401` unauthenticated, `403` for `fan`).
- **M2 · Live Sequenced Feed**: Persistent SQLite (`node:sqlite`, WAL mode) storage with strictly monotonic `seq` per match. Scoreboard computes exact runs, wickets, overs (**legal balls only** — wides and no-balls never increment over ball counts), extras breakdown, batters/bowlers, fall of wickets, and run rate to the ball.
- **M3 · Realtime & Replay**: Native `ws` WebSocket hub at `/ws?matchId=<id>&since=<seq>`. Pre-serialized JSON fan-out delivers live balls to 50+ concurrent clients in milliseconds (well under 1s). Reconnecting clients send `since=<lastSeq>` and receive every missed ball strictly in ascending order **before** live balls, using per-socket buffering and `seq` deduplication.
- **M4 · Predictions & Leaderboard**: Predict `0-5`, `6-10`, or `11+` runs for any upcoming over. Locked immediately on the first ball of that over (`409`), one prediction per fan per over (`UNIQUE` constraint + `409`), scored immediately on over completion (**10 pts** exact, **3 pts** adjacent, **0 pts** opposite), with live WebSocket leaderboard updates.
- **M5 · Fan Chat**: Realtime WebSocket chat per match, **5 messages per 10 seconds** sliding-window rate limit (`HTTP 429` with `Retry-After`), and AI moderation blocking abuse/slurs/harassment/threats/spam (`HTTP 422`). Approved message slots are not consumed by blocked messages.
- **M6 · Grounded AI**:
  - **(a) Non-blocking commentary**: Instant broadcast line stored & pushed immediately so the live feed is never blocked. When an LLM key is configured, an async worker generates a single crisp commentary line from the ball JSON only and pushes a `type: "commentary"` update.
  - **(b) Ask the Match**: Computes authoritative stats directly from SQLite. Out-of-scope questions (weather, salary, tickets, schedules, gossip) are explicitly refused. When an LLM key is set, a post-generation **numeric verifier** checks every number in the LLM output against the facts JSON and falls back to the deterministic DB engine if any ungrounded number appears.
- **M7 · Product Quality**: Mobile-first Stadium Broadcast dark UI (390px phone + widescreen desktop desk), tabular numerals, loading/empty/error states, ARIA live regions/tabs/dialogs, Escape-key modal handling, keyboard focus rings.

### Good to Have (G1–G2)
- **G1 · Redis Pub/Sub Scaling**: Dual-mode pub/sub adapter ([pubsub.js](server/src/pubsub.js)). Set `REDIS_URL` to fan out WebSocket events across 2+ Node instances. Ready-to-run `docker-compose.yml` + `nginx.conf` included (`redis` + `app1` + `app2` + `proxy`).
- **G2 · AI Innings Summary**: Automatically generates and broadcasts an innings recap with **3 grounded highlights** when each innings finishes.

### Bonus (+30)
- **Wicket Push Notifications**: Browser Notification API + Service Worker `showNotification` + optional Web Audio stadium chime toggle.
- **Offline PWA Scorecard**: `manifest.webmanifest`, `sw.js` Service Worker caching app shell and `/api/matches/*` responses, plus `localStorage` snapshot fallback and offline banner.
- **Voice "Ask the Match"**: Web Speech API (`SpeechRecognition`) microphone input inside the Ask AI panel with optional `speechSynthesis` read-aloud toggle.

---

## Architecture

```text
Browser / Mobile PWA (React 19 + Vite + Tailwind v4 + Service Worker)
        │ REST (Bearer JWT)         │ WebSocket (/ws?matchId=demo&since=<seq>)
        ▼                           ▼
Express API + Native ws Hub (Node.js 22) ◄──► Redis Pub/Sub (optional G1)
        │              │
        │              ├──► Ball Simulator (always-live `demo`, ~2.5s/ball, loops forever with monotonic seq)
        │              ├──► Async AI Service (Gemini / Groq / OpenAI / OpenRouter + grounded fallback)
        ▼
SQLite (node:sqlite, WAL mode): users, matches, balls, predictions, chat_messages, innings_summaries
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

### Enabling Live LLM (Optional)
Set any one key in `.env`:
- `GEMINI_API_KEY` (default model: `gemini-2.0-flash`)
- `GROQ_API_KEY` (default model: `llama-3.3-70b-versatile`)
- `OPENAI_API_KEY` (default model: `gpt-4o-mini`)
- `OPENROUTER_API_KEY` (default model: `google/gemini-2.0-flash-001`)

Without a key, Krikbuzz Live runs in `deterministic-grounded` mode so every contract endpoint, commentary line, moderation check (`422`), innings summary, and Ask the Match query works offline with zero hallucinations.

---

## Required API & WebSocket Contract

| Method | Endpoint | Auth | Response |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `{ "status": "ok" }` |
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

---

## Testing & Load Verification

```bash
# Run unit, contract, G1 pub/sub, G2 innings summary, and 50-client WS tests
npm test

# Run standalone 50-client load probe against a running server
npm run test:load
```

## Scaling Across 2 Instances (G1)

```bash
docker compose up --build
```
Launches Redis, two Krikbuzz Live nodes (`node-1` running the simulator, `node-2` consuming via Redis pub/sub), and Nginx load balancing HTTP + WebSockets on `http://localhost:3001`.

---

## Walkthrough Notes

1. **How does a reconnecting fan get missed balls?**
   The client tracks its highest received `seq` in memory and `localStorage`. On reconnect, it opens `/ws?matchId=<id>&since=<lastSeq>`. The hub immediately marks the socket `replaying = true`, buffers any live arrivals into `pendingQueue`, streams every stored ball with `seq > lastSeq` from SQLite (`idx_balls_match_seq`) in ascending order, sends `replay_complete`, then drains queued live balls while deduplicating by `seq`. Monotonic `seq` continues increasing even when the `demo` match loops to a new `cycle`.

2. **How do we stop the AI from inventing stats?**
   Three layers: (a) all stats (runs, wickets, legal-ball overs, strike rates, economies, fall of wickets) are computed deterministically in code from SQLite; (b) out-of-scope questions are refused by guardrails before hitting the LLM; (c) the LLM only sees the verified JSON snapshot at `temperature: 0`, and a post-generation numeric verifier checks every number in the output against the allowed facts set — automatically falling back to the deterministic DB answer if any ungrounded number appears.

3. **What breaks first at 100,000 fans?**
   (a) Single-process OS file descriptors / TCP socket memory and Node event-loop CPU during per-socket `ws.send()` loops; (b) single-writer SQLite lock contention under simultaneous predictions/chat writes; (c) Redis single-channel pub/sub fan-out saturation and synchronous `node:sqlite` reads during mass reconnect replay storms (thundering herd). Mitigation: shard WebSocket hubs horizontally behind L4 load balancers (sticky by edge POP), replace SQLite with Postgres (+ read replicas & connection pool) + Redis Cluster/Streams for replay cache, use hierarchical fan-out (edge relay / SSE/CDN coalescing for read-only score updates), add jittered reconnect backoff, and offload replay batches to CDN-cached `/balls?since=` range chunks.
