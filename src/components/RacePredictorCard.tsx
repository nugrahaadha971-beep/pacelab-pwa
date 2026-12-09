import { Gauge, Timer } from 'lucide-react';
import { predictRaceSuite, type PredictionConfidence } from '../analytics/predictor';
import type { UserProfile, Workout } from '../analytics/types';
import { fmtPace } from '../plans/pace';
import { fmtDate, fmtHms } from './format';
import { StatusPill, type Tone } from './ui';

const CONFIDENCE_TONE: Record<PredictionConfidence, Exclude<Tone, 'neutral'>> = {
  tinggi: 'good',
  sedang: 'info',
  rendah: 'warn',
};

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
  const suite = predictRaceSuite(workouts, profile);

  return (
    <section aria-label="Prediksi Waktu Lomba Lokal" className={`sport-card p-5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Timer size={16} className="text-[#BEF264]" aria-hidden />
            <h2 className="font-display text-base font-bold text-white">
              Prediksi Waktu Lomba
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            Estimasi Riegel &amp; VDOT offline dari riwayat lari 90 hari terakhir (eksklusif non-jalan).
          </p>
        </div>

        {suite.basisWorkout && (
          <StatusPill tone={CONFIDENCE_TONE[suite.confidence]}>
            Keyakinan: {suite.confidenceLabel}
          </StatusPill>
        )}
      </div>

      {suite.basisWorkout && suite.predictions.length > 0 ? (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {suite.predictions.map((item) => (
              <div key={item.distance} className="sport-subcard p-3.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-display text-xs font-bold text-zinc-300">{item.label}</span>
                  <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                    {item.distance}
                  </span>
                </div>
                <div className="mt-1.5 font-mono text-lg font-extrabold tabular-nums text-[#BEF264] sm:text-xl">
                  {fmtHms(item.estimatedSec)}
                </div>
                <div className="mt-1 font-mono text-xs tabular-nums text-sky-400">
                  {fmtPace(item.paceSecPerKm)} <span className="text-zinc-400">/km</span>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.06] bg-[#18181D]/60 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-zinc-300">
              <Gauge size={14} className="shrink-0 text-sky-400" aria-hidden />
              <span>
                Acuan: <strong className="text-white">{fmtDate(suite.basisWorkout.date)}</strong>
              </span>
              <span aria-hidden className="text-zinc-600">·</span>
              <span className="font-mono tabular-nums text-zinc-200">
                {dec(suite.basisWorkout.distanceKm, 2)} km ({fmtHms(suite.basisWorkout.durationSec)})
              </span>
              <span aria-hidden className="text-zinc-600">·</span>
              <span className="font-mono tabular-nums text-[#BEF264]">
                VDOT {dec(suite.basisWorkout.vdotScore, 1)}
              </span>
              {suite.basisWorkout.hrPct != null && (
                <>
                  <span aria-hidden className="text-zinc-600">·</span>
                  <span className="font-mono tabular-nums text-zinc-400">
                    {Math.round(suite.basisWorkout.hrPct * 100)}% HRmaks
                  </span>
                </>
              )}
            </div>
            <span className="text-[11px] text-zinc-400">{suite.confidenceReason}</span>
          </div>
        </div>
      ) : (
        <div className="mt-4 rounded-2xl border border-dashed border-white/10 bg-[#18181D]/60 px-4 py-6 text-center">
          <p className="text-sm font-semibold text-zinc-200">
            Belum ada sesi acuan minimal 3 km
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            Catat atau impor minimal satu sesi lari ≥ 3 km dalam 90 hari terakhir untuk menghitung estimasi waktu 5K, 10K, Half Marathon, dan Full Marathon.
          </p>
        </div>
      )}
    </section>
  );
}
