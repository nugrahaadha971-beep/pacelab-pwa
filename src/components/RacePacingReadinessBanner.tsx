import { AlertTriangle, CheckCircle2, Info, ThermometerSun } from 'lucide-react';
import type { RacePacingStrategy, TargetReadinessResult } from '../plans/raceDay';

interface RacePacingReadinessBannerProps {
  readiness: TargetReadinessResult | null;
  strategy: RacePacingStrategy;
  onApplyRealisticSeconds: (seconds: number) => void;
}

const dec = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');

export default function RacePacingReadinessBanner({
  readiness,
  strategy,
  onApplyRealisticSeconds,
}: RacePacingReadinessBannerProps) {
  return (
    <>
      {readiness && (
        <div aria-live="polite" className="space-y-2.5">
          {(readiness.status === 'unrealistic_danger' ||
            readiness.status === 'high_risk') && (
            <div
              role="alert"
              className={`space-y-3 rounded-2xl border p-4 ${
                readiness.status === 'unrealistic_danger'
                  ? 'border-rose-500/50 bg-rose-950/40 text-rose-100'
                  : 'border-orange-500/50 bg-orange-950/35 text-orange-100'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  size={18}
                  strokeWidth={1.75}
                  className={`mt-0.5 shrink-0 ${
                    readiness.status === 'unrealistic_danger'
                      ? 'text-rose-400'
                      : 'text-orange-400'
                  }`}
                  aria-hidden
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-display text-sm font-extrabold text-white">
                      {readiness.headline}
                    </h4>
                    {readiness.targetSuccessProbabilityPct != null && (
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-extrabold tabular-nums ${
                          readiness.status === 'unrealistic_danger'
                            ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                            : 'border-orange-400/50 bg-orange-500/20 text-orange-200'
                        }`}
                      >
                        {readiness.targetSuccessProbabilityPct}% Peluang Berhasil
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-200">
                    {readiness.detailMessage}
                  </p>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-black/35 p-3 text-xs sm:grid-cols-4">
                <div>
                  <dt className="text-[11px] text-zinc-400">Target Pace Diminta</dt>
                  <dd className="mt-0.5 font-mono text-sm font-extrabold tabular-nums text-rose-300">
                    {readiness.targetPaceLabel}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Prediksi Realistis</dt>
                  <dd className="mt-0.5 font-mono text-sm font-extrabold tabular-nums text-[#BEF264]">
                    {readiness.predictedRaceFormatted ?? '–'}
                    {readiness.predictedPaceLabel && (
                      <span className="block text-[11px] font-semibold text-zinc-300">
                        {readiness.predictedPaceLabel}
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Rentang Riwayat</dt>
                  <dd className="mt-0.5 font-mono text-xs font-bold tabular-nums text-white">
                    {readiness.optimisticFormatted && readiness.conservativeFormatted
                      ? `${readiness.optimisticFormatted}–${readiness.conservativeFormatted}`
                      : '–'}
                    <span className="block text-[10px] font-medium text-zinc-400">
                      Keyakinan {readiness.confidenceLabel} · Exp {dec(readiness.riegelExponent, 2)}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Pace Terbaik / Harian</dt>
                  <dd className="mt-0.5 font-mono text-xs font-bold tabular-nums text-zinc-200">
                    {readiness.bestRecentPaceLabel ?? '–'}
                    <span className="block text-[10px] font-medium text-zinc-400">
                      Harian: {readiness.avgEasyPaceLabel ?? '–'}
                    </span>
                  </dd>
                </div>
              </dl>

              {readiness.speedProof && (
                <p className="rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-[11px] leading-relaxed text-zinc-200">
                  <strong className="text-white">Speed Proof (28 hari): </strong>
                  {readiness.speedProof.evidenceSummary}
                </p>
              )}

              {readiness.predictedRaceSeconds != null &&
                readiness.predictedRaceFormatted != null && (
                  <button
                    type="button"
                    onClick={() => onApplyRealisticSeconds(readiness.predictedRaceSeconds!)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#BEF264] px-4 font-display text-xs font-extrabold text-[#111312] transition hover:bg-[#d4f98a] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] sm:w-auto"
                  >
                    <span>
                      Terapkan Target Realistis ({readiness.predictedRaceFormatted})
                    </span>
                  </button>
                )}
            </div>
          )}

          {readiness.status === 'stretch' && (
            <div
              role="status"
              className="space-y-3 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 text-amber-100"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  size={17}
                  strokeWidth={1.75}
                  className="mt-0.5 shrink-0 text-amber-300"
                  aria-hidden
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-display text-sm font-bold text-amber-200">
                      {readiness.headline}
                    </h4>
                    {readiness.targetSuccessProbabilityPct != null && (
                      <span className="inline-flex items-center rounded-full border border-amber-400/45 bg-amber-400/15 px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-amber-200">
                        {readiness.targetSuccessProbabilityPct}% Peluang Berhasil
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-amber-100/90">
                    {readiness.detailMessage}
                  </p>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-2 rounded-xl border border-amber-400/20 bg-black/30 p-3 text-xs sm:grid-cols-4">
                <div>
                  <dt className="text-[11px] text-zinc-400">Target Pace Diminta</dt>
                  <dd className="mt-0.5 font-mono text-sm font-bold tabular-nums text-amber-300">
                    {readiness.targetPaceLabel}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Prediksi Realistis</dt>
                  <dd className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#BEF264]">
                    {readiness.predictedRaceFormatted ?? '–'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Rentang Riwayat</dt>
                  <dd className="mt-0.5 font-mono text-xs font-bold tabular-nums text-white">
                    {readiness.optimisticFormatted && readiness.conservativeFormatted
                      ? `${readiness.optimisticFormatted}–${readiness.conservativeFormatted}`
                      : '–'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Speed Proof (28 hari)</dt>
                  <dd
                    className={`mt-0.5 text-xs font-bold ${
                      readiness.speedProof?.passed ? 'text-[#BEF264]' : 'text-amber-300'
                    }`}
                  >
                    {readiness.speedProof?.passed
                      ? `Terbukti (${dec(readiness.speedProof.qualifyingKm)} km)`
                      : 'Belum tercapai'}
                  </dd>
                </div>
              </dl>

              {readiness.predictedRaceSeconds != null &&
                readiness.predictedRaceFormatted != null && (
                  <button
                    type="button"
                    onClick={() => onApplyRealisticSeconds(readiness.predictedRaceSeconds!)}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-[#BEF264]/45 bg-[#BEF264]/15 px-3.5 text-xs font-bold text-[#BEF264] transition hover:bg-[#BEF264]/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                  >
                    Terapkan Target Realistis ({readiness.predictedRaceFormatted})
                  </button>
                )}
            </div>
          )}

          {readiness.status === 'realistic' &&
            (readiness.validSessionCount === 0 ? (
              <div className="flex items-start gap-2.5 rounded-2xl border border-white/10 bg-[#111312]/70 px-4 py-3 text-xs leading-relaxed text-zinc-300">
                <Info size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-zinc-400" aria-hidden />
                <div>
                  <p className="font-bold text-zinc-200">{readiness.headline}</p>
                  <p className="mt-0.5 text-zinc-400">{readiness.detailMessage}</p>
                </div>
              </div>
            ) : (
              <div className="space-y-2 rounded-2xl border border-[#BEF264]/35 bg-[#BEF264]/[0.07] px-4 py-3 text-xs text-zinc-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#C6F432]">
                    <CheckCircle2 size={15} strokeWidth={1.75} aria-hidden />
                    <span>{readiness.headline}</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {readiness.targetSuccessProbabilityPct != null && (
                      <span className="inline-flex items-center rounded-full border border-[#BEF264]/45 bg-[#BEF264]/15 px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-[#BEF264]">
                        {readiness.targetSuccessProbabilityPct}% Peluang Berhasil
                      </span>
                    )}
                    <span className="font-mono text-[11px] tabular-nums text-zinc-300">
                      {readiness.validSessionCount} sesi (42 hari)
                    </span>
                  </div>
                </div>
                <p className="leading-relaxed text-zinc-300">
                  Prediksi realistis:{' '}
                  <span className="font-mono font-bold tabular-nums text-white">
                    {readiness.predictedRaceFormatted}
                  </span>{' '}
                  ({readiness.predictedPaceLabel}) · Rentang:{' '}
                  <span className="font-mono font-semibold tabular-nums text-zinc-200">
                    {readiness.optimisticFormatted}–{readiness.conservativeFormatted}
                  </span>{' '}
                  · Speed Proof:{' '}
                  <span className="font-semibold text-zinc-100">
                    {readiness.speedProof?.passed ? 'Lulus (≥1 km)' : 'Perlu latihan pace'}
                  </span>
                </p>
              </div>
            ))}

          {readiness.historyWarning && readiness.validSessionCount > 0 && (
            <p className="px-1 text-[11px] text-amber-300/90">
              Catatan: {readiness.historyWarning}
            </p>
          )}

          {strategy.acwrWarning && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-100"
            >
              <AlertTriangle size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-amber-300" aria-hidden />
              <p>{strategy.acwrWarning}</p>
            </div>
          )}
        </div>
      )}

      {strategy.weatherNote && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-100"
        >
          <ThermometerSun size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-amber-300" aria-hidden />
          <div>
            <p className="font-bold text-amber-200">
              Kompensasi Cardiac Drift (+{strategy.hrDriftOffsetBpm} bpm) Aktif
            </p>
            <p className="mt-0.5 text-amber-100/90">{strategy.weatherNote}</p>
          </div>
        </div>
      )}
    </>
  );
}
