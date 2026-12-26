import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserProfile, Workout } from './types.ts';
import {
  calcDailyReadinessV2,
  calcWorkloadMetricsV2,
  calcZoneWeightedTrimpV2,
  classifyAcwrWithFloor,
  classifyEwmaAcwrZone,
  classifyHrZoneIndex,
  estimatePlannedSessionTrimpV2,
  evaluateDualGuardAcwr,
  projectEwmaAcwr7Days,
  resolveHrBoundsV2,
  simulateEwma,
} from './engineV2.ts';
import { ACWR_HIGH_RISK } from '../engine/thresholds.ts';
import { resolvePositiveEf } from '../engine/analytics/workloadBase.ts';
import { buildHrZoneTable, calcHrZonePresetRange, zoneRestingHr } from '../plans/hrZones.ts';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 13, 8, 0, 0).getTime();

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
  const durationSec = overrides.durationSec ?? 2400;
  return {
    date: NOW - 2 * DAY,
    source: 'fit',
    workoutType: 'easy',
    distanceKm,
    durationSec,
    avgPaceSecPerKm: durationSec / distanceKm,
    avgHr: 148,
    maxHr: 162,
    avgCadence: 162,
    elevationGain: 15,
    rpe: 4,
    laps: [],
    ...overrides,
  };
}

describe('calcZoneWeightedTrimpV2', () => {
  const hrBounds = { restingHr: 58, maxHr: 195 };

  it('memberi bobot beban jauh lebih tinggi pada sesi Z4/Z5 + RPE tinggi dibanding easy Z1/Z2', () => {
    const easyZ2 = makeWorkout({
      workoutType: 'easy',
      durationSec: 1800, // 30 mnt
      avgHr: 145, // ~63.5% HRR -> Z2
      rpe: 4,
    });
    const intervalZ4Z5 = makeWorkout({
      workoutType: 'interval',
      durationSec: 1800, // 30 mnt
      avgHr: 178, // ~87.6% HRR -> Z4
      rpe: 9,
      hrZonePct: [10, 15, 15, 35, 25],
    });

    const loadEasy = calcZoneWeightedTrimpV2(easyZ2, hrBounds);
    const loadHard = calcZoneWeightedTrimpV2(intervalZ4Z5, hrBounds);

    assert.ok(loadHard > loadEasy * 2, `Expected hard load (${loadHard}) > 2x easy (${loadEasy})`);
  });

  it('memanfaatkan intervalLaps dan laps per km ketika hrZonePct tidak tersedia', () => {
    const withIntervals = makeWorkout({
      workoutType: 'interval',
      durationSec: 1800,
      avgHr: 155,
      rpe: 8,
      intervalLaps: [
        { lap: 1, durationSec: 600, distanceKm: 1.5, paceSec: 400, avgHr: 142 }, // Z2
        { lap: 2, durationSec: 600, distanceKm: 2.0, paceSec: 300, avgHr: 186 }, // Z5
        { lap: 3, durationSec: 600, distanceKm: 1.5, paceSec: 400, avgHr: 142 }, // Z2
      ],
    });
    const withLaps = makeWorkout({
      workoutType: 'tempo',
      durationSec: 1800,
      avgHr: 155,
      rpe: 7,
      laps: [
        { km: 1, paceSec: 360, avgHr: 148 },
        { km: 2, paceSec: 330, avgHr: 172 },
        { km: 3, paceSec: 325, avgHr: 176 },
      ],
    });

    assert.ok(calcZoneWeightedTrimpV2(withIntervals, hrBounds) > 80);
    assert.ok(calcZoneWeightedTrimpV2(withLaps, hrBounds) > 70);
  });
});

describe('calcWorkloadMetricsV2 (EWMA ACWR, EF & Pa:Hr)', () => {
  it('menjaga EWMA ACWR pada zona sweet_spot (0,80–1,30) saat latihan stabil 28 hari', () => {
    const steadyWorkouts: Workout[] = [];
    for (let d = 28; d >= 0; d -= 2) {
      steadyWorkouts.push(
        makeWorkout({
          date: NOW - d * DAY,
          workoutType: 'easy',
          distanceKm: 5,
          durationSec: 2100,
          avgHr: 148,
          rpe: 5,
        }),
      );
    }

    const wl = calcWorkloadMetricsV2(steadyWorkouts, profile, NOW);
    assert.ok(wl.ewmaAcwr != null);
    assert.ok(
      wl.ewmaAcwr >= 0.8 && wl.ewmaAcwr <= 1.3,
      `Expected steady EWMA ACWR in [0.8, 1.3], got ${wl.ewmaAcwr}`,
    );
    assert.equal(wl.status, 'sweet_spot');
  });

  it('mendeteksi lonjakan beban akut EWMA ACWR > 1,30 saat intensitas & volume melonjak mendadak', () => {
    const spikeWorkouts: Workout[] = [];
    for (let d = 30; d >= 8; d -= 3) {
      spikeWorkouts.push(
        makeWorkout({
          date: NOW - d * DAY,
          workoutType: 'easy',
          distanceKm: 3,
          durationSec: 1350,
          avgHr: 138,
          rpe: 3,
        }),
      );
    }
    // Lonjakan tajam 3 hari terakhir
    for (const d of [2, 1, 0]) {
      spikeWorkouts.push(
        makeWorkout({
          date: NOW - d * DAY,
          workoutType: 'interval',
          distanceKm: 12,
          durationSec: 4200,
          avgHr: 182,
          rpe: 9,
          hrZonePct: [0, 5, 15, 45, 35],
        }),
      );
    }

    const wl = calcWorkloadMetricsV2(spikeWorkouts, profile, NOW);
    assert.ok(wl.ewmaAcwr != null && wl.ewmaAcwr > 1.3, `Expected spike > 1.3, got ${wl.ewmaAcwr}`);
    assert.equal(wl.status, 'high_fatigue');
  });

  it('menghitung EF Z2–Z3 dan Aerobic Decoupling (Pa:Hr) untuk lari >= 25 menit dengan >= 4 lap HR', () => {
    const longSteady = makeWorkout({
      date: NOW - 4 * DAY,
      workoutType: 'long_run',
      distanceKm: 8,
      durationSec: 3840, // 64 mnt
      avgHr: 148,
      laps: [
        { km: 1, paceSec: 480, avgHr: 145 },
        { km: 2, paceSec: 480, avgHr: 146 },
        { km: 3, paceSec: 480, avgHr: 147 },
        { km: 4, paceSec: 480, avgHr: 148 },
        { km: 5, paceSec: 480, avgHr: 149 },
        { km: 6, paceSec: 480, avgHr: 150 },
      ],
    });

    const wl = calcWorkloadMetricsV2([longSteady], profile, NOW);
    assert.ok(wl.efRecent != null && wl.efRecent > 0);
    assert.ok(wl.latestDecouplingPct != null && wl.latestDecouplingPct < 6);
    assert.equal(wl.hasEnduranceLongRunLowDecoupling, true);
  });
});

describe('calcDailyReadinessV2', () => {
  it('merekomendasikan downgrade ke Recovery / Easy Run Z1–Z2 saat tidur pendek (< 5 jam) pada jadwal Speed/Interval', () => {
    const readiness = calcDailyReadinessV2({
      dateIso: '2026-12-13',
      sleepCondition: 'pendek',
      workouts: [makeWorkout({ date: NOW - 3 * DAY })],
      todaySession: {
        date: '2026-12-13',
        kind: 'speed',
        name: 'Interval 5×400m',
        zone: 'interval',
        status: 'upcoming',
      },
      profile,
      now: NOW,
    });

    assert.equal(readiness.shouldDowngrade, true);
    assert.ok(readiness.readinessScorePct <= 58);
    assert.ok(
      readiness.downgradeMessage?.includes('Recovery / Easy Run Z1–Z2 (20–30 mnt) atau Istirahat'),
    );
  });

  it('merekomendasikan downgrade saat EWMA ACWR > 1,35 sebelum sesi Tempo/Speed, dan aman saat tidur cukup + ACWR stabil', () => {
    const steadyWorkouts: Workout[] = [];
    for (let d = 28; d >= 2; d -= 2) {
      steadyWorkouts.push(
        makeWorkout({
          date: NOW - d * DAY,
          workoutType: 'easy',
          distanceKm: 5,
          durationSec: 2100,
          avgHr: 145,
          rpe: 4,
        }),
      );
    }

    const goodReadiness = calcDailyReadinessV2({
      dateIso: '2026-12-13',
      sleepCondition: 'cukup',
      workouts: steadyWorkouts,
      todaySession: {
        date: '2026-12-13',
        kind: 'speed',
        name: 'Tempo Run',
        zone: 'interval',
        status: 'upcoming',
      },
      profile,
      now: NOW,
    });
    assert.equal(goodReadiness.shouldDowngrade, false);
    assert.ok(goodReadiness.readinessScorePct >= 75);

    const overloadWorkouts = [
      ...steadyWorkouts,
      makeWorkout({
        date: NOW - 1 * DAY,
        workoutType: 'race',
        distanceKm: 18,
        durationSec: 6500,
        avgHr: 185,
        rpe: 10,
        hrZonePct: [0, 0, 10, 45, 45],
      }),
      makeWorkout({
        date: NOW,
        workoutType: 'interval',
        distanceKm: 14,
        durationSec: 5000,
        avgHr: 184,
        rpe: 9,
        hrZonePct: [0, 5, 10, 45, 40],
      }),
    ];
    const overloadedReadiness = calcDailyReadinessV2({
      dateIso: '2026-12-13',
      sleepCondition: 'cukup',
      workouts: overloadWorkouts,
      todaySession: {
        date: '2026-12-13',
        kind: 'speed',
        name: 'Tempo Run',
        zone: 'interval',
        status: 'upcoming',
      },
      profile,
      now: NOW,
    });
    assert.equal(overloadedReadiness.shouldDowngrade, true);
    assert.ok(overloadedReadiness.ewmaAcwr != null && overloadedReadiness.ewmaAcwr > 1.35);
  });

  it('mengembalikan label Hari Istirahat saat todaySession berjenis rest dan kondisi tidak kritis', () => {
    const restReadiness = calcDailyReadinessV2({
      dateIso: '2026-12-13',
      sleepCondition: 'cukup',
      workouts: [makeWorkout({ date: NOW - 3 * DAY })],
      todaySession: {
        date: '2026-12-13',
        kind: 'rest',
        name: 'Hari Istirahat',
        zone: 'easy',
        status: 'upcoming',
      },
      profile,
      now: NOW,
    });
    assert.equal(restReadiness.readinessLabel, 'Hari Istirahat');
    assert.equal(restReadiness.readinessTone, 'good');
    assert.equal(restReadiness.shouldDowngrade, false);

    const criticalRest = calcDailyReadinessV2({
      dateIso: '2026-12-13',
      sleepCondition: 'pendek',
      workouts: [makeWorkout({ date: NOW - 3 * DAY })],
      todaySession: {
        date: '2026-12-13',
        kind: 'rest',
        name: 'Hari Istirahat',
        zone: 'easy',
        status: 'upcoming',
      },
      profile,
      now: NOW,
    });
    assert.ok(criticalRest.readinessScorePct < 60);
    assert.equal(criticalRest.readinessLabel, 'Hari Istirahat');
    assert.equal(criticalRest.readinessTone, 'good');
    assert.equal(criticalRest.shouldDowngrade, false);
  });
});

describe('simulateEwma, classifyEwmaAcwrZone & projectEwmaAcwr7Days', () => {
  it('simulateEwma(112.0, 83.6, [0,0,0,0,0]) menghasilkan peluruhan 1,34 -> 1,08 -> 0,87 -> 0,70 -> 0,56 dan transisi zona tepat', () => {
    const startZone = classifyEwmaAcwrZone(Math.round((112.0 / 83.6) * 100) / 100);
    assert.equal(startZone.zone, 'caution');
    assert.equal(classifyEwmaAcwrZone(1.55).zoneLabel, 'Risiko Tinggi (> 1,5)');
    assert.equal(classifyEwmaAcwrZone(null).zone, 'unknown');

    const pts = simulateEwma(112.0, 83.6, [0, 0, 0, 0, 0]);
    assert.equal(pts.length, 5);
    const expected = [1.08, 0.87, 0.70, 0.56];
    expected.forEach((exp, idx) => {
      assert.ok(
        pts[idx].ewmaAcwr != null && Math.abs(pts[idx].ewmaAcwr! - exp) <= 0.02,
        `Hari ${idx + 1}: expected ~${exp}, got ${pts[idx].ewmaAcwr}`,
      );
    });
    assert.equal(pts[0].zone, 'sweet_spot');
    assert.equal(pts[1].zone, 'sweet_spot');
    assert.equal(pts[2].zone, 'undertraining');
    assert.equal(pts[3].zone, 'undertraining');
  });

  it('estimatePlannedSessionTrimpV2 mengembalikan 0 untuk rest dan projectEwmaAcwr7Days tidak menghitung ganda hari ini', () => {
    const hrBounds = { restingHr: 58, maxHr: 195 };
    assert.equal(
      estimatePlannedSessionTrimpV2(
        { kind: 'rest', zone: 'easy', durationMin: 30, distanceKm: 5 },
        hrBounds,
      ),
      0,
    );
    const speedEst = estimatePlannedSessionTrimpV2(
      { kind: 'speed', zone: 'interval', durationMin: null, distanceKm: null },
      hrBounds,
    );
    const recEst = estimatePlannedSessionTrimpV2(
      { kind: 'recovery', zone: 'easy', durationMin: null, distanceKm: null },
      hrBounds,
    );
    assert.ok(speedEst > recEst && recEst > 0);

    // Data riwayat kurang (< 14 hari) -> null
    const shortHistory = [makeWorkout({ date: NOW - 2 * DAY })];
    assert.equal(
      projectEwmaAcwr7Days({
        workouts: shortHistory,
        sessions: [],
        profile,
        todayIso: '2026-12-13',
        now: NOW,
      }),
      null,
    );

    // Riwayat 28 hari berakhir kemarin (belum ada lari hari ini)
    const baseWorkouts: Workout[] = [];
    for (let d = 28; d >= 1; d -= 2) {
      baseWorkouts.push(
        makeWorkout({
          date: NOW - d * DAY,
          workoutType: 'easy',
          distanceKm: 5,
          durationSec: 2100,
          avgHr: 148,
          rpe: 5,
        }),
      );
    }

    const sessions = [
      {
        kind: 'speed' as const,
        zone: 'interval' as const,
        date: '2026-12-13',
        durationMin: 40,
        distanceKm: 6,
        status: 'upcoming' as const,
      },
      {
        kind: 'rest' as const,
        zone: 'easy' as const,
        date: '2026-12-14',
        durationMin: null,
        distanceKm: null,
        status: 'upcoming' as const,
      },
      {
        kind: 'recovery' as const,
        zone: 'easy' as const,
        date: '2026-12-15',
        durationMin: 30,
        distanceKm: 4.5,
        status: 'upcoming' as const,
      },
    ];

    const projBeforeRun = projectEwmaAcwr7Days({
      workouts: baseWorkouts,
      sessions,
      profile,
      todayIso: '2026-12-13',
      now: NOW,
    });
    assert.ok(projBeforeRun);
    assert.equal(projBeforeRun.points.length, 7);
    assert.ok(projBeforeRun.points[0].dailyTrimp > 0, 'Hari ini belum lari -> pakai rencana');
    assert.equal(projBeforeRun.points[1].dailyTrimp, 0, 'Hari rest = 0 TRIMP');

    // Setelah lari hari ini tercatat: TRIMP hari ini hanya dihitung dari workout tercatat, bukan + rencana
    const todayRun = makeWorkout({
      date: NOW,
      workoutType: 'tempo',
      distanceKm: 6,
      durationSec: 2400,
      avgHr: 168,
      rpe: 7,
    });
    const workoutsWithToday = [...baseWorkouts, todayRun];
    const wlWithToday = calcWorkloadMetricsV2(workoutsWithToday, profile, NOW);
    const expectedTodayTrimp = Math.round(calcZoneWeightedTrimpV2(todayRun, hrBounds) * 10) / 10;

    const projAfterRun = projectEwmaAcwr7Days({
      workloadV2: wlWithToday,
      workouts: workoutsWithToday,
      sessions,
      profile,
      todayIso: '2026-12-13',
      now: NOW,
    });
    assert.ok(projAfterRun);
    assert.equal(projAfterRun.points[0].dailyTrimp, expectedTodayTrimp);
    assert.equal(projAfterRun.points[0].ewmaAcwr, wlWithToday.ewmaAcwr);
    assert.equal(projAfterRun.points[1].dailyTrimp, 0);

    // Sesi jalan kaki (walk) di hari-0 tidak menutupi sesi lari terencana yang belum dilakukan
    const todayWalk = makeWorkout({
      date: NOW - 3600_000,
      workoutType: 'walk',
      distanceKm: 2,
      durationSec: 1200,
      avgHr: 105,
      rpe: 2,
    });
    const walkTrimp = Math.round(calcZoneWeightedTrimpV2(todayWalk, hrBounds) * 10) / 10;
    const projWithWalkOnly = projectEwmaAcwr7Days({
      workouts: [...baseWorkouts, todayWalk],
      sessions,
      profile,
      todayIso: '2026-12-13',
      targetDate: '2026-12-13',
      now: NOW,
    });
    assert.ok(projWithWalkOnly);
    assert.ok(
      projWithWalkOnly.points[0].dailyTrimp > walkTrimp + 10,
      `Expected planned run included on top of walk (${projWithWalkOnly.points[0].dailyTrimp} > ${walkTrimp})`,
    );
    assert.equal(projWithWalkOnly.targetOffset, 0);
    assert.ok(projWithWalkOnly.projectedTargetAcwr != null);
  });

  it('menandai Membangun Fondasi & menonaktifkan penalti overload saat ewmaChronic < 30', () => {
    const lowBaselineWorkouts: Workout[] = [
      makeWorkout({ date: NOW - 14 * DAY, workoutType: 'easy', distanceKm: 3.0, durationSec: 1200, avgHr: 138, rpe: 3 }),
      makeWorkout({ date: NOW - 10 * DAY, workoutType: 'easy', distanceKm: 3.0, durationSec: 1200, avgHr: 138, rpe: 3 }),
      makeWorkout({ date: NOW - 5 * DAY, workoutType: 'easy', distanceKm: 3.0, durationSec: 1200, avgHr: 138, rpe: 3 }),
      makeWorkout({ date: NOW - 1 * DAY, workoutType: 'tempo', distanceKm: 6.5, durationSec: 2700, avgHr: 176, rpe: 8 }),
    ];

    const wl = calcWorkloadMetricsV2(lowBaselineWorkouts, profile, NOW);
    assert.ok(wl.ewmaChronic < 30);
    assert.ok(wl.ewmaAcwr != null && wl.ewmaAcwr > 1.35);
    assert.equal(wl.zoneLabel, 'Membangun Fondasi');
    assert.equal(wl.status, 'sweet_spot');

    const readiness = calcDailyReadinessV2({
      dateIso: '2026-12-13',
      sleepCondition: 'cukup',
      workloadV2: wl,
      workouts: lowBaselineWorkouts,
      todaySession: {
        date: '2026-12-13',
        kind: 'speed',
        name: 'Tempo Run',
        zone: 'interval',
        status: 'upcoming',
      },
      profile,
      now: NOW,
    });
    assert.equal(readiness.shouldDowngrade, false);
    assert.ok(readiness.readinessScorePct > 62);
  });

  it('classifyAcwrWithFloor: chronic < 30 & ACWR > 1,3 -> Membangun Fondasi; chronic >= 30 -> klasifikasi normal', () => {
    const low = classifyAcwrWithFloor(1.65, 18);
    assert.equal(low.zone, 'sweet_spot');
    assert.equal(low.status, 'sweet_spot');
    assert.equal(low.zoneLabel, 'Membangun Fondasi');

    const lowCaution = classifyAcwrWithFloor(1.38, 29.9);
    assert.equal(lowCaution.zoneLabel, 'Membangun Fondasi');

    const mature = classifyAcwrWithFloor(1.65, 30);
    assert.equal(mature.zone, 'high_fatigue');
    assert.equal(mature.status, 'high_fatigue');

    const matureCaution = classifyAcwrWithFloor(1.38, 45);
    assert.equal(matureCaution.zone, 'caution');
  });

  it('hrMethod hrmax: klasifikasi zona sesi dan analitik sama persis (memakai %HRmaks)', () => {
    const hrmaxProfile: UserProfile = {
      ...profile,
      maxHr: 190,
      restingHr: 58,
      hrMethod: 'hrmax',
    };
    const bounds = resolveHrBoundsV2(hrmaxProfile, []);
    assert.equal(bounds.hrMethod, 'hrmax');
    assert.equal(bounds.restingHr, 0);
    assert.equal(bounds.maxHr, 190);

    const restHrSession = zoneRestingHr(hrmaxProfile);
    assert.equal(restHrSession, null);

    // Uji titik tengah tiap zona 1..5 dari calcHrZonePresetRange (%HRmaks)
    for (const z of [1, 2, 3, 4, 5] as const) {
      const preset = calcHrZonePresetRange(z, bounds.maxHr, restHrSession);
      assert.ok(preset);
      const midHr = Math.round((preset.min + preset.max) / 2);
      const analyticsZoneIdx = classifyHrZoneIndex(midHr, bounds.restingHr, bounds.maxHr, bounds.hrMethod);
      assert.equal(analyticsZoneIdx + 1, z);
    }

    // Pastikan HR 132 bpm (69,5% dari 190 -> Z2 di %HRmaks) tidak salah jatuh ke Z1 akibat Karvonen (54% HRR)
    assert.equal(classifyHrZoneIndex(132, bounds.restingHr, bounds.maxHr, bounds.hrMethod), 1);
    assert.equal(classifyHrZoneIndex(132, 58, 190, 'hrr'), 0);
  });

  it('buildHrZoneTable dan classifyHrZoneIndex identik pada batas HRR 195/59 (140/141, 153/154, 167/168, 180/181)', () => {
    const table = buildHrZoneTable(195, 59, 'hrr');
    assert.deepEqual(
      table.map((r) => [r.min, r.max]),
      [
        [127, 140],
        [141, 153],
        [154, 167],
        [168, 180],
        [181, 195],
      ],
    );
    const checks: Array<[number, number]> = [
      [140, 0],
      [141, 1],
      [153, 1],
      [154, 2],
      [167, 2],
      [168, 3],
      [180, 3],
      [181, 4],
    ];
    for (const [bpm, expectedIdx] of checks) {
      assert.equal(
        classifyHrZoneIndex(bpm, 59, 195, 'hrr'),
        expectedIdx,
        `BPM ${bpm} expected Z${expectedIdx + 1}`,
      );
    }
  });

  it('resolveHrBoundsV2 menolak lonjakan optik tunggal > 5 bpm via detectPeakHr saat profile.maxHr kosong', () => {
    const noMaxProfile: UserProfile = { ...profile, maxHr: 0 };
    const workouts: Workout[] = [
      makeWorkout({ maxHr: 223 }),
      makeWorkout({ maxHr: 188 }),
      makeWorkout({ maxHr: 185 }),
    ];
    const bounds = resolveHrBoundsV2(noMaxProfile, workouts);
    assert.equal(bounds.maxHr, 188);
  });

  it('calcWorkloadMetricsV2 meneruskan sex female sehingga TRIMP lebih tinggi daripada male', () => {
    const runs = [
      makeWorkout({ date: NOW - 2 * DAY, durationSec: 2700, avgHr: 148, hrZonePct: [0, 100, 0, 0, 0], rpe: 4 }),
    ];
    const maleProfile: UserProfile = { ...profile, maxHr: 195, restingHr: 59, hrMethod: 'hrr', sex: 'male' };
    const femaleProfile: UserProfile = { ...profile, maxHr: 195, restingHr: 59, hrMethod: 'hrr', sex: 'female' };
    const wlMale = calcWorkloadMetricsV2(runs, maleProfile, NOW);
    const wlFemale = calcWorkloadMetricsV2(runs, femaleProfile, NOW);
    assert.ok(wlFemale.totalTrimp7d > wlMale.totalTrimp7d, `Expected female TRIMP ${wlFemale.totalTrimp7d} > male ${wlMale.totalTrimp7d}`);
  });

  it('Batch 2: ACWR_HIGH_RISK konsisten di classifyEwmaAcwrZone & evaluateDualGuardAcwr serta resolvePositiveEf aman', () => {
    assert.equal(classifyEwmaAcwrZone(ACWR_HIGH_RISK).zone, 'caution');
    assert.equal(classifyEwmaAcwrZone(ACWR_HIGH_RISK + 0.01).zone, 'high_fatigue');
    assert.equal(
      evaluateDualGuardAcwr({ peakAcwr: ACWR_HIGH_RISK, ewmaChronic: 40, weeklyRampPct: 5 })
        .isRealOverload,
      false,
    );
    assert.equal(
      evaluateDualGuardAcwr({ peakAcwr: ACWR_HIGH_RISK + 0.01, ewmaChronic: 40, weeklyRampPct: 5 })
        .isRealOverload,
      true,
    );
    const badEf = resolvePositiveEf({
      efficiencyFactor: Number.NaN,
      distanceKm: 5,
      durationSec: 3000,
      avgHr: 150,
    });
    assert.ok(badEf != null && badEf > 0 && Number.isFinite(badEf));
    const zeroEf = resolvePositiveEf({
      efficiencyFactor: 0,
      distanceKm: 5,
      durationSec: 3000,
      avgHr: 150,
    });
    assert.ok(zeroEf != null && Math.abs(zeroEf - 100 / 150) < 0.001);
  });
});


