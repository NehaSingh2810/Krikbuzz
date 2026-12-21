import { Activity, ShieldCheck, Target, Zap } from 'lucide-react';
import type { BallBadge, MatchInfo, Scoreboard } from '../types';

interface Props {
  match: MatchInfo | null;
  scoreboard: Scoreboard;
  lastEventFlash: 'wicket' | 'six' | 'four' | null;
}

function getBallChipStyle(ball: BallBadge) {
  if (ball.isWicket) return 'bg-rose-500 text-white border-rose-400 shadow-sm shadow-rose-500/40';
  if (ball.batterRuns === 6) return 'bg-emerald-500 text-slate-950 border-emerald-300 font-bold shadow-sm shadow-emerald-500/40';
  if (ball.batterRuns === 4) return 'bg-amber-400 text-slate-950 border-amber-200 font-bold shadow-sm shadow-amber-400/30';
  if (ball.extraType) return 'bg-violet-500/25 text-violet-200 border-violet-400/50';
  if (ball.runsTotal === 0) return 'bg-slate-800/90 text-slate-400 border-slate-700';
  return 'bg-sky-500/20 text-sky-200 border-sky-400/40';
}

export function ScoreboardHero({ match, scoreboard, lastEventFlash }: Props) {
  const flashClass =
    lastEventFlash === 'wicket'
      ? 'flash-wicket border-rose-500/60'
      : lastEventFlash === 'six'
        ? 'flash-six border-emerald-400/60'
        : lastEventFlash === 'four'
          ? 'flash-four border-amber-400/60'
          : 'border-slate-800/90';

  const teamAPct = scoreboard.winProbability?.[scoreboard.teamA.code] ?? 50;
  const teamBPct = scoreboard.winProbability?.[scoreboard.teamB.code] ?? 50;
  const isChasing = scoreboard.innings === 2 && scoreboard.target !== null;

  return (
    <section
      aria-label="Live scoreboard"
      className={`relative overflow-hidden rounded-2xl border bg-gradient-to-br from-[#0F172A]/95 via-[#0B1220]/95 to-[#09121D]/95 p-4 sm:p-5 shadow-2xl shadow-black/40 transition-colors duration-300 ${flashClass}`}
    >
      {/* Ambient top glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/4 h-48 w-96 rounded-full bg-emerald-500/10 blur-3xl"
      />

      {/* Match Header Meta */}
      <div className="relative flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span className="truncate">{match?.series || 'Krikbuzz Live Series'}</span>
            <span aria-hidden="true">•</span>
            <span className="shrink-0 text-slate-500">Cycle #{scoreboard.cycle}</span>
          </div>
          <p className="text-xs text-slate-300 truncate mt-0.5">
            {match ? `${match.venue}, ${match.city}` : 'Live Stadium Feed'}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900/70 px-2.5 py-0.5 text-[11px] text-slate-300 tabular-nums">
            <Zap className="h-3 w-3 text-emerald-400" />
            seq #{scoreboard.lastSeq}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
              scoreboard.status === 'completed'
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                scoreboard.status === 'completed' ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'
              }`}
            />
            {scoreboard.status === 'completed' ? 'FINAL' : `INN ${scoreboard.innings}`}
          </span>
        </div>
      </div>

      {/* Main Score Row */}
      <div className="relative mt-4 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div
            className="flex h-12 w-12 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-2xl text-sm sm:text-base font-black tracking-tight text-white shadow-lg"
            style={{
              background: `linear-gradient(135deg, ${scoreboard.battingTeam.color}, #0F172A)`,
              border: `1px solid ${scoreboard.battingTeam.color}66`,
            }}
          >
            {scoreboard.battingTeam.code}
          </div>
          <div>
            <div className="flex items-baseline gap-2.5">
              <span
                className="text-4xl sm:text-5xl font-black tracking-tight text-white tabular-nums leading-none"
                aria-live="polite"
                aria-atomic="true"
              >
                {scoreboard.runs}/{scoreboard.wickets}
              </span>
              <span className="text-base sm:text-lg font-semibold text-slate-300 tabular-nums">
                ({scoreboard.overs}
                <span className="text-slate-500 text-sm">/{scoreboard.oversPerInnings}.0</span>)
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
              <span className="font-medium text-white">{scoreboard.battingTeam.name}</span>
              <span className="text-slate-500">vs {scoreboard.bowlingTeam.code}</span>
              {scoreboard.innings1.legalBalls > 0 && scoreboard.innings === 2 && (
                <span className="text-slate-400 tabular-nums">
                  {scoreboard.teamA.code}: {scoreboard.innings1.runs}/{scoreboard.innings1.wickets} ({scoreboard.innings1.overs})
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Key Rates Grid */}
        <div className="grid grid-cols-3 sm:flex items-center gap-2 sm:gap-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-center">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">CRR</div>
            <div className="text-base font-bold text-emerald-300 tabular-nums">
              {scoreboard.runRate.toFixed(2)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-center">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
              {isChasing ? 'RRR' : 'Target'}
            </div>
            <div className="text-base font-bold text-amber-300 tabular-nums">
              {isChasing
                ? scoreboard.requiredRunRate?.toFixed(2) ?? '—'
                : 'TBD'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-center">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">P&apos;ship</div>
            <div className="text-base font-bold text-sky-300 tabular-nums">
              {scoreboard.partnership.runs}
              <span className="text-xs font-medium text-slate-400">({scoreboard.partnership.balls})</span>
            </div>
          </div>
        </div>
      </div>

      {/* Chase Equation or Result Banner */}
      {scoreboard.resultText ? (
        <div className="relative mt-3.5 flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-sm font-semibold text-amber-200">
          <ShieldCheck className="h-4 w-4 text-amber-400 shrink-0" />
          <span>{scoreboard.resultText}</span>
        </div>
      ) : isChasing ? (
        <div className="relative mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/25 bg-sky-500/10 px-3.5 py-2 text-xs sm:text-sm text-sky-100">
          <span className="flex items-center gap-1.5 font-medium">
            <Target className="h-4 w-4 text-sky-400 shrink-0" />
            <span>
              <strong className="text-white">{scoreboard.battingTeam.code}</strong> need{' '}
              <strong className="text-amber-300 tabular-nums">{scoreboard.requiredRuns}</strong> runs off{' '}
              <strong className="text-white tabular-nums">{scoreboard.ballsRemaining}</strong> legal balls
            </span>
          </span>
          <span className="text-xs text-sky-200/80 tabular-nums">Target {scoreboard.target}</span>
        </div>
      ) : null}

      {/* Win Probability Strip */}
      <div className="relative mt-3.5">
        <div className="flex items-center justify-between text-[11px] font-medium text-slate-400 mb-1">
          <span className="flex items-center gap-1.5">
            <Activity className="h-3 w-3 text-slate-500" />
            Win Prob (proj.)
          </span>
          <div className="flex items-center gap-3 tabular-nums">
            <span className="text-slate-200">
              {scoreboard.teamA.code} <strong className="text-sky-300">{teamAPct}%</strong>
            </span>
            <span className="text-slate-200">
              {scoreboard.teamB.code} <strong className="text-amber-300">{teamBPct}%</strong>
            </span>
          </div>
        </div>
        <div className="flex h-2 overflow-hidden rounded-full bg-slate-800">
          <div
            className="h-full transition-all duration-500"
            style={{ width: `${teamAPct}%`, backgroundColor: scoreboard.teamA.color }}
          />
          <div
            className="h-full transition-all duration-500"
            style={{ width: `${teamBPct}%`, backgroundColor: scoreboard.teamB.color }}
          />
        </div>
      </div>

      {/* Crease Batters & Current Bowler */}
      <div className="relative mt-4 grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 px-3 py-2.5 space-y-1.5">
          {[
            { batter: scoreboard.striker, isStriker: true },
            { batter: scoreboard.nonStriker, isStriker: false },
          ].map(({ batter, isStriker }, idx) => (
            <div key={idx} className="flex items-center justify-between text-xs sm:text-sm gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`truncate ${
                    isStriker ? 'font-semibold text-white' : 'font-medium text-slate-300'
                  }`}
                >
                  {batter ? batter.name : idx === 0 ? 'Waiting for batter...' : '—'}
                </span>
                {batter && isStriker && (
                  <span className="text-amber-400 font-bold" title="On strike">
                    *
                  </span>
                )}
              </div>
              {batter && (
                <div className="flex items-center gap-2.5 shrink-0 tabular-nums text-xs">
                  <span className="font-bold text-white">
                    {batter.runs}
                    <span className="font-normal text-slate-400">({batter.balls})</span>
                  </span>
                  <span className="hidden sm:inline text-slate-500">
                    {batter.fours}×4 {batter.sixes}×6
                  </span>
                  <span className="text-emerald-300/90 w-12 text-right">
                    SR {batter.strikeRate.toFixed(0)}
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 px-3 py-2.5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs sm:text-sm gap-2">
            <div className="min-w-0">
              <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                Bowling
              </span>
              <span className="font-semibold text-white truncate block">
                {scoreboard.currentBowler?.name || 'Waiting for bowler...'}
              </span>
            </div>
            {scoreboard.currentBowler && (
              <div className="text-right tabular-nums shrink-0">
                <div className="text-sm font-bold text-white">
                  {scoreboard.currentBowler.wickets}/{scoreboard.currentBowler.runs}
                  <span className="text-xs font-normal text-slate-400 ml-1">
                    ({scoreboard.currentBowler.overs})
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">
                  Econ {scoreboard.currentBowler.economy.toFixed(2)}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* This Over Ball-by-Ball Strip */}
      <div className="relative mt-3.5 flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800/80">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
          Over {scoreboard.currentOver}
        </span>
        {scoreboard.currentOverBalls.length === 0 ? (
          <span className="text-xs text-slate-500 italic">Waiting for first delivery...</span>
        ) : (
          scoreboard.currentOverBalls.map((b) => (
            <span
              key={b.seq}
              title={`seq #${b.seq}`}
              className={`inline-flex h-8 min-w-8 px-2 items-center justify-center rounded-full border text-xs font-semibold tabular-nums transition-transform ${getBallChipStyle(
                b
              )}`}
            >
              {b.label}
            </span>
          ))
        )}
        {scoreboard.recentBalls.length > scoreboard.currentOverBalls.length && (
          <span className="ml-auto hidden sm:flex items-center gap-1.5 text-[11px] text-slate-500">
            Last {Math.min(6, scoreboard.recentBalls.length)}:
            {scoreboard.recentBalls.slice(-6).map((b) => (
              <span
                key={`recent-${b.seq}`}
                className={`inline-flex h-5 min-w-5 px-1 items-center justify-center rounded border text-[10px] font-semibold tabular-nums ${getBallChipStyle(
                  b
                )}`}
              >
                {b.label}
              </span>
            ))}
          </span>
        )}
      </div>
    </section>
  );
}
