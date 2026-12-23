import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppContext,
  calcWorkloadMetricsV2,
  DEFAULT_SCHEDULE_STATE,
  evaluateAdaptation,
  predictRaceDistance,
  type SleepEntry,
  type UserProfile,
  type Workout,
} from './index.ts';

const NOW = Date.parse('2026-12-22T06:00:00Z');
const TODAY = '2026-12-22';

const MINIMAL_PROFILE: UserProfile = {
  id: 'default',
  age: 30,
  restingHr: 58,
  maxHr: 190,
  targetDistance: '5K',
  targetRaceDate: 0,
  targetTimeSec: 1800,
};

const mkWorkout = (daysAgo: number, overrides: Partial<Workout> = {}): Workout => ({
  date: NOW - daysAgo * 86_400_000,
  source: 'manual',
  workoutType: 'easy',
  distanceKm: 5,
  durationSec: 2100,
  avgPaceSecPerKm: 420,
  avgHr: 145,
  maxHr: 165,
  avgCadence: 168,
  elevationGain: 10,
  rpe: 4,
  laps: [],
  ...overrides,
});

describe('buildAppContext orchestrator tunggal', () => {
  it('aman untuk workouts kosong, profil minimal, dan tidur kosong (status unknown)', () => {
    const ctx = buildAppContext({
      profile: MINIMAL_PROFILE,
      workouts: [],
      scheduleState: DEFAULT_SCHEDULE_STATE,
      activeCustomProgram: null,
      sleepHistory: [],
      planMode: 'auto',
      mafAdjustment: 0,
      shoes: [],
      todayIso: TODAY,
      now: NOW,
    });

    assert.equal(ctx.core.hrBounds.maxHr, 190);
    assert.equal(ctx.core.vdot, null);
    assert.equal(ctx.analytics.workload.ewmaChronic, 0);
    assert.equal(ctx.analytics.lastSession, null);
    assert.equal(ctx.recovery.todaySleep, null);
    assert.equal(ctx.recovery.readiness.effectiveSleepCondition, 'unknown');
    assert.equal(ctx.recovery.readiness.sleepScore, null);
    assert.equal(ctx.planner.adaptation.decision.highLoad, false);
  });

  it('menjaga paritas nilai dengan panggilan fungsi individual (workloadV2 & predictRaceDistance)', () => {
    const workouts: Workout[] = [
      mkWorkout(2, { distanceKm: 6, durationSec: 2400, avgPaceSecPerKm: 400 }),
      mkWorkout(5, { distanceKm: 5, durationSec: 1950, avgPaceSecPerKm: 390, workoutType: 'tempo', avgHr: 165 }),
      mkWorkout(9, { distanceKm: 8, durationSec: 3400, avgPaceSecPerKm: 425, workoutType: 'long_run' }),
      mkWorkout(14, { distanceKm: 5, durationSec: 2100, avgPaceSecPerKm: 420 }),
    ];
    const sleepHistory: SleepEntry[] = [
      { date: TODAY, status: 'low', score: 66, source: 'sleepScores' },
    ];

    const ctx = buildAppContext({
      profile: { ...MINIMAL_PROFILE, targetDistance: '10K' },
      workouts,
      scheduleState: DEFAULT_SCHEDULE_STATE,
      activeCustomProgram: null,
      sleepHistory,
      planMode: 'auto',
      mafAdjustment: 0,
      shoes: [],
      todayIso: TODAY,
      now: NOW,
    });

    const directWorkload = calcWorkloadMetricsV2(workouts, MINIMAL_PROFILE, NOW);
    const direct5k = predictRaceDistance(workouts, '5K', { now: NOW });
    const direct10k = predictRaceDistance(workouts, '10K', { now: NOW });
    const directAdapt = evaluateAdaptation({
      acwrRatio: directWorkload.ewmaAcwr,
      ewmaChronic: directWorkload.ewmaChronic,
      lastEf: ctx.analytics.lastEf,
      avgEf14: ctx.analytics.avgEf14,
      lastDriftPct: ctx.analytics.lastDriftPct,
    });

    assert.deepEqual(ctx.analytics.workload, directWorkload);
    assert.deepEqual(ctx.core.prediction5k, direct5k);
    assert.deepEqual(ctx.core.predictionTarget, direct10k);
    assert.deepEqual(ctx.planner.adaptation.decision, directAdapt);
    assert.equal(ctx.recovery.todaySleep?.status, 'low');
    assert.equal(ctx.recovery.readiness.effectiveSleepCondition, 'kurang');
  });

  it('meneruskan ewmaChronic ke evaluasi adaptasi (guard < 30 vs >= 30)', () => {
    const lightWorkouts: Workout[] = [mkWorkout(1, { distanceKm: 3, durationSec: 1200, avgHr: 142 })];
    const lightCtx = buildAppContext({
      profile: MINIMAL_PROFILE,
      workouts: lightWorkouts,
      scheduleState: DEFAULT_SCHEDULE_STATE,
      activeCustomProgram: null,
      sleepHistory: [],
      planMode: 'auto',
      mafAdjustment: 0,
      shoes: [],
      todayIso: TODAY,
      now: NOW,
    });
    assert.ok(lightCtx.analytics.workload.ewmaChronic < 30);
    assert.equal(lightCtx.planner.adaptation.decision.highLoad, false);

    // Bangun riwayat padat sehingga ewmaChronic >= 30 dan pastikan keputusan selaras evaluateAdaptation.
    const heavyWorkouts: Workout[] = [];
    for (let d = 1; d <= 28; d += 2) {
      heavyWorkouts.push(mkWorkout(d, { distanceKm: 10, durationSec: 3600, avgHr: 162, workoutType: 'tempo' }));
    }
    heavyWorkouts.push(mkWorkout(0, { distanceKm: 18, durationSec: 6300, avgHr: 175, workoutType: 'long_run' }));
    const heavyCtx = buildAppContext({
      profile: MINIMAL_PROFILE,
      workouts: heavyWorkouts,
      scheduleState: DEFAULT_SCHEDULE_STATE,
      activeCustomProgram: null,
      sleepHistory: [],
      planMode: 'auto',
      mafAdjustment: 0,
      shoes: [],
      todayIso: TODAY,
      now: NOW,
    });
    assert.ok(heavyCtx.analytics.workload.ewmaChronic >= 30);
    assert.equal(
      heavyCtx.planner.adaptation.decision.highLoad,
      evaluateAdaptation({
        acwrRatio: heavyCtx.analytics.workload.ewmaAcwr,
        ewmaChronic: heavyCtx.analytics.workload.ewmaChronic,
        lastEf: heavyCtx.analytics.lastEf,
        avgEf14: heavyCtx.analytics.avgEf14,
        lastDriftPct: heavyCtx.analytics.lastDriftPct,
      }).highLoad,
    );
  });
});
