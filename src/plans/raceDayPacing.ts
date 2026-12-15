// Evaluasi kesiapan target lomba (engineV2) dan kalkulator strategi pacing taktis 4 fase Negative Split.
import type { UserProfile, Workout } from '../analytics/types.ts';
import {
  calcWorkloadMetricsV2,
  evaluateSpeedProof28d,
  type SpeedProofResult,
  type WorkloadMetricsV2,
} from '../analytics/engineV2.ts';
import {
  calculate5KPrediction,
  scaleDistanceFrom5KPrediction,
} from '../analytics/racePrediction.ts';
import { safeDivide } from '../analytics/workload.ts';
import { fmtPace } from './pace.ts';

/** Tip singkat utama pada kartu Strategi Pacing. */
export const RACE_DAY_GOLDEN_RULE =
  'Aturan Emas: Jika 1 km pertama terasa terlalu santai, berarti pace kamu sudah tepat.';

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
  riegelExponent: number;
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

export const fmtKmMark = (n: number): string => {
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

  const pred5k = calculate5KPrediction(input.workouts, {
    targetSeconds: Math.abs(distanceKm - 5) < 0.05 ? targetSeconds : undefined,
    weatherCondition,
    now,
  });

  const distLabel =
    distanceKm === 5 ? '5K' : distanceKm === 10 ? '10K' : `${Number(distanceKm.toFixed(1))}K`;
  const scaled = scaleDistanceFrom5KPrediction(pred5k, distanceKm, distLabel, targetSeconds);

  const acwrRatio =
    input.acwr !== undefined
      ? input.acwr != null && Number.isFinite(input.acwr)
        ? input.acwr
        : null
      : baseWorkload.ewmaAcwr;

  const acwrWarning =
    acwrRatio != null && acwrRatio > 1.3
      ? `Beban latihan terkini tinggi (EWMA ACWR ${acwrRatio.toFixed(2).replace('.', ',')} > 1,30): terdeteksi kelelahan akumulatif. Mulai lebih konservatif dan prioritaskan penghematan energi.`
      : null;

  const targetPaceSecPerKm =
    scaled.targetPaceSecPerKm ?? Math.round(safeDivide(targetSeconds, distanceKm, 360));
  const targetPaceLabel = scaled.targetPaceFormatted ?? `${fmtPace(targetPaceSecPerKm)} /km`;
  const speedProof = evaluateSpeedProof28d(input.workouts, targetPaceSecPerKm, now);

  const reasons: string[] = [];
  if (pred5k.hasData && scaled.estimatedFormatted && scaled.fasterThanRealisticPct != null) {
    if (scaled.readinessStatus === 'unrealistic_danger') {
      reasons.push(
        `Target ${formatSplitClock(targetSeconds)} (${targetPaceLabel}) ${scaled.fasterThanRealisticPct.toFixed(0)}% lebih cepat daripada proyeksi fase lari aktif (${scaled.estimatedFormatted} · ${scaled.estimatedPaceFormatted}).`,
      );
    } else if (scaled.readinessStatus === 'high_risk') {
      reasons.push(
        `Target ${scaled.fasterThanRealisticPct.toFixed(1).replace('.', ',')}% lebih cepat dari proyeksi fase lari aktif (${scaled.estimatedFormatted}).`,
      );
    } else if (scaled.readinessStatus === 'stretch') {
      reasons.push(
        `Target menantang (${scaled.fasterThanRealisticPct.toFixed(1).replace('.', ',')}% lebih cepat dari proyeksi fase lari aktif ${scaled.estimatedFormatted}).`,
      );
    } else {
      reasons.push(
        `Target selaras dengan proyeksi fase lari aktif (${scaled.estimatedFormatted}) dari ${pred5k.validSessionCount} sesi dalam ${pred5k.windowDays} hari terakhir.`,
      );
    }
    if (!speedProof.passed) {
      reasons.push(speedProof.evidenceSummary);
    }
  } else {
    reasons.push(
      `Belum ada segmen lari aktif ≥ 1,5 km dalam ${pred5k.windowDays} hari terakhir untuk kalibrasi.`,
    );
  }

  return {
    status: scaled.readinessStatus,
    hasEnoughHistory: pred5k.hasEnoughHistory,
    validSessionCount: pred5k.validSessionCount,
    bestRecentPaceSecPerKm: pred5k.bestRecentPaceSecPerKm,
    avgEasyPaceSecPerKm: pred5k.avgEasyPaceSecPerKm,
    predictedRaceSeconds: scaled.estimatedSec,
    predictedRaceFormatted: scaled.estimatedFormatted,
    optimisticSeconds: scaled.optimisticSec,
    optimisticFormatted: scaled.optimisticFormatted,
    conservativeSeconds: scaled.conservativeSec,
    conservativeFormatted: scaled.conservativeFormatted,
    predictedPaceSecPerKm: scaled.estimatedPaceSecPerKm,
    predictedPaceLabel: scaled.estimatedPaceFormatted,
    targetPaceSecPerKm,
    targetPaceLabel,
    bestRecentPaceLabel: pred5k.bestRecentPaceFormatted,
    avgEasyPaceLabel: pred5k.avgEasyPaceFormatted,
    fasterPct: scaled.fasterThanRealisticPct,
    targetSuccessProbabilityPct: scaled.successProbabilityPct,
    confidenceLabel: pred5k.confidenceLabel,
    confidenceReason: pred5k.confidenceReason,
    riegelExponent: pred5k.riegelExponent,
    riegelReason:
      'Eksponen Riegel 1,09 (kalibrasi pelari rekreasional/pemula dari fase lari aktif < 10:00/km).',
    speedProof,
    reasons,
    acwrRatio,
    acwrWarning,
    headline: scaled.headline,
    detailMessage: scaled.detailMessage,
    historyWarning: pred5k.historyWarning,
  };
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

  const floored = exactSegSecs.map((val) => Math.max(1, Math.floor(val)));
  const remaining = targetSeconds - floored.reduce((s, v) => s + v, 0);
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

  const phasePaceFor = (idx: 0 | 1 | 2 | 3): number => {
    const matching = splits.filter((_, sIdx) => rawSegments[sIdx].phaseIdx === idx);
    if (matching.length === 0) {
      return Math.max(150, Math.round(avgPaceSecPerKm + phaseBounds[idx].deltaRuleSec));
    }
    const totalSegSec = matching.reduce((s, m) => s + m.segmentSeconds, 0);
    const totalSegKm = matching.reduce((s, m) => s + m.segmentKm, 0);
    return Math.round(totalSegSec / Math.max(0.05, totalSegKm));
  };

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
