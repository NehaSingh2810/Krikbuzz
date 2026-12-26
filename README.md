# Krikbuzz Live 🏏

A real-time, mobile-first cricket match centre with AI commentary, grounded match Q&A, over-by-over predictions, live leaderboard, AI-moderated fan chat, resilient WebSocket replay, offline PWA scorecard, closed-tab VAPID wicket push alerts, and voice "Ask the Match".

- **Repository**: https://github.com/NehaSingh2810/Krikbuzz
- **Live Backend API**: https://krikbuzz-5vnu.onrender.com (`/api/health` → `{"status":"ok"}`, `wss://krikbuzz-5vnu.onrender.com/ws?matchId=demo`)
- **Live Frontend**: Set `VITE_API_URL=https://krikbuzz-5vnu.onrender.com` in your Vercel project and redeploy (or run single-origin via Docker/Render Blueprint using [render.yaml](render.yaml)).
- **Architecture**: See [ARCHITECTURE.md](ARCHITECTURE.md) for system diagrams, WS replay flow, ER/data model, trade-offs, and 100k-fan scaling analysis.

---

## Setup

Requires **Node.js 22+**.

```bash
# 1. Install server & client dependencies
npm run install:all

# 2. Configure environment (optional — sensible defaults work out of the box)
cp .env.example .env

# 3. Build the React PWA frontend
npm run build

# 4. Start the server (serves UI + REST API + /ws on http://localhost:3001)
npm start
```

For development (hot reload):
```bash
npm run dev:server   # API + WebSocket on http://localhost:3001
npm run dev:client   # Vite dev server on http://localhost:5173 (proxies /api and /ws)
```

For 2-instance Redis pub/sub scaling (**G1**):
```bash
docker compose up --build
```
Starts Redis (with healthcheck), `app1` (running the simulator), `app2` (subscribed via Redis pub/sub & sharing the Redis chat rate limiter), and Nginx load balancing HTTP + WebSockets on `http://localhost:3001`.

---

## `.env.example`

All variables are documented in [.env.example](.env.example). No real secrets are committed.

| Group | Variables | Purpose |
| --- | --- | --- |
| Server | `PORT`, `HOST`, `NODE_ENV`, `INSTANCE_ID` | HTTP/WS port binding and cluster node identity |
| Auth | `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Bearer JWT signing & seeded admin account |
| Database | `DB_PATH` | SQLite database file path (`node:sqlite`, WAL mode) |
| Simulator | `SIMULATOR_ENABLED`, `SIMULATOR_INTERVAL_MS`, `DEMO_OVERS_PER_INNINGS` | Always-live `demo` match (default `2500 ms`/ball, loops forever) |
| Scaling (G1) | `REDIS_URL` | Optional Redis pub/sub & shared chat rate limiter |
| AI (M6) | `AI_PROVIDER`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `AI_TIMEOUT_MS` | Optional LLM provider (auto-detected; falls back to grounded DB mode if unset) |
| Web Push (Bonus) | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional persistent closed-tab wicket push keys (`npx web-push generate-vapid-keys`) |
| Frontend (split deploy) | `VITE_API_URL`, `VITE_WS_URL` | Set on Vercel when frontend and backend are hosted separately |

---

## Test Logins

| Role | Email | Password | Capabilities |
| --- | --- | --- | --- |
| **Admin** *(seeded)* | `admin@krikbuzz.live` | `Admin@1234` *(overridable via `ADMIN_PASSWORD`)* | Full access + `POST /api/matches/:id/simulate` & Admin Match Controls UI |
| **Fan** *(signup)* | Create any account via UI or `POST /api/auth/signup` | Any 6+ chars | Predictions, leaderboard, fan chat, Ask the Match (server always forces `role: "fan"`) |

---

## Feature Status

### Mandatory (M1–M7)
| ID | Requirement | Status | Implementation |
| --- | --- | --- | --- |
| **M1** | Auth & server-enforced roles (`fan`, `admin`) | Done | `scrypt` + `timingSafeEqual`, HMAC-SHA256 Bearer JWT, signup forces `fan`, `/simulate` enforces `401`/`403`/`200` |
| **M2** | Live sequenced feed & exact scoreboard | Done | Monotonic `seq` across infinite `cycle` loops; runs, wickets, **legal balls only** overs, run rate, extras, FOW |
| **M3** | Realtime WS (`< 1 s` for 50 clients) & reconnect replay | Done | `50/50` clients delivered in **`11–20 ms`**; `?since=<seq>` replays missed balls (`replaying: true`) before live ones, dedupes by `seq`, handles stale `since > maxSeq` with `sync_reset` |
| **M4** | Predictions (`0-5`, `6-10`, `11+`), lock, scoring, leaderboard | Done | Locked on first ball (`409`), `UNIQUE` one per fan per over (`409`), scored on over end (`10` exact / `3` adjacent / `0` opposite), live WS leaderboard |
| **M5** | Fan chat (realtime, 5/10s limit, AI moderation `422`) | Done | Realtime WS, `5 msgs / 10s` sliding-window (`429` + `Retry-After`) in memory or shared Redis sorted set, EN + Hinglish abuse blocked (`422` without burning slot) |
| **M6a** | Non-blocking 1-line ball commentary | Done | Instant line broadcast first; async `setImmediate` LLM upgrade pushed via `type: "commentary"` |
| **M6b** | Grounded "Ask the match" + refusals | Done | DB-computed facts, out-of-scope refusals, post-generation numeric verifier with deterministic fallback |
| **M7** | Responsive mobile UI, states, a11y | Done | Mobile-first Stadium Broadcast dark UI (390 px + desktop desk), loading/empty/error states, ARIA tabs/dialogs/live regions, Escape-key close |

### Good to Have (G1–G2)
| ID | Requirement | Status | Notes |
| --- | --- | --- | --- |
| **G1** | Scale WS hub across 2 instances with Redis pub/sub | Done | Dual-mode pub/sub + shared Redis rate limiter + [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml) (healthcheck), [nginx.conf](nginx.conf); verified via mock Redis tests |
| **G2** | AI innings summary with 3 highlights | Done | Generated asynchronously on innings 1 & 2 end, persisted and broadcast via WS (`2×3` highlights verified) |

### Bonus (+30)
| Feature | Status | Notes |
| --- | --- | --- |
| Wicket push notifications | Done | VAPID `web-push` (`GET /api/push/public-key`, `POST /api/push/subscribe`, auto-prunes `404`/`410`) + in-tab `Notification` API + optional Web Audio chime |
| Offline PWA scorecard | Done | `manifest.webmanifest`, `sw.js` Service Worker caching app shell & `/api/matches/*`, `localStorage` offline snapshot + offline banner |
| Voice "Ask the match" | Done | Web Speech API (`SpeechRecognition`) mic input + optional `speechSynthesis` read-aloud toggle |

---

## Required Endpoints (Kept Exact)

| Method | Endpoint | Auth | Response |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | Public | `201 { "token", "user" }` (`role` always `fan`) |
| `POST` | `/api/auth/login` | Public | `200 { "token", "user" }` |
| `GET` | `/api/matches` | Public | `{ "matches": [...] }` |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `{ "balls": [...] }` (ascending, strictly `seq > since`) |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | JSON messages with `"type": "ball"` and increasing integer `"seq"` |
| `POST` | `/api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/leaderboard` | Public | `{ "leaderboard": [...] }` |
| `POST` | `/api/matches/:id/chat` | Bearer | `201` ok · `422` moderated · `429` rate limited (`5/10s`) |
| `POST` | `/api/matches/:id/ask` | Optional | `{ "answer", "grounded", "refused", "sources" }` |
| `POST` | `/api/matches/:id/simulate` | Admin | `401` unauthenticated · `403` `fan` · `200` simulated |

Additional helper endpoints: `GET /api/auth/me`, `GET /api/matches/:id`, `GET /api/matches/:id/predictions/me`, `GET /api/matches/:id/chat`, `GET /api/system/status`, `GET /api/push/public-key`, `POST /api/push/subscribe`.

---

## Testing & Verification

```bash
npm run build --prefix client   # TypeScript + Vite production build (0 errors)
npm test --prefix server        # 17/17 unit, contract, G1 pub/sub + rate limiter, G2 summary, VAPID push tests
npm run test:verify             # 14/14 end-to-end checks incl. loop cycle 1->2 & 50-client WS fan-out
npm run test:load               # Standalone 50-client load probe (set BASE_URL & WS_URL for remote hosts)
```

Latest verified results (commit `6d1415a`):
- Client build: **PASS** (`0` errors, JS `91.93 kB` gzip)
- Backend unit/contract suite: **17/17 passed, 0 failed**
- End-to-end verification: **14/14 passed, 0 failed** (`50/50` WS clients delivered in **`11–20 ms`**)

---

## AI Usage Log

This project used **AI coding assistance (Antigravity / Gemini)** during development, with all code reviewed, tested, and verified locally and against GitHub:

| Area | How AI Was Used | Human Verification / Guardrails |
| --- | --- | --- |
| Scaffolding & Full-Stack Implementation | Generated initial project structure (`server/` Express + `ws` + `node:sqlite`, `client/` React 19 + Vite + Tailwind v4), Docker Compose, Nginx config, and `render.yaml` | Verified via `npm run build`, `npm test` (17/17), `npm run test:verify` (14/14), and live Render `/api/health` + `/api/matches` probes |
| Bug Fixing & Hardening | Caught and fixed chat rate-limit slot consumption on `422` moderation blocks, `replaying: true` alert suppression, stale `since > maxSeq` `sync_reset` recovery, `web-push` ESM import fix, and split Vercel/Render `VITE_API_URL` config | Added regression tests in `contract.test.js`, `pubsub.test.js`, and `push.test.js` |
| Runtime AI Features (in-app) | Built `server/src/aiService.js` supporting Gemini / Groq / OpenAI / OpenRouter with strict JSON-only prompts | Enforced deterministic DB stats computation, out-of-scope refusals, post-generation numeric verifier, and local grounded fallback when no API key is configured |
| Documentation & Repo Hygiene | Drafted `README.md` and `ARCHITECTURE.md` (Mermaid diagrams, data model, trade-offs) | Scanned git files & commit history to confirm zero secrets or `.env`/`.db` files committed |

---

## Pre-Submission Checklist
- [x] Required endpoints and WebSocket contract kept exact
- [x] No secrets, API keys, or `.env` files in repo or git history
- [x] `README.md` includes setup, `.env.example`, test logins, feature status, and AI usage log
- [x] `ARCHITECTURE.md` includes system/replay diagrams, ER data model, trade-offs, and 100k scaling plan
- [ ] Confirm GitHub repo visibility is **Public** and creation date is after brief unlock
- [ ] Confirm live frontend link (with `VITE_API_URL=https://krikbuzz-5vnu.onrender.com`) opens cleanly in an **incognito window**
