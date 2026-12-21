import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateTargetFromHistory } from './raceEvaluation.ts';
import { buildRaceChallengeRoadmap } from './raceRoadmap.ts';
import type { WorkloadMetricsV2 } from './engineV2Types.ts';
import type { Workout } from './types.ts';
import { DAY_MS } from './workload.ts';

function makeWorkload(overrides: Partial<WorkloadMetricsV2> = {}): WorkloadMetricsV2 {
  return {
    ewmaAcute: 45,
    ewmaChronic: 40,
    ewmaAcwr: 1.12,
    status: 'sweet_spot',
    zone: 'sweet_spot',
    zoneLabel: 'Optimal (0,80–1,30)',
    historyDays: 35,
    totalTrimp7d: 180,
    totalTrimp28d: 640,
    ewmaSeries: [],
    efRecent: 1.15,
    efPrior: 1.1,
    efChangePct: 4.5,
    efImproving: true,
    efSeries: [],
    latestDecouplingPct: 4.2,
    avgDecouplingPct: 4.5,
    decouplingSampleCount: 3,
    hasEnduranceLongRunLowDecoupling: false,
    ...overrides,
  };
}

function makeWorkout(daysAgo: number, distanceKm: number, paceSec: number, now: number): Workout {
  return {
    date: now - daysAgo * DAY_MS,
    source: 'fit',
    workoutType: distanceKm >= 8 ? 'long_run' : 'easy',
    distanceKm,
    durationSec: Math.round(distanceKm * paceSec),
    avgPaceSecPerKm: paceSec,
    avgHr: 148,
    maxHr: 165,
    avgCadence: 170,
    elevationGain: 15,
    rpe: 5,
    laps: [],
  };
}

describe('evaluateTargetFromHistory', () => {
  const now = new Date('2026-12-15T00:00:00Z').getTime();

  it('menghasilkan status Terjangkau bila prediksi selaras, jarak fondasi terpenuhi, dan ACWR optimal', () => {
    const workouts = [
      makeWorkout(2, 5.2, 480, now),
      makeWorkout(5, 4.5, 485, now),
      makeWorkout(9, 5.0, 490, now),
      makeWorkout(13, 4.0, 485, now),
    ];
    const workloadV2 = makeWorkload({ ewmaAcwr: 1.08 });
    const roadmap = buildRaceChallengeRoadmap({
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 40 * 60,
      predictedSeconds: 40 * 60 + 20,
      readinessStatus: 'realistic',
      successProbabilityPct: 82,
      acwr: 1.08,
      maxHr: 190,
      restingHr: 55,
    });

    const evalRes = evaluateTargetFromHistory({
      workouts,
      workloadV2,
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 40 * 60,
      predictedSeconds: 40 * 60 + 20,
      readinessStatus: 'realistic',
      fastestRecentPaceSec: 475,
      daysRemaining: 46,
      roadmap,
      now,
    });

    assert.equal(evalRes.decision, 'terjangkau');
    assert.equal(evalRes.decisionLabel, 'Terjangkau');
    assert.equal(evalRes.assets.length, 4);
    const speedAsset = evalRes.assets.find((a) => a.label === 'Kecepatan Dasar Terbukti');
    assert.ok(speedAsset != null);
    assert.equal(speedAsset.positive, true);
    assert.equal(
      evalRes.blockers.some((b) => b.title.includes('Kecepatan Dasar Terbukti')),
      false,
    );
    assert.ok(evalRes.predictedVdot != null && evalRes.targetVdot != null);
  });

  it('menandai hambatan ACWR > 1,35 dan status Butuh Peningkatan ketika beban tinggi', () => {
    const workouts = [
      makeWorkout(1, 4.2, 490, now),
      makeWorkout(4, 4.0, 495, now),
      makeWorkout(8, 4.1, 500, now),
    ];
    const workloadV2 = makeWorkload({ ewmaAcwr: 1.52, status: 'high_fatigue' });
    const roadmap = buildRaceChallengeRoadmap({
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 39 * 60 + 50,
      predictedSeconds: 41 * 60 + 20,
      readinessStatus: 'stretch',
      successProbabilityPct: 58,
      acwr: 1.52,
      maxHr: 190,
      restingHr: 55,
    });

    const evalRes = evaluateTargetFromHistory({
      workouts,
      workloadV2,
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 39 * 60 + 50,
      predictedSeconds: 41 * 60 + 20,
      readinessStatus: 'stretch',
      fastestRecentPaceSec: 485,
      daysRemaining: 46,
      roadmap,
      now,
    });

    assert.equal(evalRes.decision, 'butuh_peningkatan');
    assert.equal(evalRes.decisionLabel, 'Butuh Peningkatan');
    const acwrBlocker = evalRes.blockers.find((b) => b.id === 'acwr_overload');
    assert.ok(acwrBlocker != null);
    assert.equal(acwrBlocker.severity, 'alert');
  });

  it('menghasilkan Terlalu Berat untuk Sisa Waktu bila target terlalu agresif terhadap sisa hari', () => {
    const workouts = [makeWorkout(3, 3.5, 510, now)];
    const workloadV2 = makeWorkload({ ewmaAcwr: 1.15 });
    const roadmap = buildRaceChallengeRoadmap({
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 28 * 60,
      predictedSeconds: 42 * 60,
      readinessStatus: 'unrealistic_danger',
      successProbabilityPct: 10,
      acwr: 1.15,
      maxHr: 190,
      restingHr: 55,
    });

    const evalRes = evaluateTargetFromHistory({
      workouts,
      workloadV2,
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 28 * 60,
      predictedSeconds: 42 * 60,
      readinessStatus: 'unrealistic_danger',
      fastestRecentPaceSec: 500,
      daysRemaining: 21,
      roadmap,
      now,
    });

    assert.equal(evalRes.decision, 'terlalu_berat');
    assert.equal(evalRes.decisionLabel, 'Terlalu Berat untuk Sisa Waktu');
  });

  it('memasukkan Celah Kecepatan ke blockers bila pace terbaik masih lebih lambat > 5 dtk/km dari target', () => {
    const workouts = [makeWorkout(2, 5, 510, now)];
    const workloadV2 = makeWorkload({ ewmaAcwr: 1.0 });
    const roadmap = buildRaceChallengeRoadmap({
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 40 * 60, // 8:00/km (480s)
      predictedSeconds: 42 * 60,
      readinessStatus: 'stretch',
      successProbabilityPct: 55,
      acwr: 1.0,
      maxHr: 190,
      restingHr: 55,
    });

    const evalRes = evaluateTargetFromHistory({
      workouts,
      workloadV2,
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 40 * 60,
      predictedSeconds: 42 * 60,
      readinessStatus: 'stretch',
      fastestRecentPaceSec: 500, // 20 dtk/km lebih lambat dari 480s
      daysRemaining: 45,
      roadmap,
      now,
    });

    assert.equal(
      evalRes.assets.some((a) => a.label === 'Kecepatan Dasar Terbukti'),
      false,
    );
    assert.ok(evalRes.blockers.some((b) => b.id === 'pace_gap'));
  });

  it('5K 55:42 -> 49:00 (101 hari / 14,4 mgg, ideal 10–14 mgg, vol 6,4 km/mgg, bestPace 6:02): bukan Terlalu Berat, tanpa kontradiksi, dan blockers terisi', () => {
    // 6 sesi @ ~4.5 km dalam 42 hari => 27 km / 4.2... buat tepat 6,4 km/mgg selama 42 hari (6 minggu) = 38.4 km
    const workouts: Workout[] = [
      makeWorkout(1, 6.4, 650, now),
      makeWorkout(9, 6.4, 660, now),
      makeWorkout(17, 6.4, 665, now),
      makeWorkout(25, 6.4, 670, now),
      makeWorkout(33, 6.4, 670, now),
      makeWorkout(41, 6.4, 675, now),
    ];
    const workloadV2 = makeWorkload({ ewmaAcwr: 1.05 });
    const roadmap = buildRaceChallengeRoadmap({
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 49 * 60, // 2940s
      predictedSeconds: 55 * 60 + 42, // 3342s (gap 12.03%)
      readinessStatus: 'high_risk',
      successProbabilityPct: 24,
      acwr: 1.05,
      maxHr: 190,
      restingHr: 55,
    });

    const evalRes = evaluateTargetFromHistory({
      workouts,
      workloadV2,
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 49 * 60,
      predictedSeconds: 55 * 60 + 42,
      readinessStatus: 'high_risk',
      fastestRecentPaceSec: 362, // 6:02 /km
      daysRemaining: 101, // 14.4 mgg
      roadmap,
      now,
    });

    assert.notEqual(evalRes.decision, 'terlalu_berat');
    assert.equal(evalRes.decisionLabel, 'Menantang / Ambisius');
    assert.equal(evalRes.realisticPrepLabel, '10–14 mgg persiapan + 2 mgg taper');
    assert.doesNotMatch(evalRes.decisionSummary, /sementara sisa waktu tinggal/i);
    assert.match(evalRes.decisionSummary, /14,4 mgg/);
    assert.ok(evalRes.baseProbabilityPct === 24);
    assert.ok(evalRes.horizonProbabilityPct != null && evalRes.horizonProbabilityPct > 24);
    assert.ok(evalRes.assets.some((a) => a.label === 'Kecepatan Dasar Terbukti'));
    assert.ok(evalRes.blockers.length >= 2);
    assert.ok(evalRes.blockers.some((b) => b.id === 'vdot_pace_gap'));
    assert.ok(evalRes.blockers.some((b) => b.id === 'low_weekly_volume'));
  });

  it('weeksLeft < idealMin (49 hari / 7 mgg vs 10–14 mgg): tetap Terlalu Berat dengan selisih minggu akurat', () => {
    const workouts = [makeWorkout(3, 5.0, 620, now)];
    const workloadV2 = makeWorkload({ ewmaAcwr: 1.0 });
    const roadmap = buildRaceChallengeRoadmap({
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 49 * 60,
      predictedSeconds: 55 * 60 + 42,
      readinessStatus: 'high_risk',
      successProbabilityPct: 24,
      acwr: 1.0,
      maxHr: 190,
      restingHr: 55,
    });

    const evalRes = evaluateTargetFromHistory({
      workouts,
      workloadV2,
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 49 * 60,
      predictedSeconds: 55 * 60 + 42,
      readinessStatus: 'high_risk',
      fastestRecentPaceSec: 500,
      daysRemaining: 49, // 7.0 mgg < 10 mgg
      roadmap,
      now,
    });

    assert.equal(evalRes.decision, 'terlalu_berat');
    assert.equal(evalRes.decisionLabel, 'Terlalu Berat untuk Sisa Waktu');
    assert.match(evalRes.decisionSummary, /kurang ~3 mgg/);
    assert.ok(evalRes.horizonProbabilityPct != null && evalRes.horizonProbabilityPct < 24);
  });
});

