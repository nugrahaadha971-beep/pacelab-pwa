import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  currentVdot,
  predictAll,
  predictForDistance,
  predictRaceSuite,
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

test('predictRaceSuite menyaring 90 hari, mengecualikan walk, memprioritaskan upaya HR tinggi, dan menentukan keyakinan', () => {
  const now = 300 * DAY_MS;
  const profile = { age: 30, maxHr: 190 };

  // Hanya walk atau sesi > 90 hari atau < 3 km → basis null
  const emptySuite = predictRaceSuite(
    [
      mk({ date: now - 5 * DAY_MS, workoutType: 'walk', distanceKm: 10, durationSec: 2000 }),
      mk({ date: now - 95 * DAY_MS, workoutType: 'race', distanceKm: 10, durationSec: 2400 }),
      mk({ date: now - 2 * DAY_MS, workoutType: 'tempo', distanceKm: 2.5, durationSec: 600 }),
    ],
    profile,
    now,
  );
  assert.equal(emptySuite.basisWorkout, null);
  assert.equal(emptySuite.predictions.length, 0);
  assert.equal(emptySuite.confidence, 'rendah');

  // Bandingkan Zone 2 vs Tempo berupaya tinggi (~88% HRmax): Tempo harus diprioritaskan saat VDOT sebanding
  const z2Run = mk({
    date: now - 10 * DAY_MS,
    workoutType: 'easy',
    distanceKm: 8,
    durationSec: 2400, // pace 5:00/km
    avgHr: 135, // ~71% HRmax (< 78%)
  });
  const tempoRun = mk({
    date: now - 6 * DAY_MS,
    workoutType: 'tempo',
    distanceKm: 6,
    durationSec: 1740, // pace 4:50/km
    avgHr: 168, // ~88% HRmax (>= 85%)
  });
  const longRun = mk({
    date: now - 3 * DAY_MS,
    workoutType: 'long_run',
    distanceKm: 18,
    durationSec: 6300,
    avgHr: 145,
  });
  const volumeFiller = Array.from({ length: 4 }, (_, i) =>
    mk({
      date: now - (i + 1) * 4 * DAY_MS,
      workoutType: 'easy',
      distanceKm: 12,
      durationSec: 4200,
      avgHr: 140,
    }),
  );

  const suite = predictRaceSuite([z2Run, tempoRun, longRun, ...volumeFiller], profile, now);
  assert.ok(suite.basisWorkout);
  assert.equal(suite.basisWorkout!.workoutType, 'tempo');
  assert.equal(suite.basisWorkout!.isSubmaximal, false);
  assert.equal(suite.predictions.length, 4);
  assert.deepEqual(
    suite.predictions.map((p) => p.distance),
    ['5K', '10K', '21.1K', '42.2K'],
  );
  assert.equal(suite.confidence, 'tinggi');
  assert.equal(suite.confidenceLabel, 'Tinggi');
});
