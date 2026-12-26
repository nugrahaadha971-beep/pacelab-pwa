// Perhitungan Zone-Weighted TRIMP, EWMA ACWR, Efficiency Factor (EF), dan Aerobic Decoupling V2.
import type { HrMethod, IsoDate, PlanSession, Sex, UserProfile, Workout } from '../types.ts';
import {
  ACWR_HIGH_RISK,
  ACWR_SWEET_SPOT_MAX,
  ACWR_SWEET_SPOT_MIN,
  CHRONIC_BASELINE_MIN_TRIMP,
  DRIFT_MIN_WORK_SEC,
  EF_IMPROVEMENT_PCT,
  MAX_VALID_HR_BPM,
  MIN_VALID_HR_BPM,
} from '../thresholds.ts';

export { CHRONIC_BASELINE_MIN_TRIMP };
import { DAY_MS, safeDivide } from '../core/math.ts';
import { ACWR_MIN_HISTORY_DAYS } from '../core/physiology.ts';
import { getWorkoutWalkShare } from '../core/walkShare.ts';
import { cardiacDrift } from './drift.ts';
import { resolvePositiveEf } from './workloadBase.ts';
import { addDays, dayNum, isoFromLocal } from '../dates.ts';
import {
  clampV2,
  classifyHrZoneIndex,
  ENGINE_V2_WINDOW_DAYS,
  EWMA_LAMBDA_ACUTE,
  EWMA_LAMBDA_CHRONIC,
  resolveHrBoundsV2,
  ZONE_TRIMP_WEIGHTS,
  type EfSeriesPoint,
  type EwmaAcwr7DayProjection,
  type EwmaAcwrZone,
  type EwmaAcwrZoneClassification,
  type EwmaDailyPoint,
  type EwmaSimPoint,
  type WorkloadMetricsV2,
} from './workloadTypes.ts';

export function classifyEwmaAcwrZone(acwr: number | null): EwmaAcwrZoneClassification {
  if (acwr == null || !Number.isFinite(acwr)) {
    return { zone: 'unknown', status: 'unknown', zoneLabel: 'Data belum cukup' };
  }
  if (acwr < ACWR_SWEET_SPOT_MIN) {
    return {
      zone: 'undertraining',
      status: 'undertraining',
      zoneLabel: 'Beban Ringan (< 0,8)',
    };
  }
  if (acwr <= ACWR_SWEET_SPOT_MAX) {
    return {
      zone: 'sweet_spot',
      status: 'sweet_spot',
      zoneLabel: 'Optimal (0,8–1,3)',
    };
  }
  if (acwr <= ACWR_HIGH_RISK) {
    return {
      zone: 'caution',
      status: 'high_fatigue',
      zoneLabel: `Waspada (${ACWR_SWEET_SPOT_MAX.toFixed(1).replace('.', ',')}–${ACWR_HIGH_RISK.toFixed(1).replace('.', ',')})`,
    };
  }
  return {
    zone: 'high_fatigue',
    status: 'high_fatigue',
    zoneLabel: `Risiko Tinggi (> ${ACWR_HIGH_RISK.toFixed(1).replace('.', ',')})`,
  };
}

/**
 * Klasifikasi ACWR yang menghormati batas fondasi kronis (`CHRONIC_BASELINE_MIN_TRIMP` = 30).
 * Saat `chronic < 30` dan zona melebihi sweet spot, kembalikan status `"Membangun Fondasi"`.
 * Catatan: batas 30 bersifat ambang keras (29,9 -> Membangun Fondasi, 30,0 -> zona asli).
 */
export function classifyAcwrWithFloor(
  acwr: number | null,
  chronic: number,
): EwmaAcwrZoneClassification {
  const base = classifyEwmaAcwrZone(acwr);
  if (
    acwr != null &&
    Number.isFinite(acwr) &&
    Number.isFinite(chronic) &&
    chronic < CHRONIC_BASELINE_MIN_TRIMP &&
    (base.zone === 'caution' || base.zone === 'high_fatigue')
  ) {
    return {
      zone: 'sweet_spot',
      status: 'sweet_spot',
      zoneLabel: 'Membangun Fondasi',
    };
  }
  return base;
}

/** Ringkas TRIMP tercatat pada hari ini (memisahkan lari vs jalan kaki). */
export function todayDailyTrimp(input: {
  workouts: ReadonlyArray<Workout>;
  todayIso: IsoDate;
  hrBounds: { restingHr: number; maxHr: number; hrMethod?: HrMethod; sex?: Sex };
  now?: number;
}): { runTrimp: number; walkTrimp: number; totalTrimp: number; hasRecordedRun: boolean } {
  const now = input.now ?? Date.now();
  let runTrimp = 0;
  let walkTrimp = 0;
  for (const w of input.workouts) {
    if (
      !Number.isFinite(w.date) ||
      w.date > now ||
      !Number.isFinite(w.durationSec) ||
      w.durationSec <= 0 ||
      isoFromLocal(w.date) !== input.todayIso
    ) {
      continue;
    }
    const trimp = calcZoneWeightedTrimpV2(w, input.hrBounds);
    if (w.workoutType === 'walk') walkTrimp += trimp;
    else runTrimp += trimp;
  }
  return {
    runTrimp,
    walkTrimp,
    totalTrimp: runTrimp + walkTrimp,
    hasRecordedRun: runTrimp > 0,
  };
}

export function simulateEwma(
  initialAcute: number,
  initialChronic: number,
  dailyTrimps: ReadonlyArray<number>,
): EwmaSimPoint[] {
  let acute = Number.isFinite(initialAcute) ? Math.max(0, initialAcute) : 0;
  let chronic = Number.isFinite(initialChronic) ? Math.max(0, initialChronic) : 0;
  const points: EwmaSimPoint[] = [];

  for (let dayIndex = 0; dayIndex < dailyTrimps.length; dayIndex++) {
    const rawTrimp = dailyTrimps[dayIndex];
    const dailyTrimp = Number.isFinite(rawTrimp) && rawTrimp > 0 ? rawTrimp : 0;

    acute = dailyTrimp * EWMA_LAMBDA_ACUTE + acute * (1 - EWMA_LAMBDA_ACUTE);
    chronic = dailyTrimp * EWMA_LAMBDA_CHRONIC + chronic * (1 - EWMA_LAMBDA_CHRONIC);

    const ewmaAcwr =
      chronic > 0.5 ? Math.round(safeDivide(acute, chronic, 0) * 100) / 100 : null;
    const { zone, zoneLabel } = classifyEwmaAcwrZone(ewmaAcwr);

    points.push({
      dayIndex,
      dailyTrimp: Math.round(dailyTrimp * 10) / 10,
      ewmaAcute: Math.round(acute * 10) / 10,
      ewmaChronic: Math.round(chronic * 10) / 10,
      ewmaAcwr,
      zone,
      zoneLabel,
    });
  }

  return points;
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
  hrBounds: { restingHr: number; maxHr: number; hrMethod?: HrMethod; sex?: Sex },
): number {
  if (!Number.isFinite(w.durationSec) || w.durationSec <= 0) return 0;
  const durationMin = w.durationSec / 60;
  const { restingHr, maxHr, hrMethod, sex } = hrBounds;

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

  const isValidHr = (hr: number | null | undefined): hr is number =>
    hr != null && Number.isFinite(hr) && hr >= MIN_VALID_HR_BPM && hr <= MAX_VALID_HR_BPM;

  if (!weights && Array.isArray(w.intervalLaps) && w.intervalLaps.length >= 2) {
    const acc = [0, 0, 0, 0, 0];
    let totalDur = 0;
    for (const lap of w.intervalLaps) {
      if (isValidHr(lap.avgHr) && Number.isFinite(lap.durationSec) && lap.durationSec > 0) {
        const z = classifyHrZoneIndex(lap.avgHr, restingHr, maxHr, hrMethod);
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
    let totalDur = 0;
    for (const lap of w.laps) {
      if (isValidHr(lap.avgHr) && Number.isFinite(lap.paceSec) && lap.paceSec > 0) {
        const distKm =
          lap.distM != null && Number.isFinite(lap.distM) && lap.distM > 0 ? lap.distM / 1000 : 1;
        const lapDur = lap.paceSec * distKm;
        const z = classifyHrZoneIndex(lap.avgHr, restingHr, maxHr, hrMethod);
        acc[z] += lapDur;
        totalDur += lapDur;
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

  if (!weights && isValidHr(w.avgHr)) {
    const z = classifyHrZoneIndex(w.avgHr, restingHr, maxHr, hrMethod);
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
  const rpeClamped = hasRpe ? clampV2(w.rpe as number, 1, 10) : null;
  const rpeFactor =
    rpeClamped != null
      ? 0.8 + rpeClamped * 0.05
      : w.workoutType === 'interval' || w.workoutType === 'race'
        ? 1.15
        : 1.0;

  // Penyelarasan faktor jenis kelamin terhadap rumus Banister TRIMP:
  // male / omitted = 1.0 (kompatibel mundur), female = rasio Banister (0.86·e^{1.67·dhr}) / (0.64·e^{1.92·dhr})
  let sexFactor = 1.0;
  if (sex === 'female') {
    const ZONE_DHR_MID: readonly [number, number, number, number, number] = [0.55, 0.65, 0.75, 0.85, 0.95];
    const avgDhr =
      weights[0] * ZONE_DHR_MID[0] +
      weights[1] * ZONE_DHR_MID[1] +
      weights[2] * ZONE_DHR_MID[2] +
      weights[3] * ZONE_DHR_MID[3] +
      weights[4] * ZONE_DHR_MID[4];
    const maleCoef = 0.64 * Math.exp(1.92 * avgDhr);
    const femaleCoef = 0.86 * Math.exp(1.67 * avgDhr);
    sexFactor = maleCoef > 0 && Number.isFinite(femaleCoef / maleCoef) ? femaleCoef / maleCoef : 1.0;
  }

  const val = durationMin * weightedZoneMultiplier * rpeFactor * sexFactor;
  return Number.isFinite(val) && val > 0 ? val : 0;
}

export const PLANNED_FALLBACK_MINUTES: Record<Exclude<PlanSession['kind'], 'rest'>, number> = {
  recovery: 25,
  speed: 35,
  long: 50,
  race: 30,
};

export function estimatePlannedSessionTrimpV2(
  session: Pick<PlanSession, 'kind' | 'zone' | 'durationMin' | 'adjDurationMin' | 'distanceKm'>,
  hrBounds: { restingHr: number; maxHr: number; hrMethod?: HrMethod; sex?: Sex },
  easyPaceSecPerKm = 420,
): number {
  if (session.kind === 'rest') return 0;

  const workoutType: Workout['workoutType'] =
    session.kind === 'race'
      ? 'race'
      : session.kind === 'long'
        ? 'long_run'
        : session.kind === 'speed'
          ? session.zone === 'interval'
            ? 'interval'
            : 'tempo'
          : 'easy';

  const rawMin = session.adjDurationMin ?? session.durationMin;
  const safeEasyPace =
    Number.isFinite(easyPaceSecPerKm) && easyPaceSecPerKm > 0 ? easyPaceSecPerKm : 420;
  let durationMin: number;

  if (rawMin != null && Number.isFinite(rawMin) && rawMin > 0) {
    durationMin = rawMin;
  } else if (
    session.distanceKm != null &&
    Number.isFinite(session.distanceKm) &&
    session.distanceKm > 0
  ) {
    durationMin = (session.distanceKm * safeEasyPace) / 60;
  } else {
    durationMin = PLANNED_FALLBACK_MINUTES[session.kind];
  }

  return calcZoneWeightedTrimpV2(
    {
      durationSec: Math.round(durationMin * 60),
      workoutType,
      avgHr: null,
      hrZonePct: undefined,
      laps: [],
      rpe: null,
    },
    hrBounds,
  );
}

function isZone2Or3Run(
  w: Workout,
  hrBounds: { restingHr: number; maxHr: number; hrMethod?: HrMethod },
): boolean {
  if (w.workoutType === 'walk') return false;
  if (w.avgHr != null && Number.isFinite(w.avgHr) && w.avgHr > 0) {
    const z = classifyHrZoneIndex(w.avgHr, hrBounds.restingHr, hrBounds.maxHr, hrBounds.hrMethod);
    return z === 1 || z === 2;
  }
  return w.workoutType === 'easy' || w.workoutType === 'long_run';
}

/**
 * Mesin beban latihan presisi V2:
 * - Zone-Weighted TRIMP + RPE
 * - EWMA ACWR harian (lambda akut = 2/(7+1), kronis = 2/(28+1))
 * - Tren Efficiency Factor (EF) pada sesi Z2–Z3 + Aerobic Decoupling (Pa:Hr) untuk durasi >= DRIFT_MIN_WORK_SEC (20 mnt).
 */
export function calcWorkloadMetricsV2(
  workouts: ReadonlyArray<Workout>,
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod' | 'sex'> | null,
  now = Date.now(),
): WorkloadMetricsV2 {
  const hrBounds = resolveHrBoundsV2(profile, workouts);
  const past = workouts
    .filter((w) => Number.isFinite(w.date) && w.date <= now && Number.isFinite(w.durationSec) && w.durationSec > 0)
    .sort((a, b) => a.date - b.date);

  const todayIso = isoFromLocal(now);
  const firstDate = past.length > 0 ? past[0].date : null;
  const historyDays =
    firstDate != null ? Math.max(1, Math.floor((now - firstDate) / DAY_MS) + 1) : 0;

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

  const ewmaSeries: EwmaDailyPoint[] = [];
  let ewmaAcute = 0;
  let ewmaChronic = 0;

  if (firstDate != null) {
    const firstIso = isoFromLocal(firstDate);
    const maxLookbackIso = addDays(todayIso, -119);
    const simStartIso = dayNum(firstIso) < dayNum(maxLookbackIso) ? maxLookbackIso : firstIso;
    const totalDays = Math.max(1, dayNum(todayIso) - dayNum(simStartIso) + 1);

    const initWindow = Math.min(7, totalDays);
    let initSum = 0;
    for (let k = 0; k < initWindow; k++) {
      initSum += dailyMap.get(addDays(simStartIso, k)) ?? 0;
    }
    const initBaseline = initSum / initWindow;

    for (let i = 0; i < totalDays; i++) {
      const dateIso = addDays(simStartIso, i);
      const dailyTrimp = dailyMap.get(dateIso) ?? 0;

      if (i < initWindow) {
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

  const endClass = classifyAcwrWithFloor(ewmaAcwr, ewmaChronic);
  const zone: EwmaAcwrZone = endClass.zone;
  const status: WorkloadMetricsV2['status'] = endClass.status;
  const zoneLabel = endClass.zoneLabel;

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
    const ef = resolvePositiveEf(w);
    const walkShare = getWorkoutWalkShare(w);
    const drift =
      w.durationSec >= DRIFT_MIN_WORK_SEC && Array.isArray(w.laps) && w.laps.length >= 4
        ? cardiacDrift(w.laps, { durationSec: w.durationSec, walkShare })
        : null;

    if (
      ef != null &&
      w.avgHr != null &&
      Number.isFinite(w.avgHr) &&
      w.avgHr > 0 &&
      isZone2Or3Run(w, hrBounds)
    ) {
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
  const efImproving = efChangePct != null && efChangePct >= EF_IMPROVEMENT_PCT;

  const decouplingList: Array<{ date: number; distanceKm: number; decoupling: number }> = [];
  for (const w of recent56Runs) {
    if (w.durationSec < DRIFT_MIN_WORK_SEC || !Array.isArray(w.laps) || w.laps.length < 4) continue;
    const walkShare = getWorkoutWalkShare(w);
    const d = cardiacDrift(w.laps, { durationSec: w.durationSec, walkShare });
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

/**
 * Proyeksi EWMA ACWR 7 hari ke depan (hari ini s.d. +6 hari) tanpa menghitung ganda hari ini:
 * - Mengambil titik awal EWMA kemarin (`ewmaSeries[len - 2]`).
 * - Untuk hari ini (`offset = 0`), memakai TRIMP tercatat jika sudah ada sesi lari/aktivitas pada `todayIso`,
 *   atau TRIMP sesi terencana bila belum ada.
 * - Untuk +1 s.d. +6 hari, memakai TRIMP sesi terencana (`kind: 'rest'` = 0).
 */
export function projectEwmaAcwr7Days(input: {
  workloadV2?: WorkloadMetricsV2 | null;
  sessions: ReadonlyArray<
    Pick<
      PlanSession,
      'kind' | 'zone' | 'date' | 'durationMin' | 'adjDurationMin' | 'distanceKm' | 'status'
    >
  >;
  workouts: ReadonlyArray<Workout>;
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod' | 'sex'> | null;
  todayIso?: IsoDate;
  targetDate?: IsoDate | null;
  easyPaceSecPerKm?: number;
  now?: number;
}): EwmaAcwr7DayProjection | null {
  const now = input.now ?? Date.now();
  const todayIso = input.todayIso ?? isoFromLocal(now);
  const workload =
    input.workloadV2 ?? calcWorkloadMetricsV2(input.workouts, input.profile, now);

  if (workload.ewmaAcwr == null || workload.ewmaSeries.length === 0) {
    return null;
  }

  const series = workload.ewmaSeries;
  const lastPoint = series[series.length - 1];
  const startPoint =
    series.length >= 2 && lastPoint.dateIso === todayIso
      ? series[series.length - 2]
      : lastPoint;

  const hrBounds = resolveHrBoundsV2(input.profile, input.workouts);

  const todayLoad = todayDailyTrimp({
    workouts: input.workouts,
    todayIso,
    hrBounds,
    now,
  });
  const todayRecordedRunTrimp = todayLoad.runTrimp;
  const todayRecordedWalkTrimp = todayLoad.walkTrimp;

  const plannedByDate = new Map<IsoDate, number>();
  for (const s of input.sessions) {
    if (s.kind === 'rest' || s.status === 'skipped_safe' || s.status === 'missed') continue;
    const est = estimatePlannedSessionTrimpV2(s, hrBounds, input.easyPaceSecPerKm);
    if (est > 0) {
      plannedByDate.set(s.date, (plannedByDate.get(s.date) ?? 0) + est);
    }
  }

  const dailyTrimps: number[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const dateIso = addDays(todayIso, offset);
    if (offset === 0) {
      // Sesi jalan kaki ringan tidak boleh menutupi sesi lari terencana hari ini yang belum dikerjakan
      dailyTrimps.push(
        todayRecordedRunTrimp > 0
          ? todayRecordedRunTrimp + todayRecordedWalkTrimp
          : todayRecordedWalkTrimp + (plannedByDate.get(dateIso) ?? 0),
      );
    } else {
      dailyTrimps.push(plannedByDate.get(dateIso) ?? 0);
    }
  }

  const sim = simulateEwma(startPoint.ewmaAcute, startPoint.ewmaChronic, dailyTrimps);
  const points = sim.map((pt, idx) => ({
    ...pt,
    dateIso: addDays(todayIso, idx),
  }));

  const startAcwr = workload.ewmaAcwr;
  const lastSim = points[points.length - 1];
  const projectedEndAcwr = lastSim?.ewmaAcwr ?? startAcwr;
  const rawTargetOffset = input.targetDate
    ? dayNum(input.targetDate) - dayNum(todayIso)
    : 0;
  const targetOffset =
    rawTargetOffset >= 0 && rawTargetOffset < points.length ? rawTargetOffset : 0;
  const projectedTargetAcwr = points[targetOffset]?.ewmaAcwr ?? projectedEndAcwr;
  const nearTermPeakAcwr = Math.max(
    startAcwr,
    ...points
      .slice(0, targetOffset + 1)
      .map((p) => (p.ewmaAcwr != null ? p.ewmaAcwr : startAcwr)),
  );
  const peakAcwr = Math.max(
    startAcwr,
    ...points.map((p) => (p.ewmaAcwr != null ? p.ewmaAcwr : startAcwr)),
  );
  const endClass = classifyAcwrWithFloor(projectedEndAcwr, lastSim?.ewmaChronic ?? workload.ewmaChronic);

  return {
    startAcwr,
    projectedEndAcwr,
    projectedTargetAcwr,
    targetOffset,
    peakAcwr,
    nearTermPeakAcwr,
    endZone: endClass.zone,
    endZoneLabel: endClass.zoneLabel,
    points,
  };
}

export const WEEKLY_RAMP_GUARD_PCT = 15;

export interface DualGuardAcwrResult {
  peakAcwr: number | null;
  ewmaChronic: number;
  weeklyRampPct: number | null;
  isRealOverload: boolean;
  cautionLowBaseline: boolean;
}

/**
 * Menghitung kenaikan beban terencana 7 hari ke depan (todayIso s.d. +6 hari)
 * terhadap rata-rata beban 2 minggu sebelumnya (-14 s.d. -1 hari).
 */
export function computeWeeklyPlannedRampPct(input: {
  workouts: ReadonlyArray<Workout>;
  sessions: ReadonlyArray<
    Pick<
      PlanSession,
      'kind' | 'zone' | 'date' | 'durationMin' | 'adjDurationMin' | 'distanceKm' | 'status'
    >
  >;
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod' | 'sex'> | null;
  todayIso?: IsoDate;
  easyPaceSecPerKm?: number;
  now?: number;
}): number | null {
  const now = input.now ?? Date.now();
  const todayIso = input.todayIso ?? isoFromLocal(now);
  const todayDn = dayNum(todayIso);
  const hrBounds = resolveHrBoundsV2(input.profile, input.workouts);

  let prior2WeeksTrimp = 0;
  let prior2WeeksDurMin = 0;
  let todayRecordedTrimp = 0;
  let todayRecordedDurMin = 0;

  for (const w of input.workouts) {
    if (!Number.isFinite(w.date) || w.date > now || !Number.isFinite(w.durationSec) || w.durationSec <= 0) {
      continue;
    }
    const iso = isoFromLocal(w.date);
    const dn = dayNum(iso);
    const trimp = calcZoneWeightedTrimpV2(w, hrBounds);
    const durMin = w.durationSec / 60;
    if (dn >= todayDn - 14 && dn <= todayDn - 1) {
      prior2WeeksTrimp += trimp;
      prior2WeeksDurMin += durMin;
    } else if (dn === todayDn) {
      todayRecordedTrimp += trimp;
      todayRecordedDurMin += durMin;
    }
  }

  const plannedByDate = new Map<IsoDate, { trimp: number; durMin: number }>();
  for (const s of input.sessions) {
    if (s.kind === 'rest' || s.status === 'skipped_safe' || s.status === 'missed') continue;
    const dn = dayNum(s.date);
    if (dn < todayDn || dn > todayDn + 6) continue;
    const trimp = estimatePlannedSessionTrimpV2(s, hrBounds, input.easyPaceSecPerKm);
    const rawDur = s.adjDurationMin ?? s.durationMin;
    const durMin =
      rawDur != null && Number.isFinite(rawDur) && rawDur > 0
        ? rawDur
        : s.distanceKm != null && Number.isFinite(s.distanceKm) && s.distanceKm > 0
          ? (s.distanceKm * (input.easyPaceSecPerKm ?? 420)) / 60
          : 0;
    const prev = plannedByDate.get(s.date) ?? { trimp: 0, durMin: 0 };
    plannedByDate.set(s.date, {
      trimp: prev.trimp + trimp,
      durMin: prev.durMin + durMin,
    });
  }

  let upcoming7dTrimp = 0;
  let upcoming7dDurMin = 0;
  for (let offset = 0; offset < 7; offset++) {
    const iso = addDays(todayIso, offset);
    const planned = plannedByDate.get(iso) ?? { trimp: 0, durMin: 0 };
    if (offset === 0) {
      upcoming7dTrimp += todayRecordedTrimp > 0 ? todayRecordedTrimp : planned.trimp;
      upcoming7dDurMin += todayRecordedDurMin > 0 ? todayRecordedDurMin : planned.durMin;
    } else {
      upcoming7dTrimp += planned.trimp;
      upcoming7dDurMin += planned.durMin;
    }
  }

  const MIN_WEEKLY_TRIMP_BASELINE = CHRONIC_BASELINE_MIN_TRIMP * 4;
  const priorAvgTrimp = prior2WeeksTrimp / 2;
  if (priorAvgTrimp > 0.5) {
    const safeDenom = Math.max(priorAvgTrimp, MIN_WEEKLY_TRIMP_BASELINE);
    return Math.round(((upcoming7dTrimp - priorAvgTrimp) / safeDenom) * 1000) / 10;
  }

  const priorAvgDurMin = prior2WeeksDurMin / 2;
  if (priorAvgDurMin > 1) {
    const safeDurDenom = Math.max(priorAvgDurMin, 60);
    return Math.round(((upcoming7dDurMin - priorAvgDurMin) / safeDurDenom) * 1000) / 10;
  }

  return null;
}

export function evaluateDualGuardAcwr(input: {
  peakAcwr: number | null;
  ewmaChronic: number;
  weeklyRampPct: number | null;
}): DualGuardAcwrResult {
  const peakAcwr =
    input.peakAcwr != null && Number.isFinite(input.peakAcwr) ? input.peakAcwr : null;
  const ewmaChronic = Number.isFinite(input.ewmaChronic) ? input.ewmaChronic : 0;
  const weeklyRampPct =
    input.weeklyRampPct != null && Number.isFinite(input.weeklyRampPct)
      ? input.weeklyRampPct
      : null;

  const isHighPeak = peakAcwr != null && peakAcwr > ACWR_HIGH_RISK;
  const hasMatureBaseline = ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP;
  const hasSteepRamp = weeklyRampPct != null && weeklyRampPct > WEEKLY_RAMP_GUARD_PCT;
  const isRealOverload = isHighPeak && hasMatureBaseline;
  const cautionLowBaseline = isHighPeak && (!hasMatureBaseline || hasSteepRamp);

  return {
    peakAcwr,
    ewmaChronic,
    weeklyRampPct,
    isRealOverload,
    cautionLowBaseline,
  };
}

