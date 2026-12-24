import { ChevronDown, Lightbulb } from 'lucide-react';
import type { RacePacingStrategy, TacticalPacingPhase, TacticalPhaseId } from '../plans/raceDay';

const PHASE_TONE_ACCENT: Record<TacticalPacingPhase['tone'], string> = {
  sky: 'text-sky-300',
  lime: 'text-[#BEF264]',
  amber: 'text-amber-300',
  orange: 'text-orange-300',
};

const dec = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');

interface RacePacingPhasesProps {
  strategy: RacePacingStrategy;
  expandedPhases: Record<TacticalPhaseId, boolean>;
  onTogglePhase: (id: TacticalPhaseId) => void;
  splitsFirst?: boolean;
}

export function RacePacingPhasesAndSplits({
  strategy,
  expandedPhases,
  onTogglePhase,
  splitsFirst = false,
}: RacePacingPhasesProps) {
  const phasesBlock = (
    <div className="space-y-2 lg:col-span-7">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-zinc-300">
          4 Fase Taktis (Ketuk untuk detail)
        </span>
        <span className="font-mono text-[11px] tabular-nums text-zinc-400">
          Negative Split
        </span>
      </div>

      <ol className="space-y-2">
        {strategy.phases.map((item) => {
          const isOpen = expandedPhases[item.id];
          return (
            <li key={item.id} className="sport-subcard overflow-hidden transition-colors">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => onTogglePhase(item.id)}
                className="flex min-h-[52px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition duration-150 hover:bg-white/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#BEF264]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-zinc-400">
                    <span className="font-mono font-bold tabular-nums text-zinc-300">
                      0{item.phaseNumber}
                    </span>
                    <span aria-hidden>·</span>
                    <span className="font-mono font-semibold tabular-nums text-zinc-300">
                      {item.rangeLabel}
                    </span>
                    <span aria-hidden>·</span>
                    <span>{item.subtitle === 'Hold Back' ? 'Tahan Ritme' : item.subtitle}</span>
                  </div>
                  <div className="mt-0.5 truncate text-xs font-bold text-white sm:text-sm">
                    {item.title}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  <div className="text-right tabular-nums">
                    <div
                      className={`font-mono text-sm font-extrabold sm:text-base ${PHASE_TONE_ACCENT[item.tone]}`}
                    >
                      {item.paceLabel}
                    </div>
                    <div className="font-mono text-[11px] text-zinc-400">
                      {item.hrRangeLabel}
                    </div>
                  </div>
                  <ChevronDown
                    size={16}
                    aria-hidden
                    className={`shrink-0 text-zinc-400 transition-transform duration-150 ${
                      isOpen ? 'rotate-180 text-white' : ''
                    }`}
                  />
                </div>
              </button>

              {isOpen && (
                <div className="space-y-3 border-t border-white/[0.08] px-3.5 pb-3.5 pt-3">
                  <dl className="grid grid-cols-3 gap-2 border-b border-white/[0.06] pb-3 text-xs">
                    <div>
                      <dt className="text-[11px] text-zinc-400">
                        Zona HR ({item.hrZoneLabel})
                      </dt>
                      <dd className="mt-0.5 font-mono text-xs font-bold tabular-nums text-white sm:text-sm">
                        {item.hrRangeLabel}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-zinc-400">Target Cadence</dt>
                      <dd className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[#BEF264] sm:text-sm">
                        {item.cadenceTarget}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-zinc-400">Pola Napas</dt>
                      <dd className="mt-0.5 font-mono text-xs font-bold tabular-nums text-sky-300 sm:text-sm">
                        {item.breathingPattern}
                      </dd>
                    </div>
                  </dl>

                  {item.historyComparison && (
                    <div className="rounded-xl border border-white/10 bg-[#111312]/80 px-3 py-2 text-[11px] leading-relaxed text-zinc-300">
                      <span className="font-semibold text-[#BEF264]">Konteks Riwayat: </span>
                      <span>{item.historyComparison}</span>
                    </div>
                  )}

                  <p className="text-xs font-semibold leading-relaxed text-zinc-100">
                    {item.focusCue}
                  </p>

                  <ul className="space-y-1.5 text-xs leading-relaxed text-zinc-400">
                    {item.instructions.map((step, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span
                          aria-hidden
                          className="font-mono text-[11px] font-bold text-zinc-500"
                        >
                          {idx + 1}.
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <div className="flex items-start gap-2 rounded-2xl border border-[#BEF264]/20 bg-[#BEF264]/10 px-3.5 py-2.5 text-xs leading-relaxed text-zinc-200">
        <Lightbulb size={15} className="mt-0.5 shrink-0 text-[#BEF264]" aria-hidden />
        <span>{strategy.goldenRule}</span>
      </div>
    </div>
  );

  const splitsBlock = (
    <div className="flex flex-col justify-between space-y-2.5 lg:col-span-5">
      <div className="sport-subcard overflow-hidden">
        <div className="flex items-baseline justify-between gap-2 border-b border-white/[0.08] px-3.5 py-2.5">
          <h4 className="font-display text-xs font-bold text-white sm:text-sm">
            Split Kumulatif Per KM
          </h4>
          <span className="font-mono text-xs font-semibold tabular-nums text-[#BEF264]">
            Target {strategy.targetClockLabel}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[11px] font-medium text-zinc-400">
                <th scope="col" className="px-3.5 py-2">
                  Patok
                </th>
                <th scope="col" className="px-2 py-2">
                  Target Pace
                </th>
                <th scope="col" className="px-2 py-2">
                  Kumulatif
                </th>
                <th scope="col" className="px-3.5 py-2 text-right">
                  Fase
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {strategy.splits.map((split) => (
                <tr
                  key={split.kmIndex}
                  className={split.isFinish ? 'bg-[#BEF264]/[0.06]' : undefined}
                >
                  <td className="px-3.5 py-2 font-mono font-bold tabular-nums text-white">
                    {split.label}
                  </td>
                  <td className="px-2 py-2 font-mono tabular-nums text-zinc-200">
                    {split.targetPaceLabel}
                  </td>
                  <td
                    className={`px-2 py-2 font-mono font-bold tabular-nums ${
                      split.isFinish ? 'text-[#BEF264]' : 'text-white'
                    }`}
                  >
                    {split.cumulativeLabel}
                  </td>
                  <td className="px-3.5 py-2 text-right text-[11px] font-medium text-zinc-400">
                    {split.phaseShortLabel}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-white/15 bg-black/40">
                <td className="px-3.5 py-2.5 font-display text-xs font-extrabold text-[#BEF264]">
                  Finis
                </td>
                <td className="px-2 py-2.5 font-mono text-xs font-bold tabular-nums text-zinc-200">
                  {strategy.avgPaceLabel}
                </td>
                <td className="px-2 py-2.5 font-mono text-sm font-extrabold tabular-nums text-[#BEF264]">
                  {strategy.targetClockLabel}
                </td>
                <td className="px-3.5 py-2.5 text-right text-[11px] font-semibold text-zinc-300">
                  {dec(strategy.distanceKm, strategy.distanceKm % 1 === 0 ? 0 : 1)} km
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <p className="px-1 text-[11px] leading-relaxed text-zinc-400">
        Cocokkan kolom <strong className="text-zinc-200">Kumulatif</strong> dengan waktu total pada layar jam Garmin.
      </p>
    </div>
  );

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {splitsFirst ? (
        <>
          {splitsBlock}
          {phasesBlock}
        </>
      ) : (
        <>
          {phasesBlock}
          {splitsBlock}
        </>
      )}
    </div>
  );
}
