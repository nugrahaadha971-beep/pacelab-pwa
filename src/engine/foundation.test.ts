import test from 'node:test';
import assert from 'node:assert/strict';
import { projectRiegelTimeSec } from './core/riegel.ts';
import { getWorkoutWalkShare } from './core/walkShare.ts';
import { resolveHrBounds, resolveMaxHr } from './core/hrBounds.ts';

test('projectRiegelTimeSec menghitung proyeksi Riegel 1.09 dan menangani input invalid', () => {
  assert.equal(projectRiegelTimeSec(1500, 5, 5), 1500);
  assert.equal(projectRiegelTimeSec(1500, 5, 10), Math.round(1500 * Math.pow(2, 1.09)));
  assert.equal(projectRiegelTimeSec(1500, 5, 10, { round: false }), 1500 * Math.pow(2, 1.09));
  assert.equal(projectRiegelTimeSec(1500, 5, 10, { exponent: 1.06 }), Math.round(1500 * Math.pow(2, 1.06)));
  assert.equal(projectRiegelTimeSec(0, 5, 10), null);
  assert.equal(projectRiegelTimeSec(1500, -1, 10), null);
  assert.equal(projectRiegelTimeSec(Number.NaN, 5, 10), null);
  assert.equal(projectRiegelTimeSec(1500, 5, 10, { exponent: Number.NaN }), null);
});

test('getWorkoutWalkShare memakai runSec+walkSec lalu mengembalikan null saat data tidak tersedia', () => {
  assert.equal(getWorkoutWalkShare({ walkSec: 300, runSec: 900, durationSec: 2000 }), 0.25);
  assert.equal(getWorkoutWalkShare({ walkSec: 300, runSec: 0, durationSec: 1200 }), 1);
  assert.equal(getWorkoutWalkShare({ walkSec: 0, runSec: 0, durationSec: 1200 }), 0);
  assert.equal(getWorkoutWalkShare({ walkSec: undefined, runSec: undefined, durationSec: 0 }), null);
  assert.equal(getWorkoutWalkShare({ walkSec: undefined, runSec: undefined, durationSec: 1200 }), null);
  assert.equal(getWorkoutWalkShare({ walkSec: -10, runSec: 500, durationSec: 500 }), 0);
  assert.equal(getWorkoutWalkShare({ walkShare: 0.22, durationSec: 1200 }), 0.22);
  assert.equal(getWorkoutWalkShare({ walkShare: 1.5, durationSec: 1200 }), 1);
});

test('resolveMaxHr dan resolveHrBounds konsisten dengan perilaku existing', () => {
  assert.equal(resolveMaxHr({ maxHr: 188 }, [{ maxHr: 192 }]), 188);
  assert.equal(resolveMaxHr({ maxHr: 0 }, [{ maxHr: 175 }, { maxHr: 191 }]), 191);
  assert.equal(resolveMaxHr({ maxHr: 0 }, []), null);

  assert.deepEqual(
    resolveHrBounds({ age: 30, restingHr: 60, maxHr: 0, hrMethod: 'hrr' }, []),
    { maxHr: 187, restingHr: 60, hrMethod: 'hrr' },
  );
  assert.deepEqual(
    resolveHrBounds({ age: 0, restingHr: 0, maxHr: 0, hrMethod: 'hrr' }, []),
    { maxHr: 195, restingHr: 58, hrMethod: 'hrr' },
  );
  assert.deepEqual(
    resolveHrBounds({ age: 35, restingHr: 62, maxHr: 185, hrMethod: 'hrmax' }, []),
    { maxHr: 185, restingHr: 0, hrMethod: 'hrmax' },
  );
});
