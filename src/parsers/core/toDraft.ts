import { analyzeActivity } from '../../analytics/activityAnalysis.ts';
import type { WorkoutDraft } from '../../analytics/types.ts';
import type { Activity } from './activityModel.ts';

export type Draft = Omit<WorkoutDraft, 'workoutType' | 'rpe'>;

export function toDraft(activity: Activity, profileMaxHr?: number): Draft {
  if (!Number.isFinite(activity.distanceM) || activity.distanceM <= 0) {
    throw new Error('Aktivitas tidak memiliki jarak yang valid.');
  }
  if (!Number.isFinite(activity.movingSec) || activity.movingSec <= 0) {
    throw new Error('Aktivitas tidak memiliki waktu bergerak yang valid.');
  }

  const distanceKm = activity.distanceM / 1000;
  const durationSec = activity.movingSec;
  const avgPaceSecPerKm = durationSec / distanceKm;
  if (!Number.isFinite(avgPaceSecPerKm) || avgPaceSecPerKm <= 0) {
    throw new Error('Pace rata-rata aktivitas tidak valid.');
  }

  const analysis = analyzeActivity(activity, profileMaxHr);
  const hasMovement = activity.points.length >= 2 && (analysis.runSec > 0 || analysis.walkSec > 0);
  const maxCadence =
    activity.maxCadenceSpm != null && analysis.maxCadence != null
      ? Math.max(activity.maxCadenceSpm, analysis.maxCadence)
      : (activity.maxCadenceSpm ?? analysis.maxCadence ?? null);
  const avgStepLengthM = activity.avgStepLengthM ?? analysis.avgStepLengthM ?? null;

  return {
    date: activity.startedAtMs,
    source: activity.source,
    distanceKm,
    durationSec: Math.round(durationSec),
    elapsedSec: Number.isFinite(activity.elapsedSec) ? Math.max(0, Math.round(activity.elapsedSec)) : Math.round(durationSec),
    avgPaceSecPerKm,
    avgHr: activity.avgHr,
    maxHr: activity.maxHr,
    avgCadence: activity.avgCadenceSpm,
    elevationGain: activity.elevationGainM,
    laps: activity.laps,
    ...(activity.calories != null ? { calories: activity.calories } : {}),
    ...(maxCadence != null && maxCadence > 0 ? { maxCadence } : {}),
    ...(avgStepLengthM != null && avgStepLengthM > 0 ? { avgStepLengthM } : {}),
    ...(activity.intervalLaps && activity.intervalLaps.length > 0 ? { intervalLaps: activity.intervalLaps } : {}),
    ...(analysis.splitRatio != null ? { splitRatio: analysis.splitRatio } : {}),
    ...(analysis.hrZonePct ? { hrZonePct: analysis.hrZonePct } : {}),
    ...(hasMovement
      ? {
          runSec: analysis.runSec,
          walkSec: analysis.walkSec,
          runPaceSecPerKm: analysis.runPaceSecPerKm,
          walkCount: analysis.walkCount,
          ...(analysis.runAvgCadence != null ? { runAvgCadence: analysis.runAvgCadence } : {}),
          ...(analysis.runAvgStepLengthM != null ? { runAvgStepLengthM: analysis.runAvgStepLengthM } : {}),
          ...(analysis.runAvgHr != null ? { runAvgHr: analysis.runAvgHr } : {}),
          ...(analysis.runEfficiencyFactor != null ? { runEfficiencyFactor: analysis.runEfficiencyFactor } : {}),
          ...(analysis.walkPaceSecPerKm != null ? { walkPaceSecPerKm: analysis.walkPaceSecPerKm } : {}),
          ...(analysis.walkAvgHr != null ? { walkAvgHr: analysis.walkAvgHr } : {}),
        }
      : {}),
  };
}
