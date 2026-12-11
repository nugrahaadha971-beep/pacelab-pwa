import type { Activity } from '../parsers/core/activityModel.ts';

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
export function analyzeActivity(activity: Pick<Activity, 'points' | 'maxHr'>, profileMaxHr?: number): ActivityAnalysis {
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
  let hrMax: number | null = activity.maxHr;
  let hasHr = false;

  let runCadWeightSum = 0;
  let runCadWeightSec = 0;
  let runStepWeightSum = 0;
  let runStepWeightSec = 0;
  let runHrWeightSum = 0;
  let runHrWeightSec = 0;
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
    if (b.hr != null) {
      hasHr = true;
      hrMax = Math.max(hrMax ?? 0, b.hr);
    }

    if (b.seg !== a.seg) {
      if (inWalkStreak && hasRun && walkStreakSec >= 10) {
        walkCount++;
      }
      inWalkStreak = false;
      walkStreakSec = 0;
      continue;
    }

    const dt = (b.tMs - a.tMs) / 1000;
    const d = b.distM != null && a.distM != null ? Math.max(0, b.distM - a.distM) : 0;
    const speed = b.speedMs ?? (dt > 0 ? d / dt : 0);
    const isMoving = dt > 0 && speed >= 0.5;
    const cad = b.cadSpm ?? a.cadSpm;
    const hr = b.hr ?? a.hr;
    const rawStep =
      b.stepLengthM ??
      (speed > 0.3 && cad != null && cad > 30 ? speed / (cad / 60) : null);
    const stepM = rawStep != null && rawStep >= 0.3 && rawStep <= 2.8 ? rawStep : null;

    totalDistM += d;
    if (isMoving) {
      movingSec += dt;
      if (cad != null && cad > 0) {
        maxCadence = Math.max(maxCadence ?? 0, cad);
      }
      if (stepM != null) {
        allStepWeightSum += stepM * dt;
        allStepWeightSec += dt;
      }

      const isRun = speed >= 1.8 || (b.cadSpm != null && b.cadSpm >= 135);
      if (isRun) {
        if (inWalkStreak && hasRun && walkStreakSec >= 10) {
          walkCount++;
        }
        inWalkStreak = false;
        walkStreakSec = 0;
        hasRun = true;
        runSec += dt;
        runDistM += d;
        if (cad != null && cad > 0) {
          runCadWeightSum += cad * dt;
          runCadWeightSec += dt;
        }
        if (stepM != null) {
          runStepWeightSum += stepM * dt;
          runStepWeightSec += dt;
        }
        if (hr != null && hr > 0) {
          runHrWeightSum += hr * dt;
          runHrWeightSec += dt;
        }
      } else {
        walkSec += dt;
        walkDistM += d;
        if (hr != null && hr > 0) {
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

  // Distribusi zona HR 60/70/80/90% dari waktu bergerak
  const refMaxHr =
    profileMaxHr && profileMaxHr > 0
      ? Math.max(profileMaxHr, hrMax ?? 0)
      : hrMax != null && hrMax > 0
        ? Math.max(hrMax, 190)
        : null;

  let hrZonePct: [number, number, number, number, number] | undefined;
  if (refMaxHr != null && hasHr) {
    const zoneSec: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    const useMovingOnly = movingSec > 0;
    for (const seg of segments) {
      if (seg.dt <= 0 || seg.hr == null) continue;
      if (useMovingOnly && !seg.moving) continue;
      const frac = seg.hr / refMaxHr;
      const idx = frac < 0.6 ? 0 : frac < 0.7 ? 1 : frac < 0.8 ? 2 : frac < 0.9 ? 3 : 4;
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
  const walkAvgHr = walkHrWeightSec > 0 ? Math.round(walkHrWeightSum / walkHrWeightSec) : null;
  const avgStepLengthM =
    allStepWeightSec > 0 ? Math.round((allStepWeightSum / allStepWeightSec) * 100) / 100 : null;

  return {
    runSec: Math.round(runSec),
    walkSec: Math.round(walkSec),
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
  };
}
