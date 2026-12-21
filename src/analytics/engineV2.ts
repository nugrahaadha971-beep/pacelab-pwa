// Mesin Analitik Fisiologis V2 (100% lokal-first dari db.workouts, UserProfile, dan state tidur harian).
// Murni tanpa ketergantungan DOM wajib sehingga aman dijalankan di browser maupun node:test.
import type { Workout } from './types.ts';
import { DAY_MS, safeDivide } from './workload.ts';
import { fmtPace } from '../plans/pace.ts';
import {
  SPEED_PROOF_WINDOW_DAYS,
  type SpeedProofResult,
} from './engineV2Types.ts';

export * from './engineV2Types.ts';
export * from './engineV2Workload.ts';
export * from './engineV2Readiness.ts';

function workoutEffectivePaceSec(w: Workout): number {
  if (Number.isFinite(w.avgPaceSecPerKm) && w.avgPaceSecPerKm > 0) {
    return w.avgPaceSecPerKm;
  }
  return safeDivide(w.durationSec, w.distanceKm, 360);
}

/** Hitung Speed Proof 28 hari terakhir: apakah pelari pernah menyentuh targetPace minimal 1 km akumulatif. */
export function evaluateSpeedProof28d(
  workouts: ReadonlyArray<Workout>,
  targetPaceSecPerKm: number,
  now = Date.now(),
): SpeedProofResult {
  const minDate = now - SPEED_PROOF_WINDOW_DAYS * DAY_MS;
  const recentRuns = workouts.filter(
    (w) =>
      w.workoutType !== 'walk' &&
      Number.isFinite(w.date) &&
      w.date >= minDate &&
      w.date <= now &&
      Number.isFinite(w.distanceKm) &&
      w.distanceKm > 0 &&
      Number.isFinite(w.durationSec) &&
      w.durationSec > 0,
  );

  let qualifyingKm = 0;
  let fastestPaceSecPerKm: number | null = null;
  const tolPace = targetPaceSecPerKm + 1;

  for (const w of recentRuns) {
    const overallPace = workoutEffectivePaceSec(w);
    if (fastestPaceSecPerKm == null || overallPace < fastestPaceSecPerKm) {
      fastestPaceSecPerKm = overallPace;
    }

    let matchedFromSubSplits = false;
    if (Array.isArray(w.intervalLaps) && w.intervalLaps.length > 0) {
      for (const il of w.intervalLaps) {
        if (il.paceSec != null && Number.isFinite(il.paceSec) && il.paceSec > 0) {
          if (fastestPaceSecPerKm == null || il.paceSec < fastestPaceSecPerKm) {
            fastestPaceSecPerKm = il.paceSec;
          }
          if (il.paceSec <= tolPace && Number.isFinite(il.distanceKm) && il.distanceKm > 0) {
            qualifyingKm += il.distanceKm;
            matchedFromSubSplits = true;
          }
        }
      }
    }

    if (!matchedFromSubSplits && Array.isArray(w.laps) && w.laps.length > 0) {
      for (const lap of w.laps) {
        if (Number.isFinite(lap.paceSec) && lap.paceSec > 0) {
          if (fastestPaceSecPerKm == null || lap.paceSec < fastestPaceSecPerKm) {
            fastestPaceSecPerKm = lap.paceSec;
          }
          if (lap.paceSec <= tolPace) {
            qualifyingKm += 1;
            matchedFromSubSplits = true;
          }
        }
      }
    }

    if (!matchedFromSubSplits && overallPace <= tolPace) {
      qualifyingKm += w.distanceKm;
    }
  }

  qualifyingKm = Math.round(qualifyingKm * 100) / 100;
  const passed = qualifyingKm >= 1.0;
  const targetPaceLabel = `${fmtPace(targetPaceSecPerKm)} /km`;
  const fastestRounded = fastestPaceSecPerKm != null ? Math.round(fastestPaceSecPerKm) : null;
  const fastestPaceLabel = fastestRounded != null ? `${fmtPace(fastestRounded)} /km` : null;

  const evidenceSummary = passed
    ? `Terbukti dalam 28 hari terakhir: tercatat ${qualifyingKm.toFixed(1).replace('.', ',')} km di pace ≤ ${targetPaceLabel}.`
    : fastestPaceLabel
      ? `Belum pernah menyentuh pace target (${targetPaceLabel}) minimal 1 km dalam 28 hari terakhir (pace tercepat tercatat: ${fastestPaceLabel}).`
      : `Belum ada bukti kecepatan di pace target (${targetPaceLabel}) dalam 28 hari terakhir.`;

  return {
    passed,
    targetPaceSecPerKm: Math.round(targetPaceSecPerKm),
    targetPaceLabel,
    qualifyingKm,
    fastestPaceSecPerKm: fastestRounded,
    fastestPaceLabel,
    evidenceSummary,
  };
}


