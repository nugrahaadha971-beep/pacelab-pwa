import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  Info,
  Lightbulb,
  RotateCcw,
  Sun,
  ThermometerSun,
  Watch,
} from 'lucide-react';
import { calcWorkloadMetricsV2 } from '../analytics/engineV2';
import { distanceToKm } from '../analytics/predictor';
import type { RaceDistance, UserProfile, Workout } from '../analytics/types';
import { tanakaMaxHr } from '../analytics/workload';
import { parseDuration } from '../parsers/manual';
import { resolveMaxHr } from '../plans/hrZones';
import {
  buildRacePacingStrategy,
  formatSplitClock,
  loadRaceChecklist,
  saveRaceChecklist,
  type RacePacingStrategy,
  type RaceWeatherCondition,
  type TacticalPacingPhase,
  type TacticalPhaseId,
} from '../plans/raceDay';
import { fmtHms } from './format';

export type DistanceOption = '5K' | '10K' | '21.1K' | '42.2K' | 'Custom';

export interface ExternalDistanceRequest {
  distance: DistanceOption;
  targetSeconds?: number | null;
  seq: number;
}

interface RacePacingStrategyCardProps {
  profile: UserProfile;
  workouts: ReadonlyArray<Workout>;
  checklistKey?: string;
  showGarminChecklist?: boolean;
  checkedMap?: Record<string, boolean>;
  onToggleCheck?: (id: string) => void;
  externalDistanceRequest?: ExternalDistanceRequest | null;
  weatherCondition?: RaceWeatherCondition;
  onWeatherConditionChange?: (cond: RaceWeatherCondition) => void;
  onDistanceChange?: (distance: DistanceOption) => void;
  onStrategyChange?: (strategy: RacePacingStrategy) => void;
  className?: string;
}

const STANDARD_DISTANCES = new Set<DistanceOption>(['5K', '10K', '21.1K', '42.2K']);

const DISTANCE_PRESETS: ReadonlyArray<{ value: DistanceOption; label: string; km: number }> = [
  { value: '5K', label: '5K (5 km)', km: 5 },
  { value: '10K', label: '10K (10 km)', km: 10 },
  { value: '21.1K', label: 'HM (21,1 km)', km: 21.1 },
  { value: '42.2K', label: 'FM (42,2 km)', km: 42.2 },
  { value: 'Custom', label: 'Custom', km: 5 },
];

const TIME_PRESETS_BY_DISTANCE: Partial<
  Record<DistanceOption, ReadonlyArray<{ label: string; seconds: number }>>
> = {
  '5K': [
    { label: '38:30', seconds: 38 * 60 + 30 },
    { label: '39:50', seconds: 39 * 60 + 50 },
    { label: '41:00', seconds: 41 * 60 },
    { label: '42:30', seconds: 42 * 60 + 30 },
  ],
  '10K': [
    { label: '1:12:00', seconds: 72 * 60 },
    { label: '1:15:00', seconds: 75 * 60 },
    { label: '1:20:00', seconds: 80 * 60 },
    { label: '1:25:00', seconds: 85 * 60 },
  ],
  '21.1K': [
    { label: '2:25:00', seconds: 145 * 60 },
    { label: '2:30:00', seconds: 150 * 60 },
    { label: '2:35:00', seconds: 155 * 60 },
    { label: '2:45:00', seconds: 165 * 60 },
  ],
  '42.2K': [
    { label: '4:30:00', seconds: 270 * 60 },
    { label: '4:45:00', seconds: 285 * 60 },
    { label: '5:00:00', seconds: 300 * 60 },
    { label: '5:30:00', seconds: 330 * 60 },
  ],
};

const PHASE_TONE_ACCENT: Record<TacticalPacingPhase['tone'], string> = {
  sky: 'text-sky-300',
  lime: 'text-[#BEF264]',
  amber: 'text-amber-300',
  orange: 'text-orange-300',
};

const dec = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');

function formatEditableDuration(totalSec: number): string {
  const safe = Number.isFinite(totalSec) && totalSec > 0 ? Math.round(totalSec) : 2390;
  if (safe < 3600) {
    return formatSplitClock(safe);
  }
  return fmtHms(safe);
}

export default function RacePacingStrategyCard({
  profile,
  workouts,
  checklistKey = 'calculator',
  showGarminChecklist = true,
  checkedMap: externalCheckedMap,
  onToggleCheck: externalToggleCheck,
  externalDistanceRequest,
  weatherCondition: externalWeatherCondition,
  onWeatherConditionChange,
  onDistanceChange,
  onStrategyChange,
  className = '',
}: RacePacingStrategyCardProps) {
  const profileMaxHr = useMemo(() => {
    const resolved = resolveMaxHr(profile, [...workouts]);
    return resolved ?? (profile.age > 0 ? tanakaMaxHr(profile.age) : 195);
  }, [profile, workouts]);

  const profileRestHr = profile.restingHr > 0 ? profile.restingHr : 58;
  const rawDistance: RaceDistance = profile.targetDistance || '5K';
  const profileDistance: DistanceOption = STANDARD_DISTANCES.has(rawDistance as DistanceOption)
    ? (rawDistance as DistanceOption)
    : 'Custom';
  const profileCustomKm =
    profile.customDistanceKm && profile.customDistanceKm > 0
      ? profile.customDistanceKm
      : distanceToKm(rawDistance);
  const profileTargetSec =
    profile.targetTimeSec > 0
      ? profile.targetTimeSec
      : Math.round(distanceToKm(rawDistance, profileCustomKm) * 360);

  const [distancePreset, setDistancePreset] = useState<DistanceOption>(profileDistance);
  const [customKmInput, setCustomKmInput] = useState<string>(String(profileCustomKm));
  const [targetTimeInput, setTargetTimeInput] = useState<string>(() =>
    formatEditableDuration(profileTargetSec),
  );
  const [maxHrInput, setMaxHrInput] = useState<string>(String(profileMaxHr));
  const [restingHrInput, setRestingHrInput] = useState<string>(String(profileRestHr));
  const [localWeatherCondition, setLocalWeatherCondition] = useState<RaceWeatherCondition>('cool');
  const weatherCondition = externalWeatherCondition ?? localWeatherCondition;
  const setWeatherCondition = (cond: RaceWeatherCondition) => {
    if (onWeatherConditionChange) {
      onWeatherConditionChange(cond);
    } else {
      setLocalWeatherCondition(cond);
    }
  };
  const [expandedPhases, setExpandedPhases] = useState<Record<TacticalPhaseId, boolean>>({
    hold_back: true,
    lock_in: false,
    push_through: false,
    negative_kick: false,
  });

  const [localCheckedMap, setLocalCheckedMap] = useState<Record<string, boolean>>(() =>
    loadRaceChecklist(checklistKey),
  );

  useEffect(() => {
    if (externalCheckedMap !== undefined) return;
    setLocalCheckedMap(loadRaceChecklist(checklistKey));
  }, [checklistKey, externalCheckedMap]);

  // Sinkronkan ulang jika target profil berubah dari tab Profil / Modal
  useEffect(() => {
    setDistancePreset(profileDistance);
    setCustomKmInput(String(profileCustomKm));
    setTargetTimeInput(formatEditableDuration(profileTargetSec));
  }, [profileDistance, profileCustomKm, profileTargetSec]);

  useEffect(() => {
    setMaxHrInput(String(profileMaxHr));
    setRestingHrInput(String(profileRestHr));
  }, [profileMaxHr, profileRestHr]);

  useEffect(() => {
    if (!externalDistanceRequest) return;
    setDistancePreset(externalDistanceRequest.distance);
    if (
      externalDistanceRequest.targetSeconds != null &&
      Number.isFinite(externalDistanceRequest.targetSeconds) &&
      externalDistanceRequest.targetSeconds > 0
    ) {
      setTargetTimeInput(formatEditableDuration(externalDistanceRequest.targetSeconds));
    }
  }, [externalDistanceRequest?.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    onDistanceChange?.(distancePreset);
  }, [distancePreset]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeCheckedMap = externalCheckedMap ?? localCheckedMap;
  const handleToggleChecklist = (id: string) => {
    if (externalToggleCheck) {
      externalToggleCheck(id);
      return;
    }
    setLocalCheckedMap((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveRaceChecklist(checklistKey, next);
      return next;
    });
  };

  const parsedCustomKm = Number(customKmInput.replace(',', '.'));
  const effectiveDistanceKm =
    distancePreset === 'Custom'
      ? Number.isFinite(parsedCustomKm) && parsedCustomKm >= 0.5 && parsedCustomKm <= 200
        ? parsedCustomKm
        : profileCustomKm
      : distanceToKm(distancePreset, profileCustomKm);

  const parsedDurationSec = parseDuration(targetTimeInput);
  const durationInvalid =
    targetTimeInput.trim().length > 0 &&
    (parsedDurationSec == null || parsedDurationSec < 60);
  const effectiveTargetSec =
    parsedDurationSec != null && parsedDurationSec >= 60
      ? parsedDurationSec
      : profileTargetSec;

  const parsedMaxHr = Number(maxHrInput);
  const effectiveMaxHr =
    Number.isFinite(parsedMaxHr) && parsedMaxHr >= 120 && parsedMaxHr <= 230
      ? Math.round(parsedMaxHr)
      : profileMaxHr;

  const parsedRestHr = Number(restingHrInput);
  const effectiveRestHr =
    Number.isFinite(parsedRestHr) && parsedRestHr >= 30 && parsedRestHr < effectiveMaxHr
      ? Math.round(parsedRestHr)
      : Math.min(profileRestHr, effectiveMaxHr - 30);

  const isModified =
    distancePreset !== profileDistance ||
    (distancePreset === 'Custom' && Math.abs(effectiveDistanceKm - profileCustomKm) > 0.05) ||
    effectiveTargetSec !== profileTargetSec ||
    effectiveMaxHr !== profileMaxHr ||
    effectiveRestHr !== profileRestHr;

  const handleResetToProfile = () => {
    setDistancePreset(profileDistance);
    setCustomKmInput(String(profileCustomKm));
    setTargetTimeInput(formatEditableDuration(profileTargetSec));
    setMaxHrInput(String(profileMaxHr));
    setRestingHrInput(String(profileRestHr));
  };

  const handleAdjustTargetSeconds = (deltaSec: number) => {
    const nextSec = Math.max(60, effectiveTargetSec + deltaSec);
    setTargetTimeInput(formatEditableDuration(nextSec));
  };

  const workloadV2 = useMemo(
    () => calcWorkloadMetricsV2([...workouts], profile),
    [workouts, profile],
  );

  const strategy = useMemo(
    () =>
      buildRacePacingStrategy({
        distanceKm: effectiveDistanceKm,
        targetSeconds: effectiveTargetSec,
        maxHr: effectiveMaxHr,
        restingHr: effectiveRestHr,
        weatherCondition,
        workouts,
        acwr: workloadV2.ewmaAcwr,
        profile,
        workloadV2,
      }),
    [
      effectiveDistanceKm,
      effectiveTargetSec,
      effectiveMaxHr,
      effectiveRestHr,
      weatherCondition,
      workouts,
      workloadV2,
      profile,
    ],
  );

  const readiness = strategy.readiness;
  const timePresets = TIME_PRESETS_BY_DISTANCE[distancePreset] ?? [];

  useEffect(() => {
    onStrategyChange?.(strategy);
  }, [strategy]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePhaseDetail = (id: TacticalPhaseId) => {
    setExpandedPhases((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const garminDoneCount = strategy.garminSetupChecklist.filter((item) =>
    Boolean(activeCheckedMap[item.id]),
  ).length;

  return (
    <div className={`space-y-4 ${className}`}>
      <section
        aria-label="Kalkulator dan strategi pacing taktis negative split"
        className="sport-card space-y-4 p-5"
      >
        {/* Header + Toggle Kondisi Cuaca Lomba */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Calculator size={16} className="text-[#BEF264]" aria-hidden />
              <h3 className="font-display text-base font-bold text-white sm:text-lg">
                Kalkulator &amp; Strategi Pacing Hari H
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">
              4 fase taktis Negative Split otomatis dari target{' '}
              <span className="font-mono font-semibold text-zinc-200">
                {strategy.targetClockLabel}
              </span>{' '}
              (
              <span className="font-mono font-semibold text-zinc-200">
                {strategy.avgPaceLabel}
              </span>
              ) · HR Karvonen{' '}
              <span className="font-mono font-semibold text-zinc-200">
                {strategy.restingHr}–{strategy.maxHr} bpm
              </span>
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Kondisi cuaca lomba"
            className="grid shrink-0 grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-[#111312]/90 p-1"
          >
            <button
              type="button"
              role="radio"
              aria-checked={weatherCondition === 'cool'}
              onClick={() => setWeatherCondition('cool')}
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-bold transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                weatherCondition === 'cool'
                  ? 'bg-[#BEF264] text-[#111312]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Sun size={14} aria-hidden />
              <span>Sejuk 24–26°C</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={weatherCondition === 'humid_hot'}
              onClick={() => setWeatherCondition('humid_hot')}
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-bold transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                weatherCondition === 'humid_hot'
                  ? 'bg-amber-400 text-[#111312]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <ThermometerSun size={14} aria-hidden />
              <span>Panas/Lembap ≥28°C</span>
            </button>
          </div>
        </div>

        {/* Panel Input Kalkulator Split Negatif */}
        <div className="sport-subcard space-y-3 p-3.5 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-bold text-zinc-200">
              Parameter Kalkulator
            </span>
            <button
              type="button"
              onClick={handleResetToProfile}
              className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                isModified
                  ? 'border-[#BEF264]/45 bg-[#BEF264]/10 text-[#BEF264] hover:bg-[#BEF264]/20'
                  : 'border-white/10 bg-[#111312] text-zinc-400 hover:border-white/25 hover:text-zinc-200'
              }`}
            >
              <RotateCcw size={11} aria-hidden />
              <span>Reset Profil</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="block space-y-1 text-xs">
              <span className="block truncate whitespace-nowrap text-center text-[11px] font-medium text-zinc-400">
                Jarak
              </span>
              <select
                value={distancePreset}
                onChange={(e) => setDistancePreset(e.target.value as DistanceOption)}
                className="h-11 w-full rounded-xl border border-white/10 bg-[#111312] px-2 text-center text-xs font-semibold text-white focus:border-[#BEF264] focus:outline-none"
              >
                {DISTANCE_PRESETS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="block truncate whitespace-nowrap text-center text-[11px] font-medium text-zinc-400">
                HR Maks
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={120}
                max={230}
                value={maxHrInput}
                onChange={(e) => setMaxHrInput(e.target.value)}
                className="h-11 w-full rounded-xl border border-white/10 bg-[#111312] px-2 text-center font-mono text-xs font-bold tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="block truncate whitespace-nowrap text-center text-[11px] font-medium text-zinc-400">
                Resting HR
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={30}
                max={120}
                value={restingHrInput}
                onChange={(e) => setRestingHrInput(e.target.value)}
                className="h-11 w-full rounded-xl border border-white/10 bg-[#111312] px-2 text-center font-mono text-xs font-bold tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
              />
            </label>
          </div>

          {distancePreset === 'Custom' && (
            <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#111312]/70 px-3 py-2 text-xs">
              <span className="whitespace-nowrap text-[11px] font-medium text-zinc-400">
                Jarak Kustom (km)
              </span>
              <input
                type="number"
                inputMode="decimal"
                min={0.5}
                max={200}
                step={0.1}
                value={customKmInput}
                onChange={(e) => setCustomKmInput(e.target.value)}
                className="h-11 w-28 rounded-xl border border-white/10 bg-[#111312] px-3 text-center font-mono text-sm font-bold tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
              />
            </label>
          )}

          {/* Blok Target Waktu Finish + Stepper + Preset 4 Kolom */}
          <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="race-target-time-input"
                className="text-[11px] font-medium text-zinc-400"
              >
                Target Waktu Finish
              </label>
              <span className="inline-flex shrink-0 items-center rounded-full border border-[#BEF264]/40 bg-[#BEF264]/15 px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-[#BEF264]">
                Pace {strategy.avgPaceLabel}
              </span>
            </div>

            <div className="grid grid-cols-[1fr_1.4fr_1fr] gap-2">
              <button
                type="button"
                onClick={() => handleAdjustTargetSeconds(-15)}
                aria-label="Kurangi target waktu 15 detik"
                className="inline-flex h-12 items-center justify-center whitespace-nowrap rounded-xl border border-white/10 bg-[#111312] px-2 font-mono text-xs font-bold tabular-nums text-zinc-200 transition hover:border-white/25 hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
              >
                - 15 dtk
              </button>

              <input
                id="race-target-time-input"
                type="text"
                inputMode="numeric"
                placeholder="39:50"
                value={targetTimeInput}
                onChange={(e) => setTargetTimeInput(e.target.value)}
                aria-invalid={durationInvalid}
                className={`h-12 w-full min-w-0 rounded-xl border bg-[#111312] px-2 text-center font-mono text-xl font-bold tracking-wider tabular-nums text-white focus:outline-none ${
                  durationInvalid
                    ? 'border-rose-500/70 focus:border-rose-400'
                    : 'border-[#BEF264]/60 focus:border-[#BEF264]'
                }`}
              />

              <button
                type="button"
                onClick={() => handleAdjustTargetSeconds(15)}
                aria-label="Tambah target waktu 15 detik"
                className="inline-flex h-12 items-center justify-center whitespace-nowrap rounded-xl border border-white/10 bg-[#111312] px-2 font-mono text-xs font-bold tabular-nums text-zinc-200 transition hover:border-white/25 hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
              >
                + 15 dtk
              </button>
            </div>

            {timePresets.length > 0 && (
              <div className="grid grid-cols-4 gap-1.5">
                {timePresets.map((preset) => {
                  const active = Math.abs(effectiveTargetSec - preset.seconds) <= 1;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setTargetTimeInput(preset.label)}
                      className={`inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl border px-1 font-mono text-xs tabular-nums transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                        active
                          ? 'border-[#BEF264] bg-[#BEF264] font-semibold text-black'
                          : 'border-white/10 bg-[#111312] font-medium text-zinc-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {durationInvalid && (
            <p className="text-[11px] text-rose-400">
              Gunakan format MM:SS atau HH:MM:SS minimal 1 menit (contoh: 39:50 atau 01:45:00).
            </p>
          )}
        </div>

        {/* Analisis Kesiapan & Probabilitas Finis V2 (db.workouts) */}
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
                    <strong className="text-white">Speed Proof (28h): </strong>
                    {readiness.speedProof.evidenceSummary}
                  </p>
                )}

                {readiness.predictedRaceSeconds != null &&
                  readiness.predictedRaceFormatted != null && (
                    <button
                      type="button"
                      onClick={() =>
                        setTargetTimeInput(
                          formatEditableDuration(readiness.predictedRaceSeconds!),
                        )
                      }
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
                    <dt className="text-[11px] text-zinc-400">Speed Proof (28h)</dt>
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
                      onClick={() =>
                        setTargetTimeInput(
                          formatEditableDuration(readiness.predictedRaceSeconds!),
                        )
                      }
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
                  <Info size={16} className="mt-0.5 shrink-0 text-zinc-400" aria-hidden />
                  <div>
                    <p className="font-bold text-zinc-200">{readiness.headline}</p>
                    <p className="mt-0.5 text-zinc-400">{readiness.detailMessage}</p>
                  </div>
                </div>
              ) : (
                <div className="space-y-2 rounded-2xl border border-[#BEF264]/35 bg-[#BEF264]/[0.07] px-4 py-3 text-xs text-zinc-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-[#BEF264]">
                      <CheckCircle2 size={15} aria-hidden />
                      <span>✓ {readiness.headline}</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {readiness.targetSuccessProbabilityPct != null && (
                        <span className="inline-flex items-center rounded-full border border-[#BEF264]/45 bg-[#BEF264]/15 px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-[#BEF264]">
                          {readiness.targetSuccessProbabilityPct}% Peluang Berhasil
                        </span>
                      )}
                      <span className="font-mono text-[11px] tabular-nums text-zinc-300">
                        {readiness.validSessionCount} sesi (56h)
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
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-300" aria-hidden />
                <p>{strategy.acwrWarning}</p>
              </div>
            )}
          </div>
        )}

        {/* Catatan Cuaca Panas/Lembap */}
        {strategy.weatherNote && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-100"
          >
            <ThermometerSun size={16} className="mt-0.5 shrink-0 text-amber-300" aria-hidden />
            <div>
              <p className="font-bold text-amber-200">
                Kompensasi Cardiac Drift (+{strategy.hrDriftOffsetBpm} bpm) Aktif
              </p>
              <p className="mt-0.5 text-amber-100/90">{strategy.weatherNote}</p>
            </div>
          </div>
        )}

        {/* Grid 4 Fase Taktis + Tabel Split Kumulatif Per KM */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Kolom Kiri: 4 Fase Taktis Expandable */}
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
                      onClick={() => togglePhaseDetail(item.id)}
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

          {/* Kolom Kanan: Tabel Split Kumulatif Per KM */}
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
      </section>

      {/* Checklist Pengaturan Jam Garmin Pra Flag-Off */}
      {showGarminChecklist && (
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
              {garminDoneCount}/{strategy.garminSetupChecklist.length} Siap
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {strategy.garminSetupChecklist.map((item) => {
              const done = Boolean(activeCheckedMap[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={done}
                  onClick={() => handleToggleChecklist(item.id)}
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
      )}
    </div>
  );
}
