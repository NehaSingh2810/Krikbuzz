export interface User {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

export interface TeamInfo {
  code: string;
  name: string;
  color: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string;
  order: number;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  dots: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface BallBadge {
  seq: number;
  label: string;
  runsTotal: number;
  isWicket: boolean;
  isLegal: boolean;
  extraType: string | null;
  batterRuns: number;
  innings?: number;
  over?: number;
}

export interface OverSummary {
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  fours: number;
  sixes: number;
  bowler: string;
  balls: BallBadge[];
  completed: boolean;
  bucket: '0-5' | '6-10' | '11+';
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  overs: string;
  batter: string;
  bowler: string;
  wicketType: string;
  seq: number;
}

export interface InningsStats {
  team: TeamInfo;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  maxOvers: number;
  ballsRemaining: number;
  runRate: number;
  target: number | null;
  requiredRuns: number | null;
  requiredRunRate: number | null;
  fours: number;
  sixes: number;
  dots: number;
  extras: {
    total: number;
    wide: number;
    no_ball: number;
    bye: number;
    leg_bye: number;
  };
  batters: BatterStats[];
  bowlers: BowlerStats[];
  overSummaries: OverSummary[];
  runRateSeries: {
    over: number;
    overRuns: number;
    totalRuns: number;
    wickets: number;
    runRate: number;
    bucket: string;
  }[];
  fallOfWickets: FallOfWicket[];
  partnership: { runs: number; balls: number };
  topScorer: BatterStats | null;
  topWicketTaker: BowlerStats | null;
  isComplete: boolean;
}

export interface PredictionSlot {
  innings: number;
  over: number;
  label: string;
}

export interface Scoreboard {
  matchId: string;
  cycle: number;
  status: 'live' | 'scheduled' | 'completed';
  oversPerInnings: number;
  lastSeq: number;
  innings: number;
  battingTeam: TeamInfo;
  bowlingTeam: TeamInfo;
  teamA: TeamInfo;
  teamB: TeamInfo;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRuns: number | null;
  requiredRunRate: number | null;
  ballsRemaining: number;
  currentOver: number;
  currentOverBalls: BallBadge[];
  predictionSlot: PredictionSlot | null;
  startedOvers: Record<number, number[]>;
  striker: BatterStats | null;
  nonStriker: BatterStats | null;
  currentBowler: BowlerStats | null;
  partnership: { runs: number; balls: number };
  winProbability: Record<string, number>;
  topMatchScorer: BatterStats | null;
  topMatchWicketTaker: BowlerStats | null;
  resultText: string | null;
  winner: string | null;
  innings1: InningsStats;
  innings2: InningsStats;
  recentBalls: BallBadge[];
  updatedAt: string;
}

export interface MatchInfo {
  id: string;
  title: string;
  shortTitle: string;
  series: string;
  venue: string;
  city: string;
  toss: string;
  oversPerInnings: number;
  teamA: TeamInfo;
  teamB: TeamInfo;
  status?: string;
  scoreboard?: Scoreboard;
}

export interface BallEvent {
  type: 'ball';
  id: string;
  matchId: string;
  cycle: number;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  legalBallInOver: number;
  overDisplay: string;
  isLegal: boolean;
  runsBatter: number;
  runsExtras: number;
  runsTotal: number;
  extraType: string | null;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  battingTeam: string;
  bowlingTeam: string;
  commentary: string;
  commentarySource: string;
  shotType: string | null;
  eventTag: string | null;
  createdAt: string;
}

export interface InningsSummary {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  teamCode: string;
  summary: string;
  highlights: string[];
  source: string;
  createdAt: string;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: '0-5' | '6-10' | '11+';
  actualRuns: number | null;
  actualBucket: string | null;
  points: number | null;
  status: 'pending' | 'scored';
  createdAt: string;
  scoredAt?: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  totalScored: number;
  totalPredictions: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: 'fan' | 'admin';
  text: string;
  createdAt: string;
}

export interface AskMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  grounded?: boolean;
  refused?: boolean;
  source?: string;
  sources?: string[];
  timestamp: string;
}

export type ConnectionState = 'connecting' | 'live' | 'replaying' | 'reconnecting' | 'offline';
