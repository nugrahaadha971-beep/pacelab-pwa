import { analyzeActivity, type ActivityHrOptions } from '../../analytics/activityAnalysis.ts';
import {
  CURRENT_PARSER_VERSION,
  MAX_VALID_CADENCE_SPM,
  MAX_VALID_HR_BPM,
  MIN_VALID_HR_BPM,
} from '../../analytics/thresholds.ts';
import type { WorkoutDraft } from '../../analytics/types.ts';
import type { Activity } from './activityModel.ts';

export type Draft = Omit<WorkoutDraft, 'workoutType' | 'rpe'>;

const cleanHr = (hr: number | null | undefined): number | null =>
  hr != null && Number.isFinite(hr) && hr >= MIN_VALID_HR_BPM && hr <= MAX_VALID_HR_BPM
    ? Math.round(hr)
    : null;

export function toDraft(activity: Activity, profileMaxHr?: number, hrOpts?: ActivityHrOptions): Draft {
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

  const analysis = analyzeActivity(activity, profileMaxHr, hrOpts);
  const hasMovement = activity.points.length >= 2 && (analysis.runSec > 0 || analysis.walkSec > 0);
  const actMaxCad =
    activity.maxCadenceSpm != null && activity.maxCadenceSpm > 0 && activity.maxCadenceSpm <= MAX_VALID_CADENCE_SPM
      ? Math.round(activity.maxCadenceSpm)
      : null;
  const anaMaxCad =
    analysis.maxCadence != null && analysis.maxCadence > 0 && analysis.maxCadence <= MAX_VALID_CADENCE_SPM
      ? Math.round(analysis.maxCadence)
      : null;
  const maxCadence = actMaxCad ?? anaMaxCad;
  const avgStepLengthM = activity.avgStepLengthM ?? analysis.avgStepLengthM ?? null;

  return {
    date: activity.startedAtMs,
    source: activity.source,
    parserVersion: CURRENT_PARSER_VERSION,
    distanceKm,
    durationSec: Math.round(durationSec),
    elapsedSec: Number.isFinite(activity.elapsedSec) ? Math.max(0, Math.round(activity.elapsedSec)) : Math.round(durationSec),
    avgPaceSecPerKm,
    avgHr: cleanHr(activity.avgHr),
    maxHr: cleanHr(activity.maxHr),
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
          ...(analysis.walkAvgCadence != null ? { walkAvgCadence: analysis.walkAvgCadence } : {}),
          ...(analysis.walkAvgStepLengthM != null ? { walkAvgStepLengthM: analysis.walkAvgStepLengthM } : {}),
        }
      : {}),
  };
}
