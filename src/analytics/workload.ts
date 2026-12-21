import type { Workout, UserProfile, WorkoutDraft, LapSplit, Sex } from './types.ts';
import {
  DRIFT_MAX_WALK_SHARE,
  DRIFT_MIN_WORK_SEC,
  EF_IMPROVEMENT_PCT as THRESHOLD_EF_IMPROVEMENT_PCT,
  MAX_VALID_HR_BPM,
  MIN_VALID_HR_BPM,
} from './thresholds.ts';

export const MIN_CARDIAC_DRIFT_LAP_DIST_M = 500;

export const DAY_MS = 86_400_000;
export const EF_IMPROVEMENT_PCT = THRESHOLD_EF_IMPROVEMENT_PCT;
const AEROBIC: readonly string[] = ['easy', 'long_run'];
const TRIMP_COEF = {
  male: { a: 0.64, b: 1.92 },
  female: { a: 0.86, b: 1.67 },
} as const;

type HrProfile = Pick<UserProfile, 'restingHr' | 'maxHr'> & { sex?: Sex };

/** Pembagian aman yang mencegah NaN, Infinity, dan pembagian nol. */
export const safeDivide = (num: number, den: number, fallback = 0): number => {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return fallback;
  const q = num / den;
  return Number.isFinite(q) ? q : fallback;
};

/** Tanaka et al. (2001): 208 − 0,7 × usia */
export function tanakaMaxHr(age: number): number {
  if (!Number.isFinite(age) || age <= 0) return 180;
  return Math.round(208 - 0.7 * age);
}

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

export function finalizeWorkout(draft: WorkoutDraft, p: HrProfile | null): Workout {
  return {
    ...draft,
    trimp: p ? sessionTrimp(draft, p) : null,
    efficiencyFactor: efficiencyFactor(draft),
  };
}

export type AcwrStatus = 'unknown' | 'undertraining' | 'sweet_spot' | 'high_fatigue';
export interface Acwr { acute: number; chronicWeekly: number; ratio: number | null; status: AcwrStatus }

export const ACWR_MIN_HISTORY_DAYS = 14;

export function acwrHistoryDays(workouts: Workout[], now: number): number {
  const first = workouts
    .filter((w) => Number.isFinite(w.date) && w.date <= now)
    .reduce((m, w) => Math.min(m, w.date), Infinity);
  return Number.isFinite(first) ? Math.floor((now - first) / DAY_MS) + 1 : 0;
}

/**
 * Rata-rata volume lari mingguan (km/minggu) selama 28 hari terakhir.
 * Menghitung hari riwayat sejak sesi lari non-jalan pertama (`firstDate` dari seluruh riwayat valid),
 * dengan batas bawah 14 hari (2 minggu) dan batas atas 28 hari (4 minggu) agar riwayat singkat
 * tidak melebih-lebihkan volume mingguan.
 */
export function calcWeeklyVolumeKm28(
  workouts: ReadonlyArray<Workout>,
  now = Date.now(),
): number {
  const past = workouts.filter(
    (w) =>
      w.workoutType !== 'walk' &&
      Number.isFinite(w.date) &&
      w.date <= now &&
      Number.isFinite(w.distanceKm) &&
      w.distanceKm > 0,
  );
  if (past.length === 0) return 0;

  const firstDate = past.reduce((m, w) => Math.min(m, w.date), Infinity);
  if (!Number.isFinite(firstDate)) return 0;

  const hariRiwayat = (now - firstDate) / DAY_MS + 1;
  const weeks = Math.min(4, Math.max(ACWR_MIN_HISTORY_DAYS, hariRiwayat) / 7);
  const sum28 = past
    .filter((w) => w.date > now - 28 * DAY_MS)
    .reduce((s, w) => s + w.distanceKm, 0);
  return safeDivide(sum28, weeks, 0);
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
      .map((w) => {
        const ef = w.efficiencyFactor ?? efficiencyFactor(w);
        return ef != null && Number.isFinite(ef) && ef > 0 ? ef : null;
      })
      .filter((v): v is number => v != null);
    return vals.length > 0 ? safeDivide(vals.reduce((a, b) => a + b, 0), vals.length, 0) : null;
  };
  const recent = avgWindow(14, 0);
  const prior = avgWindow(28, 14);
  if (recent == null || prior == null || prior <= 0) return { recent, prior, changePct: null, improving: false };
  const changePct = safeDivide((recent - prior) * 100, prior, 0);
  return { recent, prior, changePct, improving: changePct >= EF_IMPROVEMENT_PCT };
}

const avg = (a: number[]) => (a.length > 0 ? safeDivide(a.reduce((s, x) => s + x, 0), a.length, 0) : 0);

export interface CardiacDriftOptions {
  /** Durasi sesi (detik); bila < ambang (`DRIFT_MIN_WORK_SEC`) drift dikembalikan null. */
  durationSec?: number;
  /** Porsi jalan kaki (0..1); bila >= `DRIFT_MAX_WALK_SHARE` (0,15) drift dikembalikan null. */
  walkShare?: number;
  /** Override ambang durasi minimum (default `DRIFT_MIN_WORK_SEC` = 1200 dtk). */
  minDurationSec?: number;
}

/**
 * Cardiac drift = penurunan EF antara paruh pertama dan kedua lap (aerobic decoupling).
 * Positif = efisiensi turun. Butuh minimal 4 lap valid dengan HR, durasi >= ambang, dan walkShare < 15%.
 */
export function cardiacDrift(laps: LapSplit[], opts?: CardiacDriftOptions): number | null {
  const minDurationSec = opts?.minDurationSec ?? DRIFT_MIN_WORK_SEC;
  if (opts?.durationSec != null && (!Number.isFinite(opts.durationSec) || opts.durationSec < minDurationSec)) {
    return null;
  }
  if (opts?.walkShare != null && Number.isFinite(opts.walkShare) && opts.walkShare >= DRIFT_MAX_WALK_SHARE) {
    return null;
  }

  const allValid = laps.filter(
    (l): l is LapSplit & { avgHr: number } =>
      l.avgHr != null &&
      Number.isFinite(l.avgHr) &&
      l.avgHr >= MIN_VALID_HR_BPM &&
      l.avgHr <= MAX_VALID_HR_BPM &&
      Number.isFinite(l.paceSec) &&
      l.paceSec > 0,
  );
  const fullOnly = allValid.filter((l) => !l.isPartial && (l.distM ?? 1000) >= MIN_CARDIAC_DRIFT_LAP_DIST_M);
  const u = fullOnly.length >= 4 ? fullOnly : allValid;
  if (u.length < 4) return null;

  const h = Math.floor(u.length / 2);
  const ef = (ls: typeof u) => {
    let distSum = 0;
    let timeSum = 0;
    let hrWeighted = 0;
    for (const l of ls) {
      const distM = l.distM != null && Number.isFinite(l.distM) && l.distM > 0 ? l.distM : 1000;
      distSum += distM;
      timeSum += (l.paceSec * distM) / 1000;
      hrWeighted += l.avgHr * distM;
    }
    const meanPace = safeDivide(timeSum * 1000, distSum, 0);
    const meanHr = safeDivide(hrWeighted, distSum, 0);
    const speed = safeDivide(60000, meanPace, 0);
    return safeDivide(speed, meanHr, 0);
  };
  const e1 = ef(u.slice(0, h));
  const e2 = ef(u.slice(h));
  if (e1 <= 0 || !Number.isFinite(e1) || !Number.isFinite(e2)) return null;
  const drift = safeDivide((e1 - e2) * 100, e1, NaN);
  return Number.isFinite(drift) ? drift : null;
}

const STEADY: readonly string[] = ['easy', 'long_run'];

/** Hitung cardiac drift hanya untuk sesi aerobik stabil (Easy & Long Run). */
export function steadyDrift(
  w: Pick<Workout, 'workoutType' | 'laps' | 'durationSec' | 'runSec' | 'walkSec'>,
): number | null {
  if (!STEADY.includes(w.workoutType)) return null;
  const moveSec = (w.runSec ?? 0) + (w.walkSec ?? 0);
  const walkShare = moveSec > 0 ? (w.walkSec ?? 0) / moveSec : undefined;
  return cardiacDrift(w.laps, { durationSec: w.durationSec, walkShare });
}
