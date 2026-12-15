// Mesin penyesuaian dinamis target latihan & blok Garmin berdasarkan kondisi tidur hari ini.
import type { SleepCondition } from '../analytics/engineV2Types.ts';
import { isSessionQualityOrHard } from '../analytics/engineV2Readiness.ts';
import type { UserProfile, Workout } from '../analytics/types.ts';
import { tanakaMaxHr } from '../analytics/workload.ts';
import { calcHrZonePresetRange, hrRange, resolveMaxHr, zoneRestingHr } from './hrZones.ts';
import { dayNum } from './scheduleDates.ts';
import type { IsoDate } from './scheduleDates.ts';
import type { ScheduleState } from './scheduleMutations.ts';
import type { PlanSession, SleepBaselineSnapshot } from './scheduleTemplates.ts';
import {
  getZoneBpm,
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
    (profile.age > 0 ? tanakaMaxHr(profile.age) : 195)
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
    const zRange = getZoneBpm(step.hrZone, maxHr, restHr);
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
    const z1DistanceKm =
      original.distanceKm != null && original.distanceKm < 1.8 ? 1.8 : 1.9;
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

    const nextSession: PlanSession = {
      ...original,
      kind: 'recovery',
      zone: 'easy',
      name: 'Recovery Walk / Jog Ringan Z1',
      durationMin: z1DurationMin,
      distanceKm: z1DistanceKm,
      hr: z1Hr,
      pace: [660, 750],
      structuredSteps: z1Blocks,
      steps: [
        '3 menit pemanasan jalan santai & mobilitas engkel',
        `${mainMin} menit jalan cepat / jog ringan Zona 1 (${z1Hr[0]}–${z1Hr[1]} bpm)`,
        '3 menit pendinginan jalan santai & peregangan ringan',
      ],
      note: `${SLEEP_PENDEK_NOTE} Tanpa pengulangan atau interval berat.`,
      ...(original.kind !== 'recovery' ? { convertedFrom: original.kind } : {}),
    };
    delete nextSession.adjDurationMin;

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

  const isQuality = isSessionQualityOrHard(original);
  const hasRepeatBlock = Boolean(original.structuredSteps?.some((b) => b.type === 'repeat'));

  if (isQuality && !hasRepeatBlock) {
    // Sesi berat non-interval → konversi ke Easy Run-Walk Z2 ringan (-20% & HR -5 bpm)
    const z2Preset = calcHrZonePresetRange(2, maxHr, restHr);
    const z2Base: [number, number] = z2Preset ? [z2Preset.min, z2Preset.max] : [128, 144];
    const z2CutHr = lowerHrUpperBy5(z2Base);
    const z2Duration = cutDurationMin ?? 24;
    const z2Distance =
      cutDistanceKm ?? Math.max(1.2, Number((z2Duration * 0.1).toFixed(1)));
    const z2Blocks = buildCompactGarminBlocks(
      `sleep-z2-${original.date}`,
      z2Duration,
      z2CutHr,
      'Easy Run-Walk Z2 ringan (adaptasi kurang tidur)',
    );
    const summary = summarizeWorkout(z2Blocks, maxHr, restHr);

    const nextSession: PlanSession = {
      ...original,
      kind: 'recovery',
      zone: 'easy',
      name: 'Easy Run-Walk Z2 (-20%)',
      durationMin: z2Duration,
      distanceKm: z2Distance,
      hr: z2CutHr,
      structuredSteps: z2Blocks,
      steps: summary.steps,
      note: original.note ? `${SLEEP_MODERATE_NOTE} ${original.note}` : SLEEP_MODERATE_NOTE,
      convertedFrom: original.kind,
    };
    delete nextSession.adjDurationMin;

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

  const blockSummary = adjustedBlocks
    ? summarizeWorkout(adjustedBlocks, maxHr, restHr)
    : null;
  const finalDurationMin = cutDurationMin ?? blockSummary?.durationMin ?? null;
  const finalDistanceKm = cutDistanceKm ?? blockSummary?.distanceKm ?? null;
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
