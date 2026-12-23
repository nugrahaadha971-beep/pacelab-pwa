import type { Activity, ActivityPoint } from '../../parsers/core/activityModel.ts';
import { safeDivide } from '../core/math.ts';
import {
  clampInsight,
  FLAT_ENERGY_COST,
  medianVal,
  MIN_INTERVAL_REPS,
  MIN_REST_BOUT_SEC,
  MIN_WORK_BOUT_SEC,
  minettiCost,
  PAUSE_GAP_SEC,
  type ActivityInsights,
  type AnalysisBasis,
  type IntervalBout,
  type IntervalPatternInsight,
  type RawSegment,
} from './activityInsightsTypes.ts';
import {
  analyzeCadence,
  analyzeHrDrift,
  analyzePacing,
  buildBadgesAndSummary,
  buildChartSeries,
  buildSplits,
  detectMixedRunWalk,
  isControlledRunWalk,
} from './activityInsightsMetrics.ts';
import { MAX_VALID_CADENCE_SPM, MAX_VALID_HR_BPM, MIN_VALID_HR_BPM } from '../thresholds.ts';

function sanitizeInsightHr(raw: number | null | undefined): number | null {
  return raw != null && Number.isFinite(raw) && raw >= MIN_VALID_HR_BPM && raw <= MAX_VALID_HR_BPM
    ? raw
    : null;
}

function sanitizeInsightCad(raw: number | null | undefined): number | null {
  return raw != null && Number.isFinite(raw) && raw > 0 && raw <= MAX_VALID_CADENCE_SPM
    ? raw
    : null;
}

export * from './activityInsightsTypes.ts';

function computeSmoothedElevations(pts: ReadonlyArray<ActivityPoint>, cumDistM: number[]): Array<number | null> {
  const n = pts.length;
  const out: Array<number | null> = new Array(n).fill(null);
  const HALF_WINDOW_M = 45;

  for (let i = 0; i < n; i++) {
    if (pts[i].ele == null || !Number.isFinite(pts[i].ele)) continue;
    let sum = 0;
    let count = 0;
    for (let j = i; j >= 0; j--) {
      if (cumDistM[i] - cumDistM[j] > HALF_WINDOW_M) break;
      const e = pts[j].ele;
      if (e != null && Number.isFinite(e)) {
        sum += e;
        count++;
      }
    }
    for (let j = i + 1; j < n; j++) {
      if (cumDistM[j] - cumDistM[i] > HALF_WINDOW_M) break;
      const e = pts[j].ele;
      if (e != null && Number.isFinite(e)) {
        sum += e;
        count++;
      }
    }
    out[i] = count > 0 ? sum / count : pts[i].ele;
  }
  return out;
}

function buildSegments(activity: Activity): { segments: RawSegment[]; movingSec: number; totalDistM: number } {
  const pts = activity.points;
  if (pts.length < 2) {
    return {
      segments: [],
      movingSec: Number.isFinite(activity.movingSec) && activity.movingSec > 0 ? activity.movingSec : 0,
      totalDistM: Number.isFinite(activity.distanceM) && activity.distanceM > 0 ? activity.distanceM : 0,
    };
  }

  const cumDistM: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dt = (b.tMs - a.tMs) / 1000;
    const isBreak = b.seg !== a.seg || !Number.isFinite(dt) || dt <= 0 || dt > PAUSE_GAP_SEC;
    if (isBreak) {
      cumDistM.push(cumDistM[i - 1]);
      continue;
    }
    let d = 0;
    if (b.distM != null && a.distM != null && Number.isFinite(b.distM) && Number.isFinite(a.distM)) {
      d = Math.max(0, b.distM - a.distM);
    } else if (b.speedMs != null && Number.isFinite(b.speedMs) && b.speedMs >= 0) {
      d = b.speedMs * dt;
    }
    cumDistM.push(cumDistM[i - 1] + d);
  }

  const smoothEle = computeSmoothedElevations(pts, cumDistM);
  const startMs = pts[0].tMs;
  const raw: RawSegment[] = [];
  let movingSec = 0;

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dt = (b.tMs - a.tMs) / 1000;
    if (b.seg !== a.seg || !Number.isFinite(dt) || dt <= 0 || dt > PAUSE_GAP_SEC) {
      continue;
    }
    const d = Math.max(0, cumDistM[i] - cumDistM[i - 1]);
    const speedMs = b.speedMs != null && Number.isFinite(b.speedMs) && b.speedMs >= 0 ? b.speedMs : safeDivide(d, dt, 0);
    const moving = speedMs >= 0.5 && d >= 0;
    if (!moving && d === 0) continue;
    if (moving) movingSec += dt;

    const eA = smoothEle[i - 1];
    const eB = smoothEle[i];
    let grade: number | null = null;
    if (eA != null && eB != null && d >= 1) {
      grade = clampInsight((eB - eA) / d, -0.45, 0.45);
    }
    const gapFactor = grade != null ? safeDivide(FLAT_ENERGY_COST, minettiCost(grade), 1) : 1;

    raw.push({
      idx: raw.length,
      startDistM: cumDistM[i - 1],
      endDistM: cumDistM[i],
      startElapsedSec: Math.max(0, (a.tMs - startMs) / 1000),
      d,
      dt,
      moving,
      speedMs,
      smoothedSpeedMs: speedMs,
      grade,
      gapFactor,
      hr: sanitizeInsightHr(b.hr) ?? sanitizeInsightHr(a.hr) ?? null,
      cadSpm: sanitizeInsightCad(b.cadSpm) ?? sanitizeInsightCad(a.cadSpm) ?? null,
      eleStart: a.ele,
      eleEnd: b.ele,
      isWork: moving,
    });
  }

  for (let i = 0; i < raw.length; i++) {
    let timeSum = 0;
    let distSum = 0;
    let tWin = 0;
    for (let j = i; j >= 0 && tWin <= 4; j--) {
      if (Number.isFinite(raw[j].dt) && raw[j].dt > 0 && Number.isFinite(raw[j].d) && raw[j].d >= 0) {
        timeSum += raw[j].dt;
        distSum += raw[j].d;
        tWin += raw[j].dt;
      }
    }
    tWin = 0;
    for (let j = i + 1; j < raw.length && tWin <= 4; j++) {
      if (Number.isFinite(raw[j].dt) && raw[j].dt > 0 && Number.isFinite(raw[j].d) && raw[j].d >= 0) {
        timeSum += raw[j].dt;
        distSum += raw[j].d;
        tWin += raw[j].dt;
      }
    }
    const smoothed = timeSum > 0 ? safeDivide(distSum, timeSum, raw[i].speedMs) : raw[i].speedMs;
    raw[i].smoothedSpeedMs = Number.isFinite(smoothed) && smoothed >= 0 ? smoothed : raw[i].speedMs;
  }

  const totalDistM = cumDistM[cumDistM.length - 1] > 0 ? cumDistM[cumDistM.length - 1] : activity.distanceM;
  const finalMovingSec = movingSec > 0 ? movingSec : activity.movingSec;
  return { segments: raw, movingSec: finalMovingSec, totalDistM };
}

function detectIntervals(segments: RawSegment[]): IntervalPatternInsight {
  const empty: IntervalPatternInsight = {
    detected: false,
    repCount: 0,
    medianWorkSec: null,
    medianRestSec: null,
    workDurationSec: 0,
    restDurationSec: 0,
    bouts: [],
  };
  if (segments.length < 6) return empty;

  const movingSpeeds = segments.filter((s) => s.dt > 0 && s.smoothedSpeedMs > 0.3).map((s) => s.smoothedSpeedMs);
  if (movingSpeeds.length < 6) return empty;

  const sorted = [...movingSpeeds].sort((a, b) => a - b);
  const p10 = sorted[Math.floor(sorted.length * 0.1)];
  const p90 = sorted[Math.floor(sorted.length * 0.9)];
  if (p90 - p10 < 0.25) return empty;

  const n = sorted.length;
  const prefixSum = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i++) prefixSum[i + 1] = prefixSum[i] + sorted[i];
  const totalSum = prefixSum[n];

  let bestVar = -1;
  let bestSplitIdx = Math.floor(n / 2);
  let bestMuLow = p10;
  let bestMuHigh = p90;
  const minClusterCount = Math.max(2, Math.floor(n * 0.08));

  for (let i = minClusterCount; i <= n - minClusterCount; i++) {
    const wLow = i / n;
    const wHigh = (n - i) / n;
    const muLow = prefixSum[i] / i;
    const muHigh = (totalSum - prefixSum[i]) / (n - i);
    const betweenVar = wLow * wHigh * (muHigh - muLow) ** 2;
    if (betweenVar > bestVar) {
      bestVar = betweenVar;
      bestSplitIdx = i;
      bestMuLow = muLow;
      bestMuHigh = muHigh;
    }
  }

  const spread = bestMuHigh - bestMuLow;
  if (spread < 0.25 || bestMuHigh < bestMuLow * 1.22) {
    return empty;
  }

  const threshold = (sorted[bestSplitIdx - 1] + sorted[bestSplitIdx]) / 2;
  const midpoint = (bestMuLow + bestMuHigh) / 2;
  const anchor = (threshold + midpoint) / 2;
  let workEnter = anchor + spread * 0.08;
  let workExit = anchor - spread * 0.08;
  if (workExit >= workEnter) {
    workEnter = anchor + 0.05;
    workExit = anchor - 0.05;
  }

  const states: Array<'work' | 'rest'> = new Array(segments.length);
  let current: 'work' | 'rest' = segments[0].smoothedSpeedMs >= workEnter ? 'work' : 'rest';
  for (let i = 0; i < segments.length; i++) {
    const v = segments[i].smoothedSpeedMs;
    if (current === 'rest' && v >= workEnter) current = 'work';
    else if (current === 'work' && v < workExit) current = 'rest';
    states[i] = current;
  }

  interface RawBout {
    kind: 'work' | 'rest';
    startIdx: number;
    endIdx: number;
    startSec: number;
    durationSec: number;
    distanceM: number;
    hrSum: number;
    hrDt: number;
  }
  const rawBouts: RawBout[] = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const kind = states[i];
    const last = rawBouts[rawBouts.length - 1];
    if (last && last.kind === kind) {
      last.endIdx = i;
      last.durationSec += s.dt;
      last.distanceM += s.d;
      if (s.hr != null && s.hr > 0) {
        last.hrSum += s.hr * s.dt;
        last.hrDt += s.dt;
      }
    } else {
      rawBouts.push({
        kind,
        startIdx: i,
        endIdx: i,
        startSec: s.startElapsedSec,
        durationSec: s.dt,
        distanceM: s.d,
        hrSum: s.hr != null && s.hr > 0 ? s.hr * s.dt : 0,
        hrDt: s.hr != null && s.hr > 0 ? s.dt : 0,
      });
    }
  }

  const merged: RawBout[] = [];
  for (const b of rawBouts) {
    const prev = merged[merged.length - 1];
    if (prev && b.durationSec < 8 && b.kind !== prev.kind) {
      prev.endIdx = b.endIdx;
      prev.durationSec += b.durationSec;
      prev.distanceM += b.distanceM;
      prev.hrSum += b.hrSum;
      prev.hrDt += b.hrDt;
    } else if (prev && prev.kind === b.kind) {
      prev.endIdx = b.endIdx;
      prev.durationSec += b.durationSec;
      prev.distanceM += b.distanceM;
      prev.hrSum += b.hrSum;
      prev.hrDt += b.hrDt;
    } else {
      merged.push({ ...b });
    }
  }

  const workBouts = merged.filter((b) => b.kind === 'work' && b.durationSec >= MIN_WORK_BOUT_SEC);
  const restBouts = merged.filter((b) => b.kind === 'rest' && b.durationSec >= MIN_REST_BOUT_SEC);

  if (workBouts.length < MIN_INTERVAL_REPS || restBouts.length < MIN_INTERVAL_REPS - 1) {
    return empty;
  }

  const workSpeed = safeDivide(
    workBouts.reduce((s, b) => s + b.distanceM, 0),
    workBouts.reduce((s, b) => s + b.durationSec, 0),
    0,
  );
  const restSpeed = safeDivide(
    restBouts.reduce((s, b) => s + b.distanceM, 0),
    restBouts.reduce((s, b) => s + b.durationSec, 0),
    0,
  );
  if (workSpeed <= 0 || workSpeed < restSpeed * 1.22) {
    return empty;
  }

  for (const s of segments) s.isWork = false;
  for (const b of workBouts) {
    for (let idx = b.startIdx; idx <= b.endIdx; idx++) {
      segments[idx].isWork = true;
    }
  }

  const bouts: IntervalBout[] = merged
    .filter((b) => (b.kind === 'work' ? b.durationSec >= MIN_WORK_BOUT_SEC : b.durationSec >= MIN_REST_BOUT_SEC))
    .map((b) => ({
      kind: b.kind,
      startSec: Math.round(b.startSec),
      durationSec: Math.round(b.durationSec),
      distanceM: Math.round(b.distanceM),
      avgPaceSecPerKm: b.distanceM > 10 && b.durationSec > 0 ? safeDivide(b.durationSec * 1000, b.distanceM, 0) : null,
      avgHr: b.hrDt > 0 ? Math.round(safeDivide(b.hrSum, b.hrDt, 0)) : null,
    }));

  const workDurations = workBouts.map((b) => b.durationSec);
  const restDurations = restBouts.map((b) => b.durationSec);
  const medWork = medianVal(workDurations);
  const medRest = medianVal(restDurations);

  return {
    detected: true,
    repCount: workBouts.length,
    medianWorkSec: medWork != null ? Math.round(medWork) : null,
    medianRestSec: medRest != null ? Math.round(medRest) : null,
    workDurationSec: Math.round(workDurations.reduce((a, b) => a + b, 0)),
    restDurationSec: Math.round(restDurations.reduce((a, b) => a + b, 0)),
    bouts,
  };
}

/**
 * Membangun ringkasan analitik sesi mendalam dari `Activity`:
 * split per km, GAP (Minetti 2002), strategi pacing, drift HR (decoupling),
 * deteksi pola interval/kerja-istirahat, kadens, dan deret grafik.
 */
export function buildActivityInsights(activity: Activity): ActivityInsights {
  const { segments, movingSec, totalDistM } = buildSegments(activity);
  const safeDistM = Number.isFinite(totalDistM) && totalDistM > 0 ? totalDistM : activity.distanceM;
  const safeMovingSec = Number.isFinite(movingSec) && movingSec > 0 ? movingSec : activity.movingSec;
  const distanceKm = Math.round(safeDivide(safeDistM, 1000, 0) * 100) / 100;
  const avgPaceSecPerKm = safeDivide(safeMovingSec * 1000, safeDistM, 0);

  const intervals = detectIntervals(segments);
  const analysisBasis: AnalysisBasis = intervals.detected ? 'work_only' : 'all_moving';
  const mixedRunWalk = analysisBasis === 'all_moving' ? detectMixedRunWalk(segments) : false;
  const controlledRunWalk = analysisBasis === 'work_only' ? isControlledRunWalk(segments, intervals) : true;

  const workDistM = intervals.detected ? segments.reduce((s, x) => (x.isWork ? s + x.d : s), 0) : 0;
  const workDurSec = intervals.detected ? segments.reduce((s, x) => (x.isWork ? s + x.dt : s), 0) : 0;
  const rawWorkPace = workDistM > 0 && workDurSec > 0 ? safeDivide(workDurSec * 1000, workDistM, 0) : 0;
  const workPaceSecPerKm = rawWorkPace > 0 && Number.isFinite(rawWorkPace) ? Math.round(rawWorkPace) : null;

  const splits = buildSplits(activity, segments);
  const pacing = analyzePacing(segments, analysisBasis, mixedRunWalk);
  const hrDrift = analyzeHrDrift(segments, analysisBasis, mixedRunWalk, controlledRunWalk);
  const cadence = analyzeCadence(activity, segments, analysisBasis);
  const chartSeries = buildChartSeries(segments, splits);

  const gapTotalWeighted = segments.reduce((s, x) => (x.moving ? s + x.dt * x.gapFactor : s), 0);
  const gapDist = segments.reduce((s, x) => (x.moving ? s + x.d : s), 0);
  const avgGapSecPerKm =
    gapDist > 0 && gapTotalWeighted > 0
      ? Math.round(safeDivide(gapTotalWeighted * 1000, gapDist, avgPaceSecPerKm))
      : avgPaceSecPerKm > 0
        ? Math.round(avgPaceSecPerKm)
        : null;

  const { badges, summary } = buildBadgesAndSummary(
    distanceKm,
    avgPaceSecPerKm,
    avgGapSecPerKm,
    pacing,
    hrDrift,
    intervals,
    cadence,
  );

  return {
    source: activity.source,
    deviceName: activity.deviceName,
    distanceKm,
    movingSec: Math.round(safeMovingSec),
    elapsedSec: Number.isFinite(activity.elapsedSec) ? Math.round(activity.elapsedSec) : Math.round(safeMovingSec),
    avgPaceSecPerKm: avgPaceSecPerKm > 0 ? Math.round(avgPaceSecPerKm) : 0,
    workPaceSecPerKm,
    avgGapSecPerKm,
    avgHr: activity.avgHr,
    maxHr: activity.maxHr,
    elevationGainM: activity.elevationGainM,
    analysisBasis,
    pacing,
    hrDrift,
    intervals,
    cadence,
    splits,
    chartSeries,
    badges,
    summary,
  };
}
