// Model, normalisasi, konversi ke PlanSession, & ekspor/impor JSON untuk CustomProgram (murni tanpa ketergantungan DB).
import { DEFAULT_MAX_HR, hrRange, type HrMethod, type HrZoneNumber, type Zone } from './hrZones.ts';
import { addDays, dayNum, getMondayIso, isoFromLocal, isValidIso } from './scheduleDates.ts';
import { buildCustomSessionRecord } from './scheduleTemplates.ts';
import type { CheckpointRole, PlanSession } from './scheduleTemplates.ts';
import type { RaceCheckpoint, ScheduleState } from './scheduleMutations.ts';
import { getZoneBpm, summarizeWorkout } from './workoutTypes.ts';
import {
  extractSessionGuidanceFields,
  pickDefinedGuidanceFields,
} from './sessionGuidance.ts';
import {
  DAY_LABEL_ID,
  DAY_ORDER_MON_FIRST,
  DEFAULT_REST_DAYS,
  makeDefaultActiveDay,
  makeDefaultRestDay,
  type CustomDaySession,
  type CustomDaySessionType,
  type CustomProgram,
  type CustomProgramGoalType,
  type CustomProgramLevel,
  type CustomProgramStatus,
  type CustomProgramWeek,
  type FocusId,
  type HardPairMode,
  type ProgramGeneratorConfig,
  type ProgramGeneratorMode,
  type ProgramProgressionRate,
} from './customProgramTypes.ts';
import {
  customDayToWorkoutBlocks,
  customDayTypeToSessionKind,
  extractWarmupCooldownFromNotes,
  isBorderlineZ4Z5ShortInterval,
  resolveBorderlineZ4Z5Range,
  resolveCustomDayHrZone,
} from './customProgramBlocks.ts';

export * from './customProgramTypes.ts';
export * from './customProgramBlocks.ts';

const VALID_LEVELS: readonly CustomProgramLevel[] = ['beginner', 'intermediate', 'advanced', 'custom'];
const VALID_GOALS: readonly CustomProgramGoalType[] = ['fitness', '5k', '10k', 'custom'];
const VALID_STATUSES: readonly CustomProgramStatus[] = ['active', 'completed'];
const VALID_DAY_TYPES: readonly CustomDaySessionType[] = [
  'rest',
  'easy_z2',
  'run_walk',
  'quality_8020',
  'tempo',
  'long_run',
  'recovery',
  'race',
];

const VALID_FOCUS_IDS: readonly FocusId[] = [
  'aerobic_base',
  'cadence_strides',
  'race_pace',
  'tempo',
  'vo2max',
];
const VALID_HARD_PAIR_MODES: readonly HardPairMode[] = [
  'alternate_2_1',
  'alternate_1_1',
  'two_quality',
];
const VALID_GEN_MODES: readonly ProgramGeneratorMode[] = ['target_race', 'focus_block'];
const VALID_PROGRESSIONS: readonly ProgramProgressionRate[] = [
  'conservative',
  'normal',
  'progressive',
];

function defaultTrainingDaysForCount(count: 3 | 4 | 5): number[] {
  if (count === 4) return [2, 4, 5, 6];
  if (count === 5) return [2, 3, 4, 5, 6];
  return [2, 5, 6];
}

export function normalizeProgramGeneratorConfig(raw: unknown): ProgramGeneratorConfig | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const mode: ProgramGeneratorMode =
    typeof r.mode === 'string' && VALID_GEN_MODES.includes(r.mode as ProgramGeneratorMode)
      ? (r.mode as ProgramGeneratorMode)
      : 'target_race';
  const weeks =
    typeof r.weeks === 'number' && Number.isInteger(r.weeks)
      ? Math.max(1, Math.min(12, r.weeks))
      : 6;
  const daysPerWeek: 3 | 4 | 5 =
    r.daysPerWeek === 4 ? 4 : r.daysPerWeek === 5 ? 5 : 3;
  const includeOptionalDay = r.includeOptionalDay === true;
  const trainingDaysRaw = Array.isArray(r.trainingDays)
    ? [...new Set(r.trainingDays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    : [];
  const trainingDays =
    trainingDaysRaw.length > 0 ? trainingDaysRaw : defaultTrainingDaysForCount(daysPerWeek);

  const focusPrimary: FocusId =
    typeof r.focusPrimary === 'string' && VALID_FOCUS_IDS.includes(r.focusPrimary as FocusId)
      ? (r.focusPrimary as FocusId)
      : 'race_pace';
  let focusSecondary: FocusId | 'none' =
    r.focusSecondary === 'none'
      ? 'none'
      : typeof r.focusSecondary === 'string' && VALID_FOCUS_IDS.includes(r.focusSecondary as FocusId)
        ? (r.focusSecondary as FocusId)
        : 'none';
  if (focusSecondary === focusPrimary) {
    focusSecondary = 'none';
  }

  const hardPairMode: HardPairMode =
    typeof r.hardPairMode === 'string' && VALID_HARD_PAIR_MODES.includes(r.hardPairMode as HardPairMode)
      ? (r.hardPairMode as HardPairMode)
      : 'alternate_2_1';
  const progression: ProgramProgressionRate =
    typeof r.progression === 'string' && VALID_PROGRESSIONS.includes(r.progression as ProgramProgressionRate)
      ? (r.progression as ProgramProgressionRate)
      : 'normal';
  const heatAdjusted = r.heatAdjusted === true;
  const standingDrillsOnly = r.standingDrillsOnly !== false;
  const autoCheckpoints =
    typeof r.autoCheckpoints === 'boolean' ? r.autoCheckpoints : mode === 'target_race';

  return {
    mode,
    weeks,
    daysPerWeek,
    includeOptionalDay,
    trainingDays,
    focusPrimary,
    focusSecondary,
    hardPairMode,
    progression,
    heatAdjusted,
    standingDrillsOnly,
    autoCheckpoints,
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function posNumOrNull(v: unknown, max = 10000): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  return Math.min(max, v);
}

function normalizeCustomDay(raw: unknown, fallbackDow: 0 | 1 | 2 | 3 | 4 | 5 | 6): CustomDaySession {
  if (typeof raw !== 'object' || raw === null) {
    return makeDefaultRestDay(fallbackDow);
  }
  const r = raw as Record<string, unknown>;
  const dowRaw = typeof r.dayOfWeek === 'number' && Number.isInteger(r.dayOfWeek) && r.dayOfWeek >= 0 && r.dayOfWeek <= 6
    ? (r.dayOfWeek as 0 | 1 | 2 | 3 | 4 | 5 | 6)
    : fallbackDow;
  const sessionType: CustomDaySessionType =
    typeof r.sessionType === 'string' && VALID_DAY_TYPES.includes(r.sessionType as CustomDaySessionType)
      ? (r.sessionType as CustomDaySessionType)
      : 'rest';

  if (sessionType === 'rest') {
    return {
      ...makeDefaultRestDay(dowRaw),
      ...(typeof r.title === 'string' && r.title.trim() ? { title: r.title.trim() } : {}),
      ...(typeof r.notes === 'string' && r.notes.trim() ? { notes: r.notes.trim() } : {}),
    };
  }

  let hrMin = posNumOrNull(r.targetHrMin, 230);
  let hrMax = posNumOrNull(r.targetHrMax, 230);
  if (hrMin != null) hrMin = Math.max(40, Math.round(hrMin));
  if (hrMax != null) hrMax = Math.max(40, Math.round(hrMax));
  if (hrMin != null && hrMax != null && hrMax < hrMin) {
    [hrMin, hrMax] = [hrMax, hrMin];
  }

  let paceMin = posNumOrNull(r.targetPaceMinSecPerKm, 1800);
  let paceMax = posNumOrNull(r.targetPaceMaxSecPerKm, 1800);
  if (paceMin != null) paceMin = Math.max(150, Math.round(paceMin));
  if (paceMax != null) paceMax = Math.max(150, Math.round(paceMax));
  if (paceMin != null && paceMax != null && paceMax < paceMin) {
    [paceMin, paceMax] = [paceMax, paceMin];
  }

  const dur = posNumOrNull(r.durationMin, 600);
  const dist = posNumOrNull(r.distanceKm, 200);
  const rep = posNumOrNull(r.repeatCount, 100);
  const workSec = posNumOrNull(r.workSec, 7200);
  const recSec = posNumOrNull(r.recoverSec, 7200);
  const hrZone =
    typeof r.hrZone === 'number' && Number.isInteger(r.hrZone) && r.hrZone >= 1 && r.hrZone <= 5
      ? (r.hrZone as HrZoneNumber)
      : undefined;

  const wuSecRaw = posNumOrNull(r.warmupSec, 7200);
  const wuMinRaw = posNumOrNull(r.warmupMin, 120);
  const warmupSec =
    wuSecRaw != null
      ? Math.max(30, Math.round(wuSecRaw))
      : wuMinRaw != null
        ? Math.max(30, Math.round(wuMinRaw * 60))
        : undefined;
  const warmupZone =
    typeof r.warmupZone === 'number' && Number.isInteger(r.warmupZone) && r.warmupZone >= 1 && r.warmupZone <= 5
      ? (r.warmupZone as HrZoneNumber)
      : undefined;

  const cdSecRaw = posNumOrNull(r.cooldownSec, 7200);
  const cdMinRaw = posNumOrNull(r.cooldownMin, 120);
  const cooldownSec =
    cdSecRaw != null
      ? Math.max(30, Math.round(cdSecRaw))
      : cdMinRaw != null
        ? Math.max(30, Math.round(cdMinRaw * 60))
        : undefined;
  const cooldownZone =
    typeof r.cooldownZone === 'number' && Number.isInteger(r.cooldownZone) && r.cooldownZone >= 1 && r.cooldownZone <= 5
      ? (r.cooldownZone as HrZoneNumber)
      : undefined;

  const checkpointRole: CheckpointRole | undefined =
    r.checkpointRole === 'checkpoint_tt' || r.checkpointRole === 'dress_rehearsal'
      ? r.checkpointRole
      : undefined;
  const checkpointContinuous =
    checkpointRole && typeof r.checkpointContinuous === 'boolean'
      ? r.checkpointContinuous
      : undefined;

  return {
    dayOfWeek: dowRaw,
    dayLabel: DAY_LABEL_ID[dowRaw],
    sessionType,
    title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : makeDefaultActiveDay(dowRaw, sessionType).title,
    durationMin: dur != null ? Math.round(dur) : null,
    distanceKm: dist != null ? round1(dist) : null,
    repeatCount: rep != null ? Math.round(rep) : null,
    workSec: workSec != null ? Math.round(workSec) : null,
    recoverSec: recSec != null ? Math.round(recSec) : null,
    targetHrMin: hrMin,
    targetHrMax: hrMax,
    ...(hrZone !== undefined ? { hrZone } : {}),
    targetPaceMinSecPerKm: paceMin,
    targetPaceMaxSecPerKm: paceMax,
    ...(warmupSec !== undefined ? { warmupSec } : {}),
    ...(warmupZone !== undefined ? { warmupZone } : {}),
    ...(cooldownSec !== undefined ? { cooldownSec } : {}),
    ...(cooldownZone !== undefined ? { cooldownZone } : {}),
    ...(typeof r.notes === 'string' && r.notes.trim() ? { notes: r.notes.trim() } : {}),
    ...(checkpointRole ? { checkpointRole } : {}),
    ...(checkpointContinuous !== undefined ? { checkpointContinuous } : {}),
    ...extractSessionGuidanceFields(r),
  };
}

export function normalizeCustomProgram(raw: unknown): CustomProgram | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : '';
  const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '';
  if (!id || !name) return null;

  const level: CustomProgramLevel =
    typeof r.level === 'string' && VALID_LEVELS.includes(r.level as CustomProgramLevel)
      ? (r.level as CustomProgramLevel)
      : 'custom';
  const goalType: CustomProgramGoalType =
    typeof r.goalType === 'string' && VALID_GOALS.includes(r.goalType as CustomProgramGoalType)
      ? (r.goalType as CustomProgramGoalType)
      : 'custom';
  const status: CustomProgramStatus =
    typeof r.status === 'string' && VALID_STATUSES.includes(r.status as CustomProgramStatus)
      ? (r.status as CustomProgramStatus)
      : 'active';

  const restDaysRaw = Array.isArray(r.restDays)
    ? [...new Set(r.restDays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    : [...DEFAULT_REST_DAYS];

  const rawWeeks = Array.isArray(r.weeks) ? r.weeks : [];
  const totalWeeksRaw =
    typeof r.totalWeeks === 'number' && Number.isInteger(r.totalWeeks)
      ? r.totalWeeks
      : rawWeeks.length || 6;
  const totalWeeks = Math.max(1, Math.min(12, totalWeeksRaw));

  const weeks: CustomProgramWeek[] = [];
  for (let wIdx = 0; wIdx < totalWeeks; wIdx++) {
    const rw = (typeof rawWeeks[wIdx] === 'object' && rawWeeks[wIdx] !== null
      ? rawWeeks[wIdx]
      : {}) as Record<string, unknown>;
    const rwDays = Array.isArray(rw.days) ? rw.days : [];
    const byDow = new Map<number, CustomDaySession>();
    for (let i = 0; i < rwDays.length; i++) {
      const normalizedDay = normalizeCustomDay(rwDays[i], DAY_ORDER_MON_FIRST[i % 7]);
      byDow.set(normalizedDay.dayOfWeek, normalizedDay);
    }

    const days = DAY_ORDER_MON_FIRST.map((dow) => {
      if (restDaysRaw.includes(dow)) {
        const existing = byDow.get(dow);
        if (existing && (existing.sessionType === 'rest' || existing.sessionType === 'race' || existing.checkpointRole)) {
          return existing;
        }
        return makeDefaultRestDay(dow);
      }
      return byDow.get(dow) ?? makeDefaultActiveDay(dow, dow === 6 ? 'long_run' : dow === 2 ? 'quality_8020' : 'easy_z2');
    });

    weeks.push({
      weekNumber: wIdx + 1,
      theme: typeof rw.theme === 'string' && rw.theme.trim() ? rw.theme.trim() : `Minggu ${wIdx + 1}`,
      isDeload: rw.isDeload === true,
      days,
    });
  }

  const startDate = isValidIso(r.startDate) ? r.startDate : getMondayIso(isoFromLocal(Date.now()));
  const generationLevel =
    typeof r.generationLevel === 'number' && Number.isInteger(r.generationLevel) && r.generationLevel >= 1
      ? r.generationLevel
      : 1;

  const generatorConfig = normalizeProgramGeneratorConfig(r.generatorConfig);

  return {
    id,
    name,
    level,
    goalType,
    totalWeeks,
    restDays: restDaysRaw,
    weeks,
    startDate,
    status,
    generationLevel,
    ...(typeof r.sourceTemplateId === 'string' && r.sourceTemplateId.trim()
      ? { sourceTemplateId: r.sourceTemplateId.trim() }
      : {}),
    ...(generatorConfig ? { generatorConfig } : {}),
    ...(typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? { createdAt: r.createdAt } : {}),
    ...(typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? { updatedAt: r.updatedAt } : {}),
  };
}

/** Konversikan seluruh minggu `CustomProgram` menjadi daftar `PlanSession` siap tampil di kalender. */
export function customProgramToPlanSessions(
  program: CustomProgram,
  maxHr?: number | null,
  restingHr?: number | null,
): PlanSession[] {
  const week0Monday = getMondayIso(program.startDate);
  const startDayNum = dayNum(program.startDate);
  const isImported = program.id.startsWith('imp-');
  const sessions: PlanSession[] = [];

  for (const week of program.weeks) {
    const weekMonday = addDays(week0Monday, (week.weekNumber - 1) * 7);
    for (const day of week.days) {
      if (day.sessionType === 'rest') continue;
      if (program.restDays.includes(day.dayOfWeek) && day.sessionType !== 'race' && !day.checkpointRole) {
        continue;
      }
      const offsetFromMonday = (day.dayOfWeek + 6) % 7;
      const date = addDays(weekMonday, offsetFromMonday);
      if (dayNum(date) < startDayNum) continue;

      const kind = customDayTypeToSessionKind(day.sessionType);
      const zone: Zone = kind === 'race' ? 'race' : kind === 'speed' ? 'interval' : 'easy';
      const resolvedZone = resolveCustomDayHrZone(day);
      const borderlineZ4Z5 = isBorderlineZ4Z5ShortInterval(day, maxHr, restingHr ?? null);
      const preferHrZone = isImported || day.hrZone != null;
      const hr: [number, number] | null = borderlineZ4Z5
        ? resolveBorderlineZ4Z5Range(day, maxHr, restingHr ?? null)
        : preferHrZone && maxHr != null && maxHr > 0
          ? getZoneBpm(resolvedZone, maxHr, restingHr ?? null)
          : day.targetHrMin != null && day.targetHrMax != null
            ? [day.targetHrMin, day.targetHrMax]
            : maxHr != null && maxHr > 0
              ? getZoneBpm(resolvedZone, maxHr, restingHr ?? null)
              : hrRange(zone, maxHr);
      const pace: [number, number] | null =
        day.targetPaceMinSecPerKm != null && day.targetPaceMaxSecPerKm != null
          ? [day.targetPaceMinSecPerKm, day.targetPaceMaxSecPerKm]
          : null;

      const steps: string[] = [];
      if (day.repeatCount && day.repeatCount > 1) {
        const w = day.workSec ?? 90;
        const r = day.recoverSec ?? 120;
        steps.push(`${day.repeatCount}× (${w} dtk kerja / ${r} dtk pemulihan)`);
      } else if (day.durationMin != null) {
        steps.push(`${day.title} · ${day.durationMin} menit`);
      } else if (day.distanceKm != null) {
        steps.push(`${day.title} · ${day.distanceKm} km`);
      }
      if (day.notes) steps.push(day.notes);

      const id = `cp-${program.id}-w${week.weekNumber}-d${day.dayOfWeek}-${date}`;
      const structuredSteps = customDayToWorkoutBlocks(day, id, preferHrZone, maxHr, restingHr ?? null);
      const paceForEstimate = pace ? Math.round((pace[0] + pace[1]) / 2) : 390;
      const blocksSummary =
        structuredSteps.length > 0
          ? summarizeWorkout(structuredSteps, maxHr ?? DEFAULT_MAX_HR, restingHr ?? null, paceForEstimate)
          : null;
      const hasMultiOrRepeat =
        structuredSteps.length > 1 || structuredSteps[0]?.type === 'repeat';
      const isFixedTargetSession =
        day.sessionType === 'race' || day.checkpointRole != null;
      const effectiveDurationMin =
        !isFixedTargetSession && (day.durationMin == null || hasMultiOrRepeat)
          ? (blocksSummary?.durationMin ?? day.durationMin)
          : day.durationMin;
      const effectiveDistanceKm =
        !isFixedTargetSession && blocksSummary && blocksSummary.distanceKm > 0
          ? blocksSummary.distanceKm
          : day.distanceKm != null && day.distanceKm > 0
            ? day.distanceKm
            : (blocksSummary?.distanceKm ?? null);

      sessions.push(
        buildCustomSessionRecord(
          {
            id,
            weekNo: week.weekNumber,
            date,
            kind,
            name: day.title,
            distanceKm: effectiveDistanceKm,
            durationMin: effectiveDurationMin,
            zone,
            hr,
            pace,
            steps,
            structuredSteps,
            note: day.notes,
            ...(day.checkpointRole ? { checkpointRole: day.checkpointRole } : {}),
            ...(day.checkpointRole && day.checkpointContinuous !== undefined
              ? { checkpointContinuous: day.checkpointContinuous }
              : {}),
            ...pickDefinedGuidanceFields(day),
          },
          id,
        ),
      );
    }
  }

  return sessions.sort((a, b) => dayNum(a.date) - dayNum(b.date));
}

export function applyCustomProgramToSchedule(
  state: ScheduleState,
  program: CustomProgram,
  maxHr?: number | null,
  restingHr?: number | null,
): ScheduleState {
  const activeDays = [0, 1, 2, 3, 4, 5, 6]
    .filter((d) => !program.restDays.includes(d))
    .sort((a, b) => a - b);

  const rawSessions = customProgramToPlanSessions(program, maxHr, restingHr);
  const existingCheckpoints = state.raceCheckpoints ?? [];
  const existingBySession = new Map<string, RaceCheckpoint>();
  for (const cp of existingCheckpoints) {
    if (cp.sessionId) existingBySession.set(cp.sessionId, cp);
  }
  const mergedCheckpoints: RaceCheckpoint[] = existingCheckpoints.filter((cp) => cp.workoutId != null);
  const mergedIds = new Set(mergedCheckpoints.map((cp) => cp.id));

  const customSessions = rawSessions.map((session) => {
    if (!session.checkpointRole) return session;
    const prev = existingBySession.get(session.id);
    if (prev) {
      if (!mergedIds.has(prev.id)) {
        mergedCheckpoints.push(prev);
        mergedIds.add(prev.id);
      }
      return { ...session, checkpointId: prev.id };
    }
    const distanceKm =
      session.distanceKm != null && session.distanceKm > 0
        ? Math.round(session.distanceKm * 100) / 100
        : 0;
    if (distanceKm <= 0) return session;
    const cpId = `cp-${program.id}-${session.id}`.slice(0, 120);
    const targetPaceSecPerKm =
      session.pace && session.pace[0] > 0 && session.pace[1] > 0
        ? Math.round((session.pace[0] + session.pace[1]) / 2)
        : null;
    if (!mergedIds.has(cpId)) {
      mergedCheckpoints.push({
        id: cpId,
        sessionId: session.id,
        role: session.checkpointRole,
        continuous: session.checkpointContinuous === true,
        distanceKm,
        targetPaceSecPerKm,
        workoutId: null,
        actualTimeSec: null,
        predictedTargetSec: null,
      });
      mergedIds.add(cpId);
    }
    return { ...session, checkpointId: cpId };
  });

  const { clearedByUser: _cl, deletedIds: _del, raceCheckpoints: _oldCp, ...rest } = state;

  return {
    ...rest,
    days: activeDays.length > 0 ? activeDays : state.days,
    overrides: {},
    initialized: true,
    customOnly: true,
    programTitle: program.name,
    customSessions,
    ...(mergedCheckpoints.length > 0 ? { raceCheckpoints: mergedCheckpoints } : {}),
  };
}

export function exportCustomProgramJson(program: CustomProgram): string {
  const normalized = normalizeCustomProgram(program) ?? program;
  return JSON.stringify(
    {
      app: 'LAJU',
      kind: 'custom_program',
      version: 1,
      exportedAt: Date.now(),
      program: normalized,
    },
    null,
    2,
  );
}

export interface ImportProgramHrProfile {
  maxHr?: number | null;
  restingHr?: number | null;
  hrMethod?: HrMethod;
}

export function importCustomProgramJson(
  json: string,
  hrProfile?: ImportProgramHrProfile,
): CustomProgram {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('Berkas program bukan JSON yang valid.');
  }
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Format program kustom tidak valid.');
  }
  const obj = raw as Record<string, unknown>;
  const candidate = 'program' in obj && typeof obj.program === 'object' && obj.program !== null
    ? (obj.program as Record<string, unknown>)
    : obj;

  const withFallbackId = {
    ...candidate,
    id:
      typeof candidate.id === 'string' && candidate.id.trim()
        ? `imp-${candidate.id.trim().slice(0, 32)}-${Date.now().toString(36)}`
        : `imp-${Date.now().toString(36)}`,
  };
  const parsed = normalizeCustomProgram(withFallbackId);
  if (!parsed) {
    throw new Error('Struktur JSON program kustom tidak lengkap atau tidak valid.');
  }

  const maxHr = hrProfile?.maxHr;
  const restingHr = hrProfile?.hrMethod === 'hrmax' ? null : (hrProfile?.restingHr ?? null);
  const hasMaxHr = maxHr != null && Number.isFinite(maxHr) && maxHr > 0;

  const weeks = parsed.weeks.map((week) => ({
    ...week,
    days: week.days.map((day) => {
      if (day.sessionType === 'rest') return day;
      const parsedCue = extractWarmupCooldownFromNotes(day.notes);
      const wuFields = {
        ...(day.warmupSec == null && parsedCue.warmupSec != null ? { warmupSec: parsedCue.warmupSec } : {}),
        ...(day.warmupZone == null && parsedCue.warmupZone != null ? { warmupZone: parsedCue.warmupZone } : {}),
        ...(day.cooldownSec == null && parsedCue.cooldownSec != null ? { cooldownSec: parsedCue.cooldownSec } : {}),
        ...(day.cooldownZone == null && parsedCue.cooldownZone != null ? { cooldownZone: parsedCue.cooldownZone } : {}),
      };
      const hrZone = resolveCustomDayHrZone(day);
      if (isBorderlineZ4Z5ShortInterval(day, hasMaxHr ? maxHr : null, restingHr)) {
        const [targetHrMin, targetHrMax] = resolveBorderlineZ4Z5Range(
          day,
          hasMaxHr ? maxHr : null,
          restingHr,
        );
        return {
          ...day,
          ...wuFields,
          hrZone,
          targetHrMin,
          targetHrMax,
        };
      }
      if (!hasMaxHr) {
        return { ...day, ...wuFields, hrZone };
      }
      const [targetHrMin, targetHrMax] = getZoneBpm(hrZone, maxHr, restingHr);
      return {
        ...day,
        ...wuFields,
        hrZone,
        targetHrMin,
        targetHrMax,
      };
    }),
  }));

  return {
    ...parsed,
    weeks,
    createdAt: parsed.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  };
}

export function duplicateProgramForEdit(
  program: CustomProgram,
  newName?: string,
): CustomProgram {
  const copy = structuredClone(program);
  const now = Date.now();
  return {
    ...copy,
    id: `prog-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: newName?.trim() || `${program.name} (Salinan)`,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
}
