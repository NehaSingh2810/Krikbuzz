export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'];

export function bucketForRuns(runs) {
  const n = Number(runs) || 0;
  if (n <= 5) return '0-5';
  if (n <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualBucket) {
  const pIdx = PREDICTION_BUCKETS.indexOf(predictedBucket);
  const aIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  if (pIdx === -1 || aIdx === -1) return 0;
  const diff = Math.abs(pIdx - aIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function formatOvers(legalBalls) {
  const n = Math.max(0, Number(legalBalls) || 0);
  return `${Math.floor(n / 6)}.${n % 6}`;
}

export function calcRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((runs / legalBalls) * 6).toFixed(2));
}

export function computeInningsStats(inningsBalls, { oversPerInnings = 5, target = null } = {}) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let dots = 0;
  const extras = { total: 0, wide: 0, no_ball: 0, bye: 0, leg_bye: 0 };

  const battersMap = new Map();
  const bowlersMap = new Map();
  const oversMap = new Map();
  const fallOfWickets = [];

  let partnershipRuns = 0;
  let partnershipBalls = 0;
  let lastBatter = null;
  let lastNonStriker = null;
  let lastBowler = null;

  const ensureBatter = (name) => {
    if (!name) return null;
    if (!battersMap.has(name)) {
      battersMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: 'not out',
        order: battersMap.size + 1,
      });
    }
    return battersMap.get(name);
  };

  const ensureBowler = (name) => {
    if (!name) return null;
    if (!bowlersMap.has(name)) {
      bowlersMap.set(name, {
        name,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        dots: 0,
        wides: 0,
        noBalls: 0,
        economy: 0,
      });
    }
    return bowlersMap.get(name);
  };

  for (const b of inningsBalls) {
    const total = Number(b.runs_total ?? b.runsTotal ?? 0);
    const batterRuns = Number(b.runs_batter ?? b.runsBatter ?? 0);
    const extraRuns = Number(b.runs_extras ?? b.runsExtras ?? 0);
    const extraType = b.extra_type ?? b.extraType ?? null;
    const isLegal = Boolean(b.is_legal ?? b.isLegal);
    const isWicket = Boolean(b.is_wicket ?? b.isWicket);
    const overNum = Number(b.over);

    runs += total;
    if (isLegal) legalBalls += 1;
    if (batterRuns === 4 && !extraType) fours += 1;
    else if (batterRuns === 4 && extraType === 'no_ball') fours += 1;
    if (batterRuns === 6 && (!extraType || extraType === 'no_ball')) sixes += 1;
    if (isLegal && total === 0) dots += 1;

    if (extraRuns > 0) {
      extras.total += extraRuns;
      if (extraType && Object.hasOwn(extras, extraType)) {
        extras[extraType] += extraRuns;
      }
    }

    const batter = ensureBatter(b.batter);
    ensureBatter(b.non_striker ?? b.nonStriker);
    if (batter) {
      batter.runs += batterRuns;
      if (isLegal || extraType === 'no_ball') {
        batter.balls += 1;
      }
      if (batterRuns === 4 && (!extraType || extraType === 'no_ball')) batter.fours += 1;
      if (batterRuns === 6 && (!extraType || extraType === 'no_ball')) batter.sixes += 1;
    }

    const bowler = ensureBowler(b.bowler);
    if (bowler) {
      if (isLegal) bowler.legalBalls += 1;
      // Byes and leg-byes are NOT charged to the bowler
      if (extraType !== 'bye' && extraType !== 'leg_bye') {
        bowler.runs += total;
      }
      if (extraType === 'wide') bowler.wides += 1;
      if (extraType === 'no_ball') bowler.noBalls += 1;
      if (isLegal && total === 0) bowler.dots += 1;
      if (isWicket && (b.wicket_type ?? b.wicketType) !== 'run out') {
        bowler.wickets += 1;
      }
    }

    partnershipRuns += total;
    if (isLegal) partnershipBalls += 1;

    if (isWicket) {
      wickets += 1;
      const dismissedName = b.dismissed_batter ?? b.dismissedBatter ?? b.batter;
      const wType = b.wicket_type ?? b.wicketType ?? 'out';
      const dismissed = ensureBatter(dismissedName);
      if (dismissed) {
        dismissed.isOut = true;
        dismissed.dismissal =
          wType === 'bowled'
            ? `b ${b.bowler}`
            : wType === 'lbw'
              ? `lbw b ${b.bowler}`
              : wType === 'caught'
                ? `c field b ${b.bowler}`
                : wType === 'run out'
                  ? 'run out'
                  : wType;
      }
      fallOfWickets.push({
        wicket: wickets,
        runs,
        overs: formatOvers(legalBalls),
        batter: dismissedName,
        bowler: b.bowler,
        wicketType: wType,
        seq: b.seq,
      });
      partnershipRuns = 0;
      partnershipBalls = 0;
    }

    if (!oversMap.has(overNum)) {
      oversMap.set(overNum, {
        over: overNum,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        fours: 0,
        sixes: 0,
        bowler: b.bowler,
        balls: [],
        completed: false,
        bucket: '0-5',
      });
    }
    const ov = oversMap.get(overNum);
    ov.runs += total;
    if (isWicket) ov.wickets += 1;
    if (isLegal) ov.legalBalls += 1;
    if (batterRuns === 4 && (!extraType || extraType === 'no_ball')) ov.fours += 1;
    if (batterRuns === 6 && (!extraType || extraType === 'no_ball')) ov.sixes += 1;
    ov.bowler = b.bowler;
    ov.balls.push({
      seq: b.seq,
      label: formatBallBadge(b),
      runsTotal: total,
      isWicket,
      isLegal,
      extraType,
      batterRuns,
    });
    ov.completed = ov.legalBalls >= 6;
    ov.bucket = bucketForRuns(ov.runs);

    lastBatter = b.batter;
    lastNonStriker = b.non_striker ?? b.nonStriker;
    lastBowler = b.bowler;
  }

  const batters = Array.from(battersMap.values()).map((bat) => ({
    ...bat,
    strikeRate: bat.balls > 0 ? Number(((bat.runs / bat.balls) * 100).toFixed(1)) : 0,
  }));

  const bowlers = Array.from(bowlersMap.values()).map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: bw.legalBalls > 0 ? Number(((bw.runs / bw.legalBalls) * 6).toFixed(2)) : 0,
  }));

  const overs = Array.from(oversMap.values()).sort((a, b) => a.over - b.over);

  // Mark cumulative score & run rate per over
  let cumRuns = 0;
  let cumLegal = 0;
  const runRateSeries = overs.map((ov) => {
    cumRuns += ov.runs;
    cumLegal += ov.legalBalls;
    return {
      over: ov.over,
      overRuns: ov.runs,
      totalRuns: cumRuns,
      wickets: ov.wickets,
      runRate: calcRunRate(cumRuns, cumLegal),
      bucket: ov.bucket,
    };
  });

  const maxLegalBalls = oversPerInnings * 6;
  const ballsRemaining = Math.max(0, maxLegalBalls - legalBalls);
  const runRate = calcRunRate(runs, legalBalls);
  const requiredRuns = target !== null ? Math.max(0, target - runs) : null;
  const requiredRunRate =
    target !== null && ballsRemaining > 0 && requiredRuns > 0
      ? Number(((requiredRuns / ballsRemaining) * 6).toFixed(2))
      : target !== null && requiredRuns === 0
        ? 0
        : null;

  const isAllOut = wickets >= 10;
  const isOversComplete = legalBalls >= maxLegalBalls;
  const isTargetChased = target !== null && runs >= target;
  const isComplete = isAllOut || isOversComplete || isTargetChased;

  const topScorer = [...batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const topWicketTaker =
    [...bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    oversFloat: Number((legalBalls / 6).toFixed(2)),
    maxOvers: oversPerInnings,
    ballsRemaining,
    runRate,
    target,
    requiredRuns,
    requiredRunRate,
    fours,
    sixes,
    dots,
    extras,
    batters,
    bowlers,
    overSummaries: overs,
    runRateSeries,
    fallOfWickets,
    partnership: { runs: partnershipRuns, balls: partnershipBalls },
    striker: lastBatter,
    nonStriker: lastNonStriker,
    currentBowler: lastBowler,
    topScorer,
    topWicketTaker,
    isAllOut,
    isOversComplete,
    isTargetChased,
    isComplete,
  };
}

export function formatBallBadge(ball) {
  const isWicket = Boolean(ball.is_wicket ?? ball.isWicket);
  const extraType = ball.extra_type ?? ball.extraType ?? null;
  const runsTotal = Number(ball.runs_total ?? ball.runsTotal ?? 0);
  const runsBatter = Number(ball.runs_batter ?? ball.runsBatter ?? 0);

  if (isWicket) return 'W';
  if (extraType === 'wide') return runsTotal > 1 ? `${runsTotal}wd` : 'WD';
  if (extraType === 'no_ball') return runsBatter > 0 ? `${runsBatter}+nb` : 'NB';
  if (extraType === 'leg_bye') return `${runsTotal}lb`;
  if (extraType === 'bye') return `${runsTotal}b`;
  return String(runsBatter);
}

/**
 * Computes full live match scoreboard for the current cycle.
 */
export function computeMatchScoreboard(allCycleBalls, match) {
  const oversPerInnings = Number(match.overs_per_innings ?? match.oversPerInnings ?? 5);
  const innings1Balls = allCycleBalls.filter((b) => Number(b.innings) === 1);
  const innings2Balls = allCycleBalls.filter((b) => Number(b.innings) === 2);

  const innings1 = computeInningsStats(innings1Balls, { oversPerInnings, target: null });
  const target = innings1.isComplete || innings2Balls.length > 0 ? innings1.runs + 1 : null;
  const innings2 = computeInningsStats(innings2Balls, { oversPerInnings, target });

  const currentInningsNum =
    innings2Balls.length > 0 || Number(match.current_innings ?? match.currentInnings) === 2
      ? 2
      : 1;
  const activeInnings = currentInningsNum === 2 ? innings2 : innings1;
  const activeBalls = currentInningsNum === 2 ? innings2Balls : innings1Balls;

  const teamA = {
    code: match.team_a_code ?? match.teamACode,
    name: match.team_a_name ?? match.teamAName,
    color: match.team_a_color ?? match.teamAColor ?? '#3B82F6',
  };
  const teamB = {
    code: match.team_b_code ?? match.teamBCode,
    name: match.team_b_name ?? match.teamBName,
    color: match.team_b_color ?? match.teamBColor ?? '#F59E0B',
  };

  const battingTeam = currentInningsNum === 1 ? teamA : teamB;
  const bowlingTeam = currentInningsNum === 1 ? teamB : teamA;

  // Determine current over & which over is open for predictions
  const startedOvers = new Set(activeBalls.map((b) => Number(b.over)));
  const currentOverNum =
    activeInnings.legalBalls === 0 && activeBalls.length === 0
      ? 1
      : Math.min(oversPerInnings, Math.floor(activeInnings.legalBalls / 6) + 1);

  const currentOverObj =
    activeInnings.overSummaries.find((o) => o.over === currentOverNum) ||
    activeInnings.overSummaries[activeInnings.overSummaries.length - 1] ||
    null;

  // Next open prediction slot: first over that has NOT had a single ball bowled yet
  let predictionSlot = null;
  if (match.status !== 'completed') {
    for (let ov = 1; ov <= oversPerInnings; ov++) {
      if (!startedOvers.has(ov)) {
        predictionSlot = {
          innings: currentInningsNum,
          over: ov,
          label: `Innings ${currentInningsNum} · Over ${ov}`,
        };
        break;
      }
    }
    if (!predictionSlot && currentInningsNum === 1) {
      predictionSlot = {
        innings: 2,
        over: 1,
        label: 'Innings 2 · Over 1',
      };
    }
  }

  // Last 12 balls across the current cycle (latest last)
  const lastBall = allCycleBalls[allCycleBalls.length - 1] || null;
  const lastSeq = lastBall ? Number(lastBall.seq) : 0;

  // Win probability heuristic (clearly labeled as projection)
  let winProbability = { [teamA.code]: 50, [teamB.code]: 50 };
  if (currentInningsNum === 1) {
    const projectedScore =
      activeInnings.legalBalls >= 6
        ? activeInnings.runRate * oversPerInnings
        : oversPerInnings * 9.5;
    const parScore = oversPerInnings * 9.5;
    const diff = projectedScore - parScore;
    const teamAPct = Math.max(15, Math.min(85, Math.round(50 + diff * 2.2 - activeInnings.wickets * 5)));
    winProbability = { [teamA.code]: teamAPct, [teamB.code]: 100 - teamAPct };
  } else if (target !== null) {
    if (innings2.isTargetChased) {
      winProbability = { [teamA.code]: 0, [teamB.code]: 100 };
    } else if (innings2.isAllOut || innings2.isOversComplete) {
      if (innings2.runs === innings1.runs) {
        winProbability = { [teamA.code]: 50, [teamB.code]: 50 };
      } else {
        winProbability = { [teamA.code]: 100, [teamB.code]: 0 };
      }
    } else {
      const rrr = innings2.requiredRunRate ?? 0;
      const crr = Math.max(innings2.runRate, 6);
      const pressure = (rrr - crr) * 5 + innings2.wickets * 4;
      const teamBPct = Math.max(5, Math.min(95, Math.round(55 - pressure)));
      winProbability = { [teamA.code]: 100 - teamBPct, [teamB.code]: teamBPct };
    }
  }

  // Active batters / bowler at crease
  const strikerStats = activeInnings.batters.find((b) => b.name === activeInnings.striker) || null;
  const nonStrikerStats =
    activeInnings.batters.find((b) => b.name === activeInnings.nonStriker) || null;
  const currentBowlerStats =
    activeInnings.bowlers.find((b) => b.name === activeInnings.currentBowler) || null;

  // Match-wide aggregated leaders
  const allBatters = [...innings1.batters, ...innings2.batters];
  const allBowlers = [...innings1.bowlers, ...innings2.bowlers];
  const topMatchScorer = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const topMatchWicketTaker =
    [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;

  return {
    matchId: match.id,
    cycle: Number(match.current_cycle ?? match.currentCycle ?? 1),
    status: match.status,
    oversPerInnings,
    lastSeq,
    innings: currentInningsNum,
    battingTeam,
    bowlingTeam,
    teamA,
    teamB,
    runs: activeInnings.runs,
    wickets: activeInnings.wickets,
    legalBalls: activeInnings.legalBalls,
    overs: activeInnings.overs,
    runRate: activeInnings.runRate,
    target: currentInningsNum === 2 ? target : null,
    requiredRuns: currentInningsNum === 2 ? innings2.requiredRuns : null,
    requiredRunRate: currentInningsNum === 2 ? innings2.requiredRunRate : null,
    ballsRemaining: activeInnings.ballsRemaining,
    currentOver: currentOverNum,
    currentOverBalls: currentOverObj ? currentOverObj.balls : [],
    predictionSlot,
    startedOvers: {
      1: Array.from(new Set(innings1Balls.map((b) => Number(b.over)))).sort((a, b) => a - b),
      2: Array.from(new Set(innings2Balls.map((b) => Number(b.over)))).sort((a, b) => a - b),
    },
    striker: strikerStats,
    nonStriker: nonStrikerStats,
    currentBowler: currentBowlerStats,
    partnership: activeInnings.partnership,
    winProbability,
    topMatchScorer,
    topMatchWicketTaker,
    resultText: match.result_text ?? match.resultText ?? null,
    winner: match.winner ?? null,
    innings1: {
      team: teamA,
      ...innings1,
    },
    innings2: {
      team: teamB,
      ...innings2,
    },
    recentBalls: activeBalls.slice(-12).map((b) => ({
      seq: b.seq,
      label: formatBallBadge(b),
      innings: b.innings,
      over: b.over,
      runsTotal: Number(b.runs_total ?? b.runsTotal ?? 0),
      isWicket: Boolean(b.is_wicket ?? b.isWicket),
      isLegal: Boolean(b.is_legal ?? b.isLegal),
      extraType: b.extra_type ?? b.extraType ?? null,
      batterRuns: Number(b.runs_batter ?? b.runsBatter ?? 0),
    })),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Checks whether a prediction for (innings, over) is locked.
 * Locked as soon as the first ball of that (innings, over) has been recorded,
 * or if the match has moved past that innings / completed.
 */
export function isOverLocked({ scoreboard, targetInnings, targetOver }) {
  if (scoreboard.status === 'completed') {
    return { locked: true, reason: 'Match is already completed.' };
  }
  const innings = Number(targetInnings);
  const over = Number(targetOver);
  if (innings < scoreboard.innings) {
    return { locked: true, reason: `Innings ${innings} has already ended.` };
  }
  if (innings === scoreboard.innings) {
    const started = scoreboard.startedOvers?.[innings] || [];
    if (started.includes(over)) {
      return { locked: true, reason: `Over ${over} of innings ${innings} has already started.` };
    }
  }
  return { locked: false, reason: null };
}
