// Konstanta, tipe data, dan helper zona HR dasar untuk Mesin Analitik Fisiologis V2.
import type {
  CanonicalSleepStatus,
  HrMethod,
  IsoDate,
  RaceDistance,
  Sex,
  SleepCondition,
  UserProfile,
  Workout,
} from '../types.ts';
import type { PREDICTION_RIEGEL_EXPONENT } from '../thresholds.ts';
import { DEFAULT_MAX_HR, DEFAULT_RESTING_HR } from '../thresholds.ts';
import { tanakaMaxHr } from '../core/hrBounds.ts';
import { buildHrZoneTable, detectPeakHr } from '../core/hrZones.ts';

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

export interface EwmaAcwrZoneClassification {
  zone: EwmaAcwrZone;
  status: WorkloadMetricsV2['status'];
  zoneLabel: string;
}

export interface EwmaSimPoint {
  dayIndex: number;
  dailyTrimp: number;
  ewmaAcute: number;
  ewmaChronic: number;
  ewmaAcwr: number | null;
  zone: EwmaAcwrZone;
  zoneLabel: string;
}

export interface EwmaAcwr7DayProjection {
  startAcwr: number;
  projectedEndAcwr: number;
  projectedTargetAcwr?: number;
  targetOffset?: number;
  peakAcwr: number;
  nearTermPeakAcwr?: number;
  endZone: EwmaAcwrZone;
  endZoneLabel: string;
  points: Array<EwmaSimPoint & { dateIso: IsoDate }>;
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
  riegelExponent: typeof PREDICTION_RIEGEL_EXPONENT;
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

export type { SleepCondition };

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
    shortLabel: '<5 jam',
    label: 'Pendek (<5 jam)',
    detail: 'Kelelahan saraf & risiko cedera naik',
    sleepScore: 34,
  },
] as const;

export interface DailyReadinessV2 {
  dateIso: IsoDate;
  sleepCondition: SleepCondition | null;
  effectiveSleepCondition: SleepCondition | 'unknown';
  sleepStatus?: CanonicalSleepStatus;
  sleepScore: number | null;
  acwrScore: number;
  recoveryTimeScore: number;
  ewmaAcwr: number | null;
  hoursSinceLastHard: number | null;
  readinessScorePct: number;
  readinessLabel: 'Prima' | 'Cukup Siap' | 'Perlu Ringankan' | 'Hari Istirahat';
  readinessTone: 'good' | 'warn' | 'bad';
  shouldDowngrade: boolean;
  downgradeTitle: string | null;
  downgradeMessage: string | null;
  downgradeReasons: string[];
  recommendedEasyMinutes: number;
  recommendedEasyKm: number;
}

export function clampV2(val: number, min: number, max: number): number {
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

export function resolveHrBoundsV2(
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod' | 'sex'> | null | undefined,
  workouts: ReadonlyArray<Workout>,
): { maxHr: number; restingHr: number; hrMethod: HrMethod; sex?: Sex } {
  const hrMethod: HrMethod = profile?.hrMethod === 'hrmax' ? 'hrmax' : 'hrr';
  const sex: Sex | undefined = profile?.sex === 'female' || profile?.sex === 'male' ? profile.sex : undefined;
  const maxFromProfile =
    profile?.maxHr && Number.isFinite(profile.maxHr) && profile.maxHr > 0
      ? profile.maxHr
      : null;
  const maxFromWorkouts = maxFromProfile ?? detectPeakHr(workouts);
  const maxHr =
    maxFromWorkouts ??
    (profile?.age && profile.age > 0 ? tanakaMaxHr(profile.age) : DEFAULT_MAX_HR);
  if (hrMethod === 'hrmax') {
    return sex ? { maxHr, restingHr: 0, hrMethod, sex } : { maxHr, restingHr: 0, hrMethod };
  }
  const rawRest =
    profile?.restingHr && Number.isFinite(profile.restingHr) && profile.restingHr > 0
      ? profile.restingHr
      : DEFAULT_RESTING_HR;
  const restingHr = rawRest < maxHr ? rawRest : Math.max(40, maxHr - 45);
  return sex ? { maxHr, restingHr, hrMethod, sex } : { maxHr, restingHr, hrMethod };
}

/**
 * Klasifikasikan HR (bpm) ke indeks zona 0..4 (Z1..Z5) menggunakan batas integer yang
 * 100% identik dengan `buildHrZoneTable` (sumber tunggal untuk UI dan engine analitik).
 */
export function classifyHrZoneIndex(
  hr: number,
  restingHr: number,
  maxHr: number,
  hrMethod: HrMethod = 'hrr',
): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(hr) || hr <= 0 || !Number.isFinite(maxHr) || maxHr <= 0) return 1;
  const table = buildHrZoneTable(maxHr, restingHr, hrMethod);
  if (table.length === 5) {
    const hrRounded = Math.round(hr);
    for (let i = 4; i >= 0; i--) {
      if (hrRounded >= table[i].min) return i as 0 | 1 | 2 | 3 | 4;
    }
    return 0;
  }
  const useHrr = hrMethod !== 'hrmax' && restingHr > 0 && maxHr > restingHr;
  const frac = useHrr ? (hr - restingHr) / (maxHr - restingHr) : hr / maxHr;
  if (frac < 0.6) return 0; // Z1
  if (frac < 0.7) return 1; // Z2
  if (frac < 0.8) return 2; // Z3
  if (frac < 0.9) return 3; // Z4
  return 4; // Z5
}
