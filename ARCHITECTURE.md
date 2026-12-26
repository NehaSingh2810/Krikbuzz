# Krikbuzz Live — Architecture

This document covers system topology, real-time replay flow, persistent data model, key engineering trade-offs, and scaling bottlenecks at 100,000+ concurrent fans.

---

## 1. System Diagram

```mermaid
flowchart LR
    subgraph Client["Mobile-First Web Client / PWA (Vercel or Single-Origin)"]
        UI["React 19 + Vite + Tailwind v4"]
        SW["Service Worker (sw.js)\nOffline shell + /api/matches cache"]
        Voice["Web Speech API\n(Voice Ask + Read Aloud)"]
        LS["localStorage\n(lastSeq + offline snapshot)"]
    end

    subgraph Edge["Optional Reverse Proxy (G1 Docker Compose)"]
        NGINX["Nginx\nWS Upgrade + 86400s timeout"]
    end

    subgraph Backend["Node.js 22 Runtime (Render / Docker)"]
        API["Express REST API\n/api/health, /auth, /matches,\n/predictions, /chat, /ask, /simulate, /push"]
        WS["Native ws Hub\n/ws?matchId=<id>&since=<seq>"]
        SIM["Ball Simulator\n(demo match, ~2.5s/ball, infinite cycle)"]
        AI["AI Service\n(Gemini / Groq / OpenAI / OpenRouter\n+ deterministic grounded fallback)"]
        PUSH["VAPID Web Push Service\n(web-push, auto-prunes 404/410)"]
    end

    subgraph Data["Persistence & Horizontal Coordination"]
        SQLITE[("SQLite (node:sqlite)\nWAL mode + busy_timeout=5000")]
        REDIS[("Redis (optional G1)\nPub/Sub + Shared Rate Limiter")]
    end

    UI <-->|HTTPS REST + Bearer JWT| NGINX
    UI <-->|WSS JSON frames| NGINX
    NGINX <--> API
    NGINX <--> WS
    UI --- SW
    UI --- Voice
    UI --- LS

    SIM -->|insertBall + updateMatchState| SQLITE
    SIM -->|immediate fan-out| WS
    SIM -.->|setImmediate async commentary & summary| AI
    SIM -.->|setImmediate async wicket alert| PUSH

    API <--> SQLITE
    WS <--> SQLITE
    API <-->|moderate / ask| AI
    API <-->|shared 5/10s rate limit| REDIS
    WS <-->|krikbuzz:events pub/sub| REDIS
```

**Deployment topologies supported**
1. **Split cloud (current live setup)**: Frontend on **Vercel** (`VITE_API_URL` pointing to Render), backend API + `/ws` + simulator on **Render** (`https://krikbuzz-5vnu.onrender.com`). CORS is enabled on Express.
2. **Single-origin container**: [Dockerfile](Dockerfile) builds `client/dist` and serves UI + API + `/ws` from one Node.js process on `$PORT`.
3. **2-instance cluster (G1)**: [docker-compose.yml](docker-compose.yml) runs `redis` (with healthcheck), `app1` (`SIMULATOR_ENABLED=true`), `app2` (`SIMULATOR_ENABLED=false`), and [nginx.conf](nginx.conf) load-balancing HTTP + WebSockets.

---

## 2. Reconnect Replay Flow (M3)

```mermaid
sequenceDiagram
    participant C as Client (lastSeq=10)
    participant H as WS Hub (/ws)
    participant D as SQLite (balls)

    C->>H: Connect ?matchId=demo&since=10
    H->>H: Set replaying=true, initialize pendingQueue
    H-->>C: snapshot (scoreboard, summaries, recentChat, leaderboard)

    alt since > currentMaxSeq (stale cursor / DB reset)
        H-->>C: sync_reset (previousSince, lastSeq=currentMaxSeq)
        H-->>C: replay_complete (replayedCount=0, reset=true)
    else normal catch-up
        H->>D: SELECT * FROM balls WHERE match_id=? AND seq > 10 ORDER BY seq ASC
        D-->>H: Balls #11, #12
        H-->>C: ball #11 (replaying: true)
        H-->>C: ball #12 (replaying: true)
        H-->>C: replay_complete (replayedCount=2, lastSeq=12)
    end

    H->>H: Drain pendingQueue (deduplicated by seq), set replaying=false
    H-->>C: ball #13 (live — triggers toast / chime / push)
```

**Guarantees**
- Live arrivals during replay are buffered in `pendingQueue` so they never overtake missed historical balls.
- `client.lastSentSeq` prevents duplicate ball delivery across replay-to-live handoff.
- Replayed balls carry `replaying: true` and the client holds `isReplayingRef` until `replay_complete`, suppressing delayed wicket/six/four sounds and notifications.
- `seq` stays strictly monotonic even when `demo` loops across cycles (`cycle` increments cleanly while `seq` keeps counting up).

---

## 3. Data Model (SQLite · `node:sqlite`, WAL Mode)

```mermaid
erDiagram
    users ||--o{ predictions : submits
    users ||--o{ chat_messages : posts
    users ||--o{ push_subscriptions : registers
    matches ||--o{ match_players : rosters
    matches ||--o{ balls : records
    matches ||--o{ predictions : tracks
    matches ||--o{ chat_messages : hosts
    matches ||--o{ innings_summaries : summarizes

    users {
        TEXT id PK
        TEXT email UK
        TEXT password_hash
        TEXT name
        TEXT role "fan | admin"
        TEXT created_at
    }
    matches {
        TEXT id PK
        TEXT title
        TEXT venue
        TEXT toss
        INTEGER overs_per_innings
        TEXT status "live | scheduled | completed"
        INTEGER current_cycle
        INTEGER current_innings
        TEXT batting_team_code
        INTEGER target
        TEXT winner
        TEXT result_text
    }
    match_players {
        TEXT id PK
        TEXT match_id FK
        TEXT team_code
        TEXT name
        TEXT role
        INTEGER batting_order
    }
    balls {
        TEXT id PK
        TEXT match_id FK
        INTEGER cycle
        INTEGER seq "UNIQUE(match_id, seq)"
        INTEGER innings
        INTEGER over
        INTEGER ball_in_over
        INTEGER legal_ball_in_over
        INTEGER is_legal "0 wide/no-ball, 1 legal"
        INTEGER runs_batter
        INTEGER runs_extras
        INTEGER runs_total
        TEXT extra_type
        INTEGER is_wicket
        TEXT wicket_type
        TEXT dismissed_batter
        TEXT batter
        TEXT non_striker
        TEXT bowler
        TEXT commentary
        TEXT commentary_source
        TEXT created_at
    }
    predictions {
        TEXT id PK
        TEXT match_id FK
        INTEGER cycle
        TEXT user_id FK
        INTEGER innings
        INTEGER over
        TEXT bucket "0-5 | 6-10 | 11+"
        INTEGER actual_runs
        TEXT actual_bucket
        INTEGER points "10 | 3 | 0"
        TEXT status "pending | scored"
        TEXT created_at
        TEXT scored_at
    }
    chat_messages {
        TEXT id PK
        TEXT match_id FK
        TEXT user_id FK
        TEXT user_name
        TEXT user_role
        TEXT text
        TEXT created_at
    }
    innings_summaries {
        TEXT id PK
        TEXT match_id FK
        INTEGER cycle
        INTEGER innings
        TEXT team_code
        TEXT summary
        TEXT highlights_json "3 highlights"
        TEXT source
        TEXT created_at
    }
    push_subscriptions {
        TEXT id PK
        TEXT user_id FK
        TEXT endpoint UK
        TEXT keys_json
        TEXT created_at
    }
```

**Key constraints & indexes**
- `balls`: `UNIQUE(match_id, seq)`, `idx_balls_match_seq(match_id, seq)` for O(log N) replay queries, `idx_balls_match_cycle_innings_over` for scoreboard & prediction scoring.
- `predictions`: `UNIQUE(match_id, cycle, user_id, innings, over)` prevents double predictions atomically at the DB layer; `idx_predictions_match_lookup` speeds up end-of-over scoring.
- `innings_summaries`: `UNIQUE(match_id, cycle, innings)` guarantees idempotent upsert.
- `chat_messages`: `idx_chat_match_time(match_id, created_at)` powers fast recent history loading.

---

## 4. Key Trade-offs

| Decision | Chosen | Alternative | Rationale / Trade-off |
| --- | --- | --- | --- |
| **Database** | Node 22 built-in `node:sqlite` (WAL) | Postgres / MongoDB | Zero external DB setup and zero native build failures on Windows; single-writer lock limits horizontal multi-host writes (documented migration path to Postgres below). |
| **WebSocket layer** | Native `ws` | Socket.IO | Matches the required raw `/ws?matchId=<id>&since=<seq>` contract with minimal framing overhead and fast pre-serialized broadcast (`50/50` clients in `11–20 ms`). No built-in fallback transports or rooms DSL, so room management and replay buffering are implemented explicitly in `wsHub.js`. |
| **Auth & hashing** | `crypto.scryptSync` + `timingSafeEqual`, HMAC-SHA256 JWT | `bcrypt` + `jsonwebtoken` | Zero extra native dependencies and full control over expiry/signature verification. |
| **AI reliability** | Instant template + async LLM commentary; deterministic DB stats + LLM + numeric verifier | Blocking LLM-only calls | Live ball feed is never blocked by LLM latency or rate limits, and Ask the Match refuses out-of-scope queries and blocks hallucinated numbers even without an API key. |
| **Moderation + rate limit order** | `peek` rate limit → moderate → `check` consume | Consume before moderate | Stops already-throttled spammers before calling an LLM, while ensuring abusive `422` rejections do not consume a fan's valid message quota. |
| **Demo looping** | Separate `cycle` column, monotonic `seq` | Truncate/reset `seq` to 1 | Allows the demo match to loop forever without breaking client `since=<seq>` reconnect cursors. |
| **Hosting** | Render (backend) + Vercel (optional frontend) | All-in-one paid VPS | Free tier friendly with native `wss://`; trade-off is ephemeral disk on Render free tier (`demo` re-seeds cleanly) and 15 min idle sleep. |

---

## 5. What Breaks First at 100,000 Fans (and Mitigation)

1. **Single-process socket memory & event-loop fan-out CPU**
   - 100k TLS/WebSocket connections exhaust OS file descriptors, RAM, and synchronous `ws.send()` loop budgets on one Node instance.
   - *Mitigation*: Shard WS gateway nodes horizontally behind L4 load balancers, use hierarchical edge fan-out (pub/sub fan-out tree or CDN-coalesced SSE for read-only scoreboards).
2. **SQLite single-writer contention**
   - Simultaneous predictions, chat messages, and live ball writes serialize behind one writer lock.
   - *Mitigation*: Move to Postgres (primary + read replicas + PgBouncer pool) and keep Redis as the hot state/leaderboard/replay cache.
3. **Reconnect replay storms ("thundering herd")**
   - After a brief blip or wicket spike, tens of thousands of fans reconnect with `?since=` simultaneously and hammer the DB.
   - *Mitigation*: Jittered exponential reconnect backoff, Redis Streams / ring buffer for the last N balls in RAM, and CDN-cached range chunks for `GET /api/matches/:id/balls?since=<seq>`.
4. **In-memory state per node**
   - Already addressed for chat rate limiting and WS fan-out via optional Redis (`REDIS_URL`). At 100k fans, migrate to Redis Cluster or NATS/Kafka partitioned by `matchId`.
