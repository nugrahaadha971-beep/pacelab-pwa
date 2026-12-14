import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserProfile, Workout } from './types.ts';
import {
  calcDailyReadinessV2,
  calcWorkloadMetricsV2,
  calcZoneWeightedTrimpV2,
  predictRacePerformanceV2,
  predictStandardDistancesV2,
} from './engineV2.ts';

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

describe('predictRacePerformanceV2', () => {
  const runs40Min: Workout[] = [
    makeWorkout({
      date: NOW - 3 * DAY,
      workoutType: 'tempo',
      distanceKm: 5,
      durationSec: 2380, // 39:40 -> ~7:56/km
      avgHr: 172,
      rpe: 7,
    }),
    makeWorkout({
      date: NOW - 8 * DAY,
      workoutType: 'easy',
      distanceKm: 6,
      durationSec: 3000, // 8:20/km
      avgHr: 146,
      rpe: 4,
      laps: [
        { km: 1, paceSec: 500, avgHr: 144 },
        { km: 2, paceSec: 500, avgHr: 145 },
        { km: 3, paceSec: 500, avgHr: 146 },
        { km: 4, paceSec: 500, avgHr: 147 },
        { km: 5, paceSec: 500, avgHr: 147 },
        { km: 6, paceSec: 500, avgHr: 148 },
      ],
    }),
    makeWorkout({
      date: NOW - 14 * DAY,
      workoutType: 'easy',
      distanceKm: 5,
      durationSec: 2460, // 8:12/km
      avgHr: 150,
      rpe: 5,
    }),
    makeWorkout({
      date: NOW - 20 * DAY,
      workoutType: 'easy',
      distanceKm: 5,
      durationSec: 2520,
      avgHr: 148,
      rpe: 4,
    }),
  ];

  it('memblokir target tidak realistis (5K < 30:00 pada riwayat ~40:00) dengan peluang < 15% dan unrealistic_danger', () => {
    const res = predictRacePerformanceV2({
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 29 * 60 + 30, // 29:30 (< 30:00)
      workouts: runs40Min,
      profile,
      now: NOW,
    });

    assert.equal(res.readinessLevel, 'unrealistic_danger');
    assert.ok(
      res.targetSuccessProbabilityPct != null && res.targetSuccessProbabilityPct < 15,
      `Expected probability < 15%, got ${res.targetSuccessProbabilityPct}`,
    );
    assert.equal(res.speedProof?.passed, false);
    assert.ok(res.realisticSeconds != null && res.realisticSeconds >= 2300);
    assert.ok(res.optimisticSeconds != null && res.conservativeSeconds != null);
    assert.ok(res.optimisticSeconds! < res.realisticSeconds! && res.realisticSeconds! < res.conservativeSeconds!);
  });

  it('memilih eksponen Riegel 1.05 untuk lari >= 6 km dengan decoupling < 6%, dan 1.07 jika terjauh < 5 km', () => {
    const resEndurance = predictRacePerformanceV2({
      distanceKm: 10,
      workouts: runs40Min,
      profile,
      now: NOW,
    });
    assert.equal(resEndurance.riegelExponent, 1.05);

    const shortOnly = [
      makeWorkout({ date: NOW - 3 * DAY, distanceKm: 3.2, durationSec: 1500, avgHr: 165 }),
      makeWorkout({ date: NOW - 9 * DAY, distanceKm: 4.0, durationSec: 1920, avgHr: 150 }),
    ];
    const resShort = predictRacePerformanceV2({
      distanceKm: 10,
      workouts: shortOnly,
      profile,
      now: NOW,
    });
    assert.equal(resShort.riegelExponent, 1.07);
  });

  it('memberi bobot lebih tinggi pada sesi 14 hari terakhir (recency weighting) dibanding 45 hari lalu', () => {
    const oldFast = makeWorkout({
      date: NOW - 48 * DAY,
      workoutType: 'tempo',
      distanceKm: 5,
      durationSec: 1650, // 5:30/km 48 hari lalu
      avgHr: 175,
    });
    const recent1 = makeWorkout({
      date: NOW - 3 * DAY,
      workoutType: 'tempo',
      distanceKm: 5,
      durationSec: 2100, // 7:00/km baru-baru ini
      avgHr: 172,
    });
    const recent2 = makeWorkout({
      date: NOW - 7 * DAY,
      workoutType: 'tempo',
      distanceKm: 5,
      durationSec: 2120,
      avgHr: 170,
    });

    const withOldAndRecent = predictRacePerformanceV2({
      distanceKm: 5,
      workouts: [oldFast, recent1, recent2],
      profile,
      now: NOW,
    });
    // Karena recency weight 0.975^48 (~0.297) jauh lebih kecil dari 0.975^3 (~0.927),
    // proyeksi harus mendekati sesi terkini (> 1850s) bukan ditarik mentah ke 1650s.
    assert.ok(withOldAndRecent.realisticSeconds != null && withOldAndRecent.realisticSeconds > 1850);
  });

  it('memberikan status realistic dan probabilitas tinggi untuk target ~40:00 dengan Speed Proof & cuaca sejuk', () => {
    const res = predictRacePerformanceV2({
      distanceKm: 5,
      targetSeconds: 40 * 60 + 30,
      workouts: runs40Min,
      profile,
      now: NOW,
    });

    assert.equal(res.readinessLevel, 'realistic');
    assert.equal(res.speedProof?.passed, true);
    assert.ok(res.targetSuccessProbabilityPct != null && res.targetSuccessProbabilityPct >= 70);

    const suite = predictStandardDistancesV2(runs40Min, profile, null, NOW, 'humid_hot');
    assert.ok(suite['5K'].realisticSeconds! > res.realisticSeconds!);
    assert.ok(suite['10K'].realisticSeconds! > suite['5K'].realisticSeconds!);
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
});
