import type { Workout } from '../types.ts';
import { vdot } from '../core/physiology.ts';
import {
  ACWR_SWEET_SPOT_MAX,
  CHRONIC_BASELINE_MIN_TRIMP,
  COMPLIANCE_PASS_PCT,
  DELOAD_VOLUME_CUT_PCT,
  EASY_RATIO_RANGE,
  EF_DECLINE_PCT,
  EF_IMPROVEMENT_PCT,
  EF_MAX_GRADE_ELEV_M_PER_KM,
  LEVEL_UP_PACE_SEC_RANGE,
  LEVEL_UP_VOLUME_PCT_RANGE,
} from '../thresholds.ts';
import { DAY_MS } from '../core/math.ts';
import { getWorkoutWalkShare } from '../core/walkShare.ts';
import { cardiacDrift } from './drift.ts';
import { resolvePositiveEf } from './workloadBase.ts';

export interface PeriodStats {
  sessions: number;
  totalKm: number;
  totalMin: number;
  sessionsPerWeek: number;
  easyAvgPaceSec: number | null;
  easyAvgHr: number | null;
  avgEf: number | null;
  efComparableSessions: number;
  efExcludedOutliers: number;
  avgCadence: number | null;
  avgDriftPct: number | null;
  easySharePct: number | null;
  qualitySharePct: number | null;
  longestKm: number;
  bestPaceSec: number | null;
  bestVdot: number | null;
}

export interface ProgressSeriesPoint {
  date: number;
  workoutType: Workout['workoutType'];
  distanceKm: number;
  easyPaceSec: number | null;
  ef: number | null;
  vdotScore: number | null;
  driftPct: number | null;
}

export interface ProgressComparison {
  days: number;
  current: PeriodStats;
  previous: PeriodStats;
  kmDeltaPct: number | null;
  efDeltaPct: number | null;
  efComparableCurrent: number;
  efComparablePrevious: number;
  efComparableTotal: number;
  efExcludedOutliers: number;
  easyPaceDeltaSec: number | null; // negatif = lebih cepat (membaik)
  hrDeltaBpm: number | null;       // negatif = detak jantung lebih hemat
  cadenceDeltaSpm: number | null;  // positif = langkah lebih efisien
  headline: string;
  intensityStatus: 'insufficient' | 'balanced' | 'too_hard' | 'base_building';
  intensityNote: string;
  series: ProgressSeriesPoint[];
}

export type CycleDecisionStatus = 'deload' | 'consolidate' | 'level_up';
export type LevelUpVariable = 'volume' | 'pace';

export interface CycleEvaluationInput {
  compliancePct: number | null;
  acwrRatio: number | null;
  /** Beban kronis EWMA opsional; bila diisi & < CHRONIC_BASELINE_MIN_TRIMP (30), overload deload ditahan. */
  ewmaChronic?: number | null;
  efDeltaPct: number | null;
  efComparableCount: number;
  preferredLevelUpVariable?: LevelUpVariable;
}

export interface CycleProgressionEvaluation {
  status: CycleDecisionStatus;
  label: string;
  compliancePct: number | null;
  compliancePassThreshold: number;
  acwrRatio: number | null;
  acwrLimit: number;
  efDeltaPct: number | null;
  efComparableCount: number;
  deloadVolumeCutPct: number | null;
  levelUpVariable: LevelUpVariable | null;
  volumeChangePct: number | null;
  paceDeltaSecPerKm: number | null;
  reasons: string[];
  recommendation: string;
}

/** Tipe sesi berintensitas rendah (aerobik santai). `WorkoutType` belum punya 'recovery'. */
const LOW_INTENSITY_TYPES = new Set<Workout['workoutType']>(['easy', 'long_run']);

const avg = (nums: number[]): number | null =>
  nums.length > 0 ? nums.reduce((sum, n) => sum + n, 0) / nums.length : null;

function elevDensityMPerKm(w: Workout): number | null {
  if (w.elevationGain == null || !Number.isFinite(w.elevationGain) || w.distanceKm <= 0) {
    return null;
  }
  return Math.max(0, w.elevationGain / w.distanceKm);
}

function medianLower(vals: number[]): number | null {
  if (vals.length === 0) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/**
 * Saring sesi easy/long_run dengan EF valid agar memiliki profil elevasi/GAP yang setara
 * (mengabaikan outlier menanjak tajam > EF_MAX_GRADE_ELEV_M_PER_KM di atas median baseline).
 */
function selectComparableEfSessions(
  easyRuns: Workout[],
  refElevPerKm?: number | null,
): { vals: number[]; comparableCount: number; excludedCount: number } {
  const withEf = easyRuns
    .map((w) => ({
      ef: resolvePositiveEf(w),
      elevPerKm: elevDensityMPerKm(w),
    }))
    .filter((item): item is { ef: number; elevPerKm: number | null } =>
      item.ef != null && Number.isFinite(item.ef) && item.ef > 0);

  if (withEf.length === 0) {
    return { vals: [], comparableCount: 0, excludedCount: 0 };
  }

  const elevSamples = withEf
    .map((item) => item.elevPerKm)
    .filter((v): v is number => v != null);
  const baseline = refElevPerKm ?? medianLower(elevSamples);

  if (baseline == null) {
    return {
      vals: withEf.map((item) => item.ef),
      comparableCount: withEf.length,
      excludedCount: 0,
    };
  }

  const comparable = withEf.filter(
    (item) => item.elevPerKm == null || Math.abs(item.elevPerKm - baseline) <= EF_MAX_GRADE_ELEV_M_PER_KM,
  );
  const excludedCount = withEf.length - comparable.length;

  return {
    vals: comparable.map((item) => item.ef),
    comparableCount: comparable.length,
    excludedCount,
  };
}

/** Hitung persentase kepatuhan jadwal dari sesi yang sudah melewati/selesai evaluasi. */
export function computeProgramCompliancePct(
  plannedSessions: ReadonlyArray<{ status: 'done' | 'missed' | 'upcoming' }>,
): number | null {
  const evaluated = plannedSessions.filter((s) => s.status === 'done' || s.status === 'missed');
  if (evaluated.length === 0) return null;
  const doneCount = evaluated.filter((s) => s.status === 'done').length;
  return Math.round((doneCount / evaluated.length) * 100);
}

/**
 * Keputusan progresi akhir siklus terukur (deterministik):
 * 1. ACWR > 1.30 → Deload (−15% volume).
 * 2. Compliance < 75% atau EF menurun (efDeltaPct < -2%) → Konsolidasi (ulang level).
 * 3. Compliance >= 75%, ACWR <= 1.30, dan EF stabil/naik → Naik Level (+8–10% volume ATAU −5–10 dtk/km pace, 1 variabel saja).
 */
export function evaluateCycleProgression(input: CycleEvaluationInput): CycleProgressionEvaluation {
  const preferred: LevelUpVariable = input.preferredLevelUpVariable ?? 'volume';
  const acwrStr = input.acwrRatio != null && Number.isFinite(input.acwrRatio) ? input.acwrRatio.toFixed(2) : null;
  const compStr = input.compliancePct != null && Number.isFinite(input.compliancePct) ? `${Math.round(input.compliancePct)}%` : 'belum tersedia';
  const efStr = input.efDeltaPct != null && Number.isFinite(input.efDeltaPct)
    ? `${input.efDeltaPct >= 0 ? '+' : ''}${input.efDeltaPct.toFixed(1)}% (${input.efComparableCount} sesi setara)`
    : 'belum cukup pembanding setara';

  const reasons: string[] = [];
  const hasMatureChronic =
    input.ewmaChronic == null ||
    !Number.isFinite(input.ewmaChronic) ||
    input.ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP;
  const acwrOverLimit =
    input.acwrRatio != null &&
    Number.isFinite(input.acwrRatio) &&
    input.acwrRatio > ACWR_SWEET_SPOT_MAX;

  if (hasMatureChronic && acwrOverLimit) {
    reasons.push(`ACWR ${acwrStr} melebihi batas aman ${ACWR_SWEET_SPOT_MAX.toFixed(2)}.`);
    if (input.compliancePct != null) reasons.push(`Kepatuhan jadwal: ${compStr}.`);
    reasons.push(`Tren EF GAP-setara: ${efStr}.`);
    return {
      status: 'deload',
      label: `Deload (−${DELOAD_VOLUME_CUT_PCT}% Volume)`,
      compliancePct: input.compliancePct,
      compliancePassThreshold: COMPLIANCE_PASS_PCT,
      acwrRatio: input.acwrRatio,
      acwrLimit: ACWR_SWEET_SPOT_MAX,
      efDeltaPct: input.efDeltaPct,
      efComparableCount: input.efComparableCount,
      deloadVolumeCutPct: DELOAD_VOLUME_CUT_PCT,
      levelUpVariable: null,
      volumeChangePct: -DELOAD_VOLUME_CUT_PCT,
      paceDeltaSecPerKm: null,
      reasons,
      recommendation: `Turunkan volume mingguan sebesar ${DELOAD_VOLUME_CUT_PCT}% selama 1 minggu pemulihan dan tahan intensitas berat hingga ACWR kembali ke ≤ ${ACWR_SWEET_SPOT_MAX.toFixed(2)}.`,
    };
  }
  if (!hasMatureChronic && acwrOverLimit) {
    reasons.push(`ACWR ${acwrStr} di atas ${ACWR_SWEET_SPOT_MAX.toFixed(2)}, tetapi beban kronis masih rendah (< ${CHRONIC_BASELINE_MIN_TRIMP} TRIMP) sehingga deload ditahan.`);
  }

  const lowCompliance = input.compliancePct == null || !Number.isFinite(input.compliancePct) || input.compliancePct < COMPLIANCE_PASS_PCT;
  const efDeclined = input.efDeltaPct != null && Number.isFinite(input.efDeltaPct) && input.efDeltaPct < EF_DECLINE_PCT;

  if (lowCompliance || efDeclined) {
    if (lowCompliance) {
      reasons.push(`Kepatuhan jadwal ${compStr} berada di bawah syarat minimal ${COMPLIANCE_PASS_PCT}%.`);
    } else {
      reasons.push(`Kepatuhan jadwal memadai (${compStr} ≥ ${COMPLIANCE_PASS_PCT}%).`);
    }
    if (efDeclined) {
      reasons.push(`Tren EF menurun ${input.efDeltaPct!.toFixed(1)}% (di bawah batas ${EF_DECLINE_PCT}%).`);
    } else {
      reasons.push(`Tren EF GAP-setara: ${efStr}.`);
    }
    if (acwrStr != null) reasons.push(`ACWR terjaga di ${acwrStr} (≤ ${ACWR_SWEET_SPOT_MAX.toFixed(2)}).`);

    return {
      status: 'consolidate',
      label: 'Konsolidasi (Ulang Level)',
      compliancePct: input.compliancePct,
      compliancePassThreshold: COMPLIANCE_PASS_PCT,
      acwrRatio: input.acwrRatio,
      acwrLimit: ACWR_SWEET_SPOT_MAX,
      efDeltaPct: input.efDeltaPct,
      efComparableCount: input.efComparableCount,
      deloadVolumeCutPct: null,
      levelUpVariable: null,
      volumeChangePct: 0,
      paceDeltaSecPerKm: null,
      reasons,
      recommendation: 'Ulangi level siklus ini tanpa menaikkan volume ataupun target pace sampai konsistensi ≥ 75% dan efisiensi aerobik stabil kembali.',
    };
  }

  const volBoost = Math.round((LEVEL_UP_VOLUME_PCT_RANGE[0] + LEVEL_UP_VOLUME_PCT_RANGE[1]) / 2); // +9%
  const paceStep = -Math.round((LEVEL_UP_PACE_SEC_RANGE[0] + LEVEL_UP_PACE_SEC_RANGE[1]) / 2); // -8 dtk/km

  reasons.push(`Kepatuhan jadwal ${compStr} memenuhi syarat ≥ ${COMPLIANCE_PASS_PCT}%.`);
  reasons.push(acwrStr != null ? `ACWR ${acwrStr} aman (≤ ${ACWR_SWEET_SPOT_MAX.toFixed(2)}).` : 'Beban ACWR tidak menunjukkan kelelahan berlebih.');
  reasons.push(`Tren EF GAP-setara stabil/meningkat: ${efStr}.`);

  return {
    status: 'level_up',
    label: 'Naik Level',
    compliancePct: input.compliancePct,
    compliancePassThreshold: COMPLIANCE_PASS_PCT,
    acwrRatio: input.acwrRatio,
    acwrLimit: ACWR_SWEET_SPOT_MAX,
    efDeltaPct: input.efDeltaPct,
    efComparableCount: input.efComparableCount,
    deloadVolumeCutPct: null,
    levelUpVariable: preferred,
    volumeChangePct: preferred === 'volume' ? volBoost : null,
    paceDeltaSecPerKm: preferred === 'pace' ? paceStep : null,
    reasons,
    recommendation:
      preferred === 'volume'
        ? `Naikkan volume mingguan +${LEVEL_UP_VOLUME_PCT_RANGE[0]}–${LEVEL_UP_VOLUME_PCT_RANGE[1]}% (rekomendasi +${volBoost}%), dan pertahankan target pace tetap sama (hanya 1 variabel per siklus).`
        : `Percepat target pace −${LEVEL_UP_PACE_SEC_RANGE[0]}–${LEVEL_UP_PACE_SEC_RANGE[1]} dtk/km (rekomendasi ${paceStep} dtk/km), dan pertahankan volume mingguan tetap sama (hanya 1 variabel per siklus).`,
  };
}

/** Ringkas sesi pada jendela waktu (startMs, endMs]. */
export function summarizeWindow(
  workouts: Workout[],
  startMs: number,
  endMs: number,
  windowDays: number,
  refElevPerKm?: number | null,
): PeriodStats {
  const list = workouts.filter(
    (w) =>
      w.workoutType !== 'walk' &&
      Number.isFinite(w.date) &&
      w.date > startMs &&
      w.date <= endMs &&
      Number.isFinite(w.distanceKm) &&
      w.distanceKm > 0 &&
      Number.isFinite(w.durationSec) &&
      w.durationSec > 0,
  );
  const easyRuns = list.filter((w) => LOW_INTENSITY_TYPES.has(w.workoutType));

  const totalKm = list.reduce((s, w) => s + w.distanceKm, 0);
  const totalMin = list.reduce((s, w) => s + w.durationSec / 60, 0);
  const easyMin = easyRuns.reduce((s, w) => s + w.durationSec / 60, 0);

  const efSelected = selectComparableEfSessions(easyRuns, refElevPerKm);

  const driftVals = easyRuns
    .map((w) => cardiacDrift(w.laps, { durationSec: w.durationSec, walkShare: getWorkoutWalkShare(w) }))
    .filter((v): v is number => v != null && Number.isFinite(v));

  const cadVals = list
    .map((w) => w.avgCadence)
    .filter((v): v is number => v != null && v > 0);

  const hrVals = easyRuns
    .map((w) => w.avgHr)
    .filter((v): v is number => v != null && v > 0);

  const vdotVals = list
    .filter((w) => w.distanceKm >= 3 && w.durationSec > 0)
    .map((w) => vdot(w.distanceKm * 1000, w.durationSec))
    .filter((v) => Number.isFinite(v) && v > 0);

  // Pace 0/tidak valid (data rusak) tidak boleh menjadi "pace tercepat".
  const paces = list.map((w) => w.avgPaceSecPerKm).filter((p) => Number.isFinite(p) && p > 0);

  const weeks = Math.max(1, windowDays / 7);
  const easySharePct = totalMin > 0 ? (easyMin / totalMin) * 100 : null;
  const qualitySharePct = easySharePct != null ? Math.max(0, 100 - easySharePct) : null;

  return {
    sessions: list.length,
    totalKm,
    totalMin,
    sessionsPerWeek: list.length / weeks,
    easyAvgPaceSec: avg(
      easyRuns.map((w) => w.avgPaceSecPerKm).filter((p) => Number.isFinite(p) && p > 0),
    ),
    easyAvgHr: avg(hrVals),
    avgEf: avg(efSelected.vals),
    efComparableSessions: efSelected.comparableCount,
    efExcludedOutliers: efSelected.excludedCount,
    avgCadence: avg(cadVals),
    avgDriftPct: avg(driftVals),
    easySharePct,
    qualitySharePct,
    longestKm: list.reduce((m, w) => Math.max(m, w.distanceKm), 0),
    bestPaceSec: paces.length > 0 ? Math.min(...paces) : null,
    bestVdot: vdotVals.length > 0 ? Math.max(...vdotVals) : null,
  };
}

/** Bandingkan `days` hari terakhir dengan `days` hari sebelumnya. */
export function compareProgress(
  workouts: Workout[],
  now: number,
  days: number,
): ProgressComparison {
  const curStart = now - days * DAY_MS;
  const prevStart = curStart - days * DAY_MS;

  const bothEasyElev = workouts
    .filter(
      (w) =>
        w.workoutType !== 'walk' &&
        Number.isFinite(w.date) &&
        w.date > prevStart &&
        w.date <= now &&
        Number.isFinite(w.distanceKm) &&
        w.distanceKm > 0 &&
        Number.isFinite(w.durationSec) &&
        w.durationSec > 0 &&
        LOW_INTENSITY_TYPES.has(w.workoutType),
    )
    .map(elevDensityMPerKm)
    .filter((v): v is number => v != null);
  const refElevPerKm = medianLower(bothEasyElev);

  const current = summarizeWindow(workouts, curStart, now, days, refElevPerKm);
  const previous = summarizeWindow(workouts, prevStart, curStart, days, refElevPerKm);

  const kmDeltaPct =
    previous.totalKm > 0
      ? ((current.totalKm - previous.totalKm) / previous.totalKm) * 100
      : null;

  const efDeltaPct =
    current.avgEf != null && previous.avgEf != null && previous.avgEf > 0
      ? ((current.avgEf - previous.avgEf) / previous.avgEf) * 100
      : null;

  const easyPaceDeltaSec =
    current.easyAvgPaceSec != null && previous.easyAvgPaceSec != null
      ? current.easyAvgPaceSec - previous.easyAvgPaceSec
      : null;

  const hrDeltaBpm =
    current.easyAvgHr != null && previous.easyAvgHr != null
      ? current.easyAvgHr - previous.easyAvgHr
      : null;

  const cadenceDeltaSpm =
    current.avgCadence != null && previous.avgCadence != null
      ? current.avgCadence - previous.avgCadence
      : null;

  // Kesimpulan otomatis 1 kalimat
  let headline =
    current.sessions === 0
      ? `Belum ada sesi tercatat dalam ${days} hari terakhir.`
      : `Tercatat ${current.sessions} sesi (${current.totalKm.toFixed(1)} km) dalam ${days} hari terakhir.`;

  if (efDeltaPct != null && efDeltaPct >= EF_IMPROVEMENT_PCT) {
    const paceExtra =
      easyPaceDeltaSec != null && easyPaceDeltaSec <= -3
        ? ` — pace santai lebih cepat ${Math.abs(Math.round(easyPaceDeltaSec))} dtk/km`
        : '';
    headline = `Efisiensi aerobik naik +${efDeltaPct.toFixed(1)}% dibanding ${days} hari lalu${paceExtra}.`;
  } else if (easyPaceDeltaSec != null && easyPaceDeltaSec <= -4) {
    headline = `Pace lari santai lebih cepat ${Math.abs(Math.round(easyPaceDeltaSec))} dtk/km dibanding periode sebelumnya.`;
  } else if (kmDeltaPct != null && kmDeltaPct >= 10) {
    headline = `Volume jarak meningkat +${kmDeltaPct.toFixed(0)}% dengan konsistensi ${current.sessions} sesi.`;
  } else if (efDeltaPct != null && efDeltaPct < EF_DECLINE_PCT) {
    headline = `Efisiensi aerobik turun ${Math.abs(efDeltaPct).toFixed(1)}% — perhatikan pemulihan dan cuaca lari.`;
  }

  // Evaluasi keseimbangan intensitas 80/20 menggunakan EASY_RATIO_RANGE terpusat
  let intensityStatus: ProgressComparison['intensityStatus'] = 'insufficient';
  let intensityNote = 'Catat minimal 2 sesi untuk melihat proporsi lari santai vs. cepat.';
  const [easyMinPct, easyMaxPct] = EASY_RATIO_RANGE;

  if (current.sessions >= 2 && current.easySharePct != null) {
    if (current.easySharePct >= easyMinPct && current.easySharePct <= easyMaxPct) {
      intensityStatus = 'balanced';
      intensityNote = 'Ideal — mayoritas waktu di zona aerobik santai sehingga pemulihan tetap terjaga.';
    } else if (current.easySharePct < easyMinPct) {
      intensityStatus = 'too_hard';
      intensityNote = 'Porsi lari cepat cukup tinggi — tambahkan Easy Run agar tidak kelelahan menumpuk.';
    } else {
      intensityStatus = 'base_building';
      intensityNote = 'Fokus penuh membangun fondasi aerobik dasar (sangat baik di fase awal program).';
    }
  }

  // Deret data titik per sesi pada periode aktif untuk grafik tren
  const series: ProgressSeriesPoint[] = workouts
    .filter(
      (w) =>
        w.workoutType !== 'walk' &&
        Number.isFinite(w.date) &&
        w.date > curStart &&
        w.date <= now &&
        Number.isFinite(w.distanceKm) &&
        w.distanceKm > 0 &&
        Number.isFinite(w.durationSec) &&
        w.durationSec > 0,
    )
    .sort((a, b) => a.date - b.date)
    .map((w) => {
      const isLow = LOW_INTENSITY_TYPES.has(w.workoutType);
      const elevPerKm = elevDensityMPerKm(w);
      const isEfComparable =
        isLow && (refElevPerKm == null || elevPerKm == null || Math.abs(elevPerKm - refElevPerKm) <= EF_MAX_GRADE_ELEV_M_PER_KM);
      return {
        date: w.date,
        workoutType: w.workoutType,
        distanceKm: w.distanceKm,
        easyPaceSec:
          isLow && Number.isFinite(w.avgPaceSecPerKm) && w.avgPaceSecPerKm > 0
            ? w.avgPaceSecPerKm
            : null,
        ef: isEfComparable ? resolvePositiveEf(w) : null,
        vdotScore: w.distanceKm >= 3 && w.durationSec > 0 ? vdot(w.distanceKm * 1000, w.durationSec) : null,
        driftPct: isLow
          ? cardiacDrift(w.laps, { durationSec: w.durationSec, walkShare: getWorkoutWalkShare(w) })
          : null,
      };
    });

  return {
    days,
    current,
    previous,
    kmDeltaPct,
    efDeltaPct,
    efComparableCurrent: current.efComparableSessions,
    efComparablePrevious: previous.efComparableSessions,
    efComparableTotal: current.efComparableSessions + previous.efComparableSessions,
    efExcludedOutliers: current.efExcludedOutliers + previous.efExcludedOutliers,
    easyPaceDeltaSec,
    hrDeltaBpm,
    cadenceDeltaSpm,
    headline,
    intensityStatus,
    intensityNote,
    series,
  };
}

