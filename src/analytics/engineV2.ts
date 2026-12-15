// Mesin Analitik Fisiologis V2 (100% lokal-first dari db.workouts, UserProfile, dan state tidur harian).
// Murni tanpa ketergantungan DOM wajib sehingga aman dijalankan di browser maupun node:test.
import type { RaceDistance, StandardRaceDistance, UserProfile, Workout } from './types.ts';
import { penaltyPct, RACE_KM, vdot } from './predictor.ts';
import { ACWR_SWEET_SPOT_MAX, ACWR_SWEET_SPOT_MIN } from './thresholds.ts';
import { DAY_MS, safeDivide } from './workload.ts';
import { fmtPace } from '../plans/pace.ts';
import {
  clampV2,
  classifyHrZoneIndex,
  ENGINE_V2_WINDOW_DAYS,
  formatDurationClockV2,
  resolveHrBoundsV2,
  SPEED_PROOF_WINDOW_DAYS,
  type PredictRacePerformanceV2Input,
  type RacePredictionV2,
  type SpeedProofResult,
  type TargetReadinessLevelV2,
  type TopEffortSummary,
  type WeatherConditionV2,
  type WorkloadMetricsV2,
} from './engineV2Types.ts';
import { calcWorkloadMetricsV2 } from './engineV2Workload.ts';

export * from './engineV2Types.ts';
export * from './engineV2Workload.ts';
export * from './engineV2Readiness.ts';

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
  const tolPace = targetPaceSecPerKm + 1;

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
  const hrBounds = resolveHrBoundsV2(input.profile, input.workouts);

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

  const raceLabelParam = (input.distanceLabel ?? distanceLabel) as RaceDistance;
  const endurancePen = penaltyPct(raceLabelParam, [...input.workouts], now, distanceKm);
  const weatherFactor = weatherCondition === 'humid_hot' ? 1.02 : 1.0;

  const realisticSeconds = Math.max(
    60,
    Math.round(weightedBaseSec * (1 + endurancePen) * weatherFactor),
  );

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

    let gapScore: number;
    if (targetSeconds >= conservativeSeconds) {
      gapScore = 95;
    } else if (targetSeconds >= realisticSeconds) {
      const span = Math.max(1, conservativeSeconds - realisticSeconds);
      gapScore = 78 + ((targetSeconds - realisticSeconds) / span) * 15;
    } else if (fasterThanRealisticPct <= 3) {
      gapScore = 76 - (fasterThanRealisticPct / 3) * 14;
    } else if (fasterThanRealisticPct <= 8) {
      gapScore = 62 - ((fasterThanRealisticPct - 3) / 5) * 16;
    } else if (fasterThanRealisticPct <= 15) {
      gapScore = 42 - ((fasterThanRealisticPct - 8) / 7) * 20;
    } else {
      gapScore = Math.max(3, 14 - (fasterThanRealisticPct - 15) * 0.6);
    }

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

    targetSuccessProbabilityPct = clampV2(rawProb, 2, 98);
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
