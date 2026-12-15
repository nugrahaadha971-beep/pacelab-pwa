import { Check, ChevronDown, Lightbulb, Watch } from 'lucide-react';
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
}

export function RacePacingPhasesAndSplits({
  strategy,
  expandedPhases,
  onTogglePhase,
}: RacePacingPhasesProps) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="space-y-2.5 lg:col-span-7">
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="font-semibold text-zinc-300">
            4 Fase Taktis (Ketuk untuk detail napas, cadence &amp; instruksi)
          </span>
          <span className="font-mono text-[11px] tabular-nums text-zinc-400">
            Conservative Start
          </span>
        </div>

        <ol className="space-y-2.5">
          {strategy.phases.map((item) => {
            const isOpen = expandedPhases[item.id];
            return (
              <li key={item.id} className="sport-subcard overflow-hidden transition-colors">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => onTogglePhase(item.id)}
                  className="flex min-h-[56px] w-full items-center justify-between gap-3 p-3.5 text-left transition duration-150 hover:bg-white/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#BEF264]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-400">
                      <span className="font-mono font-bold tabular-nums text-zinc-300">
                        0{item.phaseNumber}
                      </span>
                      <span aria-hidden>·</span>
                      <span className="font-mono font-semibold tabular-nums text-zinc-300">
                        {item.rangeLabel}
                      </span>
                      <span aria-hidden>·</span>
                      <span>{item.subtitle}</span>
                    </div>
                    <div className="mt-0.5 text-xs font-bold text-white sm:text-sm">
                      {item.title}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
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

        <div className="flex items-start gap-2.5 rounded-2xl border border-[#BEF264]/20 bg-[#BEF264]/10 px-3.5 py-2.5 text-xs leading-relaxed text-zinc-200">
          <Lightbulb size={15} className="mt-0.5 shrink-0 text-[#BEF264]" aria-hidden />
          <span>{strategy.goldenRule}</span>
        </div>
      </div>

      <div className="flex flex-col justify-between space-y-3 lg:col-span-5">
        <div className="sport-subcard overflow-hidden">
          <div className="flex items-baseline justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
            <h4 className="font-display text-sm font-bold text-white">
              Tabel Split Kumulatif Per KM
            </h4>
            <span className="font-mono text-xs font-semibold tabular-nums text-[#BEF264]">
              Target {strategy.targetClockLabel}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-[11px] font-medium text-zinc-400">
                  <th scope="col" className="px-4 py-2.5">
                    Patok
                  </th>
                  <th scope="col" className="px-2 py-2.5">
                    Target Pace
                  </th>
                  <th scope="col" className="px-2 py-2.5">
                    Kumulatif
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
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
                    <td className="px-4 py-2.5 font-mono font-bold tabular-nums text-white">
                      {split.label}
                    </td>
                    <td className="px-2 py-2.5 font-mono tabular-nums text-zinc-200">
                      {split.targetPaceLabel}
                    </td>
                    <td
                      className={`px-2 py-2.5 font-mono font-bold tabular-nums ${
                        split.isFinish ? 'text-[#BEF264]' : 'text-white'
                      }`}
                    >
                      {split.cumulativeLabel}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[11px] font-medium text-zinc-400">
                      {split.phaseShortLabel}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-white/15 bg-black/40">
                  <td className="px-4 py-3 font-display text-xs font-extrabold text-[#BEF264]">
                    Finis
                  </td>
                  <td className="px-2 py-3 font-mono text-xs font-bold tabular-nums text-zinc-200">
                    {strategy.avgPaceLabel}
                  </td>
                  <td className="px-2 py-3 font-mono text-sm font-extrabold tabular-nums text-[#BEF264]">
                    {strategy.targetClockLabel}
                  </td>
                  <td className="px-4 py-3 text-right text-[11px] font-semibold text-zinc-300">
                    {dec(strategy.distanceKm, strategy.distanceKm % 1 === 0 ? 0 : 1)} km
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <p className="px-1 text-[11px] leading-relaxed text-zinc-400">
          Cocokkan kolom <strong className="text-zinc-200">Kumulatif</strong> di setiap patok kilometer dengan waktu total pada layar jam Garmin kamu.
        </p>
      </div>
    </div>
  );
}

interface GarminWatchChecklistSectionProps {
  items: RacePacingStrategy['garminSetupChecklist'];
  checkedMap: Record<string, boolean>;
  onToggleCheck: (id: string) => void;
}

export function GarminWatchChecklistSection({
  items,
  checkedMap,
  onToggleCheck,
}: GarminWatchChecklistSectionProps) {
  const doneCount = items.filter((item) => Boolean(checkedMap[item.id])).length;

  return (
    <section
      aria-label="Checklist pengaturan jam Garmin sebelum flag-off"
      className="sport-card space-y-3 p-5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <Watch size={18} className="mt-0.5 shrink-0 text-[#BEF264]" aria-hidden />
          <div>
            <h3 className="font-display text-base font-bold text-white">
              Checklist Pengaturan Jam Garmin
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Pastikan setelan jam sebelum masuk starting corral
            </p>
          </div>
        </div>
        <span
          aria-live="polite"
          className="shrink-0 font-mono text-xs font-bold tabular-nums text-[#BEF264]"
        >
          {doneCount}/{items.length} Siap
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {items.map((item) => {
          const done = Boolean(checkedMap[item.id]);
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={done}
              onClick={() => onToggleCheck(item.id)}
              className={`sport-subcard flex min-h-[56px] w-full items-start gap-3 p-3.5 text-left transition duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                done ? 'border-[#BEF264]/30 bg-[#BEF264]/[0.06]' : 'hover:border-white/15'
              }`}
            >
              <span
                aria-hidden
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                  done
                    ? 'border-[#BEF264] bg-[#BEF264] text-[#111312]'
                    : 'border-zinc-500 bg-[#111312]'
                }`}
              >
                {done && <Check size={13} strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span
                    className={`text-xs font-bold sm:text-sm ${
                      done ? 'text-zinc-400 line-through' : 'text-white'
                    }`}
                  >
                    {item.title}
                  </span>
                  <span className="font-mono text-[11px] font-bold tabular-nums text-[#BEF264]">
                    {item.valueLabel}
                  </span>
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-zinc-400">
                  {item.detail}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
