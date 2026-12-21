import { db } from './database.ts';
import { fallbackPatternFromWorkoutType } from '../analytics/sessionPatterns.ts';
import { finalizeWorkout } from '../analytics/workload.ts';
import type { SessionPattern, UserProfile, Workout, WorkoutType } from '../analytics/types.ts';

export interface WorkoutEdit {
  date: number;
  distanceKm: number;
  durationSec: number;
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

  let nextLinkedScheduleId =
    e.linkedScheduleId !== undefined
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
      rpe: e.rpe,
      workoutType: e.workoutType,
      note: e.note.trim() || undefined,
      shoeId: e.shoeId || undefined,
      avgPaceSecPerKm: pace,
      ...(nextLinkedScheduleId ? { linkedScheduleId: nextLinkedScheduleId } : {}),
      ...(nextPatternOverride ? { sessionPatternOverride: nextPatternOverride } : {}),
    },
    profile,
  );
  const updated: Workout = { ...next, id: w.id };
  await db.workouts.put(updated);
  return updated;
}
