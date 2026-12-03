import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY_MS,
  acwr,
  banisterTrimp,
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

test('ACWR pengguna baru dengan 0 sesi dan riwayat < 14 hari → unknown tanpa NaN', () => {
  const now = Date.UTC(2026, 10, 20);
  const empty = acwr([], HR_PROFILE, now);
  assert.equal(empty.status, 'unknown');
  assert.equal(empty.ratio, null);
  assert.equal(empty.acute, 0);
  assert.equal(empty.chronicWeekly, 0);

  const shortHistory = acwr(
    [mk({ date: now - 3 * DAY_MS }), mk({ date: now - 10 * DAY_MS })],
    HR_PROFILE,
    now,
  );
  assert.equal(shortHistory.status, 'unknown');
  assert.equal(shortHistory.ratio, null);
});

test('ACWR lonjakan beban > 1,5 mendeteksi high_fatigue', () => {
  const now = 500 * DAY_MS;
  const baseSessions = [
    mk({ date: now - 25 * DAY_MS, durationSec: 1800, avgHr: null, rpe: 4 }),
    mk({ date: now - 18 * DAY_MS, durationSec: 1800, avgHr: null, rpe: 4 }),
    mk({ date: now - 11 * DAY_MS, durationSec: 1800, avgHr: null, rpe: 4 }),
  ];
  const spikeSessions = Array.from({ length: 5 }, (_, i) =>
    mk({ date: now - i * DAY_MS, durationSec: 3600, avgHr: null, rpe: 8 }),
  );
  const res = acwr([...baseSessions, ...spikeSessions], HR_PROFILE, now);
  assert.ok(res.ratio != null && res.ratio > 1.5);
  assert.equal(res.status, 'high_fatigue');
});

test('sessionTrimp dan banisterTrimp aman terhadap ketiadaan HR/RPE serta input nol atau NaN', () => {
  assert.equal(sessionTrimp({ durationSec: 2400, avgHr: null, rpe: 5 }, HR_PROFILE), 200);
  assert.equal(sessionTrimp({ durationSec: 2400, avgHr: null, rpe: null }, HR_PROFILE), 0);
  assert.equal(sessionTrimp({ durationSec: 0, avgHr: 150, rpe: 5 }, HR_PROFILE), 0);
  assert.equal(sessionTrimp({ durationSec: NaN, avgHr: 150, rpe: 5 }, HR_PROFILE), 0);
  assert.equal(banisterTrimp(30, 150, 185, 185), 0);
  assert.equal(banisterTrimp(-10, 150, 55, 185), 0);
  assert.equal(tanakaMaxHr(0), 180);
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
