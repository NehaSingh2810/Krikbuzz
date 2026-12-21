import { config } from './config.js';
import { formatOvers } from './matchEngine.js';

/**
 * AI Service supporting:
 *  - Gemini, Groq, OpenAI, or OpenRouter via native fetch (zero SDK bloat)
 *  - Strictly grounded deterministic fallback so every feature works reliably
 *    even without an API key, never invents stats, and never blocks live feeds.
 */

// ---------------------------------------------------------------------------
// Moderation patterns (English + Hinglish abuse/harassment/slurs/threats)
// Designed to catch real abuse while allowing cricket passion like
// "what a killer yorker", "smash him", "dead rubber", "destroy the bowling".
// ---------------------------------------------------------------------------
const MODERATION_PATTERNS = [
  { regex: /\b(f+[\s._*-]*u+[\s._*-]*c+[\s._*-]*k+|motherf|mf\b|stfu|gtfo)\w*/i, reason: 'profanity' },
  { regex: /\b(s+h+i+t+|b+i+t+c+h+|a+s+s+h+o+l+e+|b+a+s+t+a+r+d+|d+i+c+k+h+e+a+d+|c+u+n+t+|w+h+o+r+e+|s+l+u+t+|p+r+i+c+k+|d+o+u+c+h+e+)\w*/i, reason: 'profanity' },
  { regex: /\b(idiot|moron|stupid|dumbass|loser|scumbag|trash\s+human|pathetic\s+loser|shut\s+the\s+hell\s+up)\b/i, reason: 'harassment' },
  { regex: /\b(kill\s+yourself|kys\b|go\s+die|i\s+will\s+kill\s+you|i'?ll\s+kill\s+you|hope\s+you\s+die|murder\s+you|beat\s+you\s+up|rape|terrorist)\b/i, reason: 'threat_or_violence' },
  { regex: /\b(n+[i1!]+g+[g3]+a+|f+[a@]+g+[g0]+o*t*|r+[e3]+t+[a@]+r+d+|chink|paki\b|kike|spic)\b/i, reason: 'hate_speech' },
  { regex: /\b(madarchod|behenchod|bhenchod|chutiya|bhosdike|bsdk|harami|kamina|gandu|randi|mc\b|bc\b|loda|lauda|kutte|kutta\s+hai|suar)\b/i, reason: 'profanity_hinglish' },
  { regex: /\b(match\s+fixer\s+scum|scam\s+link|free\s+crypto|whatsapp\s+\+?\d{8,}|telegram\s+t\.me\/)\b/i, reason: 'spam' },
];

function normalizeForModeration(text) {
  return String(text || '')
    .toLowerCase()
    .replaceAll('0', 'o')
    .replaceAll('1', 'i')
    .replaceAll('3', 'e')
    .replaceAll('4', 'a')
    .replaceAll('@', 'a')
    .replaceAll('$', 's')
    .replaceAll('!', 'i')
    .replace(/([a-z])\1{2,}/g, '$1$1')
    .replace(/[*_~`]/g, '');
}

function isLlmConfigured() {
  const { provider, geminiApiKey, groqApiKey, openaiApiKey, openrouterApiKey } = config.ai;
  if (provider === 'gemini' && geminiApiKey) return true;
  if (provider === 'groq' && groqApiKey) return true;
  if (provider === 'openai' && openaiApiKey) return true;
  if (provider === 'openrouter' && openrouterApiKey) return true;
  return false;
}

async function callLlm({ systemPrompt, userPrompt, temperature = 0.2, maxTokens = 220 }) {
  if (!isLlmConfigured()) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.ai.timeoutMs);

  try {
    const { provider } = config.ai;

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        config.ai.geminiModel
      )}:generateContent?key=${encodeURIComponent(config.ai.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature,
            maxOutputTokens: maxTokens,
          },
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    // OpenAI-compatible (Groq / OpenAI / OpenRouter)
    let url = 'https://api.openai.com/v1/chat/completions';
    let apiKey = config.ai.openaiApiKey;
    let model = config.ai.openaiModel;
    if (provider === 'groq') {
      url = 'https://api.groq.com/openai/v1/chat/completions';
      apiKey = config.ai.groqApiKey;
      model = config.ai.groqModel;
    } else if (provider === 'openrouter') {
      url = 'https://openrouter.ai/api/v1/chat/completions';
      apiKey = config.ai.openrouterApiKey;
      model = config.ai.openrouterModel;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 1. Instant Baseline Ball Commentary + Async LLM Commentary Enrichment
// ---------------------------------------------------------------------------
function pick(arr, seed) {
  return arr[Math.abs(seed) % arr.length];
}

export function generateInstantCommentary(ball) {
  const seed = Number(ball.seq || 1) + Number(ball.over || 0) * 7;
  const overLabel = ball.overDisplay || `${Math.max(0, ball.over - 1)}.${ball.legalBallInOver}`;

  if (ball.isWicket) {
    const type = ball.wicketType || 'out';
    if (type === 'bowled') {
      return pick([
        `BOWLED! ${ball.bowler} shatters the stumps — ${ball.dismissedBatter || ball.batter} has to walk back!`,
        `TIMBER! ${ball.bowler} cleans up ${ball.dismissedBatter || ball.batter} at ${overLabel}!`,
        `Castled! Unplayable delivery from ${ball.bowler} knocks over ${ball.dismissedBatter || ball.batter}.`,
      ], seed);
    }
    if (type === 'lbw') {
      return pick([
        `OUT LBW! ${ball.bowler} traps ${ball.dismissedBatter || ball.batter} right in front at ${overLabel}!`,
        `Finger goes up! ${ball.bowler} strikes — ${ball.dismissedBatter || ball.batter} is pinned LBW.`,
      ], seed);
    }
    if (type === 'run out') {
      return `RUN OUT! Sharp fielding ends ${ball.dismissedBatter || ball.batter}'s stay at ${overLabel}!`;
    }
    return pick([
      `WICKET! ${ball.dismissedBatter || ball.batter} holes out off ${ball.bowler} — big breakthrough!`,
      `CAUGHT! ${ball.bowler} gets ${ball.dismissedBatter || ball.batter} at ${overLabel}. Crowd erupts!`,
      `OUT! High in the air and safely taken! ${ball.bowler} dismisses ${ball.dismissedBatter || ball.batter}.`,
    ], seed);
  }

  if (ball.extraType === 'wide') {
    return `${ball.bowler} strays down the line — WIDE signaled, ${ball.runsTotal} extra${ball.runsTotal > 1 ? 's' : ''} added.`;
  }
  if (ball.extraType === 'no_ball') {
    return ball.runsBatter > 0
      ? `NO BALL! ${ball.bowler} oversteps and ${ball.batter} punishes it for ${ball.runsBatter} (${ball.runsTotal} total)!`
      : `NO BALL! ${ball.bowler} oversteps — extra run conceded and a free hit coming up!`;
  }
  if (ball.extraType === 'leg_bye' || ball.extraType === 'bye') {
    const label = ball.extraType === 'leg_bye' ? 'leg bye' : 'bye';
    return `Beats the bat off ${ball.bowler}, they pinch ${ball.runsTotal} ${label}${ball.runsTotal > 1 ? 's' : ''}.`;
  }

  if (ball.runsBatter === 6) {
    return pick([
      `SIX! ${ball.batter} launches ${ball.bowler} miles into the stands! Massive hit!`,
      `MAXIMUM! Clean swing from ${ball.batter} off ${ball.bowler} — sails over the rope!`,
      `BOOM! ${ball.batter} sends ${ball.bowler} downtown for a towering six!`,
    ], seed);
  }
  if (ball.runsBatter === 4) {
    return pick([
      `FOUR! ${ball.batter} threads the gap off ${ball.bowler} — races away to the fence!`,
      `Cracked! ${ball.batter} punches ${ball.bowler} crisply to the boundary for four.`,
      `FOUR runs! Pure timing from ${ball.batter} against ${ball.bowler}.`,
    ], seed);
  }
  if (ball.runsBatter === 3) {
    return `Superb placement by ${ball.batter} off ${ball.bowler} — hard running earns 3 runs!`;
  }
  if (ball.runsBatter === 2) {
    return pick([
      `${ball.batter} flicks ${ball.bowler} into the deep and sprints back for two.`,
      `Good running! ${ball.batter} collects a quick brace off ${ball.bowler}.`,
    ], seed);
  }
  if (ball.runsBatter === 1) {
    return pick([
      `${ball.batter} nudges ${ball.bowler} into the gap for a smart single.`,
      `Rotated strike — ${ball.batter} taps ${ball.bowler} for one.`,
      `Easy single for ${ball.batter} off ${ball.bowler}, keeping the scoreboard ticking.`,
    ], seed);
  }
  return pick([
    `DOT ball! Tight line from ${ball.bowler}, ${ball.batter} plays it back carefully.`,
    `No run! ${ball.bowler} keeps ${ball.batter} quiet with good discipline.`,
    `Beaten! Cracking delivery from ${ball.bowler} whistles past ${ball.batter}'s edge.`,
  ], seed);
}

export async function generateAICommentary(ball) {
  if (!isLlmConfigured()) {
    return null;
  }
  const ballFact = {
    over: ball.overDisplay || `${Math.max(0, ball.over - 1)}.${ball.legalBallInOver}`,
    innings: ball.innings,
    batter: ball.batter,
    bowler: ball.bowler,
    runsBatter: ball.runsBatter,
    runsExtras: ball.runsExtras,
    runsTotal: ball.runsTotal,
    extraType: ball.extraType || 'none',
    isWicket: Boolean(ball.isWicket),
    wicketType: ball.wicketType || 'none',
    dismissedBatter: ball.dismissedBatter || null,
    shotType: ball.shotType || null,
  };

  const text = await callLlm({
    systemPrompt:
      'You are a crisp T20 cricket commentator. Write EXACTLY ONE lively commentary line (max 22 words) strictly from the provided ball JSON. Never invent player stats, previous scores, speeds, distances, or crowd sizes.',
    userPrompt: `Ball event JSON: ${JSON.stringify(ballFact)}`,
    temperature: 0.45,
    maxTokens: 60,
  });

  if (!text) return null;
  const cleaned = text.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
  if (!cleaned || cleaned.length > 220) return null;
  return { commentary: cleaned, source: config.ai.provider };
}

// ---------------------------------------------------------------------------
// 2. Chat Moderation (fast rules + optional LLM nuance check)
// ---------------------------------------------------------------------------
export async function moderateChat(text) {
  const raw = String(text || '').trim();
  if (!raw) {
    return { allowed: false, reason: 'empty_message', source: 'local' };
  }

  const normalized = normalizeForModeration(raw);
  for (const rule of MODERATION_PATTERNS) {
    if (rule.regex.test(raw) || rule.regex.test(normalized)) {
      return {
        allowed: false,
        reason: `Blocked by moderation (${rule.reason}). Please keep fan chat respectful.`,
        category: rule.reason,
        source: 'local',
      };
    }
  }

  if (isLlmConfigured()) {
    const verdict = await callLlm({
      systemPrompt:
        'You are a sports fan chat moderator. Reply ONLY with valid JSON: {"allowed": true} or {"allowed": false, "reason": "short reason"}. Allow normal excited cricket banter (e.g., "killer yorker", "smash him", "go India"). Block abuse, insults, slurs, harassment, hate speech, threats, sexual content, or spam.',
      userPrompt: `Message: ${JSON.stringify(raw)}`,
      temperature: 0,
      maxTokens: 50,
    });
    if (verdict) {
      try {
        const jsonMatch = verdict.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          if (parsed.allowed === false) {
            return {
              allowed: false,
              reason: parsed.reason || 'Blocked by AI moderation. Please keep fan chat respectful.',
              category: 'ai_moderation',
              source: config.ai.provider,
            };
          }
        }
      } catch {
        // Ignore unparseable LLM moderation response and fall through to allowed
      }
    }
  }

  return { allowed: true, reason: null, source: isLlmConfigured() ? config.ai.provider : 'local' };
}

// ---------------------------------------------------------------------------
// 3. Grounded "Ask the match" Q&A with anti-hallucination numeric verifier
// ---------------------------------------------------------------------------
const OUT_OF_SCOPE_PATTERNS = [
  /\b(weather|rain|temperature|forecast|humidity|wind\s+speed)\b/i,
  /\b(ticket|price|salary|net\s+worth|contract|auction\s+price|paid|fee|money|income|wife|girlfriend|married|age|birthday|height|born)\b/i,
  /\b(world\s+cup\s+19|world\s+cup\s+20(?!26)|last\s+year|next\s+match|next\s+week|schedule|fixture|ranking|icc\s+rank|head\s+to\s+head|career\s+runs|career\s+wickets|all-time)\b/i,
  /\b(who\s+will\s+win\s+guaranteed|bet|odds|dream11|fantasy\s+tip|stock|crypto|bitcoin|recipe|president|prime\s+minister|capital\s+of|code\s+me|write\s+a\s+poem|joke)\b/i,
  /\b(injury\s+update|umpire\s+bias|fixed|bribe|dressing\s+room|pitch\s+report\s+before)\b/i,
];

function buildFactsSnapshot(scoreboard, match, inningsSummaries = []) {
  const i1 = scoreboard.innings1;
  const i2 = scoreboard.innings2;
  const active = scoreboard.innings === 2 ? i2 : i1;
  const allBatters = [...i1.batters, ...i2.batters];
  const allBowlers = [...i1.bowlers, ...i2.bowlers];

  const topScorer = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const topWicketTaker =
    [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;
  const mostSixes = [...allBatters].sort((a, b) => b.sixes - a.sixes || b.runs - a.runs)[0] || null;
  const mostFours = [...allBatters].sort((a, b) => b.fours - a.fours || b.runs - a.runs)[0] || null;
  const bestEconomy =
    [...allBowlers]
      .filter((b) => b.legalBalls >= 6)
      .sort((a, b) => a.economy - b.economy || b.wickets - a.wickets)[0] || null;

  return {
    match: {
      id: match.id,
      title: match.title,
      venue: `${match.venue}, ${match.city}`,
      toss: match.toss,
      status: scoreboard.status,
      oversPerInnings: scoreboard.oversPerInnings,
      winner: scoreboard.winner,
      resultText: scoreboard.resultText,
    },
    live: {
      innings: scoreboard.innings,
      battingTeam: scoreboard.battingTeam?.name,
      battingTeamCode: scoreboard.battingTeam?.code,
      bowlingTeam: scoreboard.bowlingTeam?.name,
      score: `${scoreboard.runs}/${scoreboard.wickets}`,
      runs: scoreboard.runs,
      wickets: scoreboard.wickets,
      overs: scoreboard.overs,
      legalBalls: scoreboard.legalBalls,
      runRate: scoreboard.runRate,
      target: scoreboard.target,
      requiredRuns: scoreboard.requiredRuns,
      requiredRunRate: scoreboard.requiredRunRate,
      ballsRemaining: scoreboard.ballsRemaining,
      striker: scoreboard.striker,
      nonStriker: scoreboard.nonStriker,
      currentBowler: scoreboard.currentBowler,
      partnership: scoreboard.partnership,
      lastBall: scoreboard.recentBalls?.[scoreboard.recentBalls.length - 1] || null,
    },
    totals: {
      fours: i1.fours + i2.fours,
      sixes: i1.sixes + i2.sixes,
      dots: i1.dots + i2.dots,
      extras: i1.extras.total + i2.extras.total,
    },
    leaders: {
      topScorer,
      topWicketTaker,
      mostSixes: mostSixes && mostSixes.sixes > 0 ? mostSixes : null,
      mostFours: mostFours && mostFours.fours > 0 ? mostFours : null,
      bestEconomy,
    },
    innings1: {
      team: i1.team?.name,
      teamCode: i1.team?.code,
      runs: i1.runs,
      wickets: i1.wickets,
      overs: i1.overs,
      runRate: i1.runRate,
      fours: i1.fours,
      sixes: i1.sixes,
      extras: i1.extras,
      topScorer: i1.topScorer,
      topWicketTaker: i1.topWicketTaker,
      overSummaries: i1.overSummaries.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        bowler: o.bowler,
        bucket: o.bucket,
      })),
      fallOfWickets: i1.fallOfWickets,
      batters: i1.batters,
      bowlers: i1.bowlers,
    },
    innings2: {
      team: i2.team?.name,
      teamCode: i2.team?.code,
      runs: i2.runs,
      wickets: i2.wickets,
      overs: i2.overs,
      runRate: i2.runRate,
      target: i2.target,
      requiredRuns: i2.requiredRuns,
      requiredRunRate: i2.requiredRunRate,
      fours: i2.fours,
      sixes: i2.sixes,
      extras: i2.extras,
      topScorer: i2.topScorer,
      topWicketTaker: i2.topWicketTaker,
      overSummaries: i2.overSummaries.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        bowler: o.bowler,
        bucket: o.bucket,
      })),
      fallOfWickets: i2.fallOfWickets,
      batters: i2.batters,
      bowlers: i2.bowlers,
    },
    activeInnings: {
      runs: active.runs,
      wickets: active.wickets,
      overs: active.overs,
      extras: active.extras,
      overSummaries: active.overSummaries.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        bowler: o.bowler,
      })),
    },
    summaries: inningsSummaries.map((s) => ({
      innings: s.innings,
      teamCode: s.teamCode,
      summary: s.summary,
      highlights: s.highlights,
    })),
  };
}

function collectAllowedNumbers(value, set = new Set()) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    set.add(String(value));
    if (!Number.isInteger(value)) {
      set.add(String(Math.round(value)));
      set.add(value.toFixed(1));
      set.add(value.toFixed(2));
    }
    return set;
  }
  if (typeof value === 'string') {
    const matches = value.match(/\d+(?:\.\d+)?/g);
    if (matches) matches.forEach((m) => set.add(m));
    return set;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectAllowedNumbers(item, set));
    return set;
  }
  if (value && typeof value === 'object') {
    Object.values(value).forEach((v) => collectAllowedNumbers(v, set));
  }
  return set;
}

function verifyNumbersGrounded(answerText, facts) {
  const allowed = collectAllowedNumbers(facts);
  // Allow common structural numbers (innings 1/2, over ordinals like 1st/2nd, 6 balls per over)
  ['0', '1', '2', '3', '4', '5', '6'].forEach((n) => allowed.add(n));
  const found = answerText.match(/\d+(?:\.\d+)?/g) || [];
  for (const token of found) {
    if (!allowed.has(token)) {
      const normalized = String(Number(token));
      if (!allowed.has(normalized)) {
        return { grounded: false, suspectNumber: token };
      }
    }
  }
  return { grounded: true, suspectNumber: null };
}

function answerDeterministically(question, facts) {
  const q = String(question || '').trim().toLowerCase();
  if (!q) {
    return {
      answer: 'Please ask a question about the current match — for example: "Who is the top scorer?" or "What is the run rate?"',
      grounded: true,
      refused: true,
      sources: [],
    };
  }

  // Check out-of-scope / unanswerable questions
  for (const pattern of OUT_OF_SCOPE_PATTERNS) {
    if (pattern.test(q)) {
      return {
        answer:
          "I can't answer that because it isn't in the recorded match data. I only answer questions grounded in this match's ball-by-ball stats (scores, batters, bowlers, overs, run rate, wickets, boundaries, extras, toss, and venue).",
        grounded: true,
        refused: true,
        sources: ['guardrail:out_of_scope'],
      };
    }
  }

  const totalBallsBowled =
    facts.innings1.overSummaries.length + facts.innings2.overSummaries.length;
  if (
    totalBallsBowled === 0 &&
    !q.includes('venue') &&
    !q.includes('where') &&
    !q.includes('toss') &&
    !q.includes('who is playing') &&
    !q.includes('teams')
  ) {
    return {
      answer: 'No deliveries have been bowled yet in this match cycle, so there are no live stats available yet.',
      grounded: true,
      refused: false,
      sources: ['match:empty'],
    };
  }

  // Venue / Toss / Teams
  if (/\b(venue|stadium|where|city|ground)\b/.test(q)) {
    return {
      answer: `This match (${facts.match.title}) is being played at ${facts.match.venue}.`,
      grounded: true,
      refused: false,
      sources: ['match.venue'],
    };
  }
  if (/\b(toss|elected|chose)\b/.test(q)) {
    return {
      answer: `${facts.match.toss}.`,
      grounded: true,
      refused: false,
      sources: ['match.toss'],
    };
  }

  // Player-specific lookup (matches batter or bowler name or surname)
  const allBatters = [...facts.innings1.batters, ...facts.innings2.batters];
  const allBowlers = [...facts.innings1.bowlers, ...facts.innings2.bowlers];
  const matchedBatter = allBatters.find((b) => {
    const parts = b.name.toLowerCase().split(/\s+/);
    return q.includes(b.name.toLowerCase()) || parts.some((p) => p.length >= 4 && q.includes(p));
  });
  const matchedBowler = allBowlers.find((b) => {
    const parts = b.name.toLowerCase().split(/\s+/);
    return q.includes(b.name.toLowerCase()) || parts.some((p) => p.length >= 4 && q.includes(p));
  });

  if (matchedBatter && (!matchedBowler || /\b(run|score|bat|six|four|strike|out|dismiss|how many)\b/.test(q))) {
    const status = matchedBatter.isOut ? `out (${matchedBatter.dismissal})` : 'not out';
    return {
      answer: `${matchedBatter.name} has scored ${matchedBatter.runs} runs off ${matchedBatter.balls} balls (${matchedBatter.fours} fours, ${matchedBatter.sixes} sixes, SR ${matchedBatter.strikeRate}) and is ${status}.`,
      grounded: true,
      refused: false,
      sources: [`batter:${matchedBatter.name}`],
    };
  }
  if (matchedBowler) {
    return {
      answer: `${matchedBowler.name} has bowling figures of ${matchedBowler.wickets}/${matchedBowler.runs} in ${matchedBowler.overs} overs (economy ${matchedBowler.economy}, ${matchedBowler.dots} dot balls).`,
      grounded: true,
      refused: false,
      sources: [`bowler:${matchedBowler.name}`],
    };
  }

  // Top scorer
  if (/\b(top\s*scorer|highest\s*scorer|leading\s*run|most\s*runs|who\s*scored\s*most|best\s*batter|top\s*bat)\b/.test(q)) {
    const ts = facts.leaders.topScorer;
    if (!ts) {
      return { answer: 'No batter has recorded a score yet.', grounded: true, refused: false, sources: ['leaders.topScorer'] };
    }
    return {
      answer: `The top scorer so far is ${ts.name} with ${ts.runs} runs off ${ts.balls} balls (${ts.fours} fours, ${ts.sixes} sixes, SR ${ts.strikeRate}).`,
      grounded: true,
      refused: false,
      sources: ['leaders.topScorer'],
    };
  }

  // Top wicket taker
  if (/\b(top\s*wicket|most\s*wicket|leading\s*wicket|best\s*bowler|purple\s*cap|highest\s*wicket|who\s*took\s*most\s*wicket)\b/.test(q)) {
    const tw = facts.leaders.topWicketTaker;
    if (!tw || tw.wickets === 0) {
      return { answer: 'No wickets have been taken by bowlers yet in this match cycle.', grounded: true, refused: false, sources: ['leaders.topWicketTaker'] };
    }
    return {
      answer: `The leading wicket-taker is ${tw.name} with ${tw.wickets} wicket${tw.wickets === 1 ? '' : 's'} for ${tw.runs} runs in ${tw.overs} overs (economy ${tw.economy}).`,
      grounded: true,
      refused: false,
      sources: ['leaders.topWicketTaker'],
    };
  }

  // Best economy
  if (/\b(economy|most\s*economical|cheapest\s*bowler)\b/.test(q)) {
    const be = facts.leaders.bestEconomy;
    if (!be) {
      return { answer: 'No bowler has completed at least 1 over yet to compare economy rates.', grounded: true, refused: false, sources: ['leaders.bestEconomy'] };
    }
    return {
      answer: `The best economy rate (min 1 over) belongs to ${be.name} with ${be.economy} (${be.wickets}/${be.runs} in ${be.overs} overs).`,
      grounded: true,
      refused: false,
      sources: ['leaders.bestEconomy'],
    };
  }

  // Sixes / fours / boundaries
  if (/\b(six|sixes|6s|maximum)\b/.test(q)) {
    const ms = facts.leaders.mostSixes;
    if (!ms) {
      return { answer: `There have been ${facts.totals.sixes} sixes hit in the match so far.`, grounded: true, refused: false, sources: ['totals.sixes'] };
    }
    return {
      answer: `${facts.totals.sixes} sixes have been hit in the match so far. ${ms.name} leads with ${ms.sixes} six${ms.sixes === 1 ? '' : 'es'}.`,
      grounded: true,
      refused: false,
      sources: ['totals.sixes', 'leaders.mostSixes'],
    };
  }
  if (/\b(four|fours|4s|boundar)\b/.test(q)) {
    const mf = facts.leaders.mostFours;
    const totalBoundaries = facts.totals.fours + facts.totals.sixes;
    if (!mf) {
      return { answer: `So far there are ${facts.totals.fours} fours and ${facts.totals.sixes} sixes (${totalBoundaries} total boundaries).`, grounded: true, refused: false, sources: ['totals.fours', 'totals.sixes'] };
    }
    return {
      answer: `There have been ${facts.totals.fours} fours and ${facts.totals.sixes} sixes (${totalBoundaries} boundaries total). ${mf.name} has hit the most fours with ${mf.fours}.`,
      grounded: true,
      refused: false,
      sources: ['totals.fours', 'leaders.mostFours'],
    };
  }

  // Over-specific lookup ("over 2", "2nd over", "last over")
  const overMatch = q.match(/(?:over\s*(\d+)|(\d+)(?:st|nd|rd|th)\s*over)/i);
  if (overMatch) {
    const ovNum = Number(overMatch[1] || overMatch[2]);
    const targetInnings = q.includes('innings 1') || q.includes('first innings')
      ? facts.innings1
      : q.includes('innings 2') || q.includes('second innings')
        ? facts.innings2
        : facts.activeInnings;
    const ov = targetInnings.overSummaries.find((o) => o.over === ovNum);
    if (!ov) {
      return { answer: `Over ${ovNum} has not been bowled yet in that innings.`, grounded: true, refused: false, sources: ['overSummaries'] };
    }
    return {
      answer: `In over ${ov.over}, ${ov.runs} run${ov.runs === 1 ? '' : 's'} came off ${ov.bowler} with ${ov.wickets} wicket${ov.wickets === 1 ? '' : 's'}.`,
      grounded: true,
      refused: false,
      sources: [`over:${ov.over}`],
    };
  }
  if (/\b(last\s*over|previous\s*over|recent\s*over)\b/.test(q)) {
    const overs = facts.activeInnings.overSummaries;
    const lastOv = overs[overs.length - 1];
    if (lastOv) {
      return {
        answer: `In the most recent over (Over ${lastOv.over}, bowled by ${lastOv.bowler}), ${lastOv.runs} run${lastOv.runs === 1 ? '' : 's'} were scored with ${lastOv.wickets} wicket${lastOv.wickets === 1 ? '' : 's'}.`,
        grounded: true,
        refused: false,
        sources: [`over:${lastOv.over}`],
      };
    }
  }

  // Fall of wickets / wickets list
  if (/\b(wicket|fall\s*of\s*wicket|fow|who\s*got\s*out|dismiss)\b/.test(q)) {
    const fow = [...facts.innings1.fallOfWickets, ...facts.innings2.fallOfWickets];
    if (fow.length === 0) {
      return { answer: 'No wickets have fallen yet in this match cycle.', grounded: true, refused: false, sources: ['fallOfWickets'] };
    }
    const list = fow.slice(-5).map((f) => `${f.batter} (${f.runs}/${f.wicket} at ${f.overs}, ${f.wicketType})`).join('; ');
    return {
      answer: `${fow.length} wicket${fow.length === 1 ? '' : 's'} recorded so far. Latest: ${list}.`,
      grounded: true,
      refused: false,
      sources: ['fallOfWickets'],
    };
  }

  // Target / Chase / Required run rate
  if (/\b(target|need|require|rrr|chase|win|equation)\b/.test(q)) {
    if (facts.live.innings === 2 && facts.live.target !== null) {
      if (facts.match.resultText) {
        return {
          answer: `Match result: ${facts.match.resultText}`,
          grounded: true,
          refused: false,
          sources: ['match.resultText'],
        };
      }
      return {
        answer: `${facts.live.battingTeam} are chasing ${facts.live.target}. They need ${facts.live.requiredRuns} runs off ${facts.live.ballsRemaining} legal balls (RRR ${facts.live.requiredRunRate}).`,
        grounded: true,
        refused: false,
        sources: ['live.target', 'live.requiredRuns', 'live.requiredRunRate'],
      };
    }
    return {
      answer: `Innings 1 is still underway (${facts.live.battingTeam} ${facts.live.score} in ${facts.live.overs} overs), so the target has not been set yet.`,
      grounded: true,
      refused: false,
      sources: ['live.score'],
    };
  }

  // Extras
  if (/\b(extra|wide|no\s*ball|bye|leg\s*bye)\b/.test(q)) {
    const ex = facts.activeInnings.extras;
    return {
      answer: `In the current innings, there are ${ex.total} extras (${ex.wide} wide, ${ex.no_ball} no-ball, ${ex.bye} bye, ${ex.leg_bye} leg-bye). Match total extras: ${facts.totals.extras}.`,
      grounded: true,
      refused: false,
      sources: ['extras'],
    };
  }

  // Current batters / crease / partnership
  if (/\b(partnership|crease|batting\s*now|striker|who\s*is\s*batting|who\s*is\s*bowling|current\s*bowler)\b/.test(q)) {
    const parts = [];
    if (facts.live.striker) {
      parts.push(`${facts.live.striker.name} is on ${facts.live.striker.runs} (${facts.live.striker.balls})`);
    }
    if (facts.live.nonStriker) {
      parts.push(`${facts.live.nonStriker.name} on ${facts.live.nonStriker.runs} (${facts.live.nonStriker.balls})`);
    }
    if (facts.live.currentBowler) {
      parts.push(`${facts.live.currentBowler.name} is bowling (${facts.live.currentBowler.wickets}/${facts.live.currentBowler.runs} in ${facts.live.currentBowler.overs})`);
    }
    if (facts.live.partnership) {
      parts.push(`partnership is ${facts.live.partnership.runs} runs off ${facts.live.partnership.balls} balls`);
    }
    return {
      answer: parts.length > 0 ? `${parts.join(', ')}.` : 'Current crease data is not available yet.',
      grounded: true,
      refused: false,
      sources: ['live.striker', 'live.currentBowler', 'live.partnership'],
    };
  }

  // Run rate / Current score / Summary
  if (/\b(score|run\s*rate|crr|over|how\s*is|summary|status|update|happening)\b/.test(q)) {
    const base = `${facts.live.battingTeam} are ${facts.live.score} in ${facts.live.overs} overs (CRR ${facts.live.runRate}).`;
    const chase =
      facts.live.innings === 2 && facts.live.target !== null
        ? ` Target: ${facts.live.target}, needing ${facts.live.requiredRuns} off ${facts.live.ballsRemaining} balls (RRR ${facts.live.requiredRunRate}).`
        : '';
    const ts = facts.leaders.topScorer
      ? ` Top scorer: ${facts.leaders.topScorer.name} (${facts.leaders.topScorer.runs} off ${facts.leaders.topScorer.balls}).`
      : '';
    return {
      answer: `${base}${chase}${ts}`,
      grounded: true,
      refused: false,
      sources: ['live.score', 'live.runRate', 'leaders.topScorer'],
    };
  }

  // Honest refusal for anything outside recorded stats
  return {
    answer:
      "I don't have enough data to answer that question from the match record. Try asking about the score, run rate, top scorer, leading wicket-taker, boundaries, extras, target, fall of wickets, toss, venue, or a specific player or over.",
    grounded: true,
    refused: true,
    sources: ['guardrail:unknown_query'],
  };
}

export async function answerMatchQuestion(question, scoreboard, match, inningsSummaries = []) {
  const facts = buildFactsSnapshot(scoreboard, match, inningsSummaries);
  const q = String(question || '').trim();

  // Always check explicit out-of-scope questions BEFORE calling any LLM
  for (const pattern of OUT_OF_SCOPE_PATTERNS) {
    if (pattern.test(q)) {
      return {
        answer:
          "I can't answer that because it isn't in the recorded match data. I only answer questions grounded in this match's stored ball-by-ball statistics.",
        grounded: true,
        refused: true,
        source: 'guardrail',
        sources: ['guardrail:out_of_scope'],
      };
    }
  }

  // Use LLM if configured, with strict JSON grounding + numeric anti-hallucination verifier
  if (isLlmConfigured()) {
    const llmAnswer = await callLlm({
      systemPrompt:
        'You are "Ask the Match", a strictly grounded cricket stats assistant. ' +
        'Rules: (1) Answer in 1-2 short sentences using ONLY numbers and facts explicitly present in the JSON below. ' +
        '(2) NEVER invent, calculate new unseen statistics, guess, or extrapolate any number. ' +
        '(3) If the JSON does not contain enough information to answer the question, explicitly refuse and say the recorded match data does not have that information.',
      userPrompt: `Question: ${q}\n\nVerified Match JSON:\n${JSON.stringify(facts)}`,
      temperature: 0,
      maxTokens: 140,
    });

    if (llmAnswer) {
      const check = verifyNumbersGrounded(llmAnswer, facts);
      if (check.grounded) {
        return {
          answer: llmAnswer,
          grounded: true,
          refused: /don't have|cannot answer|can't answer|not in the recorded|no data/i.test(llmAnswer),
          source: config.ai.provider,
          sources: ['verified_match_db', config.ai.provider],
        };
      }
      // LLM emitted an ungrounded number → reject and fall back to verified deterministic answer
      console.warn(`[ai:ask] Blocked ungrounded number "${check.suspectNumber}" from LLM output; using deterministic fallback.`);
    }
  }

  const localResult = answerDeterministically(q, facts);
  return {
    ...localResult,
    source: 'local_grounded',
  };
}

// ---------------------------------------------------------------------------
// 4. G2: Innings Summary with 3 Grounded Highlights
// ---------------------------------------------------------------------------
export async function generateInningsSummary({ inningsNumber, teamName, teamCode, inningsStats, target = null }) {
  const bestOver = [...inningsStats.overSummaries].sort((a, b) => b.runs - a.runs)[0] || null;
  const topBat = inningsStats.topScorer;
  const topBowl = inningsStats.topWicketTaker;

  const fallbackHighlights = [
    topBat
      ? `${topBat.name} led the batting with ${topBat.runs} off ${topBat.balls} balls (${topBat.fours}×4, ${topBat.sixes}×6, SR ${topBat.strikeRate}).`
      : `Team posted ${inningsStats.runs}/${inningsStats.wickets} in ${inningsStats.overs} overs.`,
    topBowl && topBowl.wickets > 0
      ? `${topBowl.name} starred with the ball taking ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs (econ ${topBowl.economy}).`
      : `Bowlers conceded ${inningsStats.extras.total} extras while striking ${inningsStats.wickets} time${inningsStats.wickets === 1 ? '' : 's'}.`,
    bestOver
      ? `Momentum peaked in Over ${bestOver.over} as ${bestOver.runs} run${bestOver.runs === 1 ? '' : 's'} came off ${bestOver.bowler}.`
      : `Total boundaries hit: ${inningsStats.fours} fours and ${inningsStats.sixes} sixes.`,
  ];

  const fallbackSummary =
    inningsNumber === 1
      ? `${teamName} finished on ${inningsStats.runs}/${inningsStats.wickets} (${inningsStats.overs} ov, CRR ${inningsStats.runRate}), setting a target of ${inningsStats.runs + 1}.`
      : `${teamName} finished on ${inningsStats.runs}/${inningsStats.wickets} (${inningsStats.overs} ov, CRR ${inningsStats.runRate})${
          target ? ` chasing ${target}` : ''
        }.`;

  if (!isLlmConfigured()) {
    return {
      summary: fallbackSummary,
      highlights: fallbackHighlights,
      source: 'local_grounded',
    };
  }

  const facts = {
    innings: inningsNumber,
    teamName,
    teamCode,
    runs: inningsStats.runs,
    wickets: inningsStats.wickets,
    overs: inningsStats.overs,
    runRate: inningsStats.runRate,
    target,
    fours: inningsStats.fours,
    sixes: inningsStats.sixes,
    topBat,
    topBowl,
    bestOver,
    extras: inningsStats.extras.total,
  };

  const text = await callLlm({
    systemPrompt:
      'Summarize a completed cricket innings strictly from the JSON facts. Return valid JSON ONLY: {"summary":"one crisp sentence","highlights":["highlight 1","highlight 2","highlight 3"]}. Never invent any number.',
    userPrompt: JSON.stringify(facts),
    temperature: 0.25,
    maxTokens: 200,
  });

  if (text) {
    try {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (
          typeof parsed.summary === 'string' &&
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3 &&
          verifyNumbersGrounded(parsed.summary + ' ' + parsed.highlights.join(' '), facts).grounded
        ) {
          return {
            summary: parsed.summary.trim(),
            highlights: parsed.highlights.map((h) => String(h).trim()),
            source: config.ai.provider,
          };
        }
      }
    } catch {
      // fall through to deterministic summary
    }
  }

  return {
    summary: fallbackSummary,
    highlights: fallbackHighlights,
    source: 'local_grounded',
  };
}

export function getAiStatus() {
  return {
    provider: config.ai.provider,
    llmEnabled: isLlmConfigured(),
    model:
      config.ai.provider === 'gemini'
        ? config.ai.geminiModel
        : config.ai.provider === 'groq'
          ? config.ai.groqModel
          : config.ai.provider === 'openai'
            ? config.ai.openaiModel
            : config.ai.provider === 'openrouter'
              ? config.ai.openrouterModel
              : 'deterministic-grounded',
  };
}
