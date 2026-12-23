import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  RotateCcw,
  Sun,
  ThermometerSun,
} from 'lucide-react';
import { distanceToKm } from '../engine/core/physiology';
import { formatSignedClockDelta, formatSignedPaceDelta } from '../engine/analytics/raceRoadmap';
import { buildRacePacingStrategy, formatSplitClock, type RacePacingStrategy, type RaceWeatherCondition, type TacticalPhaseId } from '../engine/analytics/raceDayPacing';
import type { RaceDistance, UserProfile, Workout } from '../engine/types';
import { safeDivide } from '../engine/core/math';
import { DEFAULT_MAX_HR, DEFAULT_RESTING_HR } from '../engine/thresholds';
import { resolveMaxHr, tanakaMaxHr } from '../engine/core/hrBounds';
import { loadRaceChecklist, saveRaceChecklist } from '../storage/raceDayUiStore';
import { parseDuration } from '../parsers/manual';
import { useAppEngine } from '../hooks/useAppEngineContext';
import { fmtHms } from './format';
import RacePacingReadinessBanner from './RacePacingReadinessBanner';
import { RacePacingPhasesAndSplits } from './RacePacingPhasesAndSplits';

export type DistanceOption = '5K' | '10K' | '21.1K' | '42.2K' | 'Custom';

export interface ExternalDistanceRequest {
  distance: DistanceOption;
  targetSeconds?: number | null;
  seq: number;
}

export interface SimulatorCardMeta {
  diffTimeSec: number | null;
  diffPaceSecPerKm: number | null;
  predictedClockLabel: string | null;
  targetSpeedKmh: number;
  acwr: number | null;
  onApplyToProfile?: () => void;
  savingTarget?: boolean;
  savedNotice?: string | null;
  saveError?: string | null;
}

export interface RacePacingDetailsContext {
  strategy: RacePacingStrategy;
  expandedPhases: Record<TacticalPhaseId, boolean>;
  onTogglePhase: (id: TacticalPhaseId) => void;
  checkedMap: Record<string, boolean>;
  onToggleCheck: (id: string) => void;
}

interface RacePacingStrategyCardProps {
  profile: UserProfile;
  workouts: ReadonlyArray<Workout>;
  checklistKey?: string;
  checkedMap?: Record<string, boolean>;
  onToggleCheck?: (id: string) => void;
  externalDistanceRequest?: ExternalDistanceRequest | null;
  weatherCondition?: RaceWeatherCondition;
  onWeatherConditionChange?: (cond: RaceWeatherCondition) => void;
  onDistanceChange?: (distance: DistanceOption) => void;
  onStrategyChange?: (strategy: RacePacingStrategy) => void;
  variant?: 'full' | 'simulator';
  simulatorMeta?: SimulatorCardMeta;
  renderDetails?: (ctx: RacePacingDetailsContext) => ReactNode;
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

const dec = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');

function formatEditableDuration(totalSec: number): string {
  const safe = Number.isFinite(totalSec) && totalSec > 0 ? Math.round(totalSec) : 2390;
  if (safe < 3600) {
    return formatSplitClock(safe);
  }
  return fmtHms(safe);
}

function readinessShortLabel(
  status: NonNullable<RacePacingStrategy['readiness']>['status'] | undefined,
  hasData: boolean,
): string {
  if (!hasData) return 'Perlu riwayat';
  if (status === 'unrealistic_danger') return 'Sangat berat';
  if (status === 'high_risk') return 'Berisiko';
  if (status === 'stretch') return 'Menantang';
  return 'Selaras';
}

export default function RacePacingStrategyCard({
  profile,
  workouts,
  checklistKey = 'calculator',
  checkedMap: externalCheckedMap,
  onToggleCheck: externalToggleCheck,
  externalDistanceRequest,
  weatherCondition: externalWeatherCondition,
  onWeatherConditionChange,
  onDistanceChange,
  onStrategyChange,
  variant = 'full',
  simulatorMeta,
  renderDetails,
  className = '',
}: RacePacingStrategyCardProps) {
  const profileMaxHr = useMemo(() => {
    const resolved = resolveMaxHr(profile, [...workouts]);
    return resolved ?? (profile.age > 0 ? tanakaMaxHr(profile.age) : DEFAULT_MAX_HR);
  }, [profile, workouts]);

  const profileRestHr = profile.restingHr > 0 ? profile.restingHr : DEFAULT_RESTING_HR;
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
  const [hrExpanded, setHrExpanded] = useState(false);
  const [localWeatherCondition, setLocalWeatherCondition] = useState<RaceWeatherCondition>('cool');
  const weatherCondition = externalWeatherCondition ?? localWeatherCondition;
  const setWeatherCondition = (cond: RaceWeatherCondition) => {
    if (onWeatherConditionChange) {
      onWeatherConditionChange(cond);
    } else {
      setLocalWeatherCondition(cond);
    }
  };
  const [expandedPhases, setExpandedPhases] = useState<Record<TacticalPhaseId, boolean>>(() => ({
    hold_back: variant === 'full',
    lock_in: false,
    push_through: false,
    negative_kick: false,
  }));

  const [localCheckedMap, setLocalCheckedMap] = useState<Record<string, boolean>>(() =>
    loadRaceChecklist(checklistKey),
  );

  useEffect(() => {
    if (externalCheckedMap !== undefined) return;
    setLocalCheckedMap(loadRaceChecklist(checklistKey));
  }, [checklistKey, externalCheckedMap]);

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

  const engineCtx = useAppEngine();
  const workloadV2 = engineCtx?.analytics.workload ?? null;

  const strategy = useMemo(
    () =>
      buildRacePacingStrategy({
        distanceKm: effectiveDistanceKm,
        targetSeconds: effectiveTargetSec,
        maxHr: effectiveMaxHr,
        restingHr: effectiveRestHr,
        weatherCondition,
        workouts,
        acwr: workloadV2?.ewmaAcwr ?? null,
        profile,
        workloadV2: workloadV2 ?? undefined,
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

  const timePresets = TIME_PRESETS_BY_DISTANCE[distancePreset] ?? [];

  useEffect(() => {
    onStrategyChange?.(strategy);
  }, [strategy]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePhaseDetail = (id: TacticalPhaseId) => {
    setExpandedPhases((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (variant === 'simulator') {
    const targetSpeedKmh =
      simulatorMeta?.targetSpeedKmh ??
      Math.round(safeDivide(strategy.distanceKm, strategy.targetSeconds / 3600, 10) * 100) / 100;
    const readiness = strategy.readiness;
    const hasPredData = (readiness?.validSessionCount ?? 0) > 0;
    const probPct = hasPredData ? (readiness?.targetSuccessProbabilityPct ?? null) : null;
    const diffTimeSec = simulatorMeta?.diffTimeSec ?? null;
    const diffPaceSecPerKm = simulatorMeta?.diffPaceSecPerKm ?? null;
    const effectiveAcwr = simulatorMeta?.acwr ?? workloadV2?.ewmaAcwr ?? null;

    const isHeavyTarget =
      hasPredData &&
      readiness != null &&
      (readiness.status === 'unrealistic_danger' ||
        readiness.status === 'high_risk' ||
        readiness.status === 'stretch');
    const isHighAcwr = effectiveAcwr != null && effectiveAcwr > 1.3;
    const showCompactWarning = isHeavyTarget || isHighAcwr;

    let warningText = '';
    if (isHeavyTarget && isHighAcwr && effectiveAcwr != null) {
      warningText = `Target jauh di atas prediksi (${readiness?.predictedRaceFormatted ?? '–'}) & ACWR ${dec(effectiveAcwr, 2)} (> 1,30). Turunkan intensitas atau pilih target bertahap.`;
    } else if (readiness?.status === 'unrealistic_danger' || readiness?.status === 'high_risk') {
      warningText = `Target terlalu berat dibanding prediksi ${readiness?.predictedRaceFormatted ?? 'saat ini'} — risiko kelelahan tinggi.`;
    } else if (readiness?.status === 'stretch') {
      warningText = `Target menantang dibanding prediksi ${readiness?.predictedRaceFormatted ?? 'saat ini'} — jaga progresi dan pemulihan.`;
    } else if (isHighAcwr && effectiveAcwr != null) {
      warningText = `Beban latihan tinggi (ACWR ${dec(effectiveAcwr, 2)} > 1,30) — prioritaskan pemulihan sebelum fase cepat.`;
    }

    const warningTone =
      readiness?.status === 'unrealistic_danger' || (effectiveAcwr != null && effectiveAcwr > 1.5)
        ? 'border-rose-500/45 bg-rose-500/10 text-rose-200'
        : 'border-amber-400/40 bg-amber-500/10 text-amber-200';

    const probColor =
      probPct == null
        ? 'text-zinc-400'
        : readiness?.status === 'unrealistic_danger' || readiness?.status === 'high_risk'
          ? 'text-rose-400'
          : readiness?.status === 'stretch'
            ? 'text-amber-300'
            : 'text-[#BEF264]';

    const diffColor =
      diffTimeSec == null
        ? 'text-zinc-400'
        : diffTimeSec >= -15
          ? 'text-[#BEF264]'
          : diffTimeSec >= -180
            ? 'text-amber-300'
            : 'text-rose-400';

    return (
      <div className={`space-y-3.5 ${className}`}>
        <section
          aria-label="Simulator target dan parameter kalkulator lomba"
          className="sport-card space-y-3.5 p-4 sm:p-5"
        >
          {/* Baris Atas: Judul + Cuaca + Reset */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calculator size={16} className="text-[#BEF264]" aria-hidden />
              <h2 className="font-display text-sm font-extrabold text-white sm:text-base">
                Simulator Target &amp; Pacing
              </h2>
            </div>

            <div className="flex items-center gap-1.5">
              <div
                role="radiogroup"
                aria-label="Kondisi cuaca lomba"
                className="inline-flex rounded-xl border border-white/10 bg-[#111312] p-0.5"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={weatherCondition === 'cool'}
                  onClick={() => setWeatherCondition('cool')}
                  className={`inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                    weatherCondition === 'cool'
                      ? 'bg-[#BEF264] text-[#09090B]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Sun size={12} aria-hidden />
                  <span>Sejuk</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={weatherCondition === 'humid_hot'}
                  onClick={() => setWeatherCondition('humid_hot')}
                  className={`inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                    weatherCondition === 'humid_hot'
                      ? 'bg-amber-400 text-[#09090B]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <ThermometerSun size={12} aria-hidden />
                  <span>Panas</span>
                </button>
              </div>

              {isModified && (
                <button
                  type="button"
                  onClick={handleResetToProfile}
                  aria-label="Reset ke target profil"
                  className="inline-flex min-h-[38px] items-center gap-1 whitespace-nowrap rounded-xl border border-[#BEF264]/40 bg-[#BEF264]/10 px-2.5 text-[11px] font-bold text-[#BEF264] transition hover:bg-[#BEF264]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                >
                  <RotateCcw size={11} aria-hidden />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          {/* Kontrol Parameter: Jarak + Target Waktu Finish */}
          <div className="sport-subcard space-y-2.5 p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="block text-[11px] font-medium text-zinc-400">Jarak Lomba</span>
                <select
                  value={distancePreset}
                  onChange={(e) => setDistancePreset(e.target.value as DistanceOption)}
                  className="h-11 w-full rounded-xl border border-white/10 bg-[#111312] px-3 text-xs font-semibold text-white focus:border-[#BEF264] focus:outline-none"
                >
                  {DISTANCE_PRESETS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {distancePreset === 'Custom' ? (
                <label className="block space-y-1">
                  <span className="block text-[11px] font-medium text-zinc-400">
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
                    className="h-11 w-full rounded-xl border border-white/10 bg-[#111312] px-3 font-mono text-sm font-bold tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                  />
                </label>
              ) : (
                <div className="flex items-end justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#111312]/60 px-3 py-2">
                  <div className="min-w-0">
                    <span className="block text-[10px] text-zinc-400">Kalibrasi HR</span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-zinc-200">
                      {strategy.restingHr}–{strategy.maxHr} bpm
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setHrExpanded((v) => !v)}
                    aria-expanded={hrExpanded}
                    className="inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap text-[11px] font-bold text-[#BEF264] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                  >
                    <span>{hrExpanded ? 'Tutup' : 'Ubah HR'}</span>
                    <ChevronDown
                      size={12}
                      className={`transition-transform ${hrExpanded ? 'rotate-180' : ''}`}
                      aria-hidden
                    />
                  </button>
                </div>
              )}
            </div>

            {hrExpanded && (
              <div className="grid grid-cols-2 gap-2 border-t border-white/[0.06] pt-2">
                <label className="block space-y-1">
                  <span className="block text-[11px] font-medium text-zinc-400">HR Maks</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={120}
                    max={230}
                    value={maxHrInput}
                    onChange={(e) => setMaxHrInput(e.target.value)}
                    className="h-10 w-full rounded-xl border border-white/10 bg-[#111312] px-2 text-center font-mono text-xs font-bold tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="block text-[11px] font-medium text-zinc-400">Resting HR</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={30}
                    max={120}
                    value={restingHrInput}
                    onChange={(e) => setRestingHrInput(e.target.value)}
                    className="h-10 w-full rounded-xl border border-white/10 bg-[#111312] px-2 text-center font-mono text-xs font-bold tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                  />
                </label>
              </div>
            )}

            <div className="space-y-2 border-t border-white/[0.06] pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="race-target-time-input"
                  className="text-[11px] font-medium text-zinc-400"
                >
                  Target Waktu Finish
                </label>
                {distancePreset === 'Custom' && (
                  <button
                    type="button"
                    onClick={() => setHrExpanded((v) => !v)}
                    className="text-[11px] font-bold text-[#BEF264] hover:underline"
                  >
                    {hrExpanded ? 'Tutup HR' : `HR ${strategy.restingHr}–${strategy.maxHr} bpm`}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-[1fr_1.45fr_1fr] gap-2">
                <button
                  type="button"
                  onClick={() => handleAdjustTargetSeconds(-15)}
                  aria-label="Kurangi target waktu 15 detik"
                  className="inline-flex h-11 items-center justify-center whitespace-nowrap rounded-xl border border-white/10 bg-[#111312] px-2 font-mono text-xs font-bold tabular-nums text-zinc-200 transition hover:border-white/25 hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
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
                  className={`h-11 w-full min-w-0 rounded-xl border bg-[#111312] px-2 text-center font-mono text-lg font-bold tracking-wider tabular-nums text-white focus:outline-none ${
                    durationInvalid
                      ? 'border-rose-500/70 focus:border-rose-400'
                      : 'border-[#BEF264]/60 focus:border-[#BEF264]'
                  }`}
                />

                <button
                  type="button"
                  onClick={() => handleAdjustTargetSeconds(15)}
                  aria-label="Tambah target waktu 15 detik"
                  className="inline-flex h-11 items-center justify-center whitespace-nowrap rounded-xl border border-white/10 bg-[#111312] px-2 font-mono text-xs font-bold tabular-nums text-zinc-200 transition hover:border-white/25 hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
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
                        className={`inline-flex min-h-[40px] items-center justify-center whitespace-nowrap rounded-xl border px-1 font-mono text-xs tabular-nums transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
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

              {durationInvalid && (
                <p className="text-[11px] text-rose-400">
                  Gunakan format MM:SS atau HH:MM:SS minimal 1 menit (contoh: 39:50 atau 01:45:00).
                </p>
              )}
            </div>
          </div>

          {/* 3 Kotak Ringkasan Inti Sejajar */}
          <dl className="grid grid-cols-3 gap-2">
            <div className="sport-subcard p-2.5 sm:p-3">
              <dt className="truncate text-[10px] font-medium text-zinc-400 sm:text-[11px]">
                Pace Target
              </dt>
              <dd className="mt-0.5 truncate font-mono text-sm font-extrabold tabular-nums text-[#BEF264] sm:text-base">
                {strategy.avgPaceLabel}
              </dd>
              <div className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-zinc-400 sm:text-[11px]">
                {dec(targetSpeedKmh, 2)} km/jam
              </div>
            </div>

            <div className="sport-subcard p-2.5 sm:p-3">
              <dt className="truncate text-[10px] font-medium text-zinc-400 sm:text-[11px]">
                Selisih vs Prediksi
              </dt>
              <dd
                className={`mt-0.5 truncate font-mono text-sm font-extrabold tabular-nums sm:text-base ${diffColor}`}
              >
                {diffTimeSec != null ? formatSignedClockDelta(diffTimeSec) : '–'}
              </dd>
              <div className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-zinc-400 sm:text-[11px]">
                {diffPaceSecPerKm != null
                  ? formatSignedPaceDelta(diffPaceSecPerKm)
                  : 'Perlu riwayat'}
              </div>
            </div>

            <div className="sport-subcard p-2.5 sm:p-3">
              <dt className="truncate text-[10px] font-medium text-zinc-400 sm:text-[11px]">
                Peluang Berhasil
              </dt>
              <dd
                className={`mt-0.5 truncate font-mono text-sm font-extrabold tabular-nums sm:text-base ${probColor}`}
              >
                {probPct != null ? `${probPct}%` : '–'}
              </dd>
              <div className="mt-0.5 truncate text-[10px] font-medium text-zinc-400 sm:text-[11px]">
                {readinessShortLabel(readiness?.status, hasPredData)}
              </div>
            </div>
          </dl>

          {/* 1 Peringatan Ringkas (maks 2 baris) bila target berat atau ACWR > 1,3 */}
          {showCompactWarning && warningText && (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] leading-snug ${warningTone}`}
            >
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
              <p className="line-clamp-2 flex-1">{warningText}</p>
            </div>
          )}

          {/* Tombol Terapkan ke Profil */}
          {simulatorMeta?.onApplyToProfile && (
            <div className="space-y-2 pt-0.5">
              <button
                type="button"
                disabled={simulatorMeta.savingTarget}
                onClick={simulatorMeta.onApplyToProfile}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[#BEF264] px-4 font-display text-xs font-extrabold text-[#09090B] transition hover:bg-[#d2f98a] active:scale-[0.98] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
              >
                <Check size={15} aria-hidden />
                <span>{simulatorMeta.savingTarget ? 'Menyimpan…' : 'Terapkan ke Target Aktif'}</span>
              </button>

              {simulatorMeta.savedNotice && (
                <p
                  role="status"
                  className="flex items-center gap-1.5 text-xs font-semibold text-[#BEF264]"
                >
                  <CheckCircle2 size={14} className="shrink-0" aria-hidden />
                  <span>{simulatorMeta.savedNotice}</span>
                </p>
              )}

              {simulatorMeta.saveError && (
                <p
                  role="alert"
                  className="flex items-center gap-1.5 text-xs font-semibold text-rose-300"
                >
                  <AlertTriangle size={14} className="shrink-0" aria-hidden />
                  <span>{simulatorMeta.saveError}</span>
                </p>
              )}
            </div>
          )}
        </section>

        {renderDetails?.({
          strategy,
          expandedPhases,
          onTogglePhase: togglePhaseDetail,
          checkedMap: activeCheckedMap,
          onToggleCheck: handleToggleChecklist,
        })}
      </div>
    );
  }

  return (
    <div className={`space-y-4 ${className}`}>
      <section
        aria-label="Kalkulator dan strategi pacing taktis negative split"
        className="sport-card space-y-4 p-5"
      >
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

        <RacePacingReadinessBanner
          readiness={strategy.readiness}
          strategy={strategy}
          onApplyRealisticSeconds={(sec) => setTargetTimeInput(formatEditableDuration(sec))}
        />

        <RacePacingPhasesAndSplits
          strategy={strategy}
          expandedPhases={expandedPhases}
          onTogglePhase={togglePhaseDetail}
        />
      </section>
    </div>
  );
}
