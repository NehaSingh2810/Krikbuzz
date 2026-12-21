import { useCallback, useEffect, useState } from 'react';
import { Award, CheckCircle2, Clock, Lock, Sparkles, Trophy } from 'lucide-react';
import { api, ApiError } from '../api';
import type { LeaderboardEntry, PredictionRecord, Scoreboard, User } from '../types';

interface Props {
  matchId: string;
  scoreboard: Scoreboard;
  leaderboard: LeaderboardEntry[];
  user: User | null;
  token: string | null;
  onOpenAuth: () => void;
  scoringVersion: number;
}

const BUCKETS: { value: '0-5' | '6-10' | '11+'; title: string; subtitle: string; color: string }[] = [
  {
    value: '0-5',
    title: '0–5',
    subtitle: 'Quiet over',
    color: 'hover:border-slate-400/60 data-[selected=true]:border-slate-300 data-[selected=true]:bg-slate-700/60',
  },
  {
    value: '6-10',
    title: '6–10',
    subtitle: 'Steady over',
    color: 'hover:border-sky-400/60 data-[selected=true]:border-sky-400 data-[selected=true]:bg-sky-500/20',
  },
  {
    value: '11+',
    title: '11+',
    subtitle: 'Big over',
    color: 'hover:border-emerald-400/60 data-[selected=true]:border-emerald-400 data-[selected=true]:bg-emerald-500/20',
  },
];

export function PredictionsPanel({
  matchId,
  scoreboard,
  leaderboard,
  user,
  token,
  onOpenAuth,
  scoringVersion,
}: Props) {
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [selectedInnings, setSelectedInnings] = useState<number>(
    scoreboard.predictionSlot?.innings ?? scoreboard.innings
  );
  const [selectedOver, setSelectedOver] = useState<number>(
    scoreboard.predictionSlot?.over ?? scoreboard.currentOver
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadMine = useCallback(async () => {
    if (!token) {
      setMyPredictions([]);
      return;
    }
    try {
      const res = await api.getMyPredictions(matchId, token);
      setMyPredictions(res.predictions);
    } catch {
      // Ignore silent refresh error
    }
  }, [matchId, token]);

  useEffect(() => {
    loadMine();
  }, [loadMine, scoreboard.cycle, scoringVersion]);

  useEffect(() => {
    if (scoreboard.predictionSlot) {
      const started = scoreboard.startedOvers?.[selectedInnings] || [];
      const alreadyLocked =
        selectedInnings < scoreboard.innings ||
        (selectedInnings === scoreboard.innings && started.includes(selectedOver));
      if (alreadyLocked) {
        setSelectedInnings(scoreboard.predictionSlot.innings);
        setSelectedOver(scoreboard.predictionSlot.over);
      }
    }
  }, [scoreboard.innings, scoreboard.startedOvers, scoreboard.predictionSlot, selectedInnings, selectedOver]);

  const startedForInnings = scoreboard.startedOvers?.[selectedInnings] || [];
  const isTargetLocked =
    scoreboard.status === 'completed' ||
    selectedInnings < scoreboard.innings ||
    (selectedInnings === scoreboard.innings && startedForInnings.includes(selectedOver));

  const existingPick = myPredictions.find(
    (p) => p.innings === selectedInnings && p.over === selectedOver
  );

  const submitPick = async (bucket: '0-5' | '6-10' | '11+') => {
    if (!user || !token) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await api.submitPrediction(matchId, { innings: selectedInnings, over: selectedOver, bucket }, token);
      setFeedback({
        kind: 'ok',
        text: `Locked in "${bucket}" for Innings ${selectedInnings}, Over ${selectedOver}!`,
      });
      await loadMine();
    } catch (err) {
      if (err instanceof ApiError) {
        setFeedback({ kind: 'err', text: err.message });
      } else {
        setFeedback({ kind: 'err', text: 'Failed to submit prediction.' });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Prediction Card */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-amber-400" />
              Predict Next Over Runs
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              <strong className="text-emerald-300">10 pts</strong> exact bucket ·{' '}
              <strong className="text-sky-300">3 pts</strong> adjacent · 1 pick per over
            </p>
          </div>
          {scoreboard.predictionSlot && (
            <button
              type="button"
              onClick={() => {
                setSelectedInnings(scoreboard.predictionSlot!.innings);
                setSelectedOver(scoreboard.predictionSlot!.over);
                setFeedback(null);
              }}
              className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
            >
              Next Open: Inn {scoreboard.predictionSlot.innings} · Ov {scoreboard.predictionSlot.over}
            </button>
          )}
        </div>

        {/* Innings & Over Selector */}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div className="flex rounded-lg border border-slate-800 bg-slate-950/60 p-0.5">
            {[1, 2].map((inn) => (
              <button
                key={inn}
                type="button"
                onClick={() => {
                  setSelectedInnings(inn);
                  setFeedback(null);
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  selectedInnings === inn
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Inn {inn}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: scoreboard.oversPerInnings }, (_, i) => i + 1).map((ov) => {
              const started = scoreboard.startedOvers?.[selectedInnings] || [];
              const locked =
                scoreboard.status === 'completed' ||
                selectedInnings < scoreboard.innings ||
                (selectedInnings === scoreboard.innings && started.includes(ov));
              const picked = myPredictions.find(
                (p) => p.innings === selectedInnings && p.over === ov
              );
              const active = selectedOver === ov;
              return (
                <button
                  key={ov}
                  type="button"
                  onClick={() => {
                    setSelectedOver(ov);
                    setFeedback(null);
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums transition ${
                    active
                      ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
                      : locked
                        ? 'border-slate-800 bg-slate-900/40 text-slate-500'
                        : 'border-slate-700 bg-slate-800/60 text-slate-200 hover:border-slate-500'
                  }`}
                >
                  {locked ? <Lock className="h-2.5 w-2.5" /> : picked ? <CheckCircle2 className="h-2.5 w-2.5 text-emerald-400" /> : null}
                  Ov {ov}
                </button>
              );
            })}
          </div>
        </div>

        {/* Status banner */}
        {!user ? (
          <div className="rounded-xl border border-slate-700/80 bg-slate-950/50 p-3.5 flex flex-wrap items-center justify-between gap-2 mb-3">
            <span className="text-xs text-slate-300">
              Sign in as a fan to lock in your prediction and climb the leaderboard.
            </span>
            <button
              type="button"
              onClick={onOpenAuth}
              className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
            >
              Sign In
            </button>
          </div>
        ) : existingPick ? (
          <div className="mb-3 flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            <span className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              Your pick for Inn {selectedInnings} · Ov {selectedOver}:{' '}
              <strong className="text-white">{existingPick.bucket}</strong>
            </span>
            <span className="tabular-nums font-semibold">
              {existingPick.status === 'scored'
                ? `+${existingPick.points} pts (${existingPick.actualRuns} runs)`
                : 'Pending'}
            </span>
          </div>
        ) : isTargetLocked ? (
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-xs text-slate-300">
            <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            <span>
              Innings {selectedInnings} · Over {selectedOver} is locked because play has already started. Select a future over.
            </span>
          </div>
        ) : null}

        {/* Bucket Buttons */}
        <div className="grid grid-cols-3 gap-2.5">
          {BUCKETS.map((b) => {
            const isSelected = existingPick?.bucket === b.value;
            const disabled = busy || Boolean(existingPick) || (Boolean(user) && isTargetLocked);
            return (
              <button
                key={b.value}
                type="button"
                data-selected={isSelected}
                disabled={disabled}
                onClick={() => submitPick(b.value)}
                className={`rounded-xl border border-slate-700 bg-slate-800/60 py-3 px-2 text-center transition disabled:opacity-45 disabled:cursor-not-allowed ${b.color}`}
              >
                <div className="text-lg font-black text-white tabular-nums">{b.title}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{b.subtitle}</div>
              </button>
            );
          })}
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
              feedback.kind === 'ok'
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* My Picks History */}
      {myPredictions.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/45 p-3.5">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
            My Picks (Cycle #{scoreboard.cycle})
          </h4>
          <div className="space-y-1.5">
            {myPredictions.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-950/40 px-3 py-2 text-xs"
              >
                <span className="text-slate-200 tabular-nums">
                  Inn {p.innings} · Ov {p.over} — picked <strong className="text-white">{p.bucket}</strong>
                </span>
                {p.status === 'scored' ? (
                  <span
                    className={`font-bold tabular-nums ${
                      p.points === 10
                        ? 'text-emerald-300'
                        : p.points === 3
                          ? 'text-sky-300'
                          : 'text-slate-500'
                    }`}
                  >
                    +{p.points} pts ({p.actualRuns} runs · {p.actualBucket})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <Clock className="h-3 w-3" /> Pending
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Leaderboard */}
      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/55">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
            <Trophy className="h-4 w-4 text-amber-400" />
            Live Leaderboard
          </h3>
          <span className="text-[11px] text-slate-400 tabular-nums">
            {leaderboard.length} fan{leaderboard.length === 1 ? '' : 's'}
          </span>
        </div>
        {leaderboard.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No predictions yet — be the first to predict an over and claim #1!
          </div>
        ) : (
          <ul className="divide-y divide-slate-800/70">
            {leaderboard.map((entry) => {
              const isMe = user?.id === entry.userId;
              return (
                <li
                  key={entry.userId}
                  className={`flex items-center justify-between gap-3 px-4 py-2.5 text-sm ${
                    isMe ? 'bg-emerald-500/10' : 'hover:bg-slate-800/30'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${
                        entry.rank === 1
                          ? 'bg-amber-400 text-slate-950'
                          : entry.rank === 2
                            ? 'bg-slate-300 text-slate-950'
                            : entry.rank === 3
                              ? 'bg-amber-700 text-white'
                              : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {entry.rank <= 3 ? <Award className="h-3.5 w-3.5" /> : entry.rank}
                    </span>
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate text-xs sm:text-sm">
                        {entry.name}
                        {isMe && (
                          <span className="ml-1.5 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                            YOU
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        {entry.exactHits} exact · {entry.adjacentHits} close · {entry.totalScored} scored
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base font-black text-emerald-300 tabular-nums">
                      {entry.points}
                    </div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">pts</div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
