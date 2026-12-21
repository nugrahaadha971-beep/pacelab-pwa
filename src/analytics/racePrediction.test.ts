import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserProfile, Workout } from './types.ts';
import {
  calculate5KPrediction,
  evaluateGapProbability,
  extractActiveRunSegmentFor5K,
  PREDICTION_RIEGEL_EXPONENT,
  predictAllStandardDistancesFrom5K,
  predictRaceDistance,
} from './racePrediction.ts';
import { penaltyPct } from './predictor.ts';
import { buildRaceDaySnapshot } from './raceDayAnalyzer.ts';
import { computeActiveTargetProjection, computeSub40Projection } from './progressionStats.ts';
import { evaluateTargetFromHistory } from './raceEvaluation.ts';
import { buildRaceChallengeRoadmap } from './raceRoadmap.ts';
import { evaluateTargetReadiness } from '../plans/raceDayPacing.ts';
import type { WorkloadMetricsV2 } from './engineV2Types.ts';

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
      workoutType: 'tempo',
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

  it('mengecualikan sesi interval dari kandidat Top 2 proyeksi Riegel 5K sementara tempo tetap berbobot 1,08', () => {
    const fastInterval = makeWorkout({
      date: NOW - 2 * DAY,
      workoutType: 'interval',
      distanceKm: 3.5,
      durationSec: 1750,
      intervalLaps: [
        { lap: 1, distanceKm: 0.8, durationSec: 280, paceSec: 350, avgHr: 182 }, // ~5:50/km
        { lap: 2, distanceKm: 0.4, durationSec: 320, paceSec: 800, avgHr: 140 },
        { lap: 3, distanceKm: 0.8, durationSec: 280, paceSec: 350, avgHr: 184 },
        { lap: 4, distanceKm: 0.4, durationSec: 320, paceSec: 800, avgHr: 142 },
      ],
    });
    const steadyTempo = makeWorkout({
      date: NOW - 5 * DAY,
      workoutType: 'tempo',
      distanceKm: 4.0,
      durationSec: 1920, // 8:00/km -> 5K ~2450s
    });

    const predOnlyInterval = calculate5KPrediction([fastInterval], { targetSeconds: 2400, now: NOW });
    assert.equal(predOnlyInterval.hasData, false);

    const predBoth = calculate5KPrediction([fastInterval, steadyTempo], { targetSeconds: 2400, now: NOW });
    const predTempoOnly = calculate5KPrediction([steadyTempo], { targetSeconds: 2400, now: NOW });
    assert.equal(predBoth.hasData, true);
    assert.equal(predBoth.estimatedSec, predTempoOnly.estimatedSec);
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

  it('menjaga guard >= 5 km pada jendela 42 hari dan menerapkan penaltyPct kanonik untuk 21.1K, 42.2K, serta jarak kustom > 12 km', () => {
    // Hanya sesi 3,5 km (< 5 km) -> 5K & 10K terhitung, tetapi 21.1K, 42.2K, dan Custom 15K harus null
    const shortOnly = [
      makeWorkout({ date: NOW - 4 * DAY, distanceKm: 3.5, durationSec: 1260, workoutType: 'tempo' }),
    ];
    const packShort = predictAllStandardDistancesFrom5K(shortOnly, { weatherCondition: 'cool', now: NOW });
    assert.ok(packShort.byDistance['5K'].estimatedSec != null);
    assert.ok(packShort.byDistance['10K'].estimatedSec != null);
    for (const d of ['21.1K', '42.2K'] as const) {
      assert.equal(packShort.byDistance[d].estimatedSec, null);
      assert.equal(packShort.byDistance[d].estimatedFormatted, null);
      assert.equal(packShort.byDistance[d].estimatedPaceSecPerKm, null);
      assert.equal(packShort.byDistance[d].optimisticSec, null);
      assert.equal(packShort.byDistance[d].conservativeSec, null);
    }
    const custom15Short = predictRaceDistance(shortOnly, 'Custom', {
      customDistanceKm: 15,
      weatherCondition: 'cool',
      now: NOW,
    });
    assert.equal(custom15Short.estimatedSec, null);
    assert.equal(custom15Short.estimatedFormatted, null);

    // Tambah sesi >= 5 km valid dalam 42 hari -> 21.1K, 42.2K, & Custom 15K aktif + kena penaltyPct
    const with5k = [
      ...shortOnly,
      makeWorkout({ date: NOW - 10 * DAY, distanceKm: 6, durationSec: 2280, workoutType: 'easy' }),
    ];
    const hmPred = predictRaceDistance(with5k, '21.1K', {
      distanceLabel: 'HM',
      weatherCondition: 'cool',
      now: NOW,
    });
    const expectedHmPen = penaltyPct('21.1K', with5k, NOW);
    assert.ok(expectedHmPen > 0);
    assert.equal(hmPred.canonicalTarget, '21.1K');
    assert.equal(hmPred.penaltyPct, expectedHmPen);
    assert.ok(hmPred.estimatedSec != null && hmPred.estimatedFormatted != null);
    assert.ok(hmPred.optimisticSec != null && hmPred.conservativeSec != null);
    assert.ok(hmPred.estimatedPaceSecPerKm != null);

    const custom15 = predictRaceDistance(with5k, 'Custom', {
      customDistanceKm: 15,
      weatherCondition: 'cool',
      now: NOW,
    });
    const expected15Pen = penaltyPct('Custom', with5k, NOW, 15);
    assert.ok(expected15Pen > 0);
    assert.equal(custom15.canonicalTarget, 'Custom');
    assert.equal(custom15.penaltyPct, expected15Pen);
    assert.ok(custom15.estimatedSec != null);
  });

  it('menjaga paritas prediksi (weatherCondition: cool) antar pemanggil untuk 21.1K, 42.2K, dan kustom 15K', () => {
    const workouts: Workout[] = [
      makeWorkout({ date: NOW - 13 * DAY, distanceKm: 8, durationSec: 3200, workoutType: 'easy' }),
      makeWorkout({ date: NOW - 8 * DAY, distanceKm: 6, durationSec: 2100, workoutType: 'tempo' }),
      makeWorkout({ date: NOW - 3 * DAY, distanceKm: 12, durationSec: 5040, workoutType: 'long_run' }),
    ];

    const pack = predictAllStandardDistancesFrom5K(workouts, {
      weatherCondition: 'cool',
      now: NOW,
    });

    // 21.1K parity: predictRaceDistance (label HM) vs predictAllStandardDistancesFrom5K vs evaluateTargetReadiness vs buildRaceDaySnapshot
    const hmDirect = predictRaceDistance(workouts, '21.1K', {
      distanceLabel: 'HM',
      targetSeconds: 7800,
      weatherCondition: 'cool',
      now: NOW,
    });
    const hmReadiness = evaluateTargetReadiness({
      distanceKm: 21.0975,
      targetSeconds: 7800,
      workouts,
      weatherCondition: 'cool',
      now: NOW,
    });
    const hmSnapshot = buildRaceDaySnapshot({
      profile: { ...profile, targetDistance: '21.1K', targetTimeSec: 7800 },
      workouts,
      now: NOW,
    });
    assert.equal(hmDirect.estimatedSec, pack.byDistance['21.1K'].estimatedSec);
    assert.equal(hmReadiness.predictedRaceSeconds, hmDirect.estimatedSec);
    assert.equal(hmSnapshot.hasPredictionBasis, true);
    assert.equal(hmSnapshot.estimatedFinishSec, hmDirect.estimatedSec);

    // 42.2K parity
    const fmDirect = predictRaceDistance(workouts, '42.2K', {
      distanceLabel: 'FM',
      targetSeconds: 18000,
      weatherCondition: 'cool',
      now: NOW,
    });
    const fmReadiness = evaluateTargetReadiness({
      distanceKm: 42.195,
      targetSeconds: 18000,
      workouts,
      weatherCondition: 'cool',
      now: NOW,
    });
    const fmSnapshot = buildRaceDaySnapshot({
      profile: { ...profile, targetDistance: '42.2K', targetTimeSec: 18000 },
      workouts,
      now: NOW,
    });
    assert.equal(fmDirect.estimatedSec, pack.byDistance['42.2K'].estimatedSec);
    assert.equal(fmReadiness.predictedRaceSeconds, fmDirect.estimatedSec);
    assert.equal(fmSnapshot.hasPredictionBasis, true);
    assert.equal(fmSnapshot.estimatedFinishSec, fmDirect.estimatedSec);

    // Custom > 12 km (15K) parity
    const customDirect = predictRaceDistance(workouts, 'Custom', {
      customDistanceKm: 15,
      targetSeconds: 5400,
      weatherCondition: 'cool',
      now: NOW,
    });
    const customReadiness = evaluateTargetReadiness({
      distanceKm: 15,
      targetSeconds: 5400,
      workouts,
      weatherCondition: 'cool',
      now: NOW,
    });
    const customSnapshot = buildRaceDaySnapshot({
      profile: { ...profile, targetDistance: '15K', customDistanceKm: 15, targetTimeSec: 5400 },
      workouts,
      now: NOW,
    });
    assert.equal(customReadiness.predictedRaceSeconds, customDirect.estimatedSec);
    assert.equal(customSnapshot.hasPredictionBasis, true);
    assert.equal(customSnapshot.estimatedFinishSec, customDirect.estimatedSec);
  });

  it('menolak run-walk (walkShare > 0.15), easy_strides, dan fartlek dari proyeksi 5K', () => {
    const runWalk: Workout = {
      id: 901,
      date: NOW - 2 * DAY,
      source: 'fit',
      workoutType: 'easy',
      distanceKm: 3.0,
      durationSec: 1800,
      avgPaceSecPerKm: 600,
      avgHr: 148,
      maxHr: 165,
      avgCadence: 145,
      elevationGain: 0,
      rpe: 5,
      runSec: 900,
      walkSec: 900,
      runPaceSecPerKm: 420,
      walkCount: 6,
      laps: [],
    };
    const strides: Workout = {
      ...runWalk,
      id: 902,
      runSec: 1600,
      walkSec: 100,
      sessionPatternOverride: 'easy_strides',
    };
    const fartlek: Workout = {
      ...runWalk,
      id: 903,
      runSec: 1600,
      walkSec: 100,
      note: 'Fartlek ringan 6x1 menit',
    };

    assert.equal(extractActiveRunSegmentFor5K(runWalk), null);
    assert.equal(extractActiveRunSegmentFor5K(strides), null);
    assert.equal(extractActiveRunSegmentFor5K(fartlek), null);

    const pred = calculate5KPrediction([runWalk, strides, fartlek], { now: NOW });
    assert.equal(pred.hasData, true);
    assert.equal(pred.usedRunWalkFallback, true);
    assert.equal(pred.confidence, 'rendah');
    assert.equal(pred.validSessionCount, 0);
  });

  it('Prioritas #3 menghitung jarak dan durasi berbobot distM pada lap parsial', () => {
    const partialLaps: Workout = {
      id: 904,
      date: NOW - 1 * DAY,
      source: 'fit',
      workoutType: 'easy',
      distanceKm: 3.5,
      durationSec: 2100,
      avgPaceSecPerKm: 600,
      avgHr: 150,
      maxHr: 166,
      avgCadence: 164,
      elevationGain: 0,
      rpe: 5,
      laps: [
        { km: 1, paceSec: 480, avgHr: 148, distM: 1000 },
        { km: 2, paceSec: 500, avgHr: 152, distM: 1000 },
        { km: 3, paceSec: 520, avgHr: 156, distM: 500, isPartial: true },
        { km: 4, paceSec: 720, avgHr: 130, distM: 1000 },
      ],
    };
    const seg = extractActiveRunSegmentFor5K(partialLaps);
    assert.ok(seg);
    assert.equal(seg.segmentDistanceKm, 2.5);
    assert.equal(seg.segmentDurationSec, 1240);
    assert.ok(Math.abs(seg.segmentPaceSecPerKm - 496) < 0.01);
  });

  it('menolak sesi run-walk 5 km (walkShare = 0.25) sebagai pembuka proyeksi 21.1K dan 42.2K', () => {
    const base3k: Workout = {
      id: 910,
      date: NOW - 4 * DAY,
      source: 'fit',
      workoutType: 'easy',
      distanceKm: 3,
      durationSec: 1200,
      avgPaceSecPerKm: 400,
      avgHr: 155,
      maxHr: 170,
      avgCadence: 168,
      elevationGain: 0,
      rpe: 6,
      laps: [],
    };
    const runWalk5k: Workout = {
      id: 911,
      date: NOW - 2 * DAY,
      source: 'fit',
      workoutType: 'easy',
      distanceKm: 5,
      durationSec: 2800,
      avgPaceSecPerKm: 560,
      avgHr: 148,
      maxHr: 165,
      avgCadence: 150,
      elevationGain: 0,
      rpe: 5,
      runSec: 2100,
      walkSec: 700, // walkShare = 0.25 > 0.15
      laps: [],
    };

    const hm = predictRaceDistance([base3k, runWalk5k], '21.1K', { now: NOW });
    const fm = predictRaceDistance([base3k, runWalk5k], '42.2K', { now: NOW });
    assert.equal(hm.estimatedSec, null);
    assert.equal(fm.estimatedSec, null);
  });

  it('menurunkan confidence dari base5K dan mengisi extrapolationWarning untuk 42.2K dari basis 5 km', () => {
    const runs5k: Workout[] = [0, 3, 6, 9].map((daysAgo, i) => ({
      id: 920 + i,
      date: NOW - daysAgo * DAY,
      source: 'fit',
      workoutType: i === 0 ? 'tempo' : 'easy',
      distanceKm: 5,
      durationSec: 1800,
      avgPaceSecPerKm: 360,
      avgHr: 158,
      maxHr: 176,
      avgCadence: 170,
      elevationGain: 0,
      rpe: i === 0 ? 7 : 5,
      laps: [],
    }));

    const fm = predictRaceDistance(runs5k, '42.2K', { now: NOW });
    assert.equal(fm.base5K.confidence, 'tinggi');
    assert.equal(fm.confidence, 'sedang');
    assert.equal(fm.confidenceLabel, 'Sedang');
    assert.ok(fm.extrapolationWarning && fm.extrapolationWarning.includes('42.2K'));
  });

  it('menyamakan VDOT (14,1) untuk estimasi 5K 55:42 di calculate5KPrediction, computeActiveTargetProjection, dan evaluateTargetFromHistory', () => {
    // Segmen 2 km yang setelah Riegel 1,09 + Top-2/tanpa blend menghasilkan estimasi 5K tepat ~55:42 (3342 dtk)
    const seg2kDur = Math.round(3342 / Math.pow(5 / 2, PREDICTION_RIEGEL_EXPONENT));
    const workouts: Workout[] = [
      makeWorkout({
        date: NOW - 4 * DAY,
        workoutType: 'tempo',
        distanceKm: 2,
        durationSec: seg2kDur,
        avgHr: 165,
      }),
    ];
    const target45Profile: UserProfile = {
      ...profile,
      targetDistance: '5K',
      targetTimeSec: 45 * 60, // 45:00
    };

    const base5k = calculate5KPrediction(workouts, { targetSeconds: 2700, now: NOW });
    const statProj = computeActiveTargetProjection(workouts, target45Profile, NOW);
    const distPred = predictRaceDistance(workouts, '5K', {
      targetSeconds: 2700,
      weatherCondition: 'cool',
      now: NOW,
    });
    const roadmap = buildRaceChallengeRoadmap({
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 2700,
      predictedSeconds: distPred.estimatedSec,
      readinessStatus: distPred.readinessStatus,
      successProbabilityPct: distPred.successProbabilityPct,
      acwr: 1.0,
      maxHr: 195,
      restingHr: 58,
    });
    const stubWorkload: WorkloadMetricsV2 = {
      ewmaAcute: 40,
      ewmaChronic: 40,
      ewmaAcwr: 1.0,
      status: 'sweet_spot',
      zone: 'sweet_spot',
      zoneLabel: 'Optimal (0,80–1,30)',
      historyDays: 28,
      totalTrimp7d: 140,
      totalTrimp28d: 560,
      ewmaSeries: [],
      efRecent: 1.0,
      efPrior: 1.0,
      efChangePct: 0,
      efImproving: false,
      efSeries: [],
      latestDecouplingPct: 4,
      avgDecouplingPct: 4,
      decouplingSampleCount: 1,
      hasEnduranceLongRunLowDecoupling: false,
    };
    const evalRes = evaluateTargetFromHistory({
      workouts,
      workloadV2: stubWorkload,
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 2700,
      predictedSeconds: distPred.estimatedSec,
      readinessStatus: distPred.readinessStatus,
      fastestRecentPaceSec: base5k.bestRecentPaceSecPerKm,
      daysRemaining: 13, // 2026-12-27 - 2026-12-14
      roadmap,
      now: NOW,
    });

    assert.equal(base5k.estimatedSec, 3342);
    assert.equal(base5k.vdotScore, 14.1);
    assert.equal(distPred.vdotScore, 14.1);
    assert.equal(statProj.vdotScore, 14.1);
    assert.equal(evalRes.predictedVdot, 14.1);

    // Kurva Peluang Berhasil identik dan mencapai floor 10% pada selisih >= +11:00
    assert.equal(evaluateGapProbability(3342, 2700).successProbabilityPct, 11);
    assert.equal(evaluateGapProbability(3342, 2400).successProbabilityPct, 10);
    assert.equal(statProj.successProbabilityPct, evalRes.horizonProbabilityPct);
  });

  it('memakai sesi lari kontinu ≥ 1,5 km terbaru di luar 42 hari sebagai fallback berlabel keyakinan rendah', () => {
    const olderFast = makeWorkout({
      id: 950,
      date: NOW - 120 * DAY,
      workoutType: 'tempo',
      distanceKm: 5,
      durationSec: 1800,
    });
    const moreRecentOld = makeWorkout({
      id: 951,
      date: NOW - 55 * DAY,
      workoutType: 'easy',
      distanceKm: 4,
      durationSec: 2000,
    });
    const recentWalk = makeWorkout({
      id: 952,
      date: NOW - 2 * DAY,
      workoutType: 'walk',
      distanceKm: 3,
      durationSec: 2400,
    });

    const pred = calculate5KPrediction([olderFast, moreRecentOld, recentWalk], { now: NOW });
    assert.equal(pred.hasData, true);
    assert.equal(pred.usedFallbackHistory, true);
    assert.equal(pred.basisAgeDays, 55);
    assert.equal(pred.confidence, 'rendah');
    assert.equal(pred.confidenceLabel, 'Rendah');
    assert.equal(pred.validSessionCount, 0);
    assert.equal(pred.hasEnoughHistory, false);
    assert.equal(pred.basisDistanceKm, 4);
    assert.match(pred.detailMessage, /estimasi dari riwayat lama/i);
    assert.match(pred.historyWarning ?? '', /55 hari lalu/);
  });

  it('menyusun exclusionStats & emptyReasonSummary spesifik saat workouts ada tetapi semua tersaring', () => {
    const workouts: Workout[] = [
      makeWorkout({ id: 960, date: NOW - 2 * DAY, workoutType: 'walk', distanceKm: 3, durationSec: 2400 }),
      makeWorkout({ id: 961, date: NOW - 3 * DAY, workoutType: 'easy', distanceKm: 1.2, durationSec: 900, runSec: 600, walkSec: 300 }),
      makeWorkout({ id: 962, date: NOW - 4 * DAY, workoutType: 'easy', distanceKm: 1.0, durationSec: 480 }),
      makeWorkout({ id: 963, date: NOW - 5 * DAY, workoutType: 'interval', distanceKm: 3, durationSec: 1200 }),
    ];

    const pred = calculate5KPrediction(workouts, { now: NOW });
    assert.equal(pred.hasData, false);
    assert.equal(pred.usedFallbackHistory, false);
    assert.equal(pred.usedRunWalkFallback, false);
    assert.equal(pred.exclusionStats?.totalWorkouts, 4);
    assert.equal(pred.exclusionStats?.walkCount, 1);
    assert.equal(pred.exclusionStats?.highWalkShareCount, 1);
    assert.equal(pred.exclusionStats?.tooShortCount, 1);
    assert.equal(pred.exclusionStats?.intervalCount, 1);
    assert.match(pred.emptyReasonSummary ?? '', /Ada 4 sesi/);
    assert.match(pred.emptyReasonSummary ?? '', /1 run-walk/);
    assert.match(pred.emptyReasonSummary ?? '', /1 jalan kaki/);
    assert.match(pred.emptyReasonSummary ?? '', /1 < 1,5 km/);
    assert.match(pred.emptyReasonSummary ?? '', /1 interval/);
    assert.ok(!/Kosong/i.test(pred.headline));

    const trulyEmpty = calculate5KPrediction([], { now: NOW });
    assert.equal(trulyEmpty.hasData, false);
    assert.equal(trulyEmpty.exclusionStats?.totalWorkouts, 0);
    assert.equal(trulyEmpty.headline, 'Data Riwayat Latihan Masih Kosong');
  });

  it('Prioritas 2: memakai race run-walk 5,39 km / 3130 dtk (walkSec 1125) sebagai estimasi 5K ~48–50 mnt saat Prioritas 1 kosong', () => {
    const workouts: Workout[] = [
      makeWorkout({ id: 1, date: NOW - 2 * DAY, workoutType: 'walk', distanceKm: 3.0, durationSec: 2500 }),
      makeWorkout({
        id: 2,
        date: NOW - 3 * DAY,
        workoutType: 'easy',
        distanceKm: 4.0,
        durationSec: 2900,
        runSec: 1700,
        walkSec: 1200, // walkShare ~41%
      }),
      makeWorkout({
        id: 10,
        date: NOW - 15 * DAY,
        workoutType: 'race',
        distanceKm: 5.39,
        durationSec: 3130,
        runSec: 2005,
        walkSec: 1125, // walkShare ~36%
      }),
    ];

    const pred = calculate5KPrediction(workouts, { now: NOW });
    assert.equal(pred.hasData, true);
    assert.equal(pred.usedRunWalkFallback, true);
    assert.equal(pred.confidence, 'rendah');
    assert.equal(pred.confidenceLabel, 'Rendah');
    assert.equal(pred.validSessionCount, 0);
    assert.equal(pred.basisDistanceKm, 5.39);
    assert.equal(pred.basisDurationSec, 3130);
    assert.ok(
      pred.estimatedSec != null && pred.estimatedSec >= 48 * 60 && pred.estimatedSec <= 50 * 60,
      `Expected 48–50 min, got ${pred.estimatedSec}s (${pred.estimatedFormatted})`,
    );
  });
});


