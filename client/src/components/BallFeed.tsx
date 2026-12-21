import { useState } from 'react';
import {
  FastForward,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trophy,
  Wrench,
} from 'lucide-react';
import { api } from '../api';
import type { BallEvent, InningsSummary, User } from '../types';

interface Props {
  matchId: string;
  balls: BallEvent[];
  summaries: InningsSummary[];
  user: User | null;
  token: string | null;
  loading: boolean;
}

function ballTag(ball: BallEvent) {
  if (ball.isWicket) {
    return { text: 'W', cls: 'bg-rose-500 text-white border-rose-400' };
  }
  if (ball.extraType === 'wide') {
    return { text: `${ball.runsTotal}wd`, cls: 'bg-violet-500/25 text-violet-200 border-violet-400/50' };
  }
  if (ball.extraType === 'no_ball') {
    return {
      text: ball.runsBatter > 0 ? `${ball.runsBatter}+nb` : 'NB',
      cls: 'bg-violet-500/25 text-violet-200 border-violet-400/50',
    };
  }
  if (ball.extraType === 'leg_bye' || ball.extraType === 'bye') {
    return {
      text: `${ball.runsTotal}${ball.extraType === 'leg_bye' ? 'lb' : 'b'}`,
      cls: 'bg-violet-500/20 text-violet-200 border-violet-400/40',
    };
  }
  if (ball.runsBatter === 6) {
    return { text: '6', cls: 'bg-emerald-500 text-slate-950 border-emerald-300 font-black' };
  }
  if (ball.runsBatter === 4) {
    return { text: '4', cls: 'bg-amber-400 text-slate-950 border-amber-200 font-black' };
  }
  if (ball.runsTotal === 0) {
    return { text: '•', cls: 'bg-slate-800 text-slate-400 border-slate-700' };
  }
  return { text: String(ball.runsBatter), cls: 'bg-sky-500/20 text-sky-200 border-sky-400/40' };
}

export function BallFeed({ matchId, balls, summaries, user, token, loading }: Props) {
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminMsg, setAdminMsg] = useState<string | null>(null);
  const isAdmin = user?.role === 'admin' && Boolean(token);

  const runAdminAction = async (payload: { action?: string; event?: string; count?: number }, label: string) => {
    if (!token) return;
    setAdminBusy(true);
    setAdminMsg(null);
    try {
      await api.simulate(matchId, payload, token);
      setAdminMsg(label);
      setTimeout(() => setAdminMsg(null), 2000);
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setAdminBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Admin Simulator Bar (M1 server-enforced admin only) */}
      {isAdmin && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
              <Wrench className="h-3.5 w-3.5" />
              Admin Match Controls
            </div>
            {adminMsg && <span className="text-[11px] text-emerald-300">{adminMsg}</span>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => runAdminAction({ action: 'ball' }, 'Simulated 1 ball')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              +1 Ball
            </button>
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => runAdminAction({ event: 'four' }, 'FOUR triggered!')}
              className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
            >
              Force 4
            </button>
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => runAdminAction({ event: 'six' }, 'SIX triggered!')}
              className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              Force 6
            </button>
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => runAdminAction({ event: 'wicket' }, 'WICKET triggered!')}
              className="rounded-lg border border-rose-400/40 bg-rose-500/15 px-2.5 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
            >
              Force W
            </button>
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => runAdminAction({ event: 'wide' }, 'Wide triggered')}
              className="rounded-lg border border-violet-400/40 bg-violet-500/15 px-2.5 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
            >
              Wide
            </button>
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => runAdminAction({ action: 'complete_over' }, 'Over completed')}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
            >
              <FastForward className="h-3 w-3" /> End Over
            </button>
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => runAdminAction({ action: 'start' }, 'Auto-sim running')}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-slate-900 px-2.5 py-1.5 text-xs text-emerald-300 hover:bg-slate-800 disabled:opacity-50"
            >
              <Play className="h-3 w-3" /> Play
            </button>
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => runAdminAction({ action: 'pause' }, 'Auto-sim paused')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              <Pause className="h-3 w-3" /> Pause
            </button>
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => runAdminAction({ action: 'reset' }, 'Started new cycle')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" /> Reset Cycle
            </button>
          </div>
        </div>
      )}

      {/* G2: AI Innings Summaries with 3 Highlights */}
      {summaries.map((sum) => (
        <div
          key={`${sum.cycle}-${sum.innings}`}
          className="rounded-2xl border border-sky-500/30 bg-gradient-to-br from-sky-950/50 via-slate-900/70 to-indigo-950/40 p-4 animate-pop-in"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
              <Trophy className="h-4 w-4 text-amber-400" />
              Innings {sum.innings} AI Summary · {sum.teamCode}
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-400/30 px-2 py-0.5 text-[10px] font-medium text-sky-200">
              <Sparkles className="h-2.5 w-2.5" />
              {sum.source === 'local_grounded' ? 'Grounded Recap' : `AI · ${sum.source}`}
            </span>
          </div>
          <p className="text-sm font-medium text-white mb-2.5">{sum.summary}</p>
          <ul className="space-y-1.5">
            {sum.highlights.map((h, i) => (
              <li key={i} className="flex items-start gap-2 text-xs text-slate-200">
                <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-400/20 text-[10px] font-bold text-amber-300 tabular-nums">
                  {i + 1}
                </span>
                <span>{h}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {/* Ball-by-Ball Live Stream */}
      {loading && balls.length === 0 ? (
        <div className="space-y-2.5" aria-busy="true">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-20 rounded-xl border border-slate-800 bg-slate-900/50 animate-pulse" />
          ))}
        </div>
      ) : balls.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 p-8 text-center">
          <p className="text-sm font-medium text-slate-300">Waiting for the first delivery...</p>
          <p className="text-xs text-slate-500 mt-1">
            Live balls stream in automatically via WebSocket as soon as play begins.
          </p>
        </div>
      ) : (
        <ul className="space-y-2" aria-label="Ball by ball commentary">
          {balls.map((ball) => {
            const tag = ballTag(ball);
            const isMajor = ball.isWicket || ball.runsBatter === 6 || ball.runsBatter === 4;
            return (
              <li
                key={ball.seq}
                className={`group rounded-xl border p-3 transition-colors animate-pop-in ${
                  ball.isWicket
                    ? 'border-rose-500/40 bg-rose-950/20'
                    : ball.runsBatter === 6
                      ? 'border-emerald-500/35 bg-emerald-950/20'
                      : ball.runsBatter === 4
                        ? 'border-amber-500/30 bg-amber-950/15'
                        : 'border-slate-800/80 bg-slate-900/45 hover:bg-slate-900/75'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="flex flex-col items-center shrink-0 w-10">
                    <span
                      className={`inline-flex h-8 min-w-8 px-1.5 items-center justify-center rounded-full border text-xs font-bold tabular-nums ${tag.cls}`}
                    >
                      {tag.text}
                    </span>
                    <span className="mt-1 text-[10px] font-medium text-slate-400 tabular-nums">
                      {ball.overDisplay}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
                      <span className="text-xs font-semibold text-slate-200 truncate">
                        {ball.bowler} <span className="font-normal text-slate-500">to</span>{' '}
                        {ball.batter}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {ball.commentarySource && ball.commentarySource !== 'local' && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-sky-300">
                            <Sparkles className="h-2.5 w-2.5" /> AI
                          </span>
                        )}
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-400 tabular-nums">
                          #{ball.seq}
                        </span>
                      </div>
                    </div>
                    <p
                      className={`text-xs sm:text-sm leading-relaxed ${
                        isMajor ? 'text-white font-medium' : 'text-slate-300'
                      }`}
                    >
                      {ball.commentary}
                    </p>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
