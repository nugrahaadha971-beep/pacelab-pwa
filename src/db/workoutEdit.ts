import { db } from './database.ts';
import { fallbackPatternFromWorkoutType } from '../analytics/sessionPatterns.ts';
import {
  MAX_VALID_CADENCE_SPM,
  MAX_VALID_HR_BPM,
  MIN_VALID_HR_BPM,
} from '../analytics/thresholds.ts';
import { finalizeWorkout } from '../analytics/workload.ts';
import type { SessionPattern, UserProfile, Workout, WorkoutType } from '../analytics/types.ts';

export interface WorkoutEdit {
  date: number;
  distanceKm: number;
  durationSec: number;
  avgHr?: number | null;
  maxHr?: number | null;
  avgCadence?: number | null;
  rpe: number | null;
  workoutType: WorkoutType;
  note: string;
  shoeId?: string;
  linkedScheduleId?: string | null;
  sessionPatternOverride?: SessionPattern | null;
}

export async function editWorkout(
  w: Workout,
  e: WorkoutEdit,
  profile: UserProfile,
): Promise<Workout> {
  if (w.id == null) throw new Error('Sesi tidak punya id.');
  if (!Number.isFinite(e.date) || e.date <= 0) throw new Error('Tanggal sesi tidak valid.');
  if (!Number.isFinite(e.distanceKm) || e.distanceKm <= 0 || e.distanceKm > 300) {
    throw new Error('Jarak harus antara 0 dan 300 km.');
  }
  if (!Number.isFinite(e.durationSec) || e.durationSec <= 0) {
    throw new Error('Durasi harus lebih dari 0.');
  }
  const distanceOrDurationChanged = e.distanceKm !== w.distanceKm || e.durationSec !== w.durationSec;
  if (w.source !== 'manual' && distanceOrDurationChanged) {
    throw new Error('Jarak dan durasi sesi impor tidak dapat diubah.');
  }
  const pace = distanceOrDurationChanged
    ? e.durationSec / e.distanceKm
    : Number.isFinite(w.avgPaceSecPerKm) && w.avgPaceSecPerKm > 0
      ? w.avgPaceSecPerKm
      : e.durationSec / e.distanceKm;
  if (distanceOrDurationChanged && (pace < 120 || pace > 1200)) {
    throw new Error('Pace tidak masuk akal (harus 2:00–20:00 /km).');
  }
  if (e.rpe != null && (!Number.isInteger(e.rpe) || e.rpe < 1 || e.rpe > 10)) {
    throw new Error('Skala RPE harus antara 1 sampai 10.');
  }

  const nextAvgHr = e.avgHr !== undefined ? e.avgHr : w.avgHr;
  const nextMaxHr = e.maxHr !== undefined ? e.maxHr : w.maxHr;
  const nextAvgCadence = e.avgCadence !== undefined ? e.avgCadence : w.avgCadence;

  if (
    e.avgHr !== undefined &&
    nextAvgHr != null &&
    (!Number.isFinite(nextAvgHr) || nextAvgHr < MIN_VALID_HR_BPM || nextAvgHr > MAX_VALID_HR_BPM)
  ) {
    throw new Error(`Rata-rata HR harus antara ${MIN_VALID_HR_BPM}–${MAX_VALID_HR_BPM} bpm.`);
  }
  if (
    e.maxHr !== undefined &&
    nextMaxHr != null &&
    (!Number.isFinite(nextMaxHr) || nextMaxHr < MIN_VALID_HR_BPM || nextMaxHr > MAX_VALID_HR_BPM)
  ) {
    throw new Error(`HR maks harus antara ${MIN_VALID_HR_BPM}–${MAX_VALID_HR_BPM} bpm.`);
  }
  if (
    (e.avgHr !== undefined || e.maxHr !== undefined) &&
    nextAvgHr != null &&
    nextMaxHr != null &&
    nextMaxHr < nextAvgHr
  ) {
    throw new Error('HR maks harus lebih besar atau sama dengan rata-rata HR.');
  }
  if (
    e.avgCadence !== undefined &&
    nextAvgCadence != null &&
    (!Number.isFinite(nextAvgCadence) || nextAvgCadence <= 0 || nextAvgCadence > MAX_VALID_CADENCE_SPM)
  ) {
    throw new Error(`Kadens harus antara 1–${MAX_VALID_CADENCE_SPM} spm.`);
  }

  const {
    id: _id,
    trimp: _t,
    efficiencyFactor: _ef,
    linkedScheduleId: _ls,
    sessionPatternOverride: _sp,
    ...draft
  } = w;

  const typeChanged = e.workoutType !== w.workoutType;
  const syncedPatternForType = fallbackPatternFromWorkoutType(e.workoutType);
  const keepUnscheduled = w.isUnscheduled === true;

  let nextLinkedScheduleId = keepUnscheduled
    ? undefined
    : e.linkedScheduleId !== undefined
      ? typeof e.linkedScheduleId === 'string' && e.linkedScheduleId.trim()
        ? e.linkedScheduleId.trim()
        : undefined
      : typeof w.linkedScheduleId === 'string' && w.linkedScheduleId.trim()
        ? w.linkedScheduleId.trim()
        : undefined;

  let nextPatternOverride =
    e.sessionPatternOverride !== undefined
      ? (e.sessionPatternOverride ?? undefined)
      : (w.sessionPatternOverride ?? undefined);

  if (typeChanged) {
    const linkExplicitlyUpdated =
      e.linkedScheduleId !== undefined &&
      (e.linkedScheduleId ?? undefined) !== (w.linkedScheduleId ?? undefined);
    const overrideExplicitlyUpdated =
      e.sessionPatternOverride !== undefined &&
      e.sessionPatternOverride !== (w.sessionPatternOverride ?? null);

    if (!overrideExplicitlyUpdated) {
      nextPatternOverride = syncedPatternForType;
    }
    if (!linkExplicitlyUpdated && e.linkedScheduleId === undefined) {
      nextLinkedScheduleId = undefined;
    }
  }

  const next = finalizeWorkout(
    {
      ...draft,
      date: e.date,
      distanceKm: e.distanceKm,
      durationSec: distanceOrDurationChanged ? Math.round(e.durationSec) : w.durationSec,
      avgHr: e.avgHr !== undefined ? (nextAvgHr != null ? Math.round(nextAvgHr) : null) : w.avgHr,
      maxHr: e.maxHr !== undefined ? (nextMaxHr != null ? Math.round(nextMaxHr) : null) : w.maxHr,
      avgCadence:
        e.avgCadence !== undefined
          ? (nextAvgCadence != null ? Math.round(nextAvgCadence) : null)
          : w.avgCadence,
      rpe: e.rpe,
      workoutType: e.workoutType,
      note: e.note.trim() || undefined,
      shoeId: e.shoeId || undefined,
      avgPaceSecPerKm: pace,
      ...(keepUnscheduled ? { isUnscheduled: true, linkedScheduleId: null } : {}),
      ...(!keepUnscheduled && nextLinkedScheduleId ? { linkedScheduleId: nextLinkedScheduleId } : {}),
      ...(nextPatternOverride ? { sessionPatternOverride: nextPatternOverride } : {}),
    },
    profile,
  );
  const updated: Workout = { ...next, id: w.id };
  await db.workouts.put(updated);
  return updated;
}
