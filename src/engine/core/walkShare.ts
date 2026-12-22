// Helper kanonis murni untuk menghitung proporsi durasi jalan kaki pada sebuah workout (0..1 atau null).
import type { Workout } from '../types.ts';

type WalkShareInput = Partial<Pick<Workout, 'walkSec' | 'runSec' | 'durationSec'>> & {
  walkShare?: number | null;
};

/**
 * Hitung proporsi durasi jalan kaki pada sebuah workout (`0..1`), atau `null` bila data
 * durasi bergerak maupun `durationSec` tidak tersedia / tidak valid.
 *
 * Jika input membawa properti eksplisit `walkShare` yang valid (mis. mock/input ad-hoc),
 * nilai tersebut dihormati dalam rentang `0..1`.
 */
export function getWorkoutWalkShare(w: WalkShareInput): number | null {
  if (typeof w.walkShare === 'number' && Number.isFinite(w.walkShare)) {
    return Math.max(0, Math.min(1, w.walkShare));
  }
  const hasWalkField = w.walkSec != null && Number.isFinite(w.walkSec);
  const hasRunField = w.runSec != null && Number.isFinite(w.runSec);
  const walkSec = hasWalkField && (w.walkSec as number) > 0 ? (w.walkSec as number) : 0;
  const runSecVal = hasRunField && (w.runSec as number) > 0 ? (w.runSec as number) : 0;
  const moveDenom = runSecVal + walkSec;
  const durVal =
    w.durationSec != null && Number.isFinite(w.durationSec) && w.durationSec > 0
      ? w.durationSec
      : 0;
  const denom = moveDenom > 0 ? moveDenom : durVal;
  if (denom <= 0) return null;
  if (!hasWalkField && !hasRunField && durVal > 0) return null;
  return walkSec / denom;
}
