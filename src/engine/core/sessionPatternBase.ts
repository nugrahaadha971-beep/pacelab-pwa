// Klasifikasi dasar pola sesi tanpa jadwal (murni, dipakai bersama oleh core/racePrediction.ts dan analytics/sessionPatterns.ts).
import type { SessionPattern, Workout, WorkoutType } from '../types.ts';

export const SESSION_PATTERNS: readonly SessionPattern[] = [
  'recovery',
  'easy',
  'easy_strides',
  'long_run',
  'tempo',
  'interval',
  'race_test',
] as const;

export const SESSION_PATTERN_SET = new Set<string>(SESSION_PATTERNS);

export function fallbackPatternFromWorkoutType(wt: WorkoutType): SessionPattern {
  switch (wt) {
    case 'long_run':
      return 'long_run';
    case 'tempo':
      return 'tempo';
    case 'interval':
      return 'interval';
    case 'race':
      return 'race_test';
    case 'walk':
      return 'recovery';
    case 'easy':
    default:
      return 'easy';
  }
}

export function resolveBaseSessionPattern(
  workout: Pick<Workout, 'workoutType' | 'sessionPatternOverride'>,
): SessionPattern {
  if (workout.sessionPatternOverride && SESSION_PATTERN_SET.has(workout.sessionPatternOverride)) {
    return workout.sessionPatternOverride;
  }
  return fallbackPatternFromWorkoutType(workout.workoutType);
}
