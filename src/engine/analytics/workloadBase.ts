// Perhitungan beban latihan dasar (Banister TRIMP, Session-RPE, Efficiency Factor, tren EF).
// Re-export helper murni bersama dari core/ dan drift.ts agar tidak ada duplikasi rumus.
import type { Workout, UserProfile, WorkoutDraft, Sex } from '../types.ts';
import { EF_IMPROVEMENT_PCT as THRESHOLD_EF_IMPROVEMENT_PCT } from '../thresholds.ts';
import { DAY_MS, safeDivide } from '../core/math.ts';
import { tanakaMaxHr } from '../core/hrBounds.ts';
import { ACWR_MIN_HISTORY_DAYS, calcWeeklyVolumeKm28 } from '../core/physiology.ts';
import {
  cardiacDrift,
  MIN_CARDIAC_DRIFT_LAP_DIST_M,
  steadyDrift,
  type CardiacDriftOptions,
} from './drift.ts';

export {
  ACWR_MIN_HISTORY_DAYS,
  calcWeeklyVolumeKm28,
  cardiacDrift,
  DAY_MS,
  MIN_CARDIAC_DRIFT_LAP_DIST_M,
  safeDivide,
  steadyDrift,
  tanakaMaxHr,
  type CardiacDriftOptions,
};

export const EF_IMPROVEMENT_PCT = THRESHOLD_EF_IMPROVEMENT_PCT;
const AEROBIC: readonly string[] = ['easy', 'long_run'];
const TRIMP_COEF = {
  male: { a: 0.64, b: 1.92 },
  female: { a: 0.86, b: 1.67 },
} as const;

type HrProfile = Pick<UserProfile, 'restingHr' | 'maxHr'> & { sex?: Sex };

/** Banister TRIMP: pria (0,64 / 1,92), wanita (0,86 / 1,67); default 'male'. */
export function banisterTrimp(
  durationMin: number,
  avgHr: number,
  restingHr: number,
  maxHr: number,
  sex: Sex = 'male',
): number {
  if (
    !Number.isFinite(durationMin) ||
    durationMin <= 0 ||
    !Number.isFinite(avgHr) ||
    avgHr <= 0 ||
    !Number.isFinite(restingHr) ||
    restingHr <= 0 ||
    !Number.isFinite(maxHr) ||
    maxHr <= restingHr
  ) {
    return 0;
  }
  const { a, b } = TRIMP_COEF[sex];
  const rawRatio = safeDivide(avgHr - restingHr, maxHr - restingHr, 0);
  const dhr = Math.min(1, Math.max(0, rawRatio));
  const val = durationMin * dhr * a * Math.exp(b * dhr);
  return Number.isFinite(val) ? val : 0;
}

/** Skala TRIMP fallback tanpa HR agar setara dengan Banister/Zone-Weighted (~25–150 untuk sesi 30–60 menit). */
export const SESSION_RPE_TRIMP_SCALE = 0.25;

/** Banister bila ada HR; Session-RPE ternormalisasi (durasi × RPE × 0,25) bila tidak. */
export function sessionTrimp(w: Pick<Workout, 'durationSec' | 'avgHr' | 'rpe'>, p: HrProfile): number {
  if (!Number.isFinite(w.durationSec) || w.durationSec <= 0) return 0;
  const min = w.durationSec / 60;
  if (
    w.avgHr != null &&
    Number.isFinite(w.avgHr) &&
    w.avgHr > 0 &&
    Number.isFinite(p.restingHr) &&
    p.restingHr > 0 &&
    p.maxHr > p.restingHr
  ) {
    return banisterTrimp(min, w.avgHr, p.restingHr, p.maxHr, p.sex);
  }
  if (w.rpe != null && Number.isFinite(w.rpe) && w.rpe > 0) {
    const val = min * w.rpe * SESSION_RPE_TRIMP_SCALE;
    return Number.isFinite(val) ? val : 0;
  }
  return 0;
}

/** Efficiency Factor = kecepatan (m/menit) ÷ rata-rata HR */
export function efficiencyFactor(w: Pick<Workout, 'distanceKm' | 'durationSec' | 'avgHr'>): number | null {
  if (
    w.avgHr == null ||
    !Number.isFinite(w.avgHr) ||
    w.avgHr <= 0 ||
    !Number.isFinite(w.durationSec) ||
    w.durationSec <= 0 ||
    !Number.isFinite(w.distanceKm) ||
    w.distanceKm <= 0
  ) {
    return null;
  }
  const durationMin = w.durationSec / 60;
  const speedMPerMin = safeDivide(w.distanceKm * 1000, durationMin, 0);
  const ef = safeDivide(speedMPerMin, w.avgHr, 0);
  return ef > 0 && Number.isFinite(ef) ? ef : null;
}

/** Ambil nilai EF valid (> 0, finite) dari field tersimpan atau hitung ulang dari jarak/durasi/HR. */
export function resolvePositiveEf(
  w: Pick<Workout, 'efficiencyFactor' | 'distanceKm' | 'durationSec' | 'avgHr'>,
): number | null {
  if (
    w.efficiencyFactor != null &&
    Number.isFinite(w.efficiencyFactor) &&
    w.efficiencyFactor > 0
  ) {
    return w.efficiencyFactor;
  }
  return efficiencyFactor(w);
}

export function finalizeWorkout(draft: WorkoutDraft, p: HrProfile | null): Workout {
  return {
    ...draft,
    trimp: p ? sessionTrimp(draft, p) : null,
    efficiencyFactor: efficiencyFactor(draft),
  };
}

export type AcwrStatus = 'unknown' | 'undertraining' | 'sweet_spot' | 'high_fatigue';
export interface Acwr { acute: number; chronicWeekly: number; ratio: number | null; status: AcwrStatus }

export function acwrHistoryDays(workouts: Workout[], now: number): number {
  const first = workouts
    .filter((w) => Number.isFinite(w.date) && w.date <= now)
    .reduce((m, w) => Math.min(m, w.date), Infinity);
  return Number.isFinite(first) ? Math.floor((now - first) / DAY_MS) + 1 : 0;
}

export interface EfTrend { recent: number | null; prior: number | null; changePct: number | null; improving: boolean }

/** Rata-rata EF 14 hari terakhir vs 14 hari sebelumnya, hanya sesi aerobik. */
export function efTrend(workouts: Workout[], now: number): EfTrend {
  const avgWindow = (fromDays: number, toDays: number) => {
    const vals = workouts
      .filter(
        (w) =>
          AEROBIC.includes(w.workoutType) &&
          Number.isFinite(w.date) &&
          w.date > now - fromDays * DAY_MS &&
          w.date <= now - toDays * DAY_MS,
      )
      .map((w) => resolvePositiveEf(w))
      .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
    return vals.length > 0 ? safeDivide(vals.reduce((a, b) => a + b, 0), vals.length, 0) : null;
  };
  const recent = avgWindow(14, 0);
  const prior = avgWindow(28, 14);
  if (recent == null || prior == null || prior <= 0) return { recent, prior, changePct: null, improving: false };
  const changePct = safeDivide((recent - prior) * 100, prior, 0);
  return { recent, prior, changePct, improving: changePct >= EF_IMPROVEMENT_PCT };
}
