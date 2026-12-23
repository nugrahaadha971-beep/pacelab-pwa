import {
  MAX_VALID_CADENCE_SPM,
  MAX_VALID_HR_BPM,
  MAX_VALID_SPEED_MS,
  MIN_VALID_HR_BPM,
} from '../../analytics/thresholds.ts';
import type { ActivityPoint, CadenceUnit, SportKind } from './activityModel.ts';

export const MIN_VALID_CADENCE_SPM = 40;
export const MIN_STEP_LENGTH_M = 0.3;
export const MAX_STEP_LENGTH_M = 2.8;

const percentile = (sorted: number[], p: number): number | null => {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
};

const medianNum = (values: number[]): number | null => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** Tolak HR di luar rentang manusia valid [MIN_VALID_HR_BPM, MAX_VALID_HR_BPM] (35..220). */
export function sanitizeHrBpm(raw: number | null | undefined): number | null {
  if (raw == null || !Number.isFinite(raw) || raw < MIN_VALID_HR_BPM || raw > MAX_VALID_HR_BPM) {
    return null;
  }
  return raw;
}

/** Tolak kecepatan GPS <= 0 atau lonjakan > MAX_VALID_SPEED_MS (9 m/s). */
export function sanitizeSpeedMs(raw: number | null | undefined): number | null {
  if (raw == null || !Number.isFinite(raw) || raw <= 0 || raw > MAX_VALID_SPEED_MS) {
    return null;
  }
  return raw;
}

/** Tolak kadens non-finit, 0/dropout (< minSpm), atau > MAX_VALID_CADENCE_SPM (220). */
export function sanitizeCadenceSpm(
  raw: number | null | undefined,
  minSpm = MIN_VALID_CADENCE_SPM,
): number | null {
  if (raw == null || !Number.isFinite(raw) || raw < minSpm || raw > MAX_VALID_CADENCE_SPM) {
    return null;
  }
  return raw;
}

/** Batas atas fisik panjang langkah (meter) berdasarkan kecepatan (m/s). */
export function maxPlausibleStepLengthM(speedMs: number): number {
  return Math.min(MAX_STEP_LENGTH_M, Math.max(0.85, speedMs * 0.5 + 0.35));
}

/** Batas bawah fisik panjang langkah (meter) berdasarkan kecepatan (m/s). */
export function minPlausibleStepLengthM(speedMs: number): number {
  return Math.max(MIN_STEP_LENGTH_M, speedMs * 0.25);
}

/** Validasi panjang langkah fisik absolut dan (opsional) konsistensi terhadap kecepatan. */
export function isPlausibleStepLengthM(stepM: number | null | undefined, speedMs?: number | null): boolean {
  if (stepM == null || !Number.isFinite(stepM)) return false;
  if (stepM < MIN_STEP_LENGTH_M || stepM > MAX_STEP_LENGTH_M) return false;
  if (speedMs != null && Number.isFinite(speedMs) && speedMs > 0.3) {
    return stepM >= minPlausibleStepLengthM(speedMs) && stepM <= maxPlausibleStepLengthM(speedMs);
  }
  return true;
}

/** Turunkan panjang langkah dari kecepatan (m/s) dan kadens (spm) bila secara fisik wajar. */
export function derivePlausibleStepLengthM(
  speedMs: number | null | undefined,
  cadSpm: number | null | undefined,
): number | null {
  if (speedMs == null || !Number.isFinite(speedMs) || speedMs <= 0.3) return null;
  if (cadSpm == null || !Number.isFinite(cadSpm) || cadSpm <= 30) return null;
  const meters = speedMs / (cadSpm / 60);
  if (!isPlausibleStepLengthM(meters, speedMs)) return null;
  return Math.round(meters * 1000) / 1000;
}

/**
 * Validasi silang stepLength sensor terhadap speed & cadence.
 * Tolak nilai sensor bila keluar rentang fisik atau menyimpang > 25% & > 0,12 m dari speed/(cad/60),
 * lalu fallback ke nilai turunan yang valid (atau null bila keduanya tidak masuk akal).
 */
export function reconcileStepLengthM(
  rawStepM: number | null | undefined,
  speedMs: number | null | undefined,
  cadSpm: number | null | undefined,
): number | null {
  const derived = derivePlausibleStepLengthM(speedMs, cadSpm);
  if (rawStepM != null && isPlausibleStepLengthM(rawStepM, speedMs)) {
    if (derived == null) {
      return Math.round(rawStepM * 1000) / 1000;
    }
    const absErr = Math.abs(rawStepM - derived);
    const relErr = derived > 0 ? absErr / derived : 0;
    if (absErr <= 0.12 || relErr <= 0.25) {
      return Math.round(rawStepM * 1000) / 1000;
    }
  }
  return derived;
}

/**
 * Filter deret HR dari dropout/nilai di luar rentang dan lonjakan/turun tajam terisolasi:
 * - Tolak spike tunggal ekstrem (> 30 bpm dari kedua tetangga langsung yang stabil <= 12 bpm).
 * - Tolak lonjakan > 35 bpm dari median tetangga ±3 yang tidak didukung >= 2 titik dekat.
 */
export function sanitizeHrSeries(hrs: ReadonlyArray<number | null | undefined>): Array<number | null> {
  const base = hrs.map((h) => sanitizeHrBpm(h));
  const n = base.length;
  if (n < 3) return base;
  return base.map((val, i) => {
    if (val == null) return null;
    const prev = i > 0 ? base[i - 1] : null;
    const next = i < n - 1 ? base[i + 1] : null;
    if (prev != null && next != null && Math.abs(prev - next) <= 12) {
      const mid = (prev + next) / 2;
      if (Math.abs(val - mid) > 30) return null;
    }
    if (n < 5) return val;
    const neighbors: number[] = [];
    for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) {
      if (j === i) continue;
      const v = base[j];
      if (v != null) neighbors.push(v);
    }
    if (neighbors.length < 3) return val;
    const med = medianNum(neighbors);
    if (med == null) return val;
    if (Math.abs(val - med) <= 35) return val;
    const closeNeighbors = neighbors.filter((v) => Math.abs(v - val) <= 10).length;
    return closeNeighbors >= 2 ? val : null;
  });
}

/**
 * Filter spike kadens ekstrem terisolasi (1–2 titik melonjak > 30 spm di atas median tetangga ±3
 * tanpa dukungan >= 2 titik tetangga dekat) seperti artefak cadence-lock 176 spm saat jalan 120 spm.
 */
export function sanitizeCadenceSeries(cads: ReadonlyArray<number | null | undefined>): Array<number | null> {
  const n = cads.length;
  if (n < 5) return cads.map((c) => (c != null && Number.isFinite(c) && c > 0 ? c : null));
  return cads.map((val, i) => {
    if (val == null || !Number.isFinite(val) || val <= 0) return null;
    const neighbors: number[] = [];
    for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) {
      if (j === i) continue;
      const v = cads[j];
      if (v != null && Number.isFinite(v) && v > 0) neighbors.push(v);
    }
    if (neighbors.length < 3) return val;
    const med = medianNum(neighbors);
    if (med == null || val - med <= 30) return val;
    const closeNeighbors = neighbors.filter((v) => Math.abs(v - val) <= 10).length;
    return closeNeighbors >= 2 ? val : null;
  });
}

/**
 * Filter spike elevasi tunggal 1-tick (> 10 m dari kedua tetangga langsung yang stabil <= 5 m)
 * per segmen kontigu agar lonjakan GPS/barometrik tidak menciptakan phantom elevation gain.
 */
export function sanitizeElevationSeries(
  eles: ReadonlyArray<number | null | undefined>,
  segs?: ReadonlyArray<number | undefined>,
): Array<number | null> {
  const base = eles.map((e) => (e != null && Number.isFinite(e) ? e : null));
  const n = base.length;
  if (n < 3) return base;
  return base.map((val, i) => {
    if (val == null || i === 0 || i === n - 1) return val;
    if (segs && (segs[i] !== segs[i - 1] || segs[i] !== segs[i + 1])) return val;
    const prev = base[i - 1];
    const next = base[i + 1];
    if (prev == null || next == null) return val;
    if (Math.abs(prev - next) <= 5 && Math.abs(val - prev) > 10 && Math.abs(val - next) > 10) {
      return null;
    }
    return val;
  });
}

/**
 * Deteksi satuan kadens (`spm` vs `rpm_per_foot`) dengan kendala panjang langkah fisik
 * dan jenis olahraga agar jalan kaki / run-walk 100–119 spm tidak digandakan keliru.
 */
export function detectCadenceUnitWithStride(params: {
  sportKind?: SportKind;
  summaryCad?: number | null;
  sampleCads: number[];
  sampleSpeedsMs?: number[];
}): CadenceUnit {
  const { sportKind, summaryCad, sampleCads, sampleSpeedsMs = [] } = params;
  const medCad = medianNum(sampleCads) ?? (summaryCad != null && summaryCad > 0 ? summaryCad : null);
  const medSpeed = medianNum(sampleSpeedsMs.filter((s) => Number.isFinite(s) && s > 0.3));
  const refCad = medCad ?? (summaryCad != null && summaryCad > 0 ? summaryCad : null);
  if (refCad == null || !Number.isFinite(refCad) || refCad <= 0) return 'unknown';

  if (refCad >= 120) return 'spm';
  if (summaryCad != null && summaryCad >= 120 && summaryCad <= MAX_VALID_CADENCE_SPM) return 'spm';
  if (refCad < 75) return 'rpm_per_foot';
  if (sampleCads.some((c) => c >= 120 && c <= MAX_VALID_CADENCE_SPM)) return 'spm';

  if (medSpeed != null && medSpeed > 0.3) {
    const stepIfSpm = medSpeed / (refCad / 60);
    const stepIfRpm = medSpeed / ((refCad * 2) / 60);
    const spmOk = stepIfSpm >= 0.35 && stepIfSpm <= maxPlausibleStepLengthM(medSpeed);
    const rpmOk = stepIfRpm >= 0.35 && stepIfRpm <= maxPlausibleStepLengthM(medSpeed);
    if (rpmOk && !spmOk) return 'rpm_per_foot';
    if (spmOk && !rpmOk) return 'spm';
    if (sportKind === 'walking') return 'spm';
    if (refCad >= 100 && medSpeed < 1.85) return 'spm';
    return 'rpm_per_foot';
  }

  if (sportKind === 'walking') return 'spm';
  return 'rpm_per_foot';
}

function isSupportedPeak(
  values: readonly number[],
  i: number,
  refVal: number,
  jumpMargin: number,
  neighborTol: number,
): boolean {
  const val = values[i];
  if (values.length < 4 || val <= refVal + jumpMargin) return true;
  const prev1 = i >= 1 ? values[i - 1] : null;
  const prev2 = i >= 2 ? values[i - 2] : null;
  const next1 = i + 1 < values.length ? values[i + 1] : null;
  const next2 = i + 2 < values.length ? values[i + 2] : null;
  const ok = (v: number | null) => v != null && Math.abs(val - v) <= neighborTol;
  // Tolak spike tunggal maupun plateau artefak 2-titik; terima puncak nyata >= 3 titik berdekatan
  return (ok(prev1) && ok(next1)) || (ok(prev1) && ok(prev2)) || (ok(next1) && ok(next2));
}

/**
 * Filter outlier maxCadence: tolak nilai > MAX_VALID_CADENCE_SPM (220),
 * buang lonjakan tunggal / plateau 2-titik jauh di atas p99 tanpa dukungan >= 3 titik,
 * dan prioritaskan summaryMax bila valid & konsisten.
 */
export function resolveSanitizedMaxCadence(
  summaryMaxCad: number | null,
  points: ReadonlyArray<Pick<ActivityPoint, 'cadSpm'>>,
): number | null {
  const validPts = points
    .filter(
      (p) =>
        p.cadSpm != null &&
        Number.isFinite(p.cadSpm) &&
        p.cadSpm >= MIN_VALID_CADENCE_SPM &&
        p.cadSpm <= MAX_VALID_CADENCE_SPM,
    )
    .map((p) => p.cadSpm as number);
  const sorted = [...validPts].sort((a, b) => a - b);
  const refPct = sorted.length >= 20 ? 0.99 : 0.75;
  const pRef = percentile(sorted, refPct);

  let ptMaxCad: number | null = null;
  if (validPts.length > 0) {
    const filtered =
      pRef == null
        ? validPts
        : validPts.filter((_, i) => isSupportedPeak(validPts, i, pRef, 12, 10));
    if (filtered.length > 0) {
      ptMaxCad = Math.round(Math.max(...filtered));
    }
  }

  let validSessMax: number | null = null;
  if (
    summaryMaxCad != null &&
    Number.isFinite(summaryMaxCad) &&
    summaryMaxCad >= MIN_VALID_CADENCE_SPM &&
    summaryMaxCad <= MAX_VALID_CADENCE_SPM
  ) {
    const isUnrealisticJump =
      pRef != null &&
      ptMaxCad != null &&
      validPts.length >= 4 &&
      summaryMaxCad > ptMaxCad + 10 &&
      summaryMaxCad > pRef + 15;
    if (!isUnrealisticJump) {
      validSessMax = Math.round(summaryMaxCad);
    }
  }

  return validSessMax ?? ptMaxCad;
}

/**
 * Filter outlier maxHr: tolak nilai di luar [MIN_VALID_HR_BPM, MAX_VALID_HR_BPM] (35..220),
 * buang lonjakan tunggal / plateau 2-titik jauh di atas pRef tanpa dukungan >= 3 titik,
 * dan prioritaskan summaryMax bila konsisten.
 */
export function resolveSanitizedMaxHr(
  summaryMaxHr: number | null,
  points: ReadonlyArray<Pick<ActivityPoint, 'hr'>>,
): number | null {
  const validPts = points
    .filter(
      (p) =>
        p.hr != null &&
        Number.isFinite(p.hr) &&
        p.hr >= MIN_VALID_HR_BPM &&
        p.hr <= MAX_VALID_HR_BPM,
    )
    .map((p) => p.hr as number);
  const sorted = [...validPts].sort((a, b) => a - b);
  // Untuk array pendek (< 20 titik) hindari p99 jatuh ke titik outlier itu sendiri
  const refPct = sorted.length >= 20 ? 0.99 : 0.75;
  const pRef = percentile(sorted, refPct);

  let ptMaxHr: number | null = null;
  if (validPts.length > 0) {
    const filtered =
      pRef == null
        ? validPts
        : validPts.filter((_, i) => isSupportedPeak(validPts, i, pRef, 12, 10));
    if (filtered.length > 0) {
      ptMaxHr = Math.round(Math.max(...filtered));
    }
  }

  let validSessMax: number | null = null;
  if (
    summaryMaxHr != null &&
    Number.isFinite(summaryMaxHr) &&
    summaryMaxHr >= MIN_VALID_HR_BPM &&
    summaryMaxHr <= MAX_VALID_HR_BPM
  ) {
    const isUnrealisticJump =
      pRef != null &&
      ptMaxHr != null &&
      validPts.length >= 4 &&
      summaryMaxHr > ptMaxHr + 10 &&
      summaryMaxHr > pRef + 15;
    if (!isUnrealisticJump) {
      validSessMax = Math.round(summaryMaxHr);
    }
  }

  return validSessMax ?? ptMaxHr;
}
