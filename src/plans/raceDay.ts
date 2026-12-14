// Utilitas murni untuk Mode Hari H Lomba (Race Day Mode).
// Mendeteksi fase Pra/Pasca-Lomba berdasarkan tanggal target profil (UTC) vs tanggal lokal perangkat,
// menyusun strategi pacing Negative Split 3 fase, dan mengevaluasi hasil/split lomba.
import type { RaceDistance, UserProfile, Workout } from '../analytics/types.ts';
import {
  calcWorkloadMetricsV2,
  predictRacePerformanceV2,
  type SpeedProofResult,
  type WorkloadMetricsV2,
} from '../analytics/engineV2.ts';
import { distanceToKm } from '../analytics/predictor.ts';
import { DAY_MS, safeDivide, tanakaMaxHr } from '../analytics/workload.ts';
import { calcHrZonePresetRange, resolveMaxHr, zoneRestingHr } from './hrZones.ts';
import { fmtPace } from './pace.ts';
import { isoFromLocal, isoFromRaceTs } from './scheduleDates.ts';

export type RaceDayPhase = 'pre' | 'post';

/** Jarak minimal sesi lari pada hari H agar dianggap menyelesaikan lomba target (85%). */
export const RACE_DISTANCE_MATCH_RATIO = 0.85;

/** Prefix kunci localStorage untuk checklist interaktif per tanggal lomba. */
export const RACE_DAY_CHECKLIST_PREFIX = 'laju.raceday.checklist.';

/** Tip singkat utama pada kartu Strategi Pacing. */
export const RACE_DAY_GOLDEN_RULE =
  'Aturan Emas: Jika 1 km pertama terasa terlalu santai, berarti pace kamu sudah tepat.';

export interface PacingPhase {
  id: 'start' | 'cruise' | 'push';
  rangeLabel: string;
  title: string;
  label: string;
  startKm: number;
  endKm: number;
  deltaSecPerKm: number;
  paceSecPerKm: number;
  paceLabel: string;
  description: string;
  tone: 'sky' | 'lime' | 'amber';
}

export interface NegativeSplitPlan {
  targetDistance: RaceDistance | string;
  targetDistanceKm: number;
  targetTimeSec: number;
  targetPaceSecPerKm: number;
  targetPaceLabel: string;
  goldenRule: string;
  phases: [PacingPhase, PacingPhase, PacingPhase];
}

export interface RaceSplitComparison {
  km: number;
  label: string;
  actualPaceSec: number;
  actualPaceLabel: string;
  targetPaceSec: number;
  targetPaceLabel: string;
  deltaSec: number;
  statusLabel: string;
  onTarget: boolean;
}

export interface RaceSplitEvaluation {
  splits: RaceSplitComparison[];
  firstHalfPaceSec: number | null;
  secondHalfPaceSec: number | null;
  isNegativeSplit: boolean;
  splitSummaryLabel: string;
}

export interface RaceHrTarget {
  zoneLabel: 'Z4–Z5';
  minBpm: number;
  maxBpm: number;
  rangeLabel: string;
  methodLabel: '% HRR' | '% HRmaks';
}

export interface RaceDayState {
  phase: RaceDayPhase;
  isPreview: boolean;
  raceDateIso: string;
  todayIso: string;
  targetDistance: RaceDistance;
  targetDistanceKm: number;
  targetTimeSec: number;
  plan: NegativeSplitPlan;
  raceWorkout: Workout | null;
  diffFromTargetSec: number | null;
  isPersonalBest: boolean;
  splitEvaluation: RaceSplitEvaluation | null;
}

export interface RaceDayOptions {
  now?: number;
  todayIso?: string;
  previewPhase?: RaceDayPhase | null;
}

const fmtKmMark = (n: number): string => {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
};

/** Format detik menjadi HH:MM:SS (selalu dua digit jam) untuk banner target & hasil lomba. */
export function formatClockHms(totalSec: number): string {
  const safe = Number.isFinite(totalSec) ? Math.max(0, Math.round(totalSec)) : 0;
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Format selisih waktu aktual terhadap target (negatif = lebih cepat dari target). */
export function formatTargetDiff(diffSec: number): string {
  const rounded = Math.round(diffSec);
  if (rounded === 0) return 'Tepat sesuai target';
  const sign = rounded < 0 ? '-' : '+';
  const abs = Math.abs(rounded);
  if (abs < 60) return `${sign}${abs} dtk dari target`;
  const min = Math.floor(abs / 60);
  const sec = abs % 60;
  if (min < 60) {
    return sec === 0
      ? `${sign}${min} mnt dari target`
      : `${sign}${min} mnt ${sec} dtk dari target`;
  }
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${sign}${hr} jam ${remMin} mnt dari target`;
}

function computePhaseBounds(
  distance: RaceDistance | string,
  km: number,
): Array<{ rangeLabel: string; startKm: number; endKm: number }> {
  const upper = typeof distance === 'string' ? distance.trim().toUpperCase() : '';
  if (upper === '5K') {
    return [
      { rangeLabel: 'KM 1 – 2', startKm: 0, endKm: 2 },
      { rangeLabel: 'KM 3 – 4', startKm: 2, endKm: 4 },
      { rangeLabel: 'KM 5', startKm: 4, endKm: km },
    ];
  }
  if (upper === '10K') {
    return [
      { rangeLabel: 'KM 1 – 3', startKm: 0, endKm: 3 },
      { rangeLabel: 'KM 4 – 8', startKm: 3, endKm: 8 },
      { rangeLabel: 'KM 9 – 10', startKm: 8, endKm: km },
    ];
  }
  if (upper === '21.1K') {
    return [
      { rangeLabel: 'KM 1 – 6', startKm: 0, endKm: 6 },
      { rangeLabel: 'KM 7 – 16', startKm: 6, endKm: 16 },
      { rangeLabel: 'KM 17 – 21,1', startKm: 16, endKm: km },
    ];
  }
  if (upper === '42.2K') {
    return [
      { rangeLabel: 'KM 1 – 12', startKm: 0, endKm: 12 },
      { rangeLabel: 'KM 13 – 33', startKm: 12, endKm: 33 },
      { rangeLabel: 'KM 34 – 42,2', startKm: 33, endKm: km },
    ];
  }

  if (km < 3) {
    const b1 = Math.round(km * 0.28 * 10) / 10;
    const b2 = Math.round(km * 0.78 * 10) / 10;
    const endLabel = fmtKmMark(km);
    return [
      { rangeLabel: `0 – ${fmtKmMark(b1)} km`, startKm: 0, endKm: b1 },
      { rangeLabel: `${fmtKmMark(b1)} – ${fmtKmMark(b2)} km`, startKm: b1, endKm: b2 },
      { rangeLabel: `${fmtKmMark(b2)} – ${endLabel} km`, startKm: b2, endKm: km },
    ];
  }

  const ceilKm = Math.ceil(km);
  const p1End = Math.max(1, Math.min(ceilKm - 2, Math.round(km * 0.28)));
  const p2Start = p1End + 1;
  const p2End = Math.max(p2Start, Math.min(ceilKm - 1, Math.round(km * 0.78)));
  const p3Start = p2End + 1;
  const endLabel = fmtKmMark(km);

  return [
    {
      rangeLabel: p1End === 1 ? 'KM 1' : `KM 1 – ${p1End}`,
      startKm: 0,
      endKm: p1End,
    },
    {
      rangeLabel: p2Start === p2End ? `KM ${p2Start}` : `KM ${p2Start} – ${p2End}`,
      startKm: p1End,
      endKm: p2End,
    },
    {
      rangeLabel: p3Start >= ceilKm ? `KM ${endLabel}` : `KM ${p3Start} – ${endLabel}`,
      startKm: p2End,
      endKm: km,
    },
  ];
}

/**
 * Susun strategi pacing Negative Split 3 fase dari jarak & target waktu finish:
 * - Fase 1 (25–30% awal): +5 s/d +6 dtk/km lebih santai (Kontrol Adrenalin)
 * - Fase 2 (~50% tengah): tepat di rata-rata target pace (Cruise Stabil)
 * - Fase 3 (20–25% akhir): -8 s/d -10 dtk/km lebih cepat (All-Out Push)
 */
export function buildNegativeSplitPlan(
  targetDistance: RaceDistance | string,
  targetTimeSec: number,
  customDistanceKm?: number,
): NegativeSplitPlan {
  const targetDistanceKm = distanceToKm(targetDistance, customDistanceKm);
  const safeTimeSec =
    Number.isFinite(targetTimeSec) && targetTimeSec > 0
      ? Math.round(targetTimeSec)
      : Math.round(targetDistanceKm * 360);
  const targetPaceSecPerKm = safeDivide(safeTimeSec, targetDistanceKm, 360);

  const slowDelta = targetDistanceKm <= 6 ? 5 : 6;
  const fastDelta = targetDistanceKm >= 21 ? -8 : -10;

  const startPace = Math.round(targetPaceSecPerKm + slowDelta);
  const cruisePace = Math.round(targetPaceSecPerKm);
  const pushPace = Math.max(150, Math.round(targetPaceSecPerKm + fastDelta));

  const [b1, b2, b3] = computePhaseBounds(targetDistance, targetDistanceKm);
  const finalKickCue =
    targetDistanceKm <= 6
      ? 'Keluarkan sisa tenaga di 800 m terakhir menuju garis finish.'
      : targetDistanceKm <= 12
        ? 'Naikkan cadence secara bertahap dan percepat di 2 km terakhir.'
        : 'Dorong ritme bertahap bila napas dan kaki masih terkontrol menuju finish.';

  const phases: [PacingPhase, PacingPhase, PacingPhase] = [
    {
      id: 'start',
      rangeLabel: b1.rangeLabel,
      title: 'Kontrol Adrenalin',
      label: `${b1.rangeLabel} · Kontrol Adrenalin`,
      startKm: b1.startKm,
      endKm: b1.endKm,
      deltaSecPerKm: slowDelta,
      paceSecPerKm: startPace,
      paceLabel: `${fmtPace(startPace)} /km`,
      description: 'Tahan diri di kerumunan start, jaga napas ritmis agar energi tidak habis di awal.',
      tone: 'sky',
    },
    {
      id: 'cruise',
      rangeLabel: b2.rangeLabel,
      title: 'Cruise Stabil',
      label: `${b2.rangeLabel} · Cruise Stabil`,
      startKm: b2.startKm,
      endKm: b2.endKm,
      deltaSecPerKm: 0,
      paceSecPerKm: cruisePace,
      paceLabel: `${fmtPace(cruisePace)} /km`,
      description:
        targetDistanceKm >= 10
          ? 'Kunci pace rata-rata, jaga postur tegak, dan ambil air singkat di water station.'
          : 'Masuk ke ritme target, jaga ayunan lengan rileks dan postur tetap tegak.',
      tone: 'lime',
    },
    {
      id: 'push',
      rangeLabel: b3.rangeLabel,
      title: 'All-Out Push',
      label: `${b3.rangeLabel} · All-Out Push`,
      startKm: b3.startKm,
      endKm: b3.endKm,
      deltaSecPerKm: pushPace - cruisePace,
      paceSecPerKm: pushPace,
      paceLabel: `${fmtPace(pushPace)} /km`,
      description: finalKickCue,
      tone: 'amber',
    },
  ];

  return {
    targetDistance,
    targetDistanceKm,
    targetTimeSec: safeTimeSec,
    targetPaceSecPerKm,
    targetPaceLabel: `${fmtPace(targetPaceSecPerKm)} /km`,
    goldenRule: RACE_DAY_GOLDEN_RULE,
    phases,
  };
}

export type RaceWeatherCondition = 'cool' | 'humid_hot';

export type TargetReadinessStatus =
  | 'realistic'
  | 'stretch'
  | 'high_risk'
  | 'unrealistic_danger';

export interface EvaluateTargetReadinessInput {
  distanceKm: number;
  targetSeconds: number;
  workouts: ReadonlyArray<Workout>;
  acwr?: number | null;
  weatherCondition?: RaceWeatherCondition;
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'sex' | 'hrMethod'> | null;
  workloadV2?: WorkloadMetricsV2 | null;
  now?: number;
}

export interface TargetReadinessResult {
  status: TargetReadinessStatus;
  hasEnoughHistory: boolean;
  validSessionCount: number;
  bestRecentPaceSecPerKm: number | null;
  avgEasyPaceSecPerKm: number | null;
  predictedRaceSeconds: number | null;
  predictedRaceFormatted: string | null;
  optimisticSeconds: number | null;
  optimisticFormatted: string | null;
  conservativeSeconds: number | null;
  conservativeFormatted: string | null;
  predictedPaceSecPerKm: number | null;
  predictedPaceLabel: string | null;
  targetPaceSecPerKm: number;
  targetPaceLabel: string;
  bestRecentPaceLabel: string | null;
  avgEasyPaceLabel: string | null;
  fasterPct: number | null;
  targetSuccessProbabilityPct: number | null;
  confidenceLabel: 'Rendah' | 'Sedang' | 'Tinggi';
  confidenceReason: string;
  riegelExponent: 1.05 | 1.06 | 1.07;
  riegelReason: string;
  speedProof: SpeedProofResult | null;
  reasons: string[];
  acwrRatio: number | null;
  acwrWarning: string | null;
  headline: string;
  detailMessage: string;
  historyWarning: string | null;
}

export interface RacePacingStrategyInput {
  distanceKm?: number;
  targetSeconds: number;
  maxHr?: number;
  restingHr?: number;
  weatherCondition?: RaceWeatherCondition;
  workouts?: ReadonlyArray<Workout>;
  acwr?: number | null;
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'sex' | 'hrMethod'> | null;
  workloadV2?: WorkloadMetricsV2 | null;
  now?: number;
}

export type TacticalPhaseId = 'hold_back' | 'lock_in' | 'push_through' | 'negative_kick';

export interface TacticalPacingPhase {
  id: TacticalPhaseId;
  phaseNumber: 1 | 2 | 3 | 4;
  rangeLabel: string;
  title: string;
  subtitle: string;
  startKm: number;
  endKm: number;
  deltaRuleSec: number;
  deltaRuleLabel: string;
  paceSecPerKm: number;
  paceLabel: string;
  hrZoneLabel: string;
  hrMinBpm: number;
  hrMaxBpm: number;
  hrRangeLabel: string;
  cadenceTarget: string;
  breathingPattern: string;
  focusCue: string;
  historyComparison: string | null;
  instructions: string[];
  tone: 'sky' | 'lime' | 'amber' | 'orange';
}

export interface KmSplitTarget {
  kmIndex: number;
  kmMark: number;
  segmentKm: number;
  label: string;
  phaseId: TacticalPhaseId;
  phaseShortLabel: string;
  targetPaceSecPerKm: number;
  targetPaceLabel: string;
  segmentSeconds: number;
  cumulativeSeconds: number;
  cumulativeLabel: string;
  isFinish: boolean;
}

export interface GarminWatchChecklistItem {
  id: string;
  title: string;
  valueLabel: string;
  detail: string;
}

export interface RacePacingStrategy {
  distanceKm: number;
  targetSeconds: number;
  targetClockLabel: string;
  avgPaceSecPerKm: number;
  avgPaceLabel: string;
  maxHr: number;
  restingHr: number;
  weatherCondition: RaceWeatherCondition;
  hrDriftOffsetBpm: number;
  weatherNote: string | null;
  acwrWarning: string | null;
  readiness: TargetReadinessResult | null;
  goldenRule: string;
  phases: [
    TacticalPacingPhase,
    TacticalPacingPhase,
    TacticalPacingPhase,
    TacticalPacingPhase,
  ];
  splits: KmSplitTarget[];
  garminSetupChecklist: GarminWatchChecklistItem[];
}

/**
 * Evaluasi kesiapan target waktu lomba berdasarkan mesin analitik V2
 * (56 hari terakhir dengan peluruhan waktu, Top 3 effort, eksponen Riegel dinamis, Speed Proof, & EWMA ACWR).
 */
export function evaluateTargetReadiness(
  input: EvaluateTargetReadinessInput,
): TargetReadinessResult {
  const distanceKm =
    Number.isFinite(input.distanceKm) && input.distanceKm > 0 ? input.distanceKm : 5;
  const targetSeconds =
    Number.isFinite(input.targetSeconds) && input.targetSeconds > 0
      ? Math.round(input.targetSeconds)
      : Math.round(distanceKm * 360);
  const now = input.now ?? Date.now();
  const weatherCondition: RaceWeatherCondition =
    input.weatherCondition === 'humid_hot' ? 'humid_hot' : 'cool';

  const baseWorkload =
    input.workloadV2 ?? calcWorkloadMetricsV2(input.workouts, input.profile, now);
  const effectiveWorkload: WorkloadMetricsV2 =
    input.acwr !== undefined
      ? {
          ...baseWorkload,
          ewmaAcwr:
            input.acwr != null && Number.isFinite(input.acwr) ? input.acwr : null,
        }
      : baseWorkload;

  const pred = predictRacePerformanceV2({
    distanceKm,
    targetSeconds,
    workouts: input.workouts,
    profile: input.profile,
    workloadV2: effectiveWorkload,
    weatherCondition,
    now,
  });

  const acwrRatio =
    input.acwr !== undefined
      ? input.acwr != null && Number.isFinite(input.acwr)
        ? input.acwr
        : null
      : pred.ewmaAcwr;

  const acwrWarning =
    acwrRatio != null && acwrRatio > 1.3
      ? `Beban latihan terkini tinggi (EWMA ACWR ${acwrRatio.toFixed(2).replace('.', ',')} > 1,30): terdeteksi kelelahan akumulatif. Mulai lebih konservatif dan prioritaskan penghematan energi.`
      : null;

  return {
    status: pred.readinessLevel,
    hasEnoughHistory: pred.hasEnoughHistory,
    validSessionCount: pred.validSessionCount,
    bestRecentPaceSecPerKm: pred.bestRecentPaceSecPerKm,
    avgEasyPaceSecPerKm: pred.avgEasyPaceSecPerKm,
    predictedRaceSeconds: pred.realisticSeconds,
    predictedRaceFormatted: pred.realisticFormatted,
    optimisticSeconds: pred.optimisticSeconds,
    optimisticFormatted: pred.optimisticFormatted,
    conservativeSeconds: pred.conservativeSeconds,
    conservativeFormatted: pred.conservativeFormatted,
    predictedPaceSecPerKm: pred.realisticPaceSecPerKm,
    predictedPaceLabel: pred.realisticPaceLabel,
    targetPaceSecPerKm: pred.targetPaceSecPerKm ?? Math.round(safeDivide(targetSeconds, distanceKm, 360)),
    targetPaceLabel:
      pred.targetPaceLabel ?? `${fmtPace(Math.round(safeDivide(targetSeconds, distanceKm, 360)))} /km`,
    bestRecentPaceLabel: pred.bestRecentPaceLabel,
    avgEasyPaceLabel: pred.avgEasyPaceLabel,
    fasterPct: pred.fasterThanRealisticPct,
    targetSuccessProbabilityPct: pred.targetSuccessProbabilityPct,
    confidenceLabel: pred.confidenceLabel,
    confidenceReason: pred.confidenceReason,
    riegelExponent: pred.riegelExponent,
    riegelReason: pred.riegelReason,
    speedProof: pred.speedProof,
    reasons: pred.reasons,
    acwrRatio,
    acwrWarning,
    headline: pred.headline,
    detailMessage: pred.detailMessage,
    historyWarning: pred.historyWarning,
  };
}

/** Format detik menjadi MM:SS untuk < 1 jam, atau H:MM:SS untuk >= 1 jam. */
export function formatSplitClock(totalSec: number): string {
  const safe = Number.isFinite(totalSec) ? Math.max(0, Math.round(totalSec)) : 0;
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function calcKarvonenHrBpm(pct: number, maxHr: number, restingHr: number): number {
  if (maxHr > restingHr && restingHr > 0) {
    return Math.round(restingHr + pct * (maxHr - restingHr));
  }
  return Math.round(pct * maxHr);
}

function formatKmRangeLabel(startKm: number, endKm: number): string {
  const startMark = Math.floor(startKm) + 1;
  if (endKm <= 1.05 && startKm === 0) return 'KM 1';
  if (Math.abs(endKm - startMark) < 0.05) return `KM ${fmtKmMark(endKm)}`;
  return `KM ${startMark}–${fmtKmMark(endKm)}`;
}

/**
 * Kalkulator strategi pacing taktis 4 fase (Conservative Start + Negative Split),
 * tabel split kumulatif per kilometer (akurat hingga detik targetSeconds),
 * penyesuaian HR Karvonen cuaca tropis (+5 bpm cardiac drift), dan checklist Garmin.
 */
export function buildRacePacingStrategy(
  input: RacePacingStrategyInput,
): RacePacingStrategy {
  const distanceKm =
    Number.isFinite(input.distanceKm) && (input.distanceKm ?? 0) > 0
      ? Number(input.distanceKm)
      : 5;
  const targetSeconds =
    Number.isFinite(input.targetSeconds) && input.targetSeconds > 0
      ? Math.round(input.targetSeconds)
      : Math.round(distanceKm * 360);
  const maxHr =
    Number.isFinite(input.maxHr) && (input.maxHr ?? 0) > 0
      ? Math.round(Number(input.maxHr))
      : 195;
  const rawRest =
    Number.isFinite(input.restingHr) && (input.restingHr ?? 0) > 0
      ? Math.round(Number(input.restingHr))
      : 58;
  const restingHr = rawRest < maxHr ? rawRest : Math.max(40, maxHr - 40);
  const weatherCondition: RaceWeatherCondition =
    input.weatherCondition === 'humid_hot' ? 'humid_hot' : 'cool';
  const hrDriftOffsetBpm = weatherCondition === 'humid_hot' ? 5 : 0;

  const avgPaceSecPerKm = safeDivide(targetSeconds, distanceKm, 360);

  // Tentukan batas 4 fase taktis berdasarkan jarak lomba
  let p1End = 1;
  let p2End = 3;
  let p3End = 4;
  if (Math.abs(distanceKm - 5) <= 0.15) {
    p1End = 1;
    p2End = 3;
    p3End = 4;
  } else if (distanceKm < 4) {
    p1End = Math.max(0.5, Math.round(distanceKm * 0.2 * 10) / 10);
    p2End = Math.max(p1End + 0.5, Math.round(distanceKm * 0.6 * 10) / 10);
    p3End = Math.max(p2End + 0.4, Math.round(distanceKm * 0.8 * 10) / 10);
  } else {
    const ceilKm = Math.ceil(distanceKm);
    p1End = Math.max(1, Math.min(ceilKm - 3, Math.round(distanceKm * 0.2)));
    p2End = Math.max(p1End + 1, Math.min(ceilKm - 2, Math.round(distanceKm * 0.6)));
    p3End = Math.max(p2End + 1, Math.min(ceilKm - 1, Math.round(distanceKm * 0.8)));
  }
  const p4End = distanceKm;

  const phaseBounds: Array<{
    id: TacticalPhaseId;
    startKm: number;
    endKm: number;
    deltaRuleSec: number;
    shortLabel: string;
  }> = [
    { id: 'hold_back', startKm: 0, endKm: p1End, deltaRuleSec: 8, shortLabel: 'Hold Back' },
    { id: 'lock_in', startKm: p1End, endKm: p2End, deltaRuleSec: 0, shortLabel: 'Lock-In' },
    { id: 'push_through', startKm: p2End, endKm: p3End, deltaRuleSec: -4, shortLabel: 'Push' },
    { id: 'negative_kick', startKm: p3End, endKm: p4End, deltaRuleSec: -12, shortLabel: 'Kick' },
  ];

  // Pecah jarak menjadi segmen per kilometer (plus pecahan akhir bila non-integer)
  const rawSegments: Array<{
    kmIndex: number;
    kmMark: number;
    segmentKm: number;
    phaseIdx: 0 | 1 | 2 | 3;
  }> = [];

  if (distanceKm <= 1) {
    rawSegments.push({ kmIndex: 1, kmMark: distanceKm, segmentKm: distanceKm, phaseIdx: 0 });
  } else {
    const fullKms = Math.floor(distanceKm + 1e-6);
    for (let k = 1; k <= fullKms; k++) {
      const midKm = k - 0.5;
      const phaseIdx: 0 | 1 | 2 | 3 =
        midKm <= p1End ? 0 : midKm <= p2End ? 1 : midKm <= p3End ? 2 : 3;
      rawSegments.push({ kmIndex: k, kmMark: k, segmentKm: 1, phaseIdx });
    }
    const remKm = Number((distanceKm - fullKms).toFixed(3));
    if (remKm >= 0.05) {
      rawSegments.push({
        kmIndex: fullKms + 1,
        kmMark: Number(distanceKm.toFixed(1)),
        segmentKm: remKm,
        phaseIdx: 3,
      });
    }
  }

  // Hitung waktu segmen mentah memakai offset [+8, 0, -4, -12], lalu seimbangkan offset dasar
  // agar selisih relatif antar fase tetap utuh dan total kumulatif tepat sama dengan targetSeconds.
  const rawTotalSec = rawSegments.reduce((sum, seg) => {
    const delta = phaseBounds[seg.phaseIdx].deltaRuleSec;
    const rawPace = Math.max(120, avgPaceSecPerKm + delta);
    return sum + rawPace * seg.segmentKm;
  }, 0);

  const baselineBalancePerKm = (targetSeconds - rawTotalSec) / distanceKm;
  const exactSegSecs = rawSegments.map((seg) => {
    const delta = phaseBounds[seg.phaseIdx].deltaRuleSec;
    const balancedPace = Math.max(120, avgPaceSecPerKm + delta + baselineBalancePerKm);
    return balancedPace * seg.segmentKm;
  });

  // Pembulatan integer dengan metode largest-remainder agar jumlah total tepat = targetSeconds
  const floored = exactSegSecs.map((val) => Math.max(1, Math.floor(val)));
  let remaining = targetSeconds - floored.reduce((s, v) => s + v, 0);
  if (remaining > 0) {
    const order = exactSegSecs
      .map((val, idx) => ({ idx, frac: val - Math.floor(val) }))
      .sort((a, b) => b.frac - a.frac || a.idx - b.idx);
    for (let i = 0; i < remaining; i++) {
      floored[order[i % order.length].idx] += 1;
    }
  } else if (remaining < 0) {
    const order = exactSegSecs
      .map((val, idx) => ({ idx, frac: val - Math.floor(val) }))
      .sort((a, b) => a.frac - b.frac || b.idx - a.idx);
    for (let i = 0; i < Math.abs(remaining); i++) {
      const targetIdx = order[i % order.length].idx;
      if (floored[targetIdx] > 1) floored[targetIdx] -= 1;
    }
  }

  let runningCumulative = 0;
  const splits: KmSplitTarget[] = rawSegments.map((seg, idx) => {
    const segSec = floored[idx];
    runningCumulative += segSec;
    const segPace = Math.round(segSec / seg.segmentKm);
    const bound = phaseBounds[seg.phaseIdx];
    const isFinish = idx === rawSegments.length - 1;
    return {
      kmIndex: seg.kmIndex,
      kmMark: seg.kmMark,
      segmentKm: seg.segmentKm,
      label: `KM ${fmtKmMark(seg.kmMark)}`,
      phaseId: bound.id,
      phaseShortLabel: bound.shortLabel,
      targetPaceSecPerKm: segPace,
      targetPaceLabel: `${fmtPace(segPace)} /km`,
      segmentSeconds: segSec,
      cumulativeSeconds: runningCumulative,
      cumulativeLabel: formatSplitClock(runningCumulative),
      isFinish,
    };
  });

  // Hitung pace rata-rata aktual tiap fase dari segmen di fase tersebut
  const phasePaceFor = (idx: 0 | 1 | 2 | 3): number => {
    const matching = splits.filter((_, sIdx) => rawSegments[sIdx].phaseIdx === idx);
    if (matching.length === 0) {
      return Math.max(150, Math.round(avgPaceSecPerKm + phaseBounds[idx].deltaRuleSec));
    }
    const totalSegSec = matching.reduce((s, m) => s + m.segmentSeconds, 0);
    const totalSegKm = matching.reduce((s, m) => s + m.segmentKm, 0);
    return Math.round(totalSegSec / Math.max(0.05, totalSegKm));
  };

  // Hitung zona HR Karvonen (default maxHr 195, restingHr 58 -> 154-165, 165-174, 174-181, 181-192)
  const hrRanges: Array<{ min: number; max: number; zoneLabel: string }> = [
    {
      min: calcKarvonenHrBpm(0.7, maxHr, restingHr),
      max: Math.min(maxHr, calcKarvonenHrBpm(0.78, maxHr, restingHr) + hrDriftOffsetBpm),
      zoneLabel: 'Zona 3',
    },
    {
      min: calcKarvonenHrBpm(0.78, maxHr, restingHr),
      max: Math.min(maxHr, calcKarvonenHrBpm(0.85, maxHr, restingHr) + hrDriftOffsetBpm),
      zoneLabel: 'Zona 3 Atas–Z4 Bawah',
    },
    {
      min: calcKarvonenHrBpm(0.85, maxHr, restingHr),
      max: Math.min(maxHr, calcKarvonenHrBpm(0.9, maxHr, restingHr) + hrDriftOffsetBpm),
      zoneLabel: 'Zona 4',
    },
    {
      min: calcKarvonenHrBpm(0.9, maxHr, restingHr),
      max: Math.min(maxHr, calcKarvonenHrBpm(0.98, maxHr, restingHr) + hrDriftOffsetBpm),
      zoneLabel: 'Zona 4 Atas–Z5',
    },
  ];

  const p1Pace = phasePaceFor(0);
  const p2Pace = phasePaceFor(1);
  const p3Pace = phasePaceFor(2);
  const p4Pace = phasePaceFor(3);

  const readiness = input.workouts
    ? evaluateTargetReadiness({
        distanceKm,
        targetSeconds,
        workouts: input.workouts,
        acwr: input.acwr,
        weatherCondition,
        profile: input.profile,
        workloadV2: input.workloadV2,
        now: input.now,
      })
    : null;

  const acwrWarning =
    readiness?.acwrWarning ??
    (input.acwr != null && Number.isFinite(input.acwr) && input.acwr > 1.3
      ? `Beban latihan terkini tinggi (ACWR ${input.acwr.toFixed(2).replace('.', ',')} > 1,30): terdapat kelelahan akumulatif. Mulai lebih konservatif di KM 1 dan pantau ketat batas HR.`
      : null);

  const formatDeltaVs = (phasePace: number, refPace: number | null, refName: string) => {
    if (refPace == null) return null;
    const diff = Math.round(phasePace - refPace);
    if (diff === 0) return `Sama dengan ${refName} (${fmtPace(refPace)} /km)`;
    if (diff > 0) return `${diff} dtk/km lebih santai dari ${refName} (${fmtPace(refPace)} /km)`;
    return `${Math.abs(diff)} dtk/km lebih cepat dari ${refName} (${fmtPace(refPace)} /km)`;
  };

  const p1HistoryRef =
    readiness && readiness.bestRecentPaceSecPerKm != null && readiness.avgEasyPaceSecPerKm != null
      ? `${formatDeltaVs(p1Pace, readiness.avgEasyPaceSecPerKm, 'rata-rata harian')} · Terbaik riwayat: ${readiness.bestRecentPaceLabel}${
          p1Pace < readiness.bestRecentPaceSecPerKm
            ? ' (peringatan: bahkan KM 1 sudah lebih cepat dari pace terbaikmu!)'
            : ''
        }.`
      : null;
  const p2HistoryRef = readiness
    ? formatDeltaVs(p2Pace, readiness.bestRecentPaceSecPerKm, 'pace terbaik riwayat')
    : null;
  const p3HistoryRef = readiness
    ? formatDeltaVs(p3Pace, readiness.bestRecentPaceSecPerKm, 'pace terbaik riwayat')
    : null;
  const p4HistoryRef = readiness
    ? formatDeltaVs(p4Pace, readiness.bestRecentPaceSecPerKm, 'pace terbaik riwayat')
    : null;

  const phases: RacePacingStrategy['phases'] = [
    {
      id: 'hold_back',
      phaseNumber: 1,
      rangeLabel: formatKmRangeLabel(phaseBounds[0].startKm, phaseBounds[0].endKm),
      title: 'Kontrol Adrenalin',
      subtitle: 'Hold Back',
      startKm: phaseBounds[0].startKm,
      endKm: phaseBounds[0].endKm,
      deltaRuleSec: 8,
      deltaRuleLabel: '+8 dtk/km',
      paceSecPerKm: p1Pace,
      paceLabel: `${fmtPace(p1Pace)} /km`,
      hrZoneLabel: hrRanges[0].zoneLabel,
      hrMinBpm: hrRanges[0].min,
      hrMaxBpm: hrRanges[0].max,
      hrRangeLabel: `${hrRanges[0].min}–${hrRanges[0].max} bpm`,
      cadenceTarget: '158–162 spm',
      breathingPattern: '2:2',
      focusCue: 'Rem kecepatan di 400 m awal; biarkan pelari lain menyalip di kerumunan start.',
      historyComparison: p1HistoryRef,
      instructions: [
        'Tahan pace di 400 m pertama agar jantung tidak langsung melonjak ke Zona 4 terlalu dini.',
        'Gunakan pola napas ritmis 2:2 (2 langkah tarik, 2 langkah buang) dan jaga bahu tetap rileks.',
        'Pertahankan cadence ringan 158–162 spm dengan langkah pendek tanpa memaksakan panjang langkah.',
      ],
      tone: 'sky',
    },
    {
      id: 'lock_in',
      phaseNumber: 2,
      rangeLabel: formatKmRangeLabel(phaseBounds[1].startKm, phaseBounds[1].endKm),
      title: 'Ritme Jelajah',
      subtitle: 'Lock-In',
      startKm: phaseBounds[1].startKm,
      endKm: phaseBounds[1].endKm,
      deltaRuleSec: 0,
      deltaRuleLabel: 'Target Pace',
      paceSecPerKm: p2Pace,
      paceLabel: `${fmtPace(p2Pace)} /km`,
      hrZoneLabel: hrRanges[1].zoneLabel,
      hrMinBpm: hrRanges[1].min,
      hrMaxBpm: hrRanges[1].max,
      hrRangeLabel: `${hrRanges[1].min}–${hrRanges[1].max} bpm`,
      cadenceTarget: '160–164 spm',
      breathingPattern: '2:2 stabil',
      focusCue: 'Kunci ritme jelajah rata-rata; lewati water station dengan tegukan cepat tanpa berhenti total.',
      historyComparison: p2HistoryRef,
      instructions: [
        'Masuk ke target pace rata-rata lomba dan stabilkan irama napas 2:2 secara konsisten.',
        'Di water station, ambil gelas sambil tetap jogging pelan — minum 1–2 teguk atau siram ke tengkuk bila panas.',
        'Cek split Garmin pada patok km untuk memastikan selisih waktu masih sesuai target.',
      ],
      tone: 'lime',
    },
    {
      id: 'push_through',
      phaseNumber: 3,
      rangeLabel: formatKmRangeLabel(phaseBounds[2].startKm, phaseBounds[2].endKm),
      title: 'Titik Kritis Mental',
      subtitle: 'Push Through',
      startKm: phaseBounds[2].startKm,
      endKm: phaseBounds[2].endKm,
      deltaRuleSec: -4,
      deltaRuleLabel: '-4 dtk/km',
      paceSecPerKm: p3Pace,
      paceLabel: `${fmtPace(p3Pace)} /km`,
      hrZoneLabel: hrRanges[2].zoneLabel,
      hrMinBpm: hrRanges[2].min,
      hrMaxBpm: hrRanges[2].max,
      hrRangeLabel: `${hrRanges[2].min}–${hrRanges[2].max} bpm`,
      cadenceTarget: '162–166 spm',
      breathingPattern: '2:1 atau 2:2',
      focusCue: 'Fokus ayunan lengan lebih aktif dan jaga frekuensi langkah saat rasa lelah mulai menumpuk.',
      historyComparison: p3HistoryRef,
      instructions: [
        'Saat kaki terasa berat, arahkan fokus ke ayunan siku ke belakang untuk menjaga momentum pinggul.',
        'Naikkan frekuensi langkah sedikit demi sedikit agar pace tetap turun -4 dtk/km dari rata-rata.',
        'Pecah fokus per 200 m atau ke patok lampu/pohon berikutnya — jangan biarkan ritme kendur.',
      ],
      tone: 'amber',
    },
    {
      id: 'negative_kick',
      phaseNumber: 4,
      rangeLabel: formatKmRangeLabel(phaseBounds[3].startKm, phaseBounds[3].endKm),
      title: 'Akselerasi Finis',
      subtitle: 'Negative Split Kick',
      startKm: phaseBounds[3].startKm,
      endKm: phaseBounds[3].endKm,
      deltaRuleSec: -12,
      deltaRuleLabel: '-12 dtk/km',
      paceSecPerKm: p4Pace,
      paceLabel: `${fmtPace(p4Pace)} /km`,
      hrZoneLabel: hrRanges[3].zoneLabel,
      hrMinBpm: hrRanges[3].min,
      hrMaxBpm: hrRanges[3].max,
      hrRangeLabel: `${hrRanges[3].min}–${hrRanges[3].max} bpm`,
      cadenceTarget: '165–170 spm',
      breathingPattern: '2:1 bertenaga',
      focusCue: 'Dorong akselerasi bertahap, lalu all-out sprint terkontrol di 200 m terakhir menuju garis finis.',
      historyComparison: p4HistoryRef,
      instructions: [
        'Buka bukaan langkah sedikit lebih agresif di 800 m awal fase ini sembari menjaga postur condong ringan ke depan.',
        'Tingkatkan cadence ke 165–170 spm; gunakan pelari di depan sebagai penarik ritme.',
        'Begitu melihat gerbang finis (200 m terakhir), kerahkan seluruh sisa tenaga hingga melewati matras timing.',
      ],
      tone: 'orange',
    },
  ];

  const weatherNote =
    weatherCondition === 'humid_hot'
      ? 'Cuaca panas & lembap (≥28°C): batas atas toleransi HR digeser +5 bpm untuk mengkompensasi cardiac drift tropis. Prioritaskan siram tengkuk di water station dan jaga napas bila HR mendekati batas atas.'
      : null;

  const minWatchPace = fmtPace(Math.max(120, p4Pace - 5));
  const maxWatchPace = fmtPace(p1Pace + 5);

  const garminSetupChecklist: GarminWatchChecklistItem[] = [
    {
      id: 'garmin_autolap',
      title: 'Auto Lap 1.00 km',
      valueLabel: '1.00 km',
      detail: 'Aktifkan agar split per kilometer muncul otomatis dan bisa dicocokkan dengan tabel kumulatif.',
    },
    {
      id: 'garmin_pace_alert',
      title: 'Pace Alert Terkontrol',
      valueLabel: `${minWatchPace}–${maxWatchPace} /km`,
      detail: 'Setel batas atas-bawah pace di jam agar KM 1 tidak terlalu ngebut saat adrenalin tinggi.',
    },
    {
      id: 'garmin_cadence_alert',
      title: 'Cadence Alert ≥ 156 spm',
      valueLabel: '≥ 156 spm',
      detail: 'Mencegah overstriding dan menjaga efisiensi langkah terutama memasuki KM 4 saat lelah.',
    },
    {
      id: 'garmin_corral_warmup',
      title: 'Pemanasan Berdiri 5 Menit Pra-Corral',
      valueLabel: '5 mnt sebelum start',
      detail: 'Lakukan calf raise, leg swing, dan ankle bounce ringan 5 menit sebelum masuk starting corral.',
    },
  ];

  return {
    distanceKm,
    targetSeconds,
    targetClockLabel: formatClockHms(targetSeconds),
    avgPaceSecPerKm,
    avgPaceLabel: `${fmtPace(avgPaceSecPerKm)} /km`,
    maxHr,
    restingHr,
    weatherCondition,
    hrDriftOffsetBpm,
    weatherNote,
    acwrWarning,
    readiness,
    goldenRule: RACE_DAY_GOLDEN_RULE,
    phases,
    splits,
    garminSetupChecklist,
  };
}

function targetPaceForKm(plan: NegativeSplitPlan, kmNumber: number): number {
  for (const phase of plan.phases) {
    if (kmNumber <= phase.endKm + 1e-6) return phase.paceSecPerKm;
  }
  return plan.phases[2].paceSecPerKm;
}

/** Evaluasi split per kilometer aktual dibanding strategi 3 fase dan deteksi Negative Split. */
export function evaluateRaceSplits(workout: Workout, plan: NegativeSplitPlan): RaceSplitEvaluation {
  const validLaps = (workout.laps ?? []).filter(
    (lap) => Number.isFinite(lap.km) && lap.km > 0 && Number.isFinite(lap.paceSec) && lap.paceSec > 0,
  );

  const splits: RaceSplitComparison[] = validLaps.map((lap, idx) => {
    const targetSec = targetPaceForKm(plan, lap.km);
    const actualSec = Math.round(lap.paceSec);
    const deltaSec = actualSec - targetSec;
    const isLast = idx === validLaps.length - 1 && validLaps.length >= 2;
    const inFirstPhase = lap.km <= plan.phases[0].endKm + 1e-6;

    let statusLabel = 'On Pace';
    let onTarget = true;
    if (isLast && deltaSec <= -4) {
      statusLabel = 'Strong Kick';
    } else if (deltaSec <= -8 && inFirstPhase) {
      statusLabel = 'Agak Cepat';
      onTarget = false;
    } else if (deltaSec <= -4) {
      statusLabel = 'Neg. Split';
    } else if (deltaSec <= 3) {
      statusLabel = inFirstPhase ? 'Terkontrol' : 'On Pace';
    } else if (deltaSec <= 8) {
      statusLabel = 'Stabil';
    } else {
      statusLabel = 'Melambat';
      onTarget = false;
    }

    return {
      km: lap.km,
      label: `KM ${lap.km}`,
      actualPaceSec: actualSec,
      actualPaceLabel: `${fmtPace(actualSec)} /km`,
      targetPaceSec: targetSec,
      targetPaceLabel: fmtPace(targetSec),
      deltaSec,
      statusLabel,
      onTarget,
    };
  });

  let firstHalfPaceSec: number | null = null;
  let secondHalfPaceSec: number | null = null;
  let isNegativeSplit = false;

  if (validLaps.length >= 2) {
    const mid = Math.floor(validLaps.length / 2);
    const first = validLaps.slice(0, mid);
    const second = validLaps.slice(validLaps.length - mid);
    firstHalfPaceSec = Math.round(first.reduce((s, l) => s + l.paceSec, 0) / first.length);
    secondHalfPaceSec = Math.round(second.reduce((s, l) => s + l.paceSec, 0) / second.length);
    isNegativeSplit = secondHalfPaceSec < firstHalfPaceSec;
  } else if (workout.splitRatio != null && Number.isFinite(workout.splitRatio) && workout.splitRatio > 0) {
    isNegativeSplit = workout.splitRatio < 1;
  }

  let splitSummaryLabel = 'Perlu Data Split';
  if (firstHalfPaceSec != null && secondHalfPaceSec != null) {
    const diff = secondHalfPaceSec - firstHalfPaceSec;
    if (diff < 0) splitSummaryLabel = 'Negative Split ✓';
    else if (diff <= 3) splitSummaryLabel = 'Even Split';
    else splitSummaryLabel = 'Positive Split';
  } else if (isNegativeSplit) {
    splitSummaryLabel = 'Negative Split ✓';
  }

  return {
    splits,
    firstHalfPaceSec,
    secondHalfPaceSec,
    isNegativeSplit,
    splitSummaryLabel,
  };
}

function findRaceWorkoutOnDate(
  workouts: ReadonlyArray<Workout>,
  raceDateIso: string,
  minDistanceKm: number,
): Workout | null {
  const matches = workouts.filter(
    (w) =>
      w.workoutType !== 'walk' &&
      Number.isFinite(w.date) &&
      isoFromLocal(w.date) === raceDateIso &&
      Number.isFinite(w.distanceKm) &&
      w.distanceKm >= minDistanceKm &&
      Number.isFinite(w.durationSec) &&
      w.durationSec > 0,
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => {
    const aRace = a.workoutType === 'race' ? 1 : 0;
    const bRace = b.workoutType === 'race' ? 1 : 0;
    if (aRace !== bRace) return bRace - aRace;
    if (b.distanceKm !== a.distanceKm) return b.distanceKm - a.distanceKm;
    return b.date - a.date;
  });
  return matches[0];
}

function checkIsPersonalBest(
  raceWorkout: Workout,
  workouts: ReadonlyArray<Workout>,
  targetDistanceKm: number,
): boolean {
  const minComparableKm = targetDistanceKm * 0.95;
  const maxComparableKm = targetDistanceKm * 1.15;
  if (raceWorkout.distanceKm < minComparableKm) return false;

  const priorTimes = workouts
    .filter(
      (w) =>
        w !== raceWorkout &&
        w.workoutType !== 'walk' &&
        Number.isFinite(w.date) &&
        w.date < raceWorkout.date &&
        Number.isFinite(w.distanceKm) &&
        w.distanceKm >= minComparableKm &&
        w.distanceKm <= maxComparableKm &&
        Number.isFinite(w.durationSec) &&
        w.durationSec > 0,
    )
    .map((w) => w.durationSec);

  if (priorTimes.length === 0) return false;
  return raceWorkout.durationSec < Math.min(...priorTimes);
}

/**
 * Deteksi otomatis status Mode Hari H Lomba:
 * - `null`: bukan hari H target lomba (dan tidak dalam mode pratinjau manual).
 * - `'pre'`: hari H, belum ada sesi lari >= 85% jarak target lomba.
 * - `'post'`: hari H, sudah tercatat sesi lari lomba (>= 85% jarak target).
 */
export function getRaceDayState(
  profile: UserProfile | null | undefined,
  workouts: ReadonlyArray<Workout>,
  opts: RaceDayOptions = {},
): RaceDayState | null {
  if (!profile) return null;
  const now = opts.now ?? Date.now();
  const todayIso = opts.todayIso ?? isoFromLocal(now);
  const hasRaceDate = Number.isFinite(profile.targetRaceDate) && profile.targetRaceDate > 0;
  const raceDateIso = hasRaceDate ? isoFromRaceTs(profile.targetRaceDate) : todayIso;
  const isRaceDay = hasRaceDate && todayIso === raceDateIso;

  if (!isRaceDay && !opts.previewPhase) return null;

  const plan = buildNegativeSplitPlan(
    profile.targetDistance,
    profile.targetTimeSec,
    profile.customDistanceKm,
  );
  const minDistanceKm = plan.targetDistanceKm * RACE_DISTANCE_MATCH_RATIO;
  const raceWorkout = findRaceWorkoutOnDate(workouts, raceDateIso, minDistanceKm);

  const phase: RaceDayPhase = opts.previewPhase ?? (raceWorkout ? 'post' : 'pre');
  const isPreview = !isRaceDay && opts.previewPhase != null;

  const diffFromTargetSec =
    raceWorkout != null ? Math.round(raceWorkout.durationSec - plan.targetTimeSec) : null;
  const isPersonalBest =
    raceWorkout != null ? checkIsPersonalBest(raceWorkout, workouts, plan.targetDistanceKm) : false;
  const splitEvaluation = raceWorkout != null ? evaluateRaceSplits(raceWorkout, plan) : null;

  return {
    phase,
    isPreview,
    raceDateIso,
    todayIso,
    targetDistance: profile.targetDistance,
    targetDistanceKm: plan.targetDistanceKm,
    targetTimeSec: plan.targetTimeSec,
    plan,
    raceWorkout,
    diffFromTargetSec,
    isPersonalBest,
    splitEvaluation,
  };
}

/** Rentang zona target detak jantung lomba (Z4–Z5) sesuai metode HR aktif pada profil (% HRR / % HRmaks). */
export function getRaceHrTarget(
  profile: UserProfile,
  workouts: ReadonlyArray<Workout>,
): RaceHrTarget | null {
  const resolved = resolveMaxHr(profile, [...workouts]);
  const maxHr = resolved ?? (profile.age > 0 ? tanakaMaxHr(profile.age) : null);
  const restHr = zoneRestingHr(profile);
  const z4 = calcHrZonePresetRange(4, maxHr, restHr);
  const z5 = calcHrZonePresetRange(5, maxHr, restHr);
  if (!z4 || !z5) return null;
  return {
    zoneLabel: 'Z4–Z5',
    minBpm: z4.min,
    maxBpm: z5.max,
    rangeLabel: `${z4.min}–${z5.max} bpm`,
    methodLabel: z4.method === 'hrr' ? '% HRR' : '% HRmaks',
  };
}

export const getRaceDayChecklistKey = (raceDateIso: string): string =>
  `${RACE_DAY_CHECKLIST_PREFIX}${raceDateIso}`;

export function loadRaceChecklist(raceDateIso: string): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(getRaceDayChecklistKey(raceDateIso));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveRaceChecklist(raceDateIso: string, checked: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(getRaceDayChecklistKey(raceDateIso), JSON.stringify(checked));
  } catch {
    // Abaikan bila localStorage tidak tersedia.
  }
}

/** Prefix kunci localStorage agar pop-up sambutan Hari H otomatis tampil sekali per tanggal lomba. */
export const RACE_DAY_WELCOMED_PREFIX = 'laju.raceday.welcomed.';

export const getRaceDayWelcomedKey = (raceDateIso: string): string =>
  `${RACE_DAY_WELCOMED_PREFIX}${raceDateIso}`;

export function hasWelcomedRaceDay(raceDateIso: string): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(getRaceDayWelcomedKey(raceDateIso)) === '1';
  } catch {
    return false;
  }
}

export function markRaceDayWelcomed(raceDateIso: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(getRaceDayWelcomedKey(raceDateIso), '1');
  } catch {
    // Abaikan bila localStorage tidak tersedia.
  }
}
