// Konfigurasi, deteksi, ekstraksi fase, dan komparasi berbasis pola sesi latihan (`sessionPattern`).
// Murni (tanpa UI/DOM) agar dapat diuji langsung dengan node:test.
import type {
  IntervalLap,
  PlanSession,
  SessionPattern,
  UserProfile,
  Workout,
  WorkoutBlock,
  WorkoutType,
} from '../types.ts';
import { vdot } from '../core/physiology.ts';
import { safeDivide } from '../core/math.ts';
import { getWorkoutWalkShare } from '../core/walkShare.ts';
import { SESSION_PATTERNS, SESSION_PATTERN_SET } from '../core/sessionPatternBase.ts';
import { cardiacDrift } from './drift.ts';
import { efficiencyFactor } from './workloadBase.ts';
import { calcHrZonePresetRange, zoneRestingHr } from '../core/hrZones.ts';
import { dayNum, isoFromLocal } from '../dates.ts';

export { SESSION_PATTERNS };
export type { SessionPattern };

export interface SessionPatternFilterOption {
  id: 'all' | SessionPattern;
  label: string;
}

export const PATTERN_FILTER_CHIPS: readonly SessionPatternFilterOption[] = [
  { id: 'all', label: 'Semua' },
  { id: 'recovery', label: 'Recovery Z1' },
  { id: 'easy', label: 'Easy Z2' },
  { id: 'easy_strides', label: 'Easy+Strides' },
  { id: 'long_run', label: 'Long Run' },
  { id: 'tempo', label: 'Tempo' },
  { id: 'interval', label: 'Interval' },
  { id: 'race_test', label: 'Tes/Race' },
] as const;

export interface PatternEditInput {
  workoutType?: WorkoutType;
  linkedScheduleId?: string | null;
  sessionPatternOverride?: SessionPattern | null;
}

export interface EasyStridesPhaseBreakdown {
  hasStructuredLaps: boolean;
  easyPhase: {
    durationSec: number;
    distanceKm: number;
    avgHr: number | null;
    avgPaceSec: number | null;
    avgCadence: number | null;
    ef: number | null;
  } | null;
  stridesPhase: {
    repsHit: number;
    repsPlanned: number | null;
    peakCadence: number | null;
    avgStrideLengthM: number | null;
    avgDurationSec: number | null;
    peakHr: number | null;
    fastestPaceSec: number | null;
  } | null;
}

export interface IntervalPhaseBreakdown {
  hasStructuredLaps: boolean;
  repsHit: number;
  repsPlanned: number | null;
  workAvgPaceSec: number | null;
  fastestWorkPaceSec: number | null;
  slowestWorkPaceSec: number | null;
  fadePct: number | null;
  spreadPct?: number | null;
  peakRepHr: number | null;
  avgHrRecoveryBpm: number | null;
  hrRecoveryPairsUsed?: number;
  hrRecoveryPairsTotal?: number;
  avgHrRecoveryRateBpmPerMin?: number | null;
  workAvgCadence: number | null;
}

export interface TempoPhaseBreakdown {
  hasCoreSeparation: boolean;
  corePaceSec: number | null;
  coreAvgHr: number | null;
  coreDurationSec: number | null;
  coreSplitDeltaSec: number | null;
  coreStrategyLabel: string | null;
  hrRiseBpm: number | null;
  timeInZ3Z4Pct: number | null;
}

export interface LongRunBreakdown {
  finalQuarterAvgHr: number | null;
  cadenceStartSpm: number | null;
  cadenceEndSpm: number | null;
  cadenceDropSpm: number | null;
}

export interface RaceTestBreakdown {
  targetPaceSecPerKm: number | null;
  paceDeltaSecPerKm: number | null;
  lastKmKickSec: number | null;
  cadenceKm45Avg: number | null;
  cadenceEarlierAvg: number | null;
  cadenceStableLate: boolean | null;
  estimatedVdot: number | null;
}

export interface PatternComparisonDelta {
  label: string;
  value: string;
  positive: boolean | null;
}

export interface PatternComparisonResult {
  hasPrevious: boolean;
  previousDate: number | null;
  pattern: SessionPattern;
  headline: string;
  tone: 'good' | 'warn' | 'neutral';
  deltas: PatternComparisonDelta[];
}

export interface SessionPatternProfile {
  pattern: SessionPattern;
  label: string;
  chipLabel: string;
  primaryMetrics: readonly string[];
  suppressedMetrics: readonly string[];
  suppressedNote: string;
}

export const PATTERN_PROFILES: Record<SessionPattern, SessionPatternProfile> = {
  recovery: {
    pattern: 'recovery',
    label: 'Recovery Z1',
    chipLabel: 'Recovery Z1',
    primaryMetrics: ['Kepatuhan HR Z1', 'TRIMP rendah', 'Rasio Jalan vs Jogging'],
    suppressedMetrics: ['Pace split /km', 'Cardiac drift'],
    suppressedNote: 'Pace split & cardiac drift diredam — fokus pemulihan Z1 tanpa beban.',
  },
  easy: {
    pattern: 'easy',
    label: 'Easy Z2',
    chipLabel: 'Easy Z2',
    primaryMetrics: ['Disiplin HR Z2', 'Run EF', 'Kadens & panjang langkah', 'Rasio Lari–Jalan'],
    suppressedMetrics: ['Pace rata-rata total saat ada jeda jalan', 'Lonjakan HR sesaat'],
    suppressedNote: 'Saat ada jeda jalan, evaluasi difokuskan pada fase lari (Run EF & Run Pace).',
  },
  easy_strides: {
    pattern: 'easy_strides',
    label: 'Easy + Strides',
    chipLabel: 'Easy+Strides',
    primaryMetrics: ['Fase 1 Easy (HR Z2, EF, kadens dasar)', 'Fase 2 Strides (rep, peak kadens, langkah, durasi)'],
    suppressedMetrics: ['Peringatan lonjakan peak HR', 'Penalti split km terakhir akibat strides'],
    suppressedNote: 'Lonjakan HR & pace cepat di blok strides tidak ditandai sebagai pelanggaran Z2.',
  },
  long_run: {
    pattern: 'long_run',
    label: 'Long Run',
    chipLabel: 'Long Run',
    primaryMetrics: ['Cardiac drift (≤ 5%)', 'Durasi/jarak vs jadwal', 'HR 25% km akhir', 'Drop kadens awal–akhir'],
    suppressedMetrics: ['Peak pace sesaat', 'Lonjakan HR singkat'],
    suppressedNote: 'Lonjakan pace/HR sesaat diabaikan; prioritas utama ketahanan & drift akhir.',
  },
  tempo: {
    pattern: 'tempo',
    label: 'Tempo / Threshold',
    chipLabel: 'Tempo',
    primaryMetrics: ['Stabilitas pace blok inti', 'Waktu di Z3/Z4', 'Even/negative split blok inti', 'Kenaikan HR blok inti'],
    suppressedMetrics: ['Warmup & cooldown dari pace rata-rata blok inti'],
    suppressedNote: 'Warmup & cooldown dipisahkan agar stabilitas pace & HR blok inti akurat.',
  },
  interval: {
    pattern: 'interval',
    label: 'Interval / VO2max',
    chipLabel: 'Interval',
    primaryMetrics: ['Rep tercapai', 'Konsistensi & penurunan pace kerja', 'Peak HR per rep', 'HR Recovery saat istirahat', 'Kadens kerja'],
    suppressedMetrics: ['Cardiac drift aerobik', 'Pace rata-rata keseluruhan'],
    suppressedNote: 'Cardiac drift & pace total diredam karena sesi terputus jeda pemulihan.',
  },
  race_test: {
    pattern: 'race_test',
    label: 'Tes / Race',
    chipLabel: 'Tes/Race',
    primaryMetrics: ['Selisih pace vs target', 'Strategi split', 'Finish kick km akhir', 'Avg HR vs ambang', 'Stabilitas kadens km 4–5'],
    suppressedMetrics: ['EF dibanding rata-rata Easy'],
    suppressedNote: 'Perbandingan EF terhadap patokan Easy diredam — fokus ke pace target & VDOT.',
  },
};

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function fmtShortDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
}

const dec1 = (x: number) => x.toFixed(1).replace('.', ',');
const dec2 = (x: number) => x.toFixed(2).replace('.', ',');

function fmtPaceMmSs(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function collectBlocksText(blocks?: readonly WorkoutBlock[]): string {
  if (!blocks || blocks.length === 0) return '';
  const parts: string[] = [];
  for (const b of blocks) {
    if (b.type === 'step') {
      if (b.note) parts.push(b.note);
      parts.push(b.kind);
    } else {
      parts.push(`${b.count}x`);
      for (const s of b.steps) {
        if (s.note) parts.push(s.note);
        parts.push(s.kind);
      }
    }
  }
  return parts.join(' ');
}

export function detectPatternFromText(
  text: string,
  fallbackKind?: PlanSession['kind'],
  fallbackZone?: PlanSession['zone'],
  fallbackWorkoutType?: WorkoutType,
): SessionPattern {
  const normalized = text.toLowerCase();

  if (/\bstrides?\b/i.test(normalized)) {
    return 'easy_strides';
  }
  if (/\b(billat|vo2\s*max|fartlek|intervals?)\b/i.test(normalized)) {
    return 'interval';
  }
  if (/\b(tempo|threshold)\b/i.test(normalized)) {
    return 'tempo';
  }
  if (/\b(run[-\s]walk|lari[-\s/]jalan)\b/i.test(normalized)) {
    return fallbackKind === 'long' ? 'long_run' : 'easy';
  }
  if (/\b(recovery|shakeout|pemulihan)\b/i.test(normalized)) {
    return 'recovery';
  }
  if (/\blong\b/i.test(normalized)) {
    return 'long_run';
  }
  if (/\b(tes|test|race|5k)\b/i.test(normalized)) {
    return 'race_test';
  }

  if (fallbackKind === 'race') return 'race_test';
  if (fallbackKind === 'long') return 'long_run';
  if (fallbackKind === 'rest') return 'recovery';
  if (fallbackKind === 'speed') {
    if (fallbackZone === 'test' || fallbackZone === 'race') return 'race_test';
    return fallbackZone === 'interval' ? 'interval' : 'tempo';
  }
  if (fallbackKind === 'recovery') {
    if (fallbackWorkoutType === 'walk') return 'recovery';
    return 'easy';
  }

  return fallbackPatternFromWorkoutType(fallbackWorkoutType ?? 'easy');
}

export function fallbackPatternFromWorkoutType(workoutType: WorkoutType): SessionPattern {
  switch (workoutType) {
    case 'walk':
      return 'recovery';
    case 'long_run':
      return 'long_run';
    case 'tempo':
      return 'tempo';
    case 'interval':
      return 'interval';
    case 'race':
      return 'race_test';
    case 'easy':
    default:
      return 'easy';
  }
}

export function detectPatternFromPlanSession(
  session: PlanSession,
  workoutType: WorkoutType = 'easy',
): SessionPattern {
  if (session.test || session.kind === 'race') return 'race_test';

  const combined = [
    session.name,
    session.note ?? '',
    ...(session.steps ?? []),
    collectBlocksText(session.structuredSteps),
  ]
    .filter(Boolean)
    .join(' ');

  const hasRepeatBlock = session.structuredSteps?.some((b) => b.type === 'repeat' && b.count > 1) ?? false;
  const detected = detectPatternFromText(combined, session.kind, session.zone, workoutType);

  // Jika speed session punya repeat block tanpa kata kunci spesifik, anggap interval
  if (detected === 'tempo' && session.kind === 'speed' && hasRepeatBlock && !/\b(tempo|threshold)\b/i.test(combined)) {
    return 'interval';
  }
  return detected;
}

const NON_EASY_COMPATIBLE_PATTERNS: Record<Exclude<WorkoutType, 'easy'>, readonly SessionPattern[]> = {
  walk: ['recovery'],
  long_run: ['long_run'],
  tempo: ['tempo'],
  interval: ['interval'],
  race: ['race_test'],
};

/**
 * Cocokkan sesi latihan terhadap jadwal program:
 * 1. Prioritaskan `linkedScheduleId` (tepat berdasarkan ID sesi jadwal).
 * 2. Fallback tanggal yang sama + `kind` terdekat (hanya izinkan fallback lintas-kind bila tipe lari masih umum `'easy'`).
 * 3. Fallback tanggal terdekat (±1 hari) dengan `kind` cocok.
 */
export function matchPlanForWorkout(
  workout: Pick<Workout, 'date' | 'workoutType' | 'linkedScheduleId'>,
  plannedSessions?: readonly PlanSession[],
  edit?: PatternEditInput,
): PlanSession | null {
  if (!plannedSessions || plannedSessions.length === 0) return null;

  const effectiveWorkoutType = edit?.workoutType ?? workout.workoutType;
  const effectiveLinkedId =
    edit && 'linkedScheduleId' in edit ? edit.linkedScheduleId : workout.linkedScheduleId;
  if (typeof effectiveLinkedId === 'string' && effectiveLinkedId.trim()) {
    const trimmed = effectiveLinkedId.trim();
    const direct = plannedSessions.find((s) => s.id === trimmed);
    if (direct) return direct;
  }

  if (effectiveWorkoutType === 'walk') return null;

  const wIso = isoFromLocal(workout.date);
  const wantKind =
    effectiveWorkoutType === 'race'
      ? 'race'
      : effectiveWorkoutType === 'long_run'
        ? 'long'
        : effectiveWorkoutType === 'tempo' || effectiveWorkoutType === 'interval'
          ? 'speed'
          : 'recovery';

  const sameDay = plannedSessions.filter((s) => s.date === wIso && s.kind !== 'rest');
  if (sameDay.length === 1) {
    if (effectiveWorkoutType === 'easy' || sameDay[0].kind === wantKind) {
      return sameDay[0];
    }
    return null;
  }
  if (sameDay.length > 1) {
    const exact = sameDay.find((s) => s.kind === wantKind);
    if (exact) return exact;
    return effectiveWorkoutType === 'easy' ? sameDay[0] : null;
  }

  const wDay = dayNum(wIso);
  const nearby = plannedSessions
    .filter((s) => s.kind !== 'rest' && s.kind === wantKind && Math.abs(dayNum(s.date) - wDay) <= 1)
    .sort((a, b) => Math.abs(dayNum(a.date) - wDay) - Math.abs(dayNum(b.date) - wDay));
  return nearby[0] ?? null;
}

/**
 * Resolve pola sesi secara deterministik:
 * 1. Override manual (`WorkoutEdit` / `workout.sessionPatternOverride`).
 * 2. Perubahan eksplisit `workoutType` pada `edit` tanpa override baru.
 * 3. Sesi program (`matchedPlan` via `linkedScheduleId` atau fallback tanggal+kind) selama tidak konflik dengan `workoutType` spesifik.
 * 4. Fallback akhir dari `workoutType`.
 */
export function resolveSessionPattern(
  workout: Pick<Workout, 'workoutType' | 'linkedScheduleId' | 'sessionPatternOverride'>,
  scheduledSession?: PlanSession | null,
  edit?: PatternEditInput,
): SessionPattern {
  const effectiveOverride =
    edit && 'sessionPatternOverride' in edit
      ? edit.sessionPatternOverride
      : workout.sessionPatternOverride;

  if (effectiveOverride && SESSION_PATTERN_SET.has(effectiveOverride)) {
    return effectiveOverride;
  }

  const effectiveWorkoutType = edit?.workoutType ?? workout.workoutType;

  if (
    edit?.workoutType != null &&
    edit.workoutType !== workout.workoutType &&
    !effectiveOverride
  ) {
    return fallbackPatternFromWorkoutType(edit.workoutType);
  }

  if (scheduledSession) {
    const planPattern = detectPatternFromPlanSession(scheduledSession, effectiveWorkoutType);
    if (effectiveWorkoutType === 'easy') {
      return planPattern;
    }
    if (NON_EASY_COMPATIBLE_PATTERNS[effectiveWorkoutType].includes(planPattern)) {
      return planPattern;
    }
    return fallbackPatternFromWorkoutType(effectiveWorkoutType);
  }

  return fallbackPatternFromWorkoutType(effectiveWorkoutType);
}

/** Ekstrak target repetisi yang direncanakan dari jadwal program (mis. `4 strides` atau `6×`). */
export function extractPlannedReps(scheduledSession?: PlanSession | null, pattern?: SessionPattern): number | null {
  if (!scheduledSession) return null;
  if (scheduledSession.structuredSteps) {
    const repeats = scheduledSession.structuredSteps.filter(
      (b): b is Extract<WorkoutBlock, { type: 'repeat' }> => b.type === 'repeat' && b.count > 1,
    );
    if (repeats.length > 0) {
      return repeats[repeats.length - 1].count;
    }
  }
  const text = `${scheduledSession.name} ${(scheduledSession.steps ?? []).join(' ')}`;
  if (pattern === 'easy_strides') {
    const m = /(\d+)\s*(?:[×x]\s*)?strides?/i.exec(text);
    if (m) return Number(m[1]);
  }
  const repMatch = /(\d+)\s*[×x]/i.exec(text);
  return repMatch ? Number(repMatch[1]) : null;
}

function weightedMean(
  laps: readonly IntervalLap[],
  pickVal: (l: IntervalLap) => number | null | undefined,
  pickWeight: (l: IntervalLap) => number = (l) => Math.max(1, l.durationSec),
): number | null {
  let num = 0;
  let den = 0;
  for (const l of laps) {
    const v = pickVal(l);
    const w = pickWeight(l);
    if (v != null && Number.isFinite(v) && v > 0 && Number.isFinite(w) && w > 0) {
      num += v * w;
      den += w;
    }
  }
  return den > 0 ? num / den : null;
}

function inferContrastCutoff(laps: readonly IntervalLap[]): number | null {
  const validPaces = laps
    .filter((l) => l.durationSec >= 10 && l.paceSec != null && Number.isFinite(l.paceSec) && l.paceSec > 0)
    .map((l) => l.paceSec as number);
  if (validPaces.length < 3) return null;
  const minPace = Math.min(...validPaces);
  const maxPace = Math.max(...validPaces);
  if (maxPace < minPace * 1.25) return null;
  return Math.sqrt(minPace * maxPace);
}

/** Pisahkan Fase 1 (Easy) dan Fase 2 (Strides) dari `intervalLaps` Garmin FIT. */
export function extractEasyStridesBreakdown(
  workout: Pick<Workout, 'intervalLaps' | 'maxCadence' | 'maxHr'>,
  scheduledSession?: PlanSession | null,
): EasyStridesPhaseBreakdown {
  const laps = workout.intervalLaps ?? [];
  const repsPlanned = extractPlannedReps(scheduledSession, 'easy_strides');
  if (laps.length === 0) {
    return { hasStructuredLaps: false, easyPhase: null, stridesPhase: null };
  }

  const longEasyCandidates = laps.filter(
    (l) =>
      l.stepType === 'warmup' ||
      (l.stepType !== 'recover' && (l.durationSec >= 120 || l.distanceKm >= 0.35)),
  );
  const easyPaceRef =
    weightedMean(longEasyCandidates.length > 0 ? longEasyCandidates : laps, (l) => l.paceSec) ?? 420;

  const strideLaps: IntervalLap[] = [];
  const easyLaps: IntervalLap[] = [];

  for (const l of laps) {
    const isShortFast =
      l.durationSec > 0 &&
      l.durationSec <= 75 &&
      l.distanceKm <= 0.3 &&
      l.stepType !== 'recover' &&
      l.stepType !== 'cooldown' &&
      ((l.paceSec != null && l.paceSec > 0 && l.paceSec <= easyPaceRef * 0.88) ||
        (l.avgCadence != null && l.avgCadence >= 176) ||
        (l.stepType === 'run' && l.durationSec <= 60));

    if (isShortFast) {
      strideLaps.push(l);
    } else if (l.stepType !== 'recover') {
      easyLaps.push(l);
    } else if (strideLaps.length === 0) {
      // Recover awal sebelum strides tetap bagian easy/run-walk
      easyLaps.push(l);
    }
  }

  if (strideLaps.length === 0) {
    return { hasStructuredLaps: false, easyPhase: null, stridesPhase: null };
  }

  const easySource = easyLaps.length > 0 ? easyLaps : laps.filter((l) => !strideLaps.includes(l));
  const easyDur = easySource.reduce((s, l) => s + Math.max(0, l.durationSec), 0);
  const easyDist = easySource.reduce((s, l) => s + Math.max(0, l.distanceKm), 0);
  const easyAvgHr = weightedMean(easySource, (l) => l.avgHr);
  const easyAvgPace =
    easyDist > 0 && easyDur > 0 ? easyDur / easyDist : weightedMean(easySource, (l) => l.paceSec);
  const easyAvgCad = weightedMean(easySource, (l) => l.avgCadence);
  const easyEf =
    easyDist > 0 && easyDur > 0 && easyAvgHr != null && easyAvgHr > 0
      ? safeDivide((easyDist * 1000) / (easyDur / 60), easyAvgHr, 0)
      : null;

  const strideCads = strideLaps
    .map((l) => l.avgCadence)
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
  const peakCadence =
    strideCads.length > 0
      ? Math.round(Math.max(...strideCads))
      : workout.maxCadence != null && workout.maxCadence > 0
        ? Math.round(workout.maxCadence)
        : null;

  const strideSteps = strideLaps
    .map((l) => {
      if (l.avgStepLengthM != null && Number.isFinite(l.avgStepLengthM) && l.avgStepLengthM > 0) {
        return l.avgStepLengthM;
      }
      if (l.paceSec != null && l.paceSec > 0 && l.avgCadence != null && l.avgCadence > 0) {
        const step = (1000 / l.paceSec) / (l.avgCadence / 60);
        return step >= 0.4 && step <= 2.8 ? step : null;
      }
      return null;
    })
    .filter((v): v is number => v != null);
  const avgStrideLengthM =
    strideSteps.length > 0
      ? Math.round((strideSteps.reduce((a, b) => a + b, 0) / strideSteps.length) * 100) / 100
      : null;

  const strideHrs = strideLaps
    .map((l) => l.maxHr ?? l.avgHr)
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
  const peakHr =
    strideHrs.length > 0
      ? Math.round(Math.max(...strideHrs))
      : workout.maxHr != null && workout.maxHr > 0
        ? Math.round(workout.maxHr)
        : null;

  const stridePaces = strideLaps
    .map((l) => l.paceSec)
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
  const fastestPaceSec = stridePaces.length > 0 ? Math.min(...stridePaces) : null;
  const avgDurationSec = Math.round(
    strideLaps.reduce((s, l) => s + Math.max(0, l.durationSec), 0) / strideLaps.length,
  );

  return {
    hasStructuredLaps: true,
    easyPhase:
      easySource.length > 0
        ? {
            durationSec: Math.round(easyDur),
            distanceKm: Math.round(easyDist * 100) / 100,
            avgHr: easyAvgHr != null ? Math.round(easyAvgHr) : null,
            avgPaceSec: easyAvgPace != null ? Math.round(easyAvgPace) : null,
            avgCadence: easyAvgCad != null ? Math.round(easyAvgCad) : null,
            ef: easyEf != null && easyEf > 0 ? Math.round(easyEf * 100) / 100 : null,
          }
        : null,
    stridesPhase: {
      repsHit: strideLaps.length,
      repsPlanned,
      peakCadence,
      avgStrideLengthM,
      avgDurationSec,
      peakHr,
      fastestPaceSec: fastestPaceSec != null ? Math.round(fastestPaceSec) : null,
    },
  };
}

/** Ekstrak statistik blok kerja vs istirahat dari `intervalLaps` untuk pola `interval`. */
export function extractIntervalBreakdown(
  workout: Pick<Workout, 'intervalLaps' | 'maxHr'>,
  scheduledSession?: PlanSession | null,
): IntervalPhaseBreakdown {
  const laps = workout.intervalLaps ?? [];
  const repsPlanned = extractPlannedReps(scheduledSession, 'interval');
  if (laps.length === 0) {
    return {
      hasStructuredLaps: false,
      repsHit: 0,
      repsPlanned,
      workAvgPaceSec: null,
      fastestWorkPaceSec: null,
      slowestWorkPaceSec: null,
      fadePct: null,
      spreadPct: null,
      peakRepHr: workout.maxHr != null && workout.maxHr > 0 ? Math.round(workout.maxHr) : null,
      avgHrRecoveryBpm: null,
      workAvgCadence: null,
    };
  }

  const hasExplicitWork = laps.some((l) => l.stepType === 'run');
  const cutoff = hasExplicitWork ? null : inferContrastCutoff(laps);

  const classified = laps.map((l) => {
    if (l.stepType === 'run' || l.stepType === 'recover' || l.stepType === 'warmup' || l.stepType === 'cooldown') {
      return { lap: l, role: l.stepType };
    }
    if (cutoff != null && l.paceSec != null && l.paceSec > 0) {
      return { lap: l, role: l.paceSec <= cutoff ? ('run' as const) : ('recover' as const) };
    }
    return { lap: l, role: 'lap' as const };
  });

  const workLaps = classified.filter((c) => c.role === 'run').map((c) => c.lap);
  if (workLaps.length === 0) {
    return {
      hasStructuredLaps: false,
      repsHit: 0,
      repsPlanned,
      workAvgPaceSec: null,
      fastestWorkPaceSec: null,
      slowestWorkPaceSec: null,
      fadePct: null,
      spreadPct: null,
      peakRepHr: workout.maxHr != null && workout.maxHr > 0 ? Math.round(workout.maxHr) : null,
      avgHrRecoveryBpm: null,
      workAvgCadence: null,
    };
  }

  const workPaces = workLaps
    .map((l) => l.paceSec)
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
  const workAvgPaceSec = weightedMean(workLaps, (l) => l.paceSec);
  const fastestWorkPaceSec = workPaces.length > 0 ? Math.min(...workPaces) : null;
  const slowestWorkPaceSec = workPaces.length > 0 ? Math.max(...workPaces) : null;
  const spreadPct =
    workPaces.length >= 2 && fastestWorkPaceSec != null && fastestWorkPaceSec > 0 && slowestWorkPaceSec != null
      ? Math.round(((slowestWorkPaceSec - fastestWorkPaceSec) / fastestWorkPaceSec) * 1000) / 10
      : null;
  let fadePct: number | null = null;
  if (workPaces.length >= 2) {
    const half = Math.floor(workPaces.length / 2);
    const firstHalf = workPaces.slice(0, half);
    const lastHalf = workPaces.slice(workPaces.length - half);
    const firstAvg = firstHalf.reduce((a, b) => a + b, 0) / firstHalf.length;
    const lastAvg = lastHalf.reduce((a, b) => a + b, 0) / lastHalf.length;
    if (firstAvg > 0) {
      fadePct = Math.round(((lastAvg - firstAvg) / firstAvg) * 1000) / 10;
    }
  }

  const workHrs = workLaps
    .map((l) => l.maxHr ?? l.avgHr)
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
  const peakRepHr =
    workHrs.length > 0
      ? Math.round(Math.max(...workHrs))
      : workout.maxHr != null && workout.maxHr > 0
        ? Math.round(workout.maxHr)
        : null;

  const hrDrops: number[] = [];
  const hrRatesPerMin: number[] = [];
  let hrRecoveryPairsTotal = 0;
  for (let i = 0; i < classified.length - 1; i++) {
    if (classified[i].role === 'run' && classified[i + 1].role === 'recover') {
      hrRecoveryPairsTotal += 1;
      const wHr = classified[i].lap.maxHr ?? classified[i].lap.avgHr;
      const rHr = classified[i + 1].lap.avgHr;
      const rDurSec = classified[i + 1].lap.durationSec;
      if (wHr != null && rHr != null && Number.isFinite(wHr) && Number.isFinite(rHr)) {
        const drop = wHr - rHr;
        hrDrops.push(drop);
        if (Number.isFinite(rDurSec) && rDurSec > 0) {
          hrRatesPerMin.push(drop / (rDurSec / 60));
        }
      }
    }
  }
  const avgHrRecoveryBpm =
    hrDrops.length > 0 ? Math.round(hrDrops.reduce((a, b) => a + b, 0) / hrDrops.length) : null;
  const avgHrRecoveryRateBpmPerMin =
    hrRatesPerMin.length > 0
      ? Math.round((hrRatesPerMin.reduce((a, b) => a + b, 0) / hrRatesPerMin.length) * 10) / 10
      : null;

  const workCad = weightedMean(workLaps, (l) => l.avgCadence);

  return {
    hasStructuredLaps: true,
    repsHit: workLaps.length,
    repsPlanned,
    workAvgPaceSec: workAvgPaceSec != null ? Math.round(workAvgPaceSec) : null,
    fastestWorkPaceSec: fastestWorkPaceSec != null ? Math.round(fastestWorkPaceSec) : null,
    slowestWorkPaceSec: slowestWorkPaceSec != null ? Math.round(slowestWorkPaceSec) : null,
    fadePct,
    spreadPct,
    peakRepHr,
    avgHrRecoveryBpm,
    hrRecoveryPairsUsed: hrDrops.length,
    hrRecoveryPairsTotal,
    avgHrRecoveryRateBpmPerMin,
    workAvgCadence: workCad != null ? Math.round(workCad) : null,
  };
}

/** Ekstrak blok inti Tempo (pisahkan warmup & cooldown). */
export function extractTempoBreakdown(workout: Workout): TempoPhaseBreakdown {
  const intervalLaps = workout.intervalLaps ?? [];
  const coreExplicit = intervalLaps.filter((l) => l.stepType === 'run');
  const timeInZ3Z4Pct =
    workout.hrZonePct && workout.hrZonePct.length === 5
      ? Math.round((workout.hrZonePct[2] ?? 0) + (workout.hrZonePct[3] ?? 0))
      : null;

  if (coreExplicit.length > 0) {
    const coreDur = coreExplicit.reduce((s, l) => s + Math.max(0, l.durationSec), 0);
    const corePace = weightedMean(coreExplicit, (l) => l.paceSec);
    const coreHr = weightedMean(coreExplicit, (l) => l.avgHr);
    const coreHrs = coreExplicit
      .map((l) => l.avgHr)
      .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
    const hrRiseBpm = coreHrs.length >= 2 ? Math.round(coreHrs[coreHrs.length - 1] - coreHrs[0]) : null;
    let coreSplitDeltaSec: number | null = null;
    let coreStrategyLabel: string | null = null;
    if (coreExplicit.length >= 2) {
      const mid = Math.floor(coreExplicit.length / 2);
      const p1 = weightedMean(coreExplicit.slice(0, mid), (l) => l.paceSec);
      const p2 = weightedMean(coreExplicit.slice(mid), (l) => l.paceSec);
      if (p1 != null && p2 != null) {
        coreSplitDeltaSec = Math.round(p2 - p1);
        coreStrategyLabel =
          coreSplitDeltaSec <= -3 ? 'Negative Split' : coreSplitDeltaSec <= 5 ? 'Even Split' : 'Positive Split';
      }
    }
    return {
      hasCoreSeparation: intervalLaps.some((l) => l.stepType === 'warmup' || l.stepType === 'cooldown'),
      corePaceSec: corePace != null ? Math.round(corePace) : null,
      coreAvgHr: coreHr != null ? Math.round(coreHr) : null,
      coreDurationSec: Math.round(coreDur),
      coreSplitDeltaSec,
      coreStrategyLabel,
      hrRiseBpm,
      timeInZ3Z4Pct,
    };
  }

  // Fallback dari lap per-km: abaikan km pertama/terakhir bila jelas lebih lambat (>15% lebih lambat dari median)
  const validLaps = workout.laps.filter((l) => l.paceSec > 0 && Number.isFinite(l.paceSec));
  if (validLaps.length >= 4) {
    const sortedPaces = [...validLaps].map((l) => l.paceSec).sort((a, b) => a - b);
    const medianPace = sortedPaces[Math.floor(sortedPaces.length / 2)];
    let startIdx = 0;
    let endIdx = validLaps.length;
    if (validLaps[0].paceSec > medianPace * 1.15) startIdx = 1;
    if (validLaps[validLaps.length - 1].paceSec > medianPace * 1.15 && endIdx - startIdx > 2) endIdx -= 1;
    const coreKm = validLaps.slice(startIdx, endIdx);
    const corePace = coreKm.reduce((s, l) => s + l.paceSec, 0) / coreKm.length;
    const coreHrs = coreKm
      .map((l) => l.avgHr)
      .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
    const coreHr = coreHrs.length > 0 ? coreHrs.reduce((a, b) => a + b, 0) / coreHrs.length : null;
    const hrRiseBpm = coreHrs.length >= 2 ? Math.round(coreHrs[coreHrs.length - 1] - coreHrs[0]) : null;
    const mid = Math.floor(coreKm.length / 2);
    const p1 = coreKm.slice(0, mid).reduce((s, l) => s + l.paceSec, 0) / Math.max(1, mid);
    const p2 = coreKm.slice(mid).reduce((s, l) => s + l.paceSec, 0) / Math.max(1, coreKm.length - mid);
    const coreSplitDeltaSec = coreKm.length >= 2 ? Math.round(p2 - p1) : null;
    const coreStrategyLabel =
      coreSplitDeltaSec == null
        ? null
        : coreSplitDeltaSec <= -3
          ? 'Negative Split'
          : coreSplitDeltaSec <= 5
            ? 'Even Split'
            : 'Positive Split';

    return {
      hasCoreSeparation: startIdx > 0 || endIdx < validLaps.length,
      corePaceSec: Math.round(corePace),
      coreAvgHr: coreHr != null ? Math.round(coreHr) : null,
      coreDurationSec: Math.round(coreKm.reduce((s, l) => s + l.paceSec, 0)),
      coreSplitDeltaSec,
      coreStrategyLabel,
      hrRiseBpm,
      timeInZ3Z4Pct,
    };
  }

  return {
    hasCoreSeparation: false,
    corePaceSec: workout.avgPaceSecPerKm > 0 ? Math.round(workout.avgPaceSecPerKm) : null,
    coreAvgHr: workout.avgHr != null && workout.avgHr > 0 ? Math.round(workout.avgHr) : null,
    coreDurationSec: Math.round(workout.durationSec),
    coreSplitDeltaSec: null,
    coreStrategyLabel: null,
    hrRiseBpm: null,
    timeInZ3Z4Pct,
  };
}

/** Ekstrak metrik ketahanan akhir untuk `long_run` (HR 25% akhir & penurunan kadens). */
export function extractLongRunBreakdown(workout: Workout): LongRunBreakdown {
  const hrLaps = workout.laps.filter((l) => l.avgHr != null && l.avgHr > 0);
  let finalQuarterAvgHr: number | null = null;
  if (hrLaps.length > 0) {
    const tailCount = Math.max(1, Math.ceil(hrLaps.length * 0.25));
    const tail = hrLaps.slice(-tailCount);
    finalQuarterAvgHr = Math.round(tail.reduce((s, l) => s + (l.avgHr as number), 0) / tail.length);
  }

  const cadLaps = workout.laps.filter((l) => l.avgCadence != null && l.avgCadence > 0);
  let cadenceStartSpm: number | null = null;
  let cadenceEndSpm: number | null = null;
  let cadenceDropSpm: number | null = null;
  if (cadLaps.length >= 2) {
    const sliceLen = Math.max(1, Math.floor(cadLaps.length / 3));
    const startSlice = cadLaps.slice(0, sliceLen);
    const endSlice = cadLaps.slice(-sliceLen);
    cadenceStartSpm = Math.round(
      startSlice.reduce((s, l) => s + (l.avgCadence as number), 0) / startSlice.length,
    );
    cadenceEndSpm = Math.round(
      endSlice.reduce((s, l) => s + (l.avgCadence as number), 0) / endSlice.length,
    );
    cadenceDropSpm = cadenceStartSpm - cadenceEndSpm;
  }

  return {
    finalQuarterAvgHr,
    cadenceStartSpm,
    cadenceEndSpm,
    cadenceDropSpm,
  };
}

/** Ekstrak evaluasi Tes / Race terhadap pace target & VDOT. */
export function extractRaceTestBreakdown(
  workout: Workout,
  targetRacePaceSecPerKm?: number | null,
): RaceTestBreakdown {
  const validPace = workout.avgPaceSecPerKm > 0 && Number.isFinite(workout.avgPaceSecPerKm)
    ? workout.avgPaceSecPerKm
    : null;
  const targetPace =
    targetRacePaceSecPerKm != null && Number.isFinite(targetRacePaceSecPerKm) && targetRacePaceSecPerKm > 0
      ? targetRacePaceSecPerKm
      : null;
  const paceDeltaSecPerKm =
    validPace != null && targetPace != null ? Math.round(validPace - targetPace) : null;

  const validLaps = workout.laps.filter((l) => l.paceSec > 0 && Number.isFinite(l.paceSec));
  let lastKmKickSec: number | null = null;
  if (validLaps.length >= 2) {
    const earlierAvg =
      validLaps.slice(0, -1).reduce((s, l) => s + l.paceSec, 0) / (validLaps.length - 1);
    lastKmKickSec = Math.round(validLaps[validLaps.length - 1].paceSec - earlierAvg); // negatif = finish kick lebih cepat
  }

  const cadKm45 = workout.laps.filter((l) => l.km >= 4 && l.avgCadence != null && l.avgCadence > 0);
  const cadEarlier = workout.laps.filter((l) => l.km < 4 && l.avgCadence != null && l.avgCadence > 0);
  const cadenceKm45Avg =
    cadKm45.length > 0
      ? Math.round(cadKm45.reduce((s, l) => s + (l.avgCadence as number), 0) / cadKm45.length)
      : null;
  const cadenceEarlierAvg =
    cadEarlier.length > 0
      ? Math.round(cadEarlier.reduce((s, l) => s + (l.avgCadence as number), 0) / cadEarlier.length)
      : null;
  const cadenceStableLate =
    cadenceKm45Avg != null && cadenceEarlierAvg != null
      ? cadenceEarlierAvg - cadenceKm45Avg <= 4
      : null;

  const rawVdot =
    workout.distanceKm >= 1 && workout.durationSec > 0
      ? vdot(workout.distanceKm * 1000, workout.durationSec)
      : 0;
  const estimatedVdot = rawVdot > 0 ? Math.round(rawVdot * 10) / 10 : null;

  return {
    targetPaceSecPerKm: targetPace != null ? Math.round(targetPace) : null,
    paceDeltaSecPerKm,
    lastKmKickSec,
    cadenceKm45Avg,
    cadenceEarlierAvg,
    cadenceStableLate,
    estimatedVdot,
  };
}

/** Hitung rentang zona HR dinamis (Z1–Z5) dari profil HRR/%HRmaks aktif (tanpa hardcode). */
export function getDynamicPatternHrRange(
  zoneNum: 1 | 2 | 3 | 4 | 5,
  profile: Pick<UserProfile, 'restingHr' | 'maxHr' | 'hrMethod'>,
  maxHr: number | null,
): [number, number] | null {
  const restHr = zoneRestingHr(profile);
  const r = calcHrZonePresetRange(zoneNum, maxHr, restHr);
  return r ? [r.min, r.max] : null;
}

/** Cari sesi sebelumnya yang paling baru dengan `SessionPattern` yang SAMA. */
export function findPreviousSamePatternWorkout(
  current: Workout,
  currentPattern: SessionPattern,
  allWorkouts?: readonly Workout[],
  plannedSessions?: readonly PlanSession[],
): Workout | null {
  if (!allWorkouts || allWorkouts.length === 0) return null;
  const earlier = allWorkouts
    .filter((w) => {
      if (current.id != null && w.id != null && w.id === current.id) return false;
      return w.date < current.date;
    })
    .sort((a, b) => b.date - a.date);

  for (const cand of earlier) {
    const candPlan = matchPlanForWorkout(cand, plannedSessions);
    const candPattern = resolveSessionPattern(cand, candPlan);
    if (candPattern === currentPattern) return cand;
  }
  return null;
}

/** Bandingkan sesi saat ini dengan sesi sebelumnya pada pola yang SAMA. */
export function compareWithPrevious(
  current: Workout,
  prevSamePattern: Workout | null,
  pattern: SessionPattern,
  opts?: {
    targetRacePaceSecPerKm?: number | null;
    currentScheduled?: PlanSession | null;
    prevScheduled?: PlanSession | null;
  },
): PatternComparisonResult {
  const prof = PATTERN_PROFILES[pattern];
  if (!prevSamePattern) {
    return {
      hasPrevious: false,
      previousDate: null,
      pattern,
      headline: `Sesi ${prof.chipLabel} pertama`,
      tone: 'neutral',
      deltas: [],
    };
  }

  const prevDateLabel = fmtShortDate(prevSamePattern.date);
  const typeMismatchSuffix =
    prevSamePattern.workoutType !== current.workoutType ? ` (${prevSamePattern.workoutType})` : '';
  const prefix = `vs ${prof.chipLabel} ${prevDateLabel}${typeMismatchSuffix}`;
  const deltas: PatternComparisonDelta[] = [];
  let tone: PatternComparisonResult['tone'] = 'neutral';

  const curHr = current.avgHr != null && current.avgHr > 0 ? Math.round(current.avgHr) : null;
  const prevHr =
    prevSamePattern.avgHr != null && prevSamePattern.avgHr > 0 ? Math.round(prevSamePattern.avgHr) : null;
  const hrDelta = curHr != null && prevHr != null ? curHr - prevHr : null;

  if (pattern === 'recovery') {
    const durDeltaMin = Math.round((current.durationSec - prevSamePattern.durationSec) / 60);
    if (hrDelta != null) {
      deltas.push({
        label: 'HR rata-rata',
        value: `${hrDelta > 0 ? '+' : ''}${hrDelta} bpm`,
        positive: hrDelta <= 0,
      });
      if (hrDelta <= -2) tone = 'good';
      else if (hrDelta >= 4) tone = 'warn';
    }
    if (durDeltaMin !== 0) {
      deltas.push({
        label: 'Durasi',
        value: `${durDeltaMin > 0 ? '+' : ''}${durDeltaMin} mnt`,
        positive: null,
      });
    }
  } else if (pattern === 'easy') {
    const curEf = current.runEfficiencyFactor ?? current.efficiencyFactor ?? efficiencyFactor(current);
    const prevEf =
      prevSamePattern.runEfficiencyFactor ??
      prevSamePattern.efficiencyFactor ??
      efficiencyFactor(prevSamePattern);
    if (curEf != null && prevEf != null && prevEf > 0) {
      const efPct = ((curEf - prevEf) / prevEf) * 100;
      deltas.push({
        label: 'Run EF',
        value: `${efPct >= 0 ? '+' : ''}${dec1(efPct)}%`,
        positive: efPct >= 0,
      });
      if (efPct >= 1.5) tone = 'good';
      else if (efPct <= -3) tone = 'warn';
    }
    const curCad = current.runAvgCadence ?? current.avgCadence;
    const prevCad = prevSamePattern.runAvgCadence ?? prevSamePattern.avgCadence;
    if (curCad != null && curCad > 0 && prevCad != null && prevCad > 0) {
      const cadDiff = Math.round(curCad - prevCad);
      deltas.push({
        label: 'Kadens',
        value: `${cadDiff > 0 ? '+' : ''}${cadDiff} spm`,
        positive: cadDiff >= 0,
      });
    }
    if (hrDelta != null) {
      deltas.push({
        label: 'HR',
        value: `${hrDelta > 0 ? '+' : ''}${hrDelta} bpm`,
        positive: hrDelta <= 0,
      });
    }
  } else if (pattern === 'easy_strides') {
    const curBd = extractEasyStridesBreakdown(current, opts?.currentScheduled);
    const prevBd = extractEasyStridesBreakdown(prevSamePattern, opts?.prevScheduled);
    const curPeakCad = curBd.stridesPhase?.peakCadence ?? current.maxCadence;
    const prevPeakCad = prevBd.stridesPhase?.peakCadence ?? prevSamePattern.maxCadence;
    if (curPeakCad != null && prevPeakCad != null) {
      const cadDiff = Math.round(curPeakCad - prevPeakCad);
      deltas.push({
        label: 'Peak kadens',
        value: `${cadDiff > 0 ? '+' : ''}${cadDiff} spm`,
        positive: cadDiff >= 0,
      });
      if (cadDiff > 0) tone = 'good';
    }
    const curEasyHr = curBd.easyPhase?.avgHr ?? curHr;
    const prevEasyHr = prevBd.easyPhase?.avgHr ?? prevHr;
    if (curEasyHr != null && prevEasyHr != null) {
      const easyHrDiff = Math.round(curEasyHr - prevEasyHr);
      deltas.push({
        label: 'HR Easy',
        value: `${easyHrDiff > 0 ? '+' : ''}${easyHrDiff} bpm`,
        positive: easyHrDiff <= 0,
      });
      if (easyHrDiff <= -2 && tone === 'neutral') tone = 'good';
      else if (easyHrDiff >= 5) tone = 'warn';
    }
  } else if (pattern === 'long_run') {
    const curDrift = cardiacDrift(current.laps, {
      durationSec: current.durationSec,
      walkShare: getWorkoutWalkShare(current),
    });
    const prevDrift = cardiacDrift(prevSamePattern.laps, {
      durationSec: prevSamePattern.durationSec,
      walkShare: getWorkoutWalkShare(prevSamePattern),
    });
    if (curDrift != null && prevDrift != null) {
      const driftDiff = curDrift - prevDrift;
      deltas.push({
        label: 'Drift',
        value: `${driftDiff >= 0 ? '+' : ''}${dec1(driftDiff)}%`,
        positive: driftDiff <= 0,
      });
      if (driftDiff <= -0.5) tone = 'good';
      else if (driftDiff >= 2) tone = 'warn';
    }
    const distDiff = Math.round((current.distanceKm - prevSamePattern.distanceKm) * 10) / 10;
    if (distDiff !== 0) {
      deltas.push({
        label: 'Jarak',
        value: `${distDiff > 0 ? '+' : ''}${dec1(distDiff)} km`,
        positive: distDiff >= 0,
      });
    }
  } else if (pattern === 'tempo') {
    const curTempo = extractTempoBreakdown(current);
    const prevTempo = extractTempoBreakdown(prevSamePattern);
    if (curTempo.corePaceSec != null && prevTempo.corePaceSec != null) {
      const paceDiff = Math.round(curTempo.corePaceSec - prevTempo.corePaceSec);
      deltas.push({
        label: 'Pace inti',
        value: `${paceDiff > 0 ? '+' : ''}${paceDiff} dtk/km`,
        positive: paceDiff <= 0,
      });
      if (paceDiff <= -3) tone = 'good';
    }
    if (curTempo.coreAvgHr != null && prevTempo.coreAvgHr != null) {
      const coreHrDiff = Math.round(curTempo.coreAvgHr - prevTempo.coreAvgHr);
      deltas.push({
        label: 'HR inti',
        value: `${coreHrDiff > 0 ? '+' : ''}${coreHrDiff} bpm`,
        positive: coreHrDiff <= 0,
      });
    }
  } else if (pattern === 'interval') {
    const curInt = extractIntervalBreakdown(current, opts?.currentScheduled);
    const prevInt = extractIntervalBreakdown(prevSamePattern, opts?.prevScheduled);
    if (curInt.fadePct != null && prevInt.fadePct != null) {
      const fadeDiff = curInt.fadePct - prevInt.fadePct;
      deltas.push({
        label: 'Penurunan pace',
        value: `${fadeDiff >= 0 ? '+' : ''}${dec1(fadeDiff)}%`,
        positive: fadeDiff <= 0,
      });
      if (fadeDiff <= -0.5) tone = 'good';
      else if (fadeDiff >= 2) tone = 'warn';
    }
    if (curInt.avgHrRecoveryBpm != null && prevInt.avgHrRecoveryBpm != null) {
      const recDiff = curInt.avgHrRecoveryBpm - prevInt.avgHrRecoveryBpm;
      deltas.push({
        label: 'Pemulihan HR',
        value: `${recDiff > 0 ? '+' : ''}${recDiff} bpm`,
        positive: recDiff >= 0,
      });
      if (recDiff >= 2 && tone === 'neutral') tone = 'good';
    }
    if (curInt.workAvgPaceSec != null && prevInt.workAvgPaceSec != null) {
      const workPaceDiff = curInt.workAvgPaceSec - prevInt.workAvgPaceSec;
      deltas.push({
        label: 'Pace kerja',
        value: `${workPaceDiff > 0 ? '+' : ''}${workPaceDiff} dtk/km`,
        positive: workPaceDiff <= 0,
      });
    }
  } else if (pattern === 'race_test') {
    const curRace = extractRaceTestBreakdown(current, opts?.targetRacePaceSecPerKm);
    const prevRace = extractRaceTestBreakdown(prevSamePattern, opts?.targetRacePaceSecPerKm);
    const paceDiff = Math.round(current.avgPaceSecPerKm - prevSamePattern.avgPaceSecPerKm);
    deltas.push({
      label: 'Pace',
      value: `${paceDiff > 0 ? '+' : ''}${paceDiff} dtk/km`,
      positive: paceDiff <= 0,
    });
    if (paceDiff <= -2) tone = 'good';
    else if (paceDiff >= 5) tone = 'warn';

    if (curRace.estimatedVdot != null && prevRace.estimatedVdot != null) {
      const vdotDiff = Math.round((curRace.estimatedVdot - prevRace.estimatedVdot) * 10) / 10;
      deltas.push({
        label: 'VDOT',
        value: `${vdotDiff >= 0 ? '+' : ''}${dec1(vdotDiff)}`,
        positive: vdotDiff >= 0,
      });
    }
  }

  if (deltas.length === 0) {
    const paceDiff = Math.round(current.avgPaceSecPerKm - prevSamePattern.avgPaceSecPerKm);
    deltas.push({
      label: 'Pace',
      value: `${paceDiff > 0 ? '+' : ''}${paceDiff} dtk/km`,
      positive: null,
    });
  }

  const summaryParts = deltas.slice(0, 2).map((d) => `${d.label} ${d.value}`);
  return {
    hasPrevious: true,
    previousDate: prevSamePattern.date,
    pattern,
    headline: `${prefix}: ${summaryParts.join(', ')}`,
    tone,
    deltas,
  };
}

export function fmtPatternPace(sec: number | null): string {
  return sec != null && Number.isFinite(sec) && sec > 0 ? fmtPaceMmSs(sec) : '–';
}

export function fmtPatternDec2(x: number | null): string {
  return x != null && Number.isFinite(x) ? dec2(x) : '–';
}
