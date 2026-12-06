// Model, normalisasi, konversi ke PlanSession, & ekspor/impor JSON untuk CustomProgram (murni tanpa ketergantungan DB).
import type { SessionKind } from './nike5k.ts';
import { hrRange, type Zone } from './hrZones.ts';
import { addDays, dayNum, getMondayIso, isValidIso } from './scheduleDates.ts';
import type { IsoDate } from './scheduleDates.ts';
import { buildCustomSessionRecord } from './scheduleTemplates.ts';
import type { PlanSession } from './scheduleTemplates.ts';
import type { ScheduleState } from './scheduleMutations.ts';
import { normalizeStructuredSteps } from './workoutTypes.ts';
import type { SingleStep, WorkoutBlock } from './workoutTypes.ts';

export type CustomProgramLevel = 'beginner' | 'intermediate' | 'advanced' | 'custom';
export type CustomProgramGoalType = 'fitness' | '5k' | '10k' | 'custom';
export type CustomProgramStatus = 'active' | 'completed';
export type CustomDaySessionType =
  | 'rest'
  | 'easy_z2'
  | 'run_walk'
  | 'quality_8020'
  | 'tempo'
  | 'long_run'
  | 'recovery';

export interface CustomDaySession {
  dayOfWeek: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  dayLabel?: string;
  sessionType: CustomDaySessionType;
  title: string;
  durationMin: number | null;
  distanceKm: number | null;
  repeatCount?: number | null;
  workSec?: number | null;
  recoverSec?: number | null;
  targetHrMin: number | null;
  targetHrMax: number | null;
  targetPaceMinSecPerKm: number | null;
  targetPaceMaxSecPerKm: number | null;
  notes?: string;
}

export interface CustomProgramWeek {
  weekNumber: number;
  theme: string;
  isDeload: boolean;
  days: CustomDaySession[];
}

export interface CustomProgram {
  id: string;
  name: string;
  level: CustomProgramLevel;
  goalType: CustomProgramGoalType;
  totalWeeks: number; // 1..12
  restDays: number[]; // array 0..6, default [1, 4] (Senin & Kamis)
  weeks: CustomProgramWeek[];
  startDate: IsoDate;
  status: CustomProgramStatus;
  generationLevel: number; // default 1
  sourceTemplateId?: string;
  createdAt?: number;
  updatedAt?: number;
}

export const DAY_ORDER_MON_FIRST: readonly (0 | 1 | 2 | 3 | 4 | 5 | 6)[] = [1, 2, 3, 4, 5, 6, 0];
export const DAY_LABEL_ID: Record<number, string> = {
  0: 'Minggu',
  1: 'Senin',
  2: 'Selasa',
  3: 'Rabu',
  4: 'Kamis',
  5: 'Jumat',
  6: 'Sabtu',
};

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
];

export const DEFAULT_REST_DAYS: number[] = [1, 4];

const round1 = (n: number) => Math.round(n * 10) / 10;

export function makeDefaultRestDay(dayOfWeek: 0 | 1 | 2 | 3 | 4 | 5 | 6): CustomDaySession {
  return {
    dayOfWeek,
    dayLabel: DAY_LABEL_ID[dayOfWeek],
    sessionType: 'rest',
    title: 'Libur Lari (Rest Total)',
    durationMin: null,
    distanceKm: null,
    repeatCount: null,
    workSec: null,
    recoverSec: null,
    targetHrMin: null,
    targetHrMax: null,
    targetPaceMinSecPerKm: null,
    targetPaceMaxSecPerKm: null,
    notes: 'Istirahat penuh atau peregangan ringan 10 menit.',
  };
}

export function makeDefaultActiveDay(
  dayOfWeek: 0 | 1 | 2 | 3 | 4 | 5 | 6,
  sessionType: Exclude<CustomDaySessionType, 'rest'> = 'easy_z2',
): CustomDaySession {
  const defaults: Record<Exclude<CustomDaySessionType, 'rest'>, Omit<CustomDaySession, 'dayOfWeek' | 'dayLabel'>> = {
    easy_z2: {
      sessionType: 'easy_z2',
      title: 'Easy Z2 Aerobik',
      durationMin: 35,
      distanceKm: 5,
      repeatCount: null,
      workSec: null,
      recoverSec: null,
      targetHrMin: 125,
      targetHrMax: 145,
      targetPaceMinSecPerKm: 435,
      targetPaceMaxSecPerKm: 495,
    },
    run_walk: {
      sessionType: 'run_walk',
      title: 'Run-Walk Z1–Z2',
      durationMin: 30,
      distanceKm: 3.0,
      repeatCount: 6,
      workSec: 90,
      recoverSec: 120,
      targetHrMin: 115,
      targetHrMax: 142,
      targetPaceMinSecPerKm: 555,
      targetPaceMaxSecPerKm: 720,
    },
    quality_8020: {
      sessionType: 'quality_8020',
      title: 'Quality 80:20 Interval',
      durationMin: 35,
      distanceKm: 5.0,
      repeatCount: 5,
      workSec: 90,
      recoverSec: 120,
      targetHrMin: 152,
      targetHrMax: 170,
      targetPaceMinSecPerKm: 390,
      targetPaceMaxSecPerKm: 465,
    },
    tempo: {
      sessionType: 'tempo',
      title: 'Cruise Tempo 20%',
      durationMin: 38,
      distanceKm: 6.0,
      repeatCount: 2,
      workSec: 480,
      recoverSec: 120,
      targetHrMin: 162,
      targetHrMax: 178,
      targetPaceMinSecPerKm: 340,
      targetPaceMaxSecPerKm: 375,
    },
    long_run: {
      sessionType: 'long_run',
      title: 'Long Run Z2',
      durationMin: 55,
      distanceKm: 7.5,
      repeatCount: null,
      workSec: null,
      recoverSec: null,
      targetHrMin: 125,
      targetHrMax: 145,
      targetPaceMinSecPerKm: 440,
      targetPaceMaxSecPerKm: 510,
    },
    recovery: {
      sessionType: 'recovery',
      title: 'Recovery Easy 25 Menit',
      durationMin: 25,
      distanceKm: 3.0,
      repeatCount: null,
      workSec: null,
      recoverSec: null,
      targetHrMin: 110,
      targetHrMax: 132,
      targetPaceMinSecPerKm: 520,
      targetPaceMaxSecPerKm: 630,
    },
  };
  return {
    dayOfWeek,
    dayLabel: DAY_LABEL_ID[dayOfWeek],
    ...defaults[sessionType],
  };
}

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
    targetPaceMinSecPerKm: paceMin,
    targetPaceMaxSecPerKm: paceMax,
    ...(typeof r.notes === 'string' && r.notes.trim() ? { notes: r.notes.trim() } : {}),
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
        return existing?.sessionType === 'rest' ? existing : makeDefaultRestDay(dow);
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

  const startDate = isValidIso(r.startDate) ? r.startDate : getMondayIso('2026-11-16');
  const generationLevel =
    typeof r.generationLevel === 'number' && Number.isInteger(r.generationLevel) && r.generationLevel >= 1
      ? r.generationLevel
      : 1;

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
    ...(typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? { createdAt: r.createdAt } : {}),
    ...(typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? { updatedAt: r.updatedAt } : {}),
  };
}

export function customDayTypeToSessionKind(type: CustomDaySessionType): SessionKind {
  if (type === 'quality_8020' || type === 'tempo') return 'speed';
  if (type === 'long_run') return 'long';
  return 'recovery';
}

export function customDayToWorkoutBlocks(day: CustomDaySession, idPrefix: string): WorkoutBlock[] {
  if (day.sessionType === 'rest') return [];
  const hr: [number, number] | undefined =
    day.targetHrMin != null && day.targetHrMax != null
      ? [day.targetHrMin, day.targetHrMax]
      : undefined;
  const pace: [number, number] | undefined =
    day.targetPaceMinSecPerKm != null && day.targetPaceMaxSecPerKm != null
      ? [day.targetPaceMinSecPerKm, day.targetPaceMaxSecPerKm]
      : undefined;
  const targetType: SingleStep['targetType'] = hr ? 'custom_hr' : pace ? 'pace' : 'hr_zone';

  const hasRepeat =
    day.repeatCount != null &&
    day.repeatCount > 1 &&
    (day.sessionType === 'run_walk' || day.sessionType === 'quality_8020' || day.sessionType === 'tempo');

  if (hasRepeat) {
    const workSec = day.workSec ?? (day.sessionType === 'tempo' ? 480 : 90);
    const recSec = day.recoverSec ?? 120;
    const blocks: WorkoutBlock[] = [
      {
        id: `${idPrefix}-wu`,
        type: 'step',
        kind: 'warmup',
        durationType: 'time',
        durationValue: 180,
        targetType: 'hr_zone',
        hrZone: 1,
      },
      {
        id: `${idPrefix}-rep`,
        type: 'repeat',
        count: day.repeatCount!,
        steps: [
          {
            id: `${idPrefix}-w`,
            type: 'step',
            kind: 'run',
            durationType: 'time',
            durationValue: workSec,
            targetType,
            ...(targetType === 'hr_zone' ? { hrZone: 2 as const } : {}),
            ...(hr ? { hrRange: hr } : {}),
            ...(pace ? { paceRange: pace } : {}),
          },
          {
            id: `${idPrefix}-r`,
            type: 'step',
            kind: 'recover',
            durationType: 'time',
            durationValue: recSec,
            targetType: 'hr_zone',
            hrZone: 1,
          },
        ],
      },
      {
        id: `${idPrefix}-cd`,
        type: 'step',
        kind: 'cooldown',
        durationType: 'time',
        durationValue: 180,
        targetType: 'hr_zone',
        hrZone: 1,
      },
    ];
    return normalizeStructuredSteps(blocks) ?? [];
  }

  const single: SingleStep = {
    id: `${idPrefix}-main`,
    type: 'step',
    kind: day.sessionType === 'recovery' ? 'recover' : 'run',
    durationType: day.durationMin != null ? 'time' : 'distance',
    durationValue: day.durationMin != null ? day.durationMin * 60 : Math.round((day.distanceKm ?? 4) * 1000),
    targetType,
    ...(targetType === 'hr_zone' ? { hrZone: 2 as const } : {}),
    ...(hr ? { hrRange: hr } : {}),
    ...(pace ? { paceRange: pace } : {}),
    ...(day.notes ? { note: day.notes } : {}),
  };
  return normalizeStructuredSteps([single]) ?? [];
}

/** Konversikan seluruh minggu `CustomProgram` menjadi daftar `PlanSession` siap tampil di kalender. */
export function customProgramToPlanSessions(
  program: CustomProgram,
  maxHr?: number | null,
): PlanSession[] {
  const week0Monday = getMondayIso(program.startDate);
  const startDayNum = dayNum(program.startDate);
  const sessions: PlanSession[] = [];

  for (const week of program.weeks) {
    const weekMonday = addDays(week0Monday, (week.weekNumber - 1) * 7);
    for (const day of week.days) {
      if (day.sessionType === 'rest' || program.restDays.includes(day.dayOfWeek)) continue;
      const offsetFromMonday = (day.dayOfWeek + 6) % 7;
      const date = addDays(weekMonday, offsetFromMonday);
      if (dayNum(date) < startDayNum) continue;

      const kind = customDayTypeToSessionKind(day.sessionType);
      const zone: Zone = kind === 'speed' ? 'interval' : 'easy';
      const hr: [number, number] | null =
        day.targetHrMin != null && day.targetHrMax != null
          ? [day.targetHrMin, day.targetHrMax]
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
      sessions.push(
        buildCustomSessionRecord(
          {
            id,
            weekNo: week.weekNumber,
            date,
            kind,
            name: day.title,
            distanceKm: day.distanceKm,
            durationMin: day.durationMin,
            zone,
            hr,
            pace,
            steps,
            structuredSteps: customDayToWorkoutBlocks(day, id),
            note: day.notes,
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
): ScheduleState {
  const activeDays = [0, 1, 2, 3, 4, 5, 6]
    .filter((d) => !program.restDays.includes(d))
    .sort((a, b) => a - b);

  const customSessions = customProgramToPlanSessions(program, maxHr);
  const { aiSessions: _ai, aiSummary: _as, clearedByUser: _cl, deletedIds: _del, ...rest } = state;

  return {
    ...rest,
    days: activeDays.length > 0 ? activeDays : state.days,
    overrides: {},
    initialized: true,
    customOnly: true,
    programTitle: program.name,
    customSessions,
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

export function importCustomProgramJson(json: string): CustomProgram {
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
  return {
    ...parsed,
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
