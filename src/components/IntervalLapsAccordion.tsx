import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { SessionPattern, Workout } from '../analytics/types';
import {
  formatIntervalLapRows,
  shouldDefaultOpenIntervalLaps,
  type IntervalLapTone,
} from '../analytics/lapSplitUtils';

const ROW_CLS: Record<IntervalLapTone, string> = {
  work: 'bg-[#BEF264]/[0.04]',
  recover: 'text-zinc-400',
  warmup_cooldown: 'text-zinc-400',
  neutral: '',
};

const LAP_CLS: Record<IntervalLapTone, string> = {
  work: 'font-bold text-[#BEF264]',
  recover: 'font-medium text-zinc-400',
  warmup_cooldown: 'font-medium text-sky-300/80',
  neutral: 'font-semibold text-zinc-200',
};

const PACE_CLS: Record<IntervalLapTone, string> = {
  work: 'font-mono font-bold tabular-nums text-[#BEF264]',
  recover: 'font-mono font-semibold tabular-nums text-zinc-400',
  warmup_cooldown: 'font-mono font-semibold tabular-nums text-zinc-300',
  neutral: 'font-mono font-bold tabular-nums text-[#BEF264]',
};

interface IntervalLapsAccordionProps {
  workout: Pick<Workout, 'workoutType' | 'runSec' | 'walkSec' | 'intervalLaps'>;
  pattern?: SessionPattern;
  note?: string | null;
  className?: string;
}

export function IntervalLapsAccordion({ workout, pattern, note, className = '' }: IntervalLapsAccordionProps) {
  const intervalLaps = workout.intervalLaps ?? [];
  const [open, setOpen] = useState(() => shouldDefaultOpenIntervalLaps(workout, pattern));

  if (intervalLaps.length === 0) return null;

  const rows = formatIntervalLapRows(intervalLaps);

  return (
    <div
      className={`rounded-xl border border-white/[0.08] bg-[#0C0C0E]/50 ${className}`.trim()}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3.5 text-left text-xs font-semibold text-zinc-200 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
      >
        <span className="flex items-center gap-2">
          <span>Split per Lap ({intervalLaps.length} lap)</span>
        </span>
        <ChevronDown
          strokeWidth={1.75}
          className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>

      {open && (
        <div className="overflow-x-auto border-t border-white/[0.06] px-3.5 py-2.5">
          {note && <p className="mb-2 text-[11px] text-zinc-400">{note}</p>}
          <table className="w-full min-w-[430px] text-xs">
            <thead className="text-left text-[11px] font-semibold text-zinc-400">
              <tr>
                <th className="py-1.5 pr-2">Lap &amp; Tipe</th>
                <th className="py-1.5 pr-2">Durasi / Jarak</th>
                <th className="py-1.5 pr-2">Pace</th>
                <th className="py-1.5 pr-2 text-right">HR (Avg/Max)</th>
                <th className="py-1.5 text-right">Kadens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {rows.map((r) => (
                <tr key={r.lap} className={ROW_CLS[r.tone]}>
                  <td className={`whitespace-nowrap py-1.5 pr-2 ${LAP_CLS[r.tone]}`}>
                    {r.lapLabel}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-2 font-mono tabular-nums text-zinc-300">
                    {r.durationDistanceText}
                  </td>
                  <td className={`whitespace-nowrap py-1.5 pr-2 ${PACE_CLS[r.tone]}`}>
                    {r.paceText}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-right font-mono tabular-nums text-sky-400">
                    {r.hrText}
                  </td>
                  <td className="whitespace-nowrap py-1.5 text-right font-mono tabular-nums text-amber-400">
                    {r.cadenceText}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
