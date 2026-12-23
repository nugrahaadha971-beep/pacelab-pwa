// Konstanta, tipe data, dan fungsi Minetti GAP dasar untuk analisis sesi mendalam.
import type { CadenceUnit } from '../../parsers/core/activityModel.ts';
import { safeDivide } from '../core/math.ts';
import { DRIFT_MIN_WORK_SEC } from '../thresholds.ts';

export const PAUSE_GAP_SEC = 30;
export const MIN_WORK_HR_SEC = DRIFT_MIN_WORK_SEC; // minimal 20 menit (1200 dtk) data kerja dengan HR untuk menilai drift
export const MIN_INTERVAL_REPS = 3;
export const MIN_WORK_BOUT_SEC = 20;
export const MIN_REST_BOUT_SEC = 15;
export const FLAT_ENERGY_COST = 3.6; // J/kg/m (Minetti et al., 2002)

export type PacingLabel = 'negative' | 'even' | 'positive' | 'uncertain' | 'insufficient';
export type HrDriftStatus = 'good' | 'moderate' | 'high' | 'uncertain' | 'insufficient';
export type HrDriftReason = 'short_duration' | 'high_intensity_interval' | 'mixed_run_walk';
export type AnalysisBasis = 'work_only' | 'all_moving';

export interface ActivitySplitInsight {
  km: number;
  distanceM: number;
  durationSec: number;
  paceSecPerKm: number;
  gapSecPerKm: number | null;
  avgHr: number | null;
  elevGainM: number | null;
  cadenceSpm: number | null;
}

export interface PacingInsight {
  label: PacingLabel;
  firstHalfGapSecPerKm: number | null;
  secondHalfGapSecPerKm: number | null;
  diffPct: number | null; // negatif = paruh kedua lebih cepat
  basis: AnalysisBasis;
}

export interface HrDriftInsight {
  status: HrDriftStatus;
  driftPct: number | null; // positif = EF turun (HR naik relatif ke kecepatan); negatif = EF membaik
  firstHalfEf: number | null;
  secondHalfEf: number | null;
  workHrSec: number;
  basis: AnalysisBasis;
  reason?: HrDriftReason;
}

export interface IntervalBout {
  kind: 'work' | 'rest';
  startSec: number;
  durationSec: number;
  distanceM: number;
  avgPaceSecPerKm: number | null;
  avgHr: number | null;
}

export interface IntervalPatternInsight {
  detected: boolean;
  repCount: number;
  medianWorkSec: number | null;
  medianRestSec: number | null;
  workDurationSec: number;
  restDurationSec: number;
  bouts: IntervalBout[];
}

export interface CadenceInsight {
  avgSpm: number | null;
  maxSpm: number | null;
  unit: CadenceUnit;
  basis: AnalysisBasis;
}

export interface ActivityChartPoint {
  idx: number;
  km: number;
  timeMin: number;
  label: string;
  paceSecPerKm: number | null;
  gapSecPerKm: number | null;
  hr: number | null;
  eleM: number | null;
  cadenceSpm: number | null;
}

export interface ActivityInsightBadge {
  key: 'pacing' | 'drift' | 'pattern' | 'basis';
  label: string;
  tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral';
}

export interface ActivityInsights {
  source: 'fit' | 'gpx';
  deviceName: string | null;
  distanceKm: number;
  movingSec: number;
  elapsedSec: number;
  avgPaceSecPerKm: number;
  workPaceSecPerKm: number | null;
  avgGapSecPerKm: number | null;
  avgHr: number | null;
  maxHr: number | null;
  elevationGainM: number | null;
  analysisBasis: AnalysisBasis;
  pacing: PacingInsight;
  hrDrift: HrDriftInsight;
  intervals: IntervalPatternInsight;
  cadence: CadenceInsight;
  splits: ActivitySplitInsight[];
  chartSeries: ActivityChartPoint[];
  badges: ActivityInsightBadge[];
  summary: string;
}

export interface RawSegment {
  idx: number;
  startDistM: number;
  endDistM: number;
  startElapsedSec: number;
  d: number;
  dt: number;
  moving: boolean;
  speedMs: number;
  smoothedSpeedMs: number;
  grade: number | null;
  gapFactor: number;
  hr: number | null;
  cadSpm: number | null;
  eleStart: number | null;
  eleEnd: number | null;
  isWork: boolean;
}

export const clampInsight = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export const medianVal = (vals: number[]): number | null => {
  if (vals.length === 0) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * Biaya energi berlari Minetti et al. (2002) dalam J/kg/m.
 * Kemiringan dibatasi ±45% (-0,45 s.d. +0,45) untuk mencegah artefak GPS.
 */
export function minettiCost(grade: number): number {
  if (!Number.isFinite(grade)) return FLAT_ENERGY_COST;
  const i = clampInsight(grade, -0.45, 0.45);
  const cost =
    155.4 * i ** 5 -
    30.4 * i ** 4 -
    43.3 * i ** 3 +
    46.3 * i ** 2 +
    19.5 * i +
    FLAT_ENERGY_COST;
  return Number.isFinite(cost) && cost > 0.5 ? cost : FLAT_ENERGY_COST;
}

/** Hitung GAP (detik/km) dari pace aktual (detik/km) dan kemiringan tanjakan/turunan. */
export function gradeAdjustedPace(paceSecPerKm: number, grade: number | null): number {
  if (!Number.isFinite(paceSecPerKm) || paceSecPerKm <= 0) return 0;
  if (grade == null || !Number.isFinite(grade)) return paceSecPerKm;
  const cr = minettiCost(grade);
  const adjusted = paceSecPerKm * safeDivide(FLAT_ENERGY_COST, cr, 1);
  return Number.isFinite(adjusted) && adjusted > 0 ? adjusted : paceSecPerKm;
}

export const fmtPaceShort = (sec: number | null): string => {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return '–';
  const rounded = Math.round(sec);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`;
};
