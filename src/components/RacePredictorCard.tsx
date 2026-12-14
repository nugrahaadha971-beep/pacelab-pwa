import { useMemo } from 'react';
import { Gauge, Timer } from 'lucide-react';
import {
  calcWorkloadMetricsV2,
  predictStandardDistancesV2,
  type RacePredictionV2,
} from '../analytics/engineV2';
import type { StandardRaceDistance, UserProfile, Workout } from '../analytics/types';
import { fmtPace } from '../plans/pace';
import { fmtDate } from './format';
import { StatusPill, type Tone } from './ui';

const CONFIDENCE_TONE: Record<RacePredictionV2['confidence'], Exclude<Tone, 'neutral'>> = {
  tinggi: 'good',
  sedang: 'info',
  rendah: 'warn',
};

const DISTANCE_CARDS: ReadonlyArray<{ key: StandardRaceDistance; label: string }> = [
  { key: '5K', label: '5K' },
  { key: '10K', label: '10K' },
  { key: '21.1K', label: 'Half Marathon' },
  { key: '42.2K', label: 'Full Marathon' },
];

const dec = (x: number, digits = 1) => x.toFixed(digits).replace('.', ',');

export default function RacePredictorCard({
  profile,
  workouts,
  className = '',
}: {
  profile: UserProfile;
  workouts: Workout[];
  className?: string;
}) {
  const { preds, workload } = useMemo(() => {
    const wl = calcWorkloadMetricsV2(workouts, profile);
    return {
      workload: wl,
      preds: predictStandardDistancesV2(workouts, profile, wl),
    };
  }, [workouts, profile]);

  const refPred = preds['5K'];
  const hasData = refPred.validSessionCount > 0 && refPred.realisticSeconds != null;
  const topEffort = refPred.topEfforts[0] ?? null;

  return (
    <section aria-label="Prediksi Waktu Lomba V2" className={`sport-card p-5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Timer size={16} className="text-[#BEF264]" aria-hidden />
            <h2 className="font-display text-base font-bold text-white">
              Prediksi Waktu Lomba Realistis
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            Kalibrasi Top 3 performa 56 hari terakhir (peluruhan waktu + Riegel dinamis {dec(refPred.riegelExponent, 2)}).
          </p>
        </div>

        {hasData && (
          <StatusPill tone={CONFIDENCE_TONE[refPred.confidence]}>
            Keyakinan: {refPred.confidenceLabel}
          </StatusPill>
        )}
      </div>

      {hasData ? (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {DISTANCE_CARDS.map(({ key, label }) => {
              const item = preds[key];
              return (
                <div key={key} className="sport-subcard p-3.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-display text-xs font-bold text-zinc-300">{label}</span>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-500">{key}</span>
                  </div>
                  <div className="mt-1.5 font-mono text-lg font-extrabold tabular-nums text-[#BEF264] sm:text-xl">
                    {item.realisticFormatted ?? '–'}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-300">
                    {item.optimisticFormatted && item.conservativeFormatted
                      ? `${item.optimisticFormatted}–${item.conservativeFormatted}`
                      : '–'}
                  </div>
                  {item.realisticPaceSecPerKm != null && (
                    <div className="mt-1 font-mono text-xs tabular-nums text-sky-400">
                      {fmtPace(item.realisticPaceSecPerKm)} <span className="text-zinc-400">/km</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-col gap-1.5 rounded-2xl border border-white/[0.06] bg-[#18181D]/60 px-3.5 py-2.5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-zinc-300">
              <Gauge size={14} className="shrink-0 text-sky-400" aria-hidden />
              {topEffort ? (
                <>
                  <span>
                    Basis utama: <strong className="text-white">{fmtDate(topEffort.date)}</strong>
                  </span>
                  <span aria-hidden className="text-zinc-600">·</span>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {dec(topEffort.distanceKm, 2)} km ({fmtPace(topEffort.paceSecPerKm)}/km)
                  </span>
                  <span aria-hidden className="text-zinc-600">·</span>
                  <span className="font-mono tabular-nums text-[#BEF264]">
                    VDOT {dec(topEffort.vdotScore, 1)}
                  </span>
                </>
              ) : (
                <span>{refPred.validSessionCount} sesi acuan</span>
              )}
              {workload.latestDecouplingPct != null && (
                <>
                  <span aria-hidden className="text-zinc-600">·</span>
                  <span className="font-mono tabular-nums text-zinc-300">
                    Pa:Hr {dec(workload.latestDecouplingPct, 1)}%
                  </span>
                </>
              )}
            </div>
            <span className="text-[11px] text-zinc-400">{refPred.riegelReason}</span>
          </div>
        </div>
      ) : (
        <div className="mt-4 rounded-2xl border border-dashed border-white/10 bg-[#18181D]/60 px-4 py-6 text-center">
          <p className="text-sm font-semibold text-zinc-200">
            Belum ada sesi acuan minimal 1,5 km
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            Catat atau impor minimal satu sesi lari ≥ 1,5 km dalam 56 hari terakhir untuk membuka rentang prediksi optimis–konservatif 5K hingga Full Marathon.
          </p>
        </div>
      )}
    </section>
  );
}
