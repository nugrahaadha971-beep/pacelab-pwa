// Model, normalisasi, konversi ke PlanSession, & ekspor/impor JSON untuk CustomProgram (murni tanpa ketergantungan DB).
import type { SessionKind } from './nike5k.ts';
import { hrRange, type HrZoneNumber, type Zone } from './hrZones.ts';
import { addDays, dayNum, getMondayIso, isValidIso } from './scheduleDates.ts';
import type { IsoDate } from './scheduleDates.ts';
import { buildCustomSessionRecord } from './scheduleTemplates.ts';
import type { PlanSession } from './scheduleTemplates.ts';
import type { ScheduleState } from './scheduleMutations.ts';
import { getZoneBpm, normalizeStructuredSteps, summarizeWorkout } from './workoutTypes.ts';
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
  hrZone?: HrZoneNumber;
  targetPaceMinSecPerKm: number | null;
  targetPaceMaxSecPerKm: number | null;
  warmupSec?: number | null;
  warmupZone?: HrZoneNumber;
  cooldownSec?: number | null;
  cooldownZone?: HrZoneNumber;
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

/** Ekstrak nomor zona HR (1–5) dari kata kunci judul seperti "Z2", "Zone 2", "Zona 3", atau "Z1–Z2". */
export function extractZoneFromTitle(title: string): HrZoneNumber | null {
  if (!title) return null;
  const re = /(?:^|[^a-z0-9])(?:zone|zona|z)\s*([1-5])(?:\s*[-–/]\s*(?:zone|zona|z)?\s*([1-5]))?(?=$|[^a-z0-9])/gi;
  const candidates: HrZoneNumber[] = [];
  for (const m of title.matchAll(re)) {
    const a = Number(m[1]) as HrZoneNumber;
    const b = m[2] ? (Number(m[2]) as HrZoneNumber) : null;
    candidates.push(b ?? a);
  }
  if (candidates.length === 0) return null;
  const nonZ1 = candidates.find((z) => z !== 1);
  return nonZ1 ?? candidates[0];
}

/**
 * Tentukan zona HR Karvonen utama untuk satu hari program:
 * 1) Kata kunci zona eksplisit di `title` (mis. Z2 / Zone 2 / Z3 / Z4 / Z5 / Z1)
 * 2) `sessionType` 'easy_z2' atau 'long_run' -> default Zona 2
 * 3) `sessionType` 'recovery' (tanpa label Z2 di judul) -> Zona 1
 * 4) Nilai `hrZone` tersimpan bila ada, atau fallback berdasarkan `sessionType`
 */
export function resolveCustomDayHrZone(
  day: Pick<CustomDaySession, 'sessionType' | 'title' | 'hrZone'>,
): HrZoneNumber {
  const fromTitle = extractZoneFromTitle(day.title);
  if (fromTitle != null) return fromTitle;

  if (day.sessionType === 'easy_z2' || day.sessionType === 'long_run') {
    return 2;
  }
  if (day.sessionType === 'recovery') {
    return 1;
  }
  if (day.hrZone != null && day.hrZone >= 1 && day.hrZone <= 5) {
    return day.hrZone;
  }
  if (day.sessionType === 'run_walk') return 2;
  if (day.sessionType === 'tempo') return 3;
  if (day.sessionType === 'quality_8020') return 4;
  return 2;
}

export function customDayTypeToSessionKind(type: CustomDaySessionType): SessionKind {
  if (type === 'quality_8020' || type === 'tempo') return 'speed';
  if (type === 'long_run') return 'long';
  return 'recovery';
}

export interface ParsedWarmupCooldown {
  warmupSec?: number;
  warmupZone?: HrZoneNumber;
  cooldownSec?: number;
  cooldownZone?: HrZoneNumber;
}

function toDurationSec(numStr: string, unitStr: string): number {
  const val = Number(numStr.replace(',', '.'));
  if (!Number.isFinite(val) || val <= 0) return 0;
  const u = unitStr.toLowerCase();
  if (u.startsWith('s') || u.startsWith('d')) {
    return Math.max(30, Math.round(val));
  }
  return Math.max(30, Math.round(val * 60));
}

function parsePhaseCue(
  text: string,
  keywordPattern: string,
): { durationSec: number; zone?: HrZoneNumber } | null {
  const durFirst = new RegExp(
    `(?:^|[^a-z0-9])(?:${keywordPattern})\\s*[:\\-–]?\\s*(\\d+(?:[.,]\\d+)?)\\s*(m(?:in(?:utes?|it)?|nt|enit)?|dtk|detik|s(?:ec)?)\\b(?:\\s*(?:di|in|@)?\\s*\\(?\\s*(?:zone|zona|z)\\s*([1-5])(?:\\s*[-–/]\\s*(?:zone|zona|z)?\\s*([1-5]))?\\s*\\)?)?`,
    'i',
  );
  const m1 = durFirst.exec(text);
  if (m1) {
    const durationSec = toDurationSec(m1[1], m1[2]);
    const z2 = m1[4] ? (Number(m1[4]) as HrZoneNumber) : undefined;
    const z1 = m1[3] ? (Number(m1[3]) as HrZoneNumber) : undefined;
    if (durationSec > 0) return { durationSec, ...(z2 ?? z1 ? { zone: z2 ?? z1 } : {}) };
  }

  const zoneFirst = new RegExp(
    `(?:^|[^a-z0-9])(?:${keywordPattern})\\s*[:\\-–]?\\s*(?:zone|zona|z)\\s*([1-5])(?:\\s*[-–/]\\s*(?:zone|zona|z)?\\s*([1-5]))?\\s+(\\d+(?:[.,]\\d+)?)\\s*(m(?:in(?:utes?|it)?|nt|enit)?|dtk|detik|s(?:ec)?)\\b`,
    'i',
  );
  const m2 = zoneFirst.exec(text);
  if (m2) {
    const durationSec = toDurationSec(m2[3], m2[4]);
    const z2 = m2[2] ? (Number(m2[2]) as HrZoneNumber) : undefined;
    const z1 = m2[1] ? (Number(m2[1]) as HrZoneNumber) : undefined;
    if (durationSec > 0) return { durationSec, ...(z2 ?? z1 ? { zone: z2 ?? z1 } : {}) };
  }

  return null;
}

/** Pindai `notes` untuk pola Warm Up (`WU 8m Z2`, `Pemanasan 10m`) dan Cool Down (`CD 4m`, `pendinginan 8m`). */
export function extractWarmupCooldownFromNotes(notes?: string | null): ParsedWarmupCooldown {
  if (!notes || !notes.trim()) return {};
  const wu = parsePhaseCue(notes, 'wu|warm[\\s-]?up|pemanasan');
  const cd = parsePhaseCue(notes, 'cd|cool[\\s-]?down|pendinginan');
  return {
    ...(wu ? { warmupSec: wu.durationSec, ...(wu.zone ? { warmupZone: wu.zone } : {}) } : {}),
    ...(cd ? { cooldownSec: cd.durationSec, ...(cd.zone ? { cooldownZone: cd.zone } : {}) } : {}),
  };
}

/**
 * Deteksi interval pendek (<= 90 dtk) yang target HR-nya berada di perbatasan Z4 dan Z5
 * (mis. 168–182 bpm saat Z4=165–178 & Z5=178–191) agar tidak dipaksa mengejar Z5 penuh.
 */
export function isBorderlineZ4Z5ShortInterval(
  day: Pick<CustomDaySession, 'sessionType' | 'title' | 'workSec' | 'targetHrMin' | 'targetHrMax'>,
  maxHr?: number | null,
  restingHr?: number | null,
): boolean {
  if (day.sessionType !== 'quality_8020' && day.sessionType !== 'tempo') return false;
  if (day.workSec == null || day.workSec <= 0 || day.workSec > 90) return false;

  const hasZ4Z5Title = /(?:zone|zona|z)\s*4\s*[-–/]\s*(?:zone|zona|z)?\s*5\b/i.test(day.title);
  if (day.targetHrMin == null || day.targetHrMax == null) {
    return hasZ4Z5Title;
  }

  const safeMax = maxHr != null && Number.isFinite(maxHr) && maxHr > 0 ? maxHr : 191;
  const safeRhr = restingHr !== undefined ? restingHr : null;
  const [z4Lo, z4Hi] = getZoneBpm(4, safeMax, safeRhr);
  const [z5Lo, z5Hi] = getZoneBpm(5, safeMax, safeRhr);

  const spansBorder =
    day.targetHrMin >= z4Lo - 5 &&
    day.targetHrMin < z5Lo &&
    day.targetHrMax > z4Hi &&
    day.targetHrMax <= z5Hi;

  return spansBorder || hasZ4Z5Title;
}

function resolveBorderlineZ4Z5Range(
  day: Pick<CustomDaySession, 'targetHrMin' | 'targetHrMax'>,
  maxHr?: number | null,
  restingHr?: number | null,
): [number, number] {
  if (day.targetHrMin != null && day.targetHrMax != null) {
    return [day.targetHrMin, day.targetHrMax];
  }
  const safeMax = maxHr != null && Number.isFinite(maxHr) && maxHr > 0 ? maxHr : 191;
  const safeRhr = restingHr !== undefined ? restingHr : null;
  const [z4Lo] = getZoneBpm(4, safeMax, safeRhr);
  const [z5Lo, z5Hi] = getZoneBpm(5, safeMax, safeRhr);
  return [z4Lo, Math.round((z5Lo + z5Hi) / 2)];
}

export function customDayToWorkoutBlocks(
  day: CustomDaySession,
  idPrefix: string,
  preferHrZone = false,
  maxHr?: number | null,
  restingHr?: number | null,
): WorkoutBlock[] {
  if (day.sessionType === 'rest') return [];
  const resolvedZone = resolveCustomDayHrZone(day);
  const borderlineZ4Z5 = isBorderlineZ4Z5ShortInterval(day, maxHr, restingHr);
  const useHrZone =
    !borderlineZ4Z5 &&
    (preferHrZone || day.hrZone != null || day.targetHrMin == null || day.targetHrMax == null);
  const hr: [number, number] | undefined = borderlineZ4Z5
    ? resolveBorderlineZ4Z5Range(day, maxHr, restingHr)
    : !useHrZone && day.targetHrMin != null && day.targetHrMax != null
      ? [day.targetHrMin, day.targetHrMax]
      : undefined;
  const pace: [number, number] | undefined =
    day.targetPaceMinSecPerKm != null && day.targetPaceMaxSecPerKm != null
      ? [day.targetPaceMinSecPerKm, day.targetPaceMaxSecPerKm]
      : undefined;
  const targetType: SingleStep['targetType'] = borderlineZ4Z5
    ? 'custom_hr'
    : useHrZone
      ? 'hr_zone'
      : hr
        ? 'custom_hr'
        : pace
          ? 'pace'
          : 'hr_zone';

  const parsedNotes = extractWarmupCooldownFromNotes(day.notes);
  const explicitWuSec = day.warmupSec ?? parsedNotes.warmupSec;
  const explicitWuZone = day.warmupZone ?? parsedNotes.warmupZone;
  const explicitCdSec = day.cooldownSec ?? parsedNotes.cooldownSec;
  const explicitCdZone = day.cooldownZone ?? parsedNotes.cooldownZone;
  const hasExplicitWuCd = explicitWuSec != null || explicitCdSec != null;

  const isHighIntensity =
    day.sessionType === 'quality_8020' || day.sessionType === 'tempo' || resolvedZone >= 3;

  const hasRepeat =
    day.repeatCount != null &&
    day.repeatCount > 1 &&
    (day.sessionType === 'easy_z2' ||
      day.sessionType === 'long_run' ||
      day.sessionType === 'run_walk' ||
      day.sessionType === 'quality_8020' ||
      day.sessionType === 'tempo');

  if (hasRepeat) {
    const workSec = day.workSec ?? (day.sessionType === 'tempo' ? 480 : 90);
    const recSec = day.recoverSec ?? 120;
    const isEasyRunWalk = day.sessionType === 'easy_z2' || day.sessionType === 'long_run';
    const repeatTotalSec = day.repeatCount! * (workSec + recSec);
    const remainingSec = day.durationMin != null ? day.durationMin * 60 - repeatTotalSec : null;

    const includeWarmCooldown =
      hasExplicitWuCd ||
      !isEasyRunWalk ||
      (remainingSec != null && remainingSec >= 240);

    const isHighZoneInterval = resolvedZone >= 4 || borderlineZ4Z5;
    let recoverTargetStep: SingleStep;
    if (isHighZoneInterval) {
      const hasValidMax = maxHr != null && Number.isFinite(maxHr) && maxHr > 0;
      const [z1Lo] = hasValidMax ? getZoneBpm(1, maxHr, restingHr ?? null) : [0];
      const [, z2Hi] = hasValidMax ? getZoneBpm(2, maxHr, restingHr ?? null) : [0, 0];
      recoverTargetStep = {
        id: `${idPrefix}-r`,
        type: 'step',
        kind: 'recover',
        durationType: 'time',
        durationValue: recSec,
        targetType: hasValidMax ? 'custom_hr' : 'hr_zone',
        ...(hasValidMax ? { hrRange: [z1Lo, z2Hi] } : { hrZone: 2 }),
        note: 'Jalan aktif Z1–Z2 (tanpa alarm HR ketat di 30 dtk awal saat HR turun).',
      };
    } else {
      recoverTargetStep = {
        id: `${idPrefix}-r`,
        type: 'step',
        kind: 'recover',
        durationType: 'time',
        durationValue: recSec,
        targetType: 'hr_zone',
        hrZone: 1,
      };
    }

    const repeatBlock: WorkoutBlock = {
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
          ...(targetType === 'hr_zone' ? { hrZone: resolvedZone } : {}),
          ...(hr ? { hrRange: hr } : {}),
          ...(pace ? { paceRange: pace } : {}),
        },
        recoverTargetStep,
      ],
    };

    if (!includeWarmCooldown) {
      return normalizeStructuredSteps([repeatBlock]) ?? [];
    }

    // Hitung durasi & zona Warm Up / Cool Down secara dinamis
    let wuSec: number;
    let wuZone: HrZoneNumber;
    let cdSec: number;
    let cdZone: HrZoneNumber;

    if (isHighIntensity) {
      cdSec = explicitCdSec ?? 300; // 5 menit default untuk intensitas tinggi
      cdZone = explicitCdZone ?? 1;
      if (explicitWuSec != null) {
        wuSec = explicitWuSec;
      } else if (remainingSec != null && remainingSec < 900) {
        // Kalibrasi di rentang 8–10 menit (480–600 detik) menyesuaikan sisa durasi
        wuSec = Math.min(600, Math.max(480, remainingSec - cdSec));
      } else {
        wuSec = 600; // 10 menit default di Zona 2
      }
      wuZone = explicitWuZone ?? 2;
    } else {
      wuSec = explicitWuSec ?? 300; // 5 menit default untuk Easy / Long Run Run-Walk
      wuZone = explicitWuZone ?? (day.sessionType === 'run_walk' ? 1 : 2);
      if (explicitCdSec != null) {
        cdSec = explicitCdSec;
      } else if (remainingSec != null) {
        const afterWu = remainingSec - wuSec;
        cdSec = afterWu >= 270 ? 300 : afterWu >= 210 ? 240 : 180; // 3–5 menit
      } else {
        cdSec = 300; // 5 menit default bila durasi total tidak ditentukan
      }
      cdZone = explicitCdZone ?? 1;
    }

    const blocks: WorkoutBlock[] = [
      {
        id: `${idPrefix}-wu`,
        type: 'step',
        kind: 'warmup',
        durationType: 'time',
        durationValue: wuSec,
        targetType: 'hr_zone',
        hrZone: wuZone,
      },
      repeatBlock,
      {
        id: `${idPrefix}-cd`,
        type: 'step',
        kind: 'cooldown',
        durationType: 'time',
        durationValue: cdSec,
        targetType: 'hr_zone',
        hrZone: cdZone,
      },
    ];
    return normalizeStructuredSteps(blocks) ?? [];
  }

  const shouldWrapContinuousHighIntensity =
    isHighIntensity && day.durationMin != null && day.durationMin >= 30;
  if (hasExplicitWuCd || shouldWrapContinuousHighIntensity) {
    const wuSec = explicitWuSec ?? (isHighIntensity ? 600 : 300);
    const wuZone: HrZoneNumber = explicitWuZone ?? (isHighIntensity ? 2 : 1);
    const cdSec = explicitCdSec ?? 300;
    const cdZone: HrZoneNumber = explicitCdZone ?? 1;
    const includeWu = explicitWuSec != null || shouldWrapContinuousHighIntensity;
    const includeCd = explicitCdSec != null || shouldWrapContinuousHighIntensity;

    const totalSec = day.durationMin != null ? day.durationMin * 60 : null;
    const overhead = (includeWu ? wuSec : 0) + (includeCd ? cdSec : 0);
    const mainTimeSec =
      totalSec != null
        ? totalSec - overhead >= 300
          ? totalSec - overhead
          : totalSec
        : null;

    const blocks: WorkoutBlock[] = [];
    if (includeWu) {
      blocks.push({
        id: `${idPrefix}-wu`,
        type: 'step',
        kind: 'warmup',
        durationType: 'time',
        durationValue: wuSec,
        targetType: 'hr_zone',
        hrZone: wuZone,
      });
    }
    blocks.push({
      id: `${idPrefix}-main`,
      type: 'step',
      kind: day.sessionType === 'recovery' ? 'recover' : 'run',
      durationType: mainTimeSec != null ? 'time' : 'distance',
      durationValue: mainTimeSec != null ? mainTimeSec : Math.round((day.distanceKm ?? 4) * 1000),
      targetType,
      ...(targetType === 'hr_zone' ? { hrZone: resolvedZone } : {}),
      ...(hr ? { hrRange: hr } : {}),
      ...(pace ? { paceRange: pace } : {}),
      ...(day.notes ? { note: day.notes } : {}),
    });
    if (includeCd) {
      blocks.push({
        id: `${idPrefix}-cd`,
        type: 'step',
        kind: 'cooldown',
        durationType: 'time',
        durationValue: cdSec,
        targetType: 'hr_zone',
        hrZone: cdZone,
      });
    }
    return normalizeStructuredSteps(blocks) ?? [];
  }

  const single: SingleStep = {
    id: `${idPrefix}-main`,
    type: 'step',
    kind: day.sessionType === 'recovery' ? 'recover' : 'run',
    durationType: day.durationMin != null ? 'time' : 'distance',
    durationValue: day.durationMin != null ? day.durationMin * 60 : Math.round((day.distanceKm ?? 4) * 1000),
    targetType,
    ...(targetType === 'hr_zone' ? { hrZone: resolvedZone } : {}),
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
  restingHr?: number | null,
): PlanSession[] {
  const week0Monday = getMondayIso(program.startDate);
  const startDayNum = dayNum(program.startDate);
  const isImported = program.id.startsWith('imp-');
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
          ? summarizeWorkout(structuredSteps, maxHr ?? 195, restingHr ?? null, paceForEstimate)
          : null;
      const hasMultiOrRepeat =
        structuredSteps.length > 1 || structuredSteps[0]?.type === 'repeat';
      const effectiveDurationMin =
        day.durationMin == null || hasMultiOrRepeat
          ? (blocksSummary?.durationMin ?? day.durationMin)
          : day.durationMin;
      const effectiveDistanceKm =
        day.distanceKm != null && day.distanceKm > 0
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

  const customSessions = customProgramToPlanSessions(program, maxHr, restingHr);
  const { clearedByUser: _cl, deletedIds: _del, ...rest } = state;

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

export interface ImportProgramHrProfile {
  maxHr?: number | null;
  restingHr?: number | null;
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
  const restingHr = hrProfile?.restingHr ?? null;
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
