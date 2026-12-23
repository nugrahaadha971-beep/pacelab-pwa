// Helper kanonis murni untuk resolusi batas detak jantung (HR maks, HR istirahat, dan metode zona).
// Fallback Max HR diselaraskan ke DEFAULT_MAX_HR (195 bpm) di seluruh engine.
import { DEFAULT_MAX_HR, DEFAULT_RESTING_HR } from '../thresholds.ts';
import type { HrBounds, HrMethod, UserProfile, Workout } from '../types.ts';
import { detectPeakHr } from './hrZones.ts';

/** Tanaka et al. (2001): 208 − 0,7 × usia (fallback DEFAULT_MAX_HR = 195 bila usia tidak valid). */
export function tanakaMaxHr(age: number): number {
  if (!Number.isFinite(age) || age <= 0) return DEFAULT_MAX_HR;
  return Math.round(208 - 0.7 * age);
}

/**
 * HR maks dari profil; bila kosong, HR tertinggi yang pernah terekam (mentah).
 * Untuk fallback otomatis yang tahan lonjakan optik tunggal > 5 bpm, gunakan `detectPeakHr`.
 */
export function resolveMaxHr(
  profile: Pick<UserProfile, 'maxHr'>,
  workouts: ReadonlyArray<Pick<Workout, 'maxHr'>>,
): number | null {
  if (profile.maxHr > 0) return profile.maxHr;
  const seen = workouts.map((w) => w.maxHr ?? 0).filter((h) => h > 0);
  return seen.length ? Math.max(...seen) : null;
}

/** Resolusi batas HR terpadu (menggunakan DEFAULT_MAX_HR = 195 dan DEFAULT_RESTING_HR = 58). */
export function resolveHrBounds(
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'> | null | undefined,
  workouts: ReadonlyArray<Pick<Workout, 'maxHr'>>,
): HrBounds {
  const hrMethod: HrMethod = profile?.hrMethod === 'hrmax' ? 'hrmax' : 'hrr';
  const maxFromProfile =
    profile?.maxHr && Number.isFinite(profile.maxHr) && profile.maxHr > 0
      ? profile.maxHr
      : null;
  const maxFromWorkouts = maxFromProfile ?? detectPeakHr(workouts);
  const maxHr =
    maxFromWorkouts ??
    (profile?.age && profile.age > 0 ? tanakaMaxHr(profile.age) : DEFAULT_MAX_HR);
  if (hrMethod === 'hrmax') {
    return { maxHr, restingHr: 0, hrMethod };
  }
  const rawRest =
    profile?.restingHr && Number.isFinite(profile.restingHr) && profile.restingHr > 0
      ? profile.restingHr
      : DEFAULT_RESTING_HR;
  const restingHr = rawRest < maxHr ? rawRest : Math.max(40, maxHr - 45);
  return { maxHr, restingHr, hrMethod };
}
