// Mesin penyesuaian dinamis target latihan & blok Garmin berdasarkan kondisi tidur hari ini.
import type { EwmaAcwrZone, SleepCondition, WorkloadMetricsV2 } from '../analytics/engineV2Types.ts';
import { resolveHrBoundsV2 } from '../analytics/engineV2Types.ts';
import { isSessionQualityOrHard } from '../analytics/engineV2Readiness.ts';
import {
  calcWorkloadMetricsV2,
  calcZoneWeightedTrimpV2,
  CHRONIC_BASELINE_MIN_TRIMP,
  classifyAcwrWithFloor,
  computeWeeklyPlannedRampPct,
  estimatePlannedSessionTrimpV2,
  evaluateDualGuardAcwr,
  projectEwmaAcwr7Days,
  simulateEwma,
  todayDailyTrimp,
  WEEKLY_RAMP_GUARD_PCT,
  type DualGuardAcwrResult,
} from '../analytics/engineV2Workload.ts';
import type { UserProfile, Workout } from '../analytics/types.ts';
import { tanakaMaxHr } from '../analytics/workload.ts';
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
  hrRange,
  resolveMaxHr,
  zoneRestingHr,
} from './hrZones.ts';
import { addDays, dayNum, isoFromLocal, isValidIso, type IsoDate } from './scheduleDates.ts';
import { deleteSleepHistoryEntry, setSleepHistoryEntry, type ScheduleState } from './scheduleMutations.ts';
import {
  buildPatternGuidance,
  DEFAULT_BASE_CADENCE_SPM,
  type PlanSessionPattern,
} from './sessionGuidance.ts';
import type {
  PlanSession,
  ScheduleSessionMeta,
  SleepAdaptationMeta,
  SleepAdaptationMode,
  SleepBaselineSnapshot,
  SleepStatus,
} from './scheduleTemplates.ts';
import {
  formatDuration,
  formatTarget,
  getDisplayZoneBpm,
  summarizeWorkout,
  type RepeatBlock,
  type SingleStep,
  type WorkoutBlock,
} from './workoutTypes.ts';

export const SLEEP_MODERATE_NOTE =
  'Disesuaikan otomatis (-20% volume, target HR -5 bpm) karena tidur 5–6 jam.';
export const SLEEP_PENDEK_NOTE =
  'Sesi dialihkan ke Pemulihan Ringan Z1 untuk menjaga kesegaran kaki dan mencegah cedera.';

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

function scaleStepDurationOrDistance(step: SingleStep, ratio: number): SingleStep {
  if (step.durationType === 'time' && step.durationValue != null) {
    const minSec = step.kind === 'run' ? 60 : 60;
    const scaled = Math.max(minSec, Math.round((step.durationValue * ratio) / 15) * 15);
    return { ...step, durationValue: scaled };
  }
  if (step.durationType === 'distance' && step.durationValue != null) {
    const scaled = Math.max(100, Math.round((step.durationValue * ratio) / 50) * 50);
    return { ...step, durationValue: scaled };
  }
  return step;
}

function adjustStepHrLower5(
  step: SingleStep,
  maxHr: number,
  restHr: number | null,
): SingleStep {
  if (step.kind !== 'run') return step;
  if (step.targetType === 'custom_hr' && step.hrRange) {
    return { ...step, hrRange: lowerHrUpperBy5(step.hrRange) };
  }
  if (step.targetType === 'hr_zone' && step.hrZone) {
    const zRange = getDisplayZoneBpm(step.hrZone, maxHr, restHr);
    return {
      ...step,
      targetType: 'custom_hr',
      hrRange: lowerHrUpperBy5(zRange),
    };
  }
  return step;
}

function reduceRepeatCount(count: number): number {
  if (count >= 6) return Math.max(2, Math.round((count * 2) / 3));
  if (count >= 4) return count - 1;
  return Math.max(2, count - 1);
}

function buildCompactGarminBlocks(
  prefix: string,
  totalMinutes: number,
  mainHrRange: [number, number],
  mainNote?: string,
): WorkoutBlock[] {
  const safeMin = Math.max(10, Math.round(totalMinutes));
  const warmMin = safeMin >= 16 ? 3 : 2;
  const coolMin = safeMin >= 16 ? 3 : 2;
  const mainMin = Math.max(6, safeMin - warmMin - coolMin);
  const warmMax = Math.max(105, mainHrRange[0] - 2);
  const warmMinHr = Math.max(95, warmMax - 14);

  return [
    {
      id: `${prefix}-w`,
      type: 'step',
      kind: 'warmup',
      durationType: 'time',
      durationValue: warmMin * 60,
      targetType: 'custom_hr',
      hrRange: [warmMinHr, warmMax],
      note: 'Pemanasan jalan santai & mobilitas ringan',
    },
    {
      id: `${prefix}-m`,
      type: 'step',
      kind: 'run',
      durationType: 'time',
      durationValue: mainMin * 60,
      targetType: 'custom_hr',
      hrRange: mainHrRange,
      ...(mainNote ? { note: mainNote } : {}),
    },
    {
      id: `${prefix}-c`,
      type: 'step',
      kind: 'cooldown',
      durationType: 'time',
      durationValue: coolMin * 60,
      targetType: 'custom_hr',
      hrRange: [Math.max(90, warmMinHr - 4), warmMax],
      note: 'Pendinginan jalan santai',
    },
  ];
}

/**
 * Menghitung sesi target yang disesuaikan dengan kondisi tidur tanpa memodifikasi objek asli.
 */
export function adjustSessionForSleep(input: {
  session: PlanSession;
  sleepCondition: SleepCondition;
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'>;
  workouts: ReadonlyArray<Workout>;
}): SleepAdjustedSessionResult {
  const { session: original, sleepCondition, profile, workouts } = input;

  if (original.kind === 'race' || sleepCondition === 'cukup') {
    return {
      session: original,
      mode: 'normal',
      badgeText: null,
      noteText: null,
    };
  }

  const maxHr = resolveEffectiveMaxHr(profile, workouts);
  const restHr = zoneRestingHr(profile);

  // ── Opsi 3: Pendek (<5 jam) → Mode Pemulihan Z1 (maks 20 mnt, 1.8–2.0 km, Z1 125–138 bpm) ──
  if (sleepCondition === 'pendek') {
    const z1DurationMin =
      original.durationMin != null
        ? Math.min(20, Math.max(15, Math.round(original.durationMin)))
        : 20;
    const z1Hr: [number, number] =
      maxHr >= 155
        ? [125, 138]
        : (() => {
            const z1 = calcHrZonePresetRange(1, maxHr, restHr);
            return z1 ? [z1.min, z1.max] : [115, 130];
          })();
    const mainMin = Math.max(8, z1DurationMin - 6);
    const z1Blocks = buildCompactGarminBlocks(
      `sleep-z1-${original.date}`,
      z1DurationMin,
      z1Hr,
      'Jalan cepat / jog sangat ringan Zona 1 (tanpa interval berat)',
    );
    const z1Summary = summarizeWorkout(z1Blocks, maxHr, restHr, 705);
    const z1DistanceKm =
      z1Summary.distanceKm > 0
        ? z1Summary.distanceKm
        : Number(((z1DurationMin * 60) / 705).toFixed(1));

    const z1Guidance = buildPatternGuidance({
      pattern: 'recovery',
      baseCadenceSpm: resolveEasyBaseCadence(original),
      durationMin: z1DurationMin,
      distanceKm: z1DistanceKm,
    });
    const nextSession: PlanSession = {
      ...original,
      kind: 'recovery',
      zone: 'easy',
      name: 'Recovery Walk / Jog Ringan Z1',
      durationMin: z1DurationMin,
      distanceKm: z1DistanceKm,
      hr: z1Hr,
      pace: [660, 750],
      ...z1Guidance,
      structuredSteps: z1Blocks,
      steps: [
        '3 menit pemanasan jalan santai & mobilitas engkel',
        `${mainMin} menit jalan cepat / jog ringan Zona 1 (${z1Hr[0]}–${z1Hr[1]} bpm)`,
        '3 menit pendinginan jalan santai & peregangan ringan',
      ],
      note: `${SLEEP_PENDEK_NOTE} Tanpa pengulangan atau interval berat.`,
      ...(original.kind !== 'recovery' ? { convertedFrom: original.kind } : {}),
    };
    stripGuidanceFields(nextSession, false);

    return {
      session: nextSession,
      mode: 'recovery_z1',
      badgeText: `Mode Pemulihan Z1 · Maks ${z1DurationMin} mnt · ${z1Hr[0]}–${z1Hr[1]} bpm`,
      noteText: SLEEP_PENDEK_NOTE,
    };
  }

  // ── Opsi 2: Kurang (5–6 jam) → Penyesuaian Moderat -20% & Target HR -5 bpm ──
  const baseHr: [number, number] =
    original.hr ??
    hrRange(original.zone ?? (original.kind === 'speed' ? 'interval' : 'easy'), maxHr) ?? [
      125, 145,
    ];
  const cutDurationMin =
    original.durationMin != null ? Math.max(10, Math.round(original.durationMin * 0.8)) : null;
  const cutDistanceKm =
    original.distanceKm != null
      ? Math.max(0.5, Number((original.distanceKm * 0.8).toFixed(1)))
      : null;

  const LIGHT_CONVERT_PATTERNS = new Set<PlanSessionPattern>([
    'vo2max',
    'tempo',
    'race_pace',
    'easy_strides',
    'cadence',
    'strides',
  ]);
  if (original.sessionPattern != null && LIGHT_CONVERT_PATTERNS.has(original.sessionPattern)) {
    const hrZones = resolveAdaptationHrZones(profile, workouts);
    const variant = buildSessionVariant({
      original,
      mode: 'light',
      hrZones,
    });
    const nextSession: PlanSession = {
      ...variant,
      note: variant.note ? `${SLEEP_MODERATE_NOTE} ${variant.note}` : SLEEP_MODERATE_NOTE,
    };
    const hrBadgeMax = nextSession.hr?.[1] ?? baseHr[1];
    return {
      session: nextSession,
      mode: 'moderate_cut',
      badgeText: `Penyesuaian Moderat -20% · Target HR maks ${hrBadgeMax} bpm`,
      noteText: SLEEP_MODERATE_NOTE,
    };
  }

  const isQuality = isSessionQualityOrHard(original);
  const hasRepeatBlock = Boolean(original.structuredSteps?.some((b) => b.type === 'repeat'));

  if (isQuality && !hasRepeatBlock) {
    // Sesi berat non-interval → konversi penuh ke Easy Run Z2 (-20% & HR -5 bpm) dengan panduan & metrik disinkronkan
    const z2Preset = calcHrZonePresetRange(2, maxHr, restHr);
    const z1Preset = calcHrZonePresetRange(1, maxHr, restHr);
    const z2Base: [number, number] = z2Preset ? [z2Preset.min, z2Preset.max] : [128, 144];
    const z1Base: [number, number] = z1Preset ? [z1Preset.min, z1Preset.max] : [115, 128];
    const z2CutHr = lowerHrUpperBy5(z2Base);
    const easyPace = deriveEasyPaceRange(original);
    const fallbackPaceMid = getFallbackPaceSecPerKm(original, easyPace);
    const z2DurationTarget = cutDurationMin ?? 24;
    const z2Blocks: WorkoutBlock[] = buildEasyConversionBlocks(
      `sleep-z2-${original.date}`,
      z2DurationTarget,
      z1Base,
      z2CutHr,
      easyPace,
      'Easy Run Z2 ringan (adaptasi kurang tidur)',
    );
    const summary = summarizeWorkout(z2Blocks, maxHr, restHr, fallbackPaceMid);
    const z2Duration = summary.durationMin > 0 ? summary.durationMin : z2DurationTarget;
    const z2Distance =
      summary.distanceKm > 0
        ? summary.distanceKm
        : cutDistanceKm ?? Math.max(1.2, Number((z2Duration * 0.1).toFixed(1)));
    const easyGuidance = buildPatternGuidance({
      pattern: 'easy',
      baseCadenceSpm: resolveEasyBaseCadence(original),
      durationMin: z2Duration,
      distanceKm: z2Distance,
    });

    const nextSession: PlanSession = {
      ...original,
      kind: 'recovery',
      zone: 'easy',
      name: `Easy Run Z2 · ${z2Duration} mnt`,
      durationMin: z2Duration,
      distanceKm: z2Distance,
      hr: z2CutHr,
      ...easyGuidance,
      structuredSteps: z2Blocks,
      steps:
        summary.steps.length > 0
          ? summary.steps
          : [`${z2Duration} menit Easy Run Z2 (${z2CutHr[0]}–${z2CutHr[1]} bpm)`],
      note: SLEEP_MODERATE_NOTE,
      convertedFrom: original.kind,
    };
    if (easyPace) {
      nextSession.pace = easyPace;
    } else {
      delete nextSession.pace;
    }
    stripGuidanceFields(nextSession, false);

    return {
      session: nextSession,
      mode: 'moderate_cut',
      badgeText: `Penyesuaian Moderat -20% · Target HR -5 bpm (${z2CutHr[0]}–${z2CutHr[1]} bpm)`,
      noteText: SLEEP_MODERATE_NOTE,
    };
  }

  const adjustedHr = lowerHrUpperBy5(baseHr);
  let nextName = original.name;
  let adjustedBlocks: WorkoutBlock[] | undefined;

  if (original.structuredSteps && original.structuredSteps.length > 0) {
    let firstOldRepeat: number | null = null;
    let firstNewRepeat: number | null = null;

    adjustedBlocks = original.structuredSteps.map((block): WorkoutBlock => {
      if (block.type === 'repeat') {
        const nextCount = reduceRepeatCount(block.count);
        if (firstOldRepeat == null) {
          firstOldRepeat = block.count;
          firstNewRepeat = nextCount;
        }
        const nextSteps = block.steps.map((sub) => adjustStepHrLower5(sub, maxHr, restHr));
        const repeatBlock: RepeatBlock = {
          ...block,
          count: nextCount,
          steps: nextSteps,
        };
        return repeatBlock;
      }
      const scaled = scaleStepDurationOrDistance(block, 0.8);
      return adjustStepHrLower5(scaled, maxHr, restHr);
    });

    if (firstOldRepeat != null && firstNewRepeat != null && firstOldRepeat !== firstNewRepeat) {
      const re = new RegExp(`\\b${firstOldRepeat}\\s*[×x]`, 'i');
      if (re.test(nextName)) {
        nextName = nextName.replace(re, `${firstNewRepeat}×`);
      }
    }
  } else if (cutDurationMin != null) {
    adjustedBlocks = buildCompactGarminBlocks(
      `sleep-mod-${original.date}`,
      cutDurationMin,
      adjustedHr,
      `Volume -20% & target HR maks ${adjustedHr[1]} bpm`,
    );
  }

  const fallbackPaceMid = getFallbackPaceSecPerKm(original, deriveEasyPaceRange(original));
  const blockSummary = adjustedBlocks
    ? summarizeWorkout(adjustedBlocks, maxHr, restHr, fallbackPaceMid)
    : null;
  const finalDurationMin =
    blockSummary && blockSummary.durationMin > 0
      ? blockSummary.durationMin
      : cutDurationMin ?? null;
  const finalDistanceKm =
    blockSummary && blockSummary.distanceKm > 0
      ? blockSummary.distanceKm
      : cutDistanceKm ?? null;
  const finalSteps =
    adjustedBlocks && adjustedBlocks.length > 0
      ? (blockSummary?.steps ?? original.steps)
      : original.steps;

  const nextSession: PlanSession = {
    ...original,
    name: nextName,
    durationMin: finalDurationMin,
    distanceKm: finalDistanceKm,
    hr: adjustedHr,
    ...(adjustedBlocks ? { structuredSteps: adjustedBlocks } : {}),
    steps: finalSteps,
    note: original.note ? `${SLEEP_MODERATE_NOTE} ${original.note}` : SLEEP_MODERATE_NOTE,
  };
  delete nextSession.adjDurationMin;

  return {
    session: nextSession,
    mode: 'moderate_cut',
    badgeText: `Penyesuaian Moderat -20% · Target HR -5 bpm (${adjustedHr[0]}–${adjustedHr[1]} bpm)`,
    noteText: SLEEP_MODERATE_NOTE,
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
  if (cond === 'cukup' || cond === 'adequate') return 'adequate';
  if (cond === 'kurang' || cond === 'low') return 'low';
  return 'short';
}

export function sleepStatusToCondition(status: SleepStatus | SleepCondition): SleepCondition {
  if (status === 'adequate' || status === 'cukup') return 'cukup';
  if (status === 'low' || status === 'kurang') return 'kurang';
  return 'pendek';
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
  if (session.manualLocked === true) return true;
  if (session.kind === 'race') return true;
  if (session.checkpointId) return true;
  if (
    workouts.some(
      (w) =>
        w.linkedScheduleId === session.id ||
        (w.workoutType !== 'walk' && isoFromLocal(w.date) === session.date),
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
          w.linkedScheduleId === s.id ||
          (w.workoutType !== 'walk' && isoFromLocal(w.date) === s.date),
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

export function computeSleepDebtStatus(
  sleepHistory: Readonly<Record<IsoDate, SleepStatus>> | undefined,
  refDateIso: IsoDate,
  overrideTodayStatus?: SleepStatus | null,
): SleepDebtStatus {
  const map: Record<IsoDate, SleepStatus> = { ...(sleepHistory ?? {}) };
  if (overrideTodayStatus) {
    map[refDateIso] = overrideTodayStatus;
  }
  const refDn = dayNum(refDateIso);

  let lowOrShortLast3Days = 0;
  for (let d = 0; d < 3; d++) {
    const val = map[addDays(refDateIso, -d)];
    if (val === 'low' || val === 'short') lowOrShortLast3Days++;
  }

  let shortLast7Days = 0;
  for (let d = 0; d < 7; d++) {
    const val = map[addDays(refDateIso, -d)];
    if (val === 'short') shortLast7Days++;
  }

  // Fallback jika ada key di luar rentang -6..0 yang valid secara kronologis
  void refDn;

  return {
    lowOrShortLast3Days,
    shortLast7Days,
    sleepDebtActive: lowOrShortLast3Days >= 2,
    chronicShortSleep: shortLast7Days >= 3,
  };
}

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
    .replace(/\s*[\+&]\s*strides?\b/gi, '')
    .replace(/,\s*strides?\b/gi, '')
    .replace(/\bstrides?\b/gi, '')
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

function estimateSingleStepSeconds(st: SingleStep): number {
  if (st.durationType === 'time' && st.durationValue != null) {
    return Math.max(30, st.durationValue);
  }
  if (st.durationType === 'distance' && st.durationValue != null) {
    return Math.max(60, Math.round((st.durationValue / 1000) * 390));
  }
  return 180;
}

function formatLightZoneLabel(
  targetHr: [number, number],
  hrZones: AdaptationHrZones,
): string {
  if (
    targetHr[0] === hrZones.z1Range[0] &&
    targetHr[1] === hrZones.z1Range[1]
  ) {
    return `Z1 (${targetHr[0]}–${targetHr[1]} bpm)`;
  }
  if (
    targetHr[0] === hrZones.z2Range[0] &&
    targetHr[1] === hrZones.z2Range[1]
  ) {
    return `Z2 (${targetHr[0]}–${targetHr[1]} bpm)`;
  }
  return `Z1–Z2 (${targetHr[0]}–${targetHr[1]} bpm)`;
}

function ensureWarmupCooldownStages(
  blocks: WorkoutBlock[],
  prefix: string,
  hrZones: AdaptationHrZones,
  mainTargetHr: [number, number],
  fallbackMinutes: number,
  fallbackMainNote?: string,
): WorkoutBlock[] {
  const out = [...blocks];
  const hasRun = out.some(
    (b) => (b.type === 'step' && b.kind === 'run') || b.type === 'repeat',
  );
  if (!hasRun) {
    return buildCompactGarminBlocks(
      prefix,
      fallbackMinutes,
      mainTargetHr,
      fallbackMainNote,
    );
  }

  const hasWarmup = out.some((b) => b.type === 'step' && b.kind === 'warmup');
  const hasCooldown = out.some((b) => b.type === 'step' && b.kind === 'cooldown');
  const warmCoolSec = fallbackMinutes <= 25 ? 180 : 300;

  if (!hasWarmup) {
    out.unshift({
      id: `${prefix}-w`,
      type: 'step',
      kind: 'warmup',
      durationType: 'time',
      durationValue: warmCoolSec,
      targetType: 'custom_hr',
      hrRange: hrZones.z1Range,
      note: 'Pemanasan jalan santai & mobilitas berdiri',
    });
  }
  if (!hasCooldown) {
    out.push({
      id: `${prefix}-c`,
      type: 'step',
      kind: 'cooldown',
      durationType: 'time',
      durationValue: warmCoolSec,
      targetType: 'custom_hr',
      hrRange: hrZones.z1Range,
      note: 'Pendinginan jalan santai & peregangan betis ringan',
    });
  }
  return out;
}

function adaptBlocksForLightMode(input: {
  blocks: ReadonlyArray<WorkoutBlock>;
  sessionName: string;
  sessionKind: PlanSession['kind'];
  hrZones: AdaptationHrZones;
  targetHr: [number, number];
  mainRatio: number;
  severeRecovery: boolean;
  stripStrides: boolean;
  flattenCadenceRepeats?: boolean;
  prefix: string;
  easyPace?: [number, number] | null;
}): {
  blocks: WorkoutBlock[];
  removedStrides: boolean;
  repeatChange: { from: number; to: number | null } | null;
} {
  const out: WorkoutBlock[] = [];
  let removedStrides = false;
  let repeatChange: { from: number; to: number | null } | null = null;
  const warmCoolScale = input.mainRatio < 0.7 ? 0.75 : 0.85;

  for (const block of input.blocks) {
    if (block.type === 'repeat') {
      if (input.stripStrides && isStridesRepeatBlock(block, input.sessionName)) {
        removedStrides = true;
        continue;
      }

      const keptSubSteps = block.steps.filter((st) => {
        if (input.stripStrides && st.note && STRIDE_RE.test(st.note)) {
          removedStrides = true;
          return false;
        }
        return true;
      });
      if (keptSubSteps.length === 0) continue;

      if (input.severeRecovery || input.flattenCadenceRepeats) {
        const repeatSec = keptSubSteps.reduce(
          (sum, st) => sum + estimateSingleStepSeconds(st),
          0,
        ) * block.count;
        const ratio = input.severeRecovery ? 0.6 : input.mainRatio;
        const easyMainSec = Math.max(300, Math.round((repeatSec * ratio) / 60) * 60);
        const origWorkNote = keptSubSteps.find((st) => st.kind === 'run' && st.note)?.note;
        if (!repeatChange) {
          repeatChange = { from: block.count, to: null };
        }
        out.push({
          id: `${block.id}-easy`,
          type: 'step',
          kind: 'run',
          durationType: 'time',
          durationValue: easyMainSec,
          targetType: 'custom_hr',
          hrRange: input.targetHr,
          ...(input.easyPace ? { paceRange: input.easyPace } : {}),
          note: input.flattenCadenceRepeats
            ? 'Easy run kontinu (pengganti blok kadens untuk mode ringan)'
            : origWorkNote
              ? `Easy / Run-Walk terkontrol (${origWorkNote})`
              : 'Easy / Run-Walk santai (pengganti repetisi keras untuk pemulihan)',
        });
        continue;
      }

      const nextCount = block.count > 1 ? reduceRepeatCount(block.count) : block.count;
      if (!repeatChange && nextCount !== block.count) {
        repeatChange = { from: block.count, to: nextCount };
      }

      const adaptedSubSteps = keptSubSteps.map((st): SingleStep => {
        if (st.kind === 'run') {
          const scaled =
            st.durationType === 'time' && (st.durationValue ?? 0) >= 240
              ? scaleStepDurationOrDistance(st, 0.85)
              : st;
          return sanitizeLightStep(scaled, input.targetHr, input.easyPace);
        }
        return sanitizeLightStep(st, input.hrZones.z1Range);
      });

      out.push({
        ...block,
        count: nextCount,
        steps: adaptedSubSteps,
      });
      continue;
    }

    if (input.stripStrides && block.note && STRIDE_RE.test(block.note)) {
      removedStrides = true;
      continue;
    }

    if (block.kind === 'warmup' || block.kind === 'cooldown') {
      const scaledWarmCool =
        block.durationType === 'time' && (block.durationValue ?? 0) > 300
          ? {
              ...block,
              durationValue: Math.max(
                180,
                Math.round(((block.durationValue ?? 300) * warmCoolScale) / 60) * 60,
              ),
            }
          : block;
      out.push(sanitizeLightStep(scaledWarmCool, input.hrZones.z1Range));
      continue;
    }

    const scaled = scaleStepDurationOrDistance(block, input.mainRatio);
    out.push(
      scaled.kind === 'run'
        ? sanitizeLightStep(scaled, input.targetHr, input.easyPace)
        : sanitizeLightStep(scaled, input.hrZones.z1Range),
    );
  }

  return { blocks: out, removedStrides, repeatChange };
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

function sanitizeLightStep(
  step: SingleStep,
  hrRange: [number, number],
  easyPace?: [number, number] | null,
): SingleStep {
  const cleaned: SingleStep = {
    ...step,
    targetType: 'custom_hr',
    hrRange,
  };
  delete cleaned.hrZone;
  delete cleaned.paceRange;
  delete cleaned.cadenceRange;
  delete cleaned.rpeRange;
  delete cleaned.ignoreHr;
  delete cleaned.instruction;
  if (step.kind === 'run' && easyPace) {
    cleaned.paceRange = easyPace;
  }
  if (cleaned.note && STALE_NOTE_LINE_RE.test(cleaned.note)) {
    delete cleaned.note;
  }
  return cleaned;
}

function buildEasyConversionBlocks(
  prefix: string,
  totalMinutes: number,
  z1HrRange: [number, number],
  mainHrRange: [number, number],
  easyPace: [number, number] | null,
  mainNote: string,
): WorkoutBlock[] {
  const safeMin = Math.max(10, Math.round(totalMinutes));
  const warmMin = safeMin >= 28 ? 4 : safeMin >= 16 ? 3 : 2;
  const coolMin = safeMin >= 28 ? 4 : safeMin >= 16 ? 3 : 2;
  const mainMin = Math.max(6, safeMin - warmMin - coolMin);
  return [
    {
      id: `${prefix}-w`,
      type: 'step',
      kind: 'warmup',
      durationType: 'time',
      durationValue: warmMin * 60,
      targetType: 'custom_hr',
      hrRange: z1HrRange,
      note: 'Pemanasan jalan santai & mobilitas berdiri',
    },
    {
      id: `${prefix}-m`,
      type: 'step',
      kind: 'run',
      durationType: 'time',
      durationValue: mainMin * 60,
      targetType: 'custom_hr',
      hrRange: mainHrRange,
      ...(easyPace ? { paceRange: easyPace } : {}),
      note: mainNote,
    },
    {
      id: `${prefix}-c`,
      type: 'step',
      kind: 'cooldown',
      durationType: 'time',
      durationValue: coolMin * 60,
      targetType: 'custom_hr',
      hrRange: z1HrRange,
      note: 'Pendinginan jalan santai & peregangan betis ringan',
    },
  ];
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
 * - `'light'`: minimal 15 menit (jika asli >=15m), pertahankan Pemanasan -> Inti -> Pendinginan,
 *   sesuaikan beban & repetisi secara proporsional, kunci Z1–Z2 Karvonen, pertahankan catatan teknik & tampilkan perbandingan
 * - `'rest'`: `kind: 'rest'`, `name: 'Rest (Istirahat)'`, `durationMin: 0`, `distanceKm: 0`, `structuredSteps: []`,
 *   dengan panduan pemulihan aktif terstruktur pada `steps` & `note`
 */
export function buildSessionVariant(input: {
  original: PlanSession;
  mode: SleepAdaptationMode;
  hrZones: AdaptationHrZones;
  severeRecovery?: boolean;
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
  const origDur = cleanOrig.adjDurationMin ?? cleanOrig.durationMin;
  const origKm = cleanOrig.distanceKm;
  const enforceMin15 = origDur == null || origDur >= 15;
  const isHard = isHardPatternOrKind(cleanOrig);
  const isLong = !isHard && cleanOrig.kind === 'long';
  const easyPace = deriveEasyPaceRange(cleanOrig);
  const fallbackPaceMid = getFallbackPaceSecPerKm(cleanOrig, easyPace);
  const baseCadenceSpm = resolveEasyBaseCadence(cleanOrig);

  const clampMin15 = (val: number) => (enforceMin15 ? Math.max(15, val) : Math.max(5, val));
  const targetHr: [number, number] = isHard
    ? severeRecovery
      ? input.hrZones.z1z2Range
      : input.hrZones.z2Range
    : severeRecovery
      ? input.hrZones.z1Range
      : input.hrZones.z1z2Range;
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

  const mainRatio = isHard
    ? severeRecovery
      ? 0.62
      : 0.75
    : isLong
      ? severeRecovery
        ? 0.68
        : 0.78
      : severeRecovery
        ? 0.6
        : 0.88;

  let nextKind = cleanOrig.kind;
  let nextName = stripStridesFromName(cleanOrig.name);
  let nextDurationMin: number;
  let nextDistanceKm: number | null;
  let nextConvertedFrom = cleanOrig.convertedFrom;
  let nextBlocks: WorkoutBlock[];
  let removedStrides = origHasStrides;
  let repeatChange: { from: number; to: number | null } | null = null;
  let nextPattern: PlanSessionPattern;

  const fallbackMainHint = isHard
    ? severeRecovery
      ? `Easy / Run-Walk ${zoneLabel} santai (pengganti sesi berat)`
      : `Easy Run terkontrol di ${zoneLabel} (tanpa interval/lonjakan intensitas)`
    : isLong
      ? `Long Run dipendekkan proporsional di ${zoneLabel}`
      : severeRecovery
        ? 'Jog ringan atau jalan cepat Zona 1 tanpa strides'
        : `Easy Run ringan ${zoneLabel} tanpa strides`;

  const origNonStrideStepNotes =
    isHard || isLong
      ? []
      : stripStridesFromSteps(cleanOrig.steps)
          .filter(
            (line) =>
              !/pemanasan|warmup|pendinginan|cooldown/i.test(line) &&
              !STALE_NOTE_LINE_RE.test(line),
          )
          .slice(0, 2);

  if (isHard) {
    // Konversi penuh sesi berat (VO2max / Tempo / Race Pace / TT / Gladi Resik) ke Easy atau Recovery.
    nextKind = 'recovery';
    nextConvertedFrom = cleanOrig.kind;
    nextPattern = severeRecovery ? 'recovery' : 'easy';
    const targetDur = clampMin15(
      origDur != null ? Math.round(origDur * mainRatio) : severeRecovery ? 20 : 24,
    );
    nextBlocks = buildEasyConversionBlocks(
      `sleep-light-${cleanOrig.date}`,
      targetDur,
      input.hrZones.z1Range,
      targetHr,
      easyPace,
      fallbackMainHint,
    );
    const blockSummary = summarizeWorkout(
      nextBlocks,
      input.hrZones.maxHr,
      input.hrZones.restHr,
      fallbackPaceMid,
    );
    nextDurationMin = blockSummary.durationMin > 0 ? blockSummary.durationMin : targetDur;
    nextDistanceKm =
      blockSummary.distanceKm > 0
        ? blockSummary.distanceKm
        : Math.max(1.2, Number(((nextDurationMin * 60) / fallbackPaceMid / 1000).toFixed(1)));
    nextName = severeRecovery
      ? `Recovery Z1–Z2 · ${Math.round(nextDurationMin)} mnt`
      : `Easy Run Z2 · ${Math.round(nextDurationMin)} mnt`;
  } else if (isLong) {
    nextPattern = severeRecovery ? 'recovery' : 'long';
    const targetDur = clampMin15(origDur != null ? Math.round(origDur * mainRatio) : 35);
    if (!/ringan/i.test(nextName)) {
      nextName = `${nextName} Ringan Z1–Z2`;
    }
    const adapted = cleanOrig.structuredSteps?.length
      ? adaptBlocksForLightMode({
          blocks: cleanOrig.structuredSteps,
          sessionName: cleanOrig.name,
          sessionKind: cleanOrig.kind,
          hrZones: input.hrZones,
          targetHr,
          mainRatio,
          severeRecovery,
          stripStrides: true,
          prefix: `sleep-light-${cleanOrig.date}`,
          easyPace,
        })
      : null;
    if (adapted) {
      removedStrides = removedStrides || adapted.removedStrides;
      repeatChange = adapted.repeatChange;
    }
    nextBlocks =
      adapted && adapted.blocks.length > 0
        ? ensureWarmupCooldownStages(
            adapted.blocks,
            `sleep-light-${cleanOrig.date}`,
            input.hrZones,
            targetHr,
            targetDur,
            fallbackMainHint,
          )
        : buildEasyConversionBlocks(
            `sleep-light-${cleanOrig.date}`,
            targetDur,
            input.hrZones.z1Range,
            targetHr,
            easyPace,
            fallbackMainHint,
          );
    const blockSummary = summarizeWorkout(
      nextBlocks,
      input.hrZones.maxHr,
      input.hrZones.restHr,
      fallbackPaceMid,
    );
    nextDurationMin = blockSummary.durationMin > 0 ? blockSummary.durationMin : targetDur;
    nextDistanceKm =
      blockSummary.distanceKm > 0
        ? blockSummary.distanceKm
        : origKm != null
          ? Math.max(2.0, Math.round(origKm * mainRatio * 10) / 10)
          : null;
  } else {
    // recovery / easy / easy_strides / cadence / strides
    nextPattern =
      severeRecovery || cleanOrig.sessionPattern === 'recovery' ? 'recovery' : 'easy';
    const targetDur = clampMin15(
      origDur != null
        ? severeRecovery
          ? Math.min(25, Math.round(origDur * mainRatio))
          : Math.round(origDur * mainRatio)
        : severeRecovery
          ? 20
          : 25,
    );
    if (severeRecovery) {
      nextName = /ringan|pemulihan/i.test(nextName) ? nextName : `${nextName} · Pemulihan Z1`;
    } else if (!/ringan/i.test(nextName)) {
      nextName = `${nextName} Ringan`;
    }
    const adapted = cleanOrig.structuredSteps?.length
      ? adaptBlocksForLightMode({
          blocks: cleanOrig.structuredSteps,
          sessionName: cleanOrig.name,
          sessionKind: cleanOrig.kind,
          hrZones: input.hrZones,
          targetHr,
          mainRatio,
          severeRecovery,
          stripStrides: true,
          flattenCadenceRepeats: cleanOrig.sessionPattern === 'cadence',
          prefix: `sleep-light-${cleanOrig.date}`,
          easyPace,
        })
      : null;
    if (adapted) {
      removedStrides = removedStrides || adapted.removedStrides;
      repeatChange = adapted.repeatChange;
    }
    const mainNote =
      origNonStrideStepNotes.length > 0
        ? `${fallbackMainHint} · ${origNonStrideStepNotes[0]}`
        : fallbackMainHint;
    nextBlocks =
      adapted && adapted.blocks.length > 0
        ? ensureWarmupCooldownStages(
            adapted.blocks,
            `sleep-light-${cleanOrig.date}`,
            input.hrZones,
            targetHr,
            targetDur,
            mainNote,
          )
        : buildEasyConversionBlocks(
            `sleep-light-${cleanOrig.date}`,
            targetDur,
            input.hrZones.z1Range,
            targetHr,
            easyPace,
            mainNote,
          );
    const blockSummary = summarizeWorkout(
      nextBlocks,
      input.hrZones.maxHr,
      input.hrZones.restHr,
      fallbackPaceMid,
    );
    nextDurationMin = blockSummary.durationMin > 0 ? blockSummary.durationMin : targetDur;
    nextDistanceKm =
      blockSummary.distanceKm > 0
        ? blockSummary.distanceKm
        : origKm != null
          ? Math.max(1.0, Math.round(origKm * mainRatio * 10) / 10)
          : null;
  }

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

  // Ringkasan perubahan eksplisit (durasi / jarak / repetisi / strides / zona HR)
  const diffParts: string[] = [];
  if (isHard) {
    diffParts.push(
      nextPattern === 'recovery'
        ? 'Dialihkan penuh ke Recovery Z1–Z2'
        : 'Dialihkan penuh ke Easy Run Z2',
    );
  }
  if (origDur != null && Math.round(origDur) !== Math.round(nextDurationMin)) {
    diffParts.push(`Durasi ${Math.round(origDur)} mnt → ${Math.round(nextDurationMin)} mnt`);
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
        : `Inti ${repeatChange.from} rep → Easy/Run-Walk`,
    );
  }
  if (removedStrides) {
    diffParts.push('Strides dihilangkan');
  }
  diffParts.push(`HR dijaga di ${zoneLabel}`);

  const changeComparison = `Catatan: Penyesuaian Ringan — ${diffParts.join(' · ')}.`;
  const safeExtraNotes = isHard || isLong ? [] : filterSafeEasyNoteLines(cleanOrig.note);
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
  sleepStatus: SleepStatus;
  targetSession: PlanSession;
  sleepDebt: SleepDebtStatus;
  dualGuard: DualGuardAcwrResult;
}): SleepModeDecision {
  const { sleepStatus, targetSession, sleepDebt, dualGuard } = input;

  if (targetSession.kind === 'race') {
    const needsWarn = sleepStatus !== 'adequate' || dualGuard.isRealOverload;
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
    // Eskalasi bertahap: bila ACWR masih <= 1,60, tidur cukup, atau sesi bukan intensitas tinggi -> sarankan Ringan (light) lebih dulu
    if (peak <= 1.6 || sleepStatus === 'adequate' || !isKeySession) {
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
      return {
        mode: 'light',
        allowSwap: false,
        severeRecovery: sleepDebt.sleepDebtActive,
        reason: sleepDebt.sleepDebtActive
          ? 'Tidur 5–6 jam dengan utang tidur 3 hari aktif: sesi kunci diturunkan ke Z1–Z2 ringan.'
          : 'Tidur 5–6 jam: sesi kunci diringankan ke Easy Z1–Z2 tanpa beban intensitas tinggi.',
      };
    }
    return {
      mode: 'light',
      allowSwap: false,
      severeRecovery: sleepDebt.sleepDebtActive,
      reason: sleepDebt.sleepDebtActive
        ? 'Utang tidur ≥2 hari (3 hari terakhir): Easy Run dipangkas ringan & dikunci Z1–Z2.'
        : 'Tidur 5–6 jam: Easy Run diringankan -12% di Z1–Z2 tanpa strides.',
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
    reason =
      'Tidur pendek (<5 jam): sesi diringankan ke Pemulihan Z1 (min 15 mnt) tanpa hutang km.';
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
  if (s.manualLocked === true) return true;
  if (isSessionCompletedOrSkipped(s, doneMap, s.id)) return true;
  return workouts.some(
    (w) =>
      w.linkedScheduleId === s.id ||
      (w.workoutType !== 'walk' && isoFromLocal(w.date) === s.date),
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
    workouts.some((w) => w.workoutType !== 'walk' && isoFromLocal(w.date) === dateIso);
  const isCompletedOrRecorded = (s: PlanSession): boolean =>
    isSessionCompletedOrSkipped(s, state.done, s.id) ||
    workouts.some((w) => w.linkedScheduleId === s.id) ||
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
  const normalizedSleep: SleepStatus = input.sleepStatus
    ? sleepConditionToStatus(input.sleepStatus)
    : 'adequate';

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
  } else if (targetSession.manualLocked) {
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

  if (targetSession.manualLocked) {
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

  const effectiveSleep: SleepStatus =
    normalizedInputSleep ?? workingState.sleepHistory?.[input.todayIso] ?? 'adequate';

  const autoDecision = decideSleepAdaptationMode({
    sleepStatus: effectiveSleep,
    targetSession: canonicalOriginal,
    sleepDebt,
    dualGuard,
  });

  const targetMode: SleepAdaptationMode = input.modeOverride ?? autoDecision.mode;
  const source: SleepAdaptationMeta['source'] = input.modeOverride ? 'manual_override' : 'auto';

  if (targetMode === 'normal') {
    return {
      state: workingState,
      changed: reverted.revertedAny || workingState !== input.state,
      targetDate,
      mode: 'normal',
      adaptedSession: restoredForReturn,
      swappedWithDate: null,
      reason: input.modeOverride ? 'Mode dikembalikan ke jadwal Normal.' : autoDecision.reason,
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

  let finalReason = input.modeOverride
    ? targetMode === 'light'
      ? 'Mode Ringan dipilih manual: beban dipangkas ke Z1–Z2 tanpa strides.'
      : swappedWithDate
        ? `Mode Rest dipilih manual: hari ini istirahat & sesi kunci digeser ke ${swappedWithDate}.`
        : 'Mode Rest dipilih manual: hari ini istirahat penuh tanpa hutang km.'
    : autoDecision.reason;

  if (!input.modeOverride && targetMode === 'rest' && autoDecision.allowSwap) {
    finalReason = swappedWithDate
      ? `Tidur pendek (<5 jam): hari ini Rest & sesi kunci dipindah aman ke ${swappedWithDate} (tanpa hutang km).`
      : 'Tidur pendek (<5 jam): tidak ada slot swap aman (+1..+3 hr, ≥48j, >H-4); dialihkan ke Rest tanpa hutang km.';
  }

  const variant = buildSessionVariant({
    original: canonicalOriginal,
    mode: targetMode,
    hrZones,
    severeRecovery: autoDecision.severeRecovery,
  });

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
    if (input.mode === 'rest') {
      targetSessionTrimp = 0;
    } else if (input.mode === 'normal') {
      targetSessionTrimp = estimatePlannedSessionTrimpV2(
        canonical,
        hrBounds,
        input.easyPaceSecPerKm,
      );
    } else {
      const normalTrimp = estimatePlannedSessionTrimpV2(
        canonical,
        hrBounds,
        input.easyPaceSecPerKm,
      );
      const lightVariant = buildSessionVariant({
        original: canonical,
        mode: 'light',
        hrZones,
        severeRecovery: input.severeRecovery,
      });
      const rawLightTrimp = estimatePlannedSessionTrimpV2(
        lightVariant,
        hrBounds,
        input.easyPaceSecPerKm,
      );
      if (lightVariant.hr && normalTrimp > 0) {
        const durMin = lightVariant.adjDurationMin ?? lightVariant.durationMin ?? 20;
        const midHr = Math.round((lightVariant.hr[0] + lightVariant.hr[1]) / 2);
        const hrWeightedTrimp = calcZoneWeightedTrimpV2(
          {
            durationSec: Math.round(durMin * 60),
            workoutType: lightVariant.kind === 'long' ? 'long_run' : 'easy',
            avgHr: midHr,
            hrZonePct: undefined,
            laps: [],
            rpe: null,
          },
          hrBounds,
        );
        targetSessionTrimp = Math.min(rawLightTrimp, hrWeightedTrimp, normalTrimp * 0.85);
      } else {
        targetSessionTrimp = rawLightTrimp;
      }
      targetSessionTrimp = normalTrimp > 0 ? Math.min(targetSessionTrimp, normalTrimp) : 0;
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

  const evalIdx =
    input.targetSession && targetOffset >= 0 && targetOffset < sim.length
      ? targetOffset
      : sim.length - 1;
  const projectedAcwr = sim[evalIdx]?.ewmaAcwr ?? projectedEndAcwr;
  const endClass = classifyAcwrWithFloor(projectedAcwr, sim[evalIdx]?.ewmaChronic ?? workloadV2.ewmaChronic);

  return {
    startAcwr,
    projectedAcwr,
    projectedEndAcwr,
    targetDayTrimp: Math.round(targetSessionTrimp * 10) / 10,
    endZone: endClass.zone,
    endZoneLabel: endClass.zoneLabel,
  };
}
