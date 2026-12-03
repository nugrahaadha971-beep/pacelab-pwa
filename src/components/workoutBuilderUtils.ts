import {
  getZoneBpm,
  type SessionCategory,
  type SingleStep,
  type StepKind,
  type WorkoutBlock,
} from '../plans/workoutTypes';

export interface WorkoutBuilderInitialData {
  date: string;
  category: SessionCategory;
  title: string;
  durationMin?: number | null;
  distanceKm?: number | null;
  hr?: [number, number] | null;
  pace?: [number, number] | null;
  structuredSteps?: WorkoutBlock[];
}

export interface WorkoutBuilderSavePayload {
  date: string;
  category: SessionCategory;
  title: string;
  durationMin: number;
  distanceKm: number;
  hrRange: [number, number];
  paceRange: [number, number] | null;
  steps: string[];
  structuredSteps: WorkoutBlock[];
}

export const KIND_STYLE: Record<StepKind, { label: string; dot: string; fill: string }> = {
  warmup: { label: 'Warm Up', dot: 'bg-rose-500', fill: '#f43f5e' },
  run: { label: 'Run', dot: 'bg-sky-400', fill: '#38bdf8' },
  recover: { label: 'Recover', dot: 'bg-zinc-400', fill: '#a1a1aa' },
  cooldown: { label: 'Cool Down', dot: 'bg-emerald-400', fill: '#34d399' },
};

export const DEFAULT_TITLE_BY_CATEGORY: Record<SessionCategory, string> = {
  easy: 'Easy Run',
  long: 'Long Run',
  speed: 'Norwegian 4×4',
  race: 'Hari Lomba',
};

export const DEFAULT_TITLES = new Set([
  ...Object.values(DEFAULT_TITLE_BY_CATEGORY),
  'Easy Run Aerobik',
  'Fartlek Ringan 5×1m',
  'Long Run Akhir Pekan',
]);

export function fmtMmSs(sec: number): string {
  const s = Number.isFinite(sec) ? Math.max(0, Math.round(sec)) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function parsePaceInput(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(trimmed);
  if (!m) return null;
  const sec = Number(m[1]) * 60 + Number(m[2]);
  return Number.isFinite(sec) && sec > 0 ? sec : null;
}

export function hasComplexBlocks(blocks?: WorkoutBlock[]): boolean {
  if (!blocks || blocks.length === 0) return false;
  if (blocks.length > 1) return true;
  return blocks[0].type === 'repeat';
}

export function inferClosestZone(
  hr: [number, number] | null | undefined,
  maxHr: number,
  restingHr: number | null,
  fallback: 1 | 2 | 3 | 4 | 5,
): 1 | 2 | 3 | 4 | 5 {
  if (!hr || !Number.isFinite(hr[0]) || !Number.isFinite(hr[1])) return fallback;
  const mid = (hr[0] + hr[1]) / 2;
  let best: 1 | 2 | 3 | 4 | 5 = fallback;
  let bestDiff = Infinity;
  for (const z of [1, 2, 3, 4, 5] as const) {
    const [lo, hi] = getZoneBpm(z, maxHr, restingHr);
    const diff = Math.abs(mid - (lo + hi) / 2);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = z;
    }
  }
  return best;
}

export function stepWeight(step: SingleStep): number {
  if (step.durationType === 'time' && step.durationValue && Number.isFinite(step.durationValue)) {
    return Math.max(60, step.durationValue);
  }
  if (step.durationType === 'distance' && step.durationValue && Number.isFinite(step.durationValue)) {
    return Math.max(60, Math.round((step.durationValue / 1000) * 390));
  }
  return 240;
}

export function stepHeightRatio(step: SingleStep): number {
  if (
    step.kind === 'run' &&
    (step.hrZone === 4 || step.hrZone === 5 || step.targetType === 'custom_hr' || step.targetType === 'pace')
  ) {
    return 1;
  }
  if (step.kind === 'run') return 0.75;
  return 0.42;
}
