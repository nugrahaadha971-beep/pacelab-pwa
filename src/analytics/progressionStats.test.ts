import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PlanSession, UserProfile, Workout } from './types.ts';
import {
  ACTIVE_RUN_PACE_MAX_SEC,
  buildProgressionChartData,
  computeActiveTargetProjection,
  computeDevelopmentStatus30d,
  computeHeadToHeadComparison,
  computeSub40Projection,
  computeWeeklyTrendSummary,
  extractActiveRunMetrics,
  formatAcwrAboveLimit,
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

  it('mencegah bias penyintas: sesi dengan 2/7 lap < 630 tanpa kontras >= 1,28x tidak membuang 5 lap lambat', () => {
    const w = makeWorkout({
      workoutType: 'easy',
      distanceKm: 2.02,
      durationSec: 1310,
      avgPaceSecPerKm: 1310 / 2.02, // ~10:49/km
      intervalLaps: [
        { lap: 1, distanceKm: 0.29, durationSec: 179, paceSec: 618, avgHr: 144 }, // < 630
        { lap: 2, distanceKm: 0.29, durationSec: 181, paceSec: 624, avgHr: 146 }, // < 630
        { lap: 3, distanceKm: 0.29, durationSec: 188, paceSec: 648, avgHr: 148 },
        { lap: 4, distanceKm: 0.29, durationSec: 190, paceSec: 655, avgHr: 149 },
        { lap: 5, distanceKm: 0.29, durationSec: 191, paceSec: 659, avgHr: 150 },
        { lap: 6, distanceKm: 0.29, durationSec: 192, paceSec: 662, avgHr: 151 },
        { lap: 7, distanceKm: 0.28, durationSec: 189, paceSec: 675, avgHr: 152 },
      ],
    });
    const m = extractActiveRunMetrics(w);
    // Kontras 675 / 618 = 1.09 (< 1.28) dan durasi < 630 hanya 360 / 1310 = 27% (< 50%)
    assert.equal(m.usedActivePhase, false);
    assert.ok(m.paceSecPerKm >= ACTIVE_RUN_PACE_MAX_SEC);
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

  it('menahan badge Beban Terlalu Cepat saat ewmaChronic < 30 walau ACWR > 1.30', () => {
    // Riwayat tipis 20 hari lalu (chronic sangat kecil) lalu 1 lari sedang 1 hari lalu -> ACWR > 1.3 tetapi chronic < 30
    const workouts: Workout[] = [
      makeWorkout({ date: NOW - 20 * DAY, distanceKm: 2, durationSec: 1200, avgHr: 135, rpe: 3 }),
      makeWorkout({ date: NOW - 1 * DAY, workoutType: 'easy', distanceKm: 5, durationSec: 2700, avgHr: 148, rpe: 4 }),
    ];
    const res = computeDevelopmentStatus30d(workouts, profile, NOW);
    assert.ok(res.ewmaAcwr != null && res.ewmaAcwr > 1.3);
    assert.notEqual(res.badge, 'Beban Terlalu Cepat');
  });

  it('tidak menulis "fase adaptasi stabil" pada summaryText saat absen 14 hari terakhir', () => {
    const workouts: Workout[] = [
      makeWorkout({ date: NOW - 20 * DAY, distanceKm: 5, durationSec: 2700, avgHr: 148 }),
      makeWorkout({ date: NOW - 17 * DAY, distanceKm: 5, durationSec: 2700, avgHr: 148 }),
    ];
    const res = computeDevelopmentStatus30d(workouts, profile, NOW);
    assert.equal(res.runsCurrent14Count, 0);
    assert.equal(res.runsPrev14Count, 2);
    assert.match(res.summaryText, /belum ada sesi lari dalam 14 hari terakhir/i);
    assert.doesNotMatch(res.summaryText, /fase adaptasi stabil/i);
  });

  it('memformat ACWR 1.304 dengan 3 desimal agar tidak kontradiktif dengan batas 1,30', () => {
    const msg = formatAcwrAboveLimit(1.304, 1.3);
    assert.match(msg, /sedikit di atas batas aman 1,30/i);
    assert.match(msg, /1,304/);
    assert.doesNotMatch(msg, /ke 1,30 \(di atas batas aman 1,30\)/);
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
    assert.equal(h2h.rows.length, 5);
    assert.equal(h2h.rows[0].id, 'pace');
    assert.equal(h2h.rows[0].tone, 'good');
    assert.equal(h2h.rows[1].id, 'hr');
    assert.equal(h2h.rows[1].tone, 'good');
    assert.equal(h2h.rows[2].id, 'ef');
    assert.equal(h2h.rows[2].tone, 'good');
    assert.equal(h2h.rows[3].id, 'cadence_step');
    assert.equal(h2h.rows[3].tone, 'good');
    assert.equal(h2h.rows[4].id, 'distance');
  });

  it('Batch 2: tidak menyamakan easy_strides dengan easy murni saat baseline pola sama belum ada', () => {
    const workouts: Workout[] = [
      makeWorkout({
        date: NOW - 21 * DAY,
        workoutType: 'easy',
        distanceKm: 5,
        durationSec: 2800,
        avgHr: 148,
      }),
      makeWorkout({
        date: NOW - 1 * DAY,
        workoutType: 'easy',
        sessionPatternOverride: 'easy_strides',
        distanceKm: 5,
        durationSec: 2700,
        avgHr: 150,
      }),
    ];

    const h2h = computeHeadToHeadComparison(workouts, NOW);
    assert.equal(h2h.available, false);
    assert.equal(h2h.workoutTypeLabel, 'Easy + Strides');
    assert.equal(h2h.rows.length, 0);
  });

  it('Batch 2: memasangkan easy_strides dengan easy_strides sebelumnya walau ada easy murni lebih dekat', () => {
    const workouts: Workout[] = [
      makeWorkout({
        date: NOW - 21 * DAY,
        workoutType: 'easy',
        sessionPatternOverride: 'easy_strides',
        distanceKm: 5,
        durationSec: 2800, // 9:20/km
        avgHr: 150,
      }),
      makeWorkout({
        date: NOW - 16 * DAY,
        workoutType: 'easy',
        distanceKm: 5,
        durationSec: 3000, // easy murni lebih dekat, tidak boleh dipilih
        avgHr: 142,
      }),
      makeWorkout({
        date: NOW - 1 * DAY,
        workoutType: 'easy',
        sessionPatternOverride: 'easy_strides',
        distanceKm: 5,
        durationSec: 2650, // 8:50/km
        avgHr: 146,
      }),
    ];

    const h2h = computeHeadToHeadComparison(workouts, NOW);
    assert.equal(h2h.available, true);
    assert.equal(h2h.workoutTypeLabel, 'Easy + Strides');
    assert.equal(h2h.daysBetween, 20);
    assert.equal(h2h.rows[1].deltaDisplay, '-4 bpm');
    assert.equal(h2h.rows[1].deltaValue, -4);
    assert.equal(typeof h2h.rows[0].deltaValue, 'number');
    assert.equal(typeof h2h.rows[0].latestValue, 'number');
    assert.equal(typeof h2h.rows[0].baselineValue, 'number');
  });

  it('mengenali easy_strides dari nama jadwal plannedSessions tanpa sessionPatternOverride manual', () => {
    const plannedSessions: PlanSession[] = [
      {
        id: 'sch-strides-old',
        weekNo: 1,
        phase: 'base',
        date: '2026-11-22',
        baseDate: '2026-11-22',
        kind: 'recovery',
        name: 'Easy Run + 4x Strides',
        steps: [],
        distanceKm: 5,
        durationMin: 45,
        status: 'completed',
      },
      {
        id: 'sch-easy-mid',
        weekNo: 2,
        phase: 'base',
        date: '2026-11-27',
        baseDate: '2026-11-27',
        kind: 'recovery',
        name: 'Easy Run Santai Z2',
        steps: [],
        distanceKm: 5,
        durationMin: 45,
        status: 'completed',
      },
      {
        id: 'sch-strides-new',
        weekNo: 4,
        phase: 'base',
        date: '2026-12-12',
        baseDate: '2026-12-12',
        kind: 'recovery',
        name: 'Easy Run + 4x Strides',
        steps: [],
        distanceKm: 5,
        durationMin: 43,
        status: 'completed',
      },
    ];
    const workouts: Workout[] = [
      makeWorkout({
        date: NOW - 21 * DAY,
        workoutType: 'easy',
        linkedScheduleId: 'sch-strides-old',
        distanceKm: 5,
        durationSec: 2760,
        avgHr: 149,
      }),
      makeWorkout({
        date: NOW - 16 * DAY,
        workoutType: 'easy',
        linkedScheduleId: 'sch-easy-mid',
        distanceKm: 5,
        durationSec: 3000,
        avgHr: 142,
      }),
      makeWorkout({
        date: NOW - 1 * DAY,
        workoutType: 'easy',
        linkedScheduleId: 'sch-strides-new',
        distanceKm: 5,
        durationSec: 2610,
        avgHr: 145,
      }),
    ];

    const h2h = computeHeadToHeadComparison(workouts, NOW, plannedSessions);
    assert.equal(h2h.available, true);
    assert.equal(h2h.workoutTypeLabel, 'Easy + Strides');
    assert.equal(h2h.daysBetween, 20);
    assert.equal(h2h.rows[1].deltaDisplay, '-4 bpm');
  });

  it('pilihan tanggal manual menggantikan pembanding otomatis dan tanpa pilihan hasil tetap sama', () => {
    const workouts: Workout[] = [
      makeWorkout({ id: 1, date: NOW - 40 * DAY, workoutType: 'easy', distanceKm: 5, durationSec: 2700, avgHr: 152 }),
      makeWorkout({ id: 2, date: NOW - 21 * DAY, workoutType: 'easy', distanceKm: 5, durationSec: 2650, avgHr: 150 }),
      makeWorkout({ id: 3, date: NOW - 1 * DAY, workoutType: 'easy', distanceKm: 5, durationSec: 2550, avgHr: 146 }),
    ];

    const auto = computeHeadToHeadComparison(workouts, NOW);
    assert.equal(auto.available, true);
    assert.equal(auto.latestId, '3');
    assert.equal(auto.baselineId, '2');
    assert.equal(auto.daysBetween, 20);

    const manual = computeHeadToHeadComparison(workouts, NOW, undefined, {
      latestId: '3',
      baselineId: '1',
    });
    assert.equal(manual.available, true);
    assert.equal(manual.latestId, '3');
    assert.equal(manual.baselineId, '1');
    assert.equal(manual.daysBetween, 39);
    assert.equal(manual.rows.find((r) => r.id === 'hr')?.deltaValue, -6);
  });

  it('pilihan dari pola berbeda ditolak dan daftar options maksimal 20 terbaru dulu', () => {
    const workouts: Workout[] = [
      ...Array.from({ length: 24 }, (_, i) =>
        makeWorkout({
          id: i + 1,
          date: NOW - (i + 1) * DAY,
          workoutType: 'easy',
          distanceKm: 5,
          durationSec: 2600,
          avgHr: 146,
        }),
      ),
      makeWorkout({
        id: 99,
        date: NOW - 10 * DAY,
        workoutType: 'tempo',
        distanceKm: 5,
        durationSec: 2200,
        avgHr: 170,
      }),
    ];

    const rejected = computeHeadToHeadComparison(workouts, NOW, undefined, {
      latestId: '1',
      baselineId: '99',
    });
    assert.equal(rejected.available, false);
    assert.equal(rejected.rows.length, 0);
    assert.equal(rejected.options?.length, 20);
    assert.equal(rejected.options?.[0].id, '1');
    assert.ok(rejected.options!.every((o) => o.id !== '99'));
  });

  it('selisih jarak 12% memicu distanceWarning sedangkan 5% tidak', () => {
    const warnCase = [
      makeWorkout({ id: 1, date: NOW - 21 * DAY, workoutType: 'easy', distanceKm: 5.0, durationSec: 2500, avgHr: 148 }),
      makeWorkout({ id: 2, date: NOW - 1 * DAY, workoutType: 'easy', distanceKm: 5.6, durationSec: 2800, avgHr: 148 }),
    ];
    const h2hWarn = computeHeadToHeadComparison(warnCase, NOW);
    assert.equal(h2hWarn.available, true);
    assert.ok(h2hWarn.distanceWarning && h2hWarn.distanceWarning.includes('12%'));
    assert.equal(h2hWarn.rows.find((r) => r.id === 'distance')?.deltaValue, 0.6);

    const okCase = [
      makeWorkout({ id: 1, date: NOW - 21 * DAY, workoutType: 'easy', distanceKm: 5.0, durationSec: 2500, avgHr: 148 }),
      makeWorkout({ id: 2, date: NOW - 1 * DAY, workoutType: 'easy', distanceKm: 5.25, durationSec: 2625, avgHr: 148 }),
    ];
    const h2hOk = computeHeadToHeadComparison(okCase, NOW);
    assert.equal(h2hOk.available, true);
    assert.equal(h2hOk.distanceWarning, null);
    assert.equal(h2hOk.rows.find((r) => r.id === 'distance')?.deltaValue, 0.25);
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

describe('computeActiveTargetProjection', () => {
  it('mengikuti target aktif 5K 45:00 tanpa teks hardcoded Sub-40', () => {
    const workouts: Workout[] = [
      makeWorkout({
        date: NOW - 4 * DAY,
        workoutType: 'tempo',
        distanceKm: 5,
        durationSec: 3342, // 55:42
        avgHr: 165,
      }),
    ];
    const target45Profile: UserProfile = {
      ...profile,
      targetDistance: '5K',
      targetTimeSec: 45 * 60, // 45:00
    };

    const proj = computeActiveTargetProjection(workouts, target45Profile, NOW);
    assert.equal(proj.hasTarget, true);
    assert.equal(proj.hasData, true);
    assert.equal(proj.distanceLabel, '5K');
    assert.equal(proj.targetSec, 2700);
    assert.equal(proj.targetFormatted, '45:00');
    assert.equal(proj.targetPaceFormatted, '9:00/km');
    assert.equal(proj.baselineSec, 4050);
    assert.equal(proj.baselineFormatted, '1:07:30');
    assert.ok(!/Sub-40/i.test(proj.statusMessage));
    assert.match(proj.statusMessage, /5K 45:00/);
  });

  it('mendukung target aktif jarak 10K lewat predictRaceDistance', () => {
    const workouts: Workout[] = [
      makeWorkout({
        date: NOW - 3 * DAY,
        workoutType: 'tempo',
        distanceKm: 6,
        durationSec: 2700, // 7:30/km
        avgHr: 168,
      }),
      makeWorkout({
        date: NOW - 9 * DAY,
        workoutType: 'easy',
        distanceKm: 8,
        durationSec: 3840, // 8:00/km
        avgHr: 152,
      }),
    ];
    const target10kProfile: UserProfile = {
      ...profile,
      targetDistance: '10K',
      targetTimeSec: 65 * 60, // 1:05:00
    };

    const proj = computeActiveTargetProjection(workouts, target10kProfile, NOW);
    assert.equal(proj.hasTarget, true);
    assert.equal(proj.hasData, true);
    assert.equal(proj.distanceLabel, '10K');
    assert.equal(proj.distanceKm, 10);
    assert.equal(proj.targetFormatted, '1:05:00');
    assert.ok(proj.estimatedSec != null && proj.vdotScore != null);
    assert.ok(!/Sub-40/i.test(proj.statusMessage));
  });

  it('mengembalikan fallback netral saat belum ada target aktif di profil', () => {
    const noTargetProfile: UserProfile = {
      ...profile,
      targetTimeSec: 0,
    };

    const proj = computeActiveTargetProjection([], noTargetProfile, NOW);
    assert.equal(proj.hasTarget, false);
    assert.equal(proj.hasData, false);
    assert.equal(proj.estimatedSec, null);
    assert.match(proj.statusMessage, /Belum ada target aktif/);
  });
});

describe('computeWeeklyTrendSummary', () => {
  it('mengelompokkan sesi kalender Senin–Minggu (Minggu 23:59 vs Senin 00:01) dan menandai isPartial', () => {
    // 2026-12-14 adalah hari Senin; 2026-12-13 adalah hari Minggu.
    const nowWed = new Date(2026, 11, 16, 10, 0, 0).getTime();
    const sunNight = new Date(2026, 11, 13, 23, 59, 0).getTime();
    const monMorning = new Date(2026, 11, 14, 0, 1, 0).getTime();

    const workouts: Workout[] = [
      makeWorkout({
        date: sunNight,
        workoutType: 'easy',
        distanceKm: 5,
        durationSec: 2100,
        avgHr: 148,
      }),
      makeWorkout({
        date: monMorning,
        workoutType: 'easy',
        distanceKm: 6,
        durationSec: 2400,
        avgHr: 145,
      }),
      // Jalan kaki harus diabaikan
      makeWorkout({
        date: monMorning + 3600_000,
        workoutType: 'walk',
        distanceKm: 3,
        durationSec: 2400,
        avgHr: 110,
      }),
    ];

    const summary = computeWeeklyTrendSummary(workouts, nowWed);
    assert.equal(summary.hasData, true);
    assert.equal(summary.currentWeek.isPartial, true);
    assert.equal(summary.previousWeek.isPartial, false);
    assert.equal(summary.currentWeek.sessionCount, 1);
    assert.equal(summary.currentWeek.totalDistanceKm, 6);
    assert.equal(summary.previousWeek.sessionCount, 1);
    assert.equal(summary.previousWeek.totalDistanceKm, 5);
  });

  it('menghitung totalDistanceKm, easyAvgPaceSecPerKm, easyAvgHr, easyPct, avg4Weeks, dan delta vs minggu lalu', () => {
    // Rabu, 16 Des 2026 (minggu berjalan mulai Senin 14 Des 2026)
    const nowWed = new Date(2026, 11, 16, 12, 0, 0).getTime();
    const workouts: Workout[] = [
      // Minggu ini (14–20 Des): 1 easy (6 km, 360 dtk/km = 2160s, HR 144) + 1 tempo (4 km, 300 dtk/km = 1200s, HR 168)
      makeWorkout({
        date: new Date(2026, 11, 14, 7, 0, 0).getTime(),
        workoutType: 'easy',
        distanceKm: 6,
        durationSec: 2160,
        avgPaceSecPerKm: 360,
        avgHr: 144,
      }),
      makeWorkout({
        date: new Date(2026, 11, 16, 7, 0, 0).getTime(),
        workoutType: 'tempo',
        distanceKm: 4,
        durationSec: 1200,
        avgPaceSecPerKm: 300,
        avgHr: 168,
      }),
      // Minggu lalu (7–13 Des): 2 easy (5 km, 370 dtk/km = 1850s, HR 150) + (3 km, 370 dtk/km = 1110s, HR 148)
      makeWorkout({
        date: new Date(2026, 11, 8, 7, 0, 0).getTime(),
        workoutType: 'easy',
        distanceKm: 5,
        durationSec: 1850,
        avgPaceSecPerKm: 370,
        avgHr: 150,
      }),
      makeWorkout({
        date: new Date(2026, 11, 11, 7, 0, 0).getTime(),
        workoutType: 'long_run',
        distanceKm: 3,
        durationSec: 1110,
        avgPaceSecPerKm: 370,
        avgHr: 148,
      }),
      // 2 minggu lalu (30 Nov–6 Des): 1 easy 10 km, 380 dtk/km = 3800s, HR 152
      makeWorkout({
        date: new Date(2026, 11, 2, 7, 0, 0).getTime(),
        workoutType: 'easy',
        distanceKm: 10,
        durationSec: 3800,
        avgPaceSecPerKm: 380,
        avgHr: 152,
      }),
    ];

    const summary = computeWeeklyTrendSummary(workouts, nowWed);
    assert.equal(summary.currentWeek.totalDistanceKm, 10);
    assert.equal(summary.currentWeek.easyAvgPaceSecPerKm, 360);
    assert.equal(summary.currentWeek.easyAvgHr, 144);
    assert.equal(summary.currentWeek.easyPct, 64); // 2160 / 3360 = 64.28%
    assert.equal(summary.currentWeek.status8020, 'too_hard');

    assert.equal(summary.previousWeek.totalDistanceKm, 8);
    assert.equal(summary.previousWeek.easyAvgPaceSecPerKm, 370);
    assert.equal(summary.previousWeek.easyAvgHr, 149);
    assert.equal(summary.previousWeek.easyPct, 100);
    assert.equal(summary.previousWeek.status8020, 'base_building');

    // avg4Weeks hanya membagi 2 minggu aktif (minggu lalu 8 km & 2 minggu lalu 10 km)
    assert.equal(summary.avg4Weeks.activeWeeksCount, 2);
    assert.equal(summary.avg4Weeks.totalDistanceKm, 9);
    assert.equal(summary.avg4Weeks.sessionCount, 1.5);
    assert.equal(summary.avg4Weeks.easyAvgPaceSecPerKm, 375);

    assert.equal(summary.deltas.distanceDeltaKm, 2);
    assert.equal(summary.deltas.easyPaceDeltaSec, -10);
    assert.equal(summary.deltas.easyHrDeltaBpm, -5);
  });

  it('aman terhadap riwayat kosong dan data parsial (avgPaceSecPerKm 0, 1 sesi) tanpa NaN atau Infinity', () => {
    const empty = computeWeeklyTrendSummary([], NOW);
    assert.equal(empty.hasData, false);
    assert.equal(empty.avg4Weeks.activeWeeksCount, 0);
    assert.equal(empty.avg4Weeks.totalDistanceKm, 0);
    assert.equal(empty.deltas.distanceDeltaKm, null);
    assert.equal(empty.deltas.easyPaceDeltaSec, null);
    assert.equal(empty.deltas.easyHrDeltaBpm, null);

    const partial = computeWeeklyTrendSummary(
      [
        makeWorkout({
          date: NOW - 1000,
          workoutType: 'easy',
          distanceKm: 5,
          durationSec: 2000,
          avgPaceSecPerKm: 0,
          avgHr: undefined,
        }),
      ],
      NOW,
    );
    assert.equal(partial.hasData, true);
    assert.equal(partial.currentWeek.easyAvgPaceSecPerKm, 400); // fallback durationSec / distanceKm
    assert.equal(partial.currentWeek.easyAvgHr, null);
    assert.equal(partial.currentWeek.status8020, 'insufficient');
    assert.ok(Number.isFinite(partial.currentWeek.totalDistanceKm));
    assert.equal(partial.deltas.distanceDeltaKm, null);
    assert.equal(partial.deltas.easyPaceDeltaSec, null);
    assert.equal(partial.deltas.easyHrDeltaBpm, null);
  });
});


