import type { Activity, ActivityPoint, CadenceUnit } from '../parsers/core/activityModel.ts';
import { safeDivide } from './workload.ts';
import {
  BIMODAL_SPEED_RATIO,
  DRIFT_GOOD_MAX_PCT,
  DRIFT_MIN_WORK_SEC,
  DRIFT_MODERATE_MAX_PCT,
  PACING_NEGATIVE_PCT,
  PACING_SLOW_PCT,
  WALK_PAUSE_SPEED_RATIO,
} from './thresholds.ts';

export const PAUSE_GAP_SEC = 30;
export const MIN_WORK_HR_SEC = DRIFT_MIN_WORK_SEC; // minimal 20 menit (1200 dtk) data kerja dengan HR untuk menilai drift
export const MIN_INTERVAL_REPS = 3;
export const MIN_WORK_BOUT_SEC = 20;
export const MIN_REST_BOUT_SEC = 15;
const FLAT_ENERGY_COST = 3.6; // J/kg/m (Minetti et al., 2002)

export type PacingLabel = 'negative' | 'even' | 'positive' | 'uncertain' | 'insufficient';
export type HrDriftStatus = 'good' | 'moderate' | 'high' | 'uncertain' | 'insufficient';
export type HrDriftReason = 'short_duration' | 'high_intensity_interval' | 'mixed_run_walk';
export type AnalysisBasis = 'work_only' | 'all_moving';

export interface ActivitySplitInsight {
  km: number;
  distanceM: number;
  durationSec: number;
  paceSecPerKm: number;
  gapSecPerKm: number | null;
  avgHr: number | null;
  elevGainM: number | null;
  cadenceSpm: number | null;
}

export interface PacingInsight {
  label: PacingLabel;
  firstHalfGapSecPerKm: number | null;
  secondHalfGapSecPerKm: number | null;
  diffPct: number | null; // negatif = paruh kedua lebih cepat
  basis: AnalysisBasis;
}

export interface HrDriftInsight {
  status: HrDriftStatus;
  driftPct: number | null; // positif = EF turun (HR naik relatif ke kecepatan); negatif = EF membaik
  firstHalfEf: number | null;
  secondHalfEf: number | null;
  workHrSec: number;
  basis: AnalysisBasis;
  reason?: HrDriftReason;
}

export interface IntervalBout {
  kind: 'work' | 'rest';
  startSec: number;
  durationSec: number;
  distanceM: number;
  avgPaceSecPerKm: number | null;
  avgHr: number | null;
}

export interface IntervalPatternInsight {
  detected: boolean;
  repCount: number;
  medianWorkSec: number | null;
  medianRestSec: number | null;
  workDurationSec: number;
  restDurationSec: number;
  bouts: IntervalBout[];
}

export interface CadenceInsight {
  avgSpm: number | null;
  maxSpm: number | null;
  unit: CadenceUnit;
  basis: AnalysisBasis;
}

export interface ActivityChartPoint {
  idx: number;
  km: number;
  timeMin: number;
  label: string;
  paceSecPerKm: number | null;
  gapSecPerKm: number | null;
  hr: number | null;
  eleM: number | null;
  cadenceSpm: number | null;
}

export interface ActivityInsightBadge {
  key: 'pacing' | 'drift' | 'pattern' | 'basis';
  label: string;
  tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral';
}

export interface ActivityInsights {
  source: 'fit' | 'gpx';
  deviceName: string | null;
  distanceKm: number;
  movingSec: number;
  elapsedSec: number;
  avgPaceSecPerKm: number;
  workPaceSecPerKm: number | null;
  avgGapSecPerKm: number | null;
  avgHr: number | null;
  maxHr: number | null;
  elevationGainM: number | null;
  analysisBasis: AnalysisBasis;
  pacing: PacingInsight;
  hrDrift: HrDriftInsight;
  intervals: IntervalPatternInsight;
  cadence: CadenceInsight;
  splits: ActivitySplitInsight[];
  chartSeries: ActivityChartPoint[];
  badges: ActivityInsightBadge[];
  summary: string;
}

interface RawSegment {
  idx: number;
  startDistM: number;
  endDistM: number;
  startElapsedSec: number;
  d: number;
  dt: number;
  moving: boolean;
  speedMs: number;
  smoothedSpeedMs: number;
  grade: number | null;
  gapFactor: number;
  hr: number | null;
  cadSpm: number | null;
  eleStart: number | null;
  eleEnd: number | null;
  isWork: boolean;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const median = (vals: number[]): number | null => {
  if (vals.length === 0) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * Biaya energi berlari Minetti et al. (2002) dalam J/kg/m.
 * Kemiringan dibatasi ±45% (-0,45 s.d. +0,45) untuk mencegah artefak GPS.
 */
export function minettiCost(grade: number): number {
  if (!Number.isFinite(grade)) return FLAT_ENERGY_COST;
  const i = clamp(grade, -0.45, 0.45);
  const cost =
    155.4 * i ** 5 -
    30.4 * i ** 4 -
    43.3 * i ** 3 +
    46.3 * i ** 2 +
    19.5 * i +
    FLAT_ENERGY_COST;
  return Number.isFinite(cost) && cost > 0.5 ? cost : FLAT_ENERGY_COST;
}

/** Hitung GAP (detik/km) dari pace aktual (detik/km) dan kemiringan tanjakan/turunan. */
export function gradeAdjustedPace(paceSecPerKm: number, grade: number | null): number {
  if (!Number.isFinite(paceSecPerKm) || paceSecPerKm <= 0) return 0;
  if (grade == null || !Number.isFinite(grade)) return paceSecPerKm;
  const cr = minettiCost(grade);
  const adjusted = paceSecPerKm * safeDivide(FLAT_ENERGY_COST, cr, 1);
  return Number.isFinite(adjusted) && adjusted > 0 ? adjusted : paceSecPerKm;
}

const fmtPaceShort = (sec: number | null): string => {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return '–';
  const rounded = Math.round(sec);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`;
};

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

  // Hitung jarak kumulatif aman per titik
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
    // Jeda > 30 detik atau pergantian segmen tidak dihitung sebagai waktu bergerak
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
      grade = clamp((eB - eA) / d, -0.45, 0.45);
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
      hr: b.hr ?? a.hr ?? null,
      cadSpm: b.cadSpm ?? a.cadSpm ?? null,
      eleStart: a.ele,
      eleEnd: b.ele,
      isWork: moving,
    });
  }

  // Haluskan kecepatan untuk deteksi pola interval/kerja-istirahat (jendela ±4 detik)
  for (let i = 0; i < raw.length; i++) {
    let timeSum = 0;
    let distSum = 0;
    let tWin = 0;
    for (let j = i; j >= 0 && tWin <= 4; j--) {
      timeSum += raw[j].dt;
      distSum += raw[j].d;
      tWin += raw[j].dt;
    }
    tWin = 0;
    for (let j = i + 1; j < raw.length && tWin <= 4; j++) {
      timeSum += raw[j].dt;
      distSum += raw[j].d;
      tWin += raw[j].dt;
    }
    raw[i].smoothedSpeedMs = timeSum > 0 ? safeDivide(distSum, timeSum, raw[i].speedMs) : raw[i].speedMs;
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

  // Cari ambang pemisah dua klaster kecepatan (Otsu 1D) agar rasio kerja:istirahat apa pun
  // (mis. 60:20 dtk / 25% istirahat) dan interval dengan negative split tetap terpisah rapi.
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

  // Klasifikasi per segmen memakai histeresis
  const states: Array<'work' | 'rest'> = new Array(segments.length);
  let current: 'work' | 'rest' = segments[0].smoothedSpeedMs >= workEnter ? 'work' : 'rest';
  for (let i = 0; i < segments.length; i++) {
    const v = segments[i].smoothedSpeedMs;
    if (current === 'rest' && v >= workEnter) current = 'work';
    else if (current === 'work' && v < workExit) current = 'rest';
    states[i] = current;
  }

  // Kelompokkan run berurutan menjadi bout mentah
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

  // Gabungkan blip mikro (< 8 detik) ke tetangganya agar noise 1–2 titik tidak memecah bout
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

  // Hitung jumlah pasangan kerja-istirahat yang valid (setidaknya 3 pengulangan kerja dengan jeda istirahat di antaranya)
  if (workBouts.length < MIN_INTERVAL_REPS || restBouts.length < MIN_INTERVAL_REPS - 1) {
    return empty;
  }

  // Pastikan kecepatan kerja memang jauh lebih cepat dari istirahat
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

  // Tandai segmen yang termasuk bout kerja valid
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
  const medWork = median(workDurations);
  const medRest = median(restDurations);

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

function buildSplits(activity: Activity, segments: RawSegment[]): ActivitySplitInsight[] {
  if (segments.length === 0) {
    return activity.laps.map((l) => ({
      km: l.km,
      distanceM: 1000,
      durationSec: Math.round(l.paceSec),
      paceSecPerKm: l.paceSec,
      gapSecPerKm: l.paceSec,
      avgHr: l.avgHr,
      elevGainM: null,
      cadenceSpm: null,
    }));
  }

  const splits: ActivitySplitInsight[] = [];
  let accDist = 0;
  let accDur = 0;
  let accGapWeighted = 0;
  let accHrSum = 0;
  let accHrDt = 0;
  let accCadSum = 0;
  let accCadDt = 0;
  let accElev = 0;
  let hasEle = false;
  let eleAnchor: number | null = segments[0].eleStart;

  const pushSplit = (distM: number, durSec: number, gapWeighted: number, hrSum: number, hrDt: number, cadSum: number, cadDt: number, elev: number, eleAvailable: boolean) => {
    if (distM <= 0 || durSec <= 0) return;
    const pace = safeDivide(durSec * 1000, distM, 0);
    const gap = safeDivide(gapWeighted * 1000, distM, pace);
    splits.push({
      km: splits.length + 1,
      distanceM: Math.round(distM),
      durationSec: Math.round(durSec),
      paceSecPerKm: pace,
      gapSecPerKm: gap > 0 && Number.isFinite(gap) ? gap : pace,
      avgHr: hrDt > 0 ? Math.round(safeDivide(hrSum, hrDt, 0)) : null,
      elevGainM: eleAvailable ? Math.round(elev) : null,
      cadenceSpm: cadDt > 0 ? Math.round(safeDivide(cadSum, cadDt, 0)) : null,
    });
  };

  for (const s of segments) {
    let remD = s.d;
    let remDt = s.dt;

    if (s.eleEnd != null && Number.isFinite(s.eleEnd)) {
      hasEle = true;
      if (eleAnchor == null) {
        eleAnchor = s.eleEnd;
      } else if (s.eleEnd - eleAnchor >= 2) {
        accElev += s.eleEnd - eleAnchor;
        eleAnchor = s.eleEnd;
      } else if (eleAnchor - s.eleEnd >= 2) {
        eleAnchor = s.eleEnd;
      }
    }

    if (remD <= 0) {
      accDur += remDt;
      accGapWeighted += remDt * s.gapFactor;
      if (s.hr != null && s.hr > 0) {
        accHrSum += s.hr * remDt;
        accHrDt += remDt;
      }
      if (s.cadSpm != null && s.cadSpm > 0) {
        accCadSum += s.cadSpm * remDt;
        accCadDt += remDt;
      }
      continue;
    }

    while (remD > 0 && accDist + remD >= 1000) {
      const need = 1000 - accDist;
      const frac = safeDivide(need, remD, 1);
      const sliceDt = remDt * frac;
      const sliceGap = sliceDt * s.gapFactor;
      const sliceHrSum = s.hr != null && s.hr > 0 ? s.hr * sliceDt : 0;
      const sliceHrDt = s.hr != null && s.hr > 0 ? sliceDt : 0;
      const sliceCadSum = s.cadSpm != null && s.cadSpm > 0 ? s.cadSpm * sliceDt : 0;
      const sliceCadDt = s.cadSpm != null && s.cadSpm > 0 ? sliceDt : 0;

      pushSplit(
        1000,
        accDur + sliceDt,
        accGapWeighted + sliceGap,
        accHrSum + sliceHrSum,
        accHrDt + sliceHrDt,
        accCadSum + sliceCadSum,
        accCadDt + sliceCadDt,
        accElev,
        hasEle,
      );

      remD -= need;
      remDt -= sliceDt;
      accDist = 0;
      accDur = 0;
      accGapWeighted = 0;
      accHrSum = 0;
      accHrDt = 0;
      accCadSum = 0;
      accCadDt = 0;
      accElev = 0;
    }

    accDist += remD;
    accDur += remDt;
    accGapWeighted += remDt * s.gapFactor;
    if (s.hr != null && s.hr > 0) {
      accHrSum += s.hr * remDt;
      accHrDt += remDt;
    }
    if (s.cadSpm != null && s.cadSpm > 0) {
      accCadSum += s.cadSpm * remDt;
      accCadDt += remDt;
    }
  }

  // Tambahkan split parsial terakhir bila sisa jarak >= 100 m (atau belum ada split sama sekali)
  if (accDist >= 100 || (splits.length === 0 && accDist > 0)) {
    pushSplit(accDist, accDur, accGapWeighted, accHrSum, accHrDt, accCadSum, accCadDt, accElev, hasEle);
  }

  return splits;
}

function detectMixedRunWalk(segments: RawSegment[]): boolean {
  const pool = segments.filter((s) => s.moving && s.dt > 0 && s.speedMs > 0);
  if (pool.length < 4) return false;
  const speeds = pool.map((s) => (s.smoothedSpeedMs > 0 ? s.smoothedSpeedMs : s.speedMs));
  const sorted = [...speeds].sort((a, b) => a - b);
  const p25 = sorted[Math.floor(sorted.length * 0.25)];
  const p75 = sorted[Math.floor(sorted.length * 0.75)];
  if (p25 > 0 && safeDivide(p75, p25, 1) >= BIMODAL_SPEED_RATIO) {
    return true;
  }
  const med = median(sorted);
  if (med != null && med > 0) {
    const walkCutoff = med * WALK_PAUSE_SPEED_RATIO;
    const walkSec = pool.reduce((sum, s) => {
      const v = s.smoothedSpeedMs > 0 ? s.smoothedSpeedMs : s.speedMs;
      return v < walkCutoff ? sum + s.dt : sum;
    }, 0);
    if (walkSec >= 15) return true;
  }
  return false;
}

function isControlledRunWalk(segments: RawSegment[], intervals: IntervalPatternInsight): boolean {
  const workSegs = segments.filter((s) => s.isWork && s.dt > 0);
  const restSegs = segments.filter((s) => !s.isWork && s.dt > 0);
  const workDist = workSegs.reduce((sum, s) => sum + s.d, 0);
  const workDt = workSegs.reduce((sum, s) => sum + s.dt, 0);
  const restDist = restSegs.reduce((sum, s) => sum + s.d, 0);
  const restDt = restSegs.reduce((sum, s) => sum + s.dt, 0);

  const workSpeed = safeDivide(workDist, workDt, 0);
  const restSpeed = safeDivide(restDist, restDt, 0);

  const workHrDt = workSegs.reduce((sum, s) => (s.hr != null && s.hr > 0 ? sum + s.dt : sum), 0);
  const workHrSum = workSegs.reduce((sum, s) => (s.hr != null && s.hr > 0 ? sum + s.hr * s.dt : sum), 0);
  const restHrDt = restSegs.reduce((sum, s) => (s.hr != null && s.hr > 0 ? sum + s.dt : sum), 0);
  const restHrSum = restSegs.reduce((sum, s) => (s.hr != null && s.hr > 0 ? sum + s.hr * s.dt : sum), 0);

  const avgWorkHr = workHrDt > 0 ? safeDivide(workHrSum, workHrDt, 0) : null;
  const avgRestHr = restHrDt > 0 ? safeDivide(restHrSum, restHrDt, 0) : null;

  // Interval berintensitas tinggi: kecepatan kerja cepat terstruktur, rasio kerja/istirahat tajam, atau lonjakan HR > 25 bpm
  if (workSpeed >= 3.0 && (intervals.medianWorkSec == null || intervals.medianWorkSec <= 300)) {
    return false;
  }
  if (restSpeed > 0 && workSpeed / restSpeed >= 2.3) {
    return false;
  }
  if (avgWorkHr != null && avgRestHr != null && avgWorkHr - avgRestHr > 25) {
    return false;
  }
  return true;
}

function analyzePacing(segments: RawSegment[], basis: AnalysisBasis, mixedRunWalk = false): PacingInsight {
  const pool = basis === 'work_only' ? segments.filter((s) => s.isWork && s.d > 0 && s.dt > 0) : segments.filter((s) => s.moving && s.d > 0 && s.dt > 0);
  const totalDist = pool.reduce((s, x) => s + x.d, 0);
  if (pool.length < 2 || totalDist < 200) {
    return { label: 'insufficient', firstHalfGapSecPerKm: null, secondHalfGapSecPerKm: null, diffPct: null, basis };
  }
  if (basis === 'all_moving' && mixedRunWalk) {
    return { label: 'uncertain', firstHalfGapSecPerKm: null, secondHalfGapSecPerKm: null, diffPct: null, basis };
  }

  const halfDist = totalDist / 2;
  let cum = 0;
  let firstD = 0;
  let firstGapT = 0;
  let secondD = 0;
  let secondGapT = 0;

  for (const s of pool) {
    const gapDt = s.dt * s.gapFactor;
    const prev = cum;
    const next = cum + s.d;
    if (next <= halfDist) {
      firstD += s.d;
      firstGapT += gapDt;
    } else if (prev >= halfDist) {
      secondD += s.d;
      secondGapT += gapDt;
    } else {
      const f = safeDivide(halfDist - prev, s.d, 0.5);
      firstD += s.d * f;
      firstGapT += gapDt * f;
      secondD += s.d * (1 - f);
      secondGapT += gapDt * (1 - f);
    }
    cum = next;
  }

  if (firstD <= 0 || secondD <= 0 || firstGapT <= 0 || secondGapT <= 0) {
    return { label: 'insufficient', firstHalfGapSecPerKm: null, secondHalfGapSecPerKm: null, diffPct: null, basis };
  }

  const firstGap = safeDivide(firstGapT * 1000, firstD, 0);
  const secondGap = safeDivide(secondGapT * 1000, secondD, 0);
  if (firstGap <= 0 || secondGap <= 0) {
    return { label: 'insufficient', firstHalfGapSecPerKm: null, secondHalfGapSecPerKm: null, diffPct: null, basis };
  }

  const diffPct = Math.round(safeDivide((secondGap - firstGap) * 100, firstGap, 0) * 10) / 10;
  const label: PacingLabel = diffPct <= PACING_NEGATIVE_PCT ? 'negative' : diffPct >= PACING_SLOW_PCT ? 'positive' : 'even';
  return {
    label,
    firstHalfGapSecPerKm: Math.round(firstGap),
    secondHalfGapSecPerKm: Math.round(secondGap),
    diffPct,
    basis,
  };
}

function analyzeHrDrift(
  segments: RawSegment[],
  basis: AnalysisBasis,
  mixedRunWalk = false,
  controlledRunWalk = true,
): HrDriftInsight {
  const pool = segments.filter(
    (s) => (basis === 'work_only' ? s.isWork : s.moving) && s.dt > 0 && s.d > 0 && s.hr != null && s.hr > 0,
  );
  const workHrSec = pool.reduce((s, x) => s + x.dt, 0);
  if (pool.length < 4) {
    return {
      status: 'insufficient',
      driftPct: null,
      firstHalfEf: null,
      secondHalfEf: null,
      workHrSec: Math.round(workHrSec),
      basis,
      reason: 'short_duration',
    };
  }
  if (basis === 'all_moving' && mixedRunWalk) {
    return {
      status: 'uncertain',
      driftPct: null,
      firstHalfEf: null,
      secondHalfEf: null,
      workHrSec: Math.round(workHrSec),
      basis,
      reason: 'mixed_run_walk',
    };
  }
  if (basis === 'work_only' && !controlledRunWalk) {
    return {
      status: 'insufficient',
      driftPct: null,
      firstHalfEf: null,
      secondHalfEf: null,
      workHrSec: Math.round(workHrSec),
      basis,
      reason: 'high_intensity_interval',
    };
  }
  if (workHrSec < MIN_WORK_HR_SEC) {
    return {
      status: 'insufficient',
      driftPct: null,
      firstHalfEf: null,
      secondHalfEf: null,
      workHrSec: Math.round(workHrSec),
      basis,
      reason: 'short_duration',
    };
  }

  const halfTime = workHrSec / 2;
  let cumT = 0;
  let d1 = 0, t1 = 0, hrSum1 = 0;
  let d2 = 0, t2 = 0, hrSum2 = 0;

  for (const s of pool) {
    const hr = s.hr as number;
    const prev = cumT;
    const next = cumT + s.dt;
    if (next <= halfTime) {
      d1 += s.d;
      t1 += s.dt;
      hrSum1 += hr * s.dt;
    } else if (prev >= halfTime) {
      d2 += s.d;
      t2 += s.dt;
      hrSum2 += hr * s.dt;
    } else {
      const f = safeDivide(halfTime - prev, s.dt, 0.5);
      d1 += s.d * f;
      t1 += s.dt * f;
      hrSum1 += hr * s.dt * f;
      d2 += s.d * (1 - f);
      t2 += s.dt * (1 - f);
      hrSum2 += hr * s.dt * (1 - f);
    }
    cumT = next;
  }

  const ef1 = safeDivide(safeDivide(d1 * 60, t1, 0), safeDivide(hrSum1, t1, 0), 0);
  const ef2 = safeDivide(safeDivide(d2 * 60, t2, 0), safeDivide(hrSum2, t2, 0), 0);
  if (ef1 <= 0 || ef2 <= 0) {
    return {
      status: 'insufficient',
      driftPct: null,
      firstHalfEf: null,
      secondHalfEf: null,
      workHrSec: Math.round(workHrSec),
      basis,
      reason: 'short_duration',
    };
  }

  const driftPct = Math.round(safeDivide((ef1 - ef2) * 100, ef1, 0) * 10) / 10;
  const status: HrDriftStatus =
    driftPct < DRIFT_GOOD_MAX_PCT ? 'good' : driftPct <= DRIFT_MODERATE_MAX_PCT ? 'moderate' : 'high';
  return {
    status,
    driftPct,
    firstHalfEf: Math.round(ef1 * 1000) / 1000,
    secondHalfEf: Math.round(ef2 * 1000) / 1000,
    workHrSec: Math.round(workHrSec),
    basis,
  };
}

function analyzeCadence(activity: Activity, segments: RawSegment[], basis: AnalysisBasis): CadenceInsight {
  const pool = segments.filter(
    (s) => (basis === 'work_only' ? s.isWork : s.moving) && s.dt > 0 && s.cadSpm != null && s.cadSpm > 0,
  );
  if (pool.length === 0) {
    return { avgSpm: activity.avgCadenceSpm, maxSpm: null, unit: activity.cadenceUnit, basis };
  }
  const dtSum = pool.reduce((s, x) => s + x.dt, 0);
  const cadWeighted = pool.reduce((s, x) => s + (x.cadSpm as number) * x.dt, 0);
  const maxSpm = pool.reduce((m, x) => Math.max(m, x.cadSpm as number), 0);
  return {
    avgSpm: dtSum > 0 ? Math.round(safeDivide(cadWeighted, dtSum, 0)) : activity.avgCadenceSpm,
    maxSpm: maxSpm > 0 ? Math.round(maxSpm) : null,
    unit: activity.cadenceUnit,
    basis,
  };
}

function buildChartSeries(segments: RawSegment[], splits: ActivitySplitInsight[]): ActivityChartPoint[] {
  const movingSegs = segments.filter((s) => s.d > 0 && s.dt > 0);
  if (movingSegs.length === 0) {
    return splits.map((sp, idx) => ({
      idx,
      km: sp.km,
      timeMin: Math.round((splits.slice(0, idx + 1).reduce((a, b) => a + b.durationSec, 0) / 60) * 10) / 10,
      label: `KM ${sp.km}`,
      paceSecPerKm: Math.round(sp.paceSecPerKm),
      gapSecPerKm: sp.gapSecPerKm != null ? Math.round(sp.gapSecPerKm) : Math.round(sp.paceSecPerKm),
      hr: sp.avgHr,
      eleM: null,
      cadenceSpm: sp.cadenceSpm,
    }));
  }

  const targetBins = Math.min(72, Math.max(12, Math.round(movingSegs.length / 4)));
  const totalDist = movingSegs.reduce((s, x) => s + x.d, 0);
  const binDist = Math.max(40, totalDist / targetBins);

  const series: ActivityChartPoint[] = [];
  let binD = 0;
  let binDt = 0;
  let binGapT = 0;
  let binHrSum = 0;
  let binHrDt = 0;
  let binCadSum = 0;
  let binCadDt = 0;
  let lastEle: number | null = null;
  let lastDistM = 0;
  let lastTimeSec = 0;

  const flush = () => {
    if (binD <= 0 || binDt <= 0) return;
    const rawPace = safeDivide(binDt * 1000, binD, 0);
    const rawGap = safeDivide(binGapT * 1000, binD, rawPace);
    if (rawPace <= 0 || !Number.isFinite(rawPace)) return;
    const paceClamped = Math.round(clamp(rawPace, 120, 1200));
    const gapClamped = Math.round(clamp(rawGap > 0 && Number.isFinite(rawGap) ? rawGap : rawPace, 120, 1200));
    const kmVal = Math.round((lastDistM / 1000) * 100) / 100;
    series.push({
      idx: series.length,
      km: kmVal,
      timeMin: Math.round((lastTimeSec / 60) * 10) / 10,
      label: `${kmVal.toFixed(1)} km`,
      paceSecPerKm: paceClamped,
      gapSecPerKm: gapClamped,
      hr: binHrDt > 0 ? Math.round(safeDivide(binHrSum, binHrDt, 0)) : null,
      eleM: lastEle != null && Number.isFinite(lastEle) ? Math.round(lastEle) : null,
      cadenceSpm: binCadDt > 0 ? Math.round(safeDivide(binCadSum, binCadDt, 0)) : null,
    });
  };

  for (const s of movingSegs) {
    binD += s.d;
    binDt += s.dt;
    binGapT += s.dt * s.gapFactor;
    if (s.hr != null && s.hr > 0) {
      binHrSum += s.hr * s.dt;
      binHrDt += s.dt;
    }
    if (s.cadSpm != null && s.cadSpm > 0) {
      binCadSum += s.cadSpm * s.dt;
      binCadDt += s.dt;
    }
    if (s.eleEnd != null) lastEle = s.eleEnd;
    lastDistM = s.endDistM;
    lastTimeSec += s.dt;

    if (binD >= binDist) {
      flush();
      binD = 0;
      binDt = 0;
      binGapT = 0;
      binHrSum = 0;
      binHrDt = 0;
      binCadSum = 0;
      binCadDt = 0;
    }
  }
  flush();
  return series;
}

function buildBadgesAndSummary(
  distanceKm: number,
  avgPaceSecPerKm: number,
  avgGapSecPerKm: number | null,
  pacing: PacingInsight,
  hrDrift: HrDriftInsight,
  intervals: IntervalPatternInsight,
  cadence: CadenceInsight,
): { badges: ActivityInsightBadge[]; summary: string } {
  const badges: ActivityInsightBadge[] = [];
  const parts: string[] = [];

  if (intervals.detected) {
    const workLabel = intervals.medianWorkSec != null ? ` (~${intervals.medianWorkSec} dtk/ulangan)` : '';
    badges.push({
      key: 'pattern',
      label: `${intervals.repCount}× Kerja-Istirahat`,
      tone: 'info',
    });
    badges.push({
      key: 'basis',
      label: 'Basis: Bagian Kerja',
      tone: 'neutral',
    });
    parts.push(
      `Terdeteksi pola berulang ${intervals.repCount}×${workLabel} yang bisa berupa lari-jalan atau interval; analisis pacing, drift HR, dan kadens dihitung pada bagian kerja.`,
    );
  }

  if (pacing.label === 'negative') {
    const pct = pacing.diffPct != null ? Math.abs(pacing.diffPct).toFixed(1).replace('.', ',') : '0';
    badges.push({ key: 'pacing', label: `Negative Split (${pct}%)`, tone: 'good' });
    parts.push(`Strategi pacing negatif: paruh kedua ${pct}% lebih cepat berdasarkan GAP.`);
  } else if (pacing.label === 'positive') {
    const pct = pacing.diffPct != null ? Math.abs(pacing.diffPct).toFixed(1).replace('.', ',') : '0';
    badges.push({ key: 'pacing', label: `Melambat +${pct}%`, tone: 'warn' });
    parts.push(`Pacing sedikit melambat ${pct}% di paruh kedua berdasarkan GAP.`);
  } else if (pacing.label === 'even') {
    badges.push({ key: 'pacing', label: 'Pacing Stabil', tone: 'good' });
    parts.push('Pacing stabil sepanjang sesi berdasarkan GAP.');
  } else if (pacing.label === 'uncertain') {
    badges.push({ key: 'pacing', label: 'Pacing Tidak Pasti', tone: 'neutral' });
    if (hrDrift.status !== 'uncertain') {
      parts.push('Data mencampur lari dan jalan; pacing tidak dapat dinilai andal.');
    }
  }

  const workMin = hrDrift.workHrSec > 0 ? Math.round(hrDrift.workHrSec / 60) : 0;
  const workInfo = workMin > 0 ? ` · data kerja ${workMin} mnt` : '';

  if (hrDrift.status === 'good') {
    const d = hrDrift.driftPct ?? 0;
    badges.push({ key: 'drift', label: `Drift HR Baik${workInfo}`, tone: 'good' });
    if (d < 0) {
      parts.push(`Drift HR baik (efisiensi justru membaik ${Math.abs(d).toFixed(1).replace('.', ',')}% di paruh kedua).`);
    } else {
      parts.push(`Drift HR baik (${d.toFixed(1).replace('.', ',')}% < ${DRIFT_GOOD_MAX_PCT}%).`);
    }
  } else if (hrDrift.status === 'moderate') {
    const dStr = (hrDrift.driftPct ?? 0).toFixed(1).replace('.', ',');
    badges.push({ key: 'drift', label: `Drift HR Sedang (${dStr}%)${workInfo}`, tone: 'warn' });
    parts.push(`Drift HR sedang (${dStr}%): detak jantung mulai naik bertahap di paruh akhir.`);
  } else if (hrDrift.status === 'high') {
    const dStr = (hrDrift.driftPct ?? 0).toFixed(1).replace('.', ',');
    badges.push({ key: 'drift', label: `Drift HR Tinggi (${dStr}%)${workInfo}`, tone: 'bad' });
    parts.push(`Drift HR tinggi (${dStr}%): bisa dipengaruhi kelelahan, suhu, atau hidrasi. Perhatikan konteks sesi.`);
  } else if (hrDrift.status === 'uncertain') {
    badges.push({ key: 'drift', label: `Drift HR Tidak Pasti${workInfo}`, tone: 'neutral' });
    parts.push('Data mencampur lari dan jalan; drift tidak dapat dinilai andal.');
  } else if (hrDrift.reason === 'high_intensity_interval') {
    badges.push({ key: 'drift', label: `Drift HR: Sesi Interval${workInfo}`, tone: 'neutral' });
    parts.push('Drift HR hanya dihitung untuk sesi steady/easy atau lari-jalan terkontrol, bukan interval intensitas tinggi.');
  } else {
    const minReqMin = Math.round(MIN_WORK_HR_SEC / 60);
    badges.push({ key: 'drift', label: `Drift HR <${minReqMin} mnt${workInfo}`, tone: 'neutral' });
    parts.push(`Drift HR belum dinilai karena durasi data kerja dengan HR kurang dari ${minReqMin} menit.`);
  }

  if (cadence.avgSpm != null) {
    parts.push(`Kadens rata-rata ${cadence.avgSpm} spm.`);
  }

  if (parts.length === 0) {
    const gapNote = avgGapSecPerKm != null ? ` (GAP ${fmtPaceShort(avgGapSecPerKm)} /km)` : '';
    parts.push(`Sesi ${distanceKm.toFixed(2)} km dengan pace rata-rata ${fmtPaceShort(avgPaceSecPerKm)} /km${gapNote}.`);
  }

  return { badges, summary: parts.join(' ') };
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
