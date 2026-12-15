import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserProfile, Workout } from './types.ts';
import {
  ACTIVE_RUN_PACE_MAX_SEC,
  buildProgressionChartData,
  computeDevelopmentStatus30d,
  computeHeadToHeadComparison,
  computeSub40Projection,
  extractActiveRunMetrics,
  TARGET_5K_SUB40_SEC,
} from './progressionStats.ts';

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
  const durationSec = overrides.durationSec ?? 2700; // 9:00/km
  return {
    date: NOW - 2 * DAY,
    source: 'fit',
    workoutType: 'easy',
    distanceKm,
    durationSec,
    avgPaceSecPerKm: durationSec / distanceKm,
    avgHr: 150,
    maxHr: 165,
    avgCadence: 160,
    elevationGain: 12,
    rpe: 4,
    laps: [],
    ...overrides,
  };
}

describe('extractActiveRunMetrics', () => {
  it('memisahkan lap kerja interval (< 10:30/km) dari lap jalan kaki pemulihan', () => {
    const w = makeWorkout({
      workoutType: 'interval',
      distanceKm: 4,
      durationSec: 2520, // avg 10:30/km gabungan
      avgPaceSecPerKm: 630,
      avgHr: 150,
      avgCadence: 142,
      intervalLaps: [
        {
          lap: 1,
          distanceKm: 0.8,
          durationSec: 360, // 7:30/km = 450s/km
          paceSec: 450,
          avgHr: 172,
          avgCadence: 174,
          avgStepLengthM: 1.02,
        },
        {
          lap: 2,
          distanceKm: 0.4,
          durationSec: 360, // 15:00/km = 900s/km (jalan)
          paceSec: 900,
          avgHr: 126,
          avgCadence: 112,
          avgStepLengthM: 0.6,
        },
        {
          lap: 3,
          distanceKm: 0.8,
          durationSec: 360,
          paceSec: 450,
          avgHr: 174,
          avgCadence: 176,
          avgStepLengthM: 1.03,
        },
      ],
    });

    const m = extractActiveRunMetrics(w);
    assert.equal(m.usedActivePhase, true);
    assert.equal(m.paceSecPerKm, 450);
    assert.equal(m.activeDistanceKm, 1.6);
    assert.equal(m.activeDurationSec, 720);
    assert.ok(m.avgHr != null && m.avgHr >= 172 && m.avgHr <= 174);
    assert.ok(m.cadenceSpm != null && m.cadenceSpm >= 174);
    assert.ok(m.ef != null && m.ef > 0.75);
  });

  it('memfilter lap per-km aktif (< 630 dtk/km) pada sesi run-walk dan memakai data asli jika semua lap > 10:30/km', () => {
    const runWalk = makeWorkout({
      distanceKm: 4,
      durationSec: 2560,
      avgPaceSecPerKm: 640,
      laps: [
        { km: 1, paceSec: 540, avgHr: 152, avgCadence: 162 },
        { km: 2, paceSec: 740, avgHr: 132, avgCadence: 118 }, // jalan
        { km: 3, paceSec: 540, avgHr: 154, avgCadence: 164 },
        { km: 4, paceSec: 740, avgHr: 134, avgCadence: 120 }, // jalan
      ],
    });

    const m = extractActiveRunMetrics(runWalk);
    assert.equal(m.usedActivePhase, true);
    assert.equal(m.paceSecPerKm, 540);
    assert.equal(m.avgHr, 153);
    assert.equal(m.cadenceSpm, 163);
    assert.ok(m.stepLengthM != null && m.stepLengthM > 0.65);

    const slowBeginner = makeWorkout({
      distanceKm: 3,
      durationSec: 2100, // 11:40/km (700s/km)
      avgPaceSecPerKm: 700,
      avgHr: 145,
      avgCadence: 150,
      laps: [
        { km: 1, paceSec: 690, avgHr: 142, avgCadence: 150 },
        { km: 2, paceSec: 700, avgHr: 145, avgCadence: 150 },
        { km: 3, paceSec: 710, avgHr: 148, avgCadence: 150 },
      ],
    });
    const slowMetrics = extractActiveRunMetrics(slowBeginner);
    assert.ok(slowMetrics.paceSecPerKm >= ACTIVE_RUN_PACE_MAX_SEC);
    assert.equal(slowMetrics.usedActivePhase, false);
  });
});

describe('computeDevelopmentStatus30d', () => {
  it('menghitung status Berkembang Positif saat EF naik, pace Z2 membaik, dan kadens meningkat sambil mengecualikan jalan kaki', () => {
    const workouts: Workout[] = [
      // Sesi jalan kaki murni (harus diabaikan)
      makeWorkout({
        date: NOW - 1 * DAY,
        workoutType: 'walk',
        distanceKm: 6,
        durationSec: 4800,
        avgHr: 105,
        avgCadence: 110,
      }),
      // Periode 14–28 hari lalu (baseline lebih lambat & HR lebih tinggi)
      makeWorkout({
        date: NOW - 24 * DAY,
        workoutType: 'easy',
        distanceKm: 4,
        durationSec: 2280, // 9:30/km = 570s
        avgHr: 158,
        avgCadence: 154,
      }),
      makeWorkout({
        date: NOW - 20 * DAY,
        workoutType: 'easy',
        distanceKm: 4,
        durationSec: 2280,
        avgHr: 156,
        avgCadence: 156,
      }),
      makeWorkout({
        date: NOW - 17 * DAY,
        workoutType: 'easy',
        distanceKm: 4.5,
        durationSec: 2565,
        avgHr: 157,
        avgCadence: 155,
      }),
      // Periode 0–14 hari terakhir (lebih cepat, HR turun, kadens naik)
      makeWorkout({
        date: NOW - 10 * DAY,
        workoutType: 'easy',
        distanceKm: 4.5,
        durationSec: 2340, // 8:40/km = 520s
        avgHr: 148,
        avgCadence: 162,
      }),
      makeWorkout({
        date: NOW - 6 * DAY,
        workoutType: 'easy',
        distanceKm: 5,
        durationSec: 2600,
        avgHr: 146,
        avgCadence: 164,
      }),
      makeWorkout({
        date: NOW - 2 * DAY,
        workoutType: 'easy',
        distanceKm: 5,
        durationSec: 2550, // 8:30/km = 510s
        avgHr: 145,
        avgCadence: 165,
      }),
    ];

    const res = computeDevelopmentStatus30d(workouts, profile, NOW);
    assert.equal(res.hasData, true);
    assert.equal(res.runsCurrent14Count, 3);
    assert.equal(res.runsPrev14Count, 3);
    assert.equal(res.badge, 'Berkembang Positif');
    assert.ok(res.easyPace.deltaSec != null && res.easyPace.deltaSec <= -40);
    assert.ok(res.aerobicEf.deltaPct != null && res.aerobicEf.deltaPct > 10);
    assert.ok(res.cadence.deltaSpm != null && res.cadence.deltaSpm >= 7);
    assert.equal(res.cadence.targetStatus, 'optimal');
  });

  it('menandai Butuh Pemulihan saat EF turun dan HR naik pada beban terkendali', () => {
    const workouts: Workout[] = [
      makeWorkout({ date: NOW - 24 * DAY, distanceKm: 5, durationSec: 2500, avgHr: 142, avgCadence: 162 }),
      makeWorkout({ date: NOW - 20 * DAY, distanceKm: 5, durationSec: 2500, avgHr: 143, avgCadence: 162 }),
      makeWorkout({ date: NOW - 17 * DAY, distanceKm: 5, durationSec: 2500, avgHr: 144, avgCadence: 162 }),
      makeWorkout({ date: NOW - 10 * DAY, distanceKm: 5, durationSec: 2700, avgHr: 165, avgCadence: 158 }),
      makeWorkout({ date: NOW - 4 * DAY, distanceKm: 5, durationSec: 2700, avgHr: 168, avgCadence: 158 }),
    ];

    const res = computeDevelopmentStatus30d(workouts, profile, NOW);
    assert.equal(res.badge, 'Butuh Pemulihan');
    assert.ok(res.aerobicEf.deltaPct != null && res.aerobicEf.deltaPct <= -10);
  });

  it('menandai Beban Terlalu Cepat saat rasio EWMA ACWR melonjak di atas 1.30', () => {
    const workouts: Workout[] = [
      // Riwayat sangat tipis sebelumnya
      makeWorkout({ date: NOW - 25 * DAY, distanceKm: 3, durationSec: 1800, avgHr: 140 }),
      // Lonjakan beban mendadak 3 hari terakhir
      makeWorkout({ date: NOW - 3 * DAY, workoutType: 'tempo', distanceKm: 8, durationSec: 3600, avgHr: 175, rpe: 8 }),
      makeWorkout({ date: NOW - 2 * DAY, workoutType: 'interval', distanceKm: 7, durationSec: 3300, avgHr: 180, rpe: 9 }),
      makeWorkout({ date: NOW - 1 * DAY, workoutType: 'long_run', distanceKm: 10, durationSec: 5400, avgHr: 172, rpe: 8 }),
    ];

    const res = computeDevelopmentStatus30d(workouts, profile, NOW);
    assert.equal(res.badge, 'Beban Terlalu Cepat');
    assert.ok(res.ewmaAcwr != null && res.ewmaAcwr > 1.3);
  });
});

describe('buildProgressionChartData', () => {
  it('memfilter rentang waktu dan tipe sesi serta mengelompokkan mingguan jika > 14 sesi', () => {
    const workouts: Workout[] = [];
    for (let i = 0; i < 18; i++) {
      workouts.push(
        makeWorkout({
          id: i + 1,
          date: NOW - (i * 3 + 1) * DAY,
          workoutType: i % 3 === 0 ? 'interval' : 'easy',
          distanceKm: 4.5,
          durationSec: 2400 - i * 10,
          avgHr: 152,
          avgCadence: 162,
        }),
      );
    }

    const easyOnly4w = buildProgressionChartData(workouts, profile, '4w', 'easy_long', NOW);
    assert.equal(easyOnly4w.hasData, true);
    assert.equal(easyOnly4w.isWeeklyGrouped, false);
    assert.ok(easyOnly4w.points.length <= 14);

    const speedOnly8w = buildProgressionChartData(workouts, profile, '8w', 'speed', NOW);
    assert.equal(speedOnly8w.hasData, true);
    assert.ok(speedOnly8w.points.length >= 4 && speedOnly8w.points.length <= 8);

    const allSessions = buildProgressionChartData(workouts, profile, 'all', 'all', NOW);
    assert.equal(allSessions.hasData, true);
    assert.equal(allSessions.isWeeklyGrouped, true);
    assert.ok(allSessions.points.every((p) => p.isWeeklyBucket));
  });
});

describe('computeHeadToHeadComparison', () => {
  it('memasangkan sesi lari terbaru dengan sesi bertipe sama 2–4 minggu sebelumnya', () => {
    const workouts: Workout[] = [
      makeWorkout({
        date: NOW - 21 * DAY,
        workoutType: 'easy',
        distanceKm: 5,
        durationSec: 2800, // 9:20/km (560s)
        avgHr: 158,
        avgCadence: 156,
        avgStepLengthM: 0.72,
      }),
      makeWorkout({
        date: NOW - 1 * DAY,
        workoutType: 'easy',
        distanceKm: 5,
        durationSec: 2550, // 8:30/km (510s)
        avgHr: 148,
        avgCadence: 164,
        avgStepLengthM: 0.78,
      }),
    ];

    const h2h = computeHeadToHeadComparison(workouts, NOW);
    assert.equal(h2h.available, true);
    assert.equal(h2h.workoutTypeLabel, 'Easy Run');
    assert.equal(h2h.daysBetween, 20);
    assert.equal(h2h.rows.length, 4);
    assert.equal(h2h.rows[0].id, 'pace');
    assert.equal(h2h.rows[0].tone, 'good');
    assert.equal(h2h.rows[1].id, 'hr');
    assert.equal(h2h.rows[1].tone, 'good');
    assert.equal(h2h.rows[2].id, 'ef');
    assert.equal(h2h.rows[2].tone, 'good');
    assert.equal(h2h.rows[3].id, 'cadence_step');
    assert.equal(h2h.rows[3].tone, 'good');
  });
});

describe('computeSub40Projection', () => {
  it('menghitung estimasi waktu 5K, progress bar, dan sisa jarak waktu menuju 40:00', () => {
    const workouts: Workout[] = [
      // 4 km dalam 33:00 (8:15/km) => estimasi 5K ~41:45 (lebih lambat dari 40:00)
      makeWorkout({
        date: NOW - 4 * DAY,
        workoutType: 'tempo',
        distanceKm: 4,
        durationSec: 1980,
        avgHr: 170,
      }),
    ];

    const proj = computeSub40Projection(workouts, profile, NOW);
    assert.equal(proj.hasData, true);
    assert.equal(proj.targetSec, TARGET_5K_SUB40_SEC);
    assert.equal(proj.achieved, false);
    assert.ok(proj.estimatedSec != null && proj.estimatedSec > TARGET_5K_SUB40_SEC);
    assert.ok(proj.gapSec != null && proj.gapSec > 0);
    assert.ok(proj.progressPct > 50 && proj.progressPct < 100);
    assert.match(proj.statusMessage, /kurang .* lagi menuju Sub-40/);
  });

  it('menandai Target Sub-40 tercapai jika performa fase lari aktif sudah menembus 40:00', () => {
    const workouts: Workout[] = [
      makeWorkout({
        date: NOW - 3 * DAY,
        workoutType: 'race',
        distanceKm: 5,
        durationSec: 2340, // 39:00
        avgHr: 178,
      }),
    ];

    const proj = computeSub40Projection(workouts, profile, NOW);
    assert.equal(proj.hasData, true);
    assert.equal(proj.achieved, true);
    assert.equal(proj.progressPct, 100);
    assert.match(proj.statusMessage, /Target Sub-40 tercapai/);
  });
});
