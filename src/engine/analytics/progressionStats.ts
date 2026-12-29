// Mesin Analitik Perkembangan Lari (100% lokal-first dari db.workouts & UserProfile).
// Memisahkan fase lari aktif (pace < 10:30/km atau lap kerja) dari fase jalan kaki agar
// metrik perkembangan EF, Pace, Kadens, Head-to-Head, dan Proyeksi 5K tidak terdistorsi.
import type { PlanSession, UserProfile, Workout, WorkoutType } from '../types.ts';
import {
  ACWR_SWEET_SPOT_MAX,
  ACTIVE_RUN_PACE_MAX_SEC,
  CHRONIC_BASELINE_MIN_TRIMP,
  EASY_RATIO_RANGE,
} from '../thresholds.ts';
import { DAY_MS, safeDivide } from '../core/math.ts';
import { resolvePositiveEf } from './workloadBase.ts';
import { classifyHrZoneIndex, resolveHrBoundsV2 } from './workloadTypes.ts';
import { calcWorkloadMetricsV2 } from './workloadV2.ts';
import {
  findPreviousSamePatternWorkout,
  matchPlanForWorkout,
  PATTERN_PROFILES,
  resolveSessionPattern,
} from './sessionPatterns.ts';
import {
  calculate5KPrediction,
  evaluateTargetProbabilityWithHorizon,
  fmtRaceClock,
  predictRaceDistance,
  TARGET_5K_SUB40_SEC as UNIFIED_TARGET_5K_SUB40_SEC,
} from '../core/racePrediction.ts';
import { buildRaceChallengeRoadmap } from './raceRoadmap.ts';
import { isoFromLocal, isoFromRaceTs, remaining } from '../dates.ts';
import { fmtPace } from '../format.ts';

export { ACTIVE_RUN_PACE_MAX_SEC };
/** Target 5K Sub-40: 40 menit = 2400 detik (08:00 /km). */
export const TARGET_5K_SUB40_SEC = UNIFIED_TARGET_5K_SUB40_SEC;
/** Rentang target kadens lari ideal untuk pemula–menengah. */
export const CADENCE_TARGET_RANGE: readonly [number, number] = [160, 168];

/** Ambang perubahan signifikan Head-to-Head (single source of truth untuk engine & narasi). */
export const H2H_PACE_GOOD_THRESHOLD_SEC = -2;
export const H2H_PACE_BAD_THRESHOLD_SEC = 4;
export const H2H_HR_GOOD_THRESHOLD_BPM = -2;
export const H2H_HR_BAD_THRESHOLD_BPM = 4;
export const H2H_EF_GOOD_THRESHOLD_PCT = 1.5;
export const H2H_EF_BAD_THRESHOLD_PCT = -2;
export const H2H_CADENCE_GOOD_THRESHOLD_SPM = 2;
export const H2H_CADENCE_BAD_THRESHOLD_SPM = -4;

export interface ActiveRunMetrics {
  paceSecPerKm: number;
  avgHr: number | null;
  ef: number | null;
  cadenceSpm: number | null;
  stepLengthM: number | null;
  activeDistanceKm: number;
  activeDurationSec: number;
  usedActivePhase: boolean;
}

export type DevelopmentBadgeStatus =
  | 'Berkembang Positif'
  | 'Adaptasi Stabil'
  | 'Beban Terlalu Cepat'
  | 'Butuh Pemulihan'
  | 'Data Awal';

export type DevelopmentTone = 'good' | 'info' | 'warn' | 'bad' | 'neutral';

export interface DevelopmentStatus30d {
  hasData: boolean;
  runs30dCount: number;
  runsCurrent14Count: number;
  runsPrev14Count: number;
  badge: DevelopmentBadgeStatus;
  tone: DevelopmentTone;
  summaryText: string;
  easyPace: {
    currentSec: number | null;
    previousSec: number | null;
    deltaSec: number | null; // negatif = lebih cepat
  };
  aerobicEf: {
    currentEf: number | null;
    previousEf: number | null;
    deltaPct: number | null; // positif = jantung lebih hemat
    currentAvgHr: number | null;
    previousAvgHr: number | null;
    hrDeltaBpm: number | null;
  };
  cadence: {
    currentSpm: number | null;
    previousSpm: number | null;
    deltaSpm: number | null; // positif = meningkat
    targetStatus: 'optimal' | 'below' | 'above' | 'unknown';
  };
  ewmaAcwr: number | null;
}

export type ProgressionRangeFilter = '4w' | '8w' | 'all';
export type ProgressionTypeFilter = 'all' | 'easy_long' | 'speed';

export interface ProgressionPoint {
  id: string;
  dateMs: number;
  shortLabel: string;
  dateFull: string;
  title: string;
  isWeeklyBucket: boolean;
  sessionCount: number;
  ef: number | null;
  paceSecPerKm: number;
  avgHr: number | null;
  cadenceSpm: number | null;
}

export interface ProgressionChartData {
  points: ProgressionPoint[];
  hasData: boolean;
  isWeeklyGrouped: boolean;
  avgEf: number | null;
  avgPaceSecPerKm: number | null;
  avgHr: number | null;
  avgCadenceSpm: number | null;
}

export interface HeadToHeadMetricRow {
  id: 'pace' | 'hr' | 'ef' | 'cadence_step' | 'distance';
  label: string;
  latestDisplay: string;
  baselineDisplay: string;
  deltaDisplay: string;
  tone: 'good' | 'bad' | 'neutral';
  latestValue?: number | null;
  baselineValue?: number | null;
  deltaValue?: number | null;
}

export interface HeadToHeadOption {
  id: string;
  date: number;
  dateLabel: string;
  distanceKm: number;
  title: string;
}

export interface HeadToHeadSelection {
  latestId?: string | number | null;
  baselineId?: string | number | null;
}

export interface HeadToHeadComparison {
  available: boolean;
  workoutTypeLabel: string;
  latestDateLabel: string;
  baselineDateLabel: string;
  daysBetween: number | null;
  latestTitle: string;
  baselineTitle: string;
  usedActivePhaseLatest: boolean;
  usedActivePhaseBaseline: boolean;
  rows: HeadToHeadMetricRow[];
  options?: HeadToHeadOption[];
  latestId?: string | null;
  baselineId?: string | null;
  distanceWarning?: string | null;
}

export interface Sub40Projection {
  hasData: boolean;
  estimatedSec: number | null;
  estimatedFormatted: string | null;
  estimatedPaceSecPerKm: number | null;
  estimatedPaceFormatted: string | null;
  targetSec: number;
  targetFormatted: string;
  targetPaceFormatted: string;
  gapSec: number | null; // > 0 berarti masih perlu memangkas waktu; <= 0 berarti sudah Sub-40
  achieved: boolean;
  progressPct: number;
  successProbabilityPct: number | null;
  vdotScore: number | null;
  basisLabel: string | null;
  qualifyingSessions30d: number;
  statusMessage: string;
}

export interface ActiveTargetProjection {
  hasTarget: boolean;
  hasData: boolean;
  distanceLabel: string;
  distanceKm: number;
  estimatedSec: number | null;
  estimatedFormatted: string | null;
  estimatedPaceSecPerKm: number | null;
  estimatedPaceFormatted: string | null;
  targetSec: number | null;
  targetFormatted: string | null;
  targetPaceFormatted: string | null;
  baselineSec: number | null;
  baselineFormatted: string | null;
  gapSec: number | null;
  gapPaceSecPerKm: number | null;
  achieved: boolean;
  progressPct: number;
  successProbabilityPct: number | null;
  vdotScore: number | null;
  basisLabel: string | null;
  basisDateMs: number | null;
  qualifyingSessions: number;
  windowDays: number;
  extrapolationWarning: string | null;
  statusMessage: string;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const SHORT_DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

const TYPE_LABEL_ID: Record<WorkoutType, string> = {
  easy: 'Easy Run',
  tempo: 'Tempo Run',
  interval: 'Interval',
  long_run: 'Long Run',
  race: 'Race Day',
  walk: 'Jalan Kaki',
};

const avgNums = (nums: ReadonlyArray<number>): number | null =>
  nums.length > 0 ? nums.reduce((s, n) => s + n, 0) / nums.length : null;

export function formatAcwrAboveLimit(acwr: number, limit = ACWR_SWEET_SPOT_MAX): string {
  const limitLabel = limit.toFixed(2).replace('.', ',');
  if (Number(acwr.toFixed(2)) <= limit) {
    return `sedikit di atas batas aman ${limitLabel} (ACWR ${acwr.toFixed(3).replace('.', ',')})`;
  }
  return `ke ${acwr.toFixed(2).replace('.', ',')} (di atas batas aman ${limitLabel})`;
}

const isValidRunWorkout = (w: Workout, now: number): boolean =>
  w.workoutType !== 'walk' &&
  Number.isFinite(w.date) &&
  w.date <= now &&
  Number.isFinite(w.distanceKm) &&
  w.distanceKm > 0 &&
  Number.isFinite(w.durationSec) &&
  w.durationSec > 0;

function fmtShortDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
}

function fmtShortWeekdayDate(ts: number): string {
  const d = new Date(ts);
  return `${SHORT_DAYS[d.getDay()]}, ${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
}

function fmtClockMinSec(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '0:00';
  const sec = Math.round(totalSec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatRunTitle(w: Pick<Workout, 'workoutType' | 'distanceKm' | 'note'>): string {
  const cleanNote = w.note?.trim();
  if (cleanNote) {
    return cleanNote.length > 42 ? `${cleanNote.slice(0, 39)}...` : cleanNote;
  }
  const base = TYPE_LABEL_ID[w.workoutType] ?? 'Lari';
  return `${base} ${w.distanceKm.toFixed(2).replace(/\.00$/, '')} km`;
}

function computeEfFromPaceHr(paceSecPerKm: number, avgHr: number | null): number | null {
  if (!Number.isFinite(paceSecPerKm) || paceSecPerKm <= 0 || avgHr == null || !Number.isFinite(avgHr) || avgHr <= 0) {
    return null;
  }
  const speedMPerMin = safeDivide(60_000, paceSecPerKm, 0);
  const ef = safeDivide(speedMPerMin, avgHr, 0);
  return ef > 0 && Number.isFinite(ef) ? ef : null;
}

function weightedField(
  items: ReadonlyArray<{ val: number | null | undefined; weight: number }>,
  minValid = 0,
  maxValid = Infinity,
): number | null {
  let sum = 0;
  let wSum = 0;
  for (const it of items) {
    if (it.val != null && Number.isFinite(it.val) && it.val > minValid && it.val < maxValid && it.weight > 0) {
      sum += it.val * it.weight;
      wSum += it.weight;
    }
  }
  return wSum > 0 ? sum / wSum : null;
}

/**
 * Mengekstrak metrik fase lari aktif (pace < 10:30/km atau lap kerja) agar sesi run-walk
 * maupun interval tidak terdistorsi oleh segmen jalan kaki atau pemulihan.
 */
export function extractActiveRunMetrics(w: Workout): ActiveRunMetrics {
  const basePace =
    Number.isFinite(w.avgPaceSecPerKm) && w.avgPaceSecPerKm > 0
      ? w.avgPaceSecPerKm
      : safeDivide(w.durationSec, w.distanceKm, 0);

  let paceSecPerKm = basePace;
  let avgHr: number | null = w.avgHr != null && Number.isFinite(w.avgHr) && w.avgHr > 0 ? w.avgHr : null;
  let cadenceSpm: number | null =
    w.avgCadence != null && Number.isFinite(w.avgCadence) && w.avgCadence > 0 && w.avgCadence < 260
      ? w.avgCadence
      : null;
  let stepLengthM: number | null =
    w.avgStepLengthM != null && Number.isFinite(w.avgStepLengthM) && w.avgStepLengthM > 0 && w.avgStepLengthM < 3
      ? w.avgStepLengthM
      : null;
  let ef: number | null = resolvePositiveEf(w);
  let activeDistanceKm = w.distanceKm;
  let activeDurationSec = w.durationSec;
  let usedActivePhase = false;

  // 1. Prioritas tertinggi: lap kerja interval (intervalLaps) dengan pace aktif < 10:30/km
  if (Array.isArray(w.intervalLaps) && w.intervalLaps.length >= 2) {
    const workLaps = w.intervalLaps.filter(
      (l) =>
        l.paceSec != null &&
        Number.isFinite(l.paceSec) &&
        l.paceSec > 0 &&
        l.paceSec < ACTIVE_RUN_PACE_MAX_SEC &&
        Number.isFinite(l.distanceKm) &&
        l.distanceKm > 0 &&
        Number.isFinite(l.durationSec) &&
        l.durationSec > 0,
    );
    const totalLapDur = w.intervalLaps.reduce(
      (s, l) => s + (Number.isFinite(l.durationSec) && l.durationSec > 0 ? l.durationSec : 0),
      0,
    );
    const allLapPaces = w.intervalLaps
      .map((l) => l.paceSec)
      .filter((p): p is number => p != null && Number.isFinite(p) && p > 0);
    const hasContrast =
      allLapPaces.length >= 2 && Math.max(...allLapPaces) >= Math.min(...allLapPaces) * 1.28;
    const workDur = workLaps.reduce((s, l) => s + l.durationSec, 0);
    const hasMajorityActiveDur = totalLapDur > 0 && workDur >= totalLapDur * 0.5;
    if (
      workLaps.length > 0 &&
      (hasMajorityActiveDur || hasContrast) &&
      (workLaps.length < w.intervalLaps.length || w.workoutType === 'interval')
    ) {
      const workDist = workLaps.reduce((s, l) => s + l.distanceKm, 0);
      if (workDist > 0 && workDur > 0) {
        paceSecPerKm = workDur / workDist;
        activeDistanceKm = Math.round(workDist * 1000) / 1000;
        activeDurationSec = Math.round(workDur);
        avgHr =
          weightedField(
            workLaps.map((l) => ({ val: l.avgHr, weight: l.durationSec })),
            0,
            240,
          ) ??
          (w.runAvgHr != null && w.runAvgHr > 0 ? w.runAvgHr : avgHr);
        cadenceSpm =
          weightedField(
            workLaps.map((l) => ({ val: l.avgCadence, weight: l.durationSec })),
            0,
            260,
          ) ??
          (w.runAvgCadence != null && w.runAvgCadence > 0 ? w.runAvgCadence : cadenceSpm);
        stepLengthM =
          weightedField(
            workLaps.map((l) => ({ val: l.avgStepLengthM, weight: l.durationSec })),
            0,
            3,
          ) ??
          (w.runAvgStepLengthM != null && w.runAvgStepLengthM > 0 ? w.runAvgStepLengthM : stepLengthM);
        ef = computeEfFromPaceHr(paceSecPerKm, avgHr);
        usedActivePhase = true;
      }
    }
  }

  // 2. Bidang run-phase terpisah hasil segmentasi parser FIT/GPX
  if (
    !usedActivePhase &&
    ((w.runPaceSecPerKm != null &&
      Number.isFinite(w.runPaceSecPerKm) &&
      w.runPaceSecPerKm > 0 &&
      w.runPaceSecPerKm < ACTIVE_RUN_PACE_MAX_SEC) ||
      w.runEfficiencyFactor != null ||
      w.runAvgCadence != null ||
      w.runAvgHr != null)
  ) {
    const hasActivePace =
      w.runPaceSecPerKm != null &&
      Number.isFinite(w.runPaceSecPerKm) &&
      w.runPaceSecPerKm > 0 &&
      w.runPaceSecPerKm < ACTIVE_RUN_PACE_MAX_SEC;
    if (hasActivePace) {
      paceSecPerKm = w.runPaceSecPerKm as number;
    }
    if (w.runAvgHr != null && Number.isFinite(w.runAvgHr) && w.runAvgHr > 0) {
      avgHr = w.runAvgHr;
    }
    if (w.runAvgCadence != null && Number.isFinite(w.runAvgCadence) && w.runAvgCadence > 0 && w.runAvgCadence < 260) {
      cadenceSpm = w.runAvgCadence;
    }
    if (w.runAvgStepLengthM != null && Number.isFinite(w.runAvgStepLengthM) && w.runAvgStepLengthM > 0) {
      stepLengthM = w.runAvgStepLengthM;
    }
    if (w.runSec != null && Number.isFinite(w.runSec) && w.runSec > 0 && paceSecPerKm > 0) {
      activeDurationSec = Math.round(w.runSec);
      activeDistanceKm = Math.round((w.runSec / paceSecPerKm) * 1000) / 1000;
    }
    ef =
      w.runEfficiencyFactor != null && Number.isFinite(w.runEfficiencyFactor) && w.runEfficiencyFactor > 0
        ? w.runEfficiencyFactor
        : computeEfFromPaceHr(paceSecPerKm, avgHr) ?? ef;
    usedActivePhase = true;
  }

  // 3. Filter lap per-km (`laps`) dengan pace aktif < 10:30/km
  if (!usedActivePhase && Array.isArray(w.laps) && w.laps.length > 0) {
    const activeLaps = w.laps.filter(
      (l) => Number.isFinite(l.paceSec) && l.paceSec > 0 && l.paceSec < ACTIVE_RUN_PACE_MAX_SEC,
    );
    const allValidLaps = w.laps.filter((l) => Number.isFinite(l.paceSec) && l.paceSec > 0);
    const lapDist = (l: Workout['laps'][number]) =>
      l.distM != null && Number.isFinite(l.distM) && l.distM > 0 ? l.distM : 1000;
    const totalAllDur = allValidLaps.reduce((s, l) => s + (l.paceSec * lapDist(l)) / 1000, 0);
    const activeDur = activeLaps.reduce((s, l) => s + (l.paceSec * lapDist(l)) / 1000, 0);
    const lapPaces = allValidLaps.map((l) => l.paceSec);
    const hasContrast =
      lapPaces.length >= 2 && Math.max(...lapPaces) >= Math.min(...lapPaces) * 1.28;
    const shouldIsolateActive =
      activeLaps.length > 0 &&
      ((totalAllDur > 0 && activeDur >= totalAllDur * 0.5) || hasContrast);

    if (shouldIsolateActive) {
      const totalDistM = activeLaps.reduce((s, l) => s + lapDist(l), 0);
      paceSecPerKm = safeDivide(activeDur * 1000, totalDistM, paceSecPerKm);
      avgHr =
        weightedField(
          activeLaps.map((l) => ({ val: l.avgHr, weight: (l.paceSec * lapDist(l)) / 1000 })),
          0,
          240,
        ) ?? avgHr;
      cadenceSpm =
        weightedField(
          activeLaps.map((l) => ({ val: l.avgCadence, weight: (l.paceSec * lapDist(l)) / 1000 })),
          0,
          260,
        ) ?? cadenceSpm;
      stepLengthM =
        weightedField(
          activeLaps.map((l) => ({ val: l.avgStepLengthM, weight: (l.paceSec * lapDist(l)) / 1000 })),
          0,
          3,
        ) ?? stepLengthM;
      activeDurationSec = Math.round(activeDur);
      activeDistanceKm = Math.round((totalDistM / 1000) * 1000) / 1000;
      ef = computeEfFromPaceHr(paceSecPerKm, avgHr) ?? ef;
      usedActivePhase = activeLaps.length < w.laps.length;
    }
  }

  // Fallback panjang langkah dari kecepatan lari & kadens apabila sensor tidak menyimpan step length eksplisit
  if (stepLengthM == null && paceSecPerKm > 0 && cadenceSpm != null && cadenceSpm > 0) {
    const speedMPerMin = safeDivide(60_000, paceSecPerKm, 0);
    const derived = safeDivide(speedMPerMin, cadenceSpm, 0);
    if (derived > 0.3 && derived < 2.5) {
      stepLengthM = Math.round(derived * 100) / 100;
    }
  }

  return {
    paceSecPerKm: Math.round(paceSecPerKm * 10) / 10,
    avgHr: avgHr != null ? Math.round(avgHr * 10) / 10 : null,
    ef: ef != null ? Math.round(ef * 1000) / 1000 : null,
    cadenceSpm: cadenceSpm != null ? Math.round(cadenceSpm * 10) / 10 : null,
    stepLengthM: stepLengthM != null ? Math.round(stepLengthM * 100) / 100 : null,
    activeDistanceKm,
    activeDurationSec,
    usedActivePhase,
  };
}

function isEasyZ2Run(
  w: Workout,
  metrics: ActiveRunMetrics,
  hrBounds: { restingHr: number; maxHr: number; hrMethod?: UserProfile['hrMethod'] },
): boolean {
  if (w.workoutType === 'interval' || w.workoutType === 'tempo' || w.workoutType === 'race') {
    return false;
  }
  if (w.workoutType === 'easy' || w.workoutType === 'long_run') {
    return true;
  }
  if (metrics.avgHr != null && metrics.avgHr > 0) {
    const z = classifyHrZoneIndex(metrics.avgHr, hrBounds.restingHr, hrBounds.maxHr, hrBounds.hrMethod);
    return z <= 1;
  }
  return false;
}

/**
 * 1. Status Perkembangan (30 Hari Terakhir):
 * Membandingkan 14 hari terakhir vs 14–28 hari sebelumnya (khusus sesi lari, kecualikan jalan kaki).
 */
export function computeDevelopmentStatus30d(
  workouts: ReadonlyArray<Workout>,
  profile: UserProfile,
  now = Date.now(),
): DevelopmentStatus30d {
  const hrBounds = resolveHrBoundsV2(profile, workouts);
  const runs = workouts.filter((w) => isValidRunWorkout(w, now));
  const runs30d = runs.filter((w) => w.date > now - 30 * DAY_MS);
  const currentRuns = runs.filter((w) => w.date > now - 14 * DAY_MS);
  const prevRuns = runs.filter((w) => w.date > now - 28 * DAY_MS && w.date <= now - 14 * DAY_MS);

  const workload = calcWorkloadMetricsV2(workouts, profile, now);
  const ewmaAcwr = workload.ewmaAcwr;
  const hasMatureChronic =
    Number.isFinite(workload.ewmaChronic) && workload.ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP;

  const summarizeWindow = (list: ReadonlyArray<Workout>) => {
    const items = list.map((w) => ({ w, m: extractActiveRunMetrics(w) }));
    const z2Paces = items
      .filter(({ w, m }) => isEasyZ2Run(w, m, hrBounds) && m.paceSecPerKm > 0)
      .map(({ m }) => m.paceSecPerKm);
    const efs = items
      .map(({ m }) => m.ef)
      .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
    const hrs = items.map(({ m }) => m.avgHr).filter((v): v is number => v != null && v > 0);
    const cadences = items.map(({ m }) => m.cadenceSpm).filter((v): v is number => v != null && v > 0);
    return {
      easyPace: avgNums(z2Paces),
      ef: avgNums(efs),
      hr: avgNums(hrs),
      cadence: avgNums(cadences),
    };
  };

  const cur = summarizeWindow(currentRuns);
  const prev = summarizeWindow(prevRuns);

  const easyPaceDeltaSec =
    cur.easyPace != null && prev.easyPace != null ? Math.round(cur.easyPace - prev.easyPace) : null;
  const efDeltaPct =
    cur.ef != null && prev.ef != null && prev.ef > 0
      ? Math.round(((cur.ef - prev.ef) / prev.ef) * 1000) / 10
      : null;
  const hrDeltaBpm =
    cur.hr != null && prev.hr != null ? Math.round(cur.hr - prev.hr) : null;
  const cadenceDeltaSpm =
    cur.cadence != null && prev.cadence != null ? Math.round(cur.cadence - prev.cadence) : null;

  const currentCadenceRounded = cur.cadence != null ? Math.round(cur.cadence) : null;
  const cadenceTargetStatus: DevelopmentStatus30d['cadence']['targetStatus'] =
    currentCadenceRounded == null
      ? 'unknown'
      : currentCadenceRounded < CADENCE_TARGET_RANGE[0]
        ? 'below'
        : currentCadenceRounded > CADENCE_TARGET_RANGE[1]
          ? 'above'
          : 'optimal';

  if (runs30d.length === 0) {
    return {
      hasData: false,
      runs30dCount: 0,
      runsCurrent14Count: 0,
      runsPrev14Count: 0,
      badge: 'Data Awal',
      tone: 'neutral',
      summaryText:
        'Belum ada sesi lari dalam 30 hari terakhir. Catat atau impor file .FIT/.GPX untuk mulai melacak perkembangan performa Anda.',
      easyPace: { currentSec: null, previousSec: null, deltaSec: null },
      aerobicEf: {
        currentEf: null,
        previousEf: null,
        deltaPct: null,
        currentAvgHr: null,
        previousAvgHr: null,
        hrDeltaBpm: null,
      },
      cadence: { currentSpm: null, previousSpm: null, deltaSpm: null, targetStatus: 'unknown' },
      ewmaAcwr,
    };
  }

  let badge: DevelopmentBadgeStatus = 'Adaptasi Stabil';
  let tone: DevelopmentTone = 'info';

  if (hasMatureChronic && ewmaAcwr != null && ewmaAcwr > ACWR_SWEET_SPOT_MAX) {
    badge = 'Beban Terlalu Cepat';
    tone = 'bad';
  } else if (
    (efDeltaPct != null && efDeltaPct <= -3) ||
    (hrDeltaBpm != null && hrDeltaBpm >= 5 && (easyPaceDeltaSec == null || easyPaceDeltaSec >= 0))
  ) {
    badge = 'Butuh Pemulihan';
    tone = 'warn';
  } else if (
    (efDeltaPct != null && efDeltaPct >= 1.5) ||
    (easyPaceDeltaSec != null && easyPaceDeltaSec <= -4) ||
    (cadenceDeltaSpm != null && cadenceDeltaSpm >= 3 && (efDeltaPct == null || efDeltaPct >= -1))
  ) {
    badge = 'Berkembang Positif';
    tone = 'good';
  }

  // Rangkai kesimpulan konkret berbasis data pengguna (1–2 kalimat)
  const sentences: string[] = [];
  if (badge === 'Beban Terlalu Cepat' && ewmaAcwr != null) {
    sentences.push(
      `Rasio beban EWMA ACWR naik ${formatAcwrAboveLimit(ewmaAcwr, ACWR_SWEET_SPOT_MAX)}, menandakan lonjakan beban terlalu cepat dalam 7 hari terakhir.`,
    );
    sentences.push(
      efDeltaPct != null && efDeltaPct < 0
        ? `Efisiensi aerobik ikut turun ${Math.abs(efDeltaPct).toFixed(1).replace('.', ',')}% — kurangi intensitas atau beri 1–2 hari pemulihan ringan.`
        : 'Prioritaskan lari santai Z2 atau istirahat agar tubuh menyerap adaptasi tanpa risiko cedera.',
    );
  } else if (badge === 'Butuh Pemulihan') {
    const parts: string[] = [];
    if (efDeltaPct != null && efDeltaPct < 0) {
      parts.push(`efisiensi aerobik turun ${Math.abs(efDeltaPct).toFixed(1).replace('.', ',')}%`);
    }
    if (hrDeltaBpm != null && hrDeltaBpm > 0) {
      parts.push(`rata-rata HR naik +${hrDeltaBpm} bpm`);
    }
    sentences.push(
      parts.length > 0
        ? `Dibandingkan 2 minggu sebelumnya, ${parts.join(' dan ')} pada fase lari aktif.`
        : 'Respons detak jantung saat lari terlihat lebih tinggi dari patokan biasanya.',
    );
    sentences.push('Sisipkan sesi mudah atau tidur cukup 1–2 hari sebelum kembali ke sesi tempo/interval.');
  } else if (currentRuns.length === 0 && prevRuns.length > 0) {
    sentences.push(
      'Belum ada sesi lari dalam 14 hari terakhir dibanding 2 minggu sebelumnya.',
    );
    sentences.push('Mulai kembali dengan lari santai ringan agar perbandingan periode kembali aktif.');
  } else if (prevRuns.length === 0) {
    const parts: string[] = [];
    if (cur.easyPace != null) parts.push(`pace santai ${fmtPace(cur.easyPace)} /km`);
    if (cur.ef != null) parts.push(`EF ${cur.ef.toFixed(2).replace('.', ',')}`);
    if (currentCadenceRounded != null) parts.push(`kadens ${currentCadenceRounded} spm`);
    sentences.push(
      `Tercatat ${currentRuns.length} sesi lari dalam 14 hari terakhir (${parts.join(', ')}).`,
    );
    sentences.push('Pertahankan ritme konsisten selama 2 minggu ke depan agar perbandingan selisih periode terbuka lengkap.');
  } else {
    const highlights: string[] = [];
    if (efDeltaPct != null) {
      if (efDeltaPct >= 1) {
        highlights.push(`Efisiensi aerobik naik +${efDeltaPct.toFixed(1).replace('.', ',')}%`);
      } else if (efDeltaPct <= -1) {
        highlights.push(`Efisiensi aerobik sedikit turun ${efDeltaPct.toFixed(1).replace('.', ',')}%`);
      } else if (cur.ef != null) {
        highlights.push(`Efisiensi aerobik stabil di ${cur.ef.toFixed(2).replace('.', ',')}`);
      }
    }
    if (cur.cadence != null && prev.cadence != null && cadenceDeltaSpm != null && Math.abs(cadenceDeltaSpm) >= 2) {
      highlights.push(
        `rata-rata kadens lari ${cadenceDeltaSpm > 0 ? 'meningkat' : 'bergeser'} dari ${Math.round(prev.cadence)} ke ${Math.round(cur.cadence)} spm`,
      );
    } else if (currentCadenceRounded != null) {
      highlights.push(`kadens lari terjaga di ${currentCadenceRounded} spm`);
    }
    if (easyPaceDeltaSec != null && easyPaceDeltaSec <= -3 && cur.easyPace != null) {
      highlights.push(`pace Z2 membaik ${Math.abs(easyPaceDeltaSec)} dtk/km (${fmtPace(cur.easyPace)} /km)`);
    }

    let tail = '';
    if (hrDeltaBpm != null && hrDeltaBpm <= -2) {
      tail = ` dengan rata-rata HR lebih hemat ${Math.abs(hrDeltaBpm)} bpm.`;
    } else if (ewmaAcwr != null && ewmaAcwr <= ACWR_SWEET_SPOT_MAX) {
      tail = ' dengan HR dan beban latihan yang tetap terkendali.';
    } else {
      tail = '.';
    }

    if (highlights.length >= 2) {
      sentences.push(`${highlights[0]} dan ${highlights.slice(1).join(', ')}${tail}`);
    } else if (highlights.length === 1) {
      sentences.push(`${highlights[0]}${tail}`);
    } else {
      sentences.push(
        `Performa ${currentRuns.length} sesi lari 14 hari terakhir berada dalam fase adaptasi stabil dibanding 2 minggu sebelumnya.`,
      );
    }
  }

  return {
    hasData: true,
    runs30dCount: runs30d.length,
    runsCurrent14Count: currentRuns.length,
    runsPrev14Count: prevRuns.length,
    badge,
    tone,
    summaryText: sentences.join(' '),
    easyPace: {
      currentSec: cur.easyPace != null ? Math.round(cur.easyPace) : null,
      previousSec: prev.easyPace != null ? Math.round(prev.easyPace) : null,
      deltaSec: easyPaceDeltaSec,
    },
    aerobicEf: {
      currentEf: cur.ef != null ? Math.round(cur.ef * 100) / 100 : null,
      previousEf: prev.ef != null ? Math.round(prev.ef * 100) / 100 : null,
      deltaPct: efDeltaPct,
      currentAvgHr: cur.hr != null ? Math.round(cur.hr) : null,
      previousAvgHr: prev.hr != null ? Math.round(prev.hr) : null,
      hrDeltaBpm,
    },
    cadence: {
      currentSpm: currentCadenceRounded,
      previousSpm: prev.cadence != null ? Math.round(prev.cadence) : null,
      deltaSpm: cadenceDeltaSpm,
      targetStatus: cadenceTargetStatus,
    },
    ewmaAcwr,
  };
}

function startOfWeekMondayMs(ts: number): number {
  const d = new Date(ts);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * 2. Data Grafik Tren Perkembangan:
 * Filter rentang (`4w` | `8w` | `all`) & tipe sesi (`all` | `easy_long` | `speed`),
 * memplot EF, Rata-rata Pace vs Rata-rata HR, dan Kadens Lari fase aktif.
 */
export function buildProgressionChartData(
  workouts: ReadonlyArray<Workout>,
  _profile: UserProfile,
  rangeFilter: ProgressionRangeFilter,
  typeFilter: ProgressionTypeFilter,
  now = Date.now(),
): ProgressionChartData {
  const rangeDays = rangeFilter === '4w' ? 28 : rangeFilter === '8w' ? 56 : null;
  const cutoff = rangeDays != null ? now - rangeDays * DAY_MS : -Infinity;

  const filtered = workouts
    .filter((w) => {
      if (!isValidRunWorkout(w, now)) return false;
      if (w.date < cutoff) return false;
      if (typeFilter === 'easy_long') {
        return w.workoutType === 'easy' || w.workoutType === 'long_run';
      }
      if (typeFilter === 'speed') {
        return w.workoutType === 'interval' || w.workoutType === 'tempo' || w.workoutType === 'race';
      }
      return true;
    })
    .sort((a, b) => a.date - b.date);

  if (filtered.length === 0) {
    return {
      points: [],
      hasData: false,
      isWeeklyGrouped: false,
      avgEf: null,
      avgPaceSecPerKm: null,
      avgHr: null,
      avgCadenceSpm: null,
    };
  }

  let points: ProgressionPoint[] = [];
  let isWeeklyGrouped = false;

  if (filtered.length <= 14) {
    points = filtered.map((w) => {
      const m = extractActiveRunMetrics(w);
      return {
        id: `${w.id ?? w.date}`,
        dateMs: w.date,
        shortLabel: fmtShortDate(w.date),
        dateFull: fmtShortWeekdayDate(w.date),
        title: formatRunTitle(w),
        isWeeklyBucket: false,
        sessionCount: 1,
        ef: m.ef != null ? Math.round(m.ef * 100) / 100 : null,
        paceSecPerKm: Math.round(m.paceSecPerKm),
        avgHr: m.avgHr != null ? Math.round(m.avgHr) : null,
        cadenceSpm: m.cadenceSpm != null ? Math.round(m.cadenceSpm) : null,
      };
    });
  } else {
    isWeeklyGrouped = true;
    const buckets = new Map<number, Array<{ w: Workout; m: ActiveRunMetrics }>>();
    for (const w of filtered) {
      const wk = startOfWeekMondayMs(w.date);
      const arr = buckets.get(wk) ?? [];
      arr.push({ w, m: extractActiveRunMetrics(w) });
      buckets.set(wk, arr);
    }

    const sortedWeeks = Array.from(buckets.entries())
      .sort((a, b) => a[0] - b[0])
      .slice(-14);

    points = sortedWeeks.map(([wkMs, entries]) => {
      const paces = entries.map((e) => e.m.paceSecPerKm).filter((v) => v > 0);
      const efs = entries.map((e) => e.m.ef).filter((v): v is number => v != null && v > 0);
      const hrs = entries.map((e) => e.m.avgHr).filter((v): v is number => v != null && v > 0);
      const cads = entries.map((e) => e.m.cadenceSpm).filter((v): v is number => v != null && v > 0);
      const avgPace = avgNums(paces) ?? 480;
      const avgEfVal = avgNums(efs);
      const avgHrVal = avgNums(hrs);
      const avgCadVal = avgNums(cads);
      return {
        id: `wk-${wkMs}`,
        dateMs: wkMs,
        shortLabel: fmtShortDate(wkMs),
        dateFull: `Minggu ${fmtShortDate(wkMs)}`,
        title: `Rata-rata Mingguan (${entries.length} sesi)`,
        isWeeklyBucket: true,
        sessionCount: entries.length,
        ef: avgEfVal != null ? Math.round(avgEfVal * 100) / 100 : null,
        paceSecPerKm: Math.round(avgPace),
        avgHr: avgHrVal != null ? Math.round(avgHrVal) : null,
        cadenceSpm: avgCadVal != null ? Math.round(avgCadVal) : null,
      };
    });
  }

  const allEfs = points.map((p) => p.ef).filter((v): v is number => v != null && v > 0);
  const allPaces = points.map((p) => p.paceSecPerKm).filter((v) => v > 0);
  const allHrs = points.map((p) => p.avgHr).filter((v): v is number => v != null && v > 0);
  const allCads = points.map((p) => p.cadenceSpm).filter((v): v is number => v != null && v > 0);

  const avgEfRaw = avgNums(allEfs);
  const avgPaceRaw = avgNums(allPaces);
  const avgHrRaw = avgNums(allHrs);
  const avgCadRaw = avgNums(allCads);

  return {
    points,
    hasData: true,
    isWeeklyGrouped,
    avgEf: avgEfRaw != null ? Math.round(avgEfRaw * 100) / 100 : null,
    avgPaceSecPerKm: avgPaceRaw != null ? Math.round(avgPaceRaw) : null,
    avgHr: avgHrRaw != null ? Math.round(avgHrRaw) : null,
    avgCadenceSpm: avgCadRaw != null ? Math.round(avgCadRaw) : null,
  };
}

function workoutCompareId(w: Workout): string {
  return w.id != null ? String(w.id) : String(w.date);
}

/**
 * 3. Perbandingan Head-to-Head (Sesi Terbaru vs Baseline Awal 2–4 Minggu Sebelumnya):
 * Mencari sesi terakhir + sesi bertipe sama 14–28 hari sebelumnya (fallback hingga 35 hari).
 * Mendukung pemilihan sesi manual opsional `{ latestId?, baselineId? }` dengan pola yang sama.
 */
export function computeHeadToHeadComparison(
  workouts: ReadonlyArray<Workout>,
  now = Date.now(),
  plannedSessions?: ReadonlyArray<PlanSession>,
  selection?: HeadToHeadSelection,
): HeadToHeadComparison {
  const runs = workouts
    .filter((w) => isValidRunWorkout(w, now))
    .sort((a, b) => b.date - a.date);

  if (runs.length === 0) {
    return {
      available: false,
      workoutTypeLabel: 'Lari',
      latestDateLabel: '–',
      baselineDateLabel: '–',
      daysBetween: null,
      latestTitle: 'Belum ada data',
      baselineTitle: 'Belum ada data',
      usedActivePhaseLatest: false,
      usedActivePhaseBaseline: false,
      rows: [],
      options: [],
      latestId: null,
      baselineId: null,
      distanceWarning: null,
    };
  }

  const patternOf = (w: Workout) =>
    resolveSessionPattern(w, matchPlanForWorkout(w, plannedSessions));
  const patternMap = new Map<Workout, ReturnType<typeof patternOf>>();
  for (const r of runs) {
    patternMap.set(r, patternOf(r));
  }

  const hasLatestSel = selection?.latestId != null && String(selection.latestId).trim() !== '';
  const hasBaseSel = selection?.baselineId != null && String(selection.baselineId).trim() !== '';
  const latestSelId = hasLatestSel ? String(selection!.latestId).trim() : null;
  const baseSelId = hasBaseSel ? String(selection!.baselineId).trim() : null;

  const refLatest = runs[0];
  const refPattern = patternMap.get(refLatest)!;

  const buildOptions = (pattern: ReturnType<typeof patternOf>): HeadToHeadOption[] =>
    runs
      .filter((w) => patternMap.get(w) === pattern)
      .slice(0, 20)
      .map((w) => ({
        id: workoutCompareId(w),
        date: w.date,
        dateLabel: fmtShortWeekdayDate(w.date),
        distanceKm: Math.round(w.distanceKm * 100) / 100,
        title: formatRunTitle(w),
      }));

  const labelFor = (w: Workout, pattern: ReturnType<typeof patternOf>) =>
    pattern === 'easy_strides'
      ? PATTERN_PROFILES.easy_strides.label
      : (TYPE_LABEL_ID[w.workoutType] ?? PATTERN_PROFILES[pattern].label);

  let latest: Workout = refLatest;
  if (latestSelId != null) {
    const found = runs.find((w) => workoutCompareId(w) === latestSelId);
    if (!found) {
      return {
        available: false,
        workoutTypeLabel: labelFor(refLatest, refPattern),
        latestDateLabel: fmtShortWeekdayDate(refLatest.date),
        baselineDateLabel: '–',
        daysBetween: null,
        latestTitle: formatRunTitle(refLatest),
        baselineTitle: 'Pilihan sesi tidak ditemukan',
        usedActivePhaseLatest: false,
        usedActivePhaseBaseline: false,
        rows: [],
        options: buildOptions(refPattern),
        latestId: workoutCompareId(refLatest),
        baselineId: null,
        distanceWarning: null,
      };
    }
    latest = found;
  }

  const latestPattern = patternMap.get(latest)!;
  // Pertahankan label 'Easy Run' agar kompatibel dengan kontrak UI/tes lama; bedakan 'Easy + Strides' secara eksplisit.
  const typeLabel = labelFor(latest, latestPattern);
  const options = buildOptions(latestPattern);

  let baseline: Workout | null = null;
  if (baseSelId != null) {
    const foundBase = runs.find((w) => workoutCompareId(w) === baseSelId) ?? null;
    if (
      !foundBase ||
      workoutCompareId(foundBase) === workoutCompareId(latest) ||
      foundBase.date >= latest.date ||
      patternMap.get(foundBase) !== latestPattern
    ) {
      return {
        available: false,
        workoutTypeLabel: typeLabel,
        latestDateLabel: fmtShortWeekdayDate(latest.date),
        baselineDateLabel: '–',
        daysBetween: null,
        latestTitle: formatRunTitle(latest),
        baselineTitle: !foundBase
          ? 'Pilihan sesi tidak ditemukan'
          : foundBase.date >= latest.date
            ? 'Pembanding harus lebih lama'
            : 'Pola berbeda',
        usedActivePhaseLatest: false,
        usedActivePhaseBaseline: false,
        rows: [],
        options,
        latestId: workoutCompareId(latest),
        baselineId: null,
        distanceWarning: null,
      };
    }
    baseline = foundBase;
  } else {
    // Prioritaskan sesi dengan sessionPattern yang sama pada jendela 14–28 hari (fallback 14–35 hari).
    // Memakai findPreviousSamePatternWorkout agar easy_strides tidak pernah disamakan dengan easy murni.
    const in2to4Weeks = runs.filter((w) => {
      const diff = latest.date - w.date;
      return w.date < latest.date && diff >= 14 * DAY_MS && diff <= 28 * DAY_MS;
    });
    const in2to5Weeks = runs.filter((w) => {
      const diff = latest.date - w.date;
      return w.date < latest.date && diff >= 14 * DAY_MS && diff <= 35 * DAY_MS;
    });

    baseline =
      findPreviousSamePatternWorkout(latest, latestPattern, in2to4Weeks, plannedSessions) ??
      findPreviousSamePatternWorkout(latest, latestPattern, in2to5Weeks, plannedSessions) ??
      null;
  }

  if (!baseline) {
    return {
      available: false,
      workoutTypeLabel: typeLabel,
      latestDateLabel: fmtShortWeekdayDate(latest.date),
      baselineDateLabel: '–',
      daysBetween: null,
      latestTitle: formatRunTitle(latest),
      baselineTitle: 'Belum tersedia',
      usedActivePhaseLatest: false,
      usedActivePhaseBaseline: false,
      rows: [],
      options,
      latestId: workoutCompareId(latest),
      baselineId: null,
      distanceWarning: null,
    };
  }

  const mLat = extractActiveRunMetrics(latest);
  const mBase = extractActiveRunMetrics(baseline);
  const daysBetween = Math.max(1, Math.round((latest.date - baseline.date) / DAY_MS));

  // Baris 1: Pace Rata-rata
  const paceDelta = Math.round(mLat.paceSecPerKm - mBase.paceSecPerKm);
  const paceRow: HeadToHeadMetricRow = {
    id: 'pace',
    label: 'Pace Rata-rata',
    latestDisplay: `${fmtPace(mLat.paceSecPerKm)} /km`,
    baselineDisplay: `${fmtPace(mBase.paceSecPerKm)} /km`,
    deltaDisplay:
      paceDelta === 0
        ? 'Sama'
        : paceDelta < 0
          ? `${paceDelta} dtk/km`
          : `+${paceDelta} dtk/km`,
    tone:
      paceDelta <= H2H_PACE_GOOD_THRESHOLD_SEC
        ? 'good'
        : paceDelta >= H2H_PACE_BAD_THRESHOLD_SEC
          ? 'bad'
          : 'neutral',
    latestValue: mLat.paceSecPerKm,
    baselineValue: mBase.paceSecPerKm,
    deltaValue: paceDelta,
  };

  // Baris 2: Detak Jantung Rata-rata
  const hrDelta =
    mLat.avgHr != null && mBase.avgHr != null ? Math.round(mLat.avgHr - mBase.avgHr) : null;
  const hrRow: HeadToHeadMetricRow = {
    id: 'hr',
    label: 'Detak Jantung',
    latestDisplay: mLat.avgHr != null ? `${Math.round(mLat.avgHr)} bpm` : '–',
    baselineDisplay: mBase.avgHr != null ? `${Math.round(mBase.avgHr)} bpm` : '–',
    deltaDisplay:
      hrDelta == null ? '–' : hrDelta === 0 ? '0 bpm' : `${hrDelta > 0 ? '+' : ''}${hrDelta} bpm`,
    tone:
      hrDelta == null
        ? 'neutral'
        : hrDelta <= H2H_HR_GOOD_THRESHOLD_BPM
          ? 'good'
          : hrDelta >= H2H_HR_BAD_THRESHOLD_BPM
            ? 'bad'
            : 'neutral',
    latestValue: mLat.avgHr != null ? Math.round(mLat.avgHr) : null,
    baselineValue: mBase.avgHr != null ? Math.round(mBase.avgHr) : null,
    deltaValue: hrDelta,
  };

  // Baris 3: Efficiency Factor (EF)
  const efPct =
    mLat.ef != null && mBase.ef != null && mBase.ef > 0
      ? Math.round(((mLat.ef - mBase.ef) / mBase.ef) * 1000) / 10
      : null;
  const efRow: HeadToHeadMetricRow = {
    id: 'ef',
    label: 'Efficiency (EF)',
    latestDisplay: mLat.ef != null ? mLat.ef.toFixed(2).replace('.', ',') : '–',
    baselineDisplay: mBase.ef != null ? mBase.ef.toFixed(2).replace('.', ',') : '–',
    deltaDisplay:
      efPct == null ? '–' : `${efPct > 0 ? '+' : ''}${efPct.toFixed(1).replace('.', ',')}%`,
    tone:
      efPct == null
        ? 'neutral'
        : efPct >= H2H_EF_GOOD_THRESHOLD_PCT
          ? 'good'
          : efPct <= H2H_EF_BAD_THRESHOLD_PCT
            ? 'bad'
            : 'neutral',
    latestValue: mLat.ef != null ? Math.round(mLat.ef * 100) / 100 : null,
    baselineValue: mBase.ef != null ? Math.round(mBase.ef * 100) / 100 : null,
    deltaValue: efPct,
  };

  // Baris 4: Kadens & Panjang Langkah
  const fmtCadStep = (m: ActiveRunMetrics) => {
    const cad = m.cadenceSpm != null ? `${Math.round(m.cadenceSpm)} spm` : '–';
    const step = m.stepLengthM != null ? `${m.stepLengthM.toFixed(2).replace('.', ',')} m` : null;
    return step ? `${cad} · ${step}` : cad;
  };
  const cadDelta =
    mLat.cadenceSpm != null && mBase.cadenceSpm != null
      ? Math.round(mLat.cadenceSpm - mBase.cadenceSpm)
      : null;
  const cadRow: HeadToHeadMetricRow = {
    id: 'cadence_step',
    label: 'Kadens & Langkah',
    latestDisplay: fmtCadStep(mLat),
    baselineDisplay: fmtCadStep(mBase),
    deltaDisplay:
      cadDelta == null ? '–' : cadDelta === 0 ? '0 spm' : `${cadDelta > 0 ? '+' : ''}${cadDelta} spm`,
    tone:
      cadDelta == null
        ? 'neutral'
        : cadDelta >= H2H_CADENCE_GOOD_THRESHOLD_SPM
          ? 'good'
          : cadDelta <= H2H_CADENCE_BAD_THRESHOLD_SPM
            ? 'bad'
            : 'neutral',
    latestValue: mLat.cadenceSpm != null ? Math.round(mLat.cadenceSpm) : null,
    baselineValue: mBase.cadenceSpm != null ? Math.round(mBase.cadenceSpm) : null,
    deltaValue: cadDelta,
  };

  // Baris 5: Jarak (distanceKm) + peringatan jika selisih > 10%
  const distDelta = Math.round((latest.distanceKm - baseline.distanceKm) * 100) / 100;
  const distDiffRatio =
    baseline.distanceKm > 0 ? Math.abs(latest.distanceKm - baseline.distanceKm) / baseline.distanceKm : 0;
  const distRow: HeadToHeadMetricRow = {
    id: 'distance',
    label: 'Jarak',
    latestDisplay: `${latest.distanceKm.toFixed(2).replace('.', ',')} km`,
    baselineDisplay: `${baseline.distanceKm.toFixed(2).replace('.', ',')} km`,
    deltaDisplay:
      distDelta === 0
        ? 'Sama'
        : `${distDelta > 0 ? '+' : ''}${distDelta.toFixed(2).replace('.', ',')} km`,
    tone: 'neutral',
    latestValue: Math.round(latest.distanceKm * 100) / 100,
    baselineValue: Math.round(baseline.distanceKm * 100) / 100,
    deltaValue: distDelta,
  };
  const distanceWarning =
    distDiffRatio > 0.1
      ? `Jarak berbeda ${Math.round(distDiffRatio * 100)}% (${baseline.distanceKm.toFixed(2).replace('.', ',')} km vs ${latest.distanceKm.toFixed(2).replace('.', ',')} km), sehingga perbandingan pace dan HR perlu dibaca hati-hati.`
      : null;

  return {
    available: true,
    workoutTypeLabel: typeLabel,
    latestDateLabel: fmtShortWeekdayDate(latest.date),
    baselineDateLabel: fmtShortWeekdayDate(baseline.date),
    daysBetween,
    latestTitle: formatRunTitle(latest),
    baselineTitle: formatRunTitle(baseline),
    usedActivePhaseLatest: mLat.usedActivePhase,
    usedActivePhaseBaseline: mBase.usedActivePhase,
    rows: [paceRow, hrRow, efRow, cadRow, distRow],
    options,
    latestId: workoutCompareId(latest),
    baselineId: workoutCompareId(baseline),
    distanceWarning,
  };
}

/**
 * 4. Proyeksi Target 5K Sub-40:00:
 * Memakai utility tunggal `calculate5KPrediction` (Single Source of Truth) agar
 * estimasi waktu 5K, pace, VDOT, peluang berhasil, dan basis sesi 100% identik dengan Modal Prediksi Lomba.
 */
export function computeSub40Projection(
  workouts: ReadonlyArray<Workout>,
  _profile: UserProfile,
  now = Date.now(),
): Sub40Projection {
  const pred = calculate5KPrediction(workouts, {
    targetSeconds: TARGET_5K_SUB40_SEC,
    now,
  });

  if (!pred.hasData || pred.estimatedSec == null || pred.estimatedFormatted == null || pred.estimatedPaceFormatted == null) {
    return {
      hasData: false,
      estimatedSec: null,
      estimatedFormatted: null,
      estimatedPaceSecPerKm: null,
      estimatedPaceFormatted: null,
      targetSec: TARGET_5K_SUB40_SEC,
      targetFormatted: '40:00',
      targetPaceFormatted: '08:00/km',
      gapSec: null,
      achieved: false,
      progressPct: 0,
      successProbabilityPct: null,
      vdotScore: null,
      basisLabel: null,
      qualifyingSessions30d: 0,
      statusMessage:
        `Catat minimal 1 sesi lari dengan fase lari aktif ≥ 1,5 km dalam ${pred.windowDays} hari terakhir untuk menghitung proyeksi Sub-40.`,
    };
  }

  const estimatedSec = pred.estimatedSec;
  const estimatedFormatted = pred.estimatedFormatted;
  const estimatedPaceFormatted = pred.estimatedPaceFormatted.replace(' /km', '/km');
  const gapSec = estimatedSec - TARGET_5K_SUB40_SEC;
  const achieved = gapSec <= 0;

  // Skala progress bar dari baseline 60:00 (3600s) menuju 40:00 (2400s)
  const BASELINE_5K_SEC = 3600;
  const progressPct = achieved
    ? 100
    : Math.max(
        6,
        Math.min(
          99,
          Math.round(((BASELINE_5K_SEC - estimatedSec) / (BASELINE_5K_SEC - TARGET_5K_SUB40_SEC)) * 100),
        ),
      );

  const statusMessage = achieved
    ? gapSec === 0
      ? `Estimasi saat ini ${estimatedFormatted} — tepat menyentuh target Sub-40:00!`
      : `Target Sub-40 tercapai! Estimasi saat ini ${estimatedFormatted} (lebih cepat ${fmtRaceClock(Math.abs(gapSec))} dari 40:00).`
    : `Estimasi saat ini ${estimatedFormatted} — kurang ${fmtRaceClock(gapSec)} lagi menuju Sub-40`;

  return {
    hasData: true,
    estimatedSec,
    estimatedFormatted,
    estimatedPaceSecPerKm: pred.estimatedPaceSecPerKm,
    estimatedPaceFormatted,
    targetSec: TARGET_5K_SUB40_SEC,
    targetFormatted: '40:00',
    targetPaceFormatted: '08:00/km',
    gapSec,
    achieved,
    progressPct,
    successProbabilityPct: pred.successProbabilityPct,
    vdotScore: pred.vdotScore,
    basisLabel: pred.basisTitle,
    qualifyingSessions30d: pred.validSessionCount,
    statusMessage,
  };
}

/**
 * 5. Proyeksi Target Aktif Profil (5K, 10K, HM/21.1K, FM/42.2K, Custom):
 * Memakai `predictRaceDistance` (Single Source of Truth) sehingga estimasi waktu,
 * pace, VDOT, peluang berhasil, dan syarat jarak 100% sinkron dengan `TargetLomba.tsx`.
 */
export function computeActiveTargetProjection(
  workouts: ReadonlyArray<Workout>,
  profile: UserProfile,
  now = Date.now(),
): ActiveTargetProjection {
  const hasTarget =
    Boolean(profile.targetDistance) &&
    Number.isFinite(profile.targetTimeSec) &&
    profile.targetTimeSec > 0;

  if (!hasTarget) {
    return {
      hasTarget: false,
      hasData: false,
      distanceLabel: '—',
      distanceKm: 0,
      estimatedSec: null,
      estimatedFormatted: null,
      estimatedPaceSecPerKm: null,
      estimatedPaceFormatted: null,
      targetSec: null,
      targetFormatted: null,
      targetPaceFormatted: null,
      baselineSec: null,
      baselineFormatted: null,
      gapSec: null,
      gapPaceSecPerKm: null,
      achieved: false,
      progressPct: 0,
      successProbabilityPct: null,
      vdotScore: null,
      basisLabel: null,
      basisDateMs: null,
      qualifyingSessions: 0,
      windowDays: 42,
      extrapolationWarning: null,
      statusMessage: 'Belum ada target aktif. Atur jarak dan waktu target di tab Target.',
    };
  }

  const pred = predictRaceDistance(workouts, profile.targetDistance, {
    customDistanceKm: profile.customDistanceKm,
    targetSeconds: profile.targetTimeSec,
    weatherCondition: 'cool',
    now,
  });

  const targetSec = Math.round(profile.targetTimeSec);
  const targetFormatted = fmtRaceClock(targetSec);
  const targetPaceSecPerKm =
    pred.distanceKm > 0 ? Math.round(targetSec / pred.distanceKm) : null;
  const targetPaceFormatted = pred.targetPaceFormatted
    ? pred.targetPaceFormatted.replace(' /km', '/km')
    : targetPaceSecPerKm != null
      ? `${fmtPace(targetPaceSecPerKm)}/km`
      : null;
  const baselineSec = Math.round(targetSec * 1.5);
  const baselineFormatted = fmtRaceClock(baselineSec);

  if (
    pred.estimatedSec == null ||
    pred.estimatedFormatted == null ||
    pred.estimatedPaceFormatted == null
  ) {
    return {
      hasTarget: true,
      hasData: false,
      distanceLabel: pred.distanceLabel,
      distanceKm: pred.distanceKm,
      estimatedSec: null,
      estimatedFormatted: null,
      estimatedPaceSecPerKm: null,
      estimatedPaceFormatted: null,
      targetSec,
      targetFormatted,
      targetPaceFormatted,
      baselineSec,
      baselineFormatted,
      gapSec: null,
      gapPaceSecPerKm: null,
      achieved: false,
      progressPct: 0,
      successProbabilityPct: null,
      vdotScore: null,
      basisLabel: null,
      basisDateMs: null,
      qualifyingSessions: pred.base5K.validSessionCount,
      windowDays: pred.base5K.windowDays,
      extrapolationWarning: null,
      statusMessage: pred.detailMessage,
    };
  }

  const estimatedSec = pred.estimatedSec;
  const estimatedPaceFormatted = pred.estimatedPaceFormatted.replace(' /km', '/km');
  const gapSec = estimatedSec - targetSec;
  const gapPaceSecPerKm =
    pred.estimatedPaceSecPerKm != null && targetPaceSecPerKm != null
      ? pred.estimatedPaceSecPerKm - targetPaceSecPerKm
      : null;
  const achieved = gapSec <= 0;
  const denom = Math.max(1, baselineSec - targetSec);
  const progressPct = achieved
    ? 100
    : Math.max(6, Math.min(99, Math.round(((baselineSec - estimatedSec) / denom) * 100)));

  const statusMessage = achieved
    ? gapSec === 0
      ? `Estimasi saat ini ${pred.estimatedFormatted} — tepat menyentuh target ${pred.distanceLabel} ${targetFormatted}!`
      : `Target ${pred.distanceLabel} tercapai! Estimasi saat ini ${pred.estimatedFormatted} (lebih cepat ${fmtRaceClock(Math.abs(gapSec))} dari ${targetFormatted}).`
    : `Estimasi saat ini ${pred.estimatedFormatted} — kurang ${fmtRaceClock(gapSec)} lagi menuju ${pred.distanceLabel} ${targetFormatted}`;

  const raceDaysRemaining =
    profile.targetRaceDate > 0
      ? remaining(isoFromRaceTs(profile.targetRaceDate), isoFromLocal(now)).daysRemaining
      : null;
  const weeksAvailable =
    raceDaysRemaining != null && raceDaysRemaining >= 0 ? raceDaysRemaining / 7 : null;
  const roadmap = buildRaceChallengeRoadmap({
    distanceKm: pred.distanceKm,
    distanceLabel: pred.distanceLabel,
    targetSeconds: targetSec,
    predictedSeconds: estimatedSec,
    readinessStatus: pred.readinessStatus,
    successProbabilityPct: pred.successProbabilityPct,
    acwr: null,
    maxHr: profile.maxHr || 190,
    restingHr: profile.restingHr || 55,
    hrMethod: profile.hrMethod,
  });
  const probHorizon = evaluateTargetProbabilityWithHorizon(estimatedSec, targetSec, {
    weeksAvailable,
    idealWeeksMin: roadmap.idealWeeksMin,
    idealWeeksMax: roadmap.idealWeeksMax,
    taperWeeks: roadmap.taperWeeks,
  });

  return {
    hasTarget: true,
    hasData: true,
    distanceLabel: pred.distanceLabel,
    distanceKm: pred.distanceKm,
    estimatedSec,
    estimatedFormatted: pred.estimatedFormatted,
    estimatedPaceSecPerKm: pred.estimatedPaceSecPerKm,
    estimatedPaceFormatted,
    targetSec,
    targetFormatted,
    targetPaceFormatted,
    baselineSec,
    baselineFormatted,
    gapSec,
    gapPaceSecPerKm,
    achieved,
    progressPct,
    successProbabilityPct: probHorizon.successProbabilityPct,
    vdotScore: pred.vdotScore ?? pred.base5K.vdotScore,
    basisLabel: pred.base5K.basisTitle,
    basisDateMs: pred.base5K.basisDateMs ?? null,
    qualifyingSessions: pred.base5K.validSessionCount,
    windowDays: pred.base5K.windowDays,
    extrapolationWarning: pred.extrapolationWarning ?? null,
    statusMessage,
  };
}

export type WeeklyTrendIntensityStatus = 'insufficient' | 'balanced' | 'too_hard' | 'base_building';

export interface WeeklyTrendBlock {
  weekStartMs: number;
  weekEndMs: number;
  label: string;
  isPartial: boolean;
  sessionCount: number;
  totalDistanceKm: number;
  totalDurationSec: number;
  easyAvgPaceSecPerKm: number | null;
  easyAvgHr: number | null;
  easyAvgEf: number | null;
  easyPct: number | null;
  status8020: WeeklyTrendIntensityStatus;
}

export interface WeeklyTrendAverage4Weeks {
  /** Jumlah minggu aktif (sessionCount > 0) dari 4 minggu kalender penuh sebelumnya. */
  activeWeeksCount: number;
  windowWeeks: 4;
  sessionCount: number;
  totalDistanceKm: number;
  totalDurationSec: number;
  easyAvgPaceSecPerKm: number | null;
  easyAvgHr: number | null;
  easyAvgEf: number | null;
  easyPct: number | null;
  status8020: WeeklyTrendIntensityStatus;
}

export interface WeeklyTrendSummary {
  hasData: boolean;
  currentWeek: WeeklyTrendBlock;
  previousWeek: WeeklyTrendBlock;
  avg4Weeks: WeeklyTrendAverage4Weeks;
  deltas: {
    distanceDeltaKm: number | null;
    easyPaceDeltaSec: number | null;
    easyHrDeltaBpm: number | null;
  };
}

function shiftWeekMondayMs(mondayMs: number, weeksDelta: number): number {
  const d = new Date(mondayMs);
  d.setDate(d.getDate() + weeksDelta * 7);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function classifyWeekly8020(
  sessionCount: number,
  easyPct: number | null,
): WeeklyTrendIntensityStatus {
  if (sessionCount < 2 || easyPct == null || !Number.isFinite(easyPct)) {
    return 'insufficient';
  }
  const [easyMinPct, easyMaxPct] = EASY_RATIO_RANGE;
  if (easyPct >= easyMinPct && easyPct <= easyMaxPct) return 'balanced';
  if (easyPct < easyMinPct) return 'too_hard';
  return 'base_building';
}

function summarizeWeekBlock(
  weekWorkouts: ReadonlyArray<Workout>,
  weekStartMs: number,
  now: number,
): WeeklyTrendBlock {
  const weekEndMs = shiftWeekMondayMs(weekStartMs, 1) - 1;
  const isPartial = now < weekEndMs;
  const label = `${fmtShortDate(weekStartMs)} – ${fmtShortDate(weekEndMs)}`;

  if (weekWorkouts.length === 0) {
    return {
      weekStartMs,
      weekEndMs,
      label,
      isPartial,
      sessionCount: 0,
      totalDistanceKm: 0,
      totalDurationSec: 0,
      easyAvgPaceSecPerKm: null,
      easyAvgHr: null,
      easyAvgEf: null,
      easyPct: null,
      status8020: 'insufficient',
    };
  }

  let totalDistanceKm = 0;
  let totalDurationSec = 0;
  let easyDurationSec = 0;
  const easyPaces: number[] = [];
  const easyHrs: number[] = [];
  const easyEfs: number[] = [];

  for (const w of weekWorkouts) {
    totalDistanceKm += w.distanceKm;
    totalDurationSec += w.durationSec;

    if (w.workoutType === 'easy' || w.workoutType === 'long_run') {
      easyDurationSec += w.durationSec;
      const m = extractActiveRunMetrics(w);
      if (Number.isFinite(m.paceSecPerKm) && m.paceSecPerKm > 0) {
        easyPaces.push(m.paceSecPerKm);
      }
      if (m.avgHr != null && Number.isFinite(m.avgHr) && m.avgHr > 0) {
        easyHrs.push(m.avgHr);
      }
      if (m.ef != null && Number.isFinite(m.ef) && m.ef > 0) {
        easyEfs.push(m.ef);
      }
    }
  }

  const easyPctRaw = totalDurationSec > 0 ? safeDivide(easyDurationSec, totalDurationSec, 0) * 100 : null;
  const easyPct = easyPctRaw != null && Number.isFinite(easyPctRaw) ? Math.round(easyPctRaw) : null;
  const avgPaceRaw = avgNums(easyPaces);
  const avgHrRaw = avgNums(easyHrs);
  const avgEfRaw = avgNums(easyEfs);

  return {
    weekStartMs,
    weekEndMs,
    label,
    isPartial,
    sessionCount: weekWorkouts.length,
    totalDistanceKm: Math.round(totalDistanceKm * 100) / 100,
    totalDurationSec: Math.round(totalDurationSec),
    easyAvgPaceSecPerKm: avgPaceRaw != null && Number.isFinite(avgPaceRaw) ? Math.round(avgPaceRaw) : null,
    easyAvgHr: avgHrRaw != null && Number.isFinite(avgHrRaw) ? Math.round(avgHrRaw) : null,
    easyAvgEf: avgEfRaw != null && Number.isFinite(avgEfRaw) ? Math.round(avgEfRaw * 100) / 100 : null,
    easyPct,
    status8020: classifyWeekly8020(weekWorkouts.length, easyPct),
  };
}

/**
 * Ringkasan Tren Mingguan berbasis blok kalender Senin–Minggu:
 * - `currentWeek`: minggu berjalan (`isPartial: true` bila belum melewati Minggu 23:59:59.999)
 * - `previousWeek`: 1 minggu penuh sebelumnya
 * - `avg4Weeks`: rata-rata dari 4 minggu penuh sebelumnya, dibagi jumlah minggu aktif
 *   (`activeWeeksCount`) agar bebas bias nol dan bebas pembagian nol/`NaN`.
 */
export function computeWeeklyTrendSummary(
  workouts: ReadonlyArray<Workout>,
  now = Date.now(),
): WeeklyTrendSummary {
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const currentWeekStart = startOfWeekMondayMs(safeNow);
  const prevWeekStart = shiftWeekMondayMs(currentWeekStart, -1);
  const prev4Starts = [-4, -3, -2, -1].map((offset) => shiftWeekMondayMs(currentWeekStart, offset));

  const buckets = new Map<number, Workout[]>();
  for (const w of workouts) {
    if (!isValidRunWorkout(w, safeNow)) continue;
    const wk = startOfWeekMondayMs(w.date);
    const list = buckets.get(wk);
    if (list) {
      list.push(w);
    } else {
      buckets.set(wk, [w]);
    }
  }

  const currentWeek = summarizeWeekBlock(buckets.get(currentWeekStart) ?? [], currentWeekStart, safeNow);
  const previousWeek = summarizeWeekBlock(buckets.get(prevWeekStart) ?? [], prevWeekStart, safeNow);
  const prev4Blocks = prev4Starts.map((wkStart) =>
    summarizeWeekBlock(buckets.get(wkStart) ?? [], wkStart, safeNow),
  );
  const activeBlocks = prev4Blocks.filter((b) => b.sessionCount > 0);
  const activeWeeksCount = activeBlocks.length;

  let avg4Weeks: WeeklyTrendAverage4Weeks;
  if (activeWeeksCount === 0) {
    avg4Weeks = {
      activeWeeksCount: 0,
      windowWeeks: 4,
      sessionCount: 0,
      totalDistanceKm: 0,
      totalDurationSec: 0,
      easyAvgPaceSecPerKm: null,
      easyAvgHr: null,
      easyAvgEf: null,
      easyPct: null,
      status8020: 'insufficient',
    };
  } else {
    const avgSessions = safeDivide(
      activeBlocks.reduce((s, b) => s + b.sessionCount, 0),
      activeWeeksCount,
      0,
    );
    const avgDist = safeDivide(
      activeBlocks.reduce((s, b) => s + b.totalDistanceKm, 0),
      activeWeeksCount,
      0,
    );
    const avgDur = safeDivide(
      activeBlocks.reduce((s, b) => s + b.totalDurationSec, 0),
      activeWeeksCount,
      0,
    );
    const paceVals = activeBlocks
      .map((b) => b.easyAvgPaceSecPerKm)
      .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
    const hrVals = activeBlocks
      .map((b) => b.easyAvgHr)
      .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
    const efVals = activeBlocks
      .map((b) => b.easyAvgEf)
      .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
    const pctVals = activeBlocks
      .map((b) => b.easyPct)
      .filter((v): v is number => v != null && Number.isFinite(v));

    const avgEasyPace = avgNums(paceVals);
    const avgEasyHr = avgNums(hrVals);
    const avgEasyEf = avgNums(efVals);
    const avgEasyPctRaw = avgNums(pctVals);
    const avgEasyPct =
      avgEasyPctRaw != null && Number.isFinite(avgEasyPctRaw) ? Math.round(avgEasyPctRaw) : null;
    const totalSessionsInActive = activeBlocks.reduce((s, b) => s + b.sessionCount, 0);

    avg4Weeks = {
      activeWeeksCount,
      windowWeeks: 4,
      sessionCount: Math.round(avgSessions * 10) / 10,
      totalDistanceKm: Math.round(avgDist * 100) / 100,
      totalDurationSec: Math.round(avgDur),
      easyAvgPaceSecPerKm:
        avgEasyPace != null && Number.isFinite(avgEasyPace) ? Math.round(avgEasyPace) : null,
      easyAvgHr: avgEasyHr != null && Number.isFinite(avgEasyHr) ? Math.round(avgEasyHr) : null,
      easyAvgEf: avgEasyEf != null && Number.isFinite(avgEasyEf) ? Math.round(avgEasyEf * 100) / 100 : null,
      easyPct: avgEasyPct,
      status8020: classifyWeekly8020(totalSessionsInActive, avgEasyPct),
    };
  }

  const distanceDeltaKm =
    currentWeek.sessionCount > 0 && previousWeek.sessionCount > 0
      ? Math.round((currentWeek.totalDistanceKm - previousWeek.totalDistanceKm) * 10) / 10
      : null;
  const easyPaceDeltaSec =
    currentWeek.easyAvgPaceSecPerKm != null && previousWeek.easyAvgPaceSecPerKm != null
      ? currentWeek.easyAvgPaceSecPerKm - previousWeek.easyAvgPaceSecPerKm
      : null;
  const easyHrDeltaBpm =
    currentWeek.easyAvgHr != null && previousWeek.easyAvgHr != null
      ? currentWeek.easyAvgHr - previousWeek.easyAvgHr
      : null;

  return {
    hasData:
      currentWeek.sessionCount > 0 || previousWeek.sessionCount > 0 || activeWeeksCount > 0,
    currentWeek,
    previousWeek,
    avg4Weeks,
    deltas: {
      distanceDeltaKm,
      easyPaceDeltaSec,
      easyHrDeltaBpm,
    },
  };
}

