import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './auth.js';
import { config } from './config.js';

export function createDatabase(dbPath = config.dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  initSchema(db);
  seedInitialData(db);

  const stmts = {
    getUserByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    getUserById: db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?'),
    insertUser: db.prepare(
      'INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ),

    listMatches: db.prepare('SELECT * FROM matches ORDER BY CASE WHEN id = \'demo\' THEN 0 ELSE 1 END, created_at ASC'),
    getMatch: db.prepare('SELECT * FROM matches WHERE id = ?'),
    updateMatch: db.prepare(`
      UPDATE matches
      SET status = ?, current_cycle = ?, current_innings = ?, batting_team_code = ?,
          target = ?, winner = ?, result_text = ?, updated_at = ?
      WHERE id = ?
    `),

    getPlayersByTeam: db.prepare(
      'SELECT * FROM match_players WHERE match_id = ? AND team_code = ? ORDER BY batting_order ASC'
    ),

    getMaxSeq: db.prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?'),
    insertBall: db.prepare(`
      INSERT INTO balls (
        id, match_id, cycle, seq, innings, over, ball_in_over, legal_ball_in_over, is_legal,
        runs_batter, runs_extras, runs_total, extra_type, is_wicket, wicket_type,
        dismissed_batter, batter, non_striker, bowler, batting_team, bowling_team,
        commentary, commentary_source, shot_type, event_tag, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateBallCommentary: db.prepare(
      'UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?'
    ),
    getBallsSince: db.prepare(
      'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC'
    ),
    getBallsSinceLimited: db.prepare(
      'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?'
    ),
    getCycleBalls: db.prepare(
      'SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC'
    ),
    getOverBalls: db.prepare(
      'SELECT * FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over = ? ORDER BY seq ASC'
    ),
    getBallBySeq: db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?'),

    insertPrediction: db.prepare(`
      INSERT INTO predictions (
        id, match_id, cycle, user_id, innings, over, bucket, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `),
    getPredictionForUserOver: db.prepare(`
      SELECT * FROM predictions
      WHERE match_id = ? AND cycle = ? AND user_id = ? AND innings = ? AND over = ?
    `),
    getPendingPredictionsForOver: db.prepare(`
      SELECT * FROM predictions
      WHERE match_id = ? AND cycle = ? AND innings = ? AND over = ? AND status = 'pending'
    `),
    scorePredictionRow: db.prepare(`
      UPDATE predictions
      SET actual_runs = ?, actual_bucket = ?, points = ?, status = 'scored', scored_at = ?
      WHERE id = ?
    `),
    getUserPredictions: db.prepare(`
      SELECT * FROM predictions
      WHERE match_id = ? AND cycle = ? AND user_id = ?
      ORDER BY innings ASC, over ASC
    `),
    getLeaderboard: db.prepare(`
      SELECT
        u.id AS user_id,
        u.name AS name,
        COALESCE(SUM(CASE WHEN p.status = 'scored' THEN p.points ELSE 0 END), 0) AS points,
        COALESCE(SUM(CASE WHEN p.status = 'scored' AND p.points = 10 THEN 1 ELSE 0 END), 0) AS exact_hits,
        COALESCE(SUM(CASE WHEN p.status = 'scored' AND p.points = 3 THEN 1 ELSE 0 END), 0) AS adjacent_hits,
        COALESCE(SUM(CASE WHEN p.status = 'scored' THEN 1 ELSE 0 END), 0) AS total_scored,
        COUNT(p.id) AS total_predictions
      FROM predictions p
      INNER JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ?
      GROUP BY u.id, u.name
      ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, u.name ASC
    `),

    insertChat: db.prepare(`
      INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `),
    getRecentChat: db.prepare(`
      SELECT * FROM (
        SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?
      ) sub ORDER BY created_at ASC
    `),

    upsertInningsSummary: db.prepare(`
      INSERT INTO innings_summaries (
        id, match_id, cycle, innings, team_code, summary, highlights_json, source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(match_id, cycle, innings) DO UPDATE SET
        summary = excluded.summary,
        highlights_json = excluded.highlights_json,
        source = excluded.source
    `),
    getInningsSummaries: db.prepare(`
      SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC
    `),

    upsertPushSub: db.prepare(`
      INSERT INTO push_subscriptions (id, user_id, endpoint, keys_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET
        user_id = excluded.user_id,
        keys_json = excluded.keys_json
    `),
    countPushSubs: db.prepare('SELECT COUNT(*) AS count FROM push_subscriptions'),
    listPushSubs: db.prepare('SELECT id, user_id, endpoint, keys_json, created_at FROM push_subscriptions'),
    deletePushSub: db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?'),
  };

  return {
    raw: db,
    close() {
      db.close();
    },

    // Users
    createUser({ email, password, name, role = 'fan' }) {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const normalizedEmail = String(email).trim().toLowerCase();
      const cleanName = String(name).trim();
      stmts.insertUser.run(id, normalizedEmail, hashPassword(password), cleanName, role, now);
      return { id, email: normalizedEmail, name: cleanName, role, created_at: now };
    },
    getUserByEmail(email) {
      return stmts.getUserByEmail.get(String(email).trim().toLowerCase()) || null;
    },
    getUserById(id) {
      return stmts.getUserById.get(id) || null;
    },

    // Matches
    listMatches() {
      return stmts.listMatches.all();
    },
    getMatch(id) {
      return stmts.getMatch.get(id) || null;
    },
    updateMatchState(matchId, state) {
      const now = new Date().toISOString();
      stmts.updateMatch.run(
        state.status,
        state.currentCycle,
        state.currentInnings,
        state.battingTeamCode,
        state.target ?? null,
        state.winner ?? null,
        state.resultText ?? null,
        now,
        matchId
      );
    },
    getPlayersByTeam(matchId, teamCode) {
      return stmts.getPlayersByTeam.all(matchId, teamCode);
    },

    // Balls
    getNextSeq(matchId) {
      const row = stmts.getMaxSeq.get(matchId);
      return Number(row?.max_seq || 0) + 1;
    },
    insertBall(ball) {
      const id = ball.id || crypto.randomUUID();
      const createdAt = ball.createdAt || new Date().toISOString();
      stmts.insertBall.run(
        id,
        ball.matchId,
        ball.cycle,
        ball.seq,
        ball.innings,
        ball.over,
        ball.ballInOver,
        ball.legalBallInOver,
        ball.isLegal ? 1 : 0,
        ball.runsBatter,
        ball.runsExtras,
        ball.runsTotal,
        ball.extraType ?? null,
        ball.isWicket ? 1 : 0,
        ball.wicketType ?? null,
        ball.dismissedBatter ?? null,
        ball.batter,
        ball.nonStriker,
        ball.bowler,
        ball.battingTeam,
        ball.bowlingTeam,
        ball.commentary || '',
        ball.commentarySource || 'local',
        ball.shotType ?? null,
        ball.eventTag ?? null,
        createdAt
      );
      return {
        ...ball,
        id,
        createdAt,
      };
    },
    updateBallCommentary(matchId, seq, commentary, source) {
      stmts.updateBallCommentary.run(commentary, source, matchId, seq);
    },
    getBallsSince(matchId, sinceSeq = 0, limit = null) {
      const since = Number.isFinite(Number(sinceSeq)) ? Math.floor(Number(sinceSeq)) : 0;
      const rows = limit
        ? stmts.getBallsSinceLimited.all(matchId, since, limit)
        : stmts.getBallsSince.all(matchId, since);
      return rows.map(serializeBallRow);
    },
    getCycleBalls(matchId, cycle) {
      return stmts.getCycleBalls.all(matchId, cycle).map(serializeBallRow);
    },
    getOverBalls(matchId, cycle, innings, over) {
      return stmts.getOverBalls.all(matchId, cycle, innings, over).map(serializeBallRow);
    },
    getBallBySeq(matchId, seq) {
      const row = stmts.getBallBySeq.get(matchId, seq);
      return row ? serializeBallRow(row) : null;
    },

    // Predictions
    createPrediction({ matchId, cycle, userId, innings, over, bucket }) {
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      stmts.insertPrediction.run(id, matchId, cycle, userId, innings, over, bucket, createdAt);
      return {
        id,
        matchId,
        cycle,
        userId,
        innings,
        over,
        bucket,
        status: 'pending',
        points: null,
        actualRuns: null,
        actualBucket: null,
        createdAt,
      };
    },
    getPredictionForUserOver(matchId, cycle, userId, innings, over) {
      return stmts.getPredictionForUserOver.get(matchId, cycle, userId, innings, over) || null;
    },
    getPendingPredictionsForOver(matchId, cycle, innings, over) {
      return stmts.getPendingPredictionsForOver.all(matchId, cycle, innings, over);
    },
    scorePredictionRow(id, { actualRuns, actualBucket, points }) {
      stmts.scorePredictionRow.run(actualRuns, actualBucket, points, new Date().toISOString(), id);
    },
    getUserPredictions(matchId, cycle, userId) {
      return stmts.getUserPredictions.all(matchId, cycle, userId).map((p) => ({
        id: p.id,
        matchId: p.match_id,
        cycle: p.cycle,
        innings: p.innings,
        over: p.over,
        bucket: p.bucket,
        actualRuns: p.actual_runs,
        actualBucket: p.actual_bucket,
        points: p.points,
        status: p.status,
        createdAt: p.created_at,
        scoredAt: p.scored_at,
      }));
    },
    getLeaderboard(matchId) {
      return stmts.getLeaderboard.all(matchId).map((row, idx) => ({
        rank: idx + 1,
        userId: row.user_id,
        name: row.name,
        points: Number(row.points || 0),
        exactHits: Number(row.exact_hits || 0),
        adjacentHits: Number(row.adjacent_hits || 0),
        totalScored: Number(row.total_scored || 0),
        totalPredictions: Number(row.total_predictions || 0),
      }));
    },

    // Chat
    insertChatMessage({ matchId, userId, userName, userRole, text }) {
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      stmts.insertChat.run(id, matchId, userId, userName, userRole, text, createdAt);
      return { id, matchId, userId, userName, userRole, text, createdAt };
    },
    getRecentChat(matchId, limit = 50) {
      return stmts.getRecentChat.all(matchId, limit).map((row) => ({
        id: row.id,
        matchId: row.match_id,
        userId: row.user_id,
        userName: row.user_name,
        userRole: row.user_role,
        text: row.text,
        createdAt: row.created_at,
      }));
    },

    // Innings summaries
    saveInningsSummary({ matchId, cycle, innings, teamCode, summary, highlights, source }) {
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      stmts.upsertInningsSummary.run(
        id,
        matchId,
        cycle,
        innings,
        teamCode,
        summary,
        JSON.stringify(highlights || []),
        source || 'local',
        createdAt
      );
      return {
        id,
        matchId,
        cycle,
        innings,
        teamCode,
        summary,
        highlights: highlights || [],
        source: source || 'local',
        createdAt,
      };
    },
    getInningsSummaries(matchId, cycle) {
      return stmts.getInningsSummaries.all(matchId, cycle).map((row) => ({
        id: row.id,
        matchId: row.match_id,
        cycle: row.cycle,
        innings: row.innings,
        teamCode: row.team_code,
        summary: row.summary,
        highlights: safeParseJson(row.highlights_json, []),
        source: row.source,
        createdAt: row.created_at,
      }));
    },

    // Push subscriptions
    savePushSubscription({ userId, endpoint, keys }) {
      const id = crypto.randomUUID();
      stmts.upsertPushSub.run(id, userId || null, endpoint, JSON.stringify(keys || {}), new Date().toISOString());
      return { id, endpoint };
    },
    countPushSubscriptions() {
      return Number(stmts.countPushSubs.get()?.count || 0);
    },
    listPushSubscriptions() {
      return stmts.listPushSubs.all().map((row) => ({
        id: row.id,
        userId: row.user_id,
        endpoint: row.endpoint,
        keys: safeParseJson(row.keys_json, {}),
        createdAt: row.created_at,
      }));
    },
    deletePushSubscription(endpoint) {
      stmts.deletePushSub.run(endpoint);
    },
  };
}

export function serializeBallRow(row) {
  return {
    type: 'ball',
    id: row.id,
    matchId: row.match_id,
    cycle: Number(row.cycle),
    seq: Number(row.seq),
    innings: Number(row.innings),
    over: Number(row.over),
    ballInOver: Number(row.ball_in_over),
    legalBallInOver: Number(row.legal_ball_in_over),
    overDisplay: `${Math.max(0, Number(row.over) - 1)}.${Number(row.legal_ball_in_over)}`,
    isLegal: Boolean(row.is_legal),
    runsBatter: Number(row.runs_batter),
    runsExtras: Number(row.runs_extras),
    runsTotal: Number(row.runs_total),
    extraType: row.extra_type || null,
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type || null,
    dismissedBatter: row.dismissed_batter || null,
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    commentary: row.commentary || '',
    commentarySource: row.commentary_source || 'local',
    shotType: row.shot_type || null,
    eventTag: row.event_tag || null,
    createdAt: row.created_at,
  };
}

function safeParseJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('fan', 'admin')) DEFAULT 'fan',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      short_title TEXT NOT NULL,
      series TEXT NOT NULL,
      venue TEXT NOT NULL,
      city TEXT NOT NULL,
      toss TEXT NOT NULL,
      team_a_code TEXT NOT NULL,
      team_a_name TEXT NOT NULL,
      team_a_color TEXT NOT NULL,
      team_b_code TEXT NOT NULL,
      team_b_name TEXT NOT NULL,
      team_b_color TEXT NOT NULL,
      overs_per_innings INTEGER NOT NULL DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'live',
      current_cycle INTEGER NOT NULL DEFAULT 1,
      current_innings INTEGER NOT NULL DEFAULT 1,
      batting_team_code TEXT NOT NULL,
      target INTEGER,
      winner TEXT,
      result_text TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS match_players (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      team_code TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      batting_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL DEFAULT 1,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      legal_ball_in_over INTEGER NOT NULL,
      is_legal INTEGER NOT NULL DEFAULT 1,
      runs_batter INTEGER NOT NULL DEFAULT 0,
      runs_extras INTEGER NOT NULL DEFAULT 0,
      runs_total INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      dismissed_batter TEXT,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      batting_team TEXT NOT NULL,
      bowling_team TEXT NOT NULL,
      commentary TEXT NOT NULL DEFAULT '',
      commentary_source TEXT NOT NULL DEFAULT 'local',
      shot_type TEXT,
      event_tag TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings_over ON balls(match_id, cycle, innings, over);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL DEFAULT 1,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      innings INTEGER NOT NULL,
      over INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
      actual_runs INTEGER,
      actual_bucket TEXT,
      points INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      scored_at TEXT,
      UNIQUE(match_id, cycle, user_id, innings, over)
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_match_lookup ON predictions(match_id, cycle, innings, over, status);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL DEFAULT 'fan',
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_time ON chat_messages(match_id, created_at);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL,
      team_code TEXT NOT NULL,
      summary TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'local',
      created_at TEXT NOT NULL,
      UNIQUE(match_id, cycle, innings)
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      endpoint TEXT NOT NULL UNIQUE,
      keys_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

function seedInitialData(db) {
  const now = new Date().toISOString();

  // Seed admin user
  const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(config.adminEmail);
  if (!existingAdmin) {
    db.prepare(
      'INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      crypto.randomUUID(),
      config.adminEmail,
      hashPassword(config.adminPassword),
      config.adminName,
      'admin',
      now
    );
  }

  // Seed always-live demo match: India vs Australia (5-over T20 thriller)
  const existingDemo = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
  if (!existingDemo) {
    db.prepare(`
      INSERT INTO matches (
        id, title, short_title, series, venue, city, toss,
        team_a_code, team_a_name, team_a_color,
        team_b_code, team_b_name, team_b_color,
        overs_per_innings, status, current_cycle, current_innings, batting_team_code,
        target, winner, result_text, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'demo',
      'India vs Australia · Live T5 Thriller',
      'IND vs AUS',
      'Krikbuzz Super Series · Live Demo',
      'Wankhede Stadium',
      'Mumbai',
      'India won the toss and elected to bat first',
      'IND',
      'India',
      '#2563EB',
      'AUS',
      'Australia',
      '#EAB308',
      config.demoOversPerInnings,
      'live',
      1,
      1,
      'IND',
      null,
      null,
      null,
      now,
      now
    );

    const insertPlayer = db.prepare(
      'INSERT INTO match_players (id, match_id, team_code, name, role, batting_order) VALUES (?, ?, ?, ?, ?, ?)'
    );

    const indSquad = [
      ['Rohit Sharma', 'batter'],
      ['Yashasvi Jaiswal', 'batter'],
      ['Virat Kohli', 'batter'],
      ['Suryakumar Yadav', 'batter'],
      ['Hardik Pandya', 'all-rounder'],
      ['Rishabh Pant', 'keeper'],
      ['Ravindra Jadeja', 'all-rounder'],
      ['Axar Patel', 'all-rounder'],
      ['Jasprit Bumrah', 'bowler'],
      ['Arshdeep Singh', 'bowler'],
      ['Kuldeep Yadav', 'bowler'],
    ];

    const ausSquad = [
      ['Travis Head', 'batter'],
      ['Mitchell Marsh', 'all-rounder'],
      ['David Warner', 'batter'],
      ['Glenn Maxwell', 'all-rounder'],
      ['Marcus Stoinis', 'all-rounder'],
      ['Josh Inglis', 'keeper'],
      ['Tim David', 'batter'],
      ['Pat Cummins', 'bowler'],
      ['Mitchell Starc', 'bowler'],
      ['Adam Zampa', 'bowler'],
      ['Josh Hazlewood', 'bowler'],
    ];

    indSquad.forEach(([name, role], i) => insertPlayer.run(crypto.randomUUID(), 'demo', 'IND', name, role, i + 1));
    ausSquad.forEach(([name, role], i) => insertPlayer.run(crypto.randomUUID(), 'demo', 'AUS', name, role, i + 1));
  }

  // Secondary showcase match (admin-driven)
  const existingClasico = db.prepare('SELECT id FROM matches WHERE id = ?').get('mi-csk');
  if (!existingClasico) {
    db.prepare(`
      INSERT INTO matches (
        id, title, short_title, series, venue, city, toss,
        team_a_code, team_a_name, team_a_color,
        team_b_code, team_b_name, team_b_color,
        overs_per_innings, status, current_cycle, current_innings, batting_team_code,
        target, winner, result_text, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'mi-csk',
      'Mumbai Indians vs Chennai Super Kings',
      'MI vs CSK',
      'Premier T20 Showcase · Admin Sim',
      'M. A. Chidambaram Stadium',
      'Chennai',
      'Mumbai Indians won the toss and chose to bat',
      'MI',
      'Mumbai Indians',
      '#0EA5E9',
      'CSK',
      'Chennai Super Kings',
      '#FACC15',
      config.demoOversPerInnings,
      'scheduled',
      1,
      1,
      'MI',
      null,
      null,
      null,
      now,
      now
    );

    const insertPlayer = db.prepare(
      'INSERT INTO match_players (id, match_id, team_code, name, role, batting_order) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const miSquad = [
      ['Rohit Sharma', 'batter'],
      ['Ishan Kishan', 'keeper'],
      ['Suryakumar Yadav', 'batter'],
      ['Tilak Varma', 'batter'],
      ['Hardik Pandya', 'all-rounder'],
      ['Tim David', 'batter'],
      ['Jasprit Bumrah', 'bowler'],
      ['Piyush Chawla', 'bowler'],
      ['Gerald Coetzee', 'bowler'],
      ['Akash Madhwal', 'bowler'],
      ['Nehal Wadhera', 'batter'],
    ];
    const cskSquad = [
      ['Ruturaj Gaikwad', 'batter'],
      ['Rachin Ravindra', 'all-rounder'],
      ['Ajinkya Rahane', 'batter'],
      ['Shivam Dube', 'all-rounder'],
      ['Daryl Mitchell', 'all-rounder'],
      ['Ravindra Jadeja', 'all-rounder'],
      ['MS Dhoni', 'keeper'],
      ['Shardul Thakur', 'bowler'],
      ['Deepak Chahar', 'bowler'],
      ['Matheesha Pathirana', 'bowler'],
      ['Maheesh Theekshana', 'bowler'],
    ];
    miSquad.forEach(([name, role], i) => insertPlayer.run(crypto.randomUUID(), 'mi-csk', 'MI', name, role, i + 1));
    cskSquad.forEach(([name, role], i) => insertPlayer.run(crypto.randomUUID(), 'mi-csk', 'CSK', name, role, i + 1));
  }
}
