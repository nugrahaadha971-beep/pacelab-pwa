import {
  MAX_VALID_CADENCE_SPM,
  MAX_VALID_HR_BPM,
  MAX_VALID_SPEED_MS,
  MIN_VALID_HR_BPM,
} from '../../analytics/thresholds.ts';
import type { ActivityPoint } from './activityModel.ts';

const percentile = (sorted: number[], p: number): number | null => {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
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

/**
 * Filter outlier maxCadence: tolak nilai > MAX_VALID_CADENCE_SPM (220),
 * buang lonjakan tunggal jauh di atas p99 tanpa dukungan sampel tetangga,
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
        p.cadSpm > 0 &&
        p.cadSpm <= MAX_VALID_CADENCE_SPM,
    )
    .map((p) => p.cadSpm as number);
  const sorted = [...validPts].sort((a, b) => a - b);
  const p99 = percentile(sorted, 0.99);

  let ptMaxCad: number | null = null;
  if (validPts.length > 0) {
    const filtered = validPts.filter((cad, i) => {
      if (validPts.length < 4 || p99 == null) return true;
      if (cad <= p99 + 12) return true;
      const prev = i > 0 ? validPts[i - 1] : null;
      const next = i < validPts.length - 1 ? validPts[i + 1] : null;
      const supportedByPrev = prev != null && Math.abs(cad - prev) <= 10;
      const supportedByNext = next != null && Math.abs(cad - next) <= 10;
      return supportedByPrev || supportedByNext;
    });
    if (filtered.length > 0) {
      ptMaxCad = Math.round(Math.max(...filtered));
    }
  }

  let validSessMax: number | null = null;
  if (
    summaryMaxCad != null &&
    Number.isFinite(summaryMaxCad) &&
    summaryMaxCad > 0 &&
    summaryMaxCad <= MAX_VALID_CADENCE_SPM
  ) {
    const isUnrealisticJump =
      p99 != null &&
      ptMaxCad != null &&
      validPts.length >= 4 &&
      summaryMaxCad > p99 + 20 &&
      summaryMaxCad >= p99 * 1.25;
    if (!isUnrealisticJump) {
      validSessMax = Math.round(summaryMaxCad);
    }
  }

  return validSessMax ?? ptMaxCad;
}

/**
 * Filter outlier maxHr: tolak nilai di luar [MIN_VALID_HR_BPM, MAX_VALID_HR_BPM] (35..220),
 * buang lonjakan tunggal jauh di atas pRef tanpa dukungan titik tetangga,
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
    const filtered = validPts.filter((hr, i) => {
      if (validPts.length < 4 || pRef == null) return true;
      if (hr <= pRef + 12) return true;
      const prev = i > 0 ? validPts[i - 1] : null;
      const next = i < validPts.length - 1 ? validPts[i + 1] : null;
      const supportedByPrev = prev != null && Math.abs(hr - prev) <= 10;
      const supportedByNext = next != null && Math.abs(hr - next) <= 10;
      return supportedByPrev || supportedByNext;
    });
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
