import {
  acceptAdaptationSuggestion,
  addCustomSession,
  applyPresetTemplate,
  clampSleepScore,
  clearAllSessions,
  DEFAULT_SCHEDULE_STATE,
  DEFAULT_SLEEP_SCORE,
  deleteCustomSession,
  deleteSession,
  deleteSessionsOnDate,
  isoFromRaceTs,
  isValidIso,
  normalizeScheduleState,
  rejectAdaptationSuggestion,
  resetSchedule,
  setProgramTitle,
  setSleepScore,
  unlinkDeletedWorkout,
  unlockSessionContent,
  updateCustomSession,
  upsertEditedSession,
} from '../plans/schedule.ts';
import type {
  CustomSessionInput,
  IsoDate,
  PlanSession,
  PresetTemplateId,
  PresetTemplateOptions,
  ScheduleState,
  SleepAdaptationMode,
  SleepStatus,
} from '../plans/schedule.ts';
import type { UserProfile, Workout } from '../analytics/types.ts';
import {
  applyMissedRecoveryAction,
  completeScheduleSession,
  resolveScheduleItems,
  syncMissedSchedules,
  syncScheduleStateMissed,
  type MissedScheduleAdvice,
} from '../plans/scheduleAdherence.ts';
import { normalizePlanMode } from '../plans/planSelector.ts';
import type { PlanMode } from '../plans/planSelector.ts';
import { normalizeMafAdj } from '../plans/maf.ts';
import type { MafAdjustment } from '../plans/maf.ts';
import { resolveRecoveryZ1Z2HrRange } from '../analytics/engineV2.ts';
import type { SleepCondition } from '../analytics/engineV2Types.ts';
import { removeDailySleepCondition, saveDailySleepCondition } from './dailySleepStore.ts';
import {
  canonicalToSleepCondition,
  canonicalToSleepScore,
  canonicalToSleepStatus,
  sleepScoreToCanonical,
  sleepStatusToCanonical,
} from '../engine/recovery/sleepModel.ts';
import {
  applyAdaptiveSleepSchedule,
  applySleepAdjustmentToScheduleState,
  buildSessionVariant,
  resolveAdaptationHrZones,
  revertSingleSessionSleepAdaptation,
  sleepConditionToStatus,
  sleepStatusToCondition,
  type AdaptiveSleepApplyResult,
} from '../plans/sleepScheduleAdaptation.ts';

export const SCHEDULE_KEY = 'laju_schedule_v1';

export function loadScheduleState(): ScheduleState {
  try {
    if (typeof localStorage === 'undefined') {
      return {
        ...DEFAULT_SCHEDULE_STATE,
        days: [...DEFAULT_SCHEDULE_STATE.days],
        initialized: false,
      };
    }
    const raw = localStorage.getItem(SCHEDULE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_SCHEDULE_STATE,
        days: [...DEFAULT_SCHEDULE_STATE.days],
        initialized: false,
      };
    }
    const parsed = normalizeScheduleState(JSON.parse(raw));
    if (!parsed) {
      return {
        ...DEFAULT_SCHEDULE_STATE,
        days: [...DEFAULT_SCHEDULE_STATE.days],
        initialized: false,
      };
    }
    return { ...parsed, initialized: true };
  } catch {
    // Fallback baca aman: JSON korup atau localStorage tidak tersedia.
    return {
      ...DEFAULT_SCHEDULE_STATE,
      days: [...DEFAULT_SCHEDULE_STATE.days],
      initialized: false,
    };
  }
}

let lastScheduleSaveError: string | null = null;

/** Mengambil pesan error penyimpanan jadwal terakhir (null bila berhasil). */
export function getLastScheduleSaveError(): string | null {
  return lastScheduleSaveError;
}

export function saveScheduleState(s: ScheduleState): boolean {
  try {
    const next: ScheduleState = { ...s, initialized: true };
    const normalized = normalizeScheduleState(next) ?? next;
    localStorage.setItem(SCHEDULE_KEY, JSON.stringify(normalized));
    lastScheduleSaveError = null;
    return true;
  } catch (err) {
    lastScheduleSaveError =
      err instanceof Error && err.message
        ? `Penyimpanan jadwal penuh/gagal: ${err.message}`
        : 'Penyimpanan jadwal penuh atau tidak tersedia.';
    return false;
  }
}

export function getSleepScoreForDate(state: ScheduleState, dateIso: IsoDate): number | null {
  const raw = state.sleepScores?.[dateIso];
  return typeof raw === 'number' && Number.isFinite(raw) ? clampSleepScore(raw) : DEFAULT_SLEEP_SCORE;
}

export function setSleepScoreState(
  current: ScheduleState,
  dateIso: IsoDate,
  score: number | null,
): ScheduleState {
  const withScore = setSleepScore(current, dateIso, score);
  const canonical = sleepScoreToCanonical(score);
  const mappedStatus = canonicalToSleepStatus(canonical);
  const mappedCond = canonicalToSleepCondition(canonical);

  const nextHistory: Record<IsoDate, SleepStatus> = { ...(withScore.sleepHistory ?? {}) };
  if (mappedStatus) {
    nextHistory[dateIso] = mappedStatus;
  } else {
    delete nextHistory[dateIso];
  }
  const next: ScheduleState = {
    ...withScore,
    ...(Object.keys(nextHistory).length > 0 ? { sleepHistory: nextHistory } : { sleepHistory: undefined }),
  };

  saveScheduleState(next);
  if (mappedCond) {
    saveDailySleepCondition(dateIso, mappedCond);
  } else {
    removeDailySleepCondition(dateIso);
  }
  return next;
}

export function acceptAdaptationSuggestionState(current: ScheduleState, suggestionId: string): ScheduleState {
  const next = acceptAdaptationSuggestion(current, suggestionId);
  saveScheduleState(next);
  return next;
}

export function rejectAdaptationSuggestionState(current: ScheduleState, suggestionId: string): ScheduleState {
  const next = rejectAdaptationSuggestion(current, suggestionId);
  saveScheduleState(next);
  return next;
}

export function addCustomSessionState(current: ScheduleState, input: CustomSessionInput): ScheduleState {
  const next = addCustomSession(current, input);
  saveScheduleState(next);
  return next;
}

export function updateCustomSessionState(
  current: ScheduleState,
  id: string,
  patch: Partial<CustomSessionInput>,
): ScheduleState {
  const next = updateCustomSession(current, id, patch);
  saveScheduleState(next);
  return next;
}

export function unlockSessionContentState(
  current: ScheduleState,
  sessionId: string,
): ScheduleState {
  const next = unlockSessionContent(current, sessionId);
  if (next !== current) {
    saveScheduleState(next);
  }
  return next;
}

export function deleteCustomSessionState(current: ScheduleState, id: string): ScheduleState {
  const next = deleteCustomSession(current, id);
  saveScheduleState(next);
  return next;
}

export function deleteSessionState(
  current: ScheduleState,
  targetId: string,
  opts?: { extraDeletedIds?: string[]; markClearedIfEmpty?: boolean },
): ScheduleState {
  const next = deleteSession(current, targetId, opts);
  saveScheduleState(next);
  return next;
}

export function deleteSessionsOnDateState(
  current: ScheduleState,
  dateIso: IsoDate,
  baseIdsOnDate: string[] = [],
  markClearedIfEmpty = false,
): ScheduleState {
  const next = deleteSessionsOnDate(current, dateIso, baseIdsOnDate, markClearedIfEmpty);
  saveScheduleState(next);
  return next;
}

export function clearAllSessionsState(current: ScheduleState): ScheduleState {
  const next = clearAllSessions(current);
  saveScheduleState(next);
  return next;
}

export function resetScheduleState(current: ScheduleState): ScheduleState {
  const next = { ...resetSchedule(current), initialized: true };
  saveScheduleState(next);
  return next;
}

export function applyPresetTemplateState(
  current: ScheduleState,
  templateId: PresetTemplateId,
  opts: PresetTemplateOptions,
): ScheduleState {
  const next = applyPresetTemplate(current, templateId, opts);
  saveScheduleState(next);
  return next;
}

export function setProgramTitleState(current: ScheduleState, title: string): ScheduleState {
  const next = setProgramTitle(current, title);
  saveScheduleState(next);
  return next;
}

export function syncMissedScheduleInStore(
  profile: UserProfile,
  workouts: readonly Workout[],
  todayIso: IsoDate,
  now = Date.now(),
): { state: ScheduleState; items: PlanSession[]; changed: boolean } {
  const current = loadScheduleState();
  const items = resolveScheduleItems(profile, workouts, current, todayIso, now);
  const result = syncScheduleStateMissed(current, items, workouts, todayIso);
  if (result.changed) {
    saveScheduleState(result.state);
  }
  return result;
}

export function completeScheduleSessionState(
  current: ScheduleState,
  session: Pick<PlanSession, 'id'>,
  workoutId: string,
  completedAt = Date.now(),
): ScheduleState {
  const next = completeScheduleSession(current, session, workoutId, completedAt);
  saveScheduleState(next);
  return next;
}

export function unlinkDeletedWorkoutState(
  deletedWorkoutId: string,
  remainingWorkouts: readonly Workout[],
  current?: ScheduleState,
): { state: ScheduleState; changed: boolean } {
  const base = current ?? loadScheduleState();
  const res = unlinkDeletedWorkout(base, deletedWorkoutId, remainingWorkouts);
  if (res.changed) {
    saveScheduleState(res.state);
  }
  return res;
}

export function applyMissedRecoveryActionState(
  current: ScheduleState,
  advice: MissedScheduleAdvice,
  items: readonly PlanSession[],
  profile: UserProfile,
  workouts: readonly Workout[],
  todayIso: IsoDate,
): ScheduleState {
  const next = applyMissedRecoveryAction(current, advice, items, profile, workouts, todayIso);
  saveScheduleState(next);
  return next;
}

export function downgradeTodaySessionToEasyState(
  current: ScheduleState,
  session: Pick<PlanSession, 'id' | 'date' | 'kind' | 'name'> &
    Partial<Pick<PlanSession, 'durationMin' | 'distanceKm' | 'hr' | 'pace' | 'steps' | 'structuredSteps' | 'zone' | 'sessionPattern' | 'weekNo' | 'phase' | 'baseDate'>>,
  profile: UserProfile,
  workouts: readonly Workout[],
  todayIso: IsoDate,
  reasons: readonly string[] = [],
): ScheduleState {
  const hrZones = resolveAdaptationHrZones(profile, workouts);
  const baseSession: PlanSession = {
    weekNo: session.weekNo ?? 1,
    phase: session.phase ?? 'base',
    zone: session.zone ?? (session.kind === 'speed' ? 'interval' : 'easy'),
    steps: session.steps ?? [],
    distanceKm: session.distanceKm ?? null,
    durationMin: session.durationMin ?? null,
    hr: session.hr ?? resolveRecoveryZ1Z2HrRange(profile, workouts),
    baseDate: session.baseDate ?? session.date,
    ...session,
  };
  const variant = buildSessionVariant({
    original: baseSession,
    mode: 'light',
    hrZones,
    severeRecovery: true,
  });
  const reasonText =
    reasons.length > 0
      ? `Alasan: ${reasons.join('; ')}.`
      : 'Disesuaikan untuk menjaga pemulihan dan mencegah overtraining.';
  const next = upsertEditedSession(
    current,
    { id: session.id, date: session.date },
    {
      date: todayIso,
      kind: variant.kind,
      name: variant.name,
      durationMin: variant.durationMin,
      distanceKm: variant.distanceKm,
      hr: variant.hr,
      steps: variant.steps,
      structuredSteps: variant.structuredSteps,
      note: `Diturunkan dari ${session.name}. ${reasonText} ${variant.note ?? ''}`.trim(),
    },
  );
  saveScheduleState(next);
  return next;
}

export function applySleepAdjustmentToTodayState(
  current: ScheduleState,
  todayIso: IsoDate,
  sleepCondition: SleepCondition,
  todaySession: PlanSession | null,
  profile: UserProfile,
  workouts: readonly Workout[],
): { state: ScheduleState; changed: boolean; adjustedSession: PlanSession | null } {
  const result = applySleepAdjustmentToScheduleState({
    state: current,
    todayIso,
    sleepCondition,
    todaySession,
    profile,
    workouts,
  });
  if (result.changed) {
    saveScheduleState(result.state);
  }
  return result;
}

function resolveItemsForAdaptation(
  current: ScheduleState,
  profile: UserProfile,
  workouts: readonly Workout[],
  todayIso: IsoDate,
  now: number,
): PlanSession[] {
  return syncMissedSchedules(
    resolveScheduleItems(profile, workouts, current, todayIso, now),
    todayIso,
    workouts,
    current.done,
    current.sessionMeta,
  );
}

function resolveRaceIsoFromProfile(profile: UserProfile): IsoDate | null {
  if (!profile.targetRaceDate || profile.targetRaceDate <= 0) return null;
  const iso = isoFromRaceTs(profile.targetRaceDate);
  return isValidIso(iso) ? iso : null;
}

export function applyAdaptiveSleepScheduleState(input: {
  current?: ScheduleState;
  todayIso: IsoDate;
  sleepStatus: SleepStatus | SleepCondition;
  profile: UserProfile;
  workouts: readonly Workout[];
  nextActiveSession?: Pick<PlanSession, 'date'> | null;
  easyPaceSecPerKm?: number;
  now?: number;
}): AdaptiveSleepApplyResult {
  const now = input.now ?? Date.now();
  const rawCurrent = input.current ?? loadScheduleState();
  const canonicalSleep = sleepConditionToStatus(input.sleepStatus);
  const canonicalStatus = sleepStatusToCanonical(canonicalSleep);
  const existingScore = rawCurrent.sleepScores?.[input.todayIso];
  const scoreMatches =
    typeof existingScore === 'number' &&
    Number.isFinite(existingScore) &&
    sleepScoreToCanonical(existingScore) === canonicalStatus;
  const fallbackScore = canonicalToSleepScore(canonicalStatus);
  const current: ScheduleState = {
    ...rawCurrent,
    sleepHistory: { ...(rawCurrent.sleepHistory ?? {}), [input.todayIso]: canonicalSleep },
    sleepScores:
      scoreMatches || fallbackScore == null
        ? rawCurrent.sleepScores
        : { ...(rawCurrent.sleepScores ?? {}), [input.todayIso]: fallbackScore },
  };
  saveDailySleepCondition(input.todayIso, sleepStatusToCondition(canonicalSleep));

  const resolvedItems = resolveItemsForAdaptation(
    current,
    input.profile,
    input.workouts,
    input.todayIso,
    now,
  );
  const result = applyAdaptiveSleepSchedule({
    state: current,
    resolvedItems,
    todayIso: input.todayIso,
    sleepStatus: canonicalSleep,
    profile: input.profile,
    workouts: input.workouts,
    raceIso: resolveRaceIsoFromProfile(input.profile),
    nextActiveSession: input.nextActiveSession,
    easyPaceSecPerKm: input.easyPaceSecPerKm,
    now,
  });
  if (result.changed) {
    saveScheduleState(result.state);
  }
  return result;
}

export function overrideSleepAdaptationModeState(input: {
  current?: ScheduleState;
  todayIso: IsoDate;
  mode: SleepAdaptationMode;
  profile: UserProfile;
  workouts: readonly Workout[];
  nextActiveSession?: Pick<PlanSession, 'date'> | null;
  easyPaceSecPerKm?: number;
  now?: number;
}): AdaptiveSleepApplyResult {
  const now = input.now ?? Date.now();
  const current = input.current ?? loadScheduleState();
  const resolvedItems = resolveItemsForAdaptation(
    current,
    input.profile,
    input.workouts,
    input.todayIso,
    now,
  );
  const result = applyAdaptiveSleepSchedule({
    state: current,
    resolvedItems,
    todayIso: input.todayIso,
    modeOverride: input.mode,
    profile: input.profile,
    workouts: input.workouts,
    raceIso: resolveRaceIsoFromProfile(input.profile),
    nextActiveSession: input.nextActiveSession,
    easyPaceSecPerKm: input.easyPaceSecPerKm,
    now,
  });
  if (result.changed) {
    saveScheduleState(result.state);
  }
  return result;
}

export function undoSleepAdaptationState(input: {
  current?: ScheduleState;
  todayIso: IsoDate;
  profile: UserProfile;
  workouts: readonly Workout[];
  nextActiveSession?: Pick<PlanSession, 'date'> | null;
  easyPaceSecPerKm?: number;
  now?: number;
}): AdaptiveSleepApplyResult {
  const now = input.now ?? Date.now();
  const current = input.current ?? loadScheduleState();
  const resolvedItems = resolveItemsForAdaptation(
    current,
    input.profile,
    input.workouts,
    input.todayIso,
    now,
  );
  const result = applyAdaptiveSleepSchedule({
    state: current,
    resolvedItems,
    todayIso: input.todayIso,
    undo: true,
    profile: input.profile,
    workouts: input.workouts,
    raceIso: resolveRaceIsoFromProfile(input.profile),
    nextActiveSession: input.nextActiveSession,
    easyPaceSecPerKm: input.easyPaceSecPerKm,
    now,
  });
  if (result.changed) {
    saveScheduleState(result.state);
  }
  return result;
}

export function revertSingleSessionSleepAdaptationState(
  current: ScheduleState,
  dateIso: IsoDate,
  workouts: readonly Workout[] = [],
): { state: ScheduleState; changed: boolean; restoredSession: PlanSession | null } {
  const result = revertSingleSessionSleepAdaptation(current, dateIso, workouts);
  if (result.changed) {
    saveScheduleState(result.state);
  }
  return result;
}

export const PLAN_MODE_KEY = 'laju_plan_mode_v1';
export function loadPlanMode(): PlanMode {
  try {
    if (typeof localStorage === 'undefined') return 'auto';
    return normalizePlanMode(localStorage.getItem(PLAN_MODE_KEY));
  } catch {
    // Fallback baca aman bila localStorage tidak tersedia.
    return 'auto';
  }
}
export function savePlanMode(m: PlanMode): void {
  try {
    localStorage.setItem(PLAN_MODE_KEY, m);
  } catch (err) {
    const msg = err instanceof Error && err.message ? err.message : 'penyimpanan tidak tersedia';
    lastScheduleSaveError = `Gagal menyimpan mode rencana: ${msg}`;
    console.warn('[scheduleStore]', lastScheduleSaveError);
  }
}

export const MAF_ADJ_KEY = 'laju_maf_adj_v1';
export function loadMafAdj(): MafAdjustment {
  try {
    if (typeof localStorage === 'undefined') return 0;
    return normalizeMafAdj(Number(localStorage.getItem(MAF_ADJ_KEY)));
  } catch {
    // Fallback baca aman bila localStorage tidak tersedia.
    return 0;
  }
}
export function saveMafAdj(a: MafAdjustment): void {
  try {
    localStorage.setItem(MAF_ADJ_KEY, String(a));
  } catch (err) {
    const msg = err instanceof Error && err.message ? err.message : 'penyimpanan tidak tersedia';
    lastScheduleSaveError = `Gagal menyimpan penyesuaian MAF: ${msg}`;
    console.warn('[scheduleStore]', lastScheduleSaveError);
  }
}
