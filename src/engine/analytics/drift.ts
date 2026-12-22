// Analitik cardiac drift & aerobic decoupling untuk sesi stabil (re-export math inti dari core/driftMath.ts).
import { cardiacDrift, MIN_CARDIAC_DRIFT_LAP_DIST_M, type CardiacDriftOptions } from '../core/driftMath.ts';
import { getWorkoutWalkShare } from '../core/walkShare.ts';
import type { Workout } from '../types.ts';

export { cardiacDrift, MIN_CARDIAC_DRIFT_LAP_DIST_M, type CardiacDriftOptions };

const STEADY: readonly string[] = ['easy', 'long_run'];

/** Hitung cardiac drift hanya untuk sesi aerobik stabil (Easy & Long Run). */
export function steadyDrift(
  w: Pick<Workout, 'workoutType' | 'laps' | 'durationSec' | 'runSec' | 'walkSec'>,
): number | null {
  if (!STEADY.includes(w.workoutType)) return null;
  const walkShare = getWorkoutWalkShare(w);
  return cardiacDrift(w.laps, { durationSec: w.durationSec, walkShare });
}
