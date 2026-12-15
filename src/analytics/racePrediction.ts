// Single Source of Truth untuk Prediksi Lomba 5K & Proyeksi Jarak Lomba.
// Seluruh estimasi memakai fase lari aktif (< 10:00/km atau lap kerja non-jalan)
// dalam 42 hari terakhir dengan eksponen Riegel 1,09 untuk pelari rekreasional/pemula.
import type { StandardRaceDistance, Workout, WorkoutType } from './types.ts';
import { RACE_KM, vdot } from './predictor.ts';
import { DAY_MS, safeDivide } from './workload.ts';
import { fmtPace } from '../plans/pace.ts';

/** Batas pace fase lari aktif: < 10:00 /km (600 dtk/km). */
export const PREDICTION_ACTIVE_PACE_MAX_SEC = 600;
/** Eksponen Riegel terkalibrasi untuk pelari rekreasional/pemula. */
export const PREDICTION_RIEGEL_EXPONENT = 1.09;
/** Jendela riwayat prediksi: 42 hari terakhir (cakupan 30–42 hari). */
export const PREDICTION_WINDOW_DAYS = 42;
/** Jarak minimal segmen lari aktif yang valid (1,5 km). */
export const PREDICTION_MIN_SEGMENT_KM = 1.5;
/** Target default 5K Sub-40:00 (2400 detik = 08:00/km). */
export const TARGET_5K_SUB40_SEC = 2400;

export type PredictionConfidence = 'tinggi' | 'sedang' | 'rendah';
export type PredictionReadinessStatus =
  | 'realistic'
  | 'stretch'
  | 'high_risk'
  | 'unrealistic_danger';

export interface ActiveRunSegment {
  workout: Workout;
  segmentDistanceKm: number;
  segmentDurationSec: number;
  segmentPaceSecPerKm: number;
  activeAvgHr: number | null;
  usedActivePhase: boolean;
}

export interface Calculate5KPredictionOptions {
  /** Target waktu 5K dalam detik (default: 2400 = 40:00). */
  targetSeconds?: number | null;
  /** Jendela hari riwayat (default: 42 hari). */
  windowDays?: number;
  /** Kondisi cuaca lomba ('cool' | 'humid_hot', default: 'cool'). */
  weatherCondition?: 'cool' | 'humid_hot';
  /** Timestamp referensi (default: Date.now()). */
  now?: number;
}

export interface Unified5KPrediction {
  hasData: boolean;
  validSessionCount: number;
  hasEnoughHistory: boolean;
  windowDays: number;
  riegelExponent: number;
  weatherCondition: 'cool' | 'humid_hot';

  // Estimasi 5K (Single Source of Truth)
  estimatedSec: number | null;
  estimatedFormatted: string | null;
  estimatedPaceSecPerKm: number | null;
  estimatedPaceFormatted: string | null;
  optimisticSec: number | null;
  optimisticFormatted: string | null;
  conservativeSec: number | null;
  conservativeFormatted: string | null;

  // Pace riwayat & VDOT
  bestRecentPaceSecPerKm: number | null;
  bestRecentPaceFormatted: string | null;
  avgEasyPaceSecPerKm: number | null;
  avgEasyPaceFormatted: string | null;
  vdotScore: number | null;

  // Basis sesi terbaik
  basisDateMs: number | null;
  basisTitle: string | null;
  basisDistanceKm: number | null;
  basisDurationSec: number | null;
  basisPaceSecPerKm: number | null;
  basisUsedActivePhase: boolean;

  // Keyakinan data
  confidence: PredictionConfidence;
  confidenceLabel: 'Tinggi' | 'Sedang' | 'Rendah';
  confidenceReason: string;

  // Evaluasi terhadap target5K & Peluang Berhasil (%)
  targetSec: number;
  targetFormatted: string;
  targetPaceFormatted: string;
  diffSec: number | null; // estimasi5K - target5K (> 0 berarti estimasi masih lebih lambat)
  fasterThanRealisticPct: number | null; // > 0 berarti target lebih cepat dari estimasi
  successProbabilityPct: number | null;
  readinessStatus: PredictionReadinessStatus;
  headline: string;
  detailMessage: string;
  historyWarning: string | null;
}

export interface ScaledDistancePrediction {
  distanceKm: number;
  distanceLabel: string;
  estimatedSec: number | null;
  estimatedFormatted: string | null;
  estimatedPaceSecPerKm: number | null;
  estimatedPaceFormatted: string | null;
  optimisticSec: number | null;
  optimisticFormatted: string | null;
  conservativeSec: number | null;
  conservativeFormatted: string | null;
  targetSec: number | null;
  targetPaceSecPerKm: number | null;
  targetPaceFormatted: string | null;
  diffSec: number | null;
  fasterThanRealisticPct: number | null;
  successProbabilityPct: number | null;
  readinessStatus: PredictionReadinessStatus;
  headline: string;
  detailMessage: string;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const TYPE_LABEL_ID: Record<WorkoutType, string> = {
  easy: 'Easy Run',
  tempo: 'Tempo Run',
  interval: 'Interval',
  long_run: 'Long Run',
  race: 'Race Day',
  walk: 'Jalan Kaki',
};

export function fmtRaceClock(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '0:00';
  const sec = Math.round(totalSec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function fmtShortDateId(ts: number): string {
  const d = new Date(ts);
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
}

function formatRunTitle(w: Pick<Workout, 'workoutType' | 'distanceKm' | 'note'>): string {
  const cleanNote = w.note?.trim();
  if (cleanNote) {
    return cleanNote.length > 40 ? `${cleanNote.slice(0, 37)}...` : cleanNote;
  }
  const base = TYPE_LABEL_ID[w.workoutType] ?? 'Lari';
  return `${base} ${w.distanceKm.toFixed(2).replace(/\.00$/, '')} km`;
}

function weightedAvg(items: ReadonlyArray<{ val: number | null | undefined; weight: number }>): number | null {
  let sum = 0;
  let wSum = 0;
  for (const it of items) {
    if (it.val != null && Number.isFinite(it.val) && it.val > 0 && it.weight > 0) {
      sum += it.val * it.weight;
      wSum += it.weight;
    }
  }
  return wSum > 0 ? sum / wSum : null;
}

/**
 * Mengekstrak segmen lari aktif (pace < 10:00/km atau fase kerja non-jalan)
 * agar kalkulasi Riegel tidak tercampur jalan kaki atau pemanasan.
 */
export function extractActiveRunSegmentFor5K(w: Workout): ActiveRunSegment | null {
  if (
    w.workoutType === 'walk' ||
    !Number.isFinite(w.date) ||
    !Number.isFinite(w.distanceKm) ||
    w.distanceKm <= 0 ||
    !Number.isFinite(w.durationSec) ||
    w.durationSec <= 0
  ) {
    return null;
  }

  const basePace =
    Number.isFinite(w.avgPaceSecPerKm) && w.avgPaceSecPerKm > 0
      ? w.avgPaceSecPerKm
      : safeDivide(w.durationSec, w.distanceKm, 0);

  // 1. Blok kerja interval / tempo (`intervalLaps` dengan pace aktif < 10:00/km)
  if (Array.isArray(w.intervalLaps) && w.intervalLaps.length >= 2) {
    const workLaps = w.intervalLaps.filter(
      (l) =>
        l.paceSec != null &&
        Number.isFinite(l.paceSec) &&
        l.paceSec > 0 &&
        l.paceSec < PREDICTION_ACTIVE_PACE_MAX_SEC &&
        Number.isFinite(l.distanceKm) &&
        l.distanceKm > 0 &&
        Number.isFinite(l.durationSec) &&
        l.durationSec > 0,
    );
    if (workLaps.length > 0 && (workLaps.length < w.intervalLaps.length || w.workoutType === 'interval')) {
      const workDist = workLaps.reduce((s, l) => s + l.distanceKm, 0);
      const workDur = workLaps.reduce((s, l) => s + l.durationSec, 0);
      if (workDist > 0 && workDur > 0) {
        return {
          workout: w,
          segmentDistanceKm: Math.round(workDist * 1000) / 1000,
          segmentDurationSec: Math.round(workDur),
          segmentPaceSecPerKm: workDur / workDist,
          activeAvgHr:
            weightedAvg(workLaps.map((l) => ({ val: l.avgHr, weight: l.durationSec }))) ??
            (w.runAvgHr != null && w.runAvgHr > 0 ? w.runAvgHr : w.avgHr),
          usedActivePhase: true,
        };
      }
    }
  }

  // 2. Hasil segmentasi parser FIT/GPX (`runSec` & `runPaceSecPerKm` < 10:00/km)
  if (
    w.runPaceSecPerKm != null &&
    Number.isFinite(w.runPaceSecPerKm) &&
    w.runPaceSecPerKm > 0 &&
    w.runPaceSecPerKm < PREDICTION_ACTIVE_PACE_MAX_SEC &&
    w.runSec != null &&
    Number.isFinite(w.runSec) &&
    w.runSec > 0
  ) {
    const distKm = w.runSec / w.runPaceSecPerKm;
    if (distKm > 0) {
      return {
        workout: w,
        segmentDistanceKm: Math.round(distKm * 1000) / 1000,
        segmentDurationSec: Math.round(w.runSec),
        segmentPaceSecPerKm: w.runPaceSecPerKm,
        activeAvgHr: w.runAvgHr != null && w.runAvgHr > 0 ? w.runAvgHr : w.avgHr,
        usedActivePhase: true,
      };
    }
  }

  // 3. Filter lap per-km (`laps`) dengan pace aktif < 10:00/km
  if (Array.isArray(w.laps) && w.laps.length > 0) {
    const activeLaps = w.laps.filter(
      (l) => Number.isFinite(l.paceSec) && l.paceSec > 0 && l.paceSec < PREDICTION_ACTIVE_PACE_MAX_SEC,
    );
    if (activeLaps.length > 0 && activeLaps.length < w.laps.length) {
      const totalDur = activeLaps.reduce((s, l) => s + l.paceSec, 0);
      const distKm = activeLaps.length;
      return {
        workout: w,
        segmentDistanceKm: distKm,
        segmentDurationSec: Math.round(totalDur),
        segmentPaceSecPerKm: totalDur / distKm,
        activeAvgHr:
          weightedAvg(activeLaps.map((l) => ({ val: l.avgHr, weight: l.paceSec }))) ?? w.avgHr,
        usedActivePhase: true,
      };
    }
  }

  // 4. Sesi penuh (jika tanpa sub-split jalan kaki atau semua lap seragam)
  return {
    workout: w,
    segmentDistanceKm: w.distanceKm,
    segmentDurationSec: Math.round(w.durationSec),
    segmentPaceSecPerKm: basePace,
    activeAvgHr: w.avgHr,
    usedActivePhase: false,
  };
}

/**
 * Menghitung Peluang Berhasil (%) dan status kesiapan berbasis selisih
 * antara estimasi waktu lomba saat ini terhadap target waktu pengguna.
 * - estimasi <= target: 85–95%
 * - selisih 0 s.d. +1 mnt: 75–85%
 * - selisih +1 s.d. +3 mnt: 45–75%
 * - selisih +3 s.d. +5 mnt: 30–45%
 * - selisih > +5 mnt: 10–30%
 */
export function evaluateGapProbability(
  estimatedSec: number,
  targetSec: number,
): {
  diffSec: number;
  fasterThanRealisticPct: number;
  successProbabilityPct: number;
  readinessStatus: PredictionReadinessStatus;
} {
  const diffSec = Math.round(estimatedSec - targetSec);
  const fasterThanRealisticPct =
    estimatedSec > 0 ? ((estimatedSec - targetSec) / estimatedSec) * 100 : 0;

  let prob: number;
  if (diffSec <= -60) {
    prob = 95;
  } else if (diffSec <= 0) {
    prob = Math.round(85 + ((-diffSec) / 60) * 10);
  } else if (diffSec <= 60) {
    prob = Math.round(85 - (diffSec / 60) * 10);
  } else if (diffSec <= 180) {
    prob = Math.round(75 - ((diffSec - 60) / 120) * 30);
  } else if (diffSec <= 300) {
    prob = Math.round(45 - ((diffSec - 180) / 120) * 15);
  } else {
    prob = Math.round(30 - ((diffSec - 300) / 360) * 20);
    prob = Math.max(10, Math.min(30, prob));
  }

  let readinessStatus: PredictionReadinessStatus = 'realistic';
  if (fasterThanRealisticPct > 13.5) {
    readinessStatus = 'unrealistic_danger';
  } else if (fasterThanRealisticPct > 8) {
    readinessStatus = 'high_risk';
  } else if (fasterThanRealisticPct > 4.5) {
    readinessStatus = 'stretch';
  }

  return {
    diffSec,
    fasterThanRealisticPct,
    successProbabilityPct: Math.max(10, Math.min(95, prob)),
    readinessStatus,
  };
}

function buildReadinessCopy(
  distanceLabel: string,
  estimatedFormatted: string,
  estimatedPaceLabel: string,
  optimisticFormatted: string,
  conservativeFormatted: string,
  targetPaceLabel: string,
  bestPaceLabel: string,
  readinessStatus: PredictionReadinessStatus,
  windowDays: number,
): { headline: string; detailMessage: string } {
  if (readinessStatus === 'unrealistic_danger') {
    return {
      headline: 'Belum Mampu Berdasarkan Riwayat Harian',
      detailMessage: `Target membutuhkan pace ${targetPaceLabel}, sedangkan prediksi fase lari aktif (${windowDays} hari terakhir, Riegel 1,09) berada di ${estimatedFormatted} (${estimatedPaceLabel}) dengan pace terbaik ${bestPaceLabel}. Risiko bonking dan cedera sangat tinggi.`,
    };
  }
  if (readinessStatus === 'high_risk') {
    return {
      headline: 'Target Terlalu Agresif & Berisiko',
      detailMessage: `Target ${targetPaceLabel} berjarak cukup jauh di atas proyeksi fase lari aktif ${estimatedFormatted} (${estimatedPaceLabel}). Risiko kehabisan tenaga sebelum garis finis tinggi.`,
    };
  }
  if (readinessStatus === 'stretch') {
    return {
      headline: 'Target Menantang (Stretch Goal)',
      detailMessage: `Target ${targetPaceLabel} membutuhkan eksekusi pace disiplin dan pemulihan prima (proyeksi fase lari aktif ${estimatedFormatted} · ${estimatedPaceLabel}).`,
    };
  }
  return {
    headline: 'Selaras dengan Riwayat Latihan',
    detailMessage: `Prediksi fase lari aktif untuk ${distanceLabel} adalah ${estimatedFormatted} (${estimatedPaceLabel}), rentang ${optimisticFormatted}–${conservativeFormatted}.`,
  };
}

/**
 * Utility Tunggal (Single Source of Truth) untuk prediksi waktu lomba 5K:
 * 1. Mengambil segmen fase lari aktif (pace < 10:00/km atau lap kerja non-jalan) dalam 30–42 hari terakhir.
 * 2. Memakai formula Riegel T2 = T1 × (5.0 / D1)^1.09 dengan minimal segmen D1 >= 1,5 km.
 * 3. Menghitung Peluang Berhasil (%) berdasarkan selisih estimasi5K terhadap target5K.
 */
export function calculate5KPrediction(
  workouts: ReadonlyArray<Workout>,
  options: Calculate5KPredictionOptions = {},
): Unified5KPrediction {
  const now = options.now ?? Date.now();
  const windowDays = options.windowDays ?? PREDICTION_WINDOW_DAYS;
  const minDate = now - windowDays * DAY_MS;
  const weatherCondition = options.weatherCondition === 'humid_hot' ? 'humid_hot' : 'cool';
  const targetSec =
    options.targetSeconds != null && Number.isFinite(options.targetSeconds) && options.targetSeconds > 0
      ? Math.round(options.targetSeconds)
      : TARGET_5K_SUB40_SEC;
  const targetFormatted = fmtRaceClock(targetSec);
  const targetPaceSec = Math.round(safeDivide(targetSec, 5.0, 480));
  const targetPaceFormatted = `${fmtPace(targetPaceSec)} /km`;

  const extracted = workouts
    .filter((w) => Number.isFinite(w.date) && w.date >= minDate && w.date <= now)
    .map(extractActiveRunSegmentFor5K)
    .filter((seg): seg is ActiveRunSegment => seg != null && seg.segmentDistanceKm >= PREDICTION_MIN_SEGMENT_KM);

  if (extracted.length === 0) {
    return {
      hasData: false,
      validSessionCount: 0,
      hasEnoughHistory: false,
      windowDays,
      riegelExponent: PREDICTION_RIEGEL_EXPONENT,
      weatherCondition,
      estimatedSec: null,
      estimatedFormatted: null,
      estimatedPaceSecPerKm: null,
      estimatedPaceFormatted: null,
      optimisticSec: null,
      optimisticFormatted: null,
      conservativeSec: null,
      conservativeFormatted: null,
      bestRecentPaceSecPerKm: null,
      bestRecentPaceFormatted: null,
      avgEasyPaceSecPerKm: null,
      avgEasyPaceFormatted: null,
      vdotScore: null,
      basisDateMs: null,
      basisTitle: null,
      basisDistanceKm: null,
      basisDurationSec: null,
      basisPaceSecPerKm: null,
      basisUsedActivePhase: false,
      confidence: 'rendah',
      confidenceLabel: 'Rendah',
      confidenceReason: `Belum ada segmen lari aktif ≥ 1,5 km dalam ${windowDays} hari terakhir.`,
      targetSec,
      targetFormatted,
      targetPaceFormatted,
      diffSec: null,
      fasterThanRealisticPct: null,
      successProbabilityPct: null,
      readinessStatus: 'realistic',
      headline: 'Data Riwayat Latihan Masih Kosong',
      detailMessage: `Catat atau impor minimal 1 sesi lari dengan fase lari aktif ≥ 1,5 km dalam ${windowDays} hari terakhir untuk menghitung prediksi 5K.`,
      historyWarning: `Data riwayat masih minim (0 dari minimal 3 sesi lari ≥ 1,5 km dalam ${windowDays} hari terakhir).`,
    };
  }

  // Jika ada segmen dengan pace aktif <= 10:00/km, utamakan segmen-segmen lari aktif tersebut
  const activeRunSegments = extracted.filter(
    (seg) => seg.segmentPaceSecPerKm <= PREDICTION_ACTIVE_PACE_MAX_SEC,
  );
  const pool = activeRunSegments.length > 0 ? activeRunSegments : extracted;

  const candidates = pool
    .map((seg) => {
      const projected5kSec =
        seg.segmentDurationSec *
        Math.pow(safeDivide(5.0, seg.segmentDistanceKm, 1), PREDICTION_RIEGEL_EXPONENT);
      const vScore = vdot(seg.segmentDistanceKm * 1000, seg.segmentDurationSec);
      const daysAgo = Math.max(0, (now - seg.workout.date) / DAY_MS);
      const recencyWeight = Math.pow(0.975, daysAgo);
      const typeWeight =
        seg.workout.workoutType === 'race'
          ? 1.15
          : seg.workout.workoutType === 'tempo' || seg.workout.workoutType === 'interval'
            ? 1.08
            : 0.95;
      const distWeight = seg.segmentDistanceKm >= 3.0 ? 1.0 : 0.85;
      return {
        seg,
        projected5kSec,
        vdotScore: Number.isFinite(vScore) && vScore > 0 ? vScore : 0,
        weight: recencyWeight * typeWeight * distWeight,
      };
    })
    .filter((c) => Number.isFinite(c.projected5kSec) && c.projected5kSec > 60)
    .sort((a, b) => a.projected5kSec - b.projected5kSec || b.seg.workout.date - a.seg.workout.date);

  if (candidates.length === 0) {
    return calculate5KPrediction([], options);
  }

  const best = candidates[0];
  // Gunakan Top 2 performa aktif terbaik (bila kandidat ke-2 masih dalam 8% dari performa terbaik,
  // agar sesi easy/recovery tidak menarik turun kemampuan terbaik)
  const topCluster = candidates
    .slice(0, 2)
    .filter((c) => c.projected5kSec <= best.projected5kSec * 1.08);
  const weightSum = topCluster.reduce((s, c) => s + c.weight, 0);
  const base5kSec =
    weightSum > 0
      ? topCluster.reduce((s, c) => s + c.projected5kSec * c.weight, 0) / weightSum
      : best.projected5kSec;

  const weatherFactor = weatherCondition === 'humid_hot' ? 1.02 : 1.0;
  const estimatedSec = Math.max(60, Math.round(base5kSec * weatherFactor));
  const estimatedFormatted = fmtRaceClock(estimatedSec);
  const estimatedPaceSecPerKm = Math.round(estimatedSec / 5.0);
  const estimatedPaceFormatted = `${fmtPace(estimatedPaceSecPerKm)} /km`;

  const bestRecentPaceSecPerKm = Math.round(
    Math.min(...pool.map((seg) => seg.segmentPaceSecPerKm)),
  );
  const easySegments = pool.filter(
    (seg) => seg.workout.workoutType === 'easy' || seg.workout.workoutType === 'long_run',
  );
  const easyPool = easySegments.length > 0 ? easySegments : pool;
  const avgEasyPaceSecPerKm = Math.round(
    easyPool.reduce((s, seg) => s + seg.segmentPaceSecPerKm, 0) / easyPool.length,
  );

  const longestSegmentKm = pool.reduce((m, seg) => Math.max(m, seg.segmentDistanceKm), 0);
  const weeklyKm28 =
    extracted
      .filter((seg) => seg.workout.date >= now - 28 * DAY_MS)
      .reduce((s, seg) => s + seg.segmentDistanceKm, 0) / 4;
  const hasQualityEffort = pool.some(
    (seg) =>
      seg.workout.workoutType === 'race' ||
      seg.workout.workoutType === 'tempo' ||
      seg.workout.workoutType === 'interval' ||
      seg.usedActivePhase,
  );

  let confidence: PredictionConfidence = 'rendah';
  let confidenceLabel: Unified5KPrediction['confidenceLabel'] = 'Rendah';
  let confidenceReason = `Riwayat fase lari aktif masih terbatas (${pool.length} sesi dalam ${windowDays} hari).`;

  if (pool.length >= 4 && hasQualityEffort && (longestSegmentKm >= 4.0 || weeklyKm28 >= 15)) {
    confidence = 'tinggi';
    confidenceLabel = 'Tinggi';
    confidenceReason = `Kalibrasi kuat dari ${pool.length} sesi fase lari aktif (${windowDays} hari terakhir).`;
  } else if (pool.length >= 2 && (longestSegmentKm >= 2.5 || weeklyKm28 >= 8)) {
    confidence = 'sedang';
    confidenceLabel = 'Sedang';
    confidenceReason = `Menggabungkan segmen lari aktif terbaik dari ${pool.length} sesi (${windowDays} hari terakhir).`;
  }

  const optSpread = confidence === 'tinggi' ? 0.968 : confidence === 'sedang' ? 0.96 : 0.95;
  const consSpread = confidence === 'tinggi' ? 1.038 : confidence === 'sedang' ? 1.048 : 1.065;
  const optimisticSec = Math.max(60, Math.round(estimatedSec * optSpread));
  const conservativeSec = Math.max(estimatedSec + 1, Math.round(estimatedSec * consSpread));
  const optimisticFormatted = fmtRaceClock(optimisticSec);
  const conservativeFormatted = fmtRaceClock(conservativeSec);

  const vdotScore = Math.round(best.vdotScore * 10) / 10;
  const bestRecentPaceFormatted = `${fmtPace(bestRecentPaceSecPerKm)} /km`;
  const avgEasyPaceFormatted = `${fmtPace(avgEasyPaceSecPerKm)} /km`;

  const gap = evaluateGapProbability(estimatedSec, targetSec);
  const copy = buildReadinessCopy(
    '5K',
    estimatedFormatted,
    estimatedPaceFormatted,
    optimisticFormatted,
    conservativeFormatted,
    targetPaceFormatted,
    bestRecentPaceFormatted,
    gap.readinessStatus,
    windowDays,
  );

  const historyWarning =
    extracted.length < 3
      ? `Data riwayat masih minim (${extracted.length} dari minimal 3 sesi lari ≥ 1,5 km dalam ${windowDays} hari terakhir).`
      : null;

  return {
    hasData: true,
    validSessionCount: extracted.length,
    hasEnoughHistory: extracted.length >= 3,
    windowDays,
    riegelExponent: PREDICTION_RIEGEL_EXPONENT,
    weatherCondition,
    estimatedSec,
    estimatedFormatted,
    estimatedPaceSecPerKm,
    estimatedPaceFormatted,
    optimisticSec,
    optimisticFormatted,
    conservativeSec,
    conservativeFormatted,
    bestRecentPaceSecPerKm,
    bestRecentPaceFormatted,
    avgEasyPaceSecPerKm,
    avgEasyPaceFormatted,
    vdotScore,
    basisDateMs: best.seg.workout.date,
    basisTitle: `${formatRunTitle(best.seg.workout)} (${fmtShortDateId(best.seg.workout.date)})`,
    basisDistanceKm: best.seg.segmentDistanceKm,
    basisDurationSec: best.seg.segmentDurationSec,
    basisPaceSecPerKm: Math.round(best.seg.segmentPaceSecPerKm),
    basisUsedActivePhase: best.seg.usedActivePhase,
    confidence,
    confidenceLabel,
    confidenceReason,
    targetSec,
    targetFormatted,
    targetPaceFormatted,
    diffSec: gap.diffSec,
    fasterThanRealisticPct: gap.fasterThanRealisticPct,
    successProbabilityPct: gap.successProbabilityPct,
    readinessStatus: gap.readinessStatus,
    headline: copy.headline,
    detailMessage: copy.detailMessage,
    historyWarning,
  };
}

/**
 * Menurunkan prediksi untuk jarak lomba lain (10K, HM, FM, Custom) secara konsisten
 * dari hasil Single Source of Truth `calculate5KPrediction`.
 */
export function scaleDistanceFrom5KPrediction(
  pred5k: Unified5KPrediction,
  distanceKm: number,
  distanceLabel: string,
  targetSeconds?: number | null,
): ScaledDistancePrediction {
  const safeDist = Number.isFinite(distanceKm) && distanceKm > 0 ? distanceKm : 5;
  const targetSec =
    targetSeconds != null && Number.isFinite(targetSeconds) && targetSeconds > 0
      ? Math.round(targetSeconds)
      : null;
  const targetPaceSecPerKm =
    targetSec != null ? Math.round(safeDivide(targetSec, safeDist, 360)) : null;
  const targetPaceFormatted =
    targetPaceSecPerKm != null ? `${fmtPace(targetPaceSecPerKm)} /km` : null;

  if (!pred5k.hasData || pred5k.estimatedSec == null) {
    return {
      distanceKm: safeDist,
      distanceLabel,
      estimatedSec: null,
      estimatedFormatted: null,
      estimatedPaceSecPerKm: null,
      estimatedPaceFormatted: null,
      optimisticSec: null,
      optimisticFormatted: null,
      conservativeSec: null,
      conservativeFormatted: null,
      targetSec,
      targetPaceSecPerKm,
      targetPaceFormatted,
      diffSec: null,
      fasterThanRealisticPct: null,
      successProbabilityPct: null,
      readinessStatus: 'realistic',
      headline: pred5k.headline,
      detailMessage: pred5k.detailMessage,
    };
  }

  const is5K = Math.abs(safeDist - 5.0) < 0.05;
  const scaleFactor = is5K ? 1 : Math.pow(safeDist / 5.0, PREDICTION_RIEGEL_EXPONENT);
  const estimatedSec = is5K
    ? pred5k.estimatedSec
    : Math.max(60, Math.round(pred5k.estimatedSec * scaleFactor));
  const optimisticSec = Math.max(
    60,
    Math.round(
      is5K && pred5k.optimisticSec != null
        ? pred5k.optimisticSec
        : (pred5k.optimisticSec ?? estimatedSec * 0.96) * scaleFactor,
    ),
  );
  const conservativeSec = Math.max(
    estimatedSec + 1,
    Math.round(
      is5K && pred5k.conservativeSec != null
        ? pred5k.conservativeSec
        : (pred5k.conservativeSec ?? estimatedSec * 1.05) * scaleFactor,
    ),
  );

  const estimatedFormatted = fmtRaceClock(estimatedSec);
  const optimisticFormatted = fmtRaceClock(optimisticSec);
  const conservativeFormatted = fmtRaceClock(conservativeSec);
  const estimatedPaceSecPerKm = Math.round(safeDivide(estimatedSec, safeDist, 360));
  const estimatedPaceFormatted = `${fmtPace(estimatedPaceSecPerKm)} /km`;

  const effectiveTarget = targetSec ?? estimatedSec;
  const gap = evaluateGapProbability(estimatedSec, effectiveTarget);
  const copy = buildReadinessCopy(
    distanceLabel,
    estimatedFormatted,
    estimatedPaceFormatted,
    optimisticFormatted,
    conservativeFormatted,
    targetPaceFormatted ?? estimatedPaceFormatted,
    pred5k.bestRecentPaceFormatted ?? estimatedPaceFormatted,
    gap.readinessStatus,
    pred5k.windowDays,
  );

  return {
    distanceKm: safeDist,
    distanceLabel,
    estimatedSec,
    estimatedFormatted,
    estimatedPaceSecPerKm,
    estimatedPaceFormatted,
    optimisticSec,
    optimisticFormatted,
    conservativeSec,
    conservativeFormatted,
    targetSec,
    targetPaceSecPerKm,
    targetPaceFormatted,
    diffSec: targetSec != null ? gap.diffSec : null,
    fasterThanRealisticPct: targetSec != null ? gap.fasterThanRealisticPct : null,
    successProbabilityPct: targetSec != null ? gap.successProbabilityPct : null,
    readinessStatus: targetSec != null ? gap.readinessStatus : 'realistic',
    headline: copy.headline,
    detailMessage: copy.detailMessage,
  };
}

export function predictAllStandardDistancesFrom5K(
  workouts: ReadonlyArray<Workout>,
  options: Calculate5KPredictionOptions = {},
): {
  base5K: Unified5KPrediction;
  byDistance: Record<StandardRaceDistance, ScaledDistancePrediction>;
} {
  const base5K = calculate5KPrediction(workouts, options);
  const distances: StandardRaceDistance[] = ['5K', '10K', '21.1K', '42.2K'];
  const byDistance = {} as Record<StandardRaceDistance, ScaledDistancePrediction>;
  for (const d of distances) {
    byDistance[d] = scaleDistanceFrom5KPrediction(
      base5K,
      RACE_KM[d],
      d,
      d === '5K' ? options.targetSeconds : null,
    );
  }
  return { base5K, byDistance };
}
