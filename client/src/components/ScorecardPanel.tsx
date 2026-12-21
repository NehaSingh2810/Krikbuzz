import { useState } from 'react';
import type { InningsStats, Scoreboard } from '../types';

interface Props {
  scoreboard: Scoreboard;
}

function OverRunChart({ innings }: { innings: InningsStats }) {
  const series = innings.runRateSeries;
  if (series.length === 0) return null;

  const maxRuns = Math.max(12, ...series.map((s) => s.overRuns));
  const chartW = 360;
  const chartH = 120;
  const padX = 24;
  const padY = 18;
  const innerW = chartW - padX * 2;
  const innerH = chartH - padY * 2;
  const slotW = innerW / Math.max(innings.maxOvers, series.length);
  const barW = Math.min(34, slotW * 0.56);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5">
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Runs Per Over
        </h4>
        <div className="flex items-center gap-3 text-[10px] text-slate-400">
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-emerald-400" /> 11+
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-sky-400" /> 6-10
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-slate-500" /> 0-5
          </span>
        </div>
      </div>
      <svg
        viewBox={`0 0 ${chartW} ${chartH}`}
        className="w-full h-32 overflow-visible"
        role="img"
        aria-label={`Runs per over bar chart for ${innings.team.name}`}
      >
        {[0, 0.5, 1].map((t) => {
          const y = padY + innerH * (1 - t);
          return (
            <line
              key={t}
              x1={padX}
              x2={chartW - padX}
              y1={y}
              y2={y}
              stroke="#1E293B"
              strokeDasharray="3 3"
            />
          );
        })}
        {series.map((s) => {
          const x = padX + (s.over - 1) * slotW + (slotW - barW) / 2;
          const h = Math.max(4, (s.overRuns / maxRuns) * innerH);
          const y = padY + innerH - h;
          const fill =
            s.bucket === '11+' ? '#10B981' : s.bucket === '6-10' ? '#38BDF8' : '#64748B';
          return (
            <g key={s.over}>
              <rect x={x} y={y} width={barW} height={h} rx="5" fill={fill} opacity="0.9" />
              <text
                x={x + barW / 2}
                y={y - 5}
                textAnchor="middle"
                fontSize="10"
                fontWeight="700"
                fill="#E2E8F0"
              >
                {s.overRuns}
              </text>
              {s.wickets > 0 && (
                <circle cx={x + barW / 2} cy={y + 8} r="4" fill="#EF4444" stroke="#0F172A" strokeWidth="1" />
              )}
              <text
                x={x + barW / 2}
                y={chartH - 3}
                textAnchor="middle"
                fontSize="10"
                fill="#94A3B8"
              >
                Ov {s.over}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ScorecardPanel({ scoreboard }: Props) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(
    scoreboard.innings === 2 ? 2 : 1
  );
  const inn = selectedInnings === 2 ? scoreboard.innings2 : scoreboard.innings1;

  return (
    <div className="space-y-4">
      {/* Innings Switcher */}
      <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Select innings">
        {[1, 2].map((num) => {
          const data = num === 1 ? scoreboard.innings1 : scoreboard.innings2;
          const active = selectedInnings === num;
          return (
            <button
              key={num}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedInnings(num as 1 | 2)}
              className={`rounded-xl border px-3 py-2.5 text-left transition ${
                active
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-white'
                  : 'border-slate-800 bg-slate-900/50 text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider opacity-80">
                {data.team.code} · Inn {num}
              </div>
              <div className="text-base font-bold tabular-nums mt-0.5">
                {data.runs}/{data.wickets}{' '}
                <span className="text-xs font-normal text-slate-400">({data.overs})</span>
              </div>
            </button>
          );
        })}
      </div>

      {inn.batters.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 p-8 text-center">
          <p className="text-sm text-slate-300">Innings {selectedInnings} has not started yet.</p>
        </div>
      ) : (
        <>
          <OverRunChart innings={inn} />

          {/* Batting Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
            <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Batting · {inn.team.name}
              </h3>
              <span className="text-xs text-slate-400 tabular-nums">
                CRR {inn.runRate.toFixed(2)}
              </span>
            </div>
            <table className="w-full text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pl-3.5 text-left font-medium">Batter</th>
                  <th className="py-2 px-2 text-right font-medium">R</th>
                  <th className="py-2 px-2 text-right font-medium">B</th>
                  <th className="py-2 px-2 text-right font-medium">4s</th>
                  <th className="py-2 px-2 text-right font-medium">6s</th>
                  <th className="py-2 pr-3.5 text-right font-medium">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {inn.batters.map((b) => (
                  <tr key={b.name} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pl-3.5 pr-2">
                      <div className="font-semibold text-white">{b.name}</div>
                      <div className="text-[11px] text-slate-400">
                        {b.isOut ? b.dismissal : 'not out'}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-bold text-white tabular-nums">
                      {b.runs}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-300 tabular-nums">{b.balls}</td>
                    <td className="py-2.5 px-2 text-right text-amber-300 tabular-nums">{b.fours}</td>
                    <td className="py-2.5 px-2 text-right text-emerald-300 tabular-nums">
                      {b.sixes}
                    </td>
                    <td className="py-2.5 pr-3.5 text-right text-slate-300 tabular-nums">
                      {b.strikeRate.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-3.5 py-2.5 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                Extras: <strong className="text-slate-200 tabular-nums">{inn.extras.total}</strong>{' '}
                (wd {inn.extras.wide}, nb {inn.extras.no_ball}, b {inn.extras.bye}, lb{' '}
                {inn.extras.leg_bye})
              </span>
              <span className="font-semibold text-white tabular-nums">
                Total: {inn.runs}/{inn.wickets} ({inn.overs} ov)
              </span>
            </div>
          </div>

          {/* Fall of Wickets */}
          {inn.fallOfWickets.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Fall of Wickets
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {inn.fallOfWickets.map((f) => (
                  <span
                    key={f.seq}
                    className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200 tabular-nums"
                  >
                    <strong>
                      {f.runs}-{f.wicket}
                    </strong>{' '}
                    ({f.batter}, {f.overs})
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Bowling Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
            <div className="px-3.5 py-2.5 border-b border-slate-800">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Bowling
              </h3>
            </div>
            <table className="w-full text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pl-3.5 text-left font-medium">Bowler</th>
                  <th className="py-2 px-2 text-right font-medium">O</th>
                  <th className="py-2 px-2 text-right font-medium">R</th>
                  <th className="py-2 px-2 text-right font-medium">W</th>
                  <th className="py-2 px-2 text-right font-medium">0s</th>
                  <th className="py-2 pr-3.5 text-right font-medium">Econ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {inn.bowlers.map((bw) => (
                  <tr key={bw.name} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pl-3.5 pr-2 font-semibold text-white">{bw.name}</td>
                    <td className="py-2.5 px-2 text-right text-slate-300 tabular-nums">
                      {bw.overs}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-300 tabular-nums">{bw.runs}</td>
                    <td className="py-2.5 px-2 text-right font-bold text-rose-300 tabular-nums">
                      {bw.wickets}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-400 tabular-nums">{bw.dots}</td>
                    <td className="py-2.5 pr-3.5 text-right text-emerald-300 tabular-nums">
                      {bw.economy.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
