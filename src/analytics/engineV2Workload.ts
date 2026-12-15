// Perhitungan Zone-Weighted TRIMP, EWMA ACWR, Efficiency Factor (EF), dan Aerobic Decoupling V2.
import type { UserProfile, Workout } from './types.ts';
import { ACWR_SWEET_SPOT_MAX, ACWR_SWEET_SPOT_MIN } from './thresholds.ts';
import {
  ACWR_MIN_HISTORY_DAYS,
  cardiacDrift,
  DAY_MS,
  efficiencyFactor,
  safeDivide,
} from './workload.ts';
import { addDays, dayNum, isoFromLocal } from '../plans/scheduleDates.ts';
import type { IsoDate } from '../plans/schedule.ts';
import {
  clampV2,
  classifyHrZoneIndex,
  ENGINE_V2_WINDOW_DAYS,
  EWMA_LAMBDA_ACUTE,
  EWMA_LAMBDA_CHRONIC,
  resolveHrBoundsV2,
  ZONE_TRIMP_WEIGHTS,
  type EfSeriesPoint,
  type EwmaAcwrZone,
  type EwmaDailyPoint,
  type WorkloadMetricsV2,
} from './engineV2Types.ts';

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
  const rpeClamped = hasRpe ? clampV2(w.rpe as number, 1, 10) : null;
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
    return z === 1 || z === 2;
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
      zoneLabel = 'Lonjakan Beban (> 1,5)';
    }
  }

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
