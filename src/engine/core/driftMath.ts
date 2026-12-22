// Perhitungan murni cardiac drift per lap (aerobic decoupling) agar core/maf.ts dan analytics/drift.ts
// berbagi satu implementasi tanpa melanggar arah DAG (core -> analytics).
import {
  DRIFT_MAX_WALK_SHARE,
  DRIFT_MIN_WORK_SEC,
  MAX_VALID_HR_BPM,
  MIN_VALID_HR_BPM,
} from '../thresholds.ts';
import type { LapSplit } from '../types.ts';
import { safeDivide } from './math.ts';

export const MIN_CARDIAC_DRIFT_LAP_DIST_M = 800;

export interface CardiacDriftOptions {
  /** Durasi sesi (detik); bila < ambang (`DRIFT_MIN_WORK_SEC`) drift dikembalikan null. */
  durationSec?: number;
  /** Porsi jalan kaki (0..1); bila >= `DRIFT_MAX_WALK_SHARE` (0,15) drift dikembalikan null. */
  walkShare?: number | null;
  /** Override ambang durasi minimum (default `DRIFT_MIN_WORK_SEC` = 1200 dtk). */
  minDurationSec?: number;
}

/**
 * Cardiac drift = penurunan EF antara paruh pertama dan kedua lap (aerobic decoupling).
 * Positif = efisiensi turun. Butuh minimal 4 lap valid dengan HR, durasi >= ambang, dan walkShare < 15%.
 */
export function cardiacDrift(laps: LapSplit[], opts?: CardiacDriftOptions): number | null {
  const minDurationSec = opts?.minDurationSec ?? DRIFT_MIN_WORK_SEC;
  if (opts?.durationSec != null && (!Number.isFinite(opts.durationSec) || opts.durationSec < minDurationSec)) {
    return null;
  }
  if (opts?.walkShare != null && Number.isFinite(opts.walkShare) && opts.walkShare >= DRIFT_MAX_WALK_SHARE) {
    return null;
  }

  const allValid = laps.filter(
    (l): l is LapSplit & { avgHr: number } =>
      l.avgHr != null &&
      Number.isFinite(l.avgHr) &&
      l.avgHr >= MIN_VALID_HR_BPM &&
      l.avgHr <= MAX_VALID_HR_BPM &&
      Number.isFinite(l.paceSec) &&
      l.paceSec > 0,
  );
  const fullOnly = allValid.filter((l) => !l.isPartial && (l.distM ?? 1000) >= MIN_CARDIAC_DRIFT_LAP_DIST_M);
  const u = fullOnly.length >= 4 ? fullOnly : allValid;
  if (u.length < 4) return null;

  const h = Math.floor(u.length / 2);
  const ef = (ls: typeof u) => {
    let distSum = 0;
    let timeSum = 0;
    let hrWeighted = 0;
    for (const l of ls) {
      const distM = l.distM != null && Number.isFinite(l.distM) && l.distM > 0 ? l.distM : 1000;
      distSum += distM;
      timeSum += (l.paceSec * distM) / 1000;
      hrWeighted += l.avgHr * distM;
    }
    const meanPace = safeDivide(timeSum * 1000, distSum, 0);
    const meanHr = safeDivide(hrWeighted, distSum, 0);
    const speed = safeDivide(60000, meanPace, 0);
    return safeDivide(speed, meanHr, 0);
  };
  const e1 = ef(u.slice(0, h));
  const e2 = ef(u.slice(h));
  if (e1 <= 0 || !Number.isFinite(e1) || !Number.isFinite(e2)) return null;
  const drift = safeDivide((e1 - e2) * 100, e1, NaN);
  return Number.isFinite(drift) ? drift : null;
}
