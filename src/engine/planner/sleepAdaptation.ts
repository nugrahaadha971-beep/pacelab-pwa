// Mesin penyesuaian dinamis target latihan & blok Garmin berdasarkan kondisi tidur hari ini.
import type { EwmaAcwrZone, SleepCondition, WorkloadMetricsV2 } from '../analytics/workloadTypes.ts';
import { resolveHrBoundsV2 } from '../analytics/workloadTypes.ts';
import {
  calcWorkloadMetricsV2,
  calcZoneWeightedTrimpV2,
  CHRONIC_BASELINE_MIN_TRIMP,
  classifyAcwrWithFloor,
  computeWeeklyPlannedRampPct,
  estimatePlannedSessionTrimpV2,
  evaluateDualGuardAcwr,
  PLANNED_FALLBACK_MINUTES,
  projectEwmaAcwr7Days,
  simulateEwma,
  todayDailyTrimp,
  WEEKLY_RAMP_GUARD_PCT,
  type DualGuardAcwrResult,
} from '../analytics/workloadV2.ts';
import type { UserProfile, Workout } from '../types.ts';
import { tanakaMaxHr } from '../analytics/workloadBase.ts';
import {
  evaluateKeySessionCompliance14d,
  evaluateTargetRecalibration,
  type KeySessionComplianceResult,
  type TargetRecalibrationAdvice,
} from './adaptiveEngine.ts';
import {
  calcHrZonePresetRange,
  DEFAULT_MAX_HR,
  DEFAULT_RESTING_HR,
  resolveMaxHr,
  zoneRestingHr,
} from '../core/hrZones.ts';
import { addDays, dayNum, isoFromLocal, isValidIso, type IsoDate } from '../dates.ts';
import {
  deleteSleepHistoryEntry,
  isSessionContentLocked,
  setSleepHistoryEntry,
  type ScheduleState,
} from './scheduleMutations.ts';
import {
  buildPatternGuidance,
  DEFAULT_BASE_CADENCE_SPM,
  type PlanSessionPattern,
} from './sessionGuidance.ts';
import {
  canonicalToSleepCondition,
  canonicalToSleepStatus,
  sleepConditionToCanonical,
  sleepStatusToCanonical,
} from '../recovery/sleepModel.ts';
import { computeSleepDebtStatus } from '../recovery/sleepDebt.ts';
import type { CanonicalSleepStatus } from '../types.ts';
import type {
  PlanSession,
  ScheduleSessionMeta,
  SleepAdaptationMeta,
  SleepAdaptationMode,
  SleepBaselineSnapshot,
  SleepStatus,
} from './templates/scheduleTemplates.ts';
import {
  formatDuration,
  formatTarget,
  getDisplayZoneBpm,
  summarizeWorkout,
  type RepeatBlock,
  type SingleStep,
  type WorkoutBlock,
} from './workoutTypes.ts';

/** Ambang minimum durasi sesi lari aktif (menit); di bawah ini dialihkan ke jalan santai / saran Rest. */
export const MIN_RUNNING_SESSION_MIN = 15;

/** Rasio maksimum gabungan pemanasan + pendinginan terhadap total durasi anggaran sesi time-based. */
export const MAX_WARM_COOL_TOTAL_SHARE = 0.3;

/** Batas aman pemanasan minimum (detik) untuk sesi kualitas bila anggaran mencukupi. */
export const QUALITY_SAFE_WARMUP_SEC = 300;

/** Batas atas durasi sesi pemulihan akibat tidur pendek (<5 jam) pada penyesuaian harian otomatis. */
export const SEVERE_RECOVERY_MAX_MIN = 20;

/** Rentang pace jalan cepat / jog pemulihan Z1 (detik/km) sebagai single source of truth. */
export const RECOVERY_WALK_JOG_PACE_RANGE: readonly [number, number] = [660, 750];

/** Rasio pemangkasan volume per kategori & tingkat pemulihan (single source of truth). */
export const ADAPTATION_DURATION_RATIOS = {
  easy: { moderate: 0.88, severe: 0.6 },
  long: { moderate: 0.78, severe: 0.68 },
  hard: { moderate: 0.75, severe: 0.62 },
} as const;

export const SLEEP_MODERATE_NOTE =
  'Sesi disesuaikan otomatis mengikuti kondisi tidur 5–6 jam tanpa melebihi batas intensitas aman.';
export const SLEEP_PENDEK_NOTE =
  'Sesi dialihkan ke pemulihan ringan sesuai zona HR profil untuk menjaga kesegaran kaki dan mencegah cedera.';

export interface SleepAdjustedSessionResult {
  session: PlanSession;
  mode: 'normal' | 'moderate_cut' | 'recovery_z1';
  badgeText: string | null;
  noteText: string | null;
}

function resolveEffectiveMaxHr(
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'>,
  workouts: ReadonlyArray<Workout>,
): number {
  return (
    resolveMaxHr(profile, [...workouts]) ??
    (profile.age > 0 ? tanakaMaxHr(profile.age) : DEFAULT_MAX_HR)
  );
}

export function lowerHrUpperBy5(range: [number, number]): [number, number] {
  const minRaw = Math.round(range[0]);
  const maxRaw = Math.round(range[1]);
  const nextMax = Math.max(minRaw + 4, maxRaw - 5);
  const nextMin = Math.min(minRaw, nextMax - 4);
  return [Math.round(nextMin), Math.round(nextMax)];
}

/** Hitung persentase pemangkasan aktual dari durasi asli ke durasi final (0..100). */
export function computeActualCutPct(origDurMin: number | null | undefined, finalDurMin: number): number {
  if (origDurMin == null || !Number.isFinite(origDurMin) || origDurMin <= 0) return 0;
  return Math.max(0, Math.round(((origDurMin - finalDurMin) / origDurMin) * 100));
}

/** Hitung total durasi eksak (detik) dari array WorkoutBlock dengan rumus identik summarizeWorkout. */
export function sumBlocksDurationSec(
  blocks: ReadonlyArray<WorkoutBlock> | undefined,
  defaultPaceSecPerKm = 390,
): number {
  if (!blocks || blocks.length === 0) return 0;
  const safePace = Number.isFinite(defaultPaceSecPerKm) && defaultPaceSecPerKm > 0 ? defaultPaceSecPerKm : 390;
  let totalSec = 0;

  const addSingle = (s: SingleStep, mult: number) => {
    const stepPace =
      s.paceRange &&
      Number.isFinite(s.paceRange[0]) &&
      Number.isFinite(s.paceRange[1]) &&
      s.paceRange[0] > 0 &&
      s.paceRange[1] > 0
        ? (s.paceRange[0] + s.paceRange[1]) / 2
        : safePace;
    if (s.durationType === 'time' && s.durationValue) {
      totalSec += s.durationValue * mult;
    } else if (s.durationType === 'distance' && s.durationValue) {
      totalSec += (s.durationValue / 1000) * stepPace * mult;
    } else {
      totalSec += 300 * mult;
    }
  };

  for (const b of blocks) {
    if (b.type === 'step') {
      addSingle(b, 1);
    } else {
      const count = Math.max(0, Math.round(b.count));
      for (const sub of b.steps) {
        addSingle(sub, count);
      }
    }
  }
  return Math.round(totalSec);
}

/**
 * Hitung alokasi pemanasan & pendinginan adaptif di DALAM anggaran `targetTotalSec`.
 * Menjamin `warmSec + coolSec <= targetTotalSec * maxShare` dan `coreSec = targetTotalSec - warmSec - coolSec >= 60`.
 */
export function computeAdaptiveWarmCoolBudget(
  targetTotalSec: number,
  options?: {
    maxShare?: number;
    preferSafeWarmupSec?: number;
  },
): { warmSec: number; coreSec: number; coolSec: number } {
  const safeTotal = Math.max(60, Math.round(targetTotalSec / 60) * 60);
  if (safeTotal < 360) {
    return { warmSec: 0, coreSec: safeTotal, coolSec: 0 };
  }

  const maxShare = options?.maxShare ?? MAX_WARM_COOL_TOTAL_SHARE;
  const maxCombinedSec = Math.floor((safeTotal * maxShare) / 60) * 60;
  const safeCombined = Math.max(0, Math.min(safeTotal - 60, maxCombinedSec));

  if (safeCombined < 120) {
    return { warmSec: 0, coreSec: safeTotal, coolSec: 0 };
  }

  // Untuk sesi panjang atau hasil konversi sesi kualitas, izinkan warmup mencapai QUALITY_SAFE_WARMUP_SEC selama tetap <= maxShare.
  const desiredWarm =
    options?.preferSafeWarmupSec != null && safeCombined >= options.preferSafeWarmupSec + 60
      ? Math.min(options.preferSafeWarmupSec, safeCombined - 60)
      : Math.floor(safeCombined / 120) * 60;
  const warmCap = Math.min(desiredWarm, 360);
  const warmSec = Math.max(60, warmCap);
  const coolSec = Math.max(60, Math.min(warmSec, Math.floor((safeCombined - warmSec) / 60) * 60));
  const finalCoolSec = Math.min(coolSec, Math.max(0, safeCombined - warmSec));
  const coreSec = safeTotal - warmSec - finalCoolSec;
  return { warmSec, coreSec, coolSec: finalCoolSec };
}

/**
 * Hitung estimasi TRIMP langsung dari array `WorkoutBlock` final menggunakan `calcZoneWeightedTrimpV2`.
 * Menjamin proyeksi ACWR diturunkan dari sumber langkah (`steps`) yang sama dengan durasi & jarak.
 */
export function estimateTrimpFromBlocks(
  blocks: ReadonlyArray<WorkoutBlock>,
  hrBounds: { restingHr: number; maxHr: number; hrMethod?: UserProfile['hrMethod']; sex?: UserProfile['sex'] },
  defaultPaceSecPerKm = 420,
  fallbackKind: PlanSession['kind'] = 'recovery',
): number {
  if (!blocks || blocks.length === 0) return 0;
  const safePace = Number.isFinite(defaultPaceSecPerKm) && defaultPaceSecPerKm > 0 ? defaultPaceSecPerKm : 420;
  let totalTrimp = 0;

  const stepDurationSec = (s: SingleStep): number => {
    const stepPace =
      s.paceRange &&
      Number.isFinite(s.paceRange[0]) &&
      Number.isFinite(s.paceRange[1]) &&
      s.paceRange[0] > 0 &&
      s.paceRange[1] > 0
        ? (s.paceRange[0] + s.paceRange[1]) / 2
        : safePace;
    if (s.durationType === 'time' && s.durationValue) return Math.max(0, s.durationValue);
    if (s.durationType === 'distance' && s.durationValue) return Math.max(0, (s.durationValue / 1000) * stepPace);
    return 300;
  };

  const stepWorkoutType = (s: SingleStep): Workout['workoutType'] => {
    if (s.kind === 'warmup' || s.kind === 'cooldown' || s.kind === 'recover') return 'walk';
    if (fallbackKind === 'race') return 'race';
    if (fallbackKind === 'long') return 'long_run';
    if (fallbackKind === 'speed') return 'interval';
    return 'easy';
  };

  const stepMidHr = (s: SingleStep): number | null => {
    if (s.ignoreHr) return null;
    if (s.targetType === 'custom_hr' && s.hrRange) {
      return Math.round((s.hrRange[0] + s.hrRange[1]) / 2);
    }
    if (s.targetType === 'hr_zone' && s.hrZone) {
      const restForZone = hrBounds.hrMethod === 'hrmax' ? null : hrBounds.restingHr;
      const z = getDisplayZoneBpm(s.hrZone, hrBounds.maxHr, restForZone);
      return Math.round((z[0] + z[1]) / 2);
    }
    return null;
  };

  const addSingle = (s: SingleStep, mult: number) => {
    const durSec = stepDurationSec(s) * mult;
    if (durSec <= 0) return;
    totalTrimp += calcZoneWeightedTrimpV2(
      {
        durationSec: Math.round(durSec),
        workoutType: stepWorkoutType(s),
        avgHr: stepMidHr(s),
        hrZonePct: undefined,
        laps: [],
        rpe: null,
      },
      hrBounds,
    );
  };

  for (const b of blocks) {
    if (b.type === 'step') {
      addSingle(b, 1);
    } else {
      const count = Math.max(0, Math.round(b.count));
      for (const sub of b.steps) {
        addSingle(sub, count);
      }
    }
  }

  return Number.isFinite(totalTrimp) && totalTrimp > 0 ? totalTrimp : 0;
}

/**
 * Menghitung sesi target yang disesuaikan dengan kondisi tidur tanpa memodifikasi objek asli.
 * Mendelegasikan sepenuhnya ke `buildSessionVariant` agar menjadi satu sumber kebenaran universal.
 */
export function adjustSessionForSleep(input: {
  session: PlanSession;
  sleepCondition: SleepCondition;
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'>;
  workouts: ReadonlyArray<Workout>;
}): SleepAdjustedSessionResult {
  const { session: original, sleepCondition, profile, workouts } = input;

  if (original.kind === 'race' || original.kind === 'rest' || sleepCondition === 'cukup') {
    return {
      session: original,
      mode: 'normal',
      badgeText: null,
      noteText: null,
    };
  }

  const hrZones = resolveAdaptationHrZones(profile, workouts);
  const origDur = original.adjDurationMin ?? original.durationMin;

  if (sleepCondition === 'pendek') {
    const recoveryPace: [number, number] = [
      RECOVERY_WALK_JOG_PACE_RANGE[0],
      RECOVERY_WALK_JOG_PACE_RANGE[1],
    ];
    const variant = buildSessionVariant({
      original,
      mode: 'light',
      hrZones,
      severeRecovery: true,
      maxDurationMin: SEVERE_RECOVERY_MAX_MIN,
      paceOverride: recoveryPace,
      forceContinuousRecovery: true,
    });
    const zoneTag = formatActualZoneShortLabel(variant.hr ?? hrZones.z1Range, hrZones);
    const hrLabel = variant.hr ? `${variant.hr[0]}–${variant.hr[1]} bpm` : `${hrZones.z1Range[0]}–${hrZones.z1Range[1]} bpm`;
    const durLabel = variant.durationMin ?? SEVERE_RECOVERY_MAX_MIN;
    const isWalkOnly = (origDur != null ? durLabel < MIN_RUNNING_SESSION_MIN : false);
    const badgeText = isWalkOnly
      ? `Jalan Santai ${zoneTag} · ${durLabel} mnt · ${hrLabel}`
      : `Mode Pemulihan ${zoneTag} · ${durLabel} mnt · ${hrLabel}`;
    const noteText = SLEEP_PENDEK_NOTE;
    const nextSession: PlanSession = {
      ...variant,
      note: variant.note ? `${noteText}\n${variant.note}` : noteText,
    };
    return {
      session: nextSession,
      mode: 'recovery_z1',
      badgeText,
      noteText,
    };
  }

  // sleepCondition === 'kurang' (5–6 jam) → delegasi universal ke buildSessionVariant(mode: 'light')
  const variant = buildSessionVariant({
    original,
    mode: 'light',
    hrZones,
    severeRecovery: false,
  });
  const finalDur = variant.durationMin ?? origDur ?? PLANNED_FALLBACK_MINUTES.recovery;
  const cutPct = computeActualCutPct(origDur, finalDur);
  const zoneTag = formatActualZoneShortLabel(variant.hr ?? hrZones.z1z2Range, hrZones);
  const hrBadge = variant.hr ? `${variant.hr[0]}–${variant.hr[1]} bpm` : zoneTag;
  const cutPart = cutPct > 0 ? ` -${cutPct}%` : '';
  const badgeText = `Penyesuaian Moderat${cutPart} · ${zoneTag} (${hrBadge})`;
  const noteText = SLEEP_MODERATE_NOTE;
  const nextSession: PlanSession = {
    ...variant,
    note: variant.note ? `${noteText}\n${variant.note}` : noteText,
  };
  return {
    session: nextSession,
    mode: 'moderate_cut',
    badgeText,
    noteText,
  };
}

/**
 * Menerapkan atau memulihkan penyesuaian tidur pada sesi hari ini di ScheduleState
 * dengan snapshot baseline agar pengurangan tidak pernah bertumpuk dan opsi "Cukup" memulihkan 100%.
 */
export function applySleepAdjustmentToScheduleState(input: {
  state: ScheduleState;
  todayIso: IsoDate;
  sleepCondition: SleepCondition;
  todaySession: PlanSession | null;
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'>;
  workouts: ReadonlyArray<Workout>;
}): { state: ScheduleState; changed: boolean; adjustedSession: PlanSession | null } {
  const { state, todayIso, sleepCondition, todaySession, profile, workouts } = input;
  const existingSnap = state.sleepBaselines?.[todayIso];

  // Opsi 1: Cukup (≥6.5 jam) → pulihkan 100% rencana asli jika sebelumnya pernah disesuaikan
  if (sleepCondition === 'cukup') {
    if (!existingSnap) {
      return { state, changed: false, adjustedSession: todaySession };
    }

    const nextBaselines = { ...(state.sleepBaselines ?? {}) };
    delete nextBaselines[todayIso];

    const done = { ...state.done };
    const existingCustom = [...(state.customSessions ?? [])];

    let nextCustom: PlanSession[];
    let nextDeleted = [...(state.deletedIds ?? [])];

    if (existingSnap.wasBaseSession) {
      nextCustom = existingCustom.filter((s) => s.id !== existingSnap.effectiveId);
      nextDeleted = nextDeleted.filter((id) => id !== existingSnap.sessionId);
      if (done[existingSnap.effectiveId]) {
        done[existingSnap.sessionId] = true;
        delete done[existingSnap.effectiveId];
      }
    } else {
      const restoredOriginal: PlanSession = structuredClone(existingSnap.original);
      const found = existingCustom.some((s) => s.id === existingSnap.effectiveId);
      nextCustom = found
        ? existingCustom.map((s) => (s.id === existingSnap.effectiveId ? restoredOriginal : s))
        : [...existingCustom, restoredOriginal].sort((a, b) => dayNum(a.date) - dayNum(b.date));
    }

    const {
      sleepBaselines: _oldSb,
      customSessions: _oldCs,
      deletedIds: _oldDel,
      ...rest
    } = state;

    const nextState: ScheduleState = {
      ...rest,
      initialized: true,
      done,
      ...(nextCustom.length > 0 ? { customSessions: nextCustom } : {}),
      ...(nextDeleted.length > 0 ? { deletedIds: nextDeleted } : {}),
      ...(Object.keys(nextBaselines).length > 0 ? { sleepBaselines: nextBaselines } : {}),
    };

    return {
      state: nextState,
      changed: true,
      adjustedSession: existingSnap.original,
    };
  }

  // Opsi 2 / 3 ('kurang' | 'pendek')
  const baselineSession = existingSnap?.original ?? todaySession;
  if (!baselineSession || baselineSession.date !== todayIso || baselineSession.kind === 'race') {
    return { state, changed: false, adjustedSession: todaySession };
  }
  if (baselineSession.status === 'completed' || baselineSession.status === 'skipped_safe') {
    return { state, changed: false, adjustedSession: todaySession };
  }

  const adjusted = adjustSessionForSleep({
    session: baselineSession,
    sleepCondition,
    profile,
    workouts,
  }).session;

  const existingCustom = [...(state.customSessions ?? [])];
  const isAlreadyCustom = existingSnap
    ? !existingSnap.wasBaseSession
    : existingCustom.some((s) => s.id === baselineSession.id);

  const effectiveId = existingSnap
    ? existingSnap.effectiveId
    : isAlreadyCustom
      ? baselineSession.id
      : `custom-sleep-${todayIso}-${baselineSession.id}`;

  const adjustedRecord: PlanSession = {
    ...adjusted,
    id: effectiveId,
    date: todayIso,
    baseDate: baselineSession.baseDate ?? todayIso,
  };

  let nextCustom: PlanSession[];
  if (existingCustom.some((s) => s.id === effectiveId)) {
    nextCustom = existingCustom.map((s) => (s.id === effectiveId ? adjustedRecord : s));
  } else {
    nextCustom = [...existingCustom, adjustedRecord].sort(
      (a, b) => dayNum(a.date) - dayNum(b.date),
    );
  }

  const done = { ...state.done };
  const deletedSet = new Set(state.deletedIds ?? []);
  if (!isAlreadyCustom) {
    deletedSet.add(baselineSession.id);
    if (done[baselineSession.id]) {
      done[effectiveId] = true;
      delete done[baselineSession.id];
    }
  }
  const nextDeleted = [...deletedSet];

  const nextSnap: SleepBaselineSnapshot = {
    sessionId: baselineSession.id,
    effectiveId,
    date: todayIso,
    appliedSleep: sleepCondition,
    wasBaseSession: !isAlreadyCustom,
    original: structuredClone(baselineSession),
  };

  const nextBaselines: Record<IsoDate, SleepBaselineSnapshot> = {
    ...(state.sleepBaselines ?? {}),
    [todayIso]: nextSnap,
  };

  const {
    sleepBaselines: _oldSb,
    customSessions: _oldCs,
    deletedIds: _oldDel,
    ...rest
  } = state;

  const nextState: ScheduleState = {
    ...rest,
    initialized: true,
    done,
    customSessions: nextCustom,
    ...(nextDeleted.length > 0 ? { deletedIds: nextDeleted } : {}),
    sleepBaselines: nextBaselines,
  };

  return {
    state: nextState,
    changed: true,
    adjustedSession: adjustedRecord,
  };
}

export function isSleepAdjustmentSynced(
  state: ScheduleState,
  todayIso: IsoDate,
  sleepCondition: SleepCondition | null,
  todaySession: PlanSession | null,
): boolean {
  if (!todaySession || todaySession.date !== todayIso || todaySession.kind === 'race') {
    return true;
  }
  const effectiveSleep: SleepCondition = sleepCondition ?? 'cukup';
  const snap = state.sleepBaselines?.[todayIso];
  if (effectiveSleep === 'cukup') {
    return !snap;
  }
  return Boolean(snap && snap.appliedSleep === effectiveSleep);
}

// ───────────────────────── Skema B (3-Mode) + C (Dual-Guard ACWR) + D (Keep-Up Tanpa Hutang KM) ─────────────────────────

export {
  CHRONIC_BASELINE_MIN_TRIMP,
  WEEKLY_RAMP_GUARD_PCT,
  computeWeeklyPlannedRampPct,
  evaluateDualGuardAcwr,
  evaluateKeySessionCompliance14d,
  evaluateTargetRecalibration,
  type DualGuardAcwrResult,
  type KeySessionComplianceResult,
  type TargetRecalibrationAdvice,
};

export function sleepConditionToStatus(cond: SleepCondition | SleepStatus): SleepStatus {
  const canonical = sleepStatusToCanonical(cond);
  return canonicalToSleepStatus(canonical) ?? 'short';
}

export function sleepStatusToCondition(status: SleepStatus | SleepCondition): SleepCondition {
  const canonical = sleepStatusToCanonical(status);
  return canonicalToSleepCondition(canonical) ?? 'pendek';
}

export interface AdaptationHrZones {
  maxHr: number;
  restHr: number | null;
  z1Range: [number, number];
  z2Range: [number, number];
  z1z2Range: [number, number];
}

export interface SleepDebtStatus {
  lowOrShortLast3Days: number;
  shortLast7Days: number;
  sleepDebtActive: boolean;
  chronicShortSleep: boolean;
}

export interface SleepModeDecision {
  mode: SleepAdaptationMode;
  allowSwap: boolean;
  severeRecovery: boolean;
  reason: string;
  raceWarningOnly?: boolean;
}

export interface KeySessionSwapSlotResult {
  targetDate: IsoDate;
  partner: PlanSession | null;
  simulatedSessions: PlanSession[];
}

export interface AdaptiveSleepApplyResult {
  state: ScheduleState;
  changed: boolean;
  targetDate: IsoDate | null;
  mode: SleepAdaptationMode | null;
  adaptedSession: PlanSession | null;
  swappedWithDate: IsoDate | null;
  reason: string | null;
  blockedByGuard: 'completed_or_workout' | 'manual_locked' | 'race' | 'no_session' | null;
  dualGuard: DualGuardAcwrResult;
  sleepDebt: SleepDebtStatus;
  recalibration: TargetRecalibrationAdvice;
}

export interface AdaptiveSleepContext {
  targetDate: IsoDate | null;
  targetSession: PlanSession | null;
  activeAdaptation: SleepAdaptationMeta | null;
  effectiveMode: SleepAdaptationMode;
  isProtected: boolean;
  blockedReason: AdaptiveSleepApplyResult['blockedByGuard'];
  sleepDebt: SleepDebtStatus;
  dualGuard: DualGuardAcwrResult;
  recalibration: TargetRecalibrationAdvice;
  suggestedDecision: SleepModeDecision | null;
}

const STRIDE_RE = /stride/i;

function isSessionCompletedOrSkipped(
  s: Pick<PlanSession, 'status' | 'completedWorkoutId' | 'kind'>,
  doneMap?: Readonly<Record<string, true>>,
  sessionId?: string,
): boolean {
  return (
    s.status === 'completed' ||
    Boolean(s.completedWorkoutId) ||
    s.status === 'skipped_safe' ||
    (s.kind !== 'rest' && Boolean(sessionId && doneMap?.[sessionId]))
  );
}

/**
 * Guard absolut anti-konflik:
 * - Sesi `completed` atau sudah tertaut workout (`.FIT`/`.GPX`/manual pada tanggal yang sama)
 * - Sesi dengan `manualLocked === true`
 * - Hari Lomba (`kind === 'race'`)
 */
export function isSessionProtectedFromSleepAdaptation(
  session: PlanSession,
  workouts: ReadonlyArray<Workout> = [],
  doneMap?: Readonly<Record<string, true>>,
): boolean {
  if (
    session.status === 'completed' ||
    Boolean(session.completedWorkoutId) ||
    (session.kind !== 'rest' && Boolean(doneMap?.[session.id]))
  ) {
    return true;
  }
  if (isSessionContentLocked(session)) return true;
  if (session.kind === 'race') return true;
  if (session.checkpointId) return true;
  if (
    workouts.some(
      (w) =>
        !w.isUnscheduled &&
        (w.linkedScheduleId === session.id ||
          (w.workoutType !== 'walk' && isoFromLocal(w.date) === session.date)),
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Tentukan tanggal target adaptasi:
 * - Jika `todayIso` memiliki sesi aktif non-`rest` yang belum selesai, target = `todayIso`.
 * - Jika `todayIso` sudah `completed`, `rest`, atau kosong, target = tanggal sesi aktif terdekat berikutnya.
 */
export function resolveAdaptationTargetDate(
  todayIso: IsoDate,
  resolvedItems: ReadonlyArray<PlanSession>,
  nextActiveSession?: Pick<PlanSession, 'date'> | null,
  workouts: ReadonlyArray<Workout> = [],
  doneMap?: Readonly<Record<string, true>>,
): IsoDate | null {
  const todayDn = dayNum(todayIso);
  const isDoneOrRunRecorded = (s: PlanSession): boolean =>
    isSessionCompletedOrSkipped(s, doneMap, s.id) ||
    (s.kind !== 'rest' &&
      workouts.some(
        (w) =>
          !w.isUnscheduled &&
          (w.linkedScheduleId === s.id ||
            (w.workoutType !== 'walk' && isoFromLocal(w.date) === s.date)),
      ));

  const hasActiveToday = resolvedItems.some(
    (s) => s.date === todayIso && s.kind !== 'rest' && !isDoneOrRunRecorded(s),
  );
  if (hasActiveToday) return todayIso;

  const upcoming = resolvedItems
    .filter(
      (s) => dayNum(s.date) > todayDn && s.kind !== 'rest' && !isDoneOrRunRecorded(s),
    )
    .sort((a, b) => dayNum(a.date) - dayNum(b.date));

  if (upcoming.length > 0) return upcoming[0].date;
  if (nextActiveSession && dayNum(nextActiveSession.date) > todayDn) {
    return nextActiveSession.date;
  }
  return null;
}

export { computeSleepDebtStatus };

export function resolveAdaptationHrZones(
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'>,
  workouts: ReadonlyArray<Workout>,
): AdaptationHrZones {
  const maxHr = resolveEffectiveMaxHr(profile, workouts);
  const restHr = zoneRestingHr(profile);
  const fallbackRestHr = profile.hrMethod === 'hrmax' ? null : DEFAULT_RESTING_HR;
  const z1 = calcHrZonePresetRange(1, maxHr, restHr) ?? calcHrZonePresetRange(1, DEFAULT_MAX_HR, fallbackRestHr);
  const z2 = calcHrZonePresetRange(2, maxHr, restHr) ?? calcHrZonePresetRange(2, DEFAULT_MAX_HR, fallbackRestHr);
  const z1Range: [number, number] = z1
    ? [z1.min, z1.max]
    : [Math.round(DEFAULT_MAX_HR * 0.5), Math.round(DEFAULT_MAX_HR * 0.6)];
  const z2Range: [number, number] = z2
    ? [z2.min, z2.max]
    : [Math.round(DEFAULT_MAX_HR * 0.6), Math.round(DEFAULT_MAX_HR * 0.7)];
  const z1z2Range: [number, number] = [z1Range[0], z2Range[1]];
  return { maxHr, restHr, z1Range, z2Range, z1z2Range };
}

function stripStridesFromName(name: string): string {
  const cleaned = name
    .replace(/\s*[\+&]\s*(?:\d+\s*[×x]\s*(?:\d+\s*(?:dtk|detik|s|m|mnt|menit)\s*)?)?strides?\b/gi, '')
    .replace(/,\s*(?:\d+\s*[×x]\s*(?:\d+\s*(?:dtk|detik|s|m|mnt|menit)\s*)?)?strides?\b/gi, '')
    .replace(/\b\d+\s*[×x]\s*(?:\d+\s*(?:dtk|detik|s|m|mnt|menit)\s*)?strides?\b/gi, '')
    .replace(/\bstrides?\b/gi, '')
    .replace(/\s*[+&]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || 'Easy Run Ringan';
}

function stripStridesFromSteps(steps: ReadonlyArray<string>): string[] {
  return steps.filter((s) => !STRIDE_RE.test(s));
}

function isStridesRepeatBlock(block: RepeatBlock, sessionName: string): boolean {
  if (block.steps.some((st) => Boolean(st.note && STRIDE_RE.test(st.note)))) {
    return true;
  }
  const hasShortBurst = block.steps.some(
    (st) => st.kind === 'run' && st.durationType === 'time' && (st.durationValue ?? 0) <= 35,
  );
  return STRIDE_RE.test(sessionName) && hasShortBurst;
}

/** Label zona HR ringkas (mis. `Z1`, `Z2`, `Z1–Z2`) yang diturunkan langsung dari rentang BPM aktual. */
export function formatActualZoneShortLabel(
  targetHr: [number, number],
  hrZones: AdaptationHrZones,
): string {
  const [lo, hi] = targetHr;
  if (Math.abs(lo - hrZones.z1Range[0]) <= 2 && Math.abs(hi - hrZones.z1Range[1]) <= 2) {
    return 'Z1';
  }
  if (Math.abs(lo - hrZones.z2Range[0]) <= 2 && Math.abs(hi - hrZones.z2Range[1]) <= 2) {
    return 'Z2';
  }
  if (hi <= hrZones.z1Range[1] + 2) return 'Z1';
  if (lo >= hrZones.z2Range[0] - 2 && hi <= hrZones.z2Range[1] + 2) return 'Z2';
  return 'Z1–Z2';
}

function formatLightZoneLabel(
  targetHr: [number, number],
  hrZones: AdaptationHrZones,
): string {
  return `${formatActualZoneShortLabel(targetHr, hrZones)} (${targetHr[0]}–${targetHr[1]} bpm)`;
}

const WALK_RUN_RE =
  /lari[\s\-–]+jalan|run[\s\-–]+walk|\b\d+\s*[×x]\s*\(.*(?:jog|lari).*(?:jalan|walk)/i;

function findWalkRunRepeatInfo(session: PlanSession): {
  count: number;
  workStep: SingleStep;
  walkStep: SingleStep;
  blockId: string;
} | null {
  if (isHardPatternOrKind(session) || session.sessionPattern === 'cadence' || session.sessionPattern === 'strides') {
    return null;
  }
  const blocks = session.structuredSteps ?? [];
  for (const b of blocks) {
    if (b.type !== 'repeat') continue;
    if (isStridesRepeatBlock(b, session.name)) continue;
    const workStep = b.steps.find((st) => st.kind === 'run' && st.durationType === 'time' && (st.durationValue ?? 0) >= 30);
    const walkStep = b.steps.find((st) => st.kind === 'recover' && st.durationType === 'time' && (st.durationValue ?? 0) >= 30);
    if (workStep && walkStep) {
      return { count: Math.max(1, Math.round(b.count)), workStep, walkStep, blockId: b.id };
    }
  }
  return null;
}

function isWalkRunSession(session: PlanSession): boolean {
  if (isHardPatternOrKind(session) || session.sessionPattern === 'cadence' || session.sessionPattern === 'strides') {
    return false;
  }
  if (findWalkRunRepeatInfo(session) != null) return true;
  if (WALK_RUN_RE.test(session.name)) return true;
  return session.steps.some((st) => WALK_RUN_RE.test(st));
}

function parseWalkRunTextSpec(session: PlanSession): {
  count: number;
  workSec: number;
  walkSec: number;
} | null {
  const source = [session.name, ...session.steps].join(' ');
  const m = source.match(
    /(\d+)\s*[×x]\s*\(\s*(\d+)\s*(dtk|detik|m|mnt|menit)\s*(?:jog|lari)[^/]*\/\s*(\d+)\s*(dtk|detik|m|mnt|menit)\s*(?:jalan|walk)/i,
  );
  if (!m) return null;
  const count = Math.max(1, Number(m[1]));
  const toSec = (val: string, unit: string) =>
    /^d/i.test(unit) ? Math.max(30, Number(val)) : Math.max(60, Number(val) * 60);
  return { count, workSec: toSec(m[2], m[3]), walkSec: toSec(m[4], m[5]) };
}

function buildWalkFallbackBlocks(
  prefix: string,
  targetTotalSec: number,
  z1HrRange: [number, number],
  paceRange?: [number, number] | null,
): WorkoutBlock[] {
  const safeTotal = Math.max(60, Math.round(targetTotalSec / 60) * 60);
  const walkNote =
    safeTotal < MIN_RUNNING_SESSION_MIN * 60
      ? `Jalan santai pemulihan · durasi < ${MIN_RUNNING_SESSION_MIN} mnt, atau pilih Rest`
      : 'Jalan santai / jog sangat ringan pemulihan Z1';

  if (safeTotal < 360) {
    return [
      {
        id: `${prefix}-walk`,
        type: 'step',
        kind: 'run',
        durationType: 'time',
        durationValue: safeTotal,
        targetType: 'custom_hr',
        hrRange: z1HrRange,
        ...(paceRange ? { paceRange } : {}),
        note: walkNote,
      },
    ];
  }

  const { warmSec, coreSec, coolSec } = computeAdaptiveWarmCoolBudget(safeTotal);
  const out: WorkoutBlock[] = [];
  if (warmSec > 0) {
    out.push({
      id: `${prefix}-w`,
      type: 'step',
      kind: 'warmup',
      durationType: 'time',
      durationValue: warmSec,
      targetType: 'custom_hr',
      hrRange: z1HrRange,
      note: 'Pemanasan jalan santai & mobilitas engkel',
    });
  }
  out.push({
    id: `${prefix}-walk`,
    type: 'step',
    kind: 'run',
    durationType: 'time',
    durationValue: coreSec,
    targetType: 'custom_hr',
    hrRange: z1HrRange,
    ...(paceRange ? { paceRange } : {}),
    note: walkNote,
  });
  if (coolSec > 0) {
    out.push({
      id: `${prefix}-c`,
      type: 'step',
      kind: 'cooldown',
      durationType: 'time',
      durationValue: coolSec,
      targetType: 'custom_hr',
      hrRange: z1HrRange,
      note: 'Pendinginan jalan santai & peregangan ringan',
    });
  }
  return out;
}

/**
 * Bangun blok lari-jalan di dalam anggaran `targetTotalSec` sambil menjaga struktur bergantian lari–jalan
 * dengan jumlah repetisi bilangan bulat. `sum(blocks.duration)` selalu `<= targetTotalSec`.
 */
function buildWalkRunBlocksWithinBudget(input: {
  prefix: string;
  targetTotalSec: number;
  origCount: number;
  workSec: number;
  walkSec: number;
  hrZones: AdaptationHrZones;
  targetHr: [number, number];
  easyPace?: [number, number] | null;
  severeRecovery: boolean;
}): {
  blocks: WorkoutBlock[];
  nextCount: number;
  workSec: number;
  walkSec: number;
} {
  const safeTotal = Math.max(120, Math.round(input.targetTotalSec / 60) * 60);
  const { warmSec, coreSec, coolSec } = computeAdaptiveWarmCoolBudget(safeTotal);

  let workSec = Math.max(30, Math.round(input.workSec));
  let walkSec = Math.max(30, Math.round(input.walkSec));
  const origCycleSec = workSec + walkSec;
  let nextCount = Math.floor(coreSec / origCycleSec);

  if (nextCount >= input.origCount && input.origCount > 1 && safeTotal < input.origCount * origCycleSec + warmSec + coolSec) {
    nextCount = input.origCount - 1;
  }

  if (nextCount >= 1) {
    // Jika masih ada sisa waktu non-kelipatan siklus di dalam coreSec, alokasikan ke warmup/cooldown hanya selama <= maxShare,
    // atau biarkan totalDuration mengikuti jumlah eksak blok (tetap <= safeTotal).
    nextCount = Math.min(input.origCount, nextCount);
  } else {
    // Bahkan 1 siklus penuh tidak muat di coreSec: skala proporsional menjaga rasio lari-jalan (min 30 dtk masing-masing).
    const ratio = workSec / origCycleSec;
    const scaledWork = Math.max(30, Math.round((coreSec * ratio) / 15) * 15);
    const scaledWalk = Math.max(30, coreSec - scaledWork);
    workSec = Math.min(scaledWork, coreSec - 30);
    walkSec = Math.max(30, scaledWalk);
    if (workSec + walkSec > coreSec) {
      workSec = Math.max(30, Math.floor(coreSec / 2));
      walkSec = coreSec - workSec;
    }
    nextCount = 1;
  }

  // Untuk mode severeRecovery, bila ada lebih dari 1 repetisi dan panjang kerja cukup panjang, pastikan tidak melebihi rasio awal.
  const actualCoreSec = nextCount * (workSec + walkSec);
  const remainderSec = Math.max(0, safeTotal - warmSec - coolSec - actualCoreSec);
  // Batasi total waktu WU+CD tetap <= 30% anggaran.
  const maxCombinedWc = Math.floor((safeTotal * MAX_WARM_COOL_TOTAL_SHARE) / 60) * 60;
  let finalWarmSec = warmSec;
  let finalCoolSec = coolSec;
  if (remainderSec >= 60 && finalWarmSec + finalCoolSec + 60 <= maxCombinedWc) {
    const addTotal = Math.min(Math.floor(remainderSec / 60) * 60, maxCombinedWc - (finalWarmSec + finalCoolSec));
    const addWarm = Math.floor(addTotal / 120) * 60;
    const addCool = addTotal - addWarm;
    finalWarmSec += addWarm;
    finalCoolSec += addCool;
  }

  const blocks: WorkoutBlock[] = [];
  if (finalWarmSec > 0) {
    blocks.push({
      id: `${input.prefix}-w`,
      type: 'step',
      kind: 'warmup',
      durationType: 'time',
      durationValue: finalWarmSec,
      targetType: 'custom_hr',
      hrRange: input.hrZones.z1Range,
      note: 'Pemanasan jalan santai & mobilitas berdiri',
    });
  }
  blocks.push({
    id: `${input.prefix}-rw`,
    type: 'repeat',
    count: nextCount,
    steps: [
      {
        id: `${input.prefix}-run`,
        type: 'step',
        kind: 'run',
        durationType: 'time',
        durationValue: workSec,
        targetType: 'custom_hr',
        hrRange: input.targetHr,
        ...(input.easyPace ? { paceRange: input.easyPace } : {}),
        note: input.severeRecovery
          ? 'Shuffle jog sangat pelan (pemulihan)'
          : 'Jog santai terkontrol sesuai zona HR',
      },
      {
        id: `${input.prefix}-walk`,
        type: 'step',
        kind: 'recover',
        durationType: 'time',
        durationValue: walkSec,
        targetType: 'custom_hr',
        hrRange: input.hrZones.z1Range,
        note: 'Jalan aktif sampai napas & HR turun stabil',
      },
    ],
  });
  if (finalCoolSec > 0) {
    blocks.push({
      id: `${input.prefix}-c`,
      type: 'step',
      kind: 'cooldown',
      durationType: 'time',
      durationValue: finalCoolSec,
      targetType: 'custom_hr',
      hrRange: input.hrZones.z1Range,
      note: 'Pendinginan jalan santai & peregangan betis ringan',
    });
  }

  return { blocks, nextCount, workSec, walkSec };
}

const HARD_SESSION_PATTERNS = new Set<PlanSessionPattern>([
  'vo2max',
  'tempo',
  'race_pace',
  'checkpoint_tt',
  'dress_rehearsal',
]);

const STALE_NOTE_LINE_RE =
  /stride|\bWU\s*\d|\bCD\s*\d|\d+\s*[×x]\s*\d+|\bRPE\s*[6-9]\b|\b(vo2max|tempo|threshold|interval|race\s*pace|billat)\b|napas cepat|\brep\s*1\b|hidrasi|penyesuaian ringan/i;

function isHardPatternOrKind(session: PlanSession): boolean {
  return (
    session.kind === 'speed' ||
    (session.sessionPattern != null && HARD_SESSION_PATTERNS.has(session.sessionPattern))
  );
}

function deriveEasyPaceRange(session: PlanSession): [number, number] | null {
  if (session.sessionPattern === 'strides') return null;
  if (
    !session.pace ||
    !Number.isFinite(session.pace[0]) ||
    !Number.isFinite(session.pace[1]) ||
    session.pace[0] <= 0 ||
    session.pace[1] <= 0
  ) {
    return null;
  }
  const lo = Math.min(session.pace[0], session.pace[1]);
  const hi = Math.max(session.pace[0], session.pace[1]);
  if (!isHardPatternOrKind(session) && session.sessionPattern !== 'race') {
    return [Math.round(lo), Math.round(hi)];
  }
  let multLo = 1.18;
  let multHi = 1.28;
  if (session.sessionPattern === 'vo2max') {
    multLo = 1.31;
    multHi = 1.38;
  } else if (session.sessionPattern === 'tempo') {
    multLo = 1.12;
    multHi = 1.22;
  }
  const nextLo = Math.max(Math.round(lo * multLo), Math.round(hi * 1.05));
  const nextHi = Math.max(nextLo + 20, Math.round(hi * multHi));
  return [nextLo, nextHi];
}

function getFallbackPaceSecPerKm(
  session: PlanSession,
  easyPace: [number, number] | null,
): number {
  if (easyPace) return Math.round((easyPace[0] + easyPace[1]) / 2);
  const origDur = session.adjDurationMin ?? session.durationMin;
  if (
    origDur != null &&
    origDur > 0 &&
    session.distanceKm != null &&
    session.distanceKm > 0
  ) {
    const derived = Math.round((origDur * 60) / session.distanceKm);
    return Math.max(240, Math.min(900, isHardPatternOrKind(session) ? Math.round(derived * 1.15) : derived));
  }
  return 540;
}

function resolveEasyBaseCadence(session: PlanSession): number {
  if (
    !session.targetCadenceSpm ||
    !Number.isFinite(session.targetCadenceSpm[0]) ||
    !Number.isFinite(session.targetCadenceSpm[1]) ||
    session.targetCadenceSpm[0] <= 0 ||
    session.targetCadenceSpm[1] <= 0
  ) {
    return DEFAULT_BASE_CADENCE_SPM;
  }
  const mid = (session.targetCadenceSpm[0] + session.targetCadenceSpm[1]) / 2;
  let offset = 2;
  switch (session.sessionPattern) {
    case 'vo2max':
      offset = 9;
      break;
    case 'tempo':
      offset = 5.5;
      break;
    case 'race_pace':
    case 'dress_rehearsal':
      offset = 4;
      break;
    case 'checkpoint_tt':
      offset = 5;
      break;
    case 'strides':
    case 'easy_strides':
      offset = 16;
      break;
    case 'cadence':
      offset = 6;
      break;
    case 'race':
      offset = 7;
      break;
    default:
      offset = 2;
      break;
  }
  return Math.max(150, Math.min(185, Math.round(mid - offset)));
}

function buildEasyConversionBlocks(
  prefix: string,
  totalMinutes: number,
  z1HrRange: [number, number],
  mainHrRange: [number, number],
  easyPace: [number, number] | null,
  mainNote: string,
  preferSafeWarmupSec?: number,
): WorkoutBlock[] {
  const safeMin = Math.max(1, Math.round(totalMinutes));
  const targetTotalSec = safeMin * 60;
  const { warmSec, coreSec, coolSec } = computeAdaptiveWarmCoolBudget(targetTotalSec, {
    preferSafeWarmupSec,
  });
  const blocks: WorkoutBlock[] = [];
  if (warmSec > 0) {
    blocks.push({
      id: `${prefix}-w`,
      type: 'step',
      kind: 'warmup',
      durationType: 'time',
      durationValue: warmSec,
      targetType: 'custom_hr',
      hrRange: z1HrRange,
      note: 'Pemanasan jalan santai & mobilitas berdiri',
    });
  }
  blocks.push({
    id: `${prefix}-m`,
    type: 'step',
    kind: 'run',
    durationType: 'time',
    durationValue: coreSec,
    targetType: 'custom_hr',
    hrRange: mainHrRange,
    ...(easyPace ? { paceRange: easyPace } : {}),
    note: mainNote,
  });
  if (coolSec > 0) {
    blocks.push({
      id: `${prefix}-c`,
      type: 'step',
      kind: 'cooldown',
      durationType: 'time',
      durationValue: coolSec,
      targetType: 'custom_hr',
      hrRange: z1HrRange,
      note: 'Pendinginan jalan santai & peregangan betis ringan',
    });
  }
  return blocks;
}

function filterSafeEasyNoteLines(note: string | undefined): string[] {
  if (!note) return [];
  return note
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => Boolean(line) && !STALE_NOTE_LINE_RE.test(line));
}

function stripGuidanceFields(target: PlanSession, clearAll: boolean): void {
  delete target.adjDurationMin;
  delete target.ignoreHr;
  if (clearAll) {
    delete target.sessionPattern;
    delete target.targetCadenceSpm;
    delete target.targetRpe;
    delete target.primaryMetric;
    delete target.formCues;
    delete target.executionTips;
    delete target.pace;
  }
}

/**
 * Bangun varian sesi target dari `originalSnapshot` tanpa penumpukan pemotongan:
 * - `'normal'`: pulih ke `originalSnapshot` bersih
 * - `'light'`: hitung `targetTotal` lebih dulu, buang sub-blok opsional terlarang (strides),
 *   lalu bentuk `steps` DI DALAM anggaran `targetTotal` sehingga `sum(steps.duration) === totalDuration`
 *   dan `Rest <= Ringan <= Normal` selalu terpenuhi.
 *   - Sesi kualitas (Interval / Tempo / Threshold / Race Pace / TT) diturunkan ke Easy/Pemulihan.
 *   - Sesi lari-jalan (Walk-Run) memangkas repetisi bulat di dalam blok inti tanpa merusak struktur lari-jalan.
 *   - Sesi sangat pendek (`targetTotal < MIN_RUNNING_SESSION_MIN`) dialihkan ke Jalan Santai Z1 / saran Rest.
 * - `'rest'`: `kind: 'rest'`, `durationMin: 0`, `distanceKm: 0`, `structuredSteps: []`.
 */
export function buildSessionVariant(input: {
  original: PlanSession;
  mode: SleepAdaptationMode;
  hrZones: AdaptationHrZones;
  severeRecovery?: boolean;
  maxDurationMin?: number;
  paceOverride?: [number, number];
  forceContinuousRecovery?: boolean;
}): PlanSession {
  const cleanOrig = structuredClone(input.original);
  delete cleanOrig.sleepAdaptation;

  if (input.mode === 'normal') {
    return cleanOrig;
  }

  if (input.mode === 'rest') {
    const origSummary =
      cleanOrig.kind !== 'rest' && (cleanOrig.durationMin || cleanOrig.distanceKm)
        ? ` (menggantikan ${cleanOrig.name}${cleanOrig.durationMin ? ` ${Math.round(cleanOrig.durationMin)} mnt` : ''})`
        : '';
    const restSteps = [
      'Tidur & Hidrasi: Cukupi air putih/elektrolit dan kejar tidur ≥7 jam malam ini untuk pemulihan sistem saraf & otot.',
      'Peregangan & Mobilitas Kaki (5–10 mnt, aman shin-splints): Wall tibialis raises perlahan 2×12, peregangan betis ringan, dan mobilitas engkel/pinggul tanpa hentakan.',
      'Jalan Santai Opsional (10–15 mnt): Hanya bila tubuh terasa nyaman; tetap di Zona 1 santai (TRIMP = 0 untuk jadwal lari).',
    ];
    const restNote = [
      `Pemulihan: Istirahat penuh dari beban lari${origSummary}; tanpa hutang km (TRIMP = 0).`,
      'Hidrasi: Minum cukup air/elektrolit dan prioritaskan tidur ≥7 jam.',
      'Latihan Berdiri: Mobilitas kaki ramah shin-splints 5–10 menit (tanpa lompatan) atau jalan santai opsional 10–15 menit bila terasa segar.',
    ].join('\n');

    const restSession: PlanSession = {
      ...cleanOrig,
      kind: 'rest',
      zone: 'easy',
      name: 'Rest (Istirahat)',
      durationMin: 0,
      distanceKm: 0,
      steps: restSteps,
      structuredSteps: [],
      hr: null,
      note: restNote,
      ...(cleanOrig.kind !== 'rest' ? { convertedFrom: cleanOrig.kind } : {}),
    };
    stripGuidanceFields(restSession, true);
    return restSession;
  }

  // mode === 'light'
  const severeRecovery = Boolean(input.severeRecovery);
  const rawOrigDur = cleanOrig.adjDurationMin ?? cleanOrig.durationMin;
  const fallbackKind: Exclude<PlanSession['kind'], 'rest'> =
    cleanOrig.kind === 'rest' ? 'recovery' : cleanOrig.kind;
  const origDur =
    rawOrigDur != null && Number.isFinite(rawOrigDur) && rawOrigDur > 0
      ? rawOrigDur
      : PLANNED_FALLBACK_MINUTES[fallbackKind];
  const origKm = cleanOrig.distanceKm;
  const isHard = isHardPatternOrKind(cleanOrig);
  const isLong = !isHard && cleanOrig.kind === 'long';
  const walkRunRepeat = findWalkRunRepeatInfo(cleanOrig);
  const walkRunTextSpec = !walkRunRepeat && isWalkRunSession(cleanOrig) ? parseWalkRunTextSpec(cleanOrig) : null;
  const isWalkRun =
    !isHard &&
    !input.forceContinuousRecovery &&
    (walkRunRepeat != null || walkRunTextSpec != null);
  const origHasCadenceRepeat =
    cleanOrig.sessionPattern === 'cadence' &&
    Boolean(cleanOrig.structuredSteps?.some((b) => b.type === 'repeat'));

  const easyPace = input.paceOverride ?? deriveEasyPaceRange(cleanOrig);
  const fallbackPaceMid = input.paceOverride
    ? Math.round((input.paceOverride[0] + input.paceOverride[1]) / 2)
    : getFallbackPaceSecPerKm(cleanOrig, easyPace);
  const baseCadenceSpm = resolveEasyBaseCadence(cleanOrig);

  const mainRatio = isHard
    ? severeRecovery
      ? ADAPTATION_DURATION_RATIOS.hard.severe
      : ADAPTATION_DURATION_RATIOS.hard.moderate
    : isLong
      ? severeRecovery
        ? ADAPTATION_DURATION_RATIOS.long.severe
        : ADAPTATION_DURATION_RATIOS.long.moderate
      : severeRecovery
        ? ADAPTATION_DURATION_RATIOS.easy.severe
        : ADAPTATION_DURATION_RATIOS.easy.moderate;

  // 1. Hitung targetTotal lebih dulu (tidak pernah melebihi origDur saat ratio < 1).
  let targetDurMin = Math.max(1, Math.round(origDur * mainRatio));
  if (origDur >= 2 && targetDurMin > Math.floor(origDur)) {
    targetDurMin = Math.floor(origDur);
  }
  if (input.maxDurationMin != null && input.maxDurationMin > 0) {
    targetDurMin = Math.min(targetDurMin, Math.round(input.maxDurationMin));
  }
  if (cleanOrig.kind === 'rest') {
    targetDurMin = 0;
  }

  const isVeryShortWalkFallback = targetDurMin > 0 && targetDurMin < MIN_RUNNING_SESSION_MIN;

  const targetHr: [number, number] = isVeryShortWalkFallback || severeRecovery
    ? isHard && !isVeryShortWalkFallback && !input.forceContinuousRecovery
      ? input.hrZones.z1z2Range
      : input.hrZones.z1Range
    : isHard
      ? input.hrZones.z2Range
      : input.hrZones.z1z2Range;
  const shortZoneLabel = formatActualZoneShortLabel(targetHr, input.hrZones);
  const zoneLabel = formatLightZoneLabel(targetHr, input.hrZones);

  const origHasStrides =
    STRIDE_RE.test(cleanOrig.name) ||
    cleanOrig.steps.some((st) => STRIDE_RE.test(st)) ||
    Boolean(
      cleanOrig.structuredSteps?.some(
        (b) =>
          (b.type === 'step' && Boolean(b.note && STRIDE_RE.test(b.note))) ||
          (b.type === 'repeat' && isStridesRepeatBlock(b, cleanOrig.name)),
      ),
    );

  const origNonStrideStepNotes =
    isHard || isLong || isWalkRun || isVeryShortWalkFallback
      ? []
      : stripStridesFromSteps(cleanOrig.steps)
          .filter(
            (line) =>
              !/pemanasan|warmup|pendinginan|cooldown/i.test(line) &&
              !STALE_NOTE_LINE_RE.test(line),
          )
          .slice(0, 2);

  let nextKind = cleanOrig.kind;
  let nextName = stripStridesFromName(cleanOrig.name);
  let nextConvertedFrom = cleanOrig.convertedFrom;
  let nextBlocks: WorkoutBlock[];
  let removedStrides = origHasStrides;
  let repeatChange: { from: number; to: number | null } | null = null;
  let nextPattern: PlanSessionPattern;

  const targetTotalSec = targetDurMin * 60;

  if (cleanOrig.kind === 'rest') {
    nextPattern = 'recovery';
    nextBlocks = [];
  } else if (isVeryShortWalkFallback) {
    // 2a. Sesi sangat pendek (< MIN_RUNNING_SESSION_MIN) → Jalan Santai Z1 / rekomendasi Rest
    nextKind = 'recovery';
    if (cleanOrig.kind !== 'recovery') nextConvertedFrom = cleanOrig.kind;
    nextPattern = 'recovery';
    nextBlocks = buildWalkFallbackBlocks(
      `sleep-light-${cleanOrig.date}`,
      targetTotalSec,
      input.hrZones.z1Range,
      easyPace,
    );
    nextName = `Jalan Santai ${shortZoneLabel} · ${targetDurMin} mnt`;
  } else if (isHard) {
    // 2b. Sesi kualitas (Interval / Tempo / Threshold / Race Pace / TT) → downgrade penuh ke Easy / Pemulihan
    nextKind = 'recovery';
    nextConvertedFrom = cleanOrig.kind;
    nextPattern = severeRecovery ? 'recovery' : 'easy';
    const mainHint = severeRecovery
      ? `Pemulihan / Easy Run sangat ringan di ${zoneLabel} (pengganti sesi berat)`
      : `Easy Run terkontrol di ${zoneLabel} (tanpa interval/lonjakan intensitas)`;
    nextBlocks = buildEasyConversionBlocks(
      `sleep-light-${cleanOrig.date}`,
      targetDurMin,
      input.hrZones.z1Range,
      targetHr,
      easyPace,
      mainHint,
      QUALITY_SAFE_WARMUP_SEC,
    );
    const kindWord = severeRecovery ? 'Recovery' : 'Easy Run';
    nextName = `${kindWord} ${shortZoneLabel} · ${targetDurMin} mnt`;
  } else if (isWalkRun) {
    // 2c. Walk-Run (lari-jalan) → pangkas siklus repetisi bulat di dalam anggaran tanpa menghapus struktur lari-jalan
    nextPattern = severeRecovery || cleanOrig.sessionPattern === 'recovery' ? 'recovery' : 'easy';
    const origCount = walkRunRepeat?.count ?? walkRunTextSpec?.count ?? 4;
    const origWorkSec = walkRunRepeat?.workStep.durationValue ?? walkRunTextSpec?.workSec ?? 60;
    const origWalkSec = walkRunRepeat?.walkStep.durationValue ?? walkRunTextSpec?.walkSec ?? 120;
    const wr = buildWalkRunBlocksWithinBudget({
      prefix: `sleep-light-${cleanOrig.date}`,
      targetTotalSec,
      origCount,
      workSec: origWorkSec,
      walkSec: origWalkSec,
      hrZones: input.hrZones,
      targetHr,
      easyPace,
      severeRecovery,
    });
    nextBlocks = wr.blocks;
    if (wr.nextCount !== origCount) {
      repeatChange = { from: origCount, to: wr.nextCount };
    }
    const repRe = new RegExp(`\\b${origCount}\\s*[×x]`, 'i');
    if (repRe.test(nextName)) {
      nextName = nextName.replace(repRe, `${wr.nextCount}×`);
    }
    if (!/ringan|pemulihan/i.test(nextName)) {
      nextName = `${nextName} · ${shortZoneLabel}`;
    }
  } else {
    // 2d. Easy / Recovery / Easy+Strides / Cadence / Long Run (time-based budget ketat)
    nextPattern = isLong
      ? severeRecovery
        ? 'recovery'
        : 'long'
      : severeRecovery || cleanOrig.sessionPattern === 'recovery'
        ? 'recovery'
        : 'easy';
    if (origHasCadenceRepeat) {
      const cadRep = cleanOrig.structuredSteps?.find((b) => b.type === 'repeat');
      if (cadRep && cadRep.type === 'repeat') {
        repeatChange = { from: cadRep.count, to: null };
      }
    }
    const mainHint = isLong
      ? `Long Run dipendekkan proporsional di ${zoneLabel}`
      : severeRecovery
        ? `Jog ringan / jalan cepat ${zoneLabel}${origHasStrides ? ' tanpa strides' : ''}`
        : `Easy Run ringan ${zoneLabel}${origHasStrides ? ' tanpa strides' : ''}`;
    const mainNote =
      origNonStrideStepNotes.length > 0
        ? `${mainHint} · ${origNonStrideStepNotes[0]}`
        : mainHint;

    nextBlocks = buildEasyConversionBlocks(
      `sleep-light-${cleanOrig.date}`,
      targetDurMin,
      input.hrZones.z1Range,
      targetHr,
      easyPace,
      mainNote,
    );

    const origWasWalkRun = !isHard && (walkRunRepeat != null || walkRunTextSpec != null || isWalkRunSession(cleanOrig));
    if (isLong) {
      if (severeRecovery) {
        nextKind = 'recovery';
        nextConvertedFrom = cleanOrig.kind;
      }
      nextName = /ringan/i.test(nextName) ? nextName : `${nextName} Ringan ${shortZoneLabel}`;
    } else if (origWasWalkRun && input.forceContinuousRecovery) {
      nextName = `Recovery ${shortZoneLabel} · ${targetDurMin} mnt`;
    } else if (severeRecovery) {
      nextName = /ringan|pemulihan/i.test(nextName)
        ? nextName
        : `${nextName} · Pemulihan ${shortZoneLabel}`;
    } else if (!/ringan/i.test(nextName)) {
      nextName = `${nextName} Ringan`;
    }
  }

  // 3. Hitung ulang durasi & jarak final LANGSUNG dari array structuredSteps final yang sama.
  const exactTotalSec = sumBlocksDurationSec(nextBlocks, fallbackPaceMid);
  const blockSummary = summarizeWorkout(
    nextBlocks,
    input.hrZones.maxHr,
    input.hrZones.restHr,
    fallbackPaceMid,
  );
  const nextDurationMin =
    exactTotalSec > 0 ? Math.max(1, Math.round(exactTotalSec / 60)) : 0;
  let nextDistanceKm: number | null =
    nextBlocks.length === 0
      ? 0
      : blockSummary.distanceKm > 0
        ? blockSummary.distanceKm
        : origKm != null && origDur > 0
          ? Number(((origKm * nextDurationMin) / origDur).toFixed(1))
          : null;
  if (origKm != null && nextDistanceKm != null && nextDistanceKm > origKm) {
    nextDistanceKm = origKm;
  }

  const cutPct = computeActualCutPct(origDur, nextDurationMin);

  const regeneratedGuidance = buildPatternGuidance({
    pattern: nextPattern,
    baseCadenceSpm,
    durationMin: nextDurationMin,
    distanceKm: nextDistanceKm,
  });

  const stageLabelId = (kind: SingleStep['kind']): string => {
    if (kind === 'warmup') return 'Pemanasan';
    if (kind === 'cooldown') return 'Pendinginan';
    if (kind === 'recover') return 'Pemulihan';
    return 'Inti';
  };
  const formattedStageSteps = nextBlocks.map((b) => {
    if (b.type === 'step') {
      const noteText = b.note && !STALE_NOTE_LINE_RE.test(b.note) ? ` (${b.note})` : '';
      return `${stageLabelId(b.kind)}: ${formatDuration(b.durationType, b.durationValue)} · ${formatTarget(b, input.hrZones.maxHr, input.hrZones.restHr)}${noteText}`;
    }
    const inner = b.steps
      .map((sub) => {
        const subNote = sub.note && !STALE_NOTE_LINE_RE.test(sub.note) ? ` [${sub.note}]` : '';
        return `${stageLabelId(sub.kind)} ${formatDuration(sub.durationType, sub.durationValue)} (${formatTarget(sub, input.hrZones.maxHr, input.hrZones.restHr)})${subNote}`;
      })
      .join(' + ');
    return `Inti ${b.count}× [${inner}]`;
  });
  const cleanedSummarySteps = stripStridesFromSteps(formattedStageSteps);
  const extraNonStrideGuidance =
    cleanOrig.structuredSteps && cleanOrig.structuredSteps.length > 0
      ? []
      : origNonStrideStepNotes.filter(
          (line) => !cleanedSummarySteps.some((s) => s.toLowerCase().includes(line.toLowerCase())),
        );
  const combinedSteps = stripStridesFromSteps([
    ...cleanedSummarySteps,
    ...extraNonStrideGuidance,
  ]);

  // 4. Ringkasan perubahan dinamis dari hasil steps & faktor efektif aktual
  const diffParts: string[] = [];
  if (isVeryShortWalkFallback) {
    diffParts.push(`Di bawah ${MIN_RUNNING_SESSION_MIN} mnt → dialihkan ke Jalan Santai ${shortZoneLabel} atau pilih Rest`);
  } else if (isHard) {
    const targetKindLabel = severeRecovery ? `Recovery ${shortZoneLabel}` : `Easy Run ${shortZoneLabel}`;
    diffParts.push(`Dialihkan penuh ke ${targetKindLabel}`);
  }
  if (rawOrigDur != null && Math.round(rawOrigDur) !== Math.round(nextDurationMin)) {
    diffParts.push(
      `Durasi ${Math.round(rawOrigDur)} mnt → ${Math.round(nextDurationMin)} mnt${cutPct > 0 ? ` (-${cutPct}%)` : ''}`,
    );
  } else {
    diffParts.push(`Durasi ${Math.round(nextDurationMin)} mnt`);
  }
  if (origKm != null && nextDistanceKm != null && Math.abs(origKm - nextDistanceKm) >= 0.1) {
    diffParts.push(
      `${origKm.toFixed(1).replace('.', ',')} km → ${nextDistanceKm.toFixed(1).replace('.', ',')} km`,
    );
  } else if (nextDistanceKm != null) {
    diffParts.push(`${nextDistanceKm.toFixed(1).replace('.', ',')} km`);
  }
  if (!isHard && repeatChange) {
    diffParts.push(
      repeatChange.to != null
        ? `Inti ${repeatChange.from} rep → ${repeatChange.to} rep`
        : `Inti ${repeatChange.from} rep → Easy kontinu`,
    );
  }
  if (removedStrides) {
    diffParts.push('Strides dihilangkan');
  }
  diffParts.push(`HR dijaga di ${zoneLabel}`);

  const changeComparison = `Catatan: Penyesuaian Ringan — ${diffParts.join(' · ')}.`;
  const safeExtraNotes = isHard || isLong || isVeryShortWalkFallback ? [] : filterSafeEasyNoteLines(cleanOrig.note);
  const finalNote =
    safeExtraNotes.length > 0
      ? [changeComparison, ...safeExtraNotes].join('\n')
      : changeComparison;

  const out: PlanSession = {
    ...cleanOrig,
    kind: nextKind,
    zone: 'easy',
    name: nextName,
    durationMin: nextDurationMin,
    distanceKm: nextDistanceKm,
    hr: targetHr,
    ...regeneratedGuidance,
    structuredSteps: nextBlocks,
    steps:
      combinedSteps.length > 0
        ? combinedSteps
        : [`${nextDurationMin} menit lari ringan (${targetHr[0]}–${targetHr[1]} bpm)`],
    note: finalNote,
    ...(nextConvertedFrom ? { convertedFrom: nextConvertedFrom } : {}),
  };
  if (easyPace) {
    out.pace = easyPace;
  } else {
    delete out.pace;
  }
  stripGuidanceFields(out, false);
  return out;
}

/**
 * Matriks keputusan 3-mode (Normal / Ringan / Rest) berdasarkan:
 * tidur (`adequate`/`low`/`short`), jenis sesi, `sleepDebtActive`, dan Dual-Guard ACWR.
 */
export function decideSleepAdaptationMode(input: {
  sleepStatus: SleepStatus | CanonicalSleepStatus;
  targetSession: PlanSession;
  sleepDebt: SleepDebtStatus;
  dualGuard: DualGuardAcwrResult;
}): SleepModeDecision {
  const { sleepStatus, targetSession, sleepDebt, dualGuard } = input;

  if (targetSession.kind === 'race') {
    const needsWarn = (sleepStatus !== 'adequate' && sleepStatus !== 'unknown') || dualGuard.isRealOverload;
    return {
      mode: 'normal',
      allowSwap: false,
      severeRecovery: false,
      raceWarningOnly: needsWarn,
      reason: needsWarn
        ? 'Hari Lomba tetap dijaga. Utamakan tidur, hidrasi, dan mulai konservatif.'
        : 'Hari Lomba siap dijalankan sesuai rencana.',
    };
  }

  const isKeySession = targetSession.kind === 'speed' || targetSession.kind === 'long';

  if (dualGuard.isRealOverload) {
    const peak = dualGuard.peakAcwr ?? 0;
    const acwrTxt =
      dualGuard.peakAcwr != null ? dualGuard.peakAcwr.toFixed(2).replace('.', ',') : '> 1,50';
    // Eskalasi bertahap: bila ACWR masih <= 1,60, tidur cukup/belum diisi, atau sesi bukan intensitas tinggi -> sarankan Ringan (light) lebih dulu
    if (peak <= 1.6 || sleepStatus === 'adequate' || sleepStatus === 'unknown' || !isKeySession) {
      if (!(sleepStatus === 'short' && isKeySession)) {
        return {
          mode: 'light',
          allowSwap: false,
          severeRecovery: peak > 1.6 || sleepStatus === 'short',
          reason: `Proyeksi ACWR ${acwrTxt} perlu pengendalian beban; diringankan ke Z1–Z2 agar kebugaran terjaga tanpa memaksa Rest.`,
        };
      }
    } else {
      return {
        mode: 'rest',
        allowSwap: false,
        severeRecovery: true,
        reason: `Proyeksi ACWR mencapai ${acwrTxt} (>1,60) dengan tidur kurang/pendek pada sesi kunci; istirahat penuh mencegah overload.`,
      };
    }
  }

  if (sleepStatus === 'unknown') {
    return {
      mode: 'normal',
      allowSwap: false,
      severeRecovery: false,
      reason: dualGuard.cautionLowBaseline
        ? 'Beban dasar kronis masih rendah (<30 TRIMP); lonjakan ACWR dipantau tanpa memangkas sesi.'
        : 'Data tidur belum diisi; jadwal dipertahankan tanpa mengasumsikan tidur cukup.',
    };
  }

  if (sleepStatus === 'adequate') {
    return {
      mode: 'normal',
      allowSwap: false,
      severeRecovery: false,
      reason: dualGuard.cautionLowBaseline
        ? 'Beban dasar kronis masih rendah (<30 TRIMP); lonjakan ACWR dipantau tanpa memangkas sesi.'
        : 'Tidur cukup (≥6,5 jam); pertahankan rencana sesi asli.',
    };
  }

  if (sleepStatus === 'low') {
    if (isKeySession) {
      const cutPct = Math.round(
        (1 -
          (targetSession.kind === 'long'
            ? ADAPTATION_DURATION_RATIOS.long.moderate
            : ADAPTATION_DURATION_RATIOS.hard.moderate)) *
          100,
      );
      return {
        mode: 'light',
        allowSwap: false,
        severeRecovery: sleepDebt.sleepDebtActive,
        reason: sleepDebt.sleepDebtActive
          ? 'Tidur 5–6 jam dengan utang tidur 3 hari aktif: sesi kunci diturunkan ke pemulihan ringan.'
          : `Tidur 5–6 jam: sesi kunci diringankan (target sekitar -${cutPct}%) tanpa beban intensitas tinggi.`,
      };
    }
    const easyCutPct = Math.round((1 - ADAPTATION_DURATION_RATIOS.easy.moderate) * 100);
    return {
      mode: 'light',
      allowSwap: false,
      severeRecovery: sleepDebt.sleepDebtActive,
      reason: sleepDebt.sleepDebtActive
        ? 'Utang tidur ≥2 hari (3 hari terakhir): Easy Run dipangkas ringan ke zona pemulihan.'
        : `Tidur 5–6 jam: Easy Run diringankan (target sekitar -${easyCutPct}%) tanpa strides.`,
    };
  }

  // sleepStatus === 'short' (<5 jam)
  let desiredMode: SleepAdaptationMode;
  let allowSwap = false;
  let severeRecovery = true;
  let reason: string;

  if (isKeySession) {
    desiredMode = 'rest';
    allowSwap = true;
    reason =
      'Tidur pendek (<5 jam) pada hari sesi kunci: istirahat hari ini dan cek slot aman +1..+3 hari.';
  } else if (sleepDebt.sleepDebtActive) {
    desiredMode = 'rest';
    allowSwap = false;
    reason =
      'Tidur pendek + utang tidur beruntun: sesi ringan dibebaskan ke Rest tanpa hutang km.';
  } else {
    desiredMode = 'light';
    allowSwap = false;
    reason = `Tidur pendek (<5 jam): sesi diringankan ke Pemulihan Z1 (jalan santai/Rest bila < ${MIN_RUNNING_SESSION_MIN} mnt).`;
  }

  if (dualGuard.cautionLowBaseline && desiredMode === 'rest') {
    return {
      mode: 'light',
      allowSwap: false,
      severeRecovery: true,
      reason:
        'Tidur pendek & beban dasar kronis masih rendah (<30 TRIMP): diturunkan ke Pemulihan Ringan Z1 (tidak memaksa Rest).',
    };
  }

  return {
    mode: desiredMode,
    allowSwap,
    severeRecovery,
    reason,
  };
}

type SleepAdaptationBaseMeta = Omit<SleepAdaptationMeta, 'previousAdaptation'>;

function isPureSwapPartnerMeta(
  s: Pick<PlanSession, 'date' | 'sleepAdaptation'>,
): boolean {
  const sa = s.sleepAdaptation;
  return Boolean(
    sa &&
      sa.mode === 'normal' &&
      sa.swappedWithDate &&
      s.date !== sa.appliedForDate,
  );
}

function stripPreviousAdaptation(meta: SleepAdaptationMeta): SleepAdaptationBaseMeta {
  const { previousAdaptation: _nested, ...rest } = structuredClone(meta);
  return rest;
}

function getCanonicalOriginal(s: PlanSession): PlanSession {
  if (!s.sleepAdaptation?.originalSnapshot || isPureSwapPartnerMeta(s)) {
    const copy = structuredClone(s);
    delete copy.sleepAdaptation;
    return copy;
  }
  const snap = structuredClone(s.sleepAdaptation.originalSnapshot);
  delete snap.sleepAdaptation;
  return snap;
}

/**
 * Cari slot swap aman untuk sesi kunci (`speed` / `long`) dalam jendela [targetDate + 1 .. targetDate + 3].
 * Syarat ketat:
 * 1. Tidak menyentuh/melewati hari lomba (`slotDn < raceDn` dan hard-stop `raceDn - slotDn > 4`).
 * 2. Slot tujuan tidak protected (`completed`, workout-linked, `manualLocked`, `race`) dan bertipe `recovery`/`rest`/kosong.
 * 3. Jarak minimal 2 hari kalender (48 jam) dari sesi `speed`/`long`/`race` lain yang aktif.
 * 4. Proyeksi EWMA ACWR 7 hari pasca-swap tidak memicu `isRealOverload`.
 * 5. Tidak menumpuk 2 sesi dalam 1 hari.
 */
export function findKeySessionSwapSlot(input: {
  targetSession: PlanSession;
  allSessions: ReadonlyArray<PlanSession>;
  workouts: ReadonlyArray<Workout>;
  profile: UserProfile;
  doneMap?: Readonly<Record<string, true>>;
  todayIso: IsoDate;
  raceIso?: IsoDate | null;
  hrZones: AdaptationHrZones;
  easyPaceSecPerKm?: number;
  now?: number;
}): KeySessionSwapSlotResult | null {
  const { targetSession, allSessions, workouts, profile, doneMap, todayIso, raceIso, hrZones } = input;
  if (targetSession.kind !== 'speed' && targetSession.kind !== 'long') return null;

  const now = input.now ?? Date.now();
  const raceDn = raceIso && isValidIso(raceIso) ? dayNum(raceIso) : null;
  const cleanOriginalKey = getCanonicalOriginal(targetSession);
  const restOnOriginalDate = buildSessionVariant({
    original: cleanOriginalKey,
    mode: 'rest',
    hrZones,
  });

  const workload = calcWorkloadMetricsV2(workouts, profile, now);

  for (let offset = 1; offset <= 3; offset++) {
    const candidateDate = addDays(targetSession.date, offset);
    const candidateDn = dayNum(candidateDate);

    // Hard stop: tidak pada/setelah hari lomba & tidak pada <= H-4 sebelum lomba
    if (raceDn != null && (candidateDn >= raceDn || raceDn - candidateDn <= 4)) {
      continue;
    }

    const onCandidateDate = allSessions.filter((s) => s.date === candidateDate);
    if (onCandidateDate.length > 1) continue;

    const partner = onCandidateDate[0] ?? null;
    if (partner) {
      if (isSessionProtectedFromSleepAdaptation(partner, workouts, doneMap)) continue;
      if (partner.kind !== 'recovery' && partner.kind !== 'rest') continue;
    }

    // Jarak >= 48 jam (>= 2 hari kalender) dari sesi speed/long/race lainnya
    const tooCloseToHard = allSessions.some((other) => {
      if (other.id === targetSession.id) return false;
      if (partner && other.id === partner.id) return false;
      if (other.status === 'skipped_safe') return false;
      if (other.kind !== 'speed' && other.kind !== 'long' && other.kind !== 'race') return false;
      return Math.abs(dayNum(other.date) - candidateDn) < 2;
    });
    if (tooCloseToHard) continue;

    const movedKeySession: PlanSession = {
      ...cleanOriginalKey,
      date: candidateDate,
    };

    const simulatedSessions = allSessions
      .filter((s) => s.id !== targetSession.id && (!partner || s.id !== partner.id))
      .concat([restOnOriginalDate, movedKeySession]);

    const proj = projectEwmaAcwr7Days({
      workloadV2: workload,
      sessions: simulatedSessions,
      workouts,
      profile,
      todayIso,
      targetDate: candidateDate,
      easyPaceSecPerKm: input.easyPaceSecPerKm,
      now,
    });
    const rampPct = computeWeeklyPlannedRampPct({
      workouts,
      sessions: simulatedSessions,
      profile,
      todayIso,
      easyPaceSecPerKm: input.easyPaceSecPerKm,
      now,
    });
    const dg = evaluateDualGuardAcwr({
      peakAcwr: proj?.nearTermPeakAcwr ?? proj?.projectedTargetAcwr ?? workload.ewmaAcwr,
      ewmaChronic: workload.ewmaChronic,
      weeklyRampPct: rampPct,
    });

    if (dg.isRealOverload) continue;

    return {
      targetDate: candidateDate,
      partner,
      simulatedSessions,
    };
  }

  return null;
}

function emptySwapSnapshot(date: IsoDate, id: string): PlanSession {
  return {
    id,
    weekNo: 1,
    phase: 'build',
    kind: 'rest',
    name: 'Istirahat',
    steps: [],
    structuredSteps: [],
    date,
    baseDate: date,
    distanceKm: 0,
    durationMin: 0,
    zone: 'easy',
    hr: null,
  };
}

function isSessionBlockedFromRevert(
  s: PlanSession,
  workouts: ReadonlyArray<Workout>,
  doneMap?: Readonly<Record<string, true>>,
): boolean {
  if (isSessionContentLocked(s)) return true;
  if (isSessionCompletedOrSkipped(s, doneMap, s.id)) return true;
  return workouts.some(
    (w) =>
      !w.isUnscheduled &&
      (w.linkedScheduleId === s.id ||
        (w.workoutType !== 'walk' && isoFromLocal(w.date) === s.date)),
  );
}

/**
 * Mengembalikan daftar sesi teradaptasi primer yang dapat diurungkan untuk `todayIso`.
 * Dipakai bersama oleh tombol `Urungkan` di Beranda dan logika undo agar selalu sinkron.
 */
export function findRevertibleAdaptations(
  state: ScheduleState,
  todayIso: IsoDate,
  workouts: ReadonlyArray<Workout> = [],
  opts?: {
    targetDate?: IsoDate | null;
    includeLegacyFutureFallback?: boolean;
  },
): PlanSession[] {
  const customSessions = state.customSessions ?? [];
  const done = state.done;
  const includeLegacy = opts?.includeLegacyFutureFallback ?? true;
  const todayDn = dayNum(todayIso);

  const candidates = customSessions.filter(
    (s) =>
      Boolean(s.sleepAdaptation) &&
      !isPureSwapPartnerMeta(s) &&
      !isSessionBlockedFromRevert(s, workouts, done),
  );

  const direct = candidates.filter((s) => {
    const meta = s.sleepAdaptation!;
    if (meta.appliedOnDate === todayIso || meta.appliedForDate === todayIso) {
      return true;
    }
    if (
      opts?.targetDate &&
      meta.appliedForDate === opts.targetDate &&
      s.date === opts.targetDate
    ) {
      return true;
    }
    return false;
  });

  const hasOwnedToday = customSessions.some(
    (s) =>
      Boolean(s.sleepAdaptation) &&
      !isPureSwapPartnerMeta(s) &&
      s.sleepAdaptation!.appliedOnDate === todayIso,
  );

  if (!includeLegacy || hasOwnedToday) {
    return direct;
  }

  const legacyFuture = candidates.filter(
    (s) => !s.sleepAdaptation!.appliedOnDate && dayNum(s.date) >= todayDn,
  );
  const seen = new Set(direct.map((s) => s.id));
  const merged = [...direct];
  for (const s of legacyFuture) {
    if (!seen.has(s.id)) {
      seen.add(s.id);
      merged.push(s);
    }
  }
  return merged;
}

function applySinglePrimaryRevert(
  ctx: {
    nextCustom: PlanSession[];
    deletedSet: Set<string>;
    done: Record<string, true>;
    sessionMeta: Record<string, ScheduleSessionMeta>;
    overrides: Record<string, IsoDate>;
    sleepBaselines?: Record<IsoDate, SleepBaselineSnapshot>;
  },
  primary: PlanSession,
  workouts: ReadonlyArray<Workout>,
): PlanSession | null {
  const currentPrimary = ctx.nextCustom.find((s) => s.id === primary.id);
  if (!currentPrimary?.sleepAdaptation) return null;
  if (isSessionBlockedFromRevert(currentPrimary, workouts, ctx.done)) return null;

  const meta = currentPrimary.sleepAdaptation;
  const origPrimary = structuredClone(meta.originalSnapshot);
  if (meta.previousAdaptation) {
    origPrimary.sleepAdaptation = structuredClone(meta.previousAdaptation);
  } else {
    delete origPrimary.sleepAdaptation;
  }

  // Kembalikan partner swap terlebih dahulu jika tautannya valid & belum selesai/terkunci manual
  if (meta.swappedSessionId) {
    const partner = ctx.nextCustom.find((s) => s.id === meta.swappedSessionId);
    if (
      partner &&
      !isSessionBlockedFromRevert(partner, workouts, ctx.done) &&
      partner.sleepAdaptation &&
      partner.sleepAdaptation.mode === 'normal' &&
      partner.sleepAdaptation.swappedWithDate === currentPrimary.date
    ) {
      const partnerOrig = structuredClone(partner.sleepAdaptation.originalSnapshot);
      if (partner.sleepAdaptation.previousAdaptation) {
        partnerOrig.sleepAdaptation = structuredClone(
          partner.sleepAdaptation.previousAdaptation,
        );
      } else {
        delete partnerOrig.sleepAdaptation;
      }

      if (partnerOrig.id.startsWith('__empty-swap-')) {
        ctx.nextCustom = ctx.nextCustom.filter((s) => s.id !== partner.id);
        delete ctx.overrides[partner.id];
        delete ctx.sessionMeta[partner.id];
        delete ctx.done[partner.id];
      } else if (partner.id !== partnerOrig.id) {
        ctx.nextCustom = ctx.nextCustom.filter((s) => s.id !== partner.id);
        ctx.deletedSet.delete(partnerOrig.id);
        delete ctx.overrides[partner.id];
        delete ctx.sessionMeta[partner.id];
      } else {
        ctx.nextCustom = ctx.nextCustom.map((s) =>
          s.id === partner.id ? partnerOrig : s,
        );
        if (ctx.sessionMeta[partner.id]) {
          const { sleepAdaptation: _sa, ...restM } = ctx.sessionMeta[partner.id];
          if (Object.keys(restM).length > 0) ctx.sessionMeta[partner.id] = restM;
          else delete ctx.sessionMeta[partner.id];
        }
      }
    }
  }

  // Kembalikan sesi primer
  const wasCheckedRest = currentPrimary.kind === 'rest' && origPrimary.kind !== 'rest';
  if (currentPrimary.id !== origPrimary.id) {
    ctx.nextCustom = ctx.nextCustom.filter((s) => s.id !== currentPrimary.id);
    ctx.deletedSet.delete(origPrimary.id);
    if (ctx.done[currentPrimary.id]) {
      if (!wasCheckedRest) {
        ctx.done[origPrimary.id] = true;
      }
      delete ctx.done[currentPrimary.id];
    }
    delete ctx.overrides[currentPrimary.id];
    delete ctx.sessionMeta[currentPrimary.id];
  } else {
    if (wasCheckedRest) {
      delete ctx.done[currentPrimary.id];
    }
    ctx.nextCustom = ctx.nextCustom.map((s) =>
      s.id === currentPrimary.id ? origPrimary : s,
    );
    if (ctx.sessionMeta[currentPrimary.id]) {
      if (meta.previousAdaptation) {
        ctx.sessionMeta[currentPrimary.id] = {
          ...ctx.sessionMeta[currentPrimary.id],
          sleepAdaptation: structuredClone(meta.previousAdaptation),
        };
      } else {
        const { sleepAdaptation: _sa, ...restM } = ctx.sessionMeta[currentPrimary.id];
        if (Object.keys(restM).length > 0) ctx.sessionMeta[currentPrimary.id] = restM;
        else delete ctx.sessionMeta[currentPrimary.id];
      }
    }
  }

  if (ctx.sleepBaselines) {
    delete ctx.sleepBaselines[currentPrimary.date];
    delete ctx.sleepBaselines[meta.appliedForDate];
  }

  return origPrimary;
}

export function revertAdaptationsForDate(
  state: ScheduleState,
  todayIso: IsoDate,
  workouts: ReadonlyArray<Workout> = [],
  opts?: {
    targetDate?: IsoDate | null;
    includeLegacyFutureFallback?: boolean;
  },
): { state: ScheduleState; restoredSession: PlanSession | null; revertedAny: boolean } {
  const primariesToRevert = findRevertibleAdaptations(state, todayIso, workouts, opts);
  const ctx = {
    nextCustom: [...(state.customSessions ?? [])],
    deletedSet: new Set(state.deletedIds ?? []),
    done: { ...state.done },
    sessionMeta: { ...(state.sessionMeta ?? {}) },
    overrides: { ...state.overrides },
    sleepBaselines: state.sleepBaselines ? { ...state.sleepBaselines } : undefined,
  };

  let restoredSession: PlanSession | null = null;
  let revertedAny = false;

  for (const primary of primariesToRevert) {
    const restored = applySinglePrimaryRevert(ctx, primary, workouts);
    if (restored) {
      revertedAny = true;
      if (
        !restoredSession ||
        (opts?.targetDate && restored.date === opts.targetDate) ||
        restored.date === todayIso
      ) {
        restoredSession = restored;
      }
    }
  }

  if (ctx.sleepBaselines) {
    if (ctx.sleepBaselines[todayIso]) {
      delete ctx.sleepBaselines[todayIso];
    }
    if (opts?.targetDate && ctx.sleepBaselines[opts.targetDate]) {
      delete ctx.sleepBaselines[opts.targetDate];
    }
  }

  if (!revertedAny) {
    const sbChanged =
      Boolean(state.sleepBaselines) &&
      Object.keys(ctx.sleepBaselines ?? {}).length !==
        Object.keys(state.sleepBaselines ?? {}).length;
    if (sbChanged) {
      const { sleepBaselines: _old, ...rest } = state;
      return {
        state: {
          ...rest,
          ...(ctx.sleepBaselines && Object.keys(ctx.sleepBaselines).length > 0
            ? { sleepBaselines: ctx.sleepBaselines }
            : {}),
        },
        restoredSession: null,
        revertedAny: false,
      };
    }
    return { state, restoredSession: null, revertedAny: false };
  }

  ctx.nextCustom.sort((a, b) => dayNum(a.date) - dayNum(b.date));
  const {
    customSessions: _oldCs,
    deletedIds: _oldDel,
    sessionMeta: _oldMeta,
    sleepBaselines: _oldSb,
    ...rest
  } = state;
  const deletedIds = [...ctx.deletedSet];

  return {
    state: {
      ...rest,
      initialized: true,
      done: ctx.done,
      overrides: ctx.overrides,
      ...(ctx.nextCustom.length > 0 ? { customSessions: ctx.nextCustom } : {}),
      ...(deletedIds.length > 0 ? { deletedIds } : {}),
      ...(Object.keys(ctx.sessionMeta).length > 0
        ? { sessionMeta: ctx.sessionMeta }
        : {}),
      ...(ctx.sleepBaselines && Object.keys(ctx.sleepBaselines).length > 0
        ? { sleepBaselines: ctx.sleepBaselines }
        : {}),
    },
    restoredSession,
    revertedAny: true,
  };
}

/**
 * Memulihkan satu sesi teradaptasi tidur pada `dateIso` (beserta partner swap jika masih tertaut aman).
 */
export function revertSingleSessionSleepAdaptation(
  state: ScheduleState,
  dateIso: IsoDate,
  workouts: ReadonlyArray<Workout> = [],
): { state: ScheduleState; changed: boolean; restoredSession: PlanSession | null } {
  const customSessions = state.customSessions ?? [];
  const candidates = customSessions.filter(
    (s) => s.date === dateIso && Boolean(s.sleepAdaptation),
  );
  const target =
    candidates.find((s) => !isPureSwapPartnerMeta(s)) ?? candidates[0] ?? null;

  if (!target) {
    if (state.sleepBaselines?.[dateIso]) {
      const cleanedSb = { ...state.sleepBaselines };
      delete cleanedSb[dateIso];
      const { sleepBaselines: _old, ...rest } = state;
      return {
        state: {
          ...rest,
          ...(Object.keys(cleanedSb).length > 0 ? { sleepBaselines: cleanedSb } : {}),
        },
        changed: true,
        restoredSession: null,
      };
    }
    return { state, changed: false, restoredSession: null };
  }

  if (isSessionBlockedFromRevert(target, workouts, state.done)) {
    return { state, changed: false, restoredSession: null };
  }

  const ctx = {
    nextCustom: [...customSessions],
    deletedSet: new Set(state.deletedIds ?? []),
    done: { ...state.done },
    sessionMeta: { ...(state.sessionMeta ?? {}) },
    overrides: { ...state.overrides },
    sleepBaselines: state.sleepBaselines ? { ...state.sleepBaselines } : undefined,
  };

  let restoredSession: PlanSession | null = null;

  if (isPureSwapPartnerMeta(target)) {
    const linkedPrimary = target.sleepAdaptation?.swappedSessionId
      ? ctx.nextCustom.find(
          (s) =>
            s.id === target.sleepAdaptation!.swappedSessionId &&
            Boolean(s.sleepAdaptation) &&
            s.sleepAdaptation!.swappedSessionId === target.id &&
            !isSessionBlockedFromRevert(s, workouts, ctx.done),
        )
      : undefined;

    if (linkedPrimary) {
      restoredSession = applySinglePrimaryRevert(ctx, linkedPrimary, workouts);
    } else {
      const origPartner = structuredClone(target.sleepAdaptation!.originalSnapshot);
      delete origPartner.sleepAdaptation;
      if (origPartner.id.startsWith('__empty-swap-')) {
        ctx.nextCustom = ctx.nextCustom.filter((s) => s.id !== target.id);
        delete ctx.overrides[target.id];
        delete ctx.sessionMeta[target.id];
        delete ctx.done[target.id];
      } else if (target.id !== origPartner.id) {
        ctx.nextCustom = ctx.nextCustom.filter((s) => s.id !== target.id);
        ctx.deletedSet.delete(origPartner.id);
        delete ctx.overrides[target.id];
        delete ctx.sessionMeta[target.id];
      } else {
        ctx.nextCustom = ctx.nextCustom.map((s) =>
          s.id === target.id ? origPartner : s,
        );
        if (ctx.sessionMeta[target.id]) {
          const { sleepAdaptation: _sa, ...restM } = ctx.sessionMeta[target.id];
          if (Object.keys(restM).length > 0) ctx.sessionMeta[target.id] = restM;
          else delete ctx.sessionMeta[target.id];
        }
      }
      restoredSession = origPartner;
    }
  } else {
    restoredSession = applySinglePrimaryRevert(ctx, target, workouts);
  }

  if (!restoredSession) {
    return { state, changed: false, restoredSession: null };
  }

  ctx.nextCustom.sort((a, b) => dayNum(a.date) - dayNum(b.date));
  const {
    customSessions: _oldCs,
    deletedIds: _oldDel,
    sessionMeta: _oldMeta,
    sleepBaselines: _oldSb,
    ...rest
  } = state;
  const deletedIds = [...ctx.deletedSet];

  return {
    state: {
      ...rest,
      initialized: true,
      done: ctx.done,
      overrides: ctx.overrides,
      ...(ctx.nextCustom.length > 0 ? { customSessions: ctx.nextCustom } : {}),
      ...(deletedIds.length > 0 ? { deletedIds } : {}),
      ...(Object.keys(ctx.sessionMeta).length > 0
        ? { sessionMeta: ctx.sessionMeta }
        : {}),
      ...(ctx.sleepBaselines && Object.keys(ctx.sleepBaselines).length > 0
        ? { sleepBaselines: ctx.sleepBaselines }
        : {}),
    },
    changed: true,
    restoredSession,
  };
}

function buildBaselineItemsForEval(
  resolvedItems: ReadonlyArray<PlanSession>,
  appliedForDate: IsoDate | null,
  todayIso?: IsoDate,
): PlanSession[] {
  const primaries = resolvedItems.filter((s) => {
    if (!s.sleepAdaptation || isPureSwapPartnerMeta(s)) return false;
    if (
      appliedForDate &&
      s.sleepAdaptation.appliedForDate === appliedForDate &&
      s.date === appliedForDate
    ) {
      return true;
    }
    if (
      todayIso &&
      (s.sleepAdaptation.appliedOnDate === todayIso ||
        s.sleepAdaptation.appliedForDate === todayIso)
    ) {
      return true;
    }
    return false;
  });

  if (primaries.length === 0) return [...resolvedItems];

  const primaryById = new Map<string, PlanSession>();
  const partnerIds = new Set<string>();
  for (const p of primaries) {
    primaryById.set(p.id, p);
    if (p.sleepAdaptation?.swappedSessionId) {
      partnerIds.add(p.sleepAdaptation.swappedSessionId);
    }
  }

  const out: PlanSession[] = [];
  for (const s of resolvedItems) {
    const p = primaryById.get(s.id);
    if (p) {
      out.push(getCanonicalOriginal(p));
      continue;
    }
    if (partnerIds.has(s.id) && s.sleepAdaptation?.originalSnapshot) {
      const pOrig = structuredClone(s.sleepAdaptation.originalSnapshot);
      delete pOrig.sleepAdaptation;
      if (!pOrig.id.startsWith('__empty-swap-')) {
        out.push(pOrig);
      }
      continue;
    }
    out.push(s);
  }
  return out;
}

function findEffectiveTargetSession(
  todayIso: IsoDate,
  resolvedItems: ReadonlyArray<PlanSession>,
  state: ScheduleState,
  nextActiveSession?: Pick<PlanSession, 'date'> | null,
  workouts: ReadonlyArray<Workout> = [],
): { targetDate: IsoDate | null; targetSession: PlanSession | null } {
  const deletedSet = new Set(state.deletedIds ?? []);
  const combined: PlanSession[] = [...resolvedItems];
  for (const cs of state.customSessions ?? []) {
    if (!deletedSet.has(cs.id) && !combined.some((r) => r.id === cs.id)) {
      combined.push(cs);
    }
  }
  const hasRecordedRunOnDate = (dateIso: IsoDate): boolean =>
    workouts.some((w) => !w.isUnscheduled && w.workoutType !== 'walk' && isoFromLocal(w.date) === dateIso);
  const isCompletedOrRecorded = (s: PlanSession): boolean =>
    isSessionCompletedOrSkipped(s, state.done, s.id) ||
    workouts.some((w) => !w.isUnscheduled && w.linkedScheduleId === s.id) ||
    (s.kind !== 'rest' && hasRecordedRunOnDate(s.date));
  const isPrimaryAdapted = (s: PlanSession): boolean =>
    Boolean(s.sleepAdaptation) && !isPureSwapPartnerMeta(s) && !isCompletedOrRecorded(s);

  // 1. Adaptasi yang diinput pada todayIso (meski targetnya besok/lusa) selama sesi belum selesai
  const p1 = combined.find(
    (s) =>
      isPrimaryAdapted(s) &&
      s.sleepAdaptation!.appliedOnDate === todayIso &&
      s.date === s.sleepAdaptation!.appliedForDate,
  );
  if (p1) {
    return { targetDate: p1.date, targetSession: p1 };
  }

  // 2. Adaptasi yang menargetkan todayIso (data lama atau dibuat kemarin untuk hari ini) selama belum selesai
  const p2 = combined.find(
    (s) =>
      isPrimaryAdapted(s) &&
      s.date === todayIso &&
      s.sleepAdaptation!.appliedForDate === todayIso,
  );
  if (p2) {
    return { targetDate: p2.date, targetSession: p2 };
  }

  // 3. Fallback jadwal lama tanpa appliedOnDate di masa kini/mendatang: pilih tanggal terdekat
  const todayDn = dayNum(todayIso);
  const p3List = combined
    .filter(
      (s) =>
        isPrimaryAdapted(s) &&
        !s.sleepAdaptation!.appliedOnDate &&
        dayNum(s.date) >= todayDn &&
        s.date === s.sleepAdaptation!.appliedForDate,
    )
    .sort((a, b) => dayNum(a.date) - dayNum(b.date));
  if (p3List.length > 0) {
    return { targetDate: p3List[0].date, targetSession: p3List[0] };
  }

  const targetDate = resolveAdaptationTargetDate(
    todayIso,
    resolvedItems,
    nextActiveSession,
    workouts,
    state.done,
  );
  if (!targetDate) return { targetDate: null, targetSession: null };

  const onDate = resolvedItems.filter((s) => s.date === targetDate);
  const eligibleOnDate = onDate.filter(
    (s) => !(isPureSwapPartnerMeta(s) && s.sleepAdaptation?.appliedOnDate === todayIso),
  );
  const pool = eligibleOnDate.length > 0 ? eligibleOnDate : onDate;
  const candidate =
    pool.find(
      (s) =>
        s.sleepAdaptation?.appliedForDate === targetDate &&
        !isPureSwapPartnerMeta(s) &&
        !isCompletedOrRecorded(s),
    ) ??
    pool.find((s) => s.kind !== 'rest' && !isCompletedOrRecorded(s)) ??
    pool[0] ??
    null;

  return { targetDate, targetSession: candidate };
}

/**
 * Inspeksi konteks adaptasi tidur secara read-only untuk UI (Beranda / Program).
 */
export function inspectAdaptiveSleepContext(input: {
  state: ScheduleState;
  resolvedItems: ReadonlyArray<PlanSession>;
  sleepStatus: SleepStatus | SleepCondition | null;
  profile: UserProfile;
  workouts: ReadonlyArray<Workout>;
  todayIso: IsoDate;
  raceIso?: IsoDate | null;
  nextActiveSession?: Pick<PlanSession, 'date'> | null;
  easyPaceSecPerKm?: number;
  now?: number;
}): AdaptiveSleepContext {
  const now = input.now ?? Date.now();
  const normalizedSleep: CanonicalSleepStatus = input.sleepStatus
    ? sleepStatusToCanonical(input.sleepStatus)
    : 'unknown';

  const { targetDate, targetSession } = findEffectiveTargetSession(
    input.todayIso,
    input.resolvedItems,
    input.state,
    input.nextActiveSession,
    input.workouts,
  );

  const sleepDebt = computeSleepDebtStatus(
    input.state.sleepHistory,
    input.todayIso,
    input.sleepStatus ? normalizedSleep : undefined,
  );

  const baselineItems = buildBaselineItemsForEval(
    input.resolvedItems,
    targetDate,
    input.todayIso,
  );
  const workload = calcWorkloadMetricsV2(input.workouts, input.profile, now);
  const proj = projectEwmaAcwr7Days({
    workloadV2: workload,
    sessions: baselineItems,
    workouts: input.workouts,
    profile: input.profile,
    todayIso: input.todayIso,
    targetDate,
    easyPaceSecPerKm: input.easyPaceSecPerKm,
    now,
  });
  const rampPct = computeWeeklyPlannedRampPct({
    workouts: input.workouts,
    sessions: baselineItems,
    profile: input.profile,
    todayIso: input.todayIso,
    easyPaceSecPerKm: input.easyPaceSecPerKm,
    now,
  });
  const dualGuard = evaluateDualGuardAcwr({
    peakAcwr: proj?.nearTermPeakAcwr ?? proj?.projectedTargetAcwr ?? workload.ewmaAcwr,
    ewmaChronic: workload.ewmaChronic,
    weeklyRampPct: rampPct,
  });

  const recalibration = evaluateTargetRecalibration({
    sessions: input.resolvedItems,
    todayIso: input.todayIso,
    chronicShortSleep: sleepDebt.chronicShortSleep,
    raceIso: input.raceIso,
  });

  if (!targetSession) {
    return {
      targetDate,
      targetSession: null,
      activeAdaptation: null,
      effectiveMode: 'normal',
      isProtected: false,
      blockedReason: 'no_session',
      sleepDebt,
      dualGuard,
      recalibration,
      suggestedDecision: null,
    };
  }

  let blockedReason: AdaptiveSleepApplyResult['blockedByGuard'] = null;
  if (targetSession.kind === 'race') {
    blockedReason = 'race';
  } else if (isSessionContentLocked(targetSession)) {
    blockedReason = 'manual_locked';
  } else if (isSessionProtectedFromSleepAdaptation(targetSession, input.workouts, input.state.done)) {
    blockedReason = 'completed_or_workout';
  }

  const baselineTarget = getCanonicalOriginal(targetSession);
  const suggestedDecision = decideSleepAdaptationMode({
    sleepStatus: normalizedSleep,
    targetSession: baselineTarget,
    sleepDebt,
    dualGuard,
  });

  const activeAdaptation = targetSession.sleepAdaptation ?? null;
  const effectiveMode: SleepAdaptationMode = activeAdaptation?.mode ?? 'normal';

  return {
    targetDate,
    targetSession,
    activeAdaptation,
    effectiveMode,
    isProtected: blockedReason !== null,
    blockedReason,
    sleepDebt,
    dualGuard,
    recalibration,
    suggestedDecision,
  };
}

/**
 * Orkestrasi utama Skema B+C+D:
 * - Simpan `sleepHistory[todayIso]` (jika `sleepStatus` diberikan)
 * - Hormati guard absolut (`completed`, workout-linked, `manualLocked`, `race`)
 * - Undo / switch ke `normal` -> pulihkan `originalSnapshot` + partner swap
 * - Hitung keputusan 3-mode + Dual-Guard ACWR + Keep-Up Swap (+1..+3, >=48j, <=H-4, anti-overload)
 * - Selalu rekomputasi dari `originalSnapshot` (tidak pernah memotong ganda).
 */
export function applyAdaptiveSleepSchedule(input: {
  state: ScheduleState;
  resolvedItems: ReadonlyArray<PlanSession>;
  todayIso: IsoDate;
  sleepStatus?: SleepStatus | SleepCondition;
  modeOverride?: SleepAdaptationMode;
  undo?: boolean;
  profile: UserProfile;
  workouts: ReadonlyArray<Workout>;
  raceIso?: IsoDate | null;
  nextActiveSession?: Pick<PlanSession, 'date'> | null;
  easyPaceSecPerKm?: number;
  now?: number;
}): AdaptiveSleepApplyResult {
  const now = input.now ?? Date.now();
  let workingState = input.state;
  const normalizedInputSleep = input.sleepStatus
    ? sleepConditionToStatus(input.sleepStatus)
    : undefined;

  if (normalizedInputSleep && !input.undo) {
    workingState = setSleepHistoryEntry(workingState, input.todayIso, normalizedInputSleep);
  }

  const { targetDate, targetSession } = findEffectiveTargetSession(
    input.todayIso,
    input.resolvedItems,
    workingState,
    input.nextActiveSession,
    input.workouts,
  );

  const sleepDebt = computeSleepDebtStatus(workingState.sleepHistory, input.todayIso);
  const baselineItems = buildBaselineItemsForEval(
    input.resolvedItems,
    targetDate,
    input.todayIso,
  );
  const workload = calcWorkloadMetricsV2(input.workouts, input.profile, now);
  const proj = projectEwmaAcwr7Days({
    workloadV2: workload,
    sessions: baselineItems,
    workouts: input.workouts,
    profile: input.profile,
    todayIso: input.todayIso,
    targetDate,
    easyPaceSecPerKm: input.easyPaceSecPerKm,
    now,
  });
  const rampPct = computeWeeklyPlannedRampPct({
    workouts: input.workouts,
    sessions: baselineItems,
    profile: input.profile,
    todayIso: input.todayIso,
    easyPaceSecPerKm: input.easyPaceSecPerKm,
    now,
  });
  const dualGuard = evaluateDualGuardAcwr({
    peakAcwr: proj?.nearTermPeakAcwr ?? proj?.projectedTargetAcwr ?? workload.ewmaAcwr,
    ewmaChronic: workload.ewmaChronic,
    weeklyRampPct: rampPct,
  });

  const recalibration = evaluateTargetRecalibration({
    sessions: input.resolvedItems,
    todayIso: input.todayIso,
    chronicShortSleep: sleepDebt.chronicShortSleep,
    raceIso: input.raceIso,
  });

  if (!targetDate || !targetSession) {
    if (input.undo || input.modeOverride === 'normal') {
      if (input.undo) {
        workingState = deleteSleepHistoryEntry(workingState, input.todayIso);
      }
      const reverted = revertAdaptationsForDate(workingState, input.todayIso, input.workouts, {
        includeLegacyFutureFallback: true,
      });
      workingState = reverted.state;
      return {
        state: workingState,
        changed: reverted.revertedAny || workingState !== input.state,
        targetDate: reverted.restoredSession?.date ?? null,
        mode: reverted.revertedAny ? 'normal' : null,
        adaptedSession: reverted.restoredSession,
        swappedWithDate: null,
        reason: reverted.revertedAny
          ? input.undo
            ? 'Adaptasi tidur diurungkan; sesi kembali ke rencana asli.'
            : 'Mode dikembalikan ke jadwal Normal.'
          : null,
        blockedByGuard: reverted.revertedAny ? null : 'no_session',
        dualGuard,
        sleepDebt,
        recalibration,
      };
    }
    return {
      state: workingState,
      changed: workingState !== input.state,
      targetDate: null,
      mode: null,
      adaptedSession: null,
      swappedWithDate: null,
      reason: null,
      blockedByGuard: 'no_session',
      dualGuard,
      sleepDebt,
      recalibration,
    };
  }

  if (targetSession.kind === 'race') {
    return {
      state: workingState,
      changed: workingState !== input.state,
      targetDate,
      mode: 'normal',
      adaptedSession: targetSession,
      swappedWithDate: null,
      reason:
        normalizedInputSleep && normalizedInputSleep !== 'adequate'
          ? 'Hari Lomba dilindungi. Utamakan tidur, hidrasi, dan strategi pace konservatif.'
          : null,
      blockedByGuard: 'race',
      dualGuard,
      sleepDebt,
      recalibration,
    };
  }

  if (isSessionContentLocked(targetSession)) {
    return {
      state: workingState,
      changed: workingState !== input.state,
      targetDate,
      mode: null,
      adaptedSession: targetSession,
      swappedWithDate: null,
      reason: 'Sesi ini sudah dikunci/diedit manual sehingga tidak diubah otomatis.',
      blockedByGuard: 'manual_locked',
      dualGuard,
      sleepDebt,
      recalibration,
    };
  }

  if (isSessionProtectedFromSleepAdaptation(targetSession, input.workouts, workingState.done)) {
    return {
      state: workingState,
      changed: workingState !== input.state,
      targetDate,
      mode: null,
      adaptedSession: targetSession,
      swappedWithDate: null,
      reason: 'Sesi sudah selesai atau tertaut aktivitas tercatat.',
      blockedByGuard: 'completed_or_workout',
      dualGuard,
      sleepDebt,
      recalibration,
    };
  }

  if (input.undo) {
    workingState = deleteSleepHistoryEntry(workingState, input.todayIso);
  }

  const includeLegacyFallback = Boolean(input.undo || input.modeOverride === 'normal');
  // Kembalikan adaptasi sebelumnya terlebih dahulu agar tidak pernah terjadi penumpukan / double-cut
  const reverted = revertAdaptationsForDate(workingState, input.todayIso, input.workouts, {
    targetDate,
    includeLegacyFutureFallback: includeLegacyFallback,
  });
  workingState = reverted.state;
  const restoredWithMeta = reverted.restoredSession;
  const rawBaseSession = restoredWithMeta ?? targetSession;
  const preservedPreviousMeta: SleepAdaptationBaseMeta | undefined =
    restoredWithMeta?.sleepAdaptation
      ? stripPreviousAdaptation(restoredWithMeta.sleepAdaptation)
      : targetSession.sleepAdaptation?.previousAdaptation
        ? stripPreviousAdaptation(targetSession.sleepAdaptation.previousAdaptation)
        : isPureSwapPartnerMeta(targetSession) && targetSession.sleepAdaptation
          ? stripPreviousAdaptation(targetSession.sleepAdaptation)
          : undefined;
  const canonicalOriginal = getCanonicalOriginal(rawBaseSession);
  const restoredForReturn = restoredWithMeta ?? canonicalOriginal;

  if (input.undo) {
    const nextSleepDebt = computeSleepDebtStatus(workingState.sleepHistory, input.todayIso);
    const nextRecal = evaluateTargetRecalibration({
      sessions: baselineItems,
      todayIso: input.todayIso,
      chronicShortSleep: nextSleepDebt.chronicShortSleep,
      raceIso: input.raceIso,
    });
    return {
      state: workingState,
      changed: reverted.revertedAny || workingState !== input.state,
      targetDate,
      mode: 'normal',
      adaptedSession: restoredForReturn,
      swappedWithDate: null,
      reason: reverted.revertedAny ? 'Adaptasi tidur diurungkan; sesi kembali ke rencana asli.' : null,
      blockedByGuard: null,
      dualGuard,
      sleepDebt: nextSleepDebt,
      recalibration: nextRecal,
    };
  }

  const effectiveSleep: CanonicalSleepStatus =
    normalizedInputSleep ?? workingState.sleepHistory?.[input.todayIso] ?? 'unknown';

  const autoDecision = decideSleepAdaptationMode({
    sleepStatus: effectiveSleep,
    targetSession: canonicalOriginal,
    sleepDebt,
    dualGuard,
  });

  const targetMode: SleepAdaptationMode = input.modeOverride ?? autoDecision.mode;
  const source: SleepAdaptationMeta['source'] = input.modeOverride ? 'manual_override' : 'auto';

  const sleepContextLabel =
    effectiveSleep === 'short'
      ? 'tidur Pendek (<5 jam)'
      : effectiveSleep === 'low'
        ? 'tidur Kurang (5–6 jam)'
        : null;

  if (targetMode === 'normal') {
    const normalReason = input.modeOverride
      ? sleepContextLabel
        ? `Override manual ke Normal aktif (mengesampingkan penyesuaian otomatis ${sleepContextLabel}).`
        : 'Mode dikembalikan ke jadwal Normal.'
      : autoDecision.reason;
    return {
      state: workingState,
      changed: reverted.revertedAny || workingState !== input.state,
      targetDate,
      mode: 'normal',
      adaptedSession: restoredForReturn,
      swappedWithDate: null,
      reason: normalReason,
      blockedByGuard: null,
      dualGuard,
      sleepDebt,
      recalibration,
    };
  }

  const hrZones = resolveAdaptationHrZones(input.profile, input.workouts);
  const existingCustom = [...(workingState.customSessions ?? [])];
  const isBaseTarget = !existingCustom.some((s) => s.id === canonicalOriginal.id);
  const effTargetId = isBaseTarget
    ? `custom-sleep-${targetDate}-${canonicalOriginal.id}`
    : canonicalOriginal.id;

  let swappedWithDate: IsoDate | null = null;
  let swappedSessionId: string | undefined;
  let swapPartnerRecord: PlanSession | null = null;
  let swapSuppressedBaseId: string | null = null;

  // Keep-Up Swap untuk sesi kunci yang di-rest-kan oleh keputusan otomatis (atau jika tidur pendek + key session)
  const shouldTrySwap =
    targetMode === 'rest' &&
    (canonicalOriginal.kind === 'speed' || canonicalOriginal.kind === 'long') &&
    (input.modeOverride ? !dualGuard.isRealOverload : autoDecision.allowSwap);

  if (shouldTrySwap) {
    const swapSlot = findKeySessionSwapSlot({
      targetSession: canonicalOriginal,
      allSessions: baselineItems,
      workouts: input.workouts,
      profile: input.profile,
      doneMap: workingState.done,
      todayIso: input.todayIso,
      raceIso: input.raceIso,
      hrZones,
      easyPaceSecPerKm: input.easyPaceSecPerKm,
      now,
    });

    if (swapSlot) {
      swappedWithDate = swapSlot.targetDate;
      const partner = swapSlot.partner;
      const isBasePartner = partner != null && !existingCustom.some((s) => s.id === partner.id);
      const effPartnerId = partner
        ? isBasePartner
          ? `custom-sleep-swap-${swapSlot.targetDate}-${partner.id}`
          : partner.id
        : `custom-sleep-swap-${swapSlot.targetDate}-${canonicalOriginal.id}`;
      swappedSessionId = effPartnerId;
      if (isBasePartner && partner) {
        swapSuppressedBaseId = partner.id;
      }

      const partnerSnapshot = partner
        ? structuredClone(partner)
        : emptySwapSnapshot(swapSlot.targetDate, `__empty-swap-${swapSlot.targetDate}`);
      delete partnerSnapshot.sleepAdaptation;

      const swapMeta: SleepAdaptationMeta = {
        mode: 'normal',
        reason: `Sesi kunci dipindahkan dari ${targetDate} karena tidur pendek (<5 jam).`,
        originalSnapshot: partnerSnapshot,
        source,
        appliedForDate: targetDate,
        appliedOnDate: input.todayIso,
        swappedWithDate: targetDate,
        swappedSessionId: effTargetId,
      };

      swapPartnerRecord = {
        ...structuredClone(canonicalOriginal),
        id: effPartnerId,
        date: swapSlot.targetDate,
        baseDate: swapSlot.targetDate,
        sleepAdaptation: swapMeta,
      };
    }
  }

  const variant = buildSessionVariant({
    original: canonicalOriginal,
    mode: targetMode,
    hrZones,
    severeRecovery: autoDecision.severeRecovery,
  });

  const variantZoneTag = variant.hr ? formatActualZoneShortLabel(variant.hr, hrZones) : 'Z1';
  const variantOrigDur = canonicalOriginal.adjDurationMin ?? canonicalOriginal.durationMin;
  const variantCutPct = computeActualCutPct(variantOrigDur, variant.durationMin ?? 0);
  const cutSuffix = variantCutPct > 0 ? ` (-${variantCutPct}%)` : '';

  let finalReason = input.modeOverride
    ? targetMode === 'light'
      ? sleepContextLabel
        ? `Override manual ke Ringan aktif saat ${sleepContextLabel}: disesuaikan ke ${variantZoneTag}${cutSuffix} tanpa strides.`
        : `Mode Ringan dipilih manual: beban dipangkas ke ${variantZoneTag}${cutSuffix} tanpa strides.`
      : swappedWithDate
        ? sleepContextLabel
          ? `Override manual ke Rest aktif saat ${sleepContextLabel}: hari ini istirahat & sesi kunci digeser ke ${swappedWithDate}.`
          : `Mode Rest dipilih manual: hari ini istirahat & sesi kunci digeser ke ${swappedWithDate}.`
        : sleepContextLabel
          ? `Override manual ke Rest aktif saat ${sleepContextLabel}: hari ini istirahat penuh tanpa hutang km.`
          : 'Mode Rest dipilih manual: hari ini istirahat penuh tanpa hutang km.'
    : autoDecision.reason;

  if (!input.modeOverride && targetMode === 'rest' && autoDecision.allowSwap) {
    finalReason = swappedWithDate
      ? `Tidur pendek (<5 jam): hari ini Rest & sesi kunci dipindah aman ke ${swappedWithDate} (tanpa hutang km).`
      : 'Tidur pendek (<5 jam): tidak ada slot swap aman (+1..+3 hr, ≥48j, >H-4); dialihkan ke Rest tanpa hutang km.';
  } else if (!input.modeOverride && targetMode === 'light' && sleepContextLabel && variantCutPct > 0) {
    finalReason = `${sleepContextLabel === 'tidur Pendek (<5 jam)' ? 'Tidur pendek (<5 jam)' : 'Tidur 5–6 jam'}: disesuaikan ke ${variantZoneTag} (${variant.durationMin} mnt, -${variantCutPct}%) tanpa strides.`;
  }

  const cleanSnap = structuredClone(canonicalOriginal);
  delete cleanSnap.sleepAdaptation;

  const targetMeta: SleepAdaptationMeta = {
    mode: targetMode,
    reason: finalReason,
    originalSnapshot: cleanSnap,
    source,
    appliedForDate: targetDate,
    appliedOnDate: input.todayIso,
    ...(swappedWithDate ? { swappedWithDate } : {}),
    ...(swappedSessionId ? { swappedSessionId } : {}),
    ...(preservedPreviousMeta ? { previousAdaptation: preservedPreviousMeta } : {}),
  };

  const adaptedRecord: PlanSession = {
    ...variant,
    id: effTargetId,
    date: targetDate,
    baseDate: canonicalOriginal.baseDate ?? targetDate,
    sleepAdaptation: targetMeta,
  };

  const deletedSet = new Set(workingState.deletedIds ?? []);
  const done = { ...workingState.done };
  if (isBaseTarget) {
    deletedSet.add(canonicalOriginal.id);
    if (done[canonicalOriginal.id]) {
      done[effTargetId] = true;
      delete done[canonicalOriginal.id];
    }
  }
  if (swapSuppressedBaseId) {
    deletedSet.add(swapSuppressedBaseId);
  }

  let nextCustom = existingCustom.filter(
    (s) => s.id !== effTargetId && (!swappedSessionId || s.id !== swappedSessionId),
  );
  nextCustom.push(adaptedRecord);
  if (swapPartnerRecord) nextCustom.push(swapPartnerRecord);
  nextCustom = nextCustom.sort((a, b) => dayNum(a.date) - dayNum(b.date));

  const nextDeleted = [...deletedSet];
  const {
    customSessions: _oldCs,
    deletedIds: _oldDel,
    ...rest
  } = workingState;

  const nextState: ScheduleState = {
    ...rest,
    initialized: true,
    done,
    customSessions: nextCustom,
    ...(nextDeleted.length > 0 ? { deletedIds: nextDeleted } : {}),
  };

  const updatedItemsForRecal = baselineItems
    .filter(
      (s) =>
        s.id !== canonicalOriginal.id &&
        (!swapPartnerRecord || (swapSuppressedBaseId ? s.id !== swapSuppressedBaseId : s.date !== swapPartnerRecord.date)),
    )
    .concat(swapPartnerRecord ? [adaptedRecord, swapPartnerRecord] : [adaptedRecord]);

  const nextRecal = evaluateTargetRecalibration({
    sessions: updatedItemsForRecal,
    todayIso: input.todayIso,
    chronicShortSleep: sleepDebt.chronicShortSleep,
    raceIso: input.raceIso,
  });

  return {
    state: nextState,
    changed: true,
    targetDate,
    mode: targetMode,
    adaptedSession: adaptedRecord,
    swappedWithDate,
    reason: finalReason,
    blockedByGuard: null,
    dualGuard,
    sleepDebt,
    recalibration: nextRecal,
  };
}

export interface AdaptiveModeAcwrProjection {
  startAcwr: number;
  projectedAcwr: number;
  projectedEndAcwr: number;
  targetDayTrimp: number;
  endZone: EwmaAcwrZone;
  endZoneLabel: string;
  evaluatedOn: 'target' | 'end';
}

/**
 * Proyeksi EWMA ACWR dinamis untuk mode adaptasi aktif (`normal` / `light` / `rest`).
 * Memastikan pilihan mode langsung menggeser nilai proyeksi pada hari sesi target
 * tanpa merusak logika 7-hari di `projectEwmaAcwr7Days`.
 */
export function projectAcwrForAdaptiveMode(input: {
  workloadV2: WorkloadMetricsV2;
  resolvedItems: ReadonlyArray<PlanSession>;
  targetDate: IsoDate | null;
  targetSession: PlanSession | null;
  mode: SleepAdaptationMode;
  severeRecovery?: boolean;
  workouts: ReadonlyArray<Workout>;
  profile: UserProfile;
  todayIso: IsoDate;
  easyPaceSecPerKm?: number;
  now?: number;
}): AdaptiveModeAcwrProjection | null {
  const { workloadV2, todayIso } = input;
  if (workloadV2.ewmaAcwr == null || workloadV2.ewmaSeries.length === 0) {
    return null;
  }

  const now = input.now ?? Date.now();
  const series = workloadV2.ewmaSeries;
  const lastPoint = series[series.length - 1];
  const startPoint =
    series.length >= 2 && lastPoint.dateIso === todayIso
      ? series[series.length - 2]
      : lastPoint;

  const hrBounds = resolveHrBoundsV2(input.profile, input.workouts);
  const hrZones = resolveAdaptationHrZones(input.profile, input.workouts);

  const baselineItems = buildBaselineItemsForEval(
    input.resolvedItems,
    input.targetDate,
    todayIso,
  );

  const todayLoad = todayDailyTrimp({
    workouts: input.workouts,
    todayIso,
    hrBounds,
    now,
  });
  const todayRecordedRunTrimp = todayLoad.runTrimp;
  const todayRecordedWalkTrimp = todayLoad.walkTrimp;
  const todayRecordedTrimp = todayLoad.totalTrimp;
  const todayHasRecordedRun = todayLoad.hasRecordedRun;
  let targetSessionTrimp = 0;
  if (input.targetSession && input.targetDate && !(input.targetDate === todayIso && todayHasRecordedRun)) {
    const canonical = getCanonicalOriginal(input.targetSession);
    const defaultPace = input.easyPaceSecPerKm ?? 420;
    const normalTrimp =
      canonical.kind === 'rest'
        ? 0
        : canonical.structuredSteps && canonical.structuredSteps.length > 0
          ? estimateTrimpFromBlocks(canonical.structuredSteps, hrBounds, defaultPace, canonical.kind)
          : estimatePlannedSessionTrimpV2(canonical, hrBounds, input.easyPaceSecPerKm);
    if (input.mode === 'rest') {
      targetSessionTrimp = 0;
    } else if (input.mode === 'normal') {
      targetSessionTrimp = normalTrimp;
    } else {
      const lightVariant = buildSessionVariant({
        original: canonical,
        mode: 'light',
        hrZones,
        severeRecovery: input.severeRecovery,
      });
      const blockTrimp =
        lightVariant.structuredSteps && lightVariant.structuredSteps.length > 0
          ? estimateTrimpFromBlocks(
              lightVariant.structuredSteps,
              hrBounds,
              defaultPace,
              lightVariant.kind,
            )
          : estimatePlannedSessionTrimpV2(lightVariant, hrBounds, input.easyPaceSecPerKm);
      targetSessionTrimp = normalTrimp > 0 ? Math.max(0, Math.min(blockTrimp, normalTrimp)) : 0;
    }
  }

  const plannedByDate = new Map<IsoDate, number>();
  for (const s of baselineItems) {
    if (s.kind === 'rest' || s.status === 'skipped_safe' || s.status === 'missed') continue;
    if (
      input.targetSession &&
      input.targetDate &&
      (s.id === input.targetSession.id || s.date === input.targetDate)
    ) {
      continue;
    }
    const est = estimatePlannedSessionTrimpV2(s, hrBounds, input.easyPaceSecPerKm);
    if (est > 0) {
      plannedByDate.set(s.date, (plannedByDate.get(s.date) ?? 0) + est);
    }
  }

  if (input.targetDate && targetSessionTrimp > 0) {
    plannedByDate.set(
      input.targetDate,
      (plannedByDate.get(input.targetDate) ?? 0) + targetSessionTrimp,
    );
  }

  const targetOffset = input.targetDate ? dayNum(input.targetDate) - dayNum(todayIso) : -1;
  const dailyTrimps: number[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const dateIso = addDays(todayIso, offset);
    if (offset === 0) {
      if (todayRecordedRunTrimp > 0) {
        // Sesi lari hari ini sudah tercatat: jangan hitung ganda beban rencana di atas beban aktual
        dailyTrimps.push(todayRecordedTrimp);
      } else {
        dailyTrimps.push(todayRecordedWalkTrimp + (plannedByDate.get(dateIso) ?? 0));
      }
    } else {
      dailyTrimps.push(plannedByDate.get(dateIso) ?? 0);
    }
  }

  const sim = simulateEwma(startPoint.ewmaAcute, startPoint.ewmaChronic, dailyTrimps);
  const startAcwr = workloadV2.ewmaAcwr;
  const projectedEndAcwr = sim[sim.length - 1]?.ewmaAcwr ?? startAcwr;

  const isTargetEvaluated = Boolean(
    input.targetSession && targetOffset >= 0 && targetOffset < sim.length,
  );
  const evalIdx = isTargetEvaluated ? targetOffset : sim.length - 1;
  const projectedAcwr = sim[evalIdx]?.ewmaAcwr ?? projectedEndAcwr;
  const endClass = classifyAcwrWithFloor(projectedAcwr, sim[evalIdx]?.ewmaChronic ?? workloadV2.ewmaChronic);

  return {
    startAcwr,
    projectedAcwr,
    projectedEndAcwr,
    targetDayTrimp: Math.round(targetSessionTrimp * 10) / 10,
    endZone: endClass.zone,
    endZoneLabel: endClass.zoneLabel,
    evaluatedOn: isTargetEvaluated ? 'target' : 'end',
  };
}
