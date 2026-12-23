// Perhitungan metrik split, pacing, drift HR, kadens, grafik, dan ringkasan untuk activityInsights.
import type { Activity } from '../../parsers/core/activityModel.ts';
import { safeDivide } from '../core/math.ts';
import {
  BIMODAL_SPEED_RATIO,
  DRIFT_GOOD_MAX_PCT,
  DRIFT_MODERATE_MAX_PCT,
  MAX_VALID_CADENCE_SPM,
  MAX_VALID_HR_BPM,
  MIN_VALID_HR_BPM,
  PACING_NEGATIVE_PCT,
  PACING_SLOW_PCT,
  WALK_PAUSE_SPEED_RATIO,
} from '../thresholds.ts';
import {
  clampInsight,
  fmtPaceShort,
  medianVal,
  MIN_WORK_HR_SEC,
  type ActivityChartPoint,
  type ActivityInsightBadge,
  type ActivitySplitInsight,
  type AnalysisBasis,
  type CadenceInsight,
  type HrDriftInsight,
  type HrDriftStatus,
  type IntervalPatternInsight,
  type PacingInsight,
  type PacingLabel,
  type RawSegment,
} from './activityInsightsTypes.ts';

const sanitizeSplitHr = (raw: number | null | undefined): number | null =>
  raw != null && Number.isFinite(raw) && raw >= MIN_VALID_HR_BPM && raw <= MAX_VALID_HR_BPM
    ? Math.round(raw)
    : null;

const sanitizeSplitCad = (raw: number | null | undefined): number | null =>
  raw != null && Number.isFinite(raw) && raw > 0 && raw <= MAX_VALID_CADENCE_SPM
    ? Math.round(raw)
    : null;

export function buildSplits(activity: Activity, segments: RawSegment[]): ActivitySplitInsight[] {
  if (segments.length === 0) {
    if (activity.laps.length > 0) {
      return activity.laps
        .filter((l) => Number.isFinite(l.paceSec) && l.paceSec > 0)
        .map((l) => {
          const distM = l.distM != null && Number.isFinite(l.distM) && l.distM > 0 ? l.distM : 1000;
          const durationSec = Math.max(1, Math.round(safeDivide(l.paceSec * distM, 1000, l.paceSec)));
          return {
            km: l.km,
            distanceM: Math.round(distM),
            durationSec,
            paceSecPerKm: l.paceSec,
            gapSecPerKm: l.paceSec,
            avgHr: sanitizeSplitHr(l.avgHr),
            elevGainM: null,
            cadenceSpm: sanitizeSplitCad(l.avgCadence),
          };
        });
    }
    if (activity.intervalLaps && activity.intervalLaps.length > 0) {
      const validLaps = activity.intervalLaps.filter(
        (l): l is typeof l & { paceSec: number } =>
          Number.isFinite(l.distanceKm) &&
          l.distanceKm > 0 &&
          Number.isFinite(l.durationSec) &&
          l.durationSec > 0 &&
          l.paceSec != null &&
          Number.isFinite(l.paceSec) &&
          l.paceSec > 0,
      );
      return validLaps.map((l, idx) => ({
        km: idx + 1,
        distanceM: Math.round(l.distanceKm * 1000),
        durationSec: Math.round(l.durationSec),
        paceSecPerKm: l.paceSec,
        gapSecPerKm: l.paceSec,
        avgHr: sanitizeSplitHr(l.avgHr),
        elevGainM: null,
        cadenceSpm: sanitizeSplitCad(l.avgCadence),
      }));
    }
    return [];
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

  const pushSplit = (
    distM: number,
    durSec: number,
    gapWeighted: number,
    hrSum: number,
    hrDt: number,
    cadSum: number,
    cadDt: number,
    elev: number,
    eleAvailable: boolean,
  ) => {
    if (!Number.isFinite(distM) || !Number.isFinite(durSec) || distM <= 0 || durSec <= 0) return;
    const pace = safeDivide(durSec * 1000, distM, 0);
    if (!Number.isFinite(pace) || pace <= 0) return;
    const gap = safeDivide(gapWeighted * 1000, distM, pace);
    splits.push({
      km: splits.length + 1,
      distanceM: Math.round(distM),
      durationSec: Math.round(durSec),
      paceSecPerKm: pace,
      gapSecPerKm: gap > 0 && Number.isFinite(gap) ? gap : pace,
      avgHr: hrDt > 0 && Number.isFinite(hrSum) ? Math.round(safeDivide(hrSum, hrDt, 0)) : null,
      elevGainM: eleAvailable && Number.isFinite(elev) ? Math.round(elev) : null,
      cadenceSpm: cadDt > 0 && Number.isFinite(cadSum) ? Math.round(safeDivide(cadSum, cadDt, 0)) : null,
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

  if (accDist >= 100 || (splits.length === 0 && accDist > 0)) {
    pushSplit(accDist, accDur, accGapWeighted, accHrSum, accHrDt, accCadSum, accCadDt, accElev, hasEle);
  }

  return splits;
}

export function detectMixedRunWalk(segments: RawSegment[]): boolean {
  const pool = segments.filter((s) => s.moving && s.dt > 0 && s.speedMs > 0);
  if (pool.length < 4) return false;
  const speeds = pool.map((s) => (s.smoothedSpeedMs > 0 ? s.smoothedSpeedMs : s.speedMs));
  const sorted = [...speeds].sort((a, b) => a - b);
  const p25 = sorted[Math.floor(sorted.length * 0.25)];
  const p75 = sorted[Math.floor(sorted.length * 0.75)];
  if (p25 > 0 && safeDivide(p75, p25, 1) >= BIMODAL_SPEED_RATIO) {
    return true;
  }
  const med = medianVal(sorted);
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

export function isControlledRunWalk(segments: RawSegment[], intervals: IntervalPatternInsight): boolean {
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

export function analyzePacing(segments: RawSegment[], basis: AnalysisBasis, mixedRunWalk = false): PacingInsight {
  const pool =
    basis === 'work_only'
      ? segments.filter((s) => s.isWork && s.d > 0 && s.dt > 0)
      : segments.filter((s) => s.moving && s.d > 0 && s.dt > 0);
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

export function analyzeHrDrift(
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

export function analyzeCadence(activity: Activity, segments: RawSegment[], basis: AnalysisBasis): CadenceInsight {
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

export function buildChartSeries(segments: RawSegment[], splits: ActivitySplitInsight[]): ActivityChartPoint[] {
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
    const paceClamped = Math.round(clampInsight(rawPace, 120, 1200));
    const gapClamped = Math.round(clampInsight(rawGap > 0 && Number.isFinite(rawGap) ? rawGap : rawPace, 120, 1200));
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

export function buildBadgesAndSummary(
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
