import { fmtPace } from '../format.ts';
import type { WorkloadMetricsV2 } from './workloadTypes.ts';
import { vdot } from '../core/physiology.ts';
import {
  evaluateTargetProbabilityWithHorizon,
  type PredictionReadinessStatus,
} from '../core/racePrediction.ts';
import type { RaceChallengeRoadmap } from './raceRoadmap.ts';
import type { Workout } from '../types.ts';
import { DAY_MS, safeDivide } from '../core/math.ts';
import { ACWR_SWEET_SPOT_MAX, CHRONIC_BASELINE_MIN_TRIMP } from '../thresholds.ts';

export type TargetEvaluationDecision =
  | 'terjangkau'
  | 'butuh_peningkatan'
  | 'terlalu_berat';

export interface HistoryAssetItem {
  label: string;
  value: string;
  detail: string;
  positive: boolean;
}

export interface HistoryBlockerItem {
  id: 'pace_gap' | 'vdot_pace_gap' | 'low_weekly_volume' | 'distance_readiness' | 'acwr_overload';
  title: string;
  severity: 'good' | 'warn' | 'alert';
  detail: string;
}

export interface TargetHistoryEvaluation {
  decision: TargetEvaluationDecision;
  decisionLabel:
    | 'Terjangkau'
    | 'Butuh Peningkatan'
    | 'Menantang / Ambisius'
    | 'Terlalu Berat untuk Sisa Waktu';
  decisionSummary: string;
  realisticPrepLabel: string;
  horizonProbabilityPct: number | null;
  baseProbabilityPct: number | null;
  hasData: boolean;

  // VDOT & selisih
  predictedVdot: number | null;
  targetVdot: number | null;
  vdotDelta: number | null;

  // Metrik 42–90 hari
  sessionsPerWeek42: number;
  weeklyKm42: number;
  longestRun90Km: number;
  fastestRecentPaceSec: number | null;
  efRecent: number | null;
  efChangePct: number | null;
  efImproving: boolean;

  assets: HistoryAssetItem[];
  blockers: HistoryBlockerItem[];
}

export interface EvaluateTargetFromHistoryInput {
  workouts: ReadonlyArray<Workout>;
  workloadV2: WorkloadMetricsV2;
  distanceKm: number;
  distanceLabel: string;
  targetSeconds: number;
  predictedSeconds: number | null;
  readinessStatus: PredictionReadinessStatus;
  fastestRecentPaceSec: number | null;
  daysRemaining: number | null;
  roadmap: RaceChallengeRoadmap;
  now?: number;
}

const dec = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');

function requiredLongestRatio(distanceKm: number): number {
  if (distanceKm >= 35) return 0.68; // FM: ~28–30 km
  if (distanceKm >= 18) return 0.75; // HM: ~15–16 km
  if (distanceKm >= 9) return 0.75; // 10K: ~7,5 km
  return 0.7; // 5K: ~3,5 km
}

function requiredWeeklyKm(distanceKm: number): number {
  if (distanceKm >= 35) return 40;
  if (distanceKm >= 18) return 28;
  if (distanceKm >= 9) return 18;
  return 10;
}

/**
 * Evaluasi objektif kesiapan target lomba dari riwayat latihan 42–90 hari terakhir,
 * menghitung modal riwayat, hambatan utama, VDOT target, dan status keputusan akhir.
 */
export function evaluateTargetFromHistory(
  input: EvaluateTargetFromHistoryInput,
): TargetHistoryEvaluation {
  const now = input.now ?? Date.now();
  const min42 = now - 42 * DAY_MS;
  const min90 = now - 90 * DAY_MS;
  const distanceKm =
    Number.isFinite(input.distanceKm) && input.distanceKm > 0 ? input.distanceKm : 5;
  const targetSeconds =
    Number.isFinite(input.targetSeconds) && input.targetSeconds > 0
      ? Math.round(input.targetSeconds)
      : Math.round(distanceKm * 360);

  const runs90 = input.workouts.filter(
    (w) =>
      w.workoutType !== 'walk' &&
      Number.isFinite(w.date) &&
      w.date >= min90 &&
      w.date <= now &&
      Number.isFinite(w.distanceKm) &&
      w.distanceKm > 0 &&
      Number.isFinite(w.durationSec) &&
      w.durationSec > 0,
  );

  const runs42 = runs90.filter((w) => w.date >= min42);

  // Hitung jendela efektif (minimal 14 hari agar pengguna baru tidak terdistorsi)
  const oldest42 = runs42.reduce((m, w) => Math.min(m, w.date), Infinity);
  const spanDays42 = Number.isFinite(oldest42)
    ? Math.min(42, Math.max(14, (now - oldest42) / DAY_MS + 1))
    : 42;
  const weeks42 = spanDays42 / 7;

  const sessionsPerWeek42 =
    runs42.length > 0 ? Math.round((runs42.length / weeks42) * 10) / 10 : 0;
  const totalKm42 = runs42.reduce((s, w) => s + w.distanceKm, 0);
  const weeklyKm42 =
    runs42.length > 0 ? Math.round((totalKm42 / weeks42) * 10) / 10 : 0;
  const longestRun90Km =
    Math.round(runs90.reduce((m, w) => Math.max(m, w.distanceKm), 0) * 10) / 10;

  let fastestFrom90: number | null = null;
  for (const w of runs90) {
    const p =
      Number.isFinite(w.avgPaceSecPerKm) && w.avgPaceSecPerKm > 0
        ? w.avgPaceSecPerKm
        : safeDivide(w.durationSec, w.distanceKm, 0);
    if (p > 0 && p < 600 && (fastestFrom90 == null || p < fastestFrom90)) {
      fastestFrom90 = p;
    }
    if (Array.isArray(w.laps)) {
      for (const lap of w.laps) {
        if (
          Number.isFinite(lap.paceSec) &&
          lap.paceSec > 0 &&
          lap.paceSec < 600 &&
          (fastestFrom90 == null || lap.paceSec < fastestFrom90)
        ) {
          fastestFrom90 = lap.paceSec;
        }
      }
    }
  }

  const fastestRecentPaceSec =
    input.fastestRecentPaceSec != null && Number.isFinite(input.fastestRecentPaceSec)
      ? Math.round(input.fastestRecentPaceSec)
      : fastestFrom90 != null
        ? Math.round(fastestFrom90)
        : null;

  const predictedVdotRaw =
    input.predictedSeconds != null && input.predictedSeconds > 0
      ? vdot(distanceKm * 1000, input.predictedSeconds)
      : null;
  const predictedVdot =
    predictedVdotRaw != null && Number.isFinite(predictedVdotRaw) && predictedVdotRaw > 0
      ? Math.round(predictedVdotRaw * 10) / 10
      : null;

  const targetVdotRaw = vdot(distanceKm * 1000, targetSeconds);
  const targetVdot =
    Number.isFinite(targetVdotRaw) && targetVdotRaw > 0
      ? Math.round(targetVdotRaw * 10) / 10
      : null;

  const vdotDelta =
    predictedVdot != null && targetVdot != null
      ? Math.round((targetVdot - predictedVdot) * 10) / 10
      : null;

  const acwr = input.workloadV2.ewmaAcwr;
  const acwrOverload =
    acwr != null &&
    acwr > ACWR_SWEET_SPOT_MAX &&
    input.workloadV2.ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP;
  const targetPaceSec = Math.round(safeDivide(targetSeconds, distanceKm, 360));
  const neededLongestKm = Math.round(distanceKm * requiredLongestRatio(distanceKm) * 10) / 10;
  const distanceShort = longestRun90Km < neededLongestKm;
  const hasData = runs90.length > 0 && input.predictedSeconds != null;

  // Keputusan Status Objektif (satu sumber dari weeksLeft vs idealMin..idealMax + taper)
  const weeksAvailable =
    input.daysRemaining != null && input.daysRemaining >= 0
      ? input.daysRemaining / 7
      : null;
  const idealMin = input.roadmap.idealWeeksMin;
  const idealMax = input.roadmap.idealWeeksMax;
  const taperWeeks = Math.max(0, input.roadmap.taperWeeks ?? 0);
  const fullWindowWeeks = idealMax + taperWeeks;
  const impPct = input.roadmap.improvementPct ?? 0;
  const realisticPrepLabel = input.roadmap.prepWithTaperLabel || input.roadmap.idealWeeksLabel;

  const probEval =
    hasData && input.predictedSeconds != null
      ? evaluateTargetProbabilityWithHorizon(input.predictedSeconds, targetSeconds, {
          weeksAvailable,
          idealWeeksMin: idealMin,
          idealWeeksMax: idealMax,
          taperWeeks,
        })
      : null;
  const horizonProbabilityPct = probEval?.successProbabilityPct ?? null;
  const baseProbabilityPct = probEval?.baseProbabilityPct ?? null;

  const timeShorterThanMin = weeksAvailable != null && weeksAvailable < idealMin;
  const inPrepWindow =
    weeksAvailable != null && weeksAvailable >= idealMin && weeksAvailable < fullWindowWeeks;
  const highGapTarget =
    input.readinessStatus === 'high_risk' ||
    input.readinessStatus === 'unrealistic_danger' ||
    impPct > 8;
  const minWeeklyNeeded = requiredWeeklyKm(distanceKm);
  const volumeLow = weeklyKm42 < minWeeklyNeeded;

  let decision: TargetEvaluationDecision;
  let decisionLabel: TargetHistoryEvaluation['decisionLabel'];
  let decisionSummary: string;

  if (!hasData) {
    decision = 'butuh_peningkatan';
    decisionLabel = 'Butuh Peningkatan';
    decisionSummary =
      input.workouts.length > 0
        ? `Ada ${input.workouts.length} sesi tercatat, tetapi belum ada lari kontinu yang memenuhi syarat prediksi ${input.distanceLabel}. Catat 1–3 sesi lari kontinu terbaru untuk mengkalibrasi kesiapan target.`
        : 'Belum ada riwayat lari aktif ≥ 1,5 km. Catat 2–3 sesi lari awal untuk mengkalibrasi kesiapan target.';
  } else if (timeShorterThanMin && (highGapTarget || impPct > 2 || distanceShort)) {
    const shortageWeeks = Math.max(0.5, idealMin - weeksAvailable!);
    const shortageLabel = shortageWeeks % 1 === 0 ? String(shortageWeeks) : dec(shortageWeeks, 1);
    decision = 'terlalu_berat';
    decisionLabel = 'Terlalu Berat untuk Sisa Waktu';
    decisionSummary = `Membutuhkan minimal ${idealMin} mgg persiapan inti (${realisticPrepLabel}), sementara sisa waktu ${input.daysRemaining} hari (${dec(weeksAvailable!, 1)} mgg · kurang ~${shortageLabel} mgg).`;
  } else if (weeksAvailable == null && (input.readinessStatus === 'unrealistic_danger' || input.readinessStatus === 'high_risk')) {
    decision = 'butuh_peningkatan';
    decisionLabel = 'Menantang / Ambisius';
    decisionSummary = `Lompatan performa ${dec(impPct, 1)}% (${vdotDelta != null ? `+${dec(vdotDelta, 1)} poin VDOT` : 'selisih kecepatan besar'}) membutuhkan ${realisticPrepLabel}. Atur tanggal lomba agar evaluasi waktu lebih akurat.`;
  } else if (inPrepWindow && highGapTarget) {
    decision = 'butuh_peningkatan';
    decisionLabel = 'Menantang / Ambisius';
    const parts: string[] = [];
    if (impPct > 5) {
      parts.push(
        `selisih ${dec(impPct, 1)}%${vdotDelta != null && vdotDelta > 0 ? ` (+${dec(vdotDelta, 1)} poin VDOT)` : ''}`,
      );
    }
    if (volumeLow) {
      parts.push(`volume mingguan baru ${dec(weeklyKm42, 1)} km/mgg`);
    }
    decisionSummary = `Sisa ${input.daysRemaining} hari (${dec(weeksAvailable!, 1)} mgg) cukup untuk fase inti ${idealMin}–${idealMax} mgg${taperWeeks > 0 ? ` (mepet dengan +${taperWeeks} mgg taper)` : ''}; target menantang karena ${parts.join(' dan ')}.`;
  } else if (highGapTarget) {
    decision = 'butuh_peningkatan';
    decisionLabel = 'Menantang / Ambisius';
    decisionSummary =
      weeksAvailable != null
        ? `Sisa waktu ${input.daysRemaining} hari (${dec(weeksAvailable, 1)} mgg) mencukupi (${realisticPrepLabel}), namun lompatan ${dec(impPct, 1)}%${vdotDelta != null && vdotDelta > 0 ? ` (+${dec(vdotDelta, 1)} poin VDOT)` : ''} tetap butuh progresi disiplin.`
        : `Lompatan ${dec(impPct, 1)}% membutuhkan ${realisticPrepLabel} dengan progresi bertahap.`;
  } else if (
    input.readinessStatus === 'stretch' ||
    acwrOverload ||
    distanceShort ||
    (input.roadmap.diffPaceSecPerKm != null && input.roadmap.diffPaceSecPerKm < -5)
  ) {
    decision = 'butuh_peningkatan';
    decisionLabel = 'Butuh Peningkatan';
    decisionSummary = acwrOverload
      ? `Target masih masuk akal, tetapi ACWR ${dec(acwr!, 2)} (> 1,35) menuntut fase pemulihan beban lebih dulu.`
      : distanceShort
        ? `Pace target terjangkau dengan progresi terstruktur; perlu membangun jarak long run menuju ${dec(neededLongestKm, 1)} km.`
        : `Perlu memangkas ${Math.abs(Math.round(input.roadmap.diffPaceSecPerKm ?? 0))} dtk/km melalui sesi tempo & interval terukur.`;
  } else {
    decision = 'terjangkau';
    decisionLabel = 'Terjangkau';
    decisionSummary =
      'Kapasitas aerobik, jarak tempuh terpanjang, dan beban latihanmu selaras untuk mengejar target ini.';
  }

  // Modal dari Riwayat (3 indikator)
  const consistencyAsset: HistoryAssetItem = {
    label: 'Konsistensi Mingguan',
    value:
      runs42.length > 0
        ? `${dec(sessionsPerWeek42, 1)} sesi/mgg · ${dec(weeklyKm42, 1)} km/mgg`
        : '0 sesi (42 hari)',
    detail:
      sessionsPerWeek42 >= 2.5
        ? 'Frekuensi latihan rutin menjaga adaptasi otot dan jantung.'
        : 'Usahakan minimal 3× lari/minggu agar progresi lebih stabil.',
    positive: sessionsPerWeek42 >= 2.5,
  };

  const longestAsset: HistoryAssetItem = {
    label: 'Lari Terpanjang (90 hari)',
    value: longestRun90Km > 0 ? `${dec(longestRun90Km, 1)} km` : 'Belum ada',
    detail: !distanceShort
      ? `Sudah melampaui ambang fondasi ${dec(neededLongestKm, 1)} km untuk ${input.distanceLabel}.`
      : `Masih di bawah kebutuhan fondasi ${dec(neededLongestKm, 1)} km untuk ${input.distanceLabel}.`,
    positive: longestRun90Km > 0 && !distanceShort,
  };

  const efRecent = input.workloadV2.efRecent;
  const efChangePct = input.workloadV2.efChangePct;
  const efImproving = input.workloadV2.efImproving;
  const efAsset: HistoryAssetItem = {
    label: 'Tren Efisiensi (EF/HR)',
    value:
      efRecent != null
        ? efChangePct != null
          ? `EF ${dec(efRecent, 2)} (${efChangePct >= 0 ? '+' : ''}${dec(efChangePct, 1)}%)`
          : `EF ${dec(efRecent, 2)}`
        : 'Belum ada data HR',
    detail:
      efRecent == null
        ? 'Impor aktivitas dengan sensor HR untuk memantau efisiensi aerobik.'
        : efImproving
          ? 'Efisiensi aerobik membaik: pace lebih kencang pada detak jantung serupa.'
          : 'Efisiensi stabil/turun tipis; jaga porsi Easy Run di Zona 2.',
    positive: efRecent != null && (efImproving || (efChangePct ?? 0) >= -2),
  };

  // Hambatan Utama
  const blockers: HistoryBlockerItem[] = [];
  const assets: HistoryAssetItem[] = [consistencyAsset, longestAsset, efAsset];

  // 1. Selisih pace/km terhadap riwayat terbaik
  if (fastestRecentPaceSec == null) {
    blockers.push({
      id: 'pace_gap',
      title: 'Belum Ada Acuan Pace Terbaik',
      severity: 'warn',
      detail: `Catat minimal 1 sesi lari aktif agar celah pace menuju ${fmtPace(targetPaceSec)} /km dapat diukur.`,
    });
  } else {
    const gapVsBest = targetPaceSec - fastestRecentPaceSec;
    if (gapVsBest < -5) {
      blockers.push({
        id: 'pace_gap',
        title: 'Celah Kecepatan vs Riwayat Terbaik',
        severity: gapVsBest < -25 ? 'alert' : 'warn',
        detail: `Target ${fmtPace(targetPaceSec)} /km masih ${Math.abs(Math.round(gapVsBest))} dtk/km lebih cepat dari pace terbaik 90 hari terakhir (${fmtPace(fastestRecentPaceSec)} /km).`,
      });
    } else {
      assets.push({
        label: 'Kecepatan Dasar Terbukti',
        value: `${fmtPace(fastestRecentPaceSec)} /km`,
        detail: `Pace terbaik 90 hari terakhir sudah menyentuh atau melampaui pace target (${fmtPace(targetPaceSec)} /km).`,
        positive: true,
      });
    }
  }

  // 2. Jarak maksimum yang belum mencukupi
  if (distanceShort) {
    blockers.push({
      id: 'distance_readiness',
      title: 'Jarak Maksimum Belum Mencukupi',
      severity: longestRun90Km < neededLongestKm * 0.65 ? 'alert' : 'warn',
      detail: `Jarak terpanjang 90 hari terakhir (${dec(longestRun90Km, 1)} km) belum mencapai ${dec(neededLongestKm, 1)} km yang ideal untuk menuntaskan ${input.distanceLabel} dengan kuat.`,
    });
  }

  // 3. Peringatan EWMA ACWR > 1,35
  if (acwrOverload && acwr != null) {
    blockers.push({
      id: 'acwr_overload',
      title: 'Butuh Fase Pemulihan Beban (ACWR)',
      severity: acwr > 1.5 ? 'alert' : 'warn',
      detail: `EWMA ACWR ${dec(acwr, 2)} (> 1,35). Sisipkan 1–2 minggu pemulihan beban rendah sebelum mengejar sesi kecepatan tinggi.`,
    });
  }

  // 4. Selisih VDOT / Pace signifikan (jangan biarkan Hambatan Utama kosong saat Menantang / Terlalu Berat / peluang < 50%)
  if (
    hasData &&
    (impPct > 5 || (vdotDelta != null && vdotDelta >= 1.0) || (decision !== 'terjangkau' && (horizonProbabilityPct ?? 100) < 50))
  ) {
    const vdotText = vdotDelta != null && vdotDelta > 0 ? `+${dec(vdotDelta, 1)} poin VDOT` : null;
    const pctText = impPct > 0 ? `-${dec(impPct, 1)}% waktu` : null;
    const metricParts = [vdotText, pctText].filter(Boolean).join(' / ');
    blockers.push({
      id: 'vdot_pace_gap',
      title: `Selisih VDOT/Pace${metricParts ? ` (${metricParts})` : ''}`,
      severity: impPct > 13.5 || decision === 'terlalu_berat' ? 'alert' : 'warn',
      detail: `Prediksi saat ini masih butuh peningkatan daya tahan kecepatan menuju ${fmtPace(targetPaceSec)} /km (${realisticPrepLabel}).`,
    });
  }

  // 5. Volume mingguan masih rendah
  if (volumeLow) {
    blockers.push({
      id: 'low_weekly_volume',
      title: `Volume Mingguan Rendah (${dec(weeklyKm42, 1)} km/mgg)`,
      severity: weeklyKm42 < minWeeklyNeeded * 0.65 ? 'alert' : 'warn',
      detail: `Rata-rata 42 hari terakhir masih di bawah fondasi ideal ${minWeeklyNeeded} km/mgg untuk ${input.distanceLabel}. Naikkan bertahap maks +10%/minggu.`,
    });
  }

  // Guard terakhir: bila status bukan Terjangkau atau peluang < 50%, pastikan tetap ada pemicu dominan
  if (blockers.length === 0 && (decision !== 'terjangkau' || (horizonProbabilityPct != null && horizonProbabilityPct < 50))) {
    blockers.push({
      id: 'vdot_pace_gap',
      title: 'Kesiapan Masih Perlu Progresi',
      severity: decision === 'terlalu_berat' ? 'alert' : 'warn',
      detail: `Bangun konsistensi latihan terstruktur sesuai fase ${realisticPrepLabel} untuk meningkatkan peluang finis sesuai target.`,
    });
  }

  return {
    decision,
    decisionLabel,
    decisionSummary,
    realisticPrepLabel,
    horizonProbabilityPct,
    baseProbabilityPct,
    hasData,
    predictedVdot,
    targetVdot,
    vdotDelta,
    sessionsPerWeek42,
    weeklyKm42,
    longestRun90Km,
    fastestRecentPaceSec,
    efRecent,
    efChangePct,
    efImproving,
    assets,
    blockers,
  };
}
