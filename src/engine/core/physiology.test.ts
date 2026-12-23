import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcWeeklyVolumeKm28,
  penaltyPct,
  vdot,
  velocityFor,
  ZONE_FRACTION,
} from './physiology.ts';
import { DAY_MS } from './math.ts';
import type { Workout } from '../types.ts';

const makeWorkout = (overrides: Partial<Workout> = {}): Workout => ({
  date: Date.UTC(2026, 11, 20, 12, 0, 0),
  source: 'fit',
  workoutType: 'easy',
  distanceKm: 5,
  durationSec: 2700,
  avgPaceSecPerKm: 540,
  avgHr: 145,
  maxHr: 165,
  avgCadence: 165,
  elevationGain: 0,
  rpe: 4,
  trimp: null,
  efficiencyFactor: null,
  laps: [],
  ...overrides,
});

describe('physiology core (VDOT, velocityFor, ZONE_FRACTION, volume, penalty)', () => {
  test('vdot 5K 20:00 ≈ 49,8 dan menolak input negatif / non-finit', () => {
    const score = vdot(5000, 1200);
    assert.ok(Math.abs(score - 49.8) < 0.2, `Expected ~49.8, got ${score}`);

    assert.equal(vdot(-5000, 1200), 0);
    assert.equal(vdot(5000, -1200), 0);
    assert.equal(vdot(Infinity, 1200), 0);
    assert.equal(vdot(5000, NaN), 0);
  });

  test('velocityFor memenuhi invers VO2 = fraksi × VDOT, menolak batas tidak valid, dan stabil di VDOT 16–22', () => {
    const v = velocityFor(50, 0.8);
    const vo2 = -4.6 + 0.182258 * v + 0.000104 * v * v;
    assert.ok(Math.abs(vo2 - 40) < 1e-6, `Expected VO2 40, got ${vo2}`);

    assert.equal(velocityFor(50, 0), 0);
    assert.equal(velocityFor(-45, 0.7), 0);
    assert.equal(velocityFor(45, -0.7), 0);
    assert.equal(velocityFor(NaN, 0.7), 0);
    assert.equal(velocityFor(45, Infinity), 0);

    // Fraksi > 1 (mis. 1.05) tetap finit & lebih cepat dari interval (0.975)
    assert.ok(velocityFor(20, 1.05) > velocityFor(20, ZONE_FRACTION.interval));
    // Stabil pada pelari pemula VDOT 16–22 (5K ~40–50 menit)
    for (const vd of [16, 18.7, 22]) {
      const vEasy = velocityFor(vd, ZONE_FRACTION.easy);
      assert.ok(Number.isFinite(vEasy) && vEasy > 60 && vEasy < 120, `VDOT ${vd} easy vel=${vEasy}`);
    }
  });

  test('ZONE_FRACTION mengunci nilai referensi eksak Daniels', () => {
    assert.deepEqual(ZONE_FRACTION, {
      easy: 0.665,
      marathon: 0.795,
      threshold: 0.855,
      interval: 0.975,
    });
  });

  test('calcWeeklyVolumeKm28 mengunci batas bawah 14 hari, mengecualikan walk, dan aman untuk kosong/0/negatif', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    assert.equal(calcWeeklyVolumeKm28([], now), 0);
    assert.equal(calcWeeklyVolumeKm28([makeWorkout({ date: now, distanceKm: 0 })], now), 0);
    assert.equal(calcWeeklyVolumeKm28([makeWorkout({ date: now, distanceKm: -5 })], now), 0);
    assert.equal(
      calcWeeklyVolumeKm28([makeWorkout({ date: now, workoutType: 'walk', distanceKm: 10 })], now),
      0,
    );

    // 1 sesi 5 km hari ini -> denominator dikunci minimal 14 hari (2 minggu) -> 2,5 km/mgg
    assert.equal(calcWeeklyVolumeKm28([makeWorkout({ date: now, distanceKm: 5 })], now), 2.5);
    // 3 sesi 5 km tersebar 28 hari -> 15 / 4 = 3,75 km/mgg
    const spread = [
      makeWorkout({ date: now - 2 * DAY_MS, distanceKm: 5 }),
      makeWorkout({ date: now - 9 * DAY_MS, distanceKm: 5 }),
      makeWorkout({ date: now - 27 * DAY_MS, distanceKm: 5 }),
      makeWorkout({ date: now - 3 * DAY_MS, workoutType: 'walk', distanceKm: 8 }),
    ];
    assert.equal(calcWeeklyVolumeKm28(spread, now), 3.75);
  });

  test('penaltyPct menghitung penalti volume & long run untuk 21.1K, 42.2K, dan jarak kustom > 12K', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    assert.equal(penaltyPct('5K', [], now), 0);
    assert.equal(penaltyPct('10K', [], now), 0);

    // 21.1K (rule 45 km/mgg, LR 18 km) tanpa riwayat -> penalti penuh 0.12 + 0.08 = 0.20
    assert.ok(Math.abs(penaltyPct('21.1K', [], now) - 0.2) < 1e-6);
    assert.ok(Math.abs(penaltyPct('42.2K', [], now) - 0.2) < 1e-6);
    // Jarak kustom > 12K juga menerima penalti
    assert.ok(Math.abs(penaltyPct('15K', [], now, 15) - 0.2) < 1e-6);

    // 21.1K dengan volume 15 km/mgg (3x5km) dan tanpa long_run -> 0.12*(1-15/45? no: 3.75/45) + 0.08
    const shortRuns = [
      makeWorkout({ date: now - 2 * DAY_MS, distanceKm: 5 }),
      makeWorkout({ date: now - 9 * DAY_MS, distanceKm: 5 }),
      makeWorkout({ date: now - 27 * DAY_MS, distanceKm: 5 }),
    ];
    assert.ok(Math.abs(penaltyPct('21.1K', shortRuns, now) - 0.19) < 1e-6);
  });
});
