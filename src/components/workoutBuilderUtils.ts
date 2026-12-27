import {
  getZoneBpm,
  type SessionCategory,
  type SingleStep,
  type StepKind,
  type WorkoutBlock,
} from '../plans/workoutTypes.ts';

export const CUSTOM_HR_MIN_BPM = 40;
export const CUSTOM_HR_MAX_BPM = 230;
export const PACE_MIN_SEC = 120;
export const PACE_MAX_SEC = 1200;

export interface StepNumericDrafts {
  hrMin?: string;
  hrMax?: string;
  min?: string;
  sec?: string;
  dist?: string;
  paceMin?: string;
  paceMax?: string;
}

export interface WorkoutBuilderInitialData {
  date: string;
  category: SessionCategory;
  title: string;
  durationMin?: number | null;
  distanceKm?: number | null;
  hr?: [number, number] | null;
  pace?: [number, number] | null;
  structuredSteps?: WorkoutBlock[];
  notes?: string | null;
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
  notes?: string;
  /** False jika hanya tanggal/hari yang berubah (atau tidak ada perubahan isi latihan). */
  contentModified?: boolean;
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

function parseDraftInt(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? Math.round(n) : null;
}

export function clampCustomHrBpm(raw: string | number | null | undefined, fallback: number): number {
  const fb = Number.isFinite(fallback) ? Math.round(fallback) : 165;
  const val = parseDraftInt(raw) ?? fb;
  return Math.max(CUSTOM_HR_MIN_BPM, Math.min(CUSTOM_HR_MAX_BPM, val));
}

export function normalizeCustomHrRange(
  rawMin: string | number | null | undefined,
  rawMax: string | number | null | undefined,
  fallback: [number, number] = [165, 185],
  edited?: 'min' | 'max',
): [number, number] {
  let lo = clampCustomHrBpm(rawMin, fallback[0]);
  let hi = clampCustomHrBpm(rawMax, fallback[1]);
  if (lo > hi) {
    if (edited === 'min') hi = lo;
    else if (edited === 'max') lo = hi;
    else [lo, hi] = [hi, lo];
  }
  return [lo, hi];
}

export function normalizeTimeDurationSec(
  rawMin: string | number | null | undefined,
  rawSec: string | number | null | undefined,
  fallbackSec = 300,
): number {
  const fb = Number.isFinite(fallbackSec) && fallbackSec >= 5 ? Math.round(fallbackSec) : 300;
  const fbMins = Math.floor(fb / 60);
  const fbSecs = fb % 60;
  const parsedMin = parseDraftInt(rawMin);
  const parsedSec = parseDraftInt(rawSec);
  const mins = parsedMin != null ? Math.max(0, parsedMin) : fbMins;
  const secs = parsedSec != null ? Math.max(0, Math.min(59, parsedSec)) : fbSecs;
  return Math.max(5, mins * 60 + secs);
}

export function normalizeDistanceMeters(
  rawDist: string | number | null | undefined,
  fallbackM = 1000,
): number {
  const fb = Number.isFinite(fallbackM) && fallbackM >= 1 ? Math.round(fallbackM) : 1000;
  const parsed = parseDraftInt(rawDist);
  return parsed != null ? Math.max(1, parsed) : fb;
}

export function normalizeCompactKm(
  rawKm: string | number | null | undefined,
  fallbackKm = 5,
): number {
  const fb = Number.isFinite(fallbackKm) && fallbackKm >= 0.1 ? fallbackKm : 5;
  if (rawKm == null) return fb;
  const str = typeof rawKm === 'string' ? rawKm.replace(',', '.').trim() : String(rawKm);
  if (!str) return fb;
  const parsed = Number(str);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.max(0.1, Math.round(parsed * 100) / 100)
    : fb;
}

export function normalizePaceRangeDraft(
  rawMin: string | undefined,
  rawMax: string | undefined,
  fallback: [number, number] = [270, 290],
  edited?: 'min' | 'max',
): [number, number] {
  const clampPace = (raw: string | undefined, fb: number) => {
    const parsed = raw != null ? parsePaceInput(raw) : null;
    const safeFb = Number.isFinite(fb) ? Math.round(fb) : 270;
    const val = parsed ?? safeFb;
    return Math.max(PACE_MIN_SEC, Math.min(PACE_MAX_SEC, val));
  };
  let lo = clampPace(rawMin, fallback[0]);
  let hi = clampPace(rawMax, fallback[1]);
  if (lo > hi) {
    if (edited === 'min') hi = lo;
    else if (edited === 'max') lo = hi;
    else [lo, hi] = [hi, lo];
  }
  return [lo, hi];
}

export function finalizeSingleStep(step: SingleStep, draft?: StepNumericDrafts): SingleStep {
  const next: SingleStep = { ...step };
  if (step.durationType === 'time') {
    next.durationValue = normalizeTimeDurationSec(draft?.min, draft?.sec, step.durationValue ?? 300);
  } else if (step.durationType === 'distance') {
    next.durationValue = normalizeDistanceMeters(draft?.dist, step.durationValue ?? 1000);
  }
  if (step.targetType === 'custom_hr') {
    const fb: [number, number] = step.hrRange ?? [165, 185];
    next.hrRange = normalizeCustomHrRange(draft?.hrMin ?? fb[0], draft?.hrMax ?? fb[1], fb);
  } else if (step.targetType === 'pace') {
    const fb: [number, number] = step.paceRange ?? [270, 290];
    next.paceRange = normalizePaceRangeDraft(draft?.paceMin, draft?.paceMax, fb);
  }
  return next;
}

export function finalizeWorkoutBlocks(
  blocks: WorkoutBlock[],
  draftsByStep: Record<string, StepNumericDrafts>,
): WorkoutBlock[] {
  return blocks.map((b) =>
    b.type === 'step'
      ? finalizeSingleStep(b, draftsByStep[b.id])
      : {
          ...b,
          steps: b.steps.map((sub) => finalizeSingleStep(sub, draftsByStep[sub.id])),
        },
  );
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

export function reorderArray<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function moveWorkoutBlock(
  blocks: WorkoutBlock[],
  blockId: string,
  direction: -1 | 1,
): WorkoutBlock[] {
  const idx = blocks.findIndex((b) => b.id === blockId);
  if (idx < 0) return blocks;
  return reorderArray(blocks, idx, idx + direction);
}

export function reorderWorkoutBlocks(
  blocks: WorkoutBlock[],
  fromId: string,
  toId: string,
): WorkoutBlock[] {
  if (fromId === toId) return blocks;
  const fromIdx = blocks.findIndex((b) => b.id === fromId);
  const toIdx = blocks.findIndex((b) => b.id === toId);
  return reorderArray(blocks, fromIdx, toIdx);
}

export function moveStepInRepeat(
  blocks: WorkoutBlock[],
  repeatId: string,
  stepId: string,
  direction: -1 | 1,
): WorkoutBlock[] {
  const repeatIdx = blocks.findIndex((b) => b.id === repeatId && b.type === 'repeat');
  if (repeatIdx < 0) return blocks;
  const repeatBlock = blocks[repeatIdx];
  if (repeatBlock.type !== 'repeat') return blocks;
  const stepIdx = repeatBlock.steps.findIndex((s) => s.id === stepId);
  if (stepIdx < 0) return blocks;
  const nextSteps = reorderArray(repeatBlock.steps, stepIdx, stepIdx + direction);
  if (nextSteps === repeatBlock.steps) return blocks;
  return blocks.map((b, i) =>
    i === repeatIdx && b.type === 'repeat' ? { ...b, steps: nextSteps } : b,
  );
}

export function reorderStepsInRepeat(
  blocks: WorkoutBlock[],
  repeatId: string,
  fromId: string,
  toId: string,
): WorkoutBlock[] {
  if (fromId === toId) return blocks;
  const repeatIdx = blocks.findIndex((b) => b.id === repeatId && b.type === 'repeat');
  if (repeatIdx < 0) return blocks;
  const repeatBlock = blocks[repeatIdx];
  if (repeatBlock.type !== 'repeat') return blocks;
  const fromIdx = repeatBlock.steps.findIndex((s) => s.id === fromId);
  const toIdx = repeatBlock.steps.findIndex((s) => s.id === toId);
  const nextSteps = reorderArray(repeatBlock.steps, fromIdx, toIdx);
  if (nextSteps === repeatBlock.steps) return blocks;
  return blocks.map((b, i) =>
    i === repeatIdx && b.type === 'repeat' ? { ...b, steps: nextSteps } : b,
  );
}
