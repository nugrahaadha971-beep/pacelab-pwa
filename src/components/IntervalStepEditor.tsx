import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, X } from 'lucide-react';
import { DEFAULT_MAX_HR, DEFAULT_RESTING_HR } from '../plans/hrZones';
import {
  formatDuration,
  formatTarget,
  getDisplayZoneBpm,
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

const fmtPaceMmSs = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

function formatPreviewStepLabel(step: SingleStep): string {
  if (step.kind === 'run' && step.ignoreHr && step.cadenceRange) {
    return 'Run · Stride';
  }
  if (step.kind === 'run' && step.cadenceRange && step.rpeRange && step.rpeRange[1] <= 5) {
    return 'Run · Kadens';
  }
  return KIND_STYLE[step.kind].label;
}

function formatPreviewTarget(
  step: SingleStep,
  maxHr: number,
  restingHr: number | null,
): string {
  if (step.ignoreHr) {
    return 'HR diabaikan';
  }
  if (step.targetType === 'hr_zone' && step.hrZone) {
    const [min, max] = getDisplayZoneBpm(step.hrZone, maxHr, restingHr);
    return `Z${step.hrZone} · ${min}–${max} bpm`;
  }
  if (step.targetType === 'custom_hr' && step.hrRange) {
    if (step.kind === 'recover') {
      const [z1Lo] = getZoneBpm(1, maxHr, restingHr);
      const [, z2Hi] = getZoneBpm(2, maxHr, restingHr);
      if (Math.abs(step.hrRange[0] - z1Lo) <= 2 && Math.abs(step.hrRange[1] - z2Hi) <= 2) {
        return `Z1–Z2 (jalan aktif/turun HR) · ${step.hrRange[0]}–${step.hrRange[1]} bpm`;
      }
    }
    return `${step.hrRange[0]}–${step.hrRange[1]} bpm`;
  }
  if (step.targetType === 'pace' && step.paceRange) {
    return `${fmtPaceMmSs(step.paceRange[0])}–${fmtPaceMmSs(step.paceRange[1])} /km`;
  }
  return formatTarget(step, maxHr, restingHr);
}

function previewStepExtras(step: SingleStep): string[] {
  const extras: string[] = [];
  if (step.paceRange && step.targetType !== 'pace') {
    extras.push(
      step.paceRange[0] === step.paceRange[1]
        ? `${fmtPaceMmSs(step.paceRange[0])} /km`
        : `${fmtPaceMmSs(step.paceRange[0])}–${fmtPaceMmSs(step.paceRange[1])} /km`,
    );
  }
  if (step.cadenceRange) {
    extras.push(`${step.cadenceRange[0]}–${step.cadenceRange[1]} spm`);
  }
  if (step.rpeRange) {
    extras.push(
      step.rpeRange[0] === step.rpeRange[1]
        ? `RPE ${step.rpeRange[0]}`
        : `RPE ${step.rpeRange[0]}–${step.rpeRange[1]}`,
    );
  }
  return extras;
}

export function StructuredWorkoutPreview({
  blocks,
  maxHr = DEFAULT_MAX_HR,
  restingHr = DEFAULT_RESTING_HR,
}: {
  blocks: WorkoutBlock[];
  maxHr?: number;
  restingHr?: number | null;
}) {
  if (!blocks.length) return null;

  const renderStepRow = (step: SingleStep, compact: boolean) => {
    const extras = previewStepExtras(step);
    return (
      <div
        key={step.id}
        className={
          compact
            ? 'space-y-1 rounded-lg border border-white/[0.08] bg-[#121215] px-2.5 py-1.5 text-[11px]'
            : 'space-y-1 rounded-xl border border-white/[0.08] bg-[#121215] px-3 py-2 text-xs'
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-200">
            <span
              className={`${compact ? 'h-1.5 w-1.5' : 'h-2 w-2'} rounded-full ${KIND_STYLE[step.kind].dot}`}
              aria-hidden
            />
            {formatPreviewStepLabel(step)}
          </span>
          <span className="font-mono tabular-nums text-zinc-400">
            {formatDuration(step.durationType, step.durationValue)} ·{' '}
            <span className={`font-semibold ${step.ignoreHr ? 'text-amber-300' : 'text-[#BEF264]'}`}>
              {formatPreviewTarget(step, maxHr, restingHr)}
            </span>
          </span>
        </div>
        {(extras.length > 0 || step.instruction) && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px] leading-snug text-zinc-400">
            {extras.length > 0 && (
              <span className="font-mono text-zinc-300 tabular-nums">
                {extras.join(' · ')}
              </span>
            )}
            {step.instruction && <span>{step.instruction}</span>}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-1.5">
      <WorkoutProfileBar blocks={blocks} />
      <div className="space-y-1.5">
        {blocks.map((block) =>
          block.type === 'step' ? (
            renderStepRow(block, false)
          ) : (
            <div
              key={block.id}
              className="space-y-1.5 rounded-xl border border-sky-400/25 bg-sky-400/[0.05] p-2.5"
            >
              <div className="font-mono text-xs font-extrabold tabular-nums text-sky-400">
                Repeat {block.count}×
              </div>
              <div className="space-y-1">
                {block.steps.map((sub) => renderStepRow(sub, true))}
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
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  dragHandleProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  isDragging?: boolean;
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
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
  dragHandleProps,
  isDragging = false,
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
    <div
      className={`space-y-2 rounded-xl border bg-[#18181D] p-2.5 transition-colors sm:p-3 ${
        isDragging ? 'border-[#BEF264] ring-1 ring-[#BEF264]/40' : 'border-white/10'
      }`}
    >
      <div className="flex items-start gap-1.5">
        {dragHandleProps && (
          <button
            type="button"
            aria-label={`Seret untuk mengurutkan ${style.label}`}
            title="Seret untuk mengurutkan"
            {...dragHandleProps}
            className={`mt-0.5 flex h-9 w-7 shrink-0 touch-none cursor-grab items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/[0.06] hover:text-zinc-200 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
              dragHandleProps.className ?? ''
            }`}
          >
            <GripVertical size={15} aria-hidden />
          </button>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => onToggleEdit(step.id)}
              aria-expanded={isEditing}
              className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <span className={`h-2 w-2 shrink-0 rounded-full ${style.dot}`} aria-hidden />
              <span className="truncate text-xs font-semibold text-zinc-100">{style.label}</span>
              <span className="shrink-0 text-[11px] font-semibold text-zinc-400">
                · {isEditing ? 'Tutup' : 'Ubah'}
              </span>
            </button>

            <div className="flex shrink-0 items-center gap-0.5">
              {(onMoveUp || onMoveDown) && (
                <>
                  <button
                    type="button"
                    onClick={onMoveUp}
                    disabled={!canMoveUp}
                    aria-label={`Pindahkan ${style.label} ke atas`}
                    title="Pindah ke atas"
                    className="flex h-9 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                  >
                    <ArrowUp size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    onClick={onMoveDown}
                    disabled={!canMoveDown}
                    aria-label={`Pindahkan ${style.label} ke bawah`}
                    title="Pindah ke bawah"
                    className="flex h-9 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                  >
                    <ArrowDown size={14} aria-hidden />
                  </button>
                </>
              )}

              {deletable && (
                <button
                  type="button"
                  aria-label={`Hapus langkah ${style.label}`}
                  onClick={() => onRemoveBlock(step.id)}
                  className="flex h-9 w-8 shrink-0 items-center justify-center rounded-lg text-rose-400 transition hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                >
                  <X size={15} aria-hidden />
                </button>
              )}
            </div>
          </div>

          <div
            onClick={() => onToggleEdit(step.id)}
            className="mt-0.5 cursor-pointer px-1 font-mono text-[11px] leading-snug tabular-nums text-zinc-400"
          >
            {formatDuration(step.durationType, step.durationValue)} ·{' '}
            <span className="font-semibold text-[#BEF264]">
              {formatTarget(step, maxHr, restingHr)}
            </span>
            {step.note && (
              <p className="mt-1 font-sans text-[11px] leading-snug text-zinc-400">{step.note}</p>
            )}
          </div>
        </div>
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
                const [min, max] = getDisplayZoneBpm(z, maxHr, restingHr);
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
