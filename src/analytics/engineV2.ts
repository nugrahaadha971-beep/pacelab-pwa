// Mesin Analitik Fisiologis V2 (100% lokal-first dari db.workouts, UserProfile, dan state tidur harian).
// Murni tanpa ketergantungan DOM wajib sehingga aman dijalankan di browser maupun node:test.
import type { RaceDistance, StandardRaceDistance, UserProfile, Workout } from './types.ts';
import {
  distanceToKm,
  penaltyPct,
  RACE_KM,
  vdot,
} from './predictor.ts';
import {
  ACWR_SWEET_SPOT_MAX,
  ACWR_SWEET_SPOT_MIN,
} from './thresholds.ts';
import {
  ACWR_MIN_HISTORY_DAYS,
  cardiacDrift,
  DAY_MS,
  efficiencyFactor,
  safeDivide,
  tanakaMaxHr,
} from './workload.ts';
import {
  calcHrZonePresetRange,
  resolveMaxHr,
  zoneRestingHr,
} from '../plans/hrZones.ts';
import { fmtPace } from '../plans/pace.ts';
import { addDays, dayNum, isoFromLocal } from '../plans/scheduleDates.ts';
import type { IsoDate, PlanSession } from '../plans/schedule.ts';

export const ENGINE_V2_WINDOW_DAYS = 56;
export const SPEED_PROOF_WINDOW_DAYS = 28;
export const EWMA_LAMBDA_ACUTE = 2 / (7 + 1); // 0.25
export const EWMA_LAMBDA_CHRONIC = 2 / (28 + 1); // ~0.0689655

/** Bobot zona fisiologis HR (Z1 s.d. Z5) untuk perhitungan Zone-Weighted TRIMP. */
export const ZONE_TRIMP_WEIGHTS: readonly [number, number, number, number, number] = [
  1.0, // Z1 Pemulihan
  1.5, // Z2 Aerobik
  2.3, // Z3 Tempo
  3.5, // Z4 Ambang
  5.0, // Z5 Maksimal
];

export type WeatherConditionV2 = 'cool' | 'humid_hot';

export type EwmaAcwrZone = 'unknown' | 'undertraining' | 'sweet_spot' | 'caution' | 'high_fatigue';

export interface EwmaDailyPoint {
  dateIso: IsoDate;
  label: string;
  dailyTrimp: number;
  ewmaAcute: number;
  ewmaChronic: number;
  ewmaAcwr: number | null;
}

export interface EfSeriesPoint {
  date: number;
  dateIso: IsoDate;
  label: string;
  ef: number;
  avgHr: number;
  paceSecPerKm: number;
  decouplingPct: number | null;
}

export interface WorkloadMetricsV2 {
  ewmaAcute: number;
  ewmaChronic: number;
  ewmaAcwr: number | null;
  status: 'unknown' | 'undertraining' | 'sweet_spot' | 'high_fatigue';
  zone: EwmaAcwrZone;
  zoneLabel: string;
  historyDays: number;
  totalTrimp7d: number;
  totalTrimp28d: number;
  ewmaSeries: EwmaDailyPoint[];
  efRecent: number | null;
  efPrior: number | null;
  efChangePct: number | null;
  efImproving: boolean;
  efSeries: EfSeriesPoint[];
  latestDecouplingPct: number | null;
  avgDecouplingPct: number | null;
  decouplingSampleCount: number;
  hasEnduranceLongRunLowDecoupling: boolean;
}

export interface TopEffortSummary {
  date: number;
  distanceKm: number;
  durationSec: number;
  paceSecPerKm: number;
  avgHr: number | null;
  hrZoneNum: 1 | 2 | 3 | 4 | 5 | null;
  recencyWeight: number;
  projectedRaceSec: number;
  vdotScore: number;
}

export interface SpeedProofResult {
  passed: boolean;
  targetPaceSecPerKm: number;
  targetPaceLabel: string;
  qualifyingKm: number;
  fastestPaceSecPerKm: number | null;
  fastestPaceLabel: string | null;
  evidenceSummary: string;
}

export type TargetReadinessLevelV2 =
  | 'realistic'
  | 'stretch'
  | 'high_risk'
  | 'unrealistic_danger';

export interface PredictRacePerformanceV2Input {
  distanceKm: number;
  distanceLabel?: RaceDistance | string;
  targetSeconds?: number | null;
  workouts: ReadonlyArray<Workout>;
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'sex' | 'hrMethod'> | null;
  workloadV2?: WorkloadMetricsV2 | null;
  weatherCondition?: WeatherConditionV2;
  now?: number;
}

export interface RacePredictionV2 {
  distanceKm: number;
  distanceLabel: string;
  validSessionCount: number;
  hasEnoughHistory: boolean;
  riegelExponent: 1.05 | 1.06 | 1.07;
  riegelReason: string;
  weatherCondition: WeatherConditionV2;
  optimisticSeconds: number | null;
  realisticSeconds: number | null;
  conservativeSeconds: number | null;
  optimisticFormatted: string | null;
  realisticFormatted: string | null;
  conservativeFormatted: string | null;
  realisticPaceSecPerKm: number | null;
  realisticPaceLabel: string | null;
  bestRecentPaceSecPerKm: number | null;
  bestRecentPaceLabel: string | null;
  avgEasyPaceSecPerKm: number | null;
  avgEasyPaceLabel: string | null;
  topEfforts: TopEffortSummary[];
  confidence: 'rendah' | 'sedang' | 'tinggi';
  confidenceLabel: 'Rendah' | 'Sedang' | 'Tinggi';
  confidenceReason: string;
  targetSeconds: number | null;
  targetPaceSecPerKm: number | null;
  targetPaceLabel: string | null;
  targetSuccessProbabilityPct: number | null;
  readinessLevel: TargetReadinessLevelV2;
  speedProof: SpeedProofResult | null;
  ewmaAcwr: number | null;
  acwrInOptimalZone: boolean | null;
  fasterThanRealisticPct: number | null;
  reasons: string[];
  headline: string;
  detailMessage: string;
  historyWarning: string | null;
}

export type SleepCondition = 'cukup' | 'kurang' | 'pendek';

export interface SleepConditionOption {
  id: SleepCondition;
  shortLabel: string;
  label: string;
  detail: string;
  sleepScore: number;
}

export const SLEEP_CONDITION_OPTIONS: readonly SleepConditionOption[] = [
  {
    id: 'cukup',
    shortLabel: '≥6,5 jam',
    label: 'Cukup (≥6.5 jam)',
    detail: 'Tidur cukup & tubuh pulih normal',
    sleepScore: 92,
  },
  {
    id: 'kurang',
    shortLabel: '5–6 jam',
    label: 'Kurang (5–6 jam)',
    detail: 'Pemulihan sedikit berkurang',
    sleepScore: 66,
  },
  {
    id: 'pendek',
    shortLabel: '<5 jam / Shift',
    label: 'Pendek (<5 jam / Habis Shift)',
    detail: 'Kelelahan saraf & risiko cedera naik',
    sleepScore: 34,
  },
] as const;

export const DAILY_SLEEP_STORAGE_KEY = 'laju.daily_sleep_v2';

export interface DailyReadinessV2 {
  dateIso: IsoDate;
  sleepCondition: SleepCondition | null;
  effectiveSleepCondition: SleepCondition;
  sleepScore: number;
  acwrScore: number;
  recoveryTimeScore: number;
  ewmaAcwr: number | null;
  hoursSinceLastHard: number | null;
  readinessScorePct: number;
  readinessLabel: 'Prima' | 'Cukup Siap' | 'Perlu Ringankan';
  readinessTone: 'good' | 'warn' | 'bad';
  shouldDowngrade: boolean;
  downgradeTitle: string | null;
  downgradeMessage: string | null;
  downgradeReasons: string[];
  recommendedEasyMinutes: number;
  recommendedEasyKm: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function formatDurationClockV2(totalSec: number): string {
  const safe = Number.isFinite(totalSec) ? Math.max(0, Math.round(totalSec)) : 0;
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function resolveHrBounds(
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr'> | null | undefined,
  workouts: ReadonlyArray<Workout>,
): { maxHr: number; restingHr: number } {
  const maxFromProfile =
    profile?.maxHr && Number.isFinite(profile.maxHr) && profile.maxHr > 0
      ? profile.maxHr
      : null;
  const maxFromWorkouts = resolveMaxHr({ maxHr: maxFromProfile ?? 0 }, [...workouts]);
  const maxHr =
    maxFromWorkouts ??
    (profile?.age && profile.age > 0 ? tanakaMaxHr(profile.age) : 190);
  const rawRest =
    profile?.restingHr && Number.isFinite(profile.restingHr) && profile.restingHr > 0
      ? profile.restingHr
      : 58;
  const restingHr = rawRest < maxHr ? rawRest : Math.max(40, maxHr - 45);
  return { maxHr, restingHr };
}

/** Klasifikasikan HR (bpm) ke indeks zona 0..4 (Z1..Z5) menggunakan Karvonen %HRR. */
export function classifyHrZoneIndex(hr: number, restingHr: number, maxHr: number): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(hr) || hr <= 0 || maxHr <= 0) return 1;
  const frac =
    restingHr > 0 && maxHr > restingHr
      ? (hr - restingHr) / (maxHr - restingHr)
      : hr / maxHr;
  if (frac < 0.6) return 0; // Z1
  if (frac < 0.7) return 1; // Z2
  if (frac < 0.8) return 2; // Z3
  if (frac < 0.9) return 3; // Z4
  return 4; // Z5
}

/**
 * Hitung Zone-Weighted TRIMP hibrida untuk satu sesi latihan.
 * Prioritas distribusi zona:
 * 1. `workout.hrZonePct` (Z1..Z5)
 * 2. `workout.intervalLaps` (berbobot durasi tiap interval yang punya HR)
 * 3. `workout.laps` (berbobot durasi lap per km yang punya HR)
 * 4. Estimasi Karvonen dari `workout.avgHr`
 * 5. Fallback jenis sesi & RPE jika data HR belum tersedia.
 * Kemudian dikalikan faktor RPE (1–10) agar interval intensitas tinggi tercatat akurat.
 */
export function calcZoneWeightedTrimpV2(
  w: Pick<
    Workout,
    'durationSec' | 'workoutType' | 'avgHr' | 'rpe' | 'hrZonePct' | 'laps' | 'intervalLaps'
  >,
  hrBounds: { restingHr: number; maxHr: number },
): number {
  if (!Number.isFinite(w.durationSec) || w.durationSec <= 0) return 0;
  const durationMin = w.durationSec / 60;
  const { restingHr, maxHr } = hrBounds;

  let weights: [number, number, number, number, number] | null = null;

  if (Array.isArray(w.hrZonePct) && w.hrZonePct.length === 5) {
    const clean = w.hrZonePct.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
    const total = clean.reduce((s, v) => s + v, 0);
    if (total > 0) {
      weights = [
        clean[0] / total,
        clean[1] / total,
        clean[2] / total,
        clean[3] / total,
        clean[4] / total,
      ];
    }
  }

  if (!weights && Array.isArray(w.intervalLaps) && w.intervalLaps.length >= 2) {
    const acc = [0, 0, 0, 0, 0];
    let totalDur = 0;
    for (const lap of w.intervalLaps) {
      if (
        lap.avgHr != null &&
        Number.isFinite(lap.avgHr) &&
        lap.avgHr > 0 &&
        Number.isFinite(lap.durationSec) &&
        lap.durationSec > 0
      ) {
        const z = classifyHrZoneIndex(lap.avgHr, restingHr, maxHr);
        acc[z] += lap.durationSec;
        totalDur += lap.durationSec;
      }
    }
    if (totalDur > 0) {
      weights = [
        acc[0] / totalDur,
        acc[1] / totalDur,
        acc[2] / totalDur,
        acc[3] / totalDur,
        acc[4] / totalDur,
      ];
    }
  }

  if (!weights && Array.isArray(w.laps) && w.laps.length >= 2) {
    const acc = [0, 0, 0, 0, 0];
    let totalPace = 0;
    for (const lap of w.laps) {
      if (
        lap.avgHr != null &&
        Number.isFinite(lap.avgHr) &&
        lap.avgHr > 0 &&
        Number.isFinite(lap.paceSec) &&
        lap.paceSec > 0
      ) {
        const z = classifyHrZoneIndex(lap.avgHr, restingHr, maxHr);
        acc[z] += lap.paceSec;
        totalPace += lap.paceSec;
      }
    }
    if (totalPace > 0) {
      weights = [
        acc[0] / totalPace,
        acc[1] / totalPace,
        acc[2] / totalPace,
        acc[3] / totalPace,
        acc[4] / totalPace,
      ];
    }
  }

  if (!weights && w.avgHr != null && Number.isFinite(w.avgHr) && w.avgHr > 0) {
    const z = classifyHrZoneIndex(w.avgHr, restingHr, maxHr);
    weights = [0, 0, 0, 0, 0];
    weights[z] = 1;
  }

  if (!weights) {
    if (w.workoutType === 'interval' || w.workoutType === 'race') {
      weights = [0.1, 0.15, 0.2, 0.35, 0.2];
    } else if (w.workoutType === 'tempo') {
      weights = [0.1, 0.2, 0.45, 0.25, 0];
    } else if (w.workoutType === 'walk') {
      weights = [1, 0, 0, 0, 0];
    } else {
      weights = [0.25, 0.65, 0.1, 0, 0];
    }
  }

  const weightedZoneMultiplier =
    weights[0] * ZONE_TRIMP_WEIGHTS[0] +
    weights[1] * ZONE_TRIMP_WEIGHTS[1] +
    weights[2] * ZONE_TRIMP_WEIGHTS[2] +
    weights[3] * ZONE_TRIMP_WEIGHTS[3] +
    weights[4] * ZONE_TRIMP_WEIGHTS[4];

  const hasRpe = w.rpe != null && Number.isFinite(w.rpe) && w.rpe > 0;
  const rpeClamped = hasRpe ? clamp(w.rpe as number, 1, 10) : null;
  // Faktor RPE halus: RPE 4 = 1.00, RPE 8 = 1.20, RPE 10 = 1.30
  const rpeFactor =
    rpeClamped != null
      ? 0.8 + rpeClamped * 0.05
      : w.workoutType === 'interval' || w.workoutType === 'race'
        ? 1.15
        : 1.0;

  const val = durationMin * weightedZoneMultiplier * rpeFactor;
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function isZone2Or3Run(
  w: Workout,
  hrBounds: { restingHr: number; maxHr: number },
): boolean {
  if (w.workoutType === 'walk') return false;
  if (w.avgHr != null && Number.isFinite(w.avgHr) && w.avgHr > 0) {
    const z = classifyHrZoneIndex(w.avgHr, hrBounds.restingHr, hrBounds.maxHr);
    return z === 1 || z === 2; // Z2 atau Z3
  }
  return w.workoutType === 'easy' || w.workoutType === 'long_run';
}

/**
 * Mesin beban latihan presisi V2:
 * - Zone-Weighted TRIMP + RPE
 * - EWMA ACWR harian (lambda akut = 2/(7+1), kronis = 2/(28+1))
 * - Tren Efficiency Factor (EF) pada sesi Z2–Z3 + Aerobic Decoupling (Pa:Hr) untuk durasi >= 25 mnt.
 */
export function calcWorkloadMetricsV2(
  workouts: ReadonlyArray<Workout>,
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr'> | null,
  now = Date.now(),
): WorkloadMetricsV2 {
  const hrBounds = resolveHrBounds(profile, workouts);
  const past = workouts
    .filter((w) => Number.isFinite(w.date) && w.date <= now && Number.isFinite(w.durationSec) && w.durationSec > 0)
    .sort((a, b) => a.date - b.date);

  const todayIso = isoFromLocal(now);
  const firstDate = past.length > 0 ? past[0].date : null;
  const historyDays =
    firstDate != null ? Math.max(1, Math.floor((now - firstDate) / DAY_MS) + 1) : 0;

  // Agregasi TRIMP harian
  const dailyMap = new Map<IsoDate, number>();
  let totalTrimp7d = 0;
  let totalTrimp28d = 0;

  for (const w of past) {
    const trimp = calcZoneWeightedTrimpV2(w, hrBounds);
    const iso = isoFromLocal(w.date);
    dailyMap.set(iso, (dailyMap.get(iso) ?? 0) + trimp);
    if (w.date > now - 7 * DAY_MS) totalTrimp7d += trimp;
    if (w.date > now - 28 * DAY_MS) totalTrimp28d += trimp;
  }

  // Simulasi EWMA harian dari awal riwayat (dibatasi maksimal 120 hari terakhir agar efisien)
  const ewmaSeries: EwmaDailyPoint[] = [];
  let ewmaAcute = 0;
  let ewmaChronic = 0;

  if (firstDate != null) {
    const firstIso = isoFromLocal(firstDate);
    const maxLookbackIso = addDays(todayIso, -119);
    const simStartIso = dayNum(firstIso) < dayNum(maxLookbackIso) ? maxLookbackIso : firstIso;
    const totalDays = Math.max(1, dayNum(todayIso) - dayNum(simStartIso) + 1);

    // Baseline hari ke-0 memakai rata-rata harian 7 hari awal agar sesi berselang hari tidak menciptakan chronic bias 2x lipat
    const initWindow = Math.min(7, totalDays);
    let initSum = 0;
    for (let k = 0; k < initWindow; k++) {
      initSum += dailyMap.get(addDays(simStartIso, k)) ?? 0;
    }
    const initBaseline = initSum / initWindow;

    for (let i = 0; i < totalDays; i++) {
      const dateIso = addDays(simStartIso, i);
      const dailyTrimp = dailyMap.get(dateIso) ?? 0;

      if (i === 0) {
        ewmaAcute = initBaseline;
        ewmaChronic = initBaseline;
      } else {
        ewmaAcute = dailyTrimp * EWMA_LAMBDA_ACUTE + ewmaAcute * (1 - EWMA_LAMBDA_ACUTE);
        ewmaChronic = dailyTrimp * EWMA_LAMBDA_CHRONIC + ewmaChronic * (1 - EWMA_LAMBDA_CHRONIC);
      }

      const daysFromStart = i + 1;
      const ratio =
        daysFromStart >= ACWR_MIN_HISTORY_DAYS && ewmaChronic > 0.5
          ? Math.round(safeDivide(ewmaAcute, ewmaChronic, 0) * 100) / 100
          : null;

      ewmaSeries.push({
        dateIso,
        label: new Date(`${dateIso}T12:00:00`).toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'short',
        }),
        dailyTrimp: Math.round(dailyTrimp * 10) / 10,
        ewmaAcute: Math.round(ewmaAcute * 10) / 10,
        ewmaChronic: Math.round(ewmaChronic * 10) / 10,
        ewmaAcwr: ratio,
      });
    }
  }

  const hasEnoughEwma = historyDays >= ACWR_MIN_HISTORY_DAYS && ewmaChronic > 0.5;
  const ewmaAcwr = hasEnoughEwma
    ? Math.round(safeDivide(ewmaAcute, ewmaChronic, 0) * 100) / 100
    : null;

  let zone: EwmaAcwrZone = 'unknown';
  let status: WorkloadMetricsV2['status'] = 'unknown';
  let zoneLabel = 'Data belum cukup';

  if (ewmaAcwr != null) {
    if (ewmaAcwr < ACWR_SWEET_SPOT_MIN) {
      zone = 'undertraining';
      status = 'undertraining';
      zoneLabel = 'Beban Ringan (< 0,8)';
    } else if (ewmaAcwr <= ACWR_SWEET_SPOT_MAX) {
      zone = 'sweet_spot';
      status = 'sweet_spot';
      zoneLabel = 'Optimal (0,8–1,3)';
    } else if (ewmaAcwr <= 1.5) {
      zone = 'caution';
      status = 'high_fatigue';
      zoneLabel = 'Waspada (1,3–1,5)';
    } else {
      zone = 'high_fatigue';
      status = 'high_fatigue';
      zoneLabel = 'Risiko Tinggi (> 1,5)';
    }
  }

  // Efficiency Factor (EF) pada sesi lari Z2–Z3 dalam 56 hari terakhir
  const recent56Runs = past.filter(
    (w) =>
      w.workoutType !== 'walk' &&
      w.date >= now - ENGINE_V2_WINDOW_DAYS * DAY_MS &&
      Number.isFinite(w.distanceKm) &&
      w.distanceKm > 0 &&
      Number.isFinite(w.durationSec) &&
      w.durationSec > 0,
  );

  const efSeries: EfSeriesPoint[] = [];
  const efRecentVals: number[] = [];
  const efPriorVals: number[] = [];

  for (const w of recent56Runs) {
    const ef = w.efficiencyFactor ?? efficiencyFactor(w);
    const drift =
      w.durationSec >= 25 * 60 && Array.isArray(w.laps) && w.laps.length >= 4
        ? cardiacDrift(w.laps)
        : null;

    if (ef != null && Number.isFinite(ef) && ef > 0 && w.avgHr && isZone2Or3Run(w, hrBounds)) {
      const iso = isoFromLocal(w.date);
      efSeries.push({
        date: w.date,
        dateIso: iso,
        label: new Date(w.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }),
        ef: Math.round(ef * 100) / 100,
        avgHr: Math.round(w.avgHr),
        paceSecPerKm: Math.round(safeDivide(w.durationSec, w.distanceKm, w.avgPaceSecPerKm)),
        decouplingPct: drift != null ? Math.round(drift * 10) / 10 : null,
      });

      if (w.date > now - 14 * DAY_MS) {
        efRecentVals.push(ef);
      } else if (w.date > now - 28 * DAY_MS) {
        efPriorVals.push(ef);
      }
    }
  }

  const efRecent =
    efRecentVals.length > 0
      ? Math.round((efRecentVals.reduce((s, v) => s + v, 0) / efRecentVals.length) * 100) / 100
      : null;
  const efPrior =
    efPriorVals.length > 0
      ? Math.round((efPriorVals.reduce((s, v) => s + v, 0) / efPriorVals.length) * 100) / 100
      : null;
  const efChangePct =
    efRecent != null && efPrior != null && efPrior > 0
      ? Math.round(((efRecent - efPrior) / efPrior) * 1000) / 10
      : null;
  const efImproving = efChangePct != null && efChangePct >= 2;

  // Aerobic Decoupling pada semua sesi lari >= 25 mnt dengan minimal 4 lap HR
  const decouplingList: Array<{ date: number; distanceKm: number; decoupling: number }> = [];
  for (const w of recent56Runs) {
    if (w.durationSec < 25 * 60 || !Array.isArray(w.laps) || w.laps.length < 4) continue;
    const d = cardiacDrift(w.laps);
    if (d != null && Number.isFinite(d)) {
      decouplingList.push({
        date: w.date,
        distanceKm: w.distanceKm,
        decoupling: Math.round(d * 10) / 10,
      });
    }
  }

  const latestDecouplingPct =
    decouplingList.length > 0 ? decouplingList[decouplingList.length - 1].decoupling : null;
  const avgDecouplingPct =
    decouplingList.length > 0
      ? Math.round(
          (decouplingList.reduce((s, item) => s + item.decoupling, 0) / decouplingList.length) * 10,
        ) / 10
      : null;
  const hasEnduranceLongRunLowDecoupling = decouplingList.some(
    (item) => item.distanceKm >= 6 && item.decoupling < 6,
  );

  return {
    ewmaAcute: Math.round(ewmaAcute * 10) / 10,
    ewmaChronic: Math.round(ewmaChronic * 10) / 10,
    ewmaAcwr,
    status,
    zone,
    zoneLabel,
    historyDays,
    totalTrimp7d: Math.round(totalTrimp7d),
    totalTrimp28d: Math.round(totalTrimp28d),
    ewmaSeries: ewmaSeries.slice(-35),
    efRecent,
    efPrior,
    efChangePct,
    efImproving,
    efSeries: efSeries.slice(-16),
    latestDecouplingPct,
    avgDecouplingPct,
    decouplingSampleCount: decouplingList.length,
    hasEnduranceLongRunLowDecoupling,
  };
}

function workoutEffectivePaceSec(w: Workout): number {
  if (Number.isFinite(w.avgPaceSecPerKm) && w.avgPaceSecPerKm > 0) {
    return w.avgPaceSecPerKm;
  }
  return safeDivide(w.durationSec, w.distanceKm, 360);
}

/** Hitung Speed Proof 28 hari terakhir: apakah pelari pernah menyentuh targetPace minimal 1 km akumulatif. */
export function evaluateSpeedProof28d(
  workouts: ReadonlyArray<Workout>,
  targetPaceSecPerKm: number,
  now = Date.now(),
): SpeedProofResult {
  const minDate = now - SPEED_PROOF_WINDOW_DAYS * DAY_MS;
  const recentRuns = workouts.filter(
    (w) =>
      w.workoutType !== 'walk' &&
      Number.isFinite(w.date) &&
      w.date >= minDate &&
      w.date <= now &&
      Number.isFinite(w.distanceKm) &&
      w.distanceKm > 0 &&
      Number.isFinite(w.durationSec) &&
      w.durationSec > 0,
  );

  let qualifyingKm = 0;
  let fastestPaceSecPerKm: number | null = null;
  const tolPace = targetPaceSecPerKm + 1; // toleransi pembulatan 1 dtk/km

  for (const w of recentRuns) {
    const overallPace = workoutEffectivePaceSec(w);
    if (fastestPaceSecPerKm == null || overallPace < fastestPaceSecPerKm) {
      fastestPaceSecPerKm = overallPace;
    }

    let matchedFromSubSplits = false;
    if (Array.isArray(w.intervalLaps) && w.intervalLaps.length > 0) {
      for (const il of w.intervalLaps) {
        if (il.paceSec != null && Number.isFinite(il.paceSec) && il.paceSec > 0) {
          if (fastestPaceSecPerKm == null || il.paceSec < fastestPaceSecPerKm) {
            fastestPaceSecPerKm = il.paceSec;
          }
          if (il.paceSec <= tolPace && Number.isFinite(il.distanceKm) && il.distanceKm > 0) {
            qualifyingKm += il.distanceKm;
            matchedFromSubSplits = true;
          }
        }
      }
    }

    if (!matchedFromSubSplits && Array.isArray(w.laps) && w.laps.length > 0) {
      for (const lap of w.laps) {
        if (Number.isFinite(lap.paceSec) && lap.paceSec > 0) {
          if (fastestPaceSecPerKm == null || lap.paceSec < fastestPaceSecPerKm) {
            fastestPaceSecPerKm = lap.paceSec;
          }
          if (lap.paceSec <= tolPace) {
            qualifyingKm += 1;
            matchedFromSubSplits = true;
          }
        }
      }
    }

    if (!matchedFromSubSplits && overallPace <= tolPace) {
      qualifyingKm += w.distanceKm;
    }
  }

  qualifyingKm = Math.round(qualifyingKm * 100) / 100;
  const passed = qualifyingKm >= 1.0;
  const targetPaceLabel = `${fmtPace(targetPaceSecPerKm)} /km`;
  const fastestRounded = fastestPaceSecPerKm != null ? Math.round(fastestPaceSecPerKm) : null;
  const fastestPaceLabel = fastestRounded != null ? `${fmtPace(fastestRounded)} /km` : null;

  const evidenceSummary = passed
    ? `Terbukti dalam 28 hari terakhir: tercatat ${qualifyingKm.toFixed(1).replace('.', ',')} km di pace ≤ ${targetPaceLabel}.`
    : fastestPaceLabel
      ? `Belum pernah menyentuh pace target (${targetPaceLabel}) minimal 1 km dalam 28 hari terakhir (pace tercepat tercatat: ${fastestPaceLabel}).`
      : `Belum ada bukti kecepatan di pace target (${targetPaceLabel}) dalam 28 hari terakhir.`;

  return {
    passed,
    targetPaceSecPerKm: Math.round(targetPaceSecPerKm),
    targetPaceLabel,
    qualifyingKm,
    fastestPaceSecPerKm: fastestRounded,
    fastestPaceLabel,
    evidenceSummary,
  };
}

/**
 * Mesin Prediksi Lomba & Probabilitas Target V2:
 * - Filter aktivitas lari non-jalan dalam 56 hari terakhir >= 1,5 km
 * - Recency weight = 0.975^(hari_lalu)
 * - Ekstrak Top 3 Performa Terbaik berdasarkan Normalized Speed terhadap Zona HR
 * - Proyeksi Riegel dinamis (1.05 / 1.06 / 1.07) + kompensasi cuaca panas (+2.0%)
 * - Rentang Optimis – Realistis – Konservatif + Probabilitas Finis Target (0–100%)
 */
export function predictRacePerformanceV2(
  input: PredictRacePerformanceV2Input,
): RacePredictionV2 {
  const distanceKm =
    Number.isFinite(input.distanceKm) && input.distanceKm > 0 ? input.distanceKm : 5;
  const distanceLabel =
    input.distanceLabel != null
      ? String(input.distanceLabel)
      : distanceKm === 5
        ? '5K'
        : distanceKm === 10
          ? '10K'
          : `${distanceKm}K`;
  const now = input.now ?? Date.now();
  const minDate = now - ENGINE_V2_WINDOW_DAYS * DAY_MS;
  const weatherCondition: WeatherConditionV2 =
    input.weatherCondition === 'humid_hot' ? 'humid_hot' : 'cool';

  const workload =
    input.workloadV2 ?? calcWorkloadMetricsV2(input.workouts, input.profile, now);
  const hrBounds = resolveHrBounds(input.profile, input.workouts);

  const validRuns = input.workouts
    .filter(
      (w) =>
        w.workoutType !== 'walk' &&
        Number.isFinite(w.date) &&
        w.date >= minDate &&
        w.date <= now &&
        Number.isFinite(w.distanceKm) &&
        w.distanceKm >= 1.5 &&
        Number.isFinite(w.durationSec) &&
        w.durationSec > 0,
    )
    .sort((a, b) => b.date - a.date);

  const targetSeconds =
    input.targetSeconds != null && Number.isFinite(input.targetSeconds) && input.targetSeconds > 0
      ? Math.round(input.targetSeconds)
      : null;
  const targetPaceSecPerKm =
    targetSeconds != null ? Math.round(safeDivide(targetSeconds, distanceKm, 360)) : null;
  const targetPaceLabel =
    targetPaceSecPerKm != null ? `${fmtPace(targetPaceSecPerKm)} /km` : null;

  // Eksponen Riegel dinamis
  const longestRecentKm = validRuns.reduce((m, w) => Math.max(m, w.distanceKm), 0);
  let riegelExponent: 1.05 | 1.06 | 1.07 = 1.06;
  let riegelReason = 'Eksponen standar Riegel (1,06) dari riwayat jarak menengah.';
  if (workload.hasEnduranceLongRunLowDecoupling) {
    riegelExponent = 1.05;
    riegelReason =
      'Eksponen ketahanan prima (1,05): tercatat lari ≥ 6 km dengan aerobic decoupling < 6%.';
  } else if (validRuns.length > 0 && longestRecentKm < 5) {
    riegelExponent = 1.07;
    riegelReason =
      'Eksponen konservatif (1,07): jarak lari terpanjang 56 hari terakhir masih < 5 km.';
  }

  const ewmaAcwr = workload.ewmaAcwr;
  const acwrInOptimalZone =
    ewmaAcwr != null ? ewmaAcwr >= ACWR_SWEET_SPOT_MIN && ewmaAcwr <= ACWR_SWEET_SPOT_MAX : null;

  if (validRuns.length === 0) {
    const speedProof =
      targetPaceSecPerKm != null ? evaluateSpeedProof28d(input.workouts, targetPaceSecPerKm, now) : null;
    return {
      distanceKm,
      distanceLabel,
      validSessionCount: 0,
      hasEnoughHistory: false,
      riegelExponent,
      riegelReason,
      weatherCondition,
      optimisticSeconds: null,
      realisticSeconds: null,
      conservativeSeconds: null,
      optimisticFormatted: null,
      realisticFormatted: null,
      conservativeFormatted: null,
      realisticPaceSecPerKm: null,
      realisticPaceLabel: null,
      bestRecentPaceSecPerKm: null,
      bestRecentPaceLabel: null,
      avgEasyPaceSecPerKm: null,
      avgEasyPaceLabel: null,
      topEfforts: [],
      confidence: 'rendah',
      confidenceLabel: 'Rendah',
      confidenceReason: 'Belum ada sesi lari ≥ 1,5 km dalam 56 hari terakhir.',
      targetSeconds,
      targetPaceSecPerKm,
      targetPaceLabel,
      targetSuccessProbabilityPct: null,
      readinessLevel: 'realistic',
      speedProof,
      ewmaAcwr,
      acwrInOptimalZone,
      fasterThanRealisticPct: null,
      reasons: ['Belum ada riwayat lari ≥ 1,5 km dalam 56 hari terakhir untuk kalibrasi.'],
      headline: 'Data Riwayat Latihan Masih Kosong',
      detailMessage:
        'Catat atau impor sesi .FIT/.GPX (≥ 1,5 km) agar mesin analitik V2 dapat memprediksi waktu realistis dan probabilitas target.',
      historyWarning: 'Data riwayat masih minim (0 dari minimal 3 sesi lari ≥ 1,5 km).',
    };
  }

  // Ranking Top 3 Performa Terbaik berdasarkan Normalized Speed terhadap Zona HR + Recency Weight
  const scored = validRuns.map((w) => {
    const daysAgo = Math.max(0, (now - w.date) / DAY_MS);
    const recencyWeight = Math.pow(0.975, daysAgo);
    const paceSecPerKm = workoutEffectivePaceSec(w);
    const vdotScore = vdot(w.distanceKm * 1000, w.durationSec);
    const hrZoneNum =
      w.avgHr != null && Number.isFinite(w.avgHr) && w.avgHr > 0
        ? ((classifyHrZoneIndex(w.avgHr, hrBounds.restingHr, hrBounds.maxHr) + 1) as
            | 1
            | 2
            | 3
            | 4
            | 5)
        : null;

    // Faktor kalibrasi HR: sesi kualitas/Z3-Z5 berbobot lebih akurat sebagai acuan kapasitas lomba
    const zoneQualityFactor =
      w.workoutType === 'race'
        ? 1.06
        : hrZoneNum != null
          ? hrZoneNum >= 4
            ? 1.04
            : hrZoneNum === 3
              ? 1.0
              : 0.92
          : w.workoutType === 'tempo' || w.workoutType === 'interval'
            ? 1.02
            : 0.93;

    const projectedBaseSec =
      w.durationSec * Math.pow(safeDivide(distanceKm, w.distanceKm, 1), riegelExponent);
    // Skor pemilihan menggabungkan performa VDOT terkalibrasi zona HR dan bobot keterkinian (recency)
    const selectionScore = vdotScore * zoneQualityFactor * (0.65 + 0.35 * recencyWeight);
    const distanceReliability = w.distanceKm >= 3 ? 1.0 : 0.72;

    return {
      workout: w,
      daysAgo,
      recencyWeight,
      paceSecPerKm,
      vdotScore,
      hrZoneNum,
      zoneQualityFactor,
      projectedBaseSec,
      selectionScore,
      calibrationWeight: recencyWeight * zoneQualityFactor * distanceReliability,
    };
  });

  scored.sort((a, b) => b.selectionScore - a.selectionScore);
  const top3 = scored.slice(0, 3);

  const weightSum = top3.reduce((s, item) => s + item.calibrationWeight, 0);
  const weightedBaseSec =
    weightSum > 0
      ? top3.reduce((s, item) => s + item.projectedBaseSec * item.calibrationWeight, 0) / weightSum
      : top3[0].projectedBaseSec;

  // Penalti daya tahan jarak jauh (> 12 km seperti HM/FM) bila volume/long run belum memadai
  const raceLabelParam = (input.distanceLabel ?? distanceLabel) as RaceDistance;
  const endurancePen = penaltyPct(raceLabelParam, [...input.workouts], now, distanceKm);
  const weatherFactor = weatherCondition === 'humid_hot' ? 1.02 : 1.0;

  const realisticSeconds = Math.max(
    60,
    Math.round(weightedBaseSec * (1 + endurancePen) * weatherFactor),
  );

  // Confidence
  const hasQualityEffort = validRuns.some(
    (w) =>
      w.workoutType === 'race' ||
      w.workoutType === 'tempo' ||
      w.workoutType === 'interval' ||
      (w.avgHr != null && classifyHrZoneIndex(w.avgHr, hrBounds.restingHr, hrBounds.maxHr) >= 2),
  );
  const weeklyKm28 =
    validRuns
      .filter((w) => w.date >= now - 28 * DAY_MS)
      .reduce((s, w) => s + w.distanceKm, 0) / 4;

  let confidence: RacePredictionV2['confidence'] = 'rendah';
  let confidenceLabel: RacePredictionV2['confidenceLabel'] = 'Rendah';
  let confidenceReason =
    'Riwayat lari masih terbatas (< 3 sesi atau didominasi jarak pendek); tingkatkan konsistensi.';

  if (
    validRuns.length >= 4 &&
    hasQualityEffort &&
    (longestRecentKm >= Math.min(distanceKm * 0.75, 14) || weeklyKm28 >= 20)
  ) {
    confidence = 'tinggi';
    confidenceLabel = 'Tinggi';
    confidenceReason = `Kalibrasi kuat dari ${validRuns.length} sesi 56 hari terakhir (rata-rata ${weeklyKm28.toFixed(1).replace('.', ',')} km/mgg).`;
  } else if (validRuns.length >= 2 && (longestRecentKm >= 3 || weeklyKm28 >= 10)) {
    confidence = 'sedang';
    confidenceLabel = 'Sedang';
    confidenceReason = hasQualityEffort
      ? `Menggabungkan Top ${top3.length} performa terkini (${validRuns.length} sesi valid dalam 56 hari).`
      : 'Acuan didominasi lari santai (Z1–Z2); tambahkan sesi Tempo/Time Trial untuk presisi lebih tinggi.';
  }

  const optSpread = confidence === 'tinggi' ? 0.968 : confidence === 'sedang' ? 0.962 : 0.952;
  const consSpread = confidence === 'tinggi' ? 1.038 : confidence === 'sedang' ? 1.048 : 1.065;

  const optimisticSeconds = Math.max(60, Math.round(realisticSeconds * optSpread));
  const conservativeSeconds = Math.max(realisticSeconds + 1, Math.round(realisticSeconds * consSpread));

  const bestRecentPaceSecPerKm = Math.round(Math.min(...validRuns.map(workoutEffectivePaceSec)));
  const easyRuns = validRuns.filter(
    (w) => w.workoutType === 'easy' || w.workoutType === 'long_run',
  );
  const easyPool = easyRuns.length > 0 ? easyRuns : validRuns;
  const avgEasyPaceSecPerKm = Math.round(
    easyPool.reduce((s, w) => s + workoutEffectivePaceSec(w), 0) / easyPool.length,
  );

  const realisticPaceSecPerKm = Math.round(safeDivide(realisticSeconds, distanceKm, 360));

  const topEfforts: TopEffortSummary[] = top3.map((c) => ({
    date: c.workout.date,
    distanceKm: c.workout.distanceKm,
    durationSec: c.workout.durationSec,
    paceSecPerKm: Math.round(c.paceSecPerKm),
    avgHr: c.workout.avgHr,
    hrZoneNum: c.hrZoneNum,
    recencyWeight: Math.round(c.recencyWeight * 1000) / 1000,
    projectedRaceSec: Math.round(c.projectedBaseSec * (1 + endurancePen) * weatherFactor),
    vdotScore: Math.round(c.vdotScore * 10) / 10,
  }));

  const speedProof =
    targetPaceSecPerKm != null
      ? evaluateSpeedProof28d(input.workouts, targetPaceSecPerKm, now)
      : null;

  let targetSuccessProbabilityPct: number | null = null;
  let readinessLevel: TargetReadinessLevelV2 = 'realistic';
  let fasterThanRealisticPct: number | null = null;
  const reasons: string[] = [];

  if (targetSeconds != null && targetPaceSecPerKm != null) {
    fasterThanRealisticPct = ((realisticSeconds - targetSeconds) / realisticSeconds) * 100;

    // 1. Skor selisih waktu target vs prediksi realistis
    let gapScore: number;
    if (targetSeconds >= conservativeSeconds) {
      gapScore = 95;
    } else if (targetSeconds >= realisticSeconds) {
      const span = Math.max(1, conservativeSeconds - realisticSeconds);
      gapScore = 78 + ((targetSeconds - realisticSeconds) / span) * 15;
    } else if (fasterThanRealisticPct <= 3) {
      gapScore = 76 - (fasterThanRealisticPct / 3) * 14; // 62–76
    } else if (fasterThanRealisticPct <= 8) {
      gapScore = 62 - ((fasterThanRealisticPct - 3) / 5) * 16; // 46–62
    } else if (fasterThanRealisticPct <= 15) {
      gapScore = 42 - ((fasterThanRealisticPct - 8) / 7) * 20; // 22–42
    } else {
      gapScore = Math.max(3, 14 - (fasterThanRealisticPct - 15) * 0.6); // < 14
    }

    // 2. Speed Proof Check (28 hari)
    let speedAdjustment = 0;
    if (speedProof) {
      if (speedProof.passed) {
        speedAdjustment = fasterThanRealisticPct > 0 ? 8 : 4;
      } else {
        if (fasterThanRealisticPct > 12.5) {
          speedAdjustment = -14;
        } else if (fasterThanRealisticPct > 8) {
          speedAdjustment = -12;
        } else if (fasterThanRealisticPct > 3) {
          speedAdjustment = -10;
        } else if (fasterThanRealisticPct > 0) {
          speedAdjustment = -8;
        } else {
          speedAdjustment = -4;
        }
        reasons.push(speedProof.evidenceSummary);
      }
    }

    // 3. Status Beban Latihan (EWMA ACWR)
    let acwrAdjustment = 0;
    if (ewmaAcwr != null) {
      if (ewmaAcwr >= ACWR_SWEET_SPOT_MIN && ewmaAcwr <= ACWR_SWEET_SPOT_MAX) {
        acwrAdjustment = 5;
      } else if (ewmaAcwr < ACWR_SWEET_SPOT_MIN) {
        acwrAdjustment = -6;
        reasons.push(
          `Beban latihan (EWMA ACWR ${ewmaAcwr.toFixed(2).replace('.', ',')}) masih di bawah zona optimal (< 0,80).`,
        );
      } else if (ewmaAcwr <= 1.5) {
        acwrAdjustment = -10;
        reasons.push(
          `EWMA ACWR ${ewmaAcwr.toFixed(2).replace('.', ',')} (> 1,30) menunjukkan kelelahan akumulatif.`,
        );
      } else {
        acwrAdjustment = -20;
        reasons.push(
          `EWMA ACWR ${ewmaAcwr.toFixed(2).replace('.', ',')} (> 1,50) berada di zona risiko kelelahan tinggi.`,
        );
      }
    }

    let rawProb = Math.round(gapScore + speedAdjustment + acwrAdjustment);

    // Guard keras: target > 15% lebih cepat dari realistis, atau > 12,5% lebih cepat tanpa bukti kecepatan -> unrealistic_danger (< 15%)
    const lacksEvidenceDanger =
      fasterThanRealisticPct > 15 ||
      (fasterThanRealisticPct > 12.5 && speedProof != null && !speedProof.passed);

    if (lacksEvidenceDanger) {
      readinessLevel = 'unrealistic_danger';
      rawProb = Math.min(rawProb, 13);
      reasons.unshift(
        `Target ${formatDurationClockV2(targetSeconds)} (${targetPaceLabel}) ${fasterThanRealisticPct.toFixed(0)}% lebih cepat daripada prediksi realistis riwayat (${formatDurationClockV2(realisticSeconds)} · ${fmtPace(realisticPaceSecPerKm)} /km).`,
      );
    } else if (fasterThanRealisticPct > 8) {
      readinessLevel = 'high_risk';
      reasons.unshift(
        `Target ${fasterThanRealisticPct.toFixed(1).replace('.', ',')}% lebih cepat dari proyeksi realistis (${formatDurationClockV2(realisticSeconds)}).`,
      );
    } else if (fasterThanRealisticPct > 4.5) {
      readinessLevel = 'stretch';
      reasons.unshift(
        `Target menantang (${fasterThanRealisticPct.toFixed(1).replace('.', ',')}% lebih cepat dari proyeksi realistis ${formatDurationClockV2(realisticSeconds)}).`,
      );
    } else {
      readinessLevel = 'realistic';
      reasons.unshift(
        `Target selaras dengan proyeksi realistis (${formatDurationClockV2(realisticSeconds)}) dan riwayat ${validRuns.length} sesi 56 hari terakhir.`,
      );
    }

    targetSuccessProbabilityPct = clamp(rawProb, 2, 98);
  }

  const optimisticFormatted = formatDurationClockV2(optimisticSeconds);
  const realisticFormatted = formatDurationClockV2(realisticSeconds);
  const conservativeFormatted = formatDurationClockV2(conservativeSeconds);
  const bestRecentPaceLabel = `${fmtPace(bestRecentPaceSecPerKm)} /km`;
  const avgEasyPaceLabel = `${fmtPace(avgEasyPaceSecPerKm)} /km`;
  const realisticPaceLabel = `${fmtPace(realisticPaceSecPerKm)} /km`;

  let headline = 'Selaras dengan Riwayat Latihan';
  let detailMessage = `Prediksi realistis V2 untuk ${distanceLabel} adalah ${realisticFormatted} (${realisticPaceLabel}), rentang ${optimisticFormatted}–${conservativeFormatted}.`;

  if (readinessLevel === 'unrealistic_danger' && targetPaceLabel) {
    headline = 'Belum Mampu Berdasarkan Riwayat Harian';
    detailMessage = `Target membutuhkan pace ${targetPaceLabel}, sedangkan prediksi realistis dari Top ${top3.length} performa 56 hari terakhir berada di ${realisticFormatted} (${realisticPaceLabel}) dan pace tercepatmu ${bestRecentPaceLabel}. Risiko bonking dan cedera sangat tinggi.`;
  } else if (readinessLevel === 'high_risk' && targetPaceLabel) {
    headline = 'Target Terlalu Agresif & Berisiko';
    detailMessage = `Target ${targetPaceLabel} berjarak cukup jauh di atas proyeksi realistis ${realisticFormatted} (${realisticPaceLabel}). Risiko kehabisan tenaga sebelum garis finis tinggi.`;
  } else if (readinessLevel === 'stretch' && targetPaceLabel) {
    headline = 'Target Menantang (Stretch Goal)';
    detailMessage = `Target ${targetPaceLabel} membutuhkan eksekusi pace disiplin dan pemulihan prima (proyeksi realistis ${realisticFormatted}).`;
  }

  const historyWarning =
    validRuns.length < 3
      ? `Data riwayat masih minim (${validRuns.length} dari minimal 3 sesi lari ≥ 1,5 km dalam 56 hari terakhir).`
      : null;

  return {
    distanceKm,
    distanceLabel,
    validSessionCount: validRuns.length,
    hasEnoughHistory: validRuns.length >= 3,
    riegelExponent,
    riegelReason,
    weatherCondition,
    optimisticSeconds,
    realisticSeconds,
    conservativeSeconds,
    optimisticFormatted,
    realisticFormatted,
    conservativeFormatted,
    realisticPaceSecPerKm,
    realisticPaceLabel,
    bestRecentPaceSecPerKm,
    bestRecentPaceLabel,
    avgEasyPaceSecPerKm,
    avgEasyPaceLabel,
    topEfforts,
    confidence,
    confidenceLabel,
    confidenceReason,
    targetSeconds,
    targetPaceSecPerKm,
    targetPaceLabel,
    targetSuccessProbabilityPct,
    readinessLevel,
    speedProof,
    ewmaAcwr,
    acwrInOptimalZone,
    fasterThanRealisticPct,
    reasons,
    headline,
    detailMessage,
    historyWarning,
  };
}

/** Prediksi ringkas untuk jarak standar 5K, 10K, HM, & FM sekaligus. */
export function predictStandardDistancesV2(
  workouts: ReadonlyArray<Workout>,
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'sex' | 'hrMethod'> | null,
  workloadV2?: WorkloadMetricsV2 | null,
  now = Date.now(),
  weatherCondition: WeatherConditionV2 = 'cool',
): Record<'5K' | '10K' | '21.1K' | '42.2K', RacePredictionV2> {
  const wl = workloadV2 ?? calcWorkloadMetricsV2(workouts, profile, now);
  const distances: StandardRaceDistance[] = ['5K', '10K', '21.1K', '42.2K'];
  const out = {} as Record<StandardRaceDistance, RacePredictionV2>;
  for (const dist of distances) {
    out[dist] = predictRacePerformanceV2({
      distanceKm: RACE_KM[dist],
      distanceLabel: dist,
      workouts,
      profile,
      workloadV2: wl,
      weatherCondition,
      now,
    });
  }
  return out;
}

function isValidSleepCondition(v: unknown): v is SleepCondition {
  return v === 'cukup' || v === 'kurang' || v === 'pendek';
}

export function loadDailySleepCondition(dateIso: IsoDate): SleepCondition | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(DAILY_SLEEP_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const val = parsed[dateIso];
    return isValidSleepCondition(val) ? val : null;
  } catch {
    return null;
  }
}

export function saveDailySleepCondition(dateIso: IsoDate, condition: SleepCondition): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    let map: Record<string, SleepCondition> = {};
    const raw = window.localStorage.getItem(DAILY_SLEEP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (isValidSleepCondition(v)) map[k] = v;
        }
      }
    }
    map[dateIso] = condition;
    // Simpan maksimal 45 entri terakhir agar ringan
    const sortedKeys = Object.keys(map).sort().slice(-45);
    const trimmed: Record<string, SleepCondition> = {};
    for (const k of sortedKeys) trimmed[k] = map[k];
    window.localStorage.setItem(DAILY_SLEEP_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Abaikan jika penyimpanan lokal tidak tersedia
  }
}

export function isSessionQualityOrHard(
  session: Pick<PlanSession, 'kind' | 'zone' | 'name'> | null | undefined,
): boolean {
  if (!session) return false;
  return (
    session.kind === 'speed' ||
    session.zone === 'interval' ||
    session.zone === 'test' ||
    /tempo|interval|vo2|speed|fartlek|threshold|kualitas/i.test(session.name)
  );
}

/**
 * Kalkulator Kesiapan Harian & Adaptasi Tidur (V2):
 * Menggabungkan Kondisi Tidur + EWMA ACWR + Jam sejak sesi berat terakhir.
 * Jika tidur < 5 jam ('pendek') atau EWMA ACWR > 1.35 pada hari jadwal Speed/Tempo/Interval,
 * mengeluarkan rekomendasi downgrade ke Recovery / Easy Run Z1–Z2 (20–30 mnt) atau Istirahat.
 */
export function calcDailyReadinessV2(input: {
  dateIso?: IsoDate;
  sleepCondition: SleepCondition | null;
  workloadV2?: WorkloadMetricsV2 | null;
  workouts: ReadonlyArray<Workout>;
  todaySession?: Pick<PlanSession, 'kind' | 'zone' | 'name' | 'status' | 'date'> | null;
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'> | null;
  now?: number;
}): DailyReadinessV2 {
  const now = input.now ?? Date.now();
  const dateIso = input.dateIso ?? isoFromLocal(now);
  const workload =
    input.workloadV2 ?? calcWorkloadMetricsV2(input.workouts, input.profile, now);
  const hrBounds = resolveHrBounds(input.profile, input.workouts);

  const effectiveSleep: SleepCondition = input.sleepCondition ?? 'cukup';
  const sleepOption =
    SLEEP_CONDITION_OPTIONS.find((o) => o.id === effectiveSleep) ?? SLEEP_CONDITION_OPTIONS[0];
  const sleepScore = input.sleepCondition ? sleepOption.sleepScore : 84;

  const ewmaAcwr = workload.ewmaAcwr;
  let acwrScore = 82;
  if (ewmaAcwr != null) {
    if (ewmaAcwr >= ACWR_SWEET_SPOT_MIN && ewmaAcwr <= 1.25) acwrScore = 95;
    else if (ewmaAcwr > 1.25 && ewmaAcwr <= 1.35) acwrScore = 72;
    else if (ewmaAcwr > 1.35) acwrScore = clamp(Math.round(92 - (ewmaAcwr - 1.2) * 115), 20, 68);
    else acwrScore = 78;
  }

  // Hitung jam sejak sesi berat terakhir (interval, tempo, race, long_run, RPE >= 7, atau Z4–Z5)
  const hardSessions = input.workouts
    .filter((w) => {
      if (w.workoutType === 'walk' || !Number.isFinite(w.date) || w.date > now) return false;
      const isHardType =
        w.workoutType === 'interval' ||
        w.workoutType === 'tempo' ||
        w.workoutType === 'race' ||
        w.workoutType === 'long_run';
      const isHardRpe = w.rpe != null && w.rpe >= 7;
      const isHardHr =
        w.avgHr != null && classifyHrZoneIndex(w.avgHr, hrBounds.restingHr, hrBounds.maxHr) >= 3;
      return isHardType || isHardRpe || isHardHr || w.durationSec >= 55 * 60;
    })
    .sort((a, b) => b.date - a.date);

  const hoursSinceLastHard =
    hardSessions.length > 0
      ? Math.max(0, Math.round((now - hardSessions[0].date) / 3_600_000))
      : null;

  let recoveryTimeScore = 95;
  if (hoursSinceLastHard != null) {
    if (hoursSinceLastHard < 24) recoveryTimeScore = 48;
    else if (hoursSinceLastHard < 48) recoveryTimeScore = 76;
    else recoveryTimeScore = 95;
  }

  let readinessScorePct = clamp(
    Math.round(sleepScore * 0.45 + acwrScore * 0.35 + recoveryTimeScore * 0.2),
    5,
    100,
  );
  if (input.sleepCondition === 'pendek') {
    readinessScorePct = Math.min(readinessScorePct, 58);
  }
  if (ewmaAcwr != null && ewmaAcwr > 1.35) {
    readinessScorePct = Math.min(readinessScorePct, 62);
  }

  const todaySession = input.todaySession ?? null;
  const isTodayQuality =
    todaySession != null &&
    todaySession.status !== 'completed' &&
    isSessionQualityOrHard(todaySession);

  const downgradeReasons: string[] = [];
  if (input.sleepCondition === 'pendek') {
    downgradeReasons.push('Kondisi tidur pendek (< 5 jam / habis shift)');
  }
  if (ewmaAcwr != null && ewmaAcwr > 1.35) {
    downgradeReasons.push(
      `EWMA ACWR ${ewmaAcwr.toFixed(2).replace('.', ',')} (> 1,35, beban berlebih)`,
    );
  }

  const shouldDowngrade = isTodayQuality && downgradeReasons.length > 0;
  const downgradeTitle = shouldDowngrade ? 'Saran Penyesuaian Intensitas Hari Ini' : null;
  const downgradeMessage = shouldDowngrade
    ? 'Turunkan intensitas hari ini ke Recovery / Easy Run Z1–Z2 (20–30 mnt) atau Istirahat'
    : null;

  let readinessLabel: DailyReadinessV2['readinessLabel'] = 'Prima';
  let readinessTone: DailyReadinessV2['readinessTone'] = 'good';
  if (readinessScorePct < 60 || shouldDowngrade) {
    readinessLabel = 'Perlu Ringankan';
    readinessTone = 'bad';
  } else if (readinessScorePct < 78) {
    readinessLabel = 'Cukup Siap';
    readinessTone = 'warn';
  }

  return {
    dateIso,
    sleepCondition: input.sleepCondition,
    effectiveSleepCondition: effectiveSleep,
    sleepScore,
    acwrScore,
    recoveryTimeScore,
    ewmaAcwr,
    hoursSinceLastHard,
    readinessScorePct,
    readinessLabel,
    readinessTone,
    shouldDowngrade,
    downgradeTitle,
    downgradeMessage,
    downgradeReasons,
    recommendedEasyMinutes: 25,
    recommendedEasyKm: 3.5,
  };
}

/** Helper rentang HR Z1–Z2 (untuk adaptasi downgrade jadwal). */
export function resolveRecoveryZ1Z2HrRange(
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'>,
  workouts: ReadonlyArray<Workout>,
): [number, number] | null {
  const maxHr = resolveMaxHr(profile, [...workouts]) ?? (profile.age > 0 ? tanakaMaxHr(profile.age) : null);
  const restHr = zoneRestingHr(profile);
  const z1 = calcHrZonePresetRange(1, maxHr, restHr);
  const z2 = calcHrZonePresetRange(2, maxHr, restHr);
  if (!z1 || !z2) return null;
  return [z1.min, z2.max];
}
