import { useEffect, useMemo, useState } from 'react';
import { Check, Gauge, Timer, Trophy, Watch, X } from 'lucide-react';
import { calcWorkloadMetricsV2 } from '../analytics/engineV2';
import {
  predictAllStandardDistancesFrom5K,
  type PredictionConfidence,
} from '../analytics/racePrediction';
import { distanceToKm } from '../analytics/predictor';
import type { StandardRaceDistance, UserProfile, Workout } from '../analytics/types';
import { tanakaMaxHr } from '../analytics/workload';
import { resolveMaxHr } from '../plans/hrZones';
import { fmtPace } from '../plans/pace';
import {
  buildRacePacingStrategy,
  type RacePacingStrategy,
  type RaceWeatherCondition,
} from '../plans/raceDay';
import { fmtDate } from './format';
import RacePacingStrategyCard, {
  type DistanceOption,
  type ExternalDistanceRequest,
} from './RacePacingStrategyCard';
import { StatusPill, type Tone } from './ui';

type ModalTab = 'pacing' | 'garmin';

const CONFIDENCE_TONE: Record<PredictionConfidence, Exclude<Tone, 'neutral'>> = {
  tinggi: 'good',
  sedang: 'info',
  rendah: 'warn',
};

const DISTANCE_CARDS: ReadonlyArray<{
  key: StandardRaceDistance;
  label: string;
  fallbackSec: number;
}> = [
  { key: '5K', label: '5K', fallbackSec: 39 * 60 + 50 },
  { key: '10K', label: '10K', fallbackSec: 75 * 60 },
  { key: '21.1K', label: 'Half Marathon', fallbackSec: 150 * 60 },
  { key: '42.2K', label: 'Full Marathon', fallbackSec: 300 * 60 },
];

const dec = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');

export interface RacePredictionModalProps {
  open: boolean;
  onClose: () => void;
  profile: UserProfile;
  workouts: ReadonlyArray<Workout>;
  checklistKey: string;
  checkedMap: Record<string, boolean>;
  onToggleCheck: (id: string) => void;
}

export default function RacePredictionModal({
  open,
  onClose,
  profile,
  workouts,
  checklistKey,
  checkedMap,
  onToggleCheck,
}: RacePredictionModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>('pacing');
  const [weatherCondition, setWeatherCondition] = useState<RaceWeatherCondition>('cool');
  const [activeDistance, setActiveDistance] = useState<DistanceOption>(() => {
    const d = profile.targetDistance;
    return d === '5K' || d === '10K' || d === '21.1K' || d === '42.2K' ? d : 'Custom';
  });
  const [distanceReq, setDistanceReq] = useState<ExternalDistanceRequest | null>(null);
  const [liveStrategy, setLiveStrategy] = useState<RacePacingStrategy | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveTab('pacing');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const { base5K, preds, workload } = useMemo(() => {
    const wl = calcWorkloadMetricsV2([...workouts], profile);
    const unified = predictAllStandardDistancesFrom5K([...workouts], {
      targetSeconds: profile.targetTimeSec > 0 ? profile.targetTimeSec : undefined,
      weatherCondition,
    });
    return {
      workload: wl,
      base5K: unified.base5K,
      preds: unified.byDistance,
    };
  }, [workouts, profile, weatherCondition]);

  const fallbackStrategy = useMemo(() => {
    const maxHr =
      resolveMaxHr(profile, [...workouts]) ??
      (profile.age > 0 ? tanakaMaxHr(profile.age) : 195);
    const restingHr = profile.restingHr > 0 ? profile.restingHr : 58;
    const distanceKm = distanceToKm(profile.targetDistance || '5K', profile.customDistanceKm);
    const targetSeconds =
      profile.targetTimeSec > 0 ? profile.targetTimeSec : Math.round(distanceKm * 360);
    return buildRacePacingStrategy({
      distanceKm,
      targetSeconds,
      maxHr,
      restingHr,
      weatherCondition,
      workouts,
      acwr: workload.ewmaAcwr,
      profile,
      workloadV2: workload,
    });
  }, [profile, workouts, weatherCondition, workload]);

  const activeStrategy = liveStrategy ?? fallbackStrategy;
  const garminChecklist = activeStrategy.garminSetupChecklist;
  const garminDoneCount = garminChecklist.filter((item) => Boolean(checkedMap[item.id])).length;

  const hasData = base5K.hasData && base5K.estimatedSec != null;

  const handleSelectDistanceCard = (key: StandardRaceDistance, fallbackSec: number) => {
    const pred = preds[key];
    const targetSeconds =
      key === profile.targetDistance && profile.targetTimeSec > 0
        ? profile.targetTimeSec
        : pred.estimatedSec ?? fallbackSec;
    setActiveDistance(key);
    setDistanceReq((prev) => ({
      distance: key,
      targetSeconds,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="race-prediction-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border-t border-white/10 bg-[#121216] sm:rounded-3xl sm:border"
      >
        {/* Header Sticky + 2 Tab Navigasi Cepat */}
        <header className="sticky top-0 z-20 flex-none border-b border-white/10 bg-[#121216] px-4 pb-3 pt-3 sm:px-6 sm:pt-4">
          <div aria-hidden="true" className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-white/20 sm:hidden" />

          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#BEF264]/30 bg-[#BEF264]/10 text-[#BEF264]">
                <Trophy size={18} aria-hidden />
              </div>
              <div className="min-w-0">
                <h2
                  id="race-prediction-modal-title"
                  className="truncate font-display text-base font-extrabold tracking-wide text-white sm:text-lg"
                >
                  PREDIKSI LOMBA
                </h2>
                <p className="truncate text-[11px] text-zinc-400">
                  Estimasi riwayat, kalkulator pacing &amp; setelan jam Garmin
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup jendela Prediksi Lomba"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-[#18181D] text-zinc-300 transition hover:border-white/25 hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <X size={18} aria-hidden />
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Navigasi Prediksi Lomba"
            className="mt-3 grid grid-cols-2 gap-1.5 rounded-2xl border border-white/10 bg-[#18181D] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'pacing'}
              onClick={() => setActiveTab('pacing')}
              className={`min-h-[44px] whitespace-nowrap rounded-xl px-3 font-display text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                activeTab === 'pacing'
                  ? 'bg-[#BEF264] text-[#111312]'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              Prediksi &amp; Pacing
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'garmin'}
              onClick={() => setActiveTab('garmin')}
              className={`min-h-[44px] whitespace-nowrap rounded-xl px-3 font-display text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                activeTab === 'garmin'
                  ? 'bg-[#BEF264] text-[#111312]'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              Checklist Garmin ({garminDoneCount}/{garminChecklist.length})
            </button>
          </div>
        </header>

        {/* Konten Scrollable */}
        <div className="flex-1 overflow-y-auto px-4 pb-10 pt-4 sm:px-6">
          {/* TAB 1: Prediksi & Pacing (tetap ter-mount agar state kalkulator sinkron dengan Tab 2) */}
          <div className={activeTab === 'pacing' ? 'space-y-4' : 'hidden'}>
            {/* 1. Grid 4 Jarak Prediksi (5K, 10K, HM, FM) */}
            <section
              aria-label="Grid 4 jarak prediksi waktu lomba"
              className="sport-card space-y-3 p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <Timer size={16} className="text-[#BEF264]" aria-hidden />
                    <h3 className="font-display text-sm font-bold text-white sm:text-base">
                      Prediksi 4 Jarak Lomba
                    </h3>
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Ketuk jarak untuk langsung mengisi kalkulator pacing di bawah (Riegel {dec(base5K.riegelExponent, 2)} · fase lari aktif {base5K.windowDays}h).
                  </p>
                </div>

                {hasData && (
                  <StatusPill tone={CONFIDENCE_TONE[base5K.confidence]}>
                    Keyakinan: {base5K.confidenceLabel}
                  </StatusPill>
                )}
              </div>

              {hasData ? (
                <>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {DISTANCE_CARDS.map(({ key, label, fallbackSec }) => {
                      const item = preds[key];
                      const selected = activeDistance === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleSelectDistanceCard(key, fallbackSec)}
                          aria-pressed={selected}
                          className={`sport-subcard min-h-[92px] p-3 text-left transition duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                            selected
                              ? 'border-[#BEF264]/70 bg-[#BEF264]/[0.09]'
                              : 'hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-display text-xs font-bold text-zinc-200">
                              {label}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                              {key}
                            </span>
                          </div>
                          <div className="mt-1.5 font-mono text-lg font-extrabold tabular-nums text-[#BEF264]">
                            {item.estimatedFormatted ?? '–'}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
                            {item.optimisticFormatted && item.conservativeFormatted
                              ? `${item.optimisticFormatted}–${item.conservativeFormatted}`
                              : '–'}
                          </div>
                          {item.estimatedPaceSecPerKm != null && (
                            <div className="mt-1 font-mono text-xs tabular-nums text-sky-400">
                              {fmtPace(item.estimatedPaceSecPerKm)}{' '}
                              <span className="text-zinc-400">/km</span>
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.06] bg-[#18181D]/80 px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-zinc-300">
                      <Gauge size={14} className="shrink-0 text-sky-400" aria-hidden />
                      {base5K.basisDateMs != null &&
                      base5K.basisDistanceKm != null &&
                      base5K.basisPaceSecPerKm != null ? (
                        <>
                          <span>
                            Basis utama: <strong className="text-white">{fmtDate(base5K.basisDateMs)}</strong>
                          </span>
                          <span aria-hidden className="text-zinc-600">·</span>
                          <span className="font-mono tabular-nums text-zinc-200">
                            {dec(base5K.basisDistanceKm, 2)} km ({fmtPace(base5K.basisPaceSecPerKm)}/km)
                          </span>
                          {base5K.vdotScore != null && (
                            <>
                              <span aria-hidden className="text-zinc-600">·</span>
                              <span className="font-mono font-bold tabular-nums text-[#BEF264]">
                                VDOT {dec(base5K.vdotScore, 1)}
                              </span>
                            </>
                          )}
                        </>
                      ) : (
                        <span>{base5K.validSessionCount} sesi acuan</span>
                      )}
                    </div>
                    <span className="text-[11px] text-zinc-400">
                      {base5K.validSessionCount} sesi lari aktif
                    </span>
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-dashed border-white/10 bg-[#18181D]/60 px-4 py-5 text-center">
                  <p className="text-sm font-semibold text-zinc-200">
                    Belum ada sesi acuan minimal 1,5 km
                  </p>
                  <p className="mt-1 text-xs text-zinc-400">
                    Anda tetap bisa memakai kalkulator split negatif di bawah untuk simulasi target lomba.
                  </p>
                </div>
              )}
            </section>

            {/* 2–5. Toggle Cuaca, Parameter Kalkulator, Analisis Kesiapan, 4 Fase Taktis & Tabel Split */}
            <RacePacingStrategyCard
              profile={profile}
              workouts={workouts}
              checklistKey={checklistKey}
              showGarminChecklist={false}
              checkedMap={checkedMap}
              onToggleCheck={onToggleCheck}
              externalDistanceRequest={distanceReq}
              weatherCondition={weatherCondition}
              onWeatherConditionChange={setWeatherCondition}
              onDistanceChange={setActiveDistance}
              onStrategyChange={setLiveStrategy}
            />
          </div>

          {/* TAB 2: Checklist Pengaturan Jam Garmin */}
          <div className={activeTab === 'garmin' ? 'space-y-4' : 'hidden'}>
            <section
              aria-label="Checklist pengaturan jam Garmin sebelum flag-off"
              className="sport-card space-y-4 p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Watch size={18} className="mt-0.5 shrink-0 text-[#BEF264]" aria-hidden />
                  <div>
                    <h3 className="font-display text-base font-bold text-white">
                      Checklist Pengaturan Jam Garmin
                    </h3>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      Pace Alert otomatis mengikuti rentang KM 1 s.d. finis dari kalkulator di Tab Prediksi &amp; Pacing ({activeStrategy.targetClockLabel} · {activeStrategy.avgPaceLabel}).
                    </p>
                  </div>
                </div>
                <span
                  aria-live="polite"
                  className="shrink-0 font-mono text-xs font-extrabold tabular-nums text-[#BEF264]"
                >
                  {garminDoneCount}/{garminChecklist.length} Siap
                </span>
              </div>

              <div className="space-y-2.5">
                {garminChecklist.map((item) => {
                  const done = Boolean(checkedMap[item.id]);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={done}
                      onClick={() => onToggleCheck(item.id)}
                      className={`sport-subcard flex min-h-[60px] w-full items-start gap-3 p-4 text-left transition duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                        done ? 'border-[#BEF264]/35 bg-[#BEF264]/[0.07]' : 'hover:border-white/20'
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
                            className={`text-sm font-bold ${
                              done ? 'text-zinc-400 line-through' : 'text-white'
                            }`}
                          >
                            {item.title}
                          </span>
                          <span className="font-mono text-xs font-bold tabular-nums text-[#BEF264]">
                            {item.valueLabel}
                          </span>
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-zinc-400">
                          {item.detail}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] leading-relaxed text-zinc-400">
                Status checklist tersimpan otomatis di perangkat ini dan langsung sinkron dengan kartu <strong className="text-zinc-200">PREDIKSI LOMBA</strong> di halaman Hari Ini.
              </p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
