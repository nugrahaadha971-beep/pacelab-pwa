import React from 'react';
import { fmtMmSs, normalizePaceRangeDraft } from './workoutBuilderUtils';

interface PaceTargetInputProps {
  stepId: string;
  paceRange?: [number, number] | null;
  minDraft?: string;
  maxDraft?: string;
  onDraftChange: (stepId: string, bound: 'min' | 'max', value: string | undefined) => void;
  onPaceRangeChange: (nextRange: [number, number]) => void;
}

export const PaceTargetInput: React.FC<PaceTargetInputProps> = ({
  stepId,
  paceRange,
  minDraft,
  maxDraft,
  onDraftChange,
  onPaceRangeChange,
}) => {
  const minPaceText = minDraft ?? fmtMmSs(paceRange?.[0] ?? 270);
  const maxPaceText = maxDraft ?? fmtMmSs(paceRange?.[1] ?? 290);

  const commitPace = (edited: 'min' | 'max') => {
    const nextRange = normalizePaceRangeDraft(
      minDraft,
      maxDraft,
      paceRange ?? [270, 290],
      edited,
    );
    onDraftChange(stepId, 'min', undefined);
    onDraftChange(stepId, 'max', undefined);
    onPaceRangeChange(nextRange);
  };

  return (
    <div className="col-span-2 grid grid-cols-2 gap-2">
      <label className="space-y-1">
        <span className="text-[11px] text-zinc-400">Pace Cepat (MM:SS)</span>
        <input
          type="text"
          inputMode="numeric"
          placeholder="4:30"
          value={minPaceText}
          onChange={(e) => onDraftChange(stepId, 'min', e.target.value)}
          onBlur={() => commitPace('min')}
          className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono tabular-nums text-zinc-100 focus:border-[#BEF264] focus:outline-none"
        />
      </label>
      <label className="space-y-1">
        <span className="text-[11px] text-zinc-400">Pace Lambat (MM:SS)</span>
        <input
          type="text"
          inputMode="numeric"
          placeholder="4:50"
          value={maxPaceText}
          onChange={(e) => onDraftChange(stepId, 'max', e.target.value)}
          onBlur={() => commitPace('max')}
          className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono tabular-nums text-zinc-100 focus:border-[#BEF264] focus:outline-none"
        />
      </label>
    </div>
  );
};
