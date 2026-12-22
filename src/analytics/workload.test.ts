import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY_MS,
  banisterTrimp,
  calcWeeklyVolumeKm28,
  cardiacDrift,
  efTrend,
  efficiencyFactor,
  safeDivide,
  sessionTrimp,
  tanakaMaxHr,
} from './workload.ts';
import type { Workout } from './types.ts';

const HR_PROFILE = { restingHr: 55, maxHr: 185, sex: 'male' as const };

const mk = (overrides: Partial<Workout> = {}): Workout => ({
  date: 0,
  source: 'manual',
  workoutType: 'easy',
  distanceKm: 5,
  durationSec: 1800,
  avgPaceSecPerKm: 360,
  avgHr: 145,
  maxHr: null,
  avgCadence: null,
  elevationGain: null,
  rpe: 4,
  laps: [],
  ...overrides,
});

test('safeDivide mencegah NaN, Infinity, dan pembagian nol', () => {
  assert.equal(safeDivide(10, 2), 5);
  assert.equal(safeDivide(10, 0), 0);
  assert.equal(safeDivide(10, 0, -1), -1);
  assert.equal(safeDivide(NaN, 5), 0);
  assert.equal(safeDivide(5, Infinity), 0);
  assert.equal(safeDivide(Infinity, 0, 99), 99);
});

test('sessionTrimp dan banisterTrimp aman terhadap ketiadaan HR/RPE serta input nol atau NaN', () => {
  assert.equal(sessionTrimp({ durationSec: 2400, avgHr: null, rpe: 5 }, HR_PROFILE), 50);
  assert.equal(sessionTrimp({ durationSec: 2400, avgHr: null, rpe: null }, HR_PROFILE), 0);
  assert.equal(sessionTrimp({ durationSec: 0, avgHr: 150, rpe: 5 }, HR_PROFILE), 0);
  assert.equal(sessionTrimp({ durationSec: NaN, avgHr: 150, rpe: 5 }, HR_PROFILE), 0);
  assert.equal(banisterTrimp(30, 150, 185, 185), 0);
  assert.equal(banisterTrimp(-10, 150, 55, 185), 0);
  assert.equal(tanakaMaxHr(0), 195);
});

test('efficiencyFactor, efTrend, dan cardiacDrift aman terhadap nilai nol dan non-finit', () => {
  assert.equal(efficiencyFactor({ distanceKm: 0, durationSec: 1800, avgHr: 145 }), null);
  assert.equal(efficiencyFactor({ distanceKm: 5, durationSec: 0, avgHr: 145 }), null);
  assert.equal(efficiencyFactor({ distanceKm: 5, durationSec: 1800, avgHr: 0 }), null);
  assert.equal(efficiencyFactor({ distanceKm: 5, durationSec: NaN, avgHr: 145 }), null);

  assert.equal(
    cardiacDrift([
      { km: 1, paceSec: 0, avgHr: 140 },
      { km: 2, paceSec: 360, avgHr: 142 },
      { km: 3, paceSec: 360, avgHr: 148 },
      { km: 4, paceSec: 360, avgHr: 155 },
    ]),
    null,
  );

  const now = 400 * DAY_MS;
  const trendEmpty = efTrend([mk({ date: now - DAY_MS, avgHr: 0, efficiencyFactor: null })], now);
  assert.equal(trendEmpty.changePct, null);
  assert.equal(trendEmpty.improving, false);
});

test('calcWeeklyVolumeKm28 menskalakan riwayat 14 hari (30 km non-walk + sesi walk) menjadi 15 km/minggu', () => {
  const now = 500 * DAY_MS;
  const ws: Workout[] = [
    mk({ date: now - 13 * DAY_MS, distanceKm: 10, workoutType: 'easy' }),
    mk({ date: now - 8 * DAY_MS, distanceKm: 10, workoutType: 'tempo' }),
    mk({ date: now - 2 * DAY_MS, distanceKm: 10, workoutType: 'long_run' }),
    // Jalan kaki dan sesi masa depan / jarak 0 tidak boleh masuk ke volume lari maupun firstDate
    mk({ date: now - 25 * DAY_MS, distanceKm: 12, workoutType: 'walk' }),
    mk({ date: now + 2 * DAY_MS, distanceKm: 8, workoutType: 'easy' }),
    mk({ date: now - 5 * DAY_MS, distanceKm: 0, workoutType: 'easy' }),
  ];

  // hariRiwayat = 14 hari -> weeks = Math.min(4, Math.max(14, 14) / 7) = 2 -> 30 / 2 = 15 km/minggu
  assert.equal(calcWeeklyVolumeKm28(ws, now), 15);
  assert.equal(calcWeeklyVolumeKm28([], now), 0);
  assert.equal(calcWeeklyVolumeKm28([mk({ date: now - 3 * DAY_MS, workoutType: 'walk', distanceKm: 6 })], now), 0);
});

test('banisterTrimp & sessionTrimp menolak restingHr <= 0; cardiacDrift menolak durasi < 1200 dtk, walkShare >= 0,15, dan HR di luar 35..220', () => {
  assert.equal(banisterTrimp(30, 150, 0, 190), 0);
  assert.equal(sessionTrimp({ durationSec: 1800, avgHr: 150, rpe: null }, { restingHr: 0, maxHr: 190 }), 0);

  const valid4Laps = [
    { km: 1, paceSec: 360, avgHr: 140 },
    { km: 2, paceSec: 360, avgHr: 142 },
    { km: 3, paceSec: 360, avgHr: 150 },
    { km: 4, paceSec: 360, avgHr: 154 },
  ];
  assert.ok(cardiacDrift(valid4Laps, { durationSec: 1440, walkShare: 0.05 }) != null);
  assert.equal(cardiacDrift(valid4Laps, { durationSec: 1199, walkShare: 0 }), null);
  assert.equal(cardiacDrift(valid4Laps, { durationSec: 1800, walkShare: 0.15 }), null);
  assert.equal(
    cardiacDrift([
      { km: 1, paceSec: 360, avgHr: 0 },
      { km: 2, paceSec: 360, avgHr: 142 },
      { km: 3, paceSec: 360, avgHr: 150 },
      { km: 4, paceSec: 360, avgHr: 245 },
    ]),
    null,
  );
});

