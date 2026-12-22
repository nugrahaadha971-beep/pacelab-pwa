// Helper kanonis murni untuk proyeksi waktu lomba Riegel (eksponen default PREDICTION_RIEGEL_EXPONENT = 1.09).
import { PREDICTION_RIEGEL_EXPONENT } from '../thresholds.ts';

export interface RiegelProjectOptions {
  /** Override eksponen Riegel bila diperlukan (default: PREDICTION_RIEGEL_EXPONENT). */
  exponent?: number;
  /** Apakah hasil dibulatkan ke detik terdekat (default: true, selaras racePrediction.ts). */
  round?: boolean;
}

/**
 * Proyeksi waktu lomba memakai rumus Riegel tunggal: T2 = T1 × (D2 / D1)^exp.
 * Mengembalikan `null` bila salah satu input tidak valid / non-positif.
 */
export function projectRiegelTimeSec(
  t1Sec: number,
  d1Km: number,
  d2Km: number,
  opts: RiegelProjectOptions = {},
): number | null {
  const exponent = opts.exponent ?? PREDICTION_RIEGEL_EXPONENT;
  const round = opts.round ?? true;
  if (
    !Number.isFinite(t1Sec) ||
    t1Sec <= 0 ||
    !Number.isFinite(d1Km) ||
    d1Km <= 0 ||
    !Number.isFinite(d2Km) ||
    d2Km <= 0 ||
    !Number.isFinite(exponent)
  ) {
    return null;
  }
  const projected = t1Sec * Math.pow(d2Km / d1Km, exponent);
  if (!Number.isFinite(projected) || projected <= 0) return null;
  return round ? Math.round(projected) : projected;
}
