import type { Workout, RaceDistance, StandardRaceDistance } from './types.ts';
import { PREDICTION_RIEGEL_EXPONENT } from './thresholds.ts';
import { calcWeeklyVolumeKm28, safeDivide } from './workload.ts';

export const RACE_KM: Record<StandardRaceDistance, number> = {
  '5K': 5,
  '10K': 10,
  '21.1K': 21.0975,
  '42.2K': 42.195,
} as const;

export const MIN_CUSTOM_RACE_KM = 0.5;
export const MAX_CUSTOM_RACE_KM = 250;

const DAY_MS = 86_400_000;
const BEST_WINDOW_DAYS = 42;
const LOAD_WINDOW_DAYS = 28;
// ASUMSI: blueprint tidak menetapkan besaran penalti; konstanta ini bisa disetel.
const VOLUME_PENALTY_MAX = 0.12;
const LONGRUN_PENALTY_MAX = 0.08;

/**
 * Ambang penalti. Blueprint menyebut ambang 10K (25 km), tetapi teks penalti hanya
 * untuk 21,1K dan 42,2K, sehingga 10K sengaja tidak dikenai penalti.
 * 18 km untuk 21,1K adalah ASUMSI (blueprint hanya menyebut 30 km untuk marathon).
 */
export const PENALTY_RULES: Partial<Record<StandardRaceDistance, { weeklyKm: number; longRunKm: number }>> = {
  '21.1K': { weeklyKm: 45, longRunKm: 18 },
  '42.2K': { weeklyKm: 65, longRunKm: 30 },
};

export function isStandardRaceDistance(dist: string): dist is StandardRaceDistance {
  return dist === '5K' || dist === '10K' || dist === '21.1K' || dist === '42.2K';
}

export function formatRaceDistanceLabel(km: number): RaceDistance {
  const safeKm = Number.isFinite(km) && km > 0 ? km : 10;
  const rounded = Math.round(safeKm * 100) / 100;
  return `${rounded}K` as RaceDistance;
}

/** Ekstrak angka km valid (0.5–250) dari string jarak ('7.7K', '7.7 km', '7.7') atau angka. */
export function parseCustomDistanceKm(raw: unknown): number | null {
  let val: number | null = null;
  if (typeof raw === 'number') {
    val = Number.isFinite(raw) ? raw : null;
  } else if (typeof raw === 'string') {
    const m = /^\s*(\d+(?:[.,]\d{1,2})?)\s*(?:k|km)?\s*$/i.exec(raw);
    if (m) {
      val = Number(m[1].replace(',', '.'));
    }
  }
  if (val == null || !Number.isFinite(val)) return null;
  if (val < MIN_CUSTOM_RACE_KM || val > MAX_CUSTOM_RACE_KM) return null;
  return Math.round(val * 100) / 100;
}

/** Validasi & normalisasi jarak lomba (standar atau kustom '0.5K'–'250K' / angka 0.5–250). */
export function normalizeRaceDistance(raw: unknown): RaceDistance | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const upper = trimmed.toUpperCase();
    if (isStandardRaceDistance(upper)) return upper;
  }
  const km = parseCustomDistanceKm(raw);
  if (km == null) return null;
  return formatRaceDistanceLabel(km);
}

/** Konversi jarak standar ('5K'..'42.2K'), kustom ('7.7K'), atau angka km menjadi nilai kilometer. */
export function distanceToKm(dist: RaceDistance | string | number, customDistanceKm?: number): number {
  if (typeof dist === 'number' && Number.isFinite(dist) && dist > 0) {
    return dist;
  }
  if (typeof dist === 'string') {
    const trimmed = dist.trim();
    const upper = trimmed.toUpperCase();
    if (isStandardRaceDistance(upper)) {
      return RACE_KM[upper];
    }
    const m = /^\s*(\d+(?:[.,]\d+)?)\s*(?:k|km)?\s*$/i.exec(trimmed);
    if (m) {
      const parsed = Number(m[1].replace(',', '.'));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  if (typeof customDistanceKm === 'number' && Number.isFinite(customDistanceKm) && customDistanceKm > 0) {
    return customDistanceKm;
  }
  return 10;
}

/** Saran volume mingguan bawaan (km/minggu) untuk jarak standar maupun kustom. */
export function defaultWeeklyKmFor(dist: RaceDistance | string, customDistanceKm?: number): number {
  if (typeof dist === 'string') {
    const upper = dist.trim().toUpperCase();
    if (upper === '5K' || upper === '10K') return 30;
    if (upper === '21.1K') return 45;
    if (upper === '42.2K') return 65;
  }
  const km = distanceToKm(dist, customDistanceKm);
  if (km <= 10) return Math.max(20, Math.round(km * 3));
  if (km <= 25) return Math.round(km * 2.15);
  return Math.min(100, Math.round(km * 1.55));
}

/** Riegel: T2 = T1 × (D2 / D1)^1,09. Mengembalikan 0 bila input <= 0 atau non-finit. */
export function riegelProject(t1Sec: number, d1Km: number, d2Km: number): number {
  if (
    !Number.isFinite(t1Sec) ||
    t1Sec <= 0 ||
    !Number.isFinite(d1Km) ||
    d1Km <= 0 ||
    !Number.isFinite(d2Km) ||
    d2Km <= 0
  ) {
    return 0;
  }
  const ratio = safeDivide(d2Km, d1Km, 0);
  if (ratio <= 0) return 0;
  const projected = t1Sec * Math.pow(ratio, PREDICTION_RIEGEL_EXPONENT);
  return Number.isFinite(projected) && projected > 0 ? projected : 0;
}

function penaltyRuleFor(target: RaceDistance | string, customDistanceKm?: number): { weeklyKm: number; longRunKm: number } | null {
  if (typeof target === 'string' && isStandardRaceDistance(target)) {
    return PENALTY_RULES[target] ?? null;
  }
  const km = distanceToKm(target, customDistanceKm);
  if (km <= 12) return null;
  return {
    weeklyKm: defaultWeeklyKmFor(target, customDistanceKm),
    longRunKm: Math.min(35, Math.round(km * 0.72)),
  };
}

export function penaltyPct(target: RaceDistance | string, workouts: Workout[], now: number, customDistanceKm?: number): number {
  const rule = penaltyRuleFor(target, customDistanceKm);
  if (!rule) return 0;
  const weeklyKm = calcWeeklyVolumeKm28(workouts, now);
  const longRunKm = workouts
    .filter(
      (w) =>
        w.workoutType === 'long_run' &&
        Number.isFinite(w.date) &&
        w.date <= now &&
        w.date > now - LOAD_WINDOW_DAYS * DAY_MS &&
        Number.isFinite(w.distanceKm) &&
        w.distanceKm > 0,
    )
    .reduce((m, w) => Math.max(m, w.distanceKm), 0);
  const volShort = Math.max(0, 1 - safeDivide(weeklyKm, rule.weeklyKm, 0));
  const lrShort = Math.max(0, 1 - safeDivide(longRunKm, rule.longRunKm, 0));
  const total = VOLUME_PENALTY_MAX * volShort + LONGRUN_PENALTY_MAX * lrShort;
  return Number.isFinite(total) ? total : 0;
}

export interface Prediction {
  distance: RaceDistance;
  baseSec: number;
  penaltyPct: number;
  finalSec: number;
  basisDate: number;
}

/** Titik tengah rentang %VO2max Daniels: 59–74, 75–84, 83–88, 95–100. */
export const ZONE_FRACTION = { easy: 0.665, marathon: 0.795, threshold: 0.855, interval: 0.975 } as const;

/** VDOT (Daniels): VO2 = −4,60 + 0,182258·v + 0,000104·v²; dibagi % VO2max menurut durasi t (menit). */
export function vdot(distanceM: number, timeSec: number): number {
  if (!Number.isFinite(distanceM) || distanceM <= 0 || !Number.isFinite(timeSec) || timeSec <= 0) {
    return 0;
  }
  const t = timeSec / 60;
  const v = safeDivide(distanceM, t, 0);
  if (v <= 0) return 0;
  const vo2 = -4.6 + 0.182258 * v + 0.000104 * v * v;
  const pct = 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);
  const score = safeDivide(vo2, pct, 0);
  return Number.isFinite(score) && score > 0 ? score : 0;
}

/** Kecepatan (m/menit) yang menghasilkan VO2 = fraction × VDOT (selesaikan persamaan kuadrat). */
export function velocityFor(V: number, fraction: number): number {
  if (!Number.isFinite(V) || V <= 0 || !Number.isFinite(fraction) || fraction <= 0) {
    return 0;
  }
  const a = 0.000104;
  const b = 0.182258;
  const disc = b * b + 4 * a * (4.6 + fraction * V);
  if (!Number.isFinite(disc) || disc <= 0) return 0;
  const speed = safeDivide(-b + Math.sqrt(disc), 2 * a, 0);
  return Number.isFinite(speed) && speed > 0 ? speed : 0;
}

/** VDOT terbaik dari sesi lari ≥ 3 km dalam 42 hari terakhir. */
export function currentVdot(workouts: Workout[], now: number): number | null {
  const vals = workouts
    .filter(
      (w) =>
        w.workoutType !== 'walk' &&
        Number.isFinite(w.date) &&
        w.date > now - BEST_WINDOW_DAYS * DAY_MS &&
        w.date <= now &&
        Number.isFinite(w.distanceKm) &&
        w.distanceKm >= 3 &&
        Number.isFinite(w.durationSec) &&
        w.durationSec > 0,
    )
    .map((w) => vdot(w.distanceKm * 1000, w.durationSec))
    .filter((v) => Number.isFinite(v) && v > 0);
  return vals.length ? Math.max(...vals) : null;
}

export const RACE_SUITE_WINDOW_DAYS = 90;

export interface RaceSuiteItem {
  distance: StandardRaceDistance;
  label: string;
  distanceKm: number;
  baseSec: number;
  penaltyPct: number;
  estimatedSec: number;
  paceSecPerKm: number;
}

export type PredictionConfidence = 'rendah' | 'sedang' | 'tinggi';

export interface RaceSuitePrediction {
  basisWorkout: {
    date: number;
    distanceKm: number;
    durationSec: number;
    paceSecPerKm: number;
    avgHr: number | null;
    hrPct: number | null;
    vdotScore: number;
    workoutType: Workout['workoutType'];
    isSubmaximal: boolean;
  } | null;
  predictions: RaceSuiteItem[];
  confidence: PredictionConfidence;
  confidenceLabel: 'Rendah' | 'Sedang' | 'Tinggi';
  confidenceReason: string;
  weeklyKm: number;
  longestRunKm: number;
  candidateCount: number;
}


