import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  currentVdot,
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

test('riegelProject menghitung proyeksi valid dan mengembalikan null untuk input nol, negatif, atau non-finit', () => {
  const tenKmFromFive = riegelProject(1500, 5, 10);
  assert.ok(tenKmFromFive != null && Number.isFinite(tenKmFromFive) && tenKmFromFive > 3000 && tenKmFromFive < 3250);

  assert.equal(riegelProject(0, 5, 10), null);
  assert.equal(riegelProject(1500, 0, 10), null);
  assert.equal(riegelProject(1500, 5, 0), null);
  assert.equal(riegelProject(-1500, 5, 10), null);
  assert.equal(riegelProject(NaN, 5, 10), null);
  assert.equal(riegelProject(1500, Infinity, 10), null);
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

