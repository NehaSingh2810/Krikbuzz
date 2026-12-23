import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BallEvent,
  ChatMessage,
  ConnectionState,
  InningsSummary,
  LeaderboardEntry,
  MatchInfo,
  Scoreboard,
} from '../types';

const cacheKeyFor = (matchId: string) => `krikbuzz_offline_snapshot_${matchId}`;

interface CachedSnapshot {
  match: MatchInfo;
  scoreboard: Scoreboard;
  balls: BallEvent[];
  summaries: InningsSummary[];
  savedAt: string;
}

function readCachedSnapshot(matchId: string): CachedSnapshot | null {
  try {
    const raw = localStorage.getItem(cacheKeyFor(matchId));
    return raw ? (JSON.parse(raw) as CachedSnapshot) : null;
  } catch {
    return null;
  }
}

function writeCachedSnapshot(matchId: string, data: CachedSnapshot) {
  try {
    localStorage.setItem(cacheKeyFor(matchId), JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

export interface LiveToast {
  id: number;
  kind: 'wicket' | 'six' | 'four' | 'info' | 'scored';
  title: string;
  body: string;
}

export function useMatchSocket(
  matchId: string,
  options: {
    onWicket?: (ball: BallEvent) => void;
    onSix?: (ball: BallEvent) => void;
    onFour?: (ball: BallEvent) => void;
    onScored?: (info: { over: number; innings: number; actualRuns: number; actualBucket: string }) => void;
  } = {}
) {
  const cached = readCachedSnapshot(matchId);
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    navigator.onLine ? 'connecting' : 'offline'
  );
  const [match, setMatch] = useState<MatchInfo | null>(cached?.match || null);
  const [scoreboard, setScoreboard] = useState<Scoreboard | null>(cached?.scoreboard || null);
  const [balls, setBalls] = useState<BallEvent[]>(cached?.balls || []);
  const [summaries, setSummaries] = useState<InningsSummary[]>(cached?.summaries || []);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [lastUpdatedOffline, setLastUpdatedOffline] = useState<string | null>(
    cached?.savedAt || null
  );
  const [replayedCount, setReplayedCount] = useState(0);
  const [lastEventFlash, setLastEventFlash] = useState<'wicket' | 'six' | 'four' | null>(null);
  const [toast, setToast] = useState<LiveToast | null>(null);
  const [pubsubMode, setPubsubMode] = useState<string>('memory');
  const [loading, setLoading] = useState(!cached);

  const lastSeqRef = useRef<number>(cached?.scoreboard?.lastSeq || 0);
  const seenSeqsRef = useRef<Set<number>>(new Set((cached?.balls || []).map((b) => b.seq)));
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const backoffRef = useRef<number>(600);
  const isReconnectRef = useRef<boolean>(false);
  const isReplayingRef = useRef<boolean>(false);
  const flashTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const showToast = useCallback((kind: LiveToast['kind'], title: string, body: string) => {
    setToast({ id: Date.now() + Math.random(), kind, title, body });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const triggerFlash = useCallback((kind: 'wicket' | 'six' | 'four') => {
    setLastEventFlash(null);
    requestAnimationFrame(() => {
      setLastEventFlash(kind);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => setLastEventFlash(null), 1000);
    });
  }, []);

  const persistSnapshot = useCallback(
    (m: MatchInfo | null, sb: Scoreboard | null, bList: BallEvent[], sumList: InningsSummary[]) => {
      if (!m || !sb) return;
      const savedAt = new Date().toISOString();
      writeCachedSnapshot(matchId, {
        match: m,
        scoreboard: sb,
        balls: bList.slice(0, 40),
        summaries: sumList,
        savedAt,
      });
      setLastUpdatedOffline(savedAt);
    },
    [matchId]
  );

  // Refs for latest state inside socket listener
  const matchRef = useRef<MatchInfo | null>(match);
  matchRef.current = match;
  const summariesRef = useRef<InningsSummary[]>(summaries);
  summariesRef.current = summaries;

  const connect = useCallback(() => {
    if (!navigator.onLine) {
      setConnectionState('offline');
      return;
    }

    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const base = `${protocol}//${window.location.host}/ws`;
    const params = new URLSearchParams({ matchId });
    if (isReconnectRef.current && lastSeqRef.current > 0) {
      params.set('since', String(lastSeqRef.current));
      isReplayingRef.current = true;
      setConnectionState('replaying');
    } else {
      isReplayingRef.current = false;
      setConnectionState('connecting');
    }

    const ws = new WebSocket(`${base}?${params.toString()}`);
    wsRef.current = ws;

    ws.onopen = () => {
      backoffRef.current = 600;
      if (!isReconnectRef.current) {
        setConnectionState('live');
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);

        if (msg.type === 'snapshot') {
          const nextMatch = msg.match as MatchInfo;
          const nextSb = msg.scoreboard as Scoreboard;
          const nextBalls = ((msg.recentBalls || []) as BallEvent[]).slice().sort((a, b) => b.seq - a.seq);
          const nextSummaries = (msg.summaries || []) as InningsSummary[];

          setMatch(nextMatch);
          setScoreboard(nextSb);
          setSummaries(nextSummaries);
          setChatMessages((msg.recentChat || []) as ChatMessage[]);
          setLeaderboard((msg.leaderboard || []) as LeaderboardEntry[]);
          if (msg.pubsubMode) setPubsubMode(String(msg.pubsubMode));

          // When reconnecting with since=, keep existing balls and let replay fill gaps!
          if (!isReconnectRef.current) {
            setBalls(nextBalls);
            seenSeqsRef.current = new Set(nextBalls.map((b) => b.seq));
            lastSeqRef.current = Math.max(lastSeqRef.current, Number(nextSb?.lastSeq || 0));
            setConnectionState('live');
          }
          setLoading(false);
          persistSnapshot(nextMatch, nextSb, nextBalls, nextSummaries);
          return;
        }

        if (msg.type === 'sync_reset') {
          const nextLastSeq = Math.max(0, Number(msg.lastSeq || 0));
          lastSeqRef.current = nextLastSeq;
          isReconnectRef.current = false;
          // Refresh feed from snapshot on next reload if needed, keep current scoreboard
          showToast('info', 'Scoreboard Resynced', 'Match sequence was reset on the server — synced to live.');
          return;
        }

        if (msg.type === 'replay_complete') {
          isReplayingRef.current = false;
          isReconnectRef.current = false;
          setReplayedCount(Number(msg.replayedCount || 0));
          setConnectionState('live');
          if (Number(msg.replayedCount || 0) > 0) {
            showToast(
              'info',
              'Caught up!',
              `Replayed ${msg.replayedCount} missed ball${msg.replayedCount === 1 ? '' : 's'} in order.`
            );
          }
          return;
        }

        if (msg.type === 'ball') {
          const ball = msg as BallEvent & { scoreboard?: Scoreboard };
          const isNew = !seenSeqsRef.current.has(ball.seq);

          if (ball.seq > lastSeqRef.current) {
            lastSeqRef.current = ball.seq;
          }

          if (ball.scoreboard) {
            setScoreboard(ball.scoreboard);
          }

          if (isNew) {
            seenSeqsRef.current.add(ball.seq);
            setBalls((prev) => {
              const next = [ball, ...prev].sort((a, b) => b.seq - a.seq).slice(0, 80);
              persistSnapshot(matchRef.current, ball.scoreboard || null, next, summariesRef.current);
              return next;
            });

            // Only fire live celebration effects after replay finishes
            if (!msg.replaying && !isReplayingRef.current) {
              if (ball.isWicket) {
                triggerFlash('wicket');
                showToast(
                  'wicket',
                  `WICKET! ${ball.dismissedBatter || ball.batter}`,
                  ball.commentary
                );
                optionsRef.current.onWicket?.(ball);
              } else if (ball.runsBatter === 6) {
                triggerFlash('six');
                showToast('six', `SIX! ${ball.batter}`, ball.commentary);
                optionsRef.current.onSix?.(ball);
              } else if (ball.runsBatter === 4) {
                triggerFlash('four');
                optionsRef.current.onFour?.(ball);
              }
            }
          }
          return;
        }

        if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq
                ? {
                    ...b,
                    commentary: String(msg.commentary),
                    commentarySource: String(msg.commentarySource || 'ai'),
                  }
                : b
            )
          );
          return;
        }

        if (msg.type === 'chat' && msg.message) {
          const chatMsg = msg.message as ChatMessage;
          setChatMessages((prev) => {
            if (prev.some((m) => m.id === chatMsg.id)) return prev;
            return [...prev, chatMsg].slice(-100);
          });
          return;
        }

        if (msg.type === 'leaderboard' && Array.isArray(msg.leaderboard)) {
          setLeaderboard(msg.leaderboard as LeaderboardEntry[]);
          if (typeof msg.over === 'number') {
            showToast(
              'scored',
              `Over ${msg.over} scored!`,
              `${msg.actualRuns} runs (${msg.actualBucket}) — leaderboard updated.`
            );
            optionsRef.current.onScored?.({
              over: msg.over,
              innings: msg.innings,
              actualRuns: msg.actualRuns,
              actualBucket: msg.actualBucket,
            });
          }
          return;
        }

        if (msg.type === 'innings_summary' && msg.summary) {
          const s = msg.summary as InningsSummary;
          setSummaries((prev) => {
            const filtered = prev.filter((x) => !(x.cycle === s.cycle && x.innings === s.innings));
            return [...filtered, s].sort((a, b) => a.innings - b.innings);
          });
          showToast('info', `Innings ${s.innings} Summary Ready`, s.summary);
          return;
        }

        if (msg.type === 'match_cycle_reset') {
          const nextSb = msg.scoreboard as Scoreboard;
          setScoreboard(nextSb);
          setSummaries([]);
          setBalls([]);
          seenSeqsRef.current.clear();
          showToast('info', 'New Live Cycle Started', `Cycle #${msg.cycle} is now underway!`);
          return;
        }

        if (msg.type === 'match_complete') {
          if (msg.scoreboard) setScoreboard(msg.scoreboard as Scoreboard);
          showToast('info', 'Match Complete!', String(msg.resultText || 'What a finish!'));
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      wsRef.current = null;
      if (!navigator.onLine) {
        setConnectionState('offline');
        return;
      }
      isReconnectRef.current = true;
      setConnectionState('reconnecting');
      const delay = backoffRef.current;
      backoffRef.current = Math.min(4000, Math.round(delay * 1.6));
      reconnectTimerRef.current = window.setTimeout(connect, delay);
    };

    ws.onerror = () => {
      ws.close();
    };
  }, [matchId, persistSnapshot, showToast, triggerFlash]);

  useEffect(() => {
    // Reset local view when switching matches
    const matchCache = readCachedSnapshot(matchId);
    isReconnectRef.current = false;
    lastSeqRef.current = matchCache?.scoreboard?.lastSeq || 0;
    seenSeqsRef.current = new Set((matchCache?.balls || []).map((b) => b.seq));
    setMatch(matchCache?.match || null);
    setScoreboard(matchCache?.scoreboard || null);
    setBalls(matchCache?.balls || []);
    setSummaries(matchCache?.summaries || []);
    setLastUpdatedOffline(matchCache?.savedAt || null);
    setLoading(!matchCache);

    connect();

    const handleOnline = () => {
      isReconnectRef.current = lastSeqRef.current > 0;
      connect();
    };
    const handleOffline = () => {
      setConnectionState('offline');
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [matchId, connect]);

  const forceReconnectReplay = useCallback(() => {
    isReconnectRef.current = true;
    connect();
  }, [connect]);

  return {
    connectionState,
    match,
    scoreboard,
    balls,
    summaries,
    chatMessages,
    leaderboard,
    loading,
    lastUpdatedOffline,
    replayedCount,
    lastEventFlash,
    toast,
    dismissToast: () => setToast(null),
    pubsubMode,
    forceReconnectReplay,
  };
}
