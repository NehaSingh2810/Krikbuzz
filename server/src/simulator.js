import {
  bucketForRuns,
  computeMatchScoreboard,
  scorePrediction,
} from './matchEngine.js';
import {
  generateAICommentary,
  generateInningsSummary,
  generateInstantCommentary,
} from './aiService.js';

const SHOT_TYPES = [
  'cover drive',
  'pull shot',
  'flick off the pads',
  'lofted straight drive',
  'cut shot',
  'sweep',
  'yorker defense',
  'slogged over mid-wicket',
  'reverse sweep',
  'upper cut',
];

const WICKET_TYPES = ['caught', 'caught', 'bowled', 'lbw', 'run out'];

function weightedPick(items) {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let r = Math.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}

function generateDeliveryOutcome(forcedEvent = null) {
  if (forcedEvent === 'wicket' || forcedEvent === 'W') {
    return {
      runsBatter: 0,
      runsExtras: 0,
      extraType: null,
      isLegal: true,
      isWicket: true,
      wicketType: WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)],
      eventTag: 'wicket',
      shotType: null,
    };
  }
  if (forcedEvent === 'six' || forcedEvent === '6') {
    return {
      runsBatter: 6,
      runsExtras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventTag: 'six',
      shotType: 'lofted straight drive',
    };
  }
  if (forcedEvent === 'four' || forcedEvent === '4') {
    return {
      runsBatter: 4,
      runsExtras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventTag: 'four',
      shotType: 'cover drive',
    };
  }
  if (forcedEvent === 'wide') {
    return {
      runsBatter: 0,
      runsExtras: 1,
      extraType: 'wide',
      isLegal: false,
      isWicket: false,
      wicketType: null,
      eventTag: 'extra',
      shotType: null,
    };
  }
  if (forcedEvent === 'no_ball') {
    return {
      runsBatter: 0,
      runsExtras: 1,
      extraType: 'no_ball',
      isLegal: false,
      isWicket: false,
      wicketType: null,
      eventTag: 'extra',
      shotType: null,
    };
  }
  if (forcedEvent === 'dot' || forcedEvent === '0') {
    return {
      runsBatter: 0,
      runsExtras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventTag: 'dot',
      shotType: 'yorker defense',
    };
  }
  if (typeof forcedEvent === 'number' && [0, 1, 2, 3, 4, 6].includes(forcedEvent)) {
    return {
      runsBatter: forcedEvent,
      runsExtras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventTag: forcedEvent === 6 ? 'six' : forcedEvent === 4 ? 'four' : forcedEvent === 0 ? 'dot' : 'run',
      shotType: SHOT_TYPES[Math.floor(Math.random() * SHOT_TYPES.length)],
    };
  }

  // Exciting T20-style realistic weighted probabilities
  const choice = weightedPick([
    { weight: 21, kind: '0' },
    { weight: 28, kind: '1' },
    { weight: 14, kind: '2' },
    { weight: 3, kind: '3' },
    { weight: 13, kind: '4' },
    { weight: 8, kind: '6' },
    { weight: 6, kind: 'W' },
    { weight: 4, kind: 'WD' },
    { weight: 1.5, kind: 'NB' },
    { weight: 1.5, kind: 'LB' },
  ]);

  switch (choice.kind) {
    case '0':
      return { runsBatter: 0, runsExtras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, eventTag: 'dot', shotType: 'defense' };
    case '1':
      return { runsBatter: 1, runsExtras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, eventTag: 'run', shotType: SHOT_TYPES[Math.floor(Math.random() * SHOT_TYPES.length)] };
    case '2':
      return { runsBatter: 2, runsExtras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, eventTag: 'run', shotType: SHOT_TYPES[Math.floor(Math.random() * SHOT_TYPES.length)] };
    case '3':
      return { runsBatter: 3, runsExtras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, eventTag: 'run', shotType: 'placed into the deep' };
    case '4':
      return { runsBatter: 4, runsExtras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, eventTag: 'four', shotType: SHOT_TYPES[Math.floor(Math.random() * SHOT_TYPES.length)] };
    case '6':
      return { runsBatter: 6, runsExtras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, eventTag: 'six', shotType: SHOT_TYPES[Math.floor(Math.random() * SHOT_TYPES.length)] };
    case 'W':
      return {
        runsBatter: 0,
        runsExtras: 0,
        extraType: null,
        isLegal: true,
        isWicket: true,
        wicketType: WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)],
        eventTag: 'wicket',
        shotType: null,
      };
    case 'WD':
      return { runsBatter: 0, runsExtras: 1, extraType: 'wide', isLegal: false, isWicket: false, wicketType: null, eventTag: 'extra', shotType: null };
    case 'NB': {
      const nbRuns = Math.random() < 0.25 ? 4 : Math.random() < 0.4 ? 1 : 0;
      return { runsBatter: nbRuns, runsExtras: 1, extraType: 'no_ball', isLegal: false, isWicket: false, wicketType: null, eventTag: 'extra', shotType: nbRuns > 0 ? 'free swing' : null };
    }
    case 'LB':
      return { runsBatter: 0, runsExtras: 1, extraType: 'leg_bye', isLegal: true, isWicket: false, wicketType: null, eventTag: 'extra', shotType: null };
    default:
      return { runsBatter: 1, runsExtras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, eventTag: 'run', shotType: null };
  }
}

export function createMatchSimulator({ db, wsHub, pushService = null, intervalMs = 2500, autoStartDemo = true }) {
  const timers = new Map();
  const loopResetTimers = new Map();
  const pausedMatches = new Set();

  function getSquads(match) {
    const teamAPlayers = db.getPlayersByTeam(match.id, match.team_a_code).map((p) => p.name);
    const teamBPlayers = db.getPlayersByTeam(match.id, match.team_b_code).map((p) => p.name);
    const teamABowlers = db
      .getPlayersByTeam(match.id, match.team_a_code)
      .filter((p) => p.role === 'bowler' || p.role === 'all-rounder')
      .map((p) => p.name);
    const teamBBowlers = db
      .getPlayersByTeam(match.id, match.team_b_code)
      .filter((p) => p.role === 'bowler' || p.role === 'all-rounder')
      .map((p) => p.name);

    return {
      teamAPlayers: teamAPlayers.length ? teamAPlayers : ['Batter 1', 'Batter 2', 'Batter 3', 'Batter 4', 'Batter 5', 'Batter 6', 'Batter 7', 'Batter 8', 'Batter 9', 'Batter 10', 'Batter 11'],
      teamBPlayers: teamBPlayers.length ? teamBPlayers : ['Player 1', 'Player 2', 'Player 3', 'Player 4', 'Player 5', 'Player 6', 'Player 7', 'Player 8', 'Player 9', 'Player 10', 'Player 11'],
      teamABowlers: teamABowlers.length ? teamABowlers : teamAPlayers.slice(-4),
      teamBBowlers: teamBBowlers.length ? teamBBowlers : teamBPlayers.slice(-4),
    };
  }

  function resolveCreaseState(inningsBalls, battingSquad, bowlingSquad, currentOverNum) {
    if (inningsBalls.length === 0) {
      return {
        striker: battingSquad[0],
        nonStriker: battingSquad[1],
        bowler: bowlingSquad[0],
        nextBatterIdx: 2,
      };
    }

    const dismissedSet = new Set();
    let striker = battingSquad[0];
    let nonStriker = battingSquad[1];
    let nextIdx = 2;

    const getNextBatter = () => {
      while (nextIdx < battingSquad.length && dismissedSet.has(battingSquad[nextIdx])) {
        nextIdx++;
      }
      const chosen = battingSquad[nextIdx] || battingSquad[battingSquad.length - 1];
      nextIdx++;
      return chosen;
    };

    for (const b of inningsBalls) {
      if (b.isWicket) {
        const out = b.dismissedBatter || b.batter;
        dismissedSet.add(out);
        if (out === striker) striker = getNextBatter();
        else if (out === nonStriker) nonStriker = getNextBatter();
      } else {
        const runsForSwap = b.extraType === 'wide' ? b.runsExtras - 1 : b.runsTotal;
        if (runsForSwap % 2 === 1) {
          [striker, nonStriker] = [nonStriker, striker];
        }
      }
      // Swap ends when an over finishes (6th legal ball)
      if (b.isLegal && b.legalBallInOver === 6) {
        [striker, nonStriker] = [nonStriker, striker];
      }
    }

    const bowler = bowlingSquad[(currentOverNum - 1) % bowlingSquad.length];
    return { striker, nonStriker, bowler, nextBatterIdx: nextIdx };
  }

  function scoreOverIfPending(matchId, cycle, innings, over) {
    const pending = db.getPendingPredictionsForOver(matchId, cycle, innings, over);
    if (pending.length === 0) return { scoredCount: 0, leaderboard: null };

    const overBalls = db.getOverBalls(matchId, cycle, innings, over);
    const actualRuns = overBalls.reduce((sum, b) => sum + Number(b.runsTotal || 0), 0);
    const actualBucket = bucketForRuns(actualRuns);

    const results = [];
    for (const row of pending) {
      const points = scorePrediction(row.bucket, actualBucket);
      db.scorePredictionRow(row.id, { actualRuns, actualBucket, points });
      results.push({
        userId: row.user_id,
        innings,
        over,
        predictedBucket: row.bucket,
        actualRuns,
        actualBucket,
        points,
      });
    }

    const leaderboard = db.getLeaderboard(matchId);
    return {
      scoredCount: results.length,
      actualRuns,
      actualBucket,
      results,
      leaderboard,
    };
  }

  function startNewCycle(matchId) {
    const match = db.getMatch(matchId);
    if (!match) return null;
    const nextCycle = Number(match.current_cycle || 1) + 1;
    db.updateMatchState(matchId, {
      status: 'live',
      currentCycle: nextCycle,
      currentInnings: 1,
      battingTeamCode: match.team_a_code,
      target: null,
      winner: null,
      resultText: null,
    });
    const updatedMatch = db.getMatch(matchId);
    const scoreboard = computeMatchScoreboard([], updatedMatch);
    wsHub.broadcast(matchId, {
      type: 'match_cycle_reset',
      cycle: nextCycle,
      scoreboard,
      summaries: [],
    });
    return scoreboard;
  }

  async function enrichCommentaryAsync(matchId, ball) {
    try {
      const aiResult = await generateAICommentary(ball);
      if (!aiResult?.commentary) return;
      db.updateBallCommentary(matchId, ball.seq, aiResult.commentary, aiResult.source);
      await wsHub.broadcast(matchId, {
        type: 'commentary',
        seq: ball.seq,
        ballId: ball.id,
        commentary: aiResult.commentary,
        commentarySource: aiResult.source,
      });
    } catch {
      // Never crash or disrupt the live feed if AI commentary fails
    }
  }

  async function generateAndBroadcastInningsSummary({ matchId, match, cycle, inningsNumber, scoreboard }) {
    const inningsStats = inningsNumber === 1 ? scoreboard.innings1 : scoreboard.innings2;
    const team = inningsNumber === 1 ? scoreboard.teamA : scoreboard.teamB;
    const target = inningsNumber === 2 ? scoreboard.innings1.runs + 1 : null;

    const generated = await generateInningsSummary({
      inningsNumber,
      teamName: team.name,
      teamCode: team.code,
      inningsStats,
      target,
    });

    const saved = db.saveInningsSummary({
      matchId,
      cycle,
      innings: inningsNumber,
      teamCode: team.code,
      summary: generated.summary,
      highlights: generated.highlights,
      source: generated.source,
    });

    await wsHub.broadcast(matchId, {
      type: 'innings_summary',
      summary: saved,
    });

    return saved;
  }

  /**
   * Simulates and records exactly one delivery for matchId.
   * Immediately persists & broadcasts the ball (never blocked by LLM latency).
   */
  async function simulateBall(matchId = 'demo', { forcedEvent = null, loopImmediately = false } = {}) {
    const match = db.getMatch(matchId);
    if (!match) {
      throw new Error(`Match "${matchId}" not found`);
    }

    // If match was previously completed, start next cycle cleanly
    if (match.status === 'completed') {
      startNewCycle(matchId);
      return simulateBall(matchId, { forcedEvent, loopImmediately });
    }

    const cycle = Number(match.current_cycle || 1);
    const cycleBalls = db.getCycleBalls(matchId, cycle);
    const preScoreboard = computeMatchScoreboard(cycleBalls, match);

    // If innings 1 is complete and match hasn't flipped yet, flip now
    let currentInnings = preScoreboard.innings;
    if (currentInnings === 1 && preScoreboard.innings1.isComplete) {
      currentInnings = 2;
      db.updateMatchState(matchId, {
        status: 'live',
        currentCycle: cycle,
        currentInnings: 2,
        battingTeamCode: match.team_b_code,
        target: preScoreboard.innings1.runs + 1,
        winner: null,
        resultText: null,
      });
    }

    const inningsBalls = cycleBalls.filter((b) => Number(b.innings) === currentInnings);
    const legalCountInInnings = inningsBalls.filter((b) => b.isLegal).length;
    const overNum = Math.floor(legalCountInInnings / 6) + 1;
    const prevLegalInOver = legalCountInInnings % 6;
    const ballsInThisOver = inningsBalls.filter((b) => b.over === overNum);
    const ballInOver = ballsInThisOver.length + 1;

    const squads = getSquads(match);
    const isInnings1 = currentInnings === 1;
    const battingSquad = isInnings1 ? squads.teamAPlayers : squads.teamBPlayers;
    const bowlingSquad = isInnings1 ? squads.teamBBowlers : squads.teamABowlers;
    const battingTeam = isInnings1 ? match.team_a_code : match.team_b_code;
    const bowlingTeam = isInnings1 ? match.team_b_code : match.team_a_code;

    const crease = resolveCreaseState(inningsBalls, battingSquad, bowlingSquad, overNum);
    const outcome = generateDeliveryOutcome(forcedEvent);
    const legalBallInOver = outcome.isLegal ? prevLegalInOver + 1 : prevLegalInOver;
    const runsTotal = outcome.runsBatter + outcome.runsExtras;
    const dismissedBatter = outcome.isWicket
      ? outcome.wicketType === 'run out' && Math.random() < 0.35
        ? crease.nonStriker
        : crease.striker
      : null;

    const seq = db.getNextSeq(matchId);
    const overDisplay = `${overNum - 1}.${legalBallInOver}`;

    const draftBall = {
      type: 'ball',
      matchId,
      cycle,
      seq,
      innings: currentInnings,
      over: overNum,
      ballInOver,
      legalBallInOver,
      overDisplay,
      isLegal: outcome.isLegal,
      runsBatter: outcome.runsBatter,
      runsExtras: outcome.runsExtras,
      runsTotal,
      extraType: outcome.extraType,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      dismissedBatter,
      batter: crease.striker,
      nonStriker: crease.nonStriker,
      bowler: crease.bowler,
      battingTeam,
      bowlingTeam,
      shotType: outcome.shotType,
      eventTag: outcome.eventTag,
    };

    // Immediate non-blocking commentary line
    draftBall.commentary = generateInstantCommentary(draftBall);
    draftBall.commentarySource = 'local';

    const savedBall = db.insertBall(draftBall);

    // Ensure match status is marked live
    const updatedCycleBalls = [...cycleBalls, savedBall];
    const nextMatchState = {
      status: 'live',
      currentCycle: cycle,
      currentInnings,
      battingTeamCode: battingTeam,
      target: currentInnings === 2 ? preScoreboard.innings1.runs + 1 : null,
      winner: null,
      resultText: null,
    };

    const tempScoreboard = computeMatchScoreboard(updatedCycleBalls, {
      ...match,
      status: nextMatchState.status,
      current_cycle: cycle,
      current_innings: currentInnings,
      batting_team_code: battingTeam,
      target: nextMatchState.target,
    });

    const activeInningsStats = currentInnings === 1 ? tempScoreboard.innings1 : tempScoreboard.innings2;
    const isOverCompleted = (outcome.isLegal && legalBallInOver === 6) || activeInningsStats.isComplete;

    // Score predictions immediately if over ended (or innings ended mid-over)
    let scoredInfo = null;
    if (isOverCompleted) {
      scoredInfo = scoreOverIfPending(matchId, cycle, currentInnings, overNum);
    }

    // Handle innings break or match completion
    let matchEvent = null;
    if (activeInningsStats.isComplete) {
      if (currentInnings === 1) {
        const target = tempScoreboard.innings1.runs + 1;
        nextMatchState.currentInnings = 2;
        nextMatchState.battingTeamCode = match.team_b_code;
        nextMatchState.target = target;
        matchEvent = { kind: 'innings_break', inningsCompleted: 1, target };
      } else {
        // Match complete!
        nextMatchState.status = 'completed';
        const i1Runs = tempScoreboard.innings1.runs;
        const i2Runs = tempScoreboard.innings2.runs;
        if (i2Runs > i1Runs) {
          const wkLeft = Math.max(0, 10 - tempScoreboard.innings2.wickets);
          nextMatchState.winner = match.team_b_code;
          nextMatchState.resultText = `${match.team_b_name} won by ${wkLeft} wicket${wkLeft === 1 ? '' : 's'}!`;
        } else if (i1Runs > i2Runs) {
          const margin = i1Runs - i2Runs;
          nextMatchState.winner = match.team_a_code;
          nextMatchState.resultText = `${match.team_a_name} won by ${margin} run${margin === 1 ? '' : 's'}!`;
        } else {
          nextMatchState.winner = 'TIE';
          nextMatchState.resultText = 'Match tied! Thriller at the finish!';
        }
        matchEvent = {
          kind: 'match_complete',
          inningsCompleted: 2,
          winner: nextMatchState.winner,
          resultText: nextMatchState.resultText,
        };
      }
    }

    db.updateMatchState(matchId, nextMatchState);
    const finalMatch = db.getMatch(matchId);
    const finalScoreboard = computeMatchScoreboard(updatedCycleBalls, finalMatch);

    // IMMEDIATELY broadcast the ball + fresh scoreboard (sub-10ms, NEVER waiting for LLM!)
    const ballEvent = {
      ...savedBall,
      type: 'ball',
      scoreboard: finalScoreboard,
    };
    await wsHub.broadcast(matchId, ballEvent);

    // Broadcast updated leaderboard if predictions were scored
    if (scoredInfo && scoredInfo.scoredCount > 0) {
      await wsHub.broadcast(matchId, {
        type: 'leaderboard',
        innings: currentInnings,
        over: overNum,
        actualRuns: scoredInfo.actualRuns,
        actualBucket: scoredInfo.actualBucket,
        scoredCount: scoredInfo.scoredCount,
        leaderboard: scoredInfo.leaderboard,
      });
    }

    // Async background enrichment (does NOT block live feed!)
    setImmediate(() => {
      enrichCommentaryAsync(matchId, savedBall);
      if (savedBall.isWicket && pushService?.sendWicketPush) {
        pushService.sendWicketPush({ matchId, ball: savedBall }).catch(() => {});
      }
    });

    // If innings ended, generate & broadcast G2 AI summary with 3 highlights asynchronously
    if (matchEvent?.kind === 'innings_break') {
      setImmediate(() => {
        generateAndBroadcastInningsSummary({
          matchId,
          match: finalMatch,
          cycle,
          inningsNumber: 1,
          scoreboard: finalScoreboard,
        }).catch(() => {});
      });
    } else if (matchEvent?.kind === 'match_complete') {
      await wsHub.broadcast(matchId, {
        type: 'match_complete',
        cycle,
        winner: nextMatchState.winner,
        resultText: nextMatchState.resultText,
        scoreboard: finalScoreboard,
      });
      setImmediate(() => {
        generateAndBroadcastInningsSummary({
          matchId,
          match: finalMatch,
          cycle,
          inningsNumber: 2,
          scoreboard: finalScoreboard,
        }).catch(() => {});
      });

      // Demo match loops forever! Schedule clean reset to next cycle after brief pause
      if (matchId === 'demo') {
        if (loopImmediately) {
          startNewCycle(matchId);
        } else if (!loopResetTimers.has(matchId)) {
          const resetTimer = setTimeout(() => {
            loopResetTimers.delete(matchId);
            if (!pausedMatches.has(matchId)) {
              startNewCycle(matchId);
            }
          }, 4500);
          resetTimer.unref?.();
          loopResetTimers.set(matchId, resetTimer);
        }
      }
    }

    return {
      ball: savedBall,
      scoreboard: finalScoreboard,
      scored: scoredInfo,
      matchEvent,
    };
  }

  function start(matchId = 'demo') {
    pausedMatches.delete(matchId);
    if (timers.has(matchId)) return;

    // Seed one opening ball quickly if match has zero balls so UI looks alive immediately
    const match = db.getMatch(matchId);
    if (match && db.getCycleBalls(matchId, Number(match.current_cycle || 1)).length === 0) {
      simulateBall(matchId).catch((err) => console.error(`[sim:${matchId}] seed ball error:`, err));
    }

    const timer = setInterval(() => {
      if (pausedMatches.has(matchId)) return;
      const m = db.getMatch(matchId);
      if (!m) {
        stop(matchId);
        return;
      }
      if (m.status === 'completed' && matchId === 'demo') {
        // Wait for loopResetTimer
        return;
      }
      simulateBall(matchId).catch((err) => {
        console.error(`[sim:${matchId}] tick error:`, err.message);
      });
    }, intervalMs);

    timer.unref?.();
    timers.set(matchId, timer);
  }

  function stop(matchId = 'demo') {
    pausedMatches.add(matchId);
    const timer = timers.get(matchId);
    if (timer) {
      clearInterval(timer);
      timers.delete(matchId);
    }
    const resetTimer = loopResetTimers.get(matchId);
    if (resetTimer) {
      clearTimeout(resetTimer);
      loopResetTimers.delete(matchId);
    }
  }

  if (autoStartDemo) {
    start('demo');
  }

  return {
    start,
    stop,
    simulateBall,
    startNewCycle,
    isRunning(matchId = 'demo') {
      return timers.has(matchId) && !pausedMatches.has(matchId);
    },
    stopAll() {
      for (const id of Array.from(timers.keys())) stop(id);
      for (const id of Array.from(loopResetTimers.keys())) {
        clearTimeout(loopResetTimers.get(id));
        loopResetTimers.delete(id);
      }
    },
  };
}
