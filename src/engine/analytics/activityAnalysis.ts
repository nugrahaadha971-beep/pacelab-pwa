import type { Activity } from '../../parsers/core/activityModel.ts';
import type { HrMethod } from '../types.ts';
import { PAUSE_GAP_SEC } from './activityInsightsTypes.ts';
import { classifyHrZoneIndex } from './workloadTypes.ts';
import {
  DEFAULT_MAX_HR,
  MAX_VALID_CADENCE_SPM,
  MAX_VALID_HR_BPM,
  MIN_RUN_PHASE_SEC,
  MIN_VALID_HR_BPM,
  RUN_MIN_CADENCE_SPM,
  RUN_MIN_SPEED_MS,
} from '../thresholds.ts';

export interface ActivityHrOptions {
  restingHr?: number | null;
  hrMethod?: HrMethod;
}

function isValidHr(hr: number | null | undefined): hr is number {
  return hr != null && Number.isFinite(hr) && hr >= MIN_VALID_HR_BPM && hr <= MAX_VALID_HR_BPM;
}

function sanitizeHrPeak(rawMax: number | null, validHrSeries: number[]): number | null {
  const sorted = [...validHrSeries].sort((a, b) => a - b);
  const pRef = sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length >= 20 ? 0.99 : 0.75) * (sorted.length - 1))))]
    : null;
  let ptMax: number | null = null;
  if (validHrSeries.length > 0) {
    const filtered = validHrSeries.filter((hr, i) => {
      if (validHrSeries.length < 4 || pRef == null) return true;
      if (hr <= pRef + 12) return true;
      const prev = i > 0 ? validHrSeries[i - 1] : null;
      const next = i < validHrSeries.length - 1 ? validHrSeries[i + 1] : null;
      return (prev != null && Math.abs(hr - prev) <= 10) || (next != null && Math.abs(hr - next) <= 10);
    });
    if (filtered.length > 0) ptMax = Math.max(...filtered);
  }
  const cleanRaw = isValidHr(rawMax) ? rawMax : null;
  if (
    cleanRaw != null &&
    pRef != null &&
    ptMax != null &&
    validHrSeries.length >= 4 &&
    cleanRaw > ptMax + 10 &&
    cleanRaw > pRef + 15
  ) {
    return ptMax;
  }
  return cleanRaw ?? ptMax;
}

export interface ActivityAnalysis {
  runSec: number;
  walkSec: number;
  walkCount: number;
  runPaceSecPerKm: number | null;
  splitRatio?: number;
  hrZonePct?: [number, number, number, number, number];
  maxCadence?: number | null;
  avgStepLengthM?: number | null;
  runAvgCadence?: number | null;
  runAvgStepLengthM?: number | null;
  runAvgHr?: number | null;
  runEfficiencyFactor?: number | null;
  walkPaceSecPerKm?: number | null;
  walkAvgHr?: number | null;
  walkAvgCadence?: number | null;
  walkAvgStepLengthM?: number | null;
}

function computeHrZonePct(
  zoneSec: [number, number, number, number, number],
): [number, number, number, number, number] | undefined {
  const total = zoneSec[0] + zoneSec[1] + zoneSec[2] + zoneSec[3] + zoneSec[4];
  if (total <= 0) return undefined;
  const pcts = zoneSec.map((s) => Math.round((s / total) * 100)) as [number, number, number, number, number];
  const diff = 100 - (pcts[0] + pcts[1] + pcts[2] + pcts[3] + pcts[4]);
  if (diff !== 0) {
    let maxIdx = 0;
    for (let i = 1; i < 5; i++) {
      if (zoneSec[i] > zoneSec[maxIdx]) maxIdx = i;
    }
    pcts[maxIdx] = Math.max(0, pcts[maxIdx] + diff);
  }
  return pcts;
}

/**
 * Menghitung metrik lari/jalan aktif (kadens, panjang langkah, HR, EF lari),
 * distribusi zona HR (60/70/80/90% HR maks), dan split strategi berbasis jarak dari deret `ActivityPoint`.
 */
export function analyzeActivity(
  activity: Pick<Activity, 'points' | 'maxHr'> & { movingSec?: number },
  profileMaxHr?: number,
  hrOpts?: ActivityHrOptions,
): ActivityAnalysis {
  const pts = activity.points;
  if (pts.length < 2) {
    return {
      runSec: 0,
      walkSec: 0,
      walkCount: 0,
      runPaceSecPerKm: null,
    };
  }

  let runSec = 0;
  let walkSec = 0;
  let runDistM = 0;
  let walkDistM = 0;
  let walkCount = 0;
  let hasRun = false;
  let inWalkStreak = false;
  let walkStreakSec = 0;
  let movingSec = 0;
  let totalDistM = 0;
  const validHrSeries: number[] = [];
  if (isValidHr(pts[0].hr)) validHrSeries.push(pts[0].hr);
  let hasHr = isValidHr(pts[0].hr);

  let runCadWeightSum = 0;
  let runCadWeightSec = 0;
  let runStepWeightSum = 0;
  let runStepWeightSec = 0;
  let runHrWeightSum = 0;
  let runHrWeightSec = 0;
  let walkCadWeightSum = 0;
  let walkCadWeightSec = 0;
  let walkStepWeightSum = 0;
  let walkStepWeightSec = 0;
  let walkHrWeightSum = 0;
  let walkHrWeightSec = 0;
  let allStepWeightSum = 0;
  let allStepWeightSec = 0;
  let maxCadence: number | null = null;

  interface Segment {
    d: number;
    dt: number;
    moving: boolean;
    hr: number | null;
  }
  const segments: Segment[] = [];

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (isValidHr(b.hr)) {
      hasHr = true;
      validHrSeries.push(b.hr);
    }

    const dt = (b.tMs - a.tMs) / 1000;
    if (b.seg !== a.seg || !Number.isFinite(dt) || dt <= 0 || dt > PAUSE_GAP_SEC) {
      if (inWalkStreak && hasRun && walkStreakSec >= 10) {
        walkCount++;
      }
      inWalkStreak = false;
      walkStreakSec = 0;
      continue;
    }

    const hasDist = b.distM != null && a.distM != null;
    const d = hasDist ? Math.max(0, (b.distM as number) - (a.distM as number)) : 0;
    const speed = b.speedMs ?? (dt > 0 ? d / dt : 0);
    const isMoving = dt > 0 && speed >= 0.5;
    const cad = b.cadSpm ?? a.cadSpm;
    const hr = isValidHr(b.hr) ? b.hr : isValidHr(a.hr) ? a.hr : null;
    const rawStep =
      b.stepLengthM ??
      (speed > 0.3 && cad != null && cad > 30 ? speed / (cad / 60) : null);
    const maxStepM = speed > 0.3 ? Math.min(2.8, Math.max(0.85, speed * 0.5 + 0.35)) : 2.8;
    const minStepM = speed > 0.3 ? Math.max(0.3, speed * 0.25) : 0.3;
    const stepM =
      rawStep != null && Number.isFinite(rawStep) && rawStep >= minStepM && rawStep <= maxStepM
        ? rawStep
        : null;

    totalDistM += d;
    if (isMoving) {
      movingSec += dt;
      if (cad != null && cad > 0 && cad <= MAX_VALID_CADENCE_SPM) {
        maxCadence = Math.max(maxCadence ?? 0, cad);
      }
      if (stepM != null) {
        allStepWeightSum += stepM * dt;
        allStepWeightSec += dt;
      }

      const isRun = speed >= RUN_MIN_SPEED_MS || (b.cadSpm != null && b.cadSpm >= RUN_MIN_CADENCE_SPM);
      if (isRun) {
        if (inWalkStreak && hasRun && walkStreakSec >= 10) {
          walkCount++;
        }
        inWalkStreak = false;
        walkStreakSec = 0;
        hasRun = true;
        if (hasDist) {
          runSec += dt;
          runDistM += d;
        }
        if (cad != null && cad > 0) {
          runCadWeightSum += cad * dt;
          runCadWeightSec += dt;
        }
        if (stepM != null) {
          runStepWeightSum += stepM * dt;
          runStepWeightSec += dt;
        }
        if (isValidHr(hr)) {
          runHrWeightSum += hr * dt;
          runHrWeightSec += dt;
        }
      } else {
        walkSec += dt;
        walkDistM += d;
        if (cad != null && cad > 0) {
          walkCadWeightSum += cad * dt;
          walkCadWeightSec += dt;
        }
        if (stepM != null) {
          walkStepWeightSum += stepM * dt;
          walkStepWeightSec += dt;
        }
        if (isValidHr(hr)) {
          walkHrWeightSum += hr * dt;
          walkHrWeightSec += dt;
        }
        if (hasRun) {
          inWalkStreak = true;
          walkStreakSec += dt;
        }
      }
    }

    segments.push({ d, dt, moving: isMoving, hr });
  }

  if (inWalkStreak && hasRun && walkStreakSec >= 10) {
    walkCount++;
  }

  if (runSec > 0 && runSec < MIN_RUN_PHASE_SEC) {
    walkSec += runSec;
    walkDistM += runDistM;
    walkCadWeightSum += runCadWeightSum;
    walkCadWeightSec += runCadWeightSec;
    walkStepWeightSum += runStepWeightSum;
    walkStepWeightSec += runStepWeightSec;
    walkHrWeightSum += runHrWeightSum;
    walkHrWeightSec += runHrWeightSec;

    runSec = 0;
    runDistM = 0;
    runCadWeightSum = 0;
    runCadWeightSec = 0;
    runStepWeightSum = 0;
    runStepWeightSec = 0;
    runHrWeightSum = 0;
    runHrWeightSec = 0;
    walkCount = 0;
  }

  // Split ratio berbasis jarak: pace paruh kedua dibagi pace paruh pertama
  let splitRatio: number | undefined;
  if (totalDistM >= 200) {
    const halfDist = totalDistM / 2;
    let cumDist = 0;
    let firstDist = 0;
    let firstTime = 0;
    let secondDist = 0;
    let secondTime = 0;
    const useMovingOnly = movingSec > 0;

    for (const seg of segments) {
      if (seg.dt <= 0 || seg.d <= 0) continue;
      const segTime = !useMovingOnly || seg.moving ? seg.dt : 0;
      const prevCum = cumDist;
      const nextCum = cumDist + seg.d;
      if (nextCum <= halfDist) {
        firstDist += seg.d;
        firstTime += segTime;
      } else if (prevCum >= halfDist) {
        secondDist += seg.d;
        secondTime += segTime;
      } else {
        const ratioFirst = (halfDist - prevCum) / seg.d;
        const ratioSecond = 1 - ratioFirst;
        firstDist += seg.d * ratioFirst;
        firstTime += segTime * ratioFirst;
        secondDist += seg.d * ratioSecond;
        secondTime += segTime * ratioSecond;
      }
      cumDist = nextCum;
    }

    if (firstDist > 0 && secondDist > 0 && firstTime > 0 && secondTime > 0) {
      const pace1 = firstTime / (firstDist / 1000);
      const pace2 = secondTime / (secondDist / 1000);
      if (pace1 > 0 && Number.isFinite(pace2 / pace1)) {
        splitRatio = Math.round((pace2 / pace1) * 1000) / 1000;
      }
    }
  }

  // Distribusi zona HR mengikuti Karvonen HRR bila restingHr & hrMethod tersedia; fallback ke %HRmaks
  const hrMax = sanitizeHrPeak(activity.maxHr, validHrSeries);
  const cleanProfileMax = isValidHr(profileMaxHr) ? profileMaxHr : null;
  const refMaxHr =
    cleanProfileMax != null
      ? cleanProfileMax
      : hrMax != null
        ? Math.max(hrMax, DEFAULT_MAX_HR)
        : null;

  const hrMethod: HrMethod = hrOpts?.hrMethod === 'hrmax' ? 'hrmax' : 'hrr';
  const restingHr =
    hrMethod !== 'hrmax' &&
    hrOpts?.restingHr != null &&
    Number.isFinite(hrOpts.restingHr) &&
    hrOpts.restingHr >= MIN_VALID_HR_BPM &&
    refMaxHr != null &&
    hrOpts.restingHr < refMaxHr
      ? hrOpts.restingHr
      : 0;
  const effectiveMethod: HrMethod = restingHr > 0 ? hrMethod : 'hrmax';

  let hrZonePct: [number, number, number, number, number] | undefined;
  if (refMaxHr != null && hasHr) {
    const zoneSec: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    const useMovingOnly = movingSec > 0;
    for (const seg of segments) {
      if (seg.dt <= 0 || !isValidHr(seg.hr)) continue;
      if (useMovingOnly && !seg.moving) continue;
      const idx = classifyHrZoneIndex(seg.hr, restingHr, refMaxHr, effectiveMethod);
      zoneSec[idx] += seg.dt;
    }
    hrZonePct = computeHrZonePct(zoneSec);
  }

  const runPaceSecPerKm = runDistM > 0 ? runSec / (runDistM / 1000) : null;
  const runAvgCadence = runCadWeightSec > 0 ? Math.round(runCadWeightSum / runCadWeightSec) : null;
  const runAvgStepLengthM =
    runStepWeightSec > 0
      ? Math.round((runStepWeightSum / runStepWeightSec) * 100) / 100
      : runPaceSecPerKm != null && runAvgCadence != null && runAvgCadence > 0
        ? Math.round(((1000 / runPaceSecPerKm) / (runAvgCadence / 60)) * 100) / 100
        : null;
  const runAvgHr = runHrWeightSec > 0 ? Math.round(runHrWeightSum / runHrWeightSec) : null;
  const runSpeedMetersPerMin = runSec > 0 && runDistM > 0 ? runDistM / (runSec / 60) : null;
  const runEfficiencyFactor =
    runSpeedMetersPerMin != null && runAvgHr != null && runAvgHr > 0
      ? Math.round((runSpeedMetersPerMin / runAvgHr) * 1000) / 1000
      : null;

  const walkPaceSecPerKm = walkDistM > 0 ? walkSec / (walkDistM / 1000) : null;
  const walkAvgCadence = walkCadWeightSec > 0 ? Math.round(walkCadWeightSum / walkCadWeightSec) : null;
  const walkAvgStepLengthM =
    walkStepWeightSec > 0
      ? Math.round((walkStepWeightSum / walkStepWeightSec) * 100) / 100
      : walkPaceSecPerKm != null && walkAvgCadence != null && walkAvgCadence > 0
        ? Math.round(((1000 / walkPaceSecPerKm) / (walkAvgCadence / 60)) * 100) / 100
        : null;
  const walkAvgHr = walkHrWeightSec > 0 ? Math.round(walkHrWeightSum / walkHrWeightSec) : null;
  const avgStepLengthM =
    allStepWeightSec > 0 ? Math.round((allStepWeightSum / allStepWeightSec) * 100) / 100 : null;

  let finalRunSec = Math.round(runSec);
  let finalWalkSec = Math.round(walkSec);
  const maxDurSec =
    activity.movingSec != null && Number.isFinite(activity.movingSec) && activity.movingSec > 0
      ? Math.round(activity.movingSec)
      : null;
  if (maxDurSec != null && finalRunSec + finalWalkSec > maxDurSec) {
    if (finalRunSec === 0) {
      finalWalkSec = maxDurSec;
    } else if (finalWalkSec === 0) {
      finalRunSec = maxDurSec;
    } else {
      const scale = maxDurSec / (finalRunSec + finalWalkSec);
      finalRunSec = Math.floor(finalRunSec * scale);
      finalWalkSec = Math.min(finalWalkSec, maxDurSec - finalRunSec);
    }
  }

  return {
    runSec: finalRunSec,
    walkSec: finalWalkSec,
    walkCount,
    runPaceSecPerKm,
    ...(splitRatio != null ? { splitRatio } : {}),
    ...(hrZonePct ? { hrZonePct } : {}),
    ...(maxCadence != null ? { maxCadence: Math.round(maxCadence) } : {}),
    ...(avgStepLengthM != null ? { avgStepLengthM } : {}),
    ...(runAvgCadence != null ? { runAvgCadence } : {}),
    ...(runAvgStepLengthM != null ? { runAvgStepLengthM } : {}),
    ...(runAvgHr != null ? { runAvgHr } : {}),
    ...(runEfficiencyFactor != null ? { runEfficiencyFactor } : {}),
    ...(walkPaceSecPerKm != null ? { walkPaceSecPerKm } : {}),
    ...(walkAvgHr != null ? { walkAvgHr } : {}),
    ...(walkAvgCadence != null ? { walkAvgCadence } : {}),
    ...(walkAvgStepLengthM != null ? { walkAvgStepLengthM } : {}),
  };
}
