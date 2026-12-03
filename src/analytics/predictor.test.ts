import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  currentVdot,
  predictAll,
  predictForDistance,
  riegelProject,
  velocityFor,
  vdot,
} from './predictor.ts';
import { DAY_MS } from './workload.ts';
import type { Workout } from './types.ts';

const mk = (overrides: Partial<Workout> = {}): Workout => ({
  date: 0,
  source: 'manual',
  workoutType: 'easy',
  distanceKm: 10,
  durationSec: 3000,
  avgPaceSecPerKm: 300,
  avgHr: 155,
  maxHr: null,
  avgCadence: null,
  elevationGain: null,
  rpe: 6,
  laps: [],
  ...overrides,
});

test('riegelProject menghitung proyeksi valid dan mengembalikan 0 untuk input nol, negatif, atau non-finit', () => {
  const tenKmFromFive = riegelProject(1500, 5, 10);
  assert.ok(Number.isFinite(tenKmFromFive) && tenKmFromFive > 3000 && tenKmFromFive < 3250);

  assert.equal(riegelProject(0, 5, 10), 0);
  assert.equal(riegelProject(1500, 0, 10), 0);
  assert.equal(riegelProject(1500, 5, 0), 0);
  assert.equal(riegelProject(-1500, 5, 10), 0);
  assert.equal(riegelProject(NaN, 5, 10), 0);
  assert.equal(riegelProject(1500, Infinity, 10), 0);
});

test('predictAll dan predictForDistance memproyeksikan semua jarak standar & kustom serta tahan data kosong/korup', () => {
  const now = 200 * DAY_MS;
  const empty = predictAll([], now);
  assert.equal(empty['5K'], null);
  assert.equal(empty['10K'], null);
  assert.equal(empty['21.1K'], null);
  assert.equal(empty['42.2K'], null);
  assert.equal(predictForDistance([], now, '15K'), null);

  const ws = [
    mk({ date: now - 3 * DAY_MS, distanceKm: 10, durationSec: 2700 }),
    mk({ date: now - 5 * DAY_MS, distanceKm: 0, durationSec: 0 }),
    mk({ date: now - 6 * DAY_MS, distanceKm: NaN, durationSec: 1500 }),
  ];
  const all = predictAll(ws, now);
  assert.ok(all['5K'] && all['5K']!.finalSec < 1400);
  assert.ok(all['10K'] && Math.abs(all['10K']!.finalSec - 2700) < 1);
  assert.ok(all['21.1K'] && all['21.1K']!.penaltyPct > 0);
  assert.ok(all['42.2K'] && all['42.2K']!.finalSec > all['42.2K']!.baseSec);

  const custom = predictForDistance(ws, now, '15K');
  assert.ok(custom && custom.distance === '15K' && Number.isFinite(custom.finalSec));
});

test('vdot, velocityFor, dan currentVdot menolak nilai <= 0 atau non-finit tanpa NaN', () => {
  const score = vdot(5000, 1200); // 5K dalam 20 menit → VDOT ~49.8
  assert.ok(Number.isFinite(score) && score > 45 && score < 55);

  const speed = velocityFor(score, 0.855);
  assert.ok(Number.isFinite(speed) && speed > 200);

  assert.equal(vdot(0, 1200), 0);
  assert.equal(vdot(5000, 0), 0);
  assert.equal(vdot(NaN, 1200), 0);
  assert.equal(velocityFor(0, 0.7), 0);
  assert.equal(velocityFor(45, 0), 0);
  assert.equal(velocityFor(Infinity, 0.7), 0);

  const now = 200 * DAY_MS;
  assert.equal(currentVdot([mk({ date: now - DAY_MS, distanceKm: 2.5, durationSec: 900 })], now), null);
  assert.ok((currentVdot([mk({ date: now - DAY_MS, distanceKm: 5, durationSec: 1200 })], now) ?? 0) > 45);
});
