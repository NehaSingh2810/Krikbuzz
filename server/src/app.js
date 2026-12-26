import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { config as defaultConfig } from './config.js';
import { createDatabase } from './db.js';
import { createAuthMiddleware, signToken, verifyPassword } from './auth.js';
import {
  PREDICTION_BUCKETS,
  computeMatchScoreboard,
  isOverLocked,
} from './matchEngine.js';
import { createPubSub } from './pubsub.js';
import { createWsHub } from './wsHub.js';
import { createMatchSimulator } from './simulator.js';
import { createRateLimiter } from './rateLimiter.js';
import { answerMatchQuestion, getAiStatus, moderateChat } from './aiService.js';
import { createPushService } from './pushService.js';

export async function createApp(overrides = {}) {
  const cfg = { ...defaultConfig, ...overrides };
  const db = overrides.db || createDatabase(cfg.dbPath);
  const pubsub = overrides.pubsub || (await createPubSub({
    redisUrl: cfg.redisUrl,
    instanceId: cfg.instanceId,
  }));

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);
  const auth = createAuthMiddleware({
    getUserById: (id) => db.getUserById(id),
    jwtSecret: cfg.jwtSecret,
  });
  const chatRateLimiter =
    overrides.chatRateLimiter ||
    (await createRateLimiter({
      redisUrl: cfg.redisUrl,
      maxRequests: cfg.chatRateLimit?.maxMessages ?? 5,
      windowMs: cfg.chatRateLimit?.windowMs ?? 10_000,
    }));

  function formatMatchCard(match) {
    const cycle = Number(match.current_cycle || 1);
    const cycleBalls = db.getCycleBalls(match.id, cycle);
    const scoreboard = computeMatchScoreboard(cycleBalls, match);
    return {
      id: match.id,
      title: match.title,
      shortTitle: match.short_title,
      series: match.series,
      venue: match.venue,
      city: match.city,
      toss: match.toss,
      status: scoreboard.status,
      oversPerInnings: scoreboard.oversPerInnings,
      cycle,
      lastSeq: scoreboard.lastSeq,
      teamA: scoreboard.teamA,
      teamB: scoreboard.teamB,
      scoreboard,
    };
  }

  function getMatchSnapshot(matchId) {
    const match = db.getMatch(matchId);
    if (!match) return null;
    const cycle = Number(match.current_cycle || 1);
    const cycleBalls = db.getCycleBalls(matchId, cycle);
    const scoreboard = computeMatchScoreboard(cycleBalls, match);
    const summaries = db.getInningsSummaries(matchId, cycle);
    const recentChat = db.getRecentChat(matchId, 40);
    const leaderboard = db.getLeaderboard(matchId);
    return {
      match: {
        id: match.id,
        title: match.title,
        shortTitle: match.short_title,
        series: match.series,
        venue: match.venue,
        city: match.city,
        toss: match.toss,
        oversPerInnings: Number(match.overs_per_innings),
        teamA: scoreboard.teamA,
        teamB: scoreboard.teamB,
      },
      scoreboard,
      summaries,
      recentBalls: cycleBalls.slice(-30).reverse(),
      recentChat,
      leaderboard,
    };
  }

  const pushService =
    overrides.pushService ||
    createPushService({
      publicKey: cfg.vapid?.publicKey || '',
      privateKey: cfg.vapid?.privateKey || '',
      subject: cfg.vapid?.subject || 'mailto:alerts@krikbuzz.live',
      db,
    });

  const wsHub = createWsHub({ server, db, pubsub, getMatchSnapshot });
  const simulator = createMatchSimulator({
    db,
    wsHub,
    pushService,
    intervalMs: cfg.simulatorIntervalMs,
    autoStartDemo: Boolean(cfg.simulatorEnabled),
  });

  // -------------------------------------------------------------------------
  // Health & System Status
  // -------------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId: pubsub.instanceId,
      pubsub: pubsub.mode,
      uptime: Math.floor(process.uptime()),
    });
  });

  app.get('/api/system/status', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId: pubsub.instanceId,
      ws: wsHub.getStats(),
      rateLimiter: { mode: chatRateLimiter.mode },
      ai: getAiStatus(),
      simulator: {
        enabled: cfg.simulatorEnabled,
        demoRunning: simulator.isRunning('demo'),
        intervalMs: cfg.simulatorIntervalMs,
      },
      pushSubscriptions: db.countPushSubscriptions(),
      push: pushService.status(),
    });
  });

  // -------------------------------------------------------------------------
  // Auth (M1): signup, login, me (server-enforced roles: fan | admin)
  // -------------------------------------------------------------------------
  app.post('/api/auth/signup', (req, res) => {
    const { email, password, name } = req.body || {};
    if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (!password || typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters.' });
    }

    const existing = db.getUserByEmail(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    // Security: NEVER allow signup to self-assign admin role
    const user = db.createUser({ email, password, name, role: 'fan' });
    const token = signToken(user, cfg.jwtSecret, cfg.tokenTtlSeconds);
    return res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const existing = db.getUserByEmail(email);
    if (!existing || !verifyPassword(password, existing.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const user = {
      id: existing.id,
      email: existing.email,
      name: existing.name,
      role: existing.role,
    };
    const token = signToken(user, cfg.jwtSecret, cfg.tokenTtlSeconds);
    return res.json({ token, user });
  });

  app.get('/api/auth/me', auth.requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // -------------------------------------------------------------------------
  // Matches & Sequenced Live Feed (M2, M3)
  // -------------------------------------------------------------------------
  app.get('/api/matches', (_req, res) => {
    const matches = db.listMatches().map(formatMatchCard);
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const snapshot = getMatchSnapshot(req.params.id);
    if (!snapshot) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    res.json({
      ...snapshot,
      simulatorRunning: simulator.isRunning(req.params.id),
    });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    const sinceRaw = req.query.since;
    const since = sinceRaw !== undefined && sinceRaw !== '' ? Math.max(0, Math.floor(Number(sinceRaw) || 0)) : 0;
    const limitRaw = req.query.limit;
    const limit =
      limitRaw !== undefined && limitRaw !== ''
        ? Math.min(2000, Math.max(1, Math.floor(Number(limitRaw) || 500)))
        : null;
    const balls = db.getBallsSince(match.id, since, limit);
    res.json({
      matchId: match.id,
      since,
      balls,
      count: balls.length,
    });
  });

  // -------------------------------------------------------------------------
  // Predictions & Leaderboard (M4)
  // -------------------------------------------------------------------------
  app.post('/api/matches/:id/predictions', auth.requireAuth, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const { innings, over, bucket } = req.body || {};
    const inningsNum = Number(innings);
    const overNum = Number(over);
    const oversPerInnings = Number(match.overs_per_innings || 5);

    if (!Number.isInteger(inningsNum) || (inningsNum !== 1 && inningsNum !== 2)) {
      return res.status(400).json({ error: 'Invalid innings. Must be 1 or 2.' });
    }
    if (!Number.isInteger(overNum) || overNum < 1 || overNum > oversPerInnings) {
      return res.status(400).json({ error: `Invalid over. Must be an integer between 1 and ${oversPerInnings}.` });
    }
    if (!PREDICTION_BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: `Invalid bucket. Must be one of: ${PREDICTION_BUCKETS.join(', ')}.` });
    }

    const cycle = Number(match.current_cycle || 1);
    const cycleBalls = db.getCycleBalls(match.id, cycle);
    const scoreboard = computeMatchScoreboard(cycleBalls, match);

    const lockState = isOverLocked({
      scoreboard,
      targetInnings: inningsNum,
      targetOver: overNum,
    });
    if (lockState.locked) {
      return res.status(409).json({
        error: `Prediction locked: ${lockState.reason}`,
        locked: true,
      });
    }

    const existing = db.getPredictionForUserOver(match.id, cycle, req.user.id, inningsNum, overNum);
    if (existing) {
      return res.status(409).json({
        error: `You already submitted a prediction for Innings ${inningsNum}, Over ${overNum}.`,
        duplicate: true,
      });
    }

    try {
      const prediction = db.createPrediction({
        matchId: match.id,
        cycle,
        userId: req.user.id,
        innings: inningsNum,
        over: overNum,
        bucket,
      });
      return res.status(201).json({ prediction });
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        return res.status(409).json({
          error: `You already submitted a prediction for Innings ${inningsNum}, Over ${overNum}.`,
          duplicate: true,
        });
      }
      throw err;
    }
  });

  app.get('/api/matches/:id/predictions/me', auth.requireAuth, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    const cycle = Number(match.current_cycle || 1);
    const cycleBalls = db.getCycleBalls(match.id, cycle);
    const scoreboard = computeMatchScoreboard(cycleBalls, match);
    const predictions = db.getUserPredictions(match.id, cycle, req.user.id);
    res.json({
      cycle,
      predictionSlot: scoreboard.predictionSlot,
      predictions,
    });
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    const leaderboard = db.getLeaderboard(match.id);
    res.json({ matchId: match.id, leaderboard });
  });

  // -------------------------------------------------------------------------
  // Fan Chat (M5): realtime, 5 msgs / 10s rate limit, AI moderation (HTTP 422)
  // -------------------------------------------------------------------------
  app.get('/api/matches/:id/chat', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    const messages = db.getRecentChat(match.id, 60);
    res.json({ matchId: match.id, messages });
  });

  app.post('/api/matches/:id/chat', auth.requireAuth, async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const { text } = req.body || {};
    if (typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'Message text cannot be empty.' });
    }
    const cleanText = text.trim();
    if (cleanText.length > 400) {
      return res.status(400).json({ error: 'Message must be 400 characters or fewer.' });
    }

    // Rate limit pre-check: 5 accepted messages per 10 seconds per user
    const rateKey = `${req.user.id}:${match.id}`;
    const peekResult = await chatRateLimiter.peek(rateKey);
    if (!peekResult.allowed) {
      res.set('Retry-After', String(peekResult.retryAfterSeconds));
      return res.status(429).json({
        error: `Rate limit exceeded (max 5 messages per 10 seconds). Try again in ${peekResult.retryAfterSeconds}s.`,
        retryAfterSeconds: peekResult.retryAfterSeconds,
      });
    }

    // AI Moderation: block abuse with HTTP 422 (does not burn a valid message slot)
    const moderation = await moderateChat(cleanText);
    if (!moderation.allowed) {
      return res.status(422).json({
        error: moderation.reason || 'Message blocked by AI moderation.',
        reason: moderation.reason,
        category: moderation.category || 'abuse',
        flagged: true,
      });
    }

    // Consume rate-limit slot for approved message
    const limitResult = await chatRateLimiter.check(rateKey);
    if (!limitResult.allowed) {
      res.set('Retry-After', String(limitResult.retryAfterSeconds));
      return res.status(429).json({
        error: `Rate limit exceeded (max 5 messages per 10 seconds). Try again in ${limitResult.retryAfterSeconds}s.`,
        retryAfterSeconds: limitResult.retryAfterSeconds,
      });
    }

    const message = db.insertChatMessage({
      matchId: match.id,
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      text: cleanText,
    });

    await wsHub.broadcast(match.id, {
      type: 'chat',
      message,
    });

    return res.status(201).json({ message });
  });

  // -------------------------------------------------------------------------
  // Ask the Match (M6b): strictly grounded Q&A, never invents stats
  // -------------------------------------------------------------------------
  app.post('/api/matches/:id/ask', auth.optionalAuth, async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const { question } = req.body || {};
    if (typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({ error: 'Please provide a question.' });
    }
    if (question.trim().length > 500) {
      return res.status(400).json({ error: 'Question must be 500 characters or fewer.' });
    }

    const cycle = Number(match.current_cycle || 1);
    const cycleBalls = db.getCycleBalls(match.id, cycle);
    const scoreboard = computeMatchScoreboard(cycleBalls, match);
    const summaries = db.getInningsSummaries(match.id, cycle);

    const result = await answerMatchQuestion(question.trim(), scoreboard, match, summaries);
    return res.json(result);
  });

  // -------------------------------------------------------------------------
  // Admin Simulation Control (M1, required contract)
  // -------------------------------------------------------------------------
  app.post('/api/matches/:id/simulate', auth.requireAdmin, async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const body = req.body || {};
    const action = body.action || 'ball';

    if (action === 'start') {
      simulator.start(match.id);
      return res.json({ status: 'started', matchId: match.id, simulatorRunning: true });
    }
    if (action === 'pause' || action === 'stop') {
      simulator.stop(match.id);
      return res.json({ status: 'paused', matchId: match.id, simulatorRunning: false });
    }
    if (action === 'reset') {
      const scoreboard = simulator.startNewCycle(match.id);
      return res.json({ status: 'reset', matchId: match.id, scoreboard, simulatorRunning: simulator.isRunning(match.id) });
    }
    if (action === 'complete_over') {
      const results = [];
      let safety = 0;
      let startOver = null;
      while (safety++ < 15) {
        const out = await simulator.simulateBall(match.id, { forcedEvent: body.event ?? 'run' });
        results.push(out.ball);
        if (startOver === null) startOver = out.ball.over;
        if (out.ball.isLegal && out.ball.legalBallInOver === 6) break;
        if (out.matchEvent) break;
      }
      const last = results[results.length - 1];
      const latestMatch = db.getMatch(match.id);
      const scoreboard = computeMatchScoreboard(
        db.getCycleBalls(match.id, Number(latestMatch.current_cycle || 1)),
        latestMatch
      );
      return res.json({
        simulated: results.length,
        balls: results,
        ball: last,
        scoreboard,
        simulatorRunning: simulator.isRunning(match.id),
      });
    }

    const count = Math.min(36, Math.max(1, Math.floor(Number(body.count) || 1)));
    const forcedEvent = body.event ?? null;
    const simulated = [];
    let lastResult = null;
    for (let i = 0; i < count; i++) {
      lastResult = await simulator.simulateBall(match.id, { forcedEvent, loopImmediately: Boolean(body.loopImmediately) });
      simulated.push(lastResult.ball);
    }

    return res.json({
      simulated: simulated.length,
      ball: lastResult?.ball || null,
      balls: simulated,
      scoreboard: lastResult?.scoreboard || null,
      scored: lastResult?.scored || null,
      matchEvent: lastResult?.matchEvent || null,
      simulatorRunning: simulator.isRunning(match.id),
    });
  });

  // -------------------------------------------------------------------------
  // Bonus: Push notification subscriptions for wickets (VAPID Web Push)
  // -------------------------------------------------------------------------
  app.get('/api/push/public-key', (_req, res) => {
    res.json({
      publicKey: pushService.getPublicKey(),
      vapidEnabled: true,
      persistent: pushService.isPersistent(),
    });
  });

  app.post('/api/push/subscribe', auth.optionalAuth, (req, res) => {
    const { endpoint, keys } = req.body || {};
    if (!endpoint || typeof endpoint !== 'string') {
      return res.status(400).json({ error: 'Valid push subscription endpoint is required.' });
    }
    const saved = db.savePushSubscription({
      userId: req.user?.id || null,
      endpoint,
      keys: keys || {},
    });
    return res.status(201).json({ subscribed: true, id: saved.id });
  });

  // -------------------------------------------------------------------------
  // Static SPA serving (single-origin production mode)
  // -------------------------------------------------------------------------
  const clientDist = cfg.clientDistPath;
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist, { index: 'index.html' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        status: 'ok',
        service: 'Krikbuzz Live API',
        health: '/api/health',
        matches: '/api/matches',
        ws: '/ws?matchId=demo',
      });
    });
  }

  // Error handler
  app.use((err, _req, res, _next) => {
    console.error('[api] Unhandled error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  async function start() {
    return new Promise((resolve) => {
      server.listen(cfg.port, cfg.host, () => {
        resolve(server.address());
      });
    });
  }

  async function close() {
    simulator.stopAll();
    await wsHub.close();
    await chatRateLimiter.close?.();
    await pubsub.close();
    await new Promise((resolve) => server.close(() => resolve()));
    if (!overrides.db) db.close();
  }

  return { app, server, db, wsHub, simulator, pubsub, chatRateLimiter, start, close };
}
