import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserProfile, Workout } from './types.ts';
import {
  calculate5KPrediction,
  evaluateGapProbability,
  PREDICTION_RIEGEL_EXPONENT,
  predictAllStandardDistancesFrom5K,
} from './racePrediction.ts';
import { computeSub40Projection } from './progressionStats.ts';
import { evaluateTargetReadiness } from '../plans/raceDayPacing.ts';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 14, 8, 0, 0).getTime();

const profile: UserProfile = {
  id: 'default',
  age: 30,
  restingHr: 58,
  maxHr: 195,
  hrMethod: 'hrr',
  targetDistance: '5K',
  targetRaceDate: Date.parse('2026-12-27'),
  targetTimeSec: 2400, // 40:00
  weeklyTargetKm: 25,
};

function makeWorkout(overrides: Partial<Workout> = {}): Workout {
  const distanceKm = overrides.distanceKm ?? 5;
  const durationSec = overrides.durationSec ?? 2500;
  return {
    date: NOW - 3 * DAY,
    source: 'fit',
    workoutType: 'easy',
    distanceKm,
    durationSec,
    avgPaceSecPerKm: durationSec / distanceKm,
    avgHr: 152,
    maxHr: 170,
    avgCadence: 162,
    elevationGain: 10,
    rpe: 5,
    laps: [],
    ...overrides,
  };
}

describe('calculate5KPrediction (Single Source of Truth)', () => {
  it('memakai fase lari aktif (< 10:00/km) & rumus Riegel 1,09 tanpa tercemar fase jalan kaki', () => {
    // Sesi run-walk / interval: 2.5 km lari aktif di ~7:50/km (470s/km -> 1175s) + 2.0 km jalan kaki ~14:00/km
    // Total sesi terlihat lambat (~10:35/km), tapi fase lari aktif D1=2.5 km, T1=1175s
    const runWalkSession = makeWorkout({
      date: NOW - 4 * DAY,
      workoutType: 'interval',
      distanceKm: 4.5,
      durationSec: 2855, // avg ~10:34/km gabungan
      avgPaceSecPerKm: 634,
      intervalLaps: [
        { lap: 1, distanceKm: 1.25, durationSec: 588, paceSec: 470, avgHr: 168 },
        { lap: 2, distanceKm: 1.0, durationSec: 840, paceSec: 840, avgHr: 124 }, // jalan kaki
        { lap: 3, distanceKm: 1.25, durationSec: 587, paceSec: 470, avgHr: 171 },
        { lap: 4, distanceKm: 1.0, durationSec: 840, paceSec: 840, avgHr: 122 }, // jalan kaki
      ],
    });

    const pred = calculate5KPrediction([runWalkSession], { targetSeconds: 2400, now: NOW });
    assert.equal(pred.hasData, true);
    assert.equal(pred.riegelExponent, PREDICTION_RIEGEL_EXPONENT);
    assert.equal(pred.basisUsedActivePhase, true);
    assert.equal(pred.basisDistanceKm, 2.5);
    assert.equal(pred.basisDurationSec, 1175);

    const expectedSec = Math.round(1175 * Math.pow(5.0 / 2.5, 1.09)); // ~2501s (~41:41)
    assert.equal(pred.estimatedSec, expectedSec);
    assert.ok(pred.estimatedPaceSecPerKm != null && pred.estimatedPaceSecPerKm < 520);
  });

  it('menghitung Peluang Berhasil (%) sesuai rentang selisih terhadap target5K', () => {
    // Estimasi <= target -> 85–95%
    const fast = evaluateGapProbability(2360, 2400);
    assert.ok(fast.successProbabilityPct >= 85 && fast.successProbabilityPct <= 95);
    assert.equal(fast.readinessStatus, 'realistic');

    // Selisih +1 hingga +3 menit (+60s s.d. +180s) -> 45–75%
    const mid = evaluateGapProbability(2520, 2400); // +2 menit
    assert.ok(mid.successProbabilityPct >= 45 && mid.successProbabilityPct <= 75);
    assert.equal(mid.readinessStatus, 'stretch');

    // Selisih > +5 menit (> +300s) -> 10–30%
    const far = evaluateGapProbability(2820, 2400); // +7 menit
    assert.ok(far.successProbabilityPct >= 10 && far.successProbabilityPct <= 30);
    assert.equal(far.readinessStatus, 'unrealistic_danger');
  });

  it('menjamin 100% kecocokan angka antara Modal Prediksi Lomba, Beranda, dan Kartu Proyeksi Statistik', () => {
    const workouts: Workout[] = [
      makeWorkout({
        date: NOW - 5 * DAY,
        workoutType: 'tempo',
        distanceKm: 4.0,
        durationSec: 2340, // total lambat karena warmup+cooldown
        avgPaceSecPerKm: 585,
        laps: [
          { km: 1, paceSec: 690, avgHr: 128 }, // pemanasan jalan/jog pelan > 10:00/km
          { km: 2, paceSec: 480, avgHr: 165 }, // 8:00/km
          { km: 3, paceSec: 475, avgHr: 169 }, // 7:55/km
          { km: 4, paceSec: 695, avgHr: 132 }, // pendinginan > 10:00/km
        ],
      }),
      makeWorkout({
        date: NOW - 11 * DAY,
        workoutType: 'easy',
        distanceKm: 5.0,
        durationSec: 2700, // 9:00/km
      }),
    ];

    const unified = predictAllStandardDistancesFrom5K(workouts, { targetSeconds: 2400, now: NOW });
    const modalReadiness = evaluateTargetReadiness({
      distanceKm: 5,
      targetSeconds: 2400,
      workouts,
      now: NOW,
    });
    const statistikSub40 = computeSub40Projection(workouts, profile, NOW);

    assert.equal(unified.base5K.hasData, true);
    assert.equal(modalReadiness.predictedRaceSeconds, unified.base5K.estimatedSec);
    assert.equal(statistikSub40.estimatedSec, unified.base5K.estimatedSec);
    assert.equal(modalReadiness.predictedRaceFormatted, statistikSub40.estimatedFormatted);
    assert.equal(modalReadiness.predictedPaceSecPerKm, statistikSub40.estimatedPaceSecPerKm);
    assert.equal(
      modalReadiness.targetSuccessProbabilityPct,
      statistikSub40.successProbabilityPct,
    );
    assert.equal(unified.byDistance['5K'].estimatedFormatted, statistikSub40.estimatedFormatted);
  });
});
