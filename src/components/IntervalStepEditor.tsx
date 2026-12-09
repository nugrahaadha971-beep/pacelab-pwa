import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  formatDuration,
  formatTarget,
  getZoneBpm,
  type DurationType,
  type SingleStep,
  type StepKind,
  type TargetType,
  type WorkoutBlock,
} from '../plans/workoutTypes';
import { PaceTargetInput } from './PaceTargetInput';
import {
  CUSTOM_HR_MAX_BPM,
  CUSTOM_HR_MIN_BPM,
  KIND_STYLE,
  normalizeCustomHrRange,
  normalizeDistanceMeters,
  normalizeTimeDurationSec,
  stepHeightRatio,
  stepWeight,
  type StepNumericDrafts,
} from './workoutBuilderUtils';

export function WorkoutProfileBar({ blocks }: { blocks: WorkoutBlock[] }) {
  const flatBars = blocks.flatMap((b) =>
    b.type === 'step' ? [b] : Array.from({ length: b.count }, () => b.steps).flat(),
  );
  const totalWeight = flatBars.reduce((sum, s) => sum + stepWeight(s), 0) || 1;
  const gap = 0.6;
  const usableWidth = Math.max(10, 100 - Math.max(0, flatBars.length - 1) * gap);

  let cursorX = 0;
  const rects = flatBars.map((s, idx) => {
    const w = (stepWeight(s) / totalWeight) * usableWidth;
    const h = 20 * stepHeightRatio(s);
    const y = 22 - h;
    const rect = {
      key: `${s.id}-${idx}`,
      x: cursorX,
      y,
      w: Math.max(1.2, w),
      h,
      fill: KIND_STYLE[s.kind].fill,
    };
    cursorX += w + gap;
    return rect;
  });

  return (
    <div className="rounded-xl border border-white/10 bg-[#121215] p-2">
      <svg
        viewBox="0 0 100 24"
        preserveAspectRatio="none"
        className="h-6 w-full"
        role="img"
        aria-label="Profil intensitas langkah latihan"
      >
        {rects.map((r) => (
          <rect
            key={r.key}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.h}
            rx={0.8}
            fill={r.fill}
          />
        ))}
      </svg>
    </div>
  );
}

export function StructuredWorkoutPreview({
  blocks,
  maxHr = 195,
  restingHr = 58,
}: {
  blocks: WorkoutBlock[];
  maxHr?: number;
  restingHr?: number | null;
}) {
  if (!blocks.length) return null;

  return (
    <div className="space-y-1.5">
      <WorkoutProfileBar blocks={blocks} />
      <div className="space-y-1.5">
        {blocks.map((block) =>
          block.type === 'step' ? (
            <div
              key={block.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#121215] px-3 py-2 text-xs"
            >
              <span className="inline-flex items-center gap-2 font-semibold text-zinc-200">
                <span className={`h-2 w-2 rounded-full ${KIND_STYLE[block.kind].dot}`} aria-hidden />
                {KIND_STYLE[block.kind].label}
              </span>
              <span className="font-mono tabular-nums text-zinc-400">
                {formatDuration(block.durationType, block.durationValue)} ·{' '}
                <span className="font-semibold text-[#BEF264]">
                  {formatTarget(block, maxHr, restingHr)}
                </span>
              </span>
            </div>
          ) : (
            <div
              key={block.id}
              className="space-y-1.5 rounded-xl border border-sky-400/25 bg-sky-400/[0.05] p-2.5"
            >
              <div className="font-mono text-xs font-extrabold tabular-nums text-sky-400">
                Repeat {block.count}×
              </div>
              <div className="space-y-1">
                {block.steps.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#121215] px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-200">
                      <span className={`h-1.5 w-1.5 rounded-full ${KIND_STYLE[sub.kind].dot}`} aria-hidden />
                      {KIND_STYLE[sub.kind].label}
                    </span>
                    <span className="font-mono tabular-nums text-zinc-400">
                      {formatDuration(sub.durationType, sub.durationValue)} ·{' '}
                      <span className="font-semibold text-[#BEF264]">
                        {formatTarget(sub, maxHr, restingHr)}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

interface IntervalStepCardProps {
  step: SingleStep;
  deletable: boolean;
  isEditing: boolean;
  maxHr: number;
  restingHr: number | null;
  minPaceDraft?: string;
  maxPaceDraft?: string;
  onToggleEdit: (stepId: string) => void;
  onUpdateStep: (stepId: string, patch: Partial<SingleStep>) => void;
  onRemoveBlock: (stepId: string) => void;
  onPaceDraftChange: (stepId: string, bound: 'min' | 'max', value: string | undefined) => void;
  onStepDraftChange?: (stepId: string, field: keyof StepNumericDrafts, value: string | undefined) => void;
}

export const IntervalStepCard: React.FC<IntervalStepCardProps> = ({
  step,
  deletable,
  isEditing,
  maxHr,
  restingHr,
  minPaceDraft,
  maxPaceDraft,
  onToggleEdit,
  onUpdateStep,
  onRemoveBlock,
  onPaceDraftChange,
  onStepDraftChange,
}) => {
  const style = KIND_STYLE[step.kind];

  const [hrMinStr, setHrMinStr] = useState(() => String(step.hrRange?.[0] ?? 165));
  const [hrMaxStr, setHrMaxStr] = useState(() => String(step.hrRange?.[1] ?? 185));
  const [minStr, setMinStr] = useState(() => String(Math.floor((step.durationValue ?? 300) / 60)));
  const [secStr, setSecStr] = useState(() => String((step.durationValue ?? 300) % 60));
  const [distStr, setDistStr] = useState(() => String(step.durationValue ?? 1000));

  useEffect(() => {
    setHrMinStr(String(step.hrRange?.[0] ?? 165));
    setHrMaxStr(String(step.hrRange?.[1] ?? 185));
    const secVal = step.durationValue ?? 300;
    setMinStr(String(Math.floor(secVal / 60)));
    setSecStr(String(secVal % 60));
    setDistStr(String(step.durationValue ?? 1000));
  }, [isEditing, step.id, step.targetType, step.durationType]);

  const commitHr = (edited: 'min' | 'max') => {
    const [lo, hi] = normalizeCustomHrRange(
      hrMinStr,
      hrMaxStr,
      step.hrRange ?? [165, 185],
      edited,
    );
    setHrMinStr(String(lo));
    setHrMaxStr(String(hi));
    onStepDraftChange?.(step.id, 'hrMin', undefined);
    onStepDraftChange?.(step.id, 'hrMax', undefined);
    onUpdateStep(step.id, { hrRange: [lo, hi] });
  };

  const commitTime = () => {
    const nextSec = normalizeTimeDurationSec(minStr, secStr, step.durationValue ?? 300);
    setMinStr(String(Math.floor(nextSec / 60)));
    setSecStr(String(nextSec % 60));
    onStepDraftChange?.(step.id, 'min', undefined);
    onStepDraftChange?.(step.id, 'sec', undefined);
    onUpdateStep(step.id, { durationValue: nextSec });
  };

  const commitDist = () => {
    const nextM = normalizeDistanceMeters(distStr, step.durationValue ?? 1000);
    setDistStr(String(nextM));
    onStepDraftChange?.(step.id, 'dist', undefined);
    onUpdateStep(step.id, { durationValue: nextM });
  };

  return (
    <div className="space-y-2 rounded-xl border border-white/10 bg-[#18181D] p-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onToggleEdit(step.id)}
          aria-expanded={isEditing}
          className="flex min-h-[44px] flex-1 items-center justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
        >
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-100">
              <span className={`h-2 w-2 rounded-full ${style.dot}`} aria-hidden />
              <span>{style.label}</span>
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
              {formatDuration(step.durationType, step.durationValue)} ·{' '}
              <span className="font-semibold text-[#BEF264]">
                {formatTarget(step, maxHr, restingHr)}
              </span>
            </div>
            {step.note && (
              <p className="mt-1 text-[11px] leading-snug text-zinc-400">{step.note}</p>
            )}
          </div>
          <span className="text-xs font-semibold text-zinc-400">
            {isEditing ? 'Tutup' : 'Ubah'}
          </span>
        </button>

        {deletable && (
          <button
            type="button"
            aria-label={`Hapus langkah ${style.label}`}
            onClick={() => onRemoveBlock(step.id)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-rose-400 transition hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          >
            <X size={16} aria-hidden />
          </button>
        )}
      </div>

      {isEditing && (
        <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-2.5 text-xs">
          <label className="space-y-1">
            <span className="text-zinc-400">Jenis</span>
            <select
              value={step.kind}
              onChange={(e) => onUpdateStep(step.id, { kind: e.target.value as StepKind })}
              className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 text-zinc-100 focus:border-[#BEF264] focus:outline-none"
            >
              <option value="warmup">Warm Up</option>
              <option value="run">Run</option>
              <option value="recover">Recover</option>
              <option value="cooldown">Cool Down</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-zinc-400">Tipe Durasi</span>
            <select
              value={step.durationType}
              onChange={(e) => {
                const nextDur = e.target.value as DurationType;
                onUpdateStep(step.id, {
                  durationType: nextDur,
                  durationValue: nextDur === 'distance' ? 1000 : nextDur === 'time' ? 300 : undefined,
                });
              }}
              className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 text-zinc-100 focus:border-[#BEF264] focus:outline-none"
            >
              <option value="time">Waktu (mm:ss)</option>
              <option value="distance">Jarak (meter)</option>
              <option value="open">Tombol Lap</option>
            </select>
          </label>

          {step.durationType === 'time' && (
            <div className="col-span-2 grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-zinc-400">Menit</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={minStr}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setMinStr(raw);
                    onStepDraftChange?.(step.id, 'min', raw);
                  }}
                  onBlur={commitTime}
                  className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono tabular-nums text-zinc-100 focus:border-[#BEF264] focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-400">Detik</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={59}
                  value={secStr}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setSecStr(raw);
                    onStepDraftChange?.(step.id, 'sec', raw);
                  }}
                  onBlur={commitTime}
                  className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono tabular-nums text-zinc-100 focus:border-[#BEF264] focus:outline-none"
                />
              </label>
            </div>
          )}

          {step.durationType === 'distance' && (
            <label className="space-y-1">
              <span className="text-zinc-400">Meter</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                value={distStr}
                onChange={(e) => {
                  const raw = e.target.value;
                  setDistStr(raw);
                  onStepDraftChange?.(step.id, 'dist', raw);
                }}
                onBlur={commitDist}
                className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono tabular-nums text-zinc-100 focus:border-[#BEF264] focus:outline-none"
              />
            </label>
          )}

          <label className={step.durationType === 'distance' ? 'space-y-1' : 'col-span-2 space-y-1'}>
            <span className="text-zinc-400">Target</span>
            <select
              value={step.targetType}
              onChange={(e) => {
                const nextTarget = e.target.value as TargetType;
                onUpdateStep(step.id, {
                  targetType: nextTarget,
                  hrZone: nextTarget === 'hr_zone' ? step.hrZone ?? 2 : step.hrZone,
                  hrRange: nextTarget === 'custom_hr' ? step.hrRange ?? [166, 185] : step.hrRange,
                  paceRange: nextTarget === 'pace' ? step.paceRange ?? [270, 290] : step.paceRange,
                });
              }}
              className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 text-zinc-100 focus:border-[#BEF264] focus:outline-none"
            >
              <option value="hr_zone">Zona HR (Z1–Z5)</option>
              <option value="custom_hr">Custom HR (bpm)</option>
              <option value="pace">Target Pace (/km)</option>
              <option value="none">Tanpa Target</option>
            </select>
          </label>

          {step.targetType === 'hr_zone' && (
            <div className="col-span-2 grid grid-cols-5 gap-1.5 pt-1">
              {([1, 2, 3, 4, 5] as const).map((z) => {
                const [min, max] = getZoneBpm(z, maxHr, restingHr);
                const active = step.hrZone === z;
                return (
                  <button
                    key={z}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdateStep(step.id, { hrZone: z })}
                    className={`min-h-[44px] rounded-xl border py-1.5 font-mono text-[11px] font-bold tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                      active
                        ? 'border-[#BEF264] bg-[#BEF264] text-[#09090B]'
                        : 'border-white/10 bg-[#121215] text-zinc-300'
                    }`}
                  >
                    Z{z}
                    <span className="block text-[9px] font-medium opacity-85">
                      {min}-{max}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {step.targetType === 'custom_hr' && (
            <div className="col-span-2 grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">HR Min (bpm)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={CUSTOM_HR_MIN_BPM}
                  max={CUSTOM_HR_MAX_BPM}
                  value={hrMinStr}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setHrMinStr(raw);
                    onStepDraftChange?.(step.id, 'hrMin', raw);
                  }}
                  onBlur={() => commitHr('min')}
                  className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono tabular-nums text-zinc-100 focus:border-[#BEF264] focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">HR Maks (bpm)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={CUSTOM_HR_MIN_BPM}
                  max={CUSTOM_HR_MAX_BPM}
                  value={hrMaxStr}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setHrMaxStr(raw);
                    onStepDraftChange?.(step.id, 'hrMax', raw);
                  }}
                  onBlur={() => commitHr('max')}
                  className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono tabular-nums text-zinc-100 focus:border-[#BEF264] focus:outline-none"
                />
              </label>
            </div>
          )}

          {step.targetType === 'pace' && (
            <PaceTargetInput
              stepId={step.id}
              paceRange={step.paceRange}
              minDraft={minPaceDraft}
              maxDraft={maxPaceDraft}
              onDraftChange={onPaceDraftChange}
              onPaceRangeChange={(paceRange) => onUpdateStep(step.id, { paceRange })}
            />
          )}
        </div>
      )}
    </div>
  );
};
