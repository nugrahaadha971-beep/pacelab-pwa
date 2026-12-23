import { RUN_MAX_PACE_SEC, RUN_MIN_CADENCE_SPM } from '../thresholds.ts';
import type { IntervalLap, LapStepType, SessionPattern, Workout } from '../types.ts';

export type IntervalLapTone = 'work' | 'recover' | 'warmup_cooldown' | 'neutral';

export interface FormattedIntervalLapRow {
  lap: number;
  stepType: LapStepType;
  lapLabel: string;
  tone: IntervalLapTone;
  durationDistanceText: string;
  paceText: string;
  hrText: string;
  cadenceText: string;
}

export function fmtLapDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '–';
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function fmtLapPace(paceSec: number | null | undefined): string {
  if (paceSec == null || !Number.isFinite(paceSec) || paceSec <= 0) return '–';
  const total = Math.round(paceSec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} /km`;
}

export function fmtLapHr(avgHr: number | null | undefined, maxHr: number | null | undefined): string {
  const hasAvg = avgHr != null && Number.isFinite(avgHr) && avgHr > 0;
  const hasMax = maxHr != null && Number.isFinite(maxHr) && maxHr > 0;
  if (hasAvg && hasMax) return `${Math.round(avgHr)} / ${Math.round(maxHr)} bpm`;
  if (hasAvg) return `${Math.round(avgHr)} bpm`;
  if (hasMax) return `– / ${Math.round(maxHr)} bpm`;
  return '–';
}

export function shouldDefaultOpenIntervalLaps(
  w: Pick<Workout, 'workoutType' | 'runSec' | 'walkSec' | 'intervalLaps'>,
  pattern?: SessionPattern,
): boolean {
  const laps = w.intervalLaps ?? [];
  if (laps.length === 0) return false;
  if (pattern === 'interval' || pattern === 'easy_strides' || pattern === 'tempo') return true;
  if (w.workoutType === 'interval' || w.workoutType === 'tempo') return true;
  if (w.runSec != null && w.walkSec != null && w.walkSec > 0) return true;
  // Jika FIT punya metadata langkah kerja/recovery eksplisit, buka juga secara default.
  return laps.some((l) => l.stepType === 'run' || l.stepType === 'recover');
}

function inferLegacyContrastCutoff(laps: ReadonlyArray<IntervalLap>): number | null {
  if (laps.length < 3) return null;
  if (laps.some((l) => l.stepType != null)) return null;
  const validPaces = laps
    .filter((l) => l.durationSec >= 10 && l.paceSec != null && Number.isFinite(l.paceSec) && l.paceSec > 0)
    .map((l) => l.paceSec as number);
  if (validPaces.length < 3) return null;
  const minPace = Math.min(...validPaces);
  const maxPace = Math.max(...validPaces);
  if (maxPace < minPace * 1.28) return null;
  return Math.sqrt(minPace * maxPace);
}

export function formatIntervalLapRows(laps: ReadonlyArray<IntervalLap>): FormattedIntervalLapRow[] {
  const legacyCutoff = inferLegacyContrastCutoff(laps);

  return laps.map((l) => {
    let stepType: LapStepType = l.stepType ?? 'lap';
    if (l.stepType == null && legacyCutoff != null && l.paceSec != null && l.paceSec > 0) {
      stepType = l.paceSec <= legacyCutoff ? 'run' : 'recover';
    }

    let lapLabel = `Lap ${l.lap}`;
    let tone: IntervalLapTone = 'neutral';

    if (stepType === 'warmup') {
      lapLabel = `Lap ${l.lap} • WU`;
      tone = 'warmup_cooldown';
    } else if (stepType === 'cooldown') {
      lapLabel = `Lap ${l.lap} • CD`;
      tone = 'warmup_cooldown';
    } else if (stepType === 'run') {
      lapLabel = `Lap ${l.lap} • Kerja`;
      tone = 'work';
    } else if (stepType === 'recover') {
      const isWalk =
        (l.paceSec != null && Number.isFinite(l.paceSec) && l.paceSec >= RUN_MAX_PACE_SEC) ||
        (l.avgCadence != null && Number.isFinite(l.avgCadence) && l.avgCadence > 0 && l.avgCadence < RUN_MIN_CADENCE_SPM);
      lapLabel = `Lap ${l.lap} • ${isWalk ? 'Jalan' : 'Istirahat'}`;
      tone = 'recover';
    }

    const durText = fmtLapDuration(l.durationSec);
    const distText = Number.isFinite(l.distanceKm) ? `${l.distanceKm.toFixed(2)} km` : '–';
    const cadenceText =
      l.avgCadence != null && Number.isFinite(l.avgCadence) && l.avgCadence > 0
        ? `${Math.round(l.avgCadence)} spm`
        : '–';

    return {
      lap: l.lap,
      stepType,
      lapLabel,
      tone,
      durationDistanceText: `${durText} • ${distText}`,
      paceText: fmtLapPace(l.paceSec),
      hrText: fmtLapHr(l.avgHr, l.maxHr),
      cadenceText,
    };
  });
}
