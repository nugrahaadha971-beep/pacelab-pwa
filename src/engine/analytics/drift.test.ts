import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { LapSplit } from '../types.ts';
import { cardiacDrift, steadyDrift } from './drift.ts';

const LAPS_RISING_HR: LapSplit[] = [
  { km: 1, paceSec: 360, avgHr: 120 },
  { km: 2, paceSec: 360, avgHr: 120 },
  { km: 3, paceSec: 360, avgHr: 130 },
  { km: 4, paceSec: 360, avgHr: 130 },
];

describe('cardiacDrift & steadyDrift (akurasi decoupling, edge case, dan filter sesi)', () => {
  test('mengembalikan null untuk data kosong atau kurang dari 4 lap', () => {
    assert.equal(cardiacDrift([]), null);
    assert.equal(cardiacDrift(LAPS_RISING_HR.slice(0, 3)), null);
  });

  test('menghasilkan 0% pada pace dan HR stabil antar paruh sesi', () => {
    const steady: LapSplit[] = [
      { km: 1, paceSec: 390, avgHr: 144 },
      { km: 2, paceSec: 390, avgHr: 144 },
      { km: 3, paceSec: 390, avgHr: 144 },
      { km: 4, paceSec: 390, avgHr: 144 },
    ];
    assert.equal(cardiacDrift(steady), 0);
  });

  test('menghitung drift ≈ 7,69% saat HR naik 120 → 130 bpm pada pace tetap', () => {
    const d = cardiacDrift(LAPS_RISING_HR);
    assert.ok(d != null && Math.abs(d - 7.69) < 0.1, `Expected ~7.69%, got ${d}`);
  });

  test('menghitung drift negatif saat HR turun pada pace tetap', () => {
    const neg: LapSplit[] = [
      { km: 1, paceSec: 540, avgHr: 150, distM: 1000 },
      { km: 2, paceSec: 540, avgHr: 148, distM: 1000 },
      { km: 3, paceSec: 540, avgHr: 144, distM: 1000 },
      { km: 4, paceSec: 540, avgHr: 142, distM: 1000 },
    ];
    const d = cardiacDrift(neg);
    assert.ok(d != null && Math.abs(d - -4.2) < 0.1, `Expected ~-4.20%, got ${d}`);
  });

  test('menangani 5 lap ganjil dan 3 lap penuh + 1 lap parsial 300 m dengan bobot jarak', () => {
    const odd5: LapSplit[] = [
      { km: 1, paceSec: 540, avgHr: 140, distM: 1000 },
      { km: 2, paceSec: 540, avgHr: 142, distM: 1000 },
      { km: 3, paceSec: 540, avgHr: 145, distM: 1000 },
      { km: 4, paceSec: 540, avgHr: 148, distM: 1000 },
      { km: 5, paceSec: 540, avgHr: 150, distM: 1000 },
    ];
    const dOdd = cardiacDrift(odd5);
    assert.ok(dOdd != null && Math.abs(dOdd - 4.51) < 0.1, `Expected ~4.51%, got ${dOdd}`);

    const withPartial: LapSplit[] = [
      { km: 1, paceSec: 540, avgHr: 140, distM: 1000 },
      { km: 2, paceSec: 540, avgHr: 142, distM: 1000 },
      { km: 3, paceSec: 540, avgHr: 146, distM: 1000 },
      { km: 4, paceSec: 540, avgHr: 150, distM: 300, isPartial: true },
    ];
    const dPart = cardiacDrift(withPartial);
    assert.ok(dPart != null && Math.abs(dPart - 4.03) < 0.1, `Expected ~4.03%, got ${dPart}`);
  });

  test('menghormati batas tepat walkShare 0,149 vs 0,150', () => {
    const laps: LapSplit[] = [
      { km: 1, paceSec: 540, avgHr: 142, distM: 1000 },
      { km: 2, paceSec: 540, avgHr: 144, distM: 1000 },
      { km: 3, paceSec: 540, avgHr: 146, distM: 1000 },
      { km: 4, paceSec: 540, avgHr: 148, distM: 1000 },
      { km: 5, paceSec: 540, avgHr: 150, distM: 1000 },
    ];
    const ok = cardiacDrift(laps, { durationSec: 2700, walkShare: 0.149 });
    assert.ok(ok != null && Math.abs(ok - 3.38) < 0.1, `Expected ~3.38%, got ${ok}`);
    assert.equal(cardiacDrift(laps, { durationSec: 2700, walkShare: 0.15 }), null);
  });

  test('steadyDrift hanya berjalan untuk easy dan long_run', () => {
    const base = { laps: LAPS_RISING_HR, durationSec: 1800, runSec: 1800, walkSec: 0 };
    assert.ok(steadyDrift({ ...base, workoutType: 'easy' }) != null);
    assert.ok(steadyDrift({ ...base, workoutType: 'long_run' }) != null);
    assert.equal(steadyDrift({ ...base, workoutType: 'tempo' }), null);
    assert.equal(steadyDrift({ ...base, workoutType: 'interval' }), null);
    assert.equal(steadyDrift({ ...base, workoutType: 'race' }), null);
    assert.equal(steadyDrift({ ...base, workoutType: 'walk' }), null);
  });
});
