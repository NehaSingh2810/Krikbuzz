import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bucketForRuns,
  computeInningsStats,
  computeMatchScoreboard,
  formatOvers,
  isOverLocked,
  scorePrediction,
} from '../src/matchEngine.js';

describe('matchEngine unit tests', () => {
  it('formats overs counting legal balls only', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(14), '2.2');
    assert.equal(formatOvers(30), '5.0');
  });

  it('buckets runs accurately', () => {
    assert.equal(bucketForRuns(0), '0-5');
    assert.equal(bucketForRuns(5), '0-5');
    assert.equal(bucketForRuns(6), '6-10');
    assert.equal(bucketForRuns(10), '6-10');
    assert.equal(bucketForRuns(11), '11+');
    assert.equal(bucketForRuns(24), '11+');
  });

  it('scores predictions (10 exact, 3 adjacent, 0 opposite)', () => {
    assert.equal(scorePrediction('0-5', '0-5'), 10);
    assert.equal(scorePrediction('6-10', '6-10'), 10);
    assert.equal(scorePrediction('11+', '11+'), 10);

    assert.equal(scorePrediction('0-5', '6-10'), 3);
    assert.equal(scorePrediction('6-10', '0-5'), 3);
    assert.equal(scorePrediction('6-10', '11+'), 3);
    assert.equal(scorePrediction('11+', '6-10'), 3);

    assert.equal(scorePrediction('0-5', '11+'), 0);
    assert.equal(scorePrediction('11+', '0-5'), 0);
  });

  it('computes exact runs, wickets, overs (excluding wides/no-balls), and run rate', () => {
    const balls = [
      { seq: 1, innings: 1, over: 1, legal_ball_in_over: 1, is_legal: 1, runs_batter: 4, runs_extras: 0, runs_total: 4, extra_type: null, is_wicket: 0, batter: 'Rohit Sharma', non_striker: 'Yashasvi Jaiswal', bowler: 'Mitchell Starc' },
      { seq: 2, innings: 1, over: 1, legal_ball_in_over: 1, is_legal: 0, runs_batter: 0, runs_extras: 1, runs_total: 1, extra_type: 'wide', is_wicket: 0, batter: 'Rohit Sharma', non_striker: 'Yashasvi Jaiswal', bowler: 'Mitchell Starc' },
      { seq: 3, innings: 1, over: 1, legal_ball_in_over: 1, is_legal: 0, runs_batter: 6, runs_extras: 1, runs_total: 7, extra_type: 'no_ball', is_wicket: 0, batter: 'Rohit Sharma', non_striker: 'Yashasvi Jaiswal', bowler: 'Mitchell Starc' },
      { seq: 4, innings: 1, over: 1, legal_ball_in_over: 2, is_legal: 1, runs_batter: 0, runs_extras: 0, runs_total: 0, extra_type: null, is_wicket: 1, wicket_type: 'bowled', dismissed_batter: 'Rohit Sharma', batter: 'Rohit Sharma', non_striker: 'Yashasvi Jaiswal', bowler: 'Mitchell Starc' },
      { seq: 5, innings: 1, over: 1, legal_ball_in_over: 3, is_legal: 1, runs_batter: 0, runs_extras: 1, runs_total: 1, extra_type: 'leg_bye', is_wicket: 0, batter: 'Virat Kohli', non_striker: 'Yashasvi Jaiswal', bowler: 'Mitchell Starc' },
    ];

    const stats = computeInningsStats(balls, { oversPerInnings: 5 });
    assert.equal(stats.runs, 13);
    assert.equal(stats.wickets, 1);
    assert.equal(stats.legalBalls, 3);
    assert.equal(stats.overs, '0.3');
    assert.equal(stats.runRate, 26); // 13 / (3/6) = 26.00
    assert.equal(stats.extras.total, 3);
    assert.equal(stats.extras.wide, 1);
    assert.equal(stats.extras.no_ball, 1);
    assert.equal(stats.extras.leg_bye, 1);

    const rohit = stats.batters.find((b) => b.name === 'Rohit Sharma');
    assert.equal(rohit.runs, 10); // 4 + 6 (no-ball batter runs count!)
    assert.equal(rohit.balls, 3); // 4 + no-ball + wicket (wide does NOT count!)
    assert.equal(rohit.isOut, true);

    const starc = stats.bowlers.find((b) => b.name === 'Mitchell Starc');
    assert.equal(starc.legalBalls, 3);
    assert.equal(starc.runs, 12); // leg bye NOT charged to bowler
    assert.equal(starc.wickets, 1);
  });

  it('locks predictions immediately when an over starts', () => {
    const match = {
      id: 'demo',
      team_a_code: 'IND',
      team_a_name: 'India',
      team_b_code: 'AUS',
      team_b_name: 'Australia',
      overs_per_innings: 5,
      status: 'live',
      current_cycle: 1,
      current_innings: 1,
    };
    const balls = [
      { seq: 1, innings: 1, over: 1, legal_ball_in_over: 1, is_legal: 1, runs_batter: 1, runs_extras: 0, runs_total: 1, is_wicket: 0, batter: 'A', non_striker: 'B', bowler: 'C' },
    ];
    const sb = computeMatchScoreboard(balls, match);
    assert.equal(isOverLocked({ scoreboard: sb, targetInnings: 1, targetOver: 1 }).locked, true);
    assert.equal(isOverLocked({ scoreboard: sb, targetInnings: 1, targetOver: 2 }).locked, false);
    assert.equal(isOverLocked({ scoreboard: sb, targetInnings: 2, targetOver: 1 }).locked, false);
  });
});
