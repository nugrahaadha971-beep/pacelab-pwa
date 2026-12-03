import React from 'react';
import { fmtMmSs, parsePaceInput } from './workoutBuilderUtils';

interface PaceTargetInputProps {
  stepId: string;
  paceRange?: [number, number] | null;
  minDraft?: string;
  maxDraft?: string;
  onDraftChange: (stepId: string, bound: 'min' | 'max', value: string) => void;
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

  return (
    <div className="col-span-2 grid grid-cols-2 gap-2">
      <label className="space-y-1">
        <span className="text-[11px] text-zinc-400">Pace Cepat (MM:SS)</span>
        <input
          type="text"
          placeholder="4:30"
          value={minPaceText}
          onChange={(e) => {
            const raw = e.target.value;
            onDraftChange(stepId, 'min', raw);
            const parsed = parsePaceInput(raw);
            if (parsed != null) {
              const curHi = paceRange?.[1] ?? parsed + 15;
              onPaceRangeChange([Math.min(parsed, curHi), Math.max(parsed, curHi)]);
            }
          }}
          className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono tabular-nums text-zinc-100 focus:border-[#BEF264] focus:outline-none"
        />
      </label>
      <label className="space-y-1">
        <span className="text-[11px] text-zinc-400">Pace Lambat (MM:SS)</span>
        <input
          type="text"
          placeholder="4:50"
          value={maxPaceText}
          onChange={(e) => {
            const raw = e.target.value;
            onDraftChange(stepId, 'max', raw);
            const parsed = parsePaceInput(raw);
            if (parsed != null) {
              const curLo = paceRange?.[0] ?? Math.max(120, parsed - 15);
              onPaceRangeChange([Math.min(curLo, parsed), Math.max(curLo, parsed)]);
            }
          }}
          className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono tabular-nums text-zinc-100 focus:border-[#BEF264] focus:outline-none"
        />
      </label>
    </div>
  );
};
