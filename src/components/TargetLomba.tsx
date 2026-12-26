import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Star,
  Sun,
  Target,
  ThermometerSun,
} from 'lucide-react';
import type { AppTab } from '../App';
import type {
  RaceDistance,
  RaceWeatherCondition,
  StandardRaceDistance,
  TacticalPhaseId,
  TargetEvaluationDecision,
  UserProfile,
  Workout,
} from '../engine/index';
import {
  buildRaceChallengeRoadmap,
  buildRacePacingStrategy,
  calcWorkloadMetricsV2,
  DEFAULT_MAX_HR,
  DEFAULT_RESTING_HR,
  distanceToKm,
  evaluateRaceResultDisplay,
  evaluateSpeedProof28d,
  evaluateTargetFromHistory,
  fmtPace,
  fmtShortDateId,
  formatDateId,
  formatSignedClockDelta,
  formatSignedPaceDelta,
  formatSplitClock,
  getCheckpointDisplayDate,
  isoFromRaceTs,
  normalizeRaceDistance,
  predictAllStandardDistancesFrom5K,
  predictRaceDistance,
  recalculateCheckpointPredictions,
  remaining,
  resolveMaxHr,
  safeDivide,
  tanakaMaxHr,
} from '../engine/index';
import { useAppEngine } from '../hooks/useAppEngineContext';
import { db } from '../db/database';
import { mergeProfileTarget } from '../db/profileUpdates';
import { parseDuration } from '../parsers/manual';
import { getLastScheduleSaveError, loadScheduleState, saveScheduleState } from '../storage/scheduleStore';
import { fmtHms, todayStr } from './format';
import { RacePacingPhasesAndSplits } from './RacePacingPhasesAndSplits';
import TargetRaceModal from './TargetRaceModal';
import { ScreenHeader } from './ui';

interface TargetLombaProps {
  profile: UserProfile;
  workouts: Workout[];
  onSaved: () => void;
  onNavigate?: (tab: AppTab) => void;
}

type DistanceOption = StandardRaceDistance | 'Custom';
type ToolSubTab = 'splits' | 'program';

const STANDARD_DISTANCES = new Set<DistanceOption>(['5K', '10K', '21.1K', '42.2K']);

const DISTANCE_CHIPS: ReadonlyArray<{
  value: DistanceOption;
  shortLabel: string;
  subLabel: string;
}> = [
  { value: '5K', shortLabel: '5K', subLabel: '5 km' },
  { value: '10K', shortLabel: '10K', subLabel: '10 km' },
  { value: '21.1K', shortLabel: 'HM', subLabel: '21,1 km' },
  { value: '42.2K', shortLabel: 'FM', subLabel: '42,2 km' },
  { value: 'Custom', shortLabel: 'Custom', subLabel: 'Bebas' },
];

const TIME_PRESETS_BY_DISTANCE: Partial<
  Record<DistanceOption, ReadonlyArray<{ label: string; seconds: number }>>
> = {
  '5K': [
    { label: '35:00', seconds: 35 * 60 },
    { label: '38:30', seconds: 38 * 60 + 30 },
    { label: '42:30', seconds: 42 * 60 + 30 },
  ],
  '10K': [
    { label: '1:10:00', seconds: 70 * 60 },
    { label: '1:15:00', seconds: 75 * 60 },
    { label: '1:20:00', seconds: 80 * 60 },
    { label: '1:25:00', seconds: 85 * 60 },
  ],
  '21.1K': [
    { label: '2:15:00', seconds: 135 * 60 },
    { label: '2:25:00', seconds: 145 * 60 },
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

const DEFAULT_TIME_SEC_BY_STD: Record<StandardRaceDistance, number> = {
  '5K': 39 * 60 + 50,
  '10K': 80 * 60,
  '21.1K': 155 * 60,
  '42.2K': 315 * 60,
};

const dec = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');

function formatEditableDuration(totalSec: number): string {
  const safe = Number.isFinite(totalSec) && totalSec > 0 ? Math.round(totalSec) : 2390;
  if (safe < 3600) {
    return formatSplitClock(safe);
  }
  return fmtHms(safe);
}

function decisionBadgeStyle(decision: TargetEvaluationDecision): {
  banner: string;
  pill: string;
  text: string;
} {
  if (decision === 'terjangkau') {
    return {
      banner: 'border-[#BEF264]/35 bg-[#BEF264]/[0.07]',
      pill: 'border-[#BEF264]/45 bg-[#BEF264]/15 text-[#BEF264]',
      text: 'text-[#BEF264]',
    };
  }
  if (decision === 'butuh_peningkatan') {
    return {
      banner: 'border-amber-400/35 bg-amber-500/[0.07]',
      pill: 'border-amber-400/45 bg-amber-500/15 text-amber-300',
      text: 'text-amber-300',
    };
  }
  return {
    banner: 'border-rose-500/40 bg-rose-500/[0.08]',
    pill: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
    text: 'text-rose-300',
  };
}

export default function TargetLomba({
  profile,
  workouts,
  onSaved,
}: TargetLombaProps) {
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

  const profileWeather: RaceWeatherCondition =
    profile.raceWeatherCondition === 'humid_hot' ? 'humid_hot' : 'cool';

  const [distancePreset, setDistancePreset] = useState<DistanceOption>(profileDistance);
  const [customKmInput, setCustomKmInput] = useState<string>(String(profileCustomKm));
  const [targetTimeInput, setTargetTimeInput] = useState<string>(() =>
    formatEditableDuration(profileTargetSec),
  );
  const [weatherCondition, setWeatherCondition] = useState<RaceWeatherCondition>(profileWeather);
  const [toolTab, setToolTab] = useState<ToolSubTab>('splits');
  const [expandedTacticalPhases, setExpandedTacticalPhases] = useState<
    Record<TacticalPhaseId, boolean>
  >({
    hold_back: false,
    lock_in: false,
    push_through: false,
    negative_kick: false,
  });
  const [openProgramPhases, setOpenProgramPhases] = useState<Record<1 | 2 | 3, boolean>>({
    1: true,
    2: false,
    3: false,
  });
  const hasActiveProfileTarget = Boolean(profile.targetDistance) && profile.targetTimeSec > 0;
  const [savingTarget, setSavingTarget] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showTargetEditor, setShowTargetEditor] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState<boolean>(() => !hasActiveProfileTarget);
  const [expandedAssets, setExpandedAssets] = useState<Record<string, boolean>>({});
  const [expandedBlockers, setExpandedBlockers] = useState<Record<string, boolean>>({});
  const simulatorRef = useRef<HTMLElement | null>(null);

  const handleOpenSimulator = () => {
    setSimulatorOpen(true);
    window.setTimeout(() => {
      simulatorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const engineCtx = useAppEngine();
  const now = engineCtx?.now ?? Date.now();
  const todayIso = engineCtx?.todayIso ?? todayStr(now);
  const raceIso = profile.targetRaceDate > 0 ? isoFromRaceTs(profile.targetRaceDate) : null;

  useEffect(() => {
    setDistancePreset(profileDistance);
    setCustomKmInput(String(profileCustomKm));
    setTargetTimeInput(formatEditableDuration(profileTargetSec));
    setWeatherCondition(profileWeather);
  }, [profileDistance, profileCustomKm, profileTargetSec, profileWeather]);

  const parsedCustomKm = Number(customKmInput.replace(',', '.'));
  const effectiveDistanceKm =
    distancePreset === 'Custom'
      ? Number.isFinite(parsedCustomKm) && parsedCustomKm >= 0.5 && parsedCustomKm <= 250
        ? parsedCustomKm
        : profileCustomKm
      : distanceToKm(distancePreset, profileCustomKm);

  const parsedDurationSec = parseDuration(targetTimeInput);
  const durationInvalid =
    targetTimeInput.trim().length > 0 && (parsedDurationSec == null || parsedDurationSec < 60);
  const effectiveTargetSec =
    parsedDurationSec != null && parsedDurationSec >= 60 ? parsedDurationSec : profileTargetSec;

  const isModified =
    distancePreset !== profileDistance ||
    (distancePreset === 'Custom' && Math.abs(effectiveDistanceKm - profileCustomKm) > 0.05) ||
    effectiveTargetSec !== profileTargetSec ||
    weatherCondition !== profileWeather;

  const workloadV2 = useMemo(
    () => engineCtx?.analytics.workload ?? calcWorkloadMetricsV2([...workouts], profile, now),
    [engineCtx, workouts, profile, now],
  );

  const maxHr = useMemo(() => {
    const resolved = resolveMaxHr(profile, [...workouts]);
    return resolved ?? (profile.age > 0 ? tanakaMaxHr(profile.age) : DEFAULT_MAX_HR);
  }, [profile, workouts]);
  const restHr = profile.restingHr > 0 ? profile.restingHr : DEFAULT_RESTING_HR;

  const predictionPack = useMemo(
    () =>
      predictAllStandardDistancesFrom5K([...workouts], {
        targetSeconds: effectiveTargetSec,
        weatherCondition,
        now,
        base5K:
          weatherCondition === 'cool' ? engineCtx?.core.prediction5k.base5K : undefined,
      }),
    [workouts, effectiveTargetSec, weatherCondition, now, engineCtx],
  );

  const activeDistanceLabel = useMemo(() => {
    if (distancePreset === '21.1K') return 'HM';
    if (distancePreset === '42.2K') return 'FM';
    if (distancePreset === 'Custom') {
      return `${dec(effectiveDistanceKm, effectiveDistanceKm % 1 === 0 ? 0 : 1)}K`;
    }
    return distancePreset;
  }, [distancePreset, effectiveDistanceKm]);

  const canonicalTargetDistance: RaceDistance =
    distancePreset === 'Custom'
      ? ('Custom' as RaceDistance)
      : distancePreset;

  const activeScaledPrediction = useMemo(
    () =>
      predictRaceDistance([...workouts], canonicalTargetDistance, {
        customDistanceKm: effectiveDistanceKm,
        distanceLabel: activeDistanceLabel,
        targetSeconds: effectiveTargetSec,
        weatherCondition,
        now,
        base5K: predictionPack.base5K,
      }),
    [
      workouts,
      canonicalTargetDistance,
      effectiveDistanceKm,
      activeDistanceLabel,
      effectiveTargetSec,
      weatherCondition,
      predictionPack.base5K,
    ], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const strategy = useMemo(
    () =>
      buildRacePacingStrategy({
        distanceKm: effectiveDistanceKm,
        targetSeconds: effectiveTargetSec,
        maxHr,
        restingHr: restHr,
        weatherCondition,
        workouts,
        acwr: workloadV2.ewmaAcwr,
        profile,
        workloadV2,
      }),
    [
      effectiveDistanceKm,
      effectiveTargetSec,
      maxHr,
      restHr,
      weatherCondition,
      workouts,
      workloadV2,
      profile,
    ],
  );

  const raceRemaining = raceIso ? remaining(raceIso, todayIso) : null;
  const daysRemaining = raceRemaining ? raceRemaining.daysRemaining : null;

  const roadmap = useMemo(
    () =>
      buildRaceChallengeRoadmap({
        distanceKm: strategy.distanceKm,
        distanceLabel: activeDistanceLabel,
        targetSeconds: strategy.targetSeconds,
        predictedSeconds: activeScaledPrediction.estimatedSec,
        readinessStatus:
          strategy.readiness?.status ?? activeScaledPrediction.readinessStatus,
        successProbabilityPct:
          strategy.readiness?.targetSuccessProbabilityPct ??
          activeScaledPrediction.successProbabilityPct,
        acwr: workloadV2.ewmaAcwr,
        acwrStatus: workloadV2.status,
        maxHr: strategy.maxHr,
        restingHr: strategy.restingHr,
        hrMethod: profile.hrMethod,
      }),
    [
      strategy.distanceKm,
      strategy.targetSeconds,
      strategy.readiness,
      strategy.maxHr,
      strategy.restingHr,
      activeDistanceLabel,
      activeScaledPrediction,
      workloadV2.ewmaAcwr,
      workloadV2.status,
      profile.hrMethod,
    ],
  );

  const speedProof = useMemo(
    () => evaluateSpeedProof28d(workouts, roadmap.targetPaceSecPerKm, now),
    [workouts, roadmap.targetPaceSecPerKm], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const evaluation = useMemo(
    () =>
      evaluateTargetFromHistory({
        workouts,
        workloadV2,
        distanceKm: strategy.distanceKm,
        distanceLabel: activeDistanceLabel,
        targetSeconds: strategy.targetSeconds,
        predictedSeconds: activeScaledPrediction.estimatedSec,
        readinessStatus:
          strategy.readiness?.status ?? activeScaledPrediction.readinessStatus,
        fastestRecentPaceSec:
          speedProof.fastestPaceSecPerKm ?? predictionPack.base5K.bestRecentPaceSecPerKm,
        daysRemaining,
        roadmap,
        now,
      }),
    [
      workouts,
      workloadV2,
      strategy.distanceKm,
      strategy.targetSeconds,
      strategy.readiness,
      activeDistanceLabel,
      activeScaledPrediction.estimatedSec,
      activeScaledPrediction.readinessStatus,
      speedProof.fastestPaceSecPerKm,
      predictionPack.base5K.bestRecentPaceSecPerKm,
      daysRemaining,
      roadmap,
    ], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const adaptedPhases = useMemo(() => {
    const acwrHigh = workloadV2.ewmaAcwr != null && workloadV2.ewmaAcwr > 1.35;
    return roadmap.phases.map((phase) => {
      if (phase.phaseNumber === 1 && acwrHigh && workloadV2.ewmaAcwr != null) {
        return {
          ...phase,
          title: 'Fase 1 · Turunkan ACWR < 1,30 (Pemulihan Beban)',
          focus: `EWMA ACWR saat ini ${dec(workloadV2.ewmaAcwr, 2)} (> 1,35). Kurangi volume 20–25% dan berlari murni di Zona 2 selama 1–2 minggu pertama sebelum masuk sesi kecepatan.`,
        };
      }
      if (phase.phaseNumber === 3 && daysRemaining != null && daysRemaining > 0 && daysRemaining <= 14) {
        return {
          ...phase,
          weeksLabel: `${daysRemaining} hari terakhir`,
          focus: `Sisa ${daysRemaining} hari menuju garis start: fokus langsung menjaga kesegaran kaki, turunkan volume 30–35%, dan pertahankan sentuhan pace ${fmtPace(roadmap.targetPaceSecPerKm)} /km secara singkat.`,
        };
      }
      return phase;
    });
  }, [roadmap.phases, roadmap.targetPaceSecPerKm, workloadV2.ewmaAcwr, daysRemaining]);

  const handleSelectDistanceChip = (nextDist: DistanceOption) => {
    setSavedNotice(null);
    setSaveError(null);
    setDistancePreset(nextDist);
    if (nextDist === 'Custom') return;
    if (nextDist === profileDistance) {
      setTargetTimeInput(formatEditableDuration(profileTargetSec));
      return;
    }
    const predSec = predictionPack.byDistance[nextDist].estimatedSec;
    setTargetTimeInput(
      formatEditableDuration(predSec ?? DEFAULT_TIME_SEC_BY_STD[nextDist]),
    );
  };

  const handleAdjustTargetSeconds = (deltaSec: number) => {
    setSavedNotice(null);
    setSaveError(null);
    const nextSec = Math.max(60, effectiveTargetSec + deltaSec);
    setTargetTimeInput(formatEditableDuration(nextSec));
  };

  const handleResetToProfile = () => {
    setSavedNotice(null);
    setSaveError(null);
    setDistancePreset(profileDistance);
    setCustomKmInput(String(profileCustomKm));
    setTargetTimeInput(formatEditableDuration(profileTargetSec));
    setWeatherCondition(profileWeather);
  };

  const handleSaveToProfile = async () => {
    setSavingTarget(true);
    setSavedNotice(null);
    setSaveError(null);
    try {
      const isCustom = distancePreset === 'Custom';
      const normalizedCustom = normalizeRaceDistance(strategy.distanceKm);
      const nextTargetDistance: RaceDistance = isCustom
        ? (normalizedCustom ?? (`${Number(strategy.distanceKm.toFixed(1))}K` as RaceDistance))
        : distancePreset;
      const customKm = Math.round(strategy.distanceKm * 10) / 10;

      const latest = (await db.userProfile.get('default')) ?? profile;
      const updatedProfile = mergeProfileTarget(latest, {
        targetDistance: nextTargetDistance,
        customDistanceKm: isCustom ? customKm : undefined,
        targetRaceDate: latest.targetRaceDate,
        targetTimeSec: Math.max(60, Math.round(strategy.targetSeconds)),
        weeklyTargetKm: latest.weeklyTargetKm,
        raceWeatherCondition: weatherCondition,
      });

      await db.userProfile.put(updatedProfile);
      const curSchedule = loadScheduleState();
      const recalc = recalculateCheckpointPredictions(curSchedule, strategy.distanceKm, workouts);
      if (recalc !== curSchedule && !saveScheduleState(recalc)) {
        setSaveError(getLastScheduleSaveError() ?? 'Gagal menyimpan prediksi checkpoint ke jadwal.');
        return;
      }
      setSavedNotice(
        `Target aktif disimpan: ${nextTargetDistance} · ${formatSplitClock(strategy.targetSeconds)} (${fmtPace(roadmap.targetPaceSecPerKm)} /km).`,
      );
      onSaved();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Gagal menyimpan target aktif.',
      );
    } finally {
      setSavingTarget(false);
    }
  };

  const timePresets = TIME_PRESETS_BY_DISTANCE[distancePreset] ?? [];
  const targetSpeedKmh =
    Math.round(safeDivide(strategy.distanceKm, strategy.targetSeconds / 3600, 10) * 100) / 100;

  const hasPredData =
    predictionPack.base5K.hasData && activeScaledPrediction.estimatedFormatted != null;
  const probPct =
    evaluation.horizonProbabilityPct ??
    ((strategy.readiness?.validSessionCount ?? 0) > 0
      ? (strategy.readiness?.targetSuccessProbabilityPct ??
          activeScaledPrediction.successProbabilityPct)
      : null);

  const decisionCls = decisionBadgeStyle(evaluation.decision);
  const gapPaceAbs =
    roadmap.diffPaceSecPerKm != null ? Math.abs(Math.round(roadmap.diffPaceSecPerKm)) : null;

  const targetDateLabel =
    profile.targetRaceDate > 0 && raceIso && daysRemaining != null
      ? daysRemaining > 0
        ? `${formatDateId(raceIso)} (${daysRemaining} hari lagi)`
        : daysRemaining === 0
          ? `${formatDateId(raceIso)} (Hari Lomba)`
          : `${formatDateId(raceIso)} (Tanggal lewat)`
      : 'Atur Tanggal Lomba';

  const gapAccentClass =
    roadmap.diffTimeSec == null
      ? 'text-zinc-300'
      : roadmap.diffTimeSec >= -15
        ? 'text-emerald-300'
        : roadmap.diffTimeSec >= -180
          ? 'text-amber-300'
          : 'text-rose-400';

  const scheduleState = loadScheduleState();
  const checkpoints = scheduleState.raceCheckpoints ?? [];
  const raceResultView = evaluateRaceResultDisplay(
    scheduleState.raceResult,
    profile.targetTimeSec,
    raceIso,
    todayIso,
  );
  const workoutById = useMemo(() => {
    const map = new Map<string, Workout>();
    for (const w of workouts) {
      if (w.id != null) map.set(String(w.id), w);
    }
    return map;
  }, [workouts]);

  const basisShortDate =
    predictionPack.base5K.basisDateMs != null
      ? fmtShortDateId(predictionPack.base5K.basisDateMs)
      : null;

  const currentStatusBadge = hasPredData
    ? predictionPack.base5K.usedRunWalkFallback
      ? basisShortDate
        ? `Prediksi 5K (lari–jalan) · ${basisShortDate}`
        : 'Prediksi 5K (lari–jalan)'
      : predictionPack.base5K.usedFallbackHistory
        ? basisShortDate
          ? `Riwayat Lama · ${basisShortDate}`
          : 'Riwayat Lama'
        : `Yakin ${activeScaledPrediction.confidenceLabel ?? predictionPack.base5K.confidenceLabel}`
    : workouts.length > 0
      ? `Ada ${workouts.length} sesi`
      : 'Belum Ada Riwayat';

  const currentBadgeTone = hasPredData
    ? predictionPack.base5K.usedRunWalkFallback || predictionPack.base5K.usedFallbackHistory
      ? 'border-amber-400/25 bg-amber-400/[0.06] text-amber-200/90'
      : (activeScaledPrediction.confidence ?? predictionPack.base5K.confidence) === 'tinggi'
        ? 'border-sky-400/25 bg-sky-400/[0.06] text-sky-200/90'
        : 'border-amber-400/25 bg-amber-400/[0.06] text-amber-200/90'
    : workouts.length > 0
      ? 'border-amber-400/25 bg-amber-400/[0.06] text-amber-200/90'
      : 'border-white/10 bg-[#121216] text-zinc-400';

  const predSec = activeScaledPrediction.estimatedSec;
  const progressPct =
    hasPredData && predSec != null && predSec > 0 && effectiveTargetSec > 0
      ? Math.min(100, Math.max(0, (effectiveTargetSec / predSec) * 100))
      : 0;
  const progressBarClass =
    progressPct >= 100
      ? 'bg-emerald-400'
      : progressPct >= 85
        ? 'bg-amber-400'
        : 'bg-sky-400';

  const gapPrefix =
    roadmap.diffTimeSec == null
      ? null
      : roadmap.diffTimeSec > 0
        ? 'Lebih cepat:'
        : roadmap.diffTimeSec === 0
          ? 'Sesuai target:'
          : 'Kurang:';

  return (
    <div className="space-y-4 pb-28 md:pb-6">
      {/* Header Ringkas */}
      <ScreenHeader
        title="Target Lomba"
        subtitle="Target aktif dan progres kemampuan saat ini"
      />

      {/* 1. HERO GABUNGAN — TARGET AKTIF & KEMAMPUAN SAAT INI */}
      <section
        aria-label="Target aktif dan kemampuan saat ini"
        className="target-hero-card space-y-3.5 p-4 sm:p-5"
      >
        {/* Baris Atas: badge TARGET AKTIF + status suhu + tombol Ubah Target */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-extrabold tracking-wider text-[#C6F432] uppercase">
              <Target size={13} strokeWidth={2} className="shrink-0 text-[#C6F432]" aria-hidden />
              <span className="break-words">
                {isModified ? 'SIMULASI TARGET' : 'TARGET AKTIF'}
              </span>
            </span>
            {weatherCondition === 'humid_hot' && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-300">
                <ThermometerSun size={11} aria-hidden />
                <span>Panas +3%</span>
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleOpenSimulator}
            className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-xl border border-white/[0.14] bg-white/[0.05] px-3 text-xs font-semibold text-zinc-100 transition hover:border-[#C6F432]/50 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
          >
            Ubah Target
          </button>
        </div>

        {/* Grid 2 Kolom: Target vs Kemampuan Saat Ini dalam satu pandangan */}
        <div className="grid grid-cols-2 divide-x divide-white/[0.08]">
          {/* Kolom Kiri: Target */}
          <div className="min-w-0 pr-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex shrink-0 items-center rounded-md bg-[#C6F432] px-2 py-0.5 font-mono text-xs font-extrabold tracking-tight text-[#09090B]">
                {activeDistanceLabel}
              </span>
              <span className="text-[11px] font-semibold text-zinc-400">Target</span>
            </div>
            <div className="mt-1.5 font-mono text-2xl font-extrabold leading-none tracking-tight tabular-nums text-white sm:text-4xl">
              {formatSplitClock(strategy.targetSeconds)}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono font-semibold tabular-nums text-zinc-200">
              <span>{fmtPace(roadmap.targetPaceSecPerKm)} /km</span>
              <span className="text-zinc-400">·</span>
              <span>
                {evaluation.targetVdot != null
                  ? `VDOT ${dec(evaluation.targetVdot, 1)}`
                  : `${dec(strategy.distanceKm, 1)} km`}
              </span>
            </div>
          </div>

          {/* Kolom Kanan: Kemampuan Saat Ini */}
          <div className="min-w-0 pl-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-zinc-300">Saat Ini</span>
              {hasPredData &&
                !predictionPack.base5K.usedRunWalkFallback &&
                !predictionPack.base5K.usedFallbackHistory &&
                basisShortDate && (
                  <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                    {basisShortDate}
                  </span>
                )}
            </div>
            <div className="mt-1.5 font-mono text-2xl font-extrabold leading-none tracking-tight tabular-nums text-zinc-100 sm:text-4xl">
              {activeScaledPrediction.estimatedFormatted ?? '–'}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono font-semibold tabular-nums text-sky-300">
              <span>
                {activeScaledPrediction.estimatedPaceSecPerKm != null
                  ? `${fmtPace(activeScaledPrediction.estimatedPaceSecPerKm)} /km`
                  : 'Belum terukur'}
              </span>
              {evaluation.predictedVdot != null && (
                <>
                  <span className="text-zinc-400">·</span>
                  <span className="text-zinc-300">VDOT {dec(evaluation.predictedVdot, 1)}</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Badge status sumber prediksi & catatan peringatan jika ada */}
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-semibold ${currentBadgeTone}`}
          >
            {currentStatusBadge}
          </span>
          {!hasPredData && (
            <span className="text-[11px] leading-snug text-zinc-300">
              {workouts.length === 0
                ? 'Butuh lari ≥ 1,5 km untuk menghitung prediksi.'
                : predictionPack.base5K.emptyReasonSummary ??
                  `Ada ${workouts.length} sesi, belum ada lari kontinu ≥ 1,5 km.`}
            </span>
          )}
        </div>
        {activeScaledPrediction.extrapolationWarning && (
          <p className="text-xs leading-snug text-amber-300">
            {activeScaledPrediction.extrapolationWarning}
          </p>
        )}

        {/* Progress Bar Menuju Target + Selisih Waktu/Pace/VDOT */}
        <div className="space-y-1.5 border-t border-white/[0.08] pt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-zinc-300">Progres menuju target</span>
            <span className="font-mono font-bold tabular-nums text-zinc-100">
              {hasPredData ? `${Math.round(progressPct)}%` : '–'}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Progres kemampuan saat ini menuju target lomba"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressPct)}
            className="h-2 w-full overflow-hidden rounded-full bg-white/10"
          >
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${progressBarClass}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {hasPredData && roadmap.diffTimeSec != null ? (
            <p className={`font-mono text-xs font-bold leading-relaxed tabular-nums ${gapAccentClass}`}>
              {gapPrefix}{' '}
              <span>{formatSignedClockDelta(roadmap.diffTimeSec)}</span>
              {roadmap.diffPaceSecPerKm != null && (
                <span>
                  {' '}
                  (
                  {roadmap.diffPaceSecPerKm === 0
                    ? '0 dtk/km'
                    : `${roadmap.diffPaceSecPerKm < 0 ? '-' : '+'}${gapPaceAbs} dtk/km`}
                  )
                </span>
              )}
              {evaluation.vdotDelta != null && (
                <span className="text-sky-400">
                  {' '}
                  · {evaluation.vdotDelta > 0 ? '+' : ''}
                  {dec(evaluation.vdotDelta, 1)} poin VDOT
                </span>
              )}
            </p>
          ) : (
            <p className="text-[11px] text-zinc-400">
              Selisih waktu, pace, dan VDOT akan muncul setelah prediksi tersedia.
            </p>
          )}
        </div>

        {/* Baris Bawah: Tanggal Lomba + Hitung Mundur */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-white/[0.08] pt-3">
          <button
            type="button"
            onClick={() => setShowTargetEditor(true)}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[#C6F432]/45 bg-[#C6F432]/[0.09] px-3 text-xs font-bold text-[#C6F432] transition hover:border-[#C6F432]/65 hover:bg-[#C6F432]/[0.15] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
          >
            <Calendar size={13} strokeWidth={2} className="shrink-0 text-[#C6F432]" aria-hidden />
            <span className="tabular-nums">{targetDateLabel}</span>
          </button>
          {profile.targetRaceDate <= 0 && (
            <span className="min-w-0 text-[11px] leading-snug text-zinc-400">
              Tentukan hari lomba untuk hitung mundur &amp; fase taper.
            </span>
          )}
        </div>
      </section>

      {/* 2. KARTU EVALUASI KEMAMPUAN DARI RIWAYAT LATIHAN (Grid Kompak + Item 1 Baris Expandable) */}
      <section
        aria-label="Evaluasi kemampuan objektif dari riwayat latihan 42 hingga 90 hari"
        className="sport-card space-y-3 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity size={16} className="text-sky-400" aria-hidden />
            <h2 className="font-display text-sm font-extrabold text-white sm:text-base">
              Evaluasi Kemampuan Riwayat
            </h2>
          </div>
          <span
            className={`inline-flex items-center rounded-lg border px-2.5 py-0.5 text-xs font-extrabold ${decisionCls.pill}`}
          >
            {evaluation.decisionLabel}
          </span>
        </div>

        {/* Grid metrik kompak */}
        <dl className="grid grid-cols-2 gap-2.5 border-y border-white/[0.08] py-3 sm:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-[11px] text-zinc-400">Estimasi ideal</dt>
            <dd className="mt-0.5 text-xs font-bold tabular-nums text-white">
              {evaluation.realisticPrepLabel}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] text-zinc-400">Peluang</dt>
            <dd className="mt-0.5 text-xs">
              <strong className={`font-mono font-extrabold tabular-nums ${decisionCls.text}`}>
                {probPct != null ? `${Math.round(probPct)}%` : '–'}
              </strong>
              {evaluation.baseProbabilityPct != null &&
                probPct != null &&
                evaluation.baseProbabilityPct !== probPct && (
                  <span className="ml-1 font-mono text-[11px] text-zinc-400">
                    (hr ini {evaluation.baseProbabilityPct}%)
                  </span>
                )}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] text-zinc-400">EWMA ACWR</dt>
            <dd className="mt-0.5 font-mono text-xs font-bold tabular-nums text-zinc-100">
              {workloadV2.ewmaAcwr != null ? dec(workloadV2.ewmaAcwr, 2) : '–'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] text-zinc-400">Basis 42–90 hari</dt>
            <dd className="mt-0.5 text-xs font-semibold tabular-nums text-zinc-200">
              {evaluation.longestRun90Km > 0 ? `maks ${dec(evaluation.longestRun90Km, 1)} km` : 'belum ada log'}
            </dd>
          </div>
        </dl>

        <p className="text-xs leading-relaxed text-zinc-200">{evaluation.decisionSummary}</p>

        {/* 2 Blok Ringkas Datar: item 1 baris default, tap untuk detail */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-0 md:divide-x md:divide-white/[0.08]">
          {/* Blok A: Modal dari Riwayat */}
          <div className="space-y-1.5 md:pr-4">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
              <CheckCircle2 size={14} aria-hidden />
              <span>Modal dari Riwayat</span>
            </div>

            <ul className="divide-y divide-white/[0.06]">
              {evaluation.assets.map((asset) => {
                const isOpen = Boolean(expandedAssets[asset.label]);
                return (
                  <li key={asset.label} className="py-0.5">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setExpandedAssets((prev) => ({
                          ...prev,
                          [asset.label]: !prev[asset.label],
                        }))
                      }
                      className="flex min-h-[38px] w-full items-center justify-between gap-2 text-left text-xs transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
                    >
                      <span className="min-w-0 flex-1 truncate font-semibold text-zinc-200">
                        {asset.label}
                      </span>
                      <span
                        className={`shrink-0 font-mono text-xs font-bold tabular-nums ${
                          asset.positive ? 'text-emerald-300' : 'text-zinc-300'
                        }`}
                      >
                        {asset.value}
                      </span>
                      <ChevronDown
                        size={14}
                        aria-hidden
                        className={`shrink-0 text-zinc-400 transition-transform duration-150 ${
                          isOpen ? 'rotate-180 text-white' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <p className="pb-2 pr-4 text-xs leading-snug text-zinc-300">
                        {asset.detail}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Blok B: Hambatan Utama */}
          <div className="space-y-1.5 border-t border-white/[0.08] pt-3 md:border-t-0 md:pl-4 md:pt-0">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
              <AlertTriangle size={14} aria-hidden />
              <span>Hambatan Utama</span>
            </div>

            {evaluation.blockers.length > 0 ? (
              <ul className="divide-y divide-white/[0.06]">
                {evaluation.blockers.map((blocker) => {
                  const isOpen = Boolean(expandedBlockers[blocker.id]);
                  const titleColor =
                    blocker.severity === 'good'
                      ? 'text-emerald-300'
                      : blocker.severity === 'alert'
                        ? 'text-rose-300'
                        : 'text-amber-300';
                  return (
                    <li key={blocker.id} className="py-0.5">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpandedBlockers((prev) => ({
                            ...prev,
                            [blocker.id]: !prev[blocker.id],
                          }))
                        }
                        className="flex min-h-[38px] w-full items-center justify-between gap-2 text-left text-xs transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
                      >
                        <span className={`min-w-0 flex-1 truncate font-semibold ${titleColor}`}>
                          {blocker.title}
                        </span>
                        <ChevronDown
                          size={14}
                          aria-hidden
                          className={`shrink-0 text-zinc-400 transition-transform duration-150 ${
                            isOpen ? 'rotate-180 text-white' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="pb-2 pr-4 text-xs leading-snug text-zinc-300">
                          {blocker.detail}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : evaluation.decision === 'terjangkau' && (probPct == null || probPct >= 50) ? (
              <p className="text-xs font-medium text-emerald-300">
                Tidak ada hambatan utama saat ini.
              </p>
            ) : (
              <p className="text-xs font-medium text-amber-300">
                Perlu progresi bertahap sesuai durasi persiapan {evaluation.realisticPrepLabel}.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* 3. SIMULATOR UBAH & UJI TARGET (Collapsible, tertutup default bila ada target aktif) */}
      <section
        ref={simulatorRef}
        id="target-simulator-section"
        aria-label="Simulator ubah dan uji target lomba"
        className="sport-card flex max-h-[90dvh] scroll-mt-4 flex-col overflow-hidden"
      >
        {/* Header Accordion */}
        <div
          className={`flex shrink-0 items-center justify-between gap-2 px-4 py-3 sm:px-5 ${
            simulatorOpen ? 'border-b border-white/[0.08]' : ''
          }`}
        >
          <button
            type="button"
            aria-expanded={simulatorOpen}
            aria-controls="target-simulator-panel"
            onClick={() => setSimulatorOpen((v) => !v)}
            className="flex min-h-[36px] min-w-0 flex-1 items-center justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <span className="flex min-w-0 items-center gap-2">
              <SlidersHorizontal size={15} className="shrink-0 text-[#BEF264]" aria-hidden />
              <span className="truncate font-display text-sm font-extrabold text-white sm:text-base">
                Simulator Ubah &amp; Uji Target
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {!simulatorOpen && (
                <span className="hidden font-mono text-xs tabular-nums text-zinc-400 sm:inline">
                  {activeDistanceLabel} · {formatSplitClock(strategy.targetSeconds)} ·{' '}
                  {weatherCondition === 'humid_hot' ? '+3%' : 'Sejuk'}
                </span>
              )}
              <ChevronDown
                size={16}
                aria-hidden
                className={`shrink-0 text-zinc-400 transition-transform duration-150 ${
                  simulatorOpen ? 'rotate-180 text-white' : ''
                }`}
              />
            </span>
          </button>

          {simulatorOpen && isModified && (
            <button
              type="button"
              onClick={handleResetToProfile}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-[#18181D] px-2.5 text-[11px] font-semibold text-zinc-300 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <RotateCcw size={11} aria-hidden />
              <span>Reset</span>
            </button>
          )}
        </div>

        {simulatorOpen && (
          <>
        {/* Body (Scrollable) */}
        <div id="target-simulator-panel" className="flex-1 space-y-3.5 overflow-y-auto px-4 py-3.5 sm:px-5">
          {/* Pemilih Jarak */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-zinc-400">Pilih Jarak Lomba</span>
              <span className="font-mono tabular-nums text-zinc-400">
                {dec(strategy.distanceKm, strategy.distanceKm % 1 === 0 ? 0 : 1)} km
              </span>
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {DISTANCE_CHIPS.map((chip) => {
                const selected = distancePreset === chip.value;
                return (
                  <button
                    key={chip.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSelectDistanceChip(chip.value)}
                    className={`flex min-h-[42px] flex-col items-center justify-center rounded-xl border px-1 py-1 transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                      selected
                        ? 'border-[#BEF264] bg-[#BEF264]/15 text-[#BEF264]'
                        : 'border-white/10 bg-[#18181D] text-zinc-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <span className="font-mono text-xs font-extrabold">{chip.shortLabel}</span>
                    <span className="text-[10px] text-zinc-400">{chip.subLabel}</span>
                  </button>
                );
              })}
            </div>

            {distancePreset === 'Custom' && (
              <div className="mt-2 flex items-center gap-2 rounded-xl border border-white/10 bg-[#09090B]/70 px-3 py-2">
                <label htmlFor="target-custom-km" className="text-xs font-medium text-zinc-300">
                  Jarak Kustom (km):
                </label>
                <input
                  id="target-custom-km"
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="0.5"
                  max="250"
                  value={customKmInput}
                  onChange={(e) => {
                    setSavedNotice(null);
                    setCustomKmInput(e.target.value);
                  }}
                  className="min-h-[36px] w-24 rounded-lg border border-white/15 bg-[#18181D] px-2.5 text-center font-mono text-sm font-bold tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                />
              </div>
            )}
          </div>

          {/* Target Waktu Finish + Stepper + Preset (termasuk ★ Prediksi) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <label htmlFor="target-time-input" className="font-medium text-zinc-400">
                Target Waktu Finish
              </label>
              <span className="font-mono font-semibold tabular-nums text-sky-400">
                {fmtPace(roadmap.targetPaceSecPerKm)} /km · {dec(targetSpeedKmh, 2)} km/jam
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleAdjustTargetSeconds(-15)}
                className="min-h-[44px] shrink-0 rounded-xl border border-white/10 bg-[#18181D] px-3 font-mono text-xs font-bold tabular-nums text-zinc-200 transition hover:border-[#BEF264]/40 hover:text-white active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
              >
                -15 dtk
              </button>

              <input
                id="target-time-input"
                type="text"
                inputMode="numeric"
                value={targetTimeInput}
                onChange={(e) => {
                  setSavedNotice(null);
                  setSaveError(null);
                  setTargetTimeInput(e.target.value);
                }}
                placeholder="39:50"
                aria-invalid={durationInvalid}
                className={`min-h-[44px] min-w-0 flex-1 rounded-xl border bg-[#09090B] px-3 text-center font-mono text-lg font-extrabold tabular-nums text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                  durationInvalid ? 'border-rose-500/60' : 'border-white/15 focus:border-[#BEF264]'
                }`}
              />

              <button
                type="button"
                onClick={() => handleAdjustTargetSeconds(15)}
                className="min-h-[44px] shrink-0 rounded-xl border border-white/10 bg-[#18181D] px-3 font-mono text-xs font-bold tabular-nums text-zinc-200 transition hover:border-[#BEF264]/40 hover:text-white active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
              >
                +15 dtk
              </button>
            </div>

            {durationInvalid && (
              <p className="text-[11px] text-rose-400">
                Gunakan format MM:SS (mis. 42:30) atau J:MM:SS (mis. 1:20:00).
              </p>
            )}

            {(timePresets.length > 0 || activeScaledPrediction.estimatedSec != null) && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-400">Preset:</span>
                {timePresets.map((preset) => {
                  const activePreset = Math.abs(effectiveTargetSec - preset.seconds) <= 2;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setSavedNotice(null);
                        setSaveError(null);
                        setTargetTimeInput(preset.label);
                      }}
                      className={`min-h-[32px] rounded-lg border px-2 font-mono text-xs font-bold tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                        activePreset
                          ? 'border-[#C8F52E]/70 bg-[#C8F52E]/12 text-[#C8F52E]'
                          : 'border-white/10 bg-[#18181D] text-zinc-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                {activeScaledPrediction.estimatedFormatted &&
                  activeScaledPrediction.estimatedSec != null && (
                    <button
                      type="button"
                      title={`Gunakan waktu prediksi saat ini (${activeScaledPrediction.estimatedFormatted})`}
                      onClick={() => {
                        setSavedNotice(null);
                        setSaveError(null);
                        setTargetTimeInput(
                          formatEditableDuration(activeScaledPrediction.estimatedSec!),
                        );
                      }}
                      className={`inline-flex min-h-[32px] items-center gap-1 rounded-lg border px-2.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                        Math.abs(effectiveTargetSec - activeScaledPrediction.estimatedSec) <= 2
                          ? 'border-[#C8F52E]/70 bg-[#C8F52E]/12 text-[#C8F52E]'
                          : 'border-white/15 bg-[#18181D] text-zinc-200 hover:border-white/30 hover:text-white'
                      }`}
                    >
                      <Star size={11} className="fill-current" aria-hidden />
                      <span>Pakai Prediksi</span>
                    </button>
                  )}
              </div>
            )}
          </div>

          {/* Kondisi Suhu Hari Lomba — 1 Baris Kompak */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#09090B]/70 px-3 py-2">
            <span className="text-xs font-medium text-zinc-300">Suhu Lomba:</span>
            <div
              role="radiogroup"
              aria-label="Suhu hari lomba"
              className="inline-grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-[#18181D] p-0.5"
            >
              <button
                type="button"
                role="radio"
                aria-checked={weatherCondition === 'cool'}
                onClick={() => {
                  setSavedNotice(null);
                  setWeatherCondition('cool');
                }}
                className={`inline-flex min-h-[32px] items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                  weatherCondition === 'cool'
                    ? 'border-[#C8F52E]/60 bg-[#C8F52E]/12 text-[#C8F52E]'
                    : 'border-transparent text-zinc-400 hover:text-white'
                }`}
              >
                <Sun size={11} aria-hidden />
                <span>Sejuk</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={weatherCondition === 'humid_hot'}
                onClick={() => {
                  setSavedNotice(null);
                  setWeatherCondition('humid_hot');
                }}
                className={`inline-flex min-h-[32px] items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                  weatherCondition === 'humid_hot'
                    ? 'border-amber-400/50 bg-amber-500/20 text-amber-300'
                    : 'border-transparent text-zinc-400 hover:text-white'
                }`}
              >
                <ThermometerSun size={11} aria-hidden />
                <span>+3%</span>
              </button>
            </div>
          </div>

          {(savedNotice || saveError) && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                saveError
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  : 'border-[#BEF264]/35 bg-[#BEF264]/10 text-[#BEF264]'
              }`}
            >
              {saveError ?? savedNotice}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 border-t border-white/10 bg-[#121215] px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5">
          <button
            type="button"
            disabled={savingTarget}
            onClick={() => void handleSaveToProfile()}
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-[#C6FF00] px-4 font-display text-sm font-extrabold text-[#09090B] transition hover:bg-[#d4ff33] active:scale-[0.98] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6FF00]"
          >
            <Save size={15} strokeWidth={2.4} aria-hidden />
            <span>{savingTarget ? 'Menyimpan…' : 'Simpan sebagai Target Aktif'}</span>
          </button>
        </div>
          </>
        )}
      </section>

      {/* 4. ALAT STRATEGI LOMBA (2 SUB-TAB) */}
      <section aria-label="Alat strategi lomba" className="sport-card space-y-3 p-4 sm:p-5">
        <div className="space-y-3">
          <div
            role="tablist"
            aria-label="Alat strategi lomba"
            className="grid grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-[#09090B] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={toolTab === 'splits'}
              onClick={() => setToolTab('splits')}
              className={`flex min-h-[42px] items-center justify-center whitespace-nowrap rounded-xl border px-3 font-display text-xs transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                toolTab === 'splits'
                  ? 'border-[#C8F52E] bg-[#C8F52E]/10 font-extrabold text-[#C8F52E]'
                  : 'border-transparent font-bold text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Split &amp; Pacing
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={toolTab === 'program'}
              onClick={() => setToolTab('program')}
              className={`flex min-h-[42px] items-center justify-center whitespace-nowrap rounded-xl border px-3 font-display text-xs transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                toolTab === 'program'
                  ? 'border-[#C8F52E] bg-[#C8F52E]/10 font-extrabold text-[#C8F52E]'
                  : 'border-transparent font-bold text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Fokus Latihan
            </button>
          </div>

          {toolTab === 'splits' && (
            <RacePacingPhasesAndSplits
              strategy={strategy}
              expandedPhases={expandedTacticalPhases}
              onTogglePhase={(id) =>
                setExpandedTacticalPhases((prev) => ({ ...prev, [id]: !prev[id] }))
              }
              splitsFirst
            />
          )}

          {toolTab === 'program' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#09090B]/70 px-3.5 py-2.5 text-xs">
                <span className="font-semibold text-zinc-200">
                  Ringkasan 3 Fase Menutup Selisih ({roadmap.prepWithTaperLabel})
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#BEF264]">
                  {daysRemaining != null && daysRemaining >= 0
                    ? `Sisa waktu H-${daysRemaining}`
                    : '3×/minggu'}
                </span>
              </div>

              {roadmap.steppingStoneLabel && (
                <p className="text-[11px] leading-relaxed text-zinc-300">
                  Target antara disarankan:{' '}
                  <strong className="font-mono text-[#BEF264]">
                    {roadmap.steppingStoneLabel}
                  </strong>{' '}
                  sebelum mengejar penuh{' '}
                  <strong className="font-mono text-white">
                    {formatSplitClock(strategy.targetSeconds)}
                  </strong>.
                </p>
              )}

              <ol className="space-y-2">
                {adaptedPhases.map((phase) => {
                  const isOpen = openProgramPhases[phase.phaseNumber];
                  return (
                    <li key={phase.phaseNumber} className="sport-subcard overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setOpenProgramPhases((prev) => ({
                            ...prev,
                            [phase.phaseNumber]: !prev[phase.phaseNumber],
                          }))
                        }
                        className="flex min-h-[48px] w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition hover:bg-white/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#BEF264]"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="block font-mono text-[11px] font-bold tabular-nums text-[#BEF264]">
                            {phase.weeksLabel}
                          </span>
                          <span className="mt-0.5 block truncate text-xs font-bold text-white sm:text-sm">
                            {phase.title}
                          </span>
                        </div>
                        <ChevronDown
                          size={16}
                          aria-hidden
                          className={`shrink-0 text-zinc-400 transition-transform duration-150 ${
                            isOpen ? 'rotate-180 text-white' : ''
                          }`}
                        />
                      </button>

                      {isOpen && (
                        <div className="space-y-2.5 border-t border-white/[0.08] px-3.5 pb-3.5 pt-2.5">
                          <p className="text-xs leading-relaxed text-zinc-300">
                            {phase.focus}
                          </p>
                          <ul className="space-y-1.5">
                            {phase.sessions.map((sess) => (
                              <li key={sess.day} className="text-xs">
                                <div className="flex items-center gap-1.5">
                                  <ArrowRight
                                    size={11}
                                    className="shrink-0 text-[#BEF264]"
                                    aria-hidden
                                  />
                                  <span className="font-bold text-zinc-100">
                                    {sess.day}: {sess.title}
                                  </span>
                                </div>
                                <p className="mt-0.5 pl-4 font-mono text-[11px] tabular-nums text-zinc-400">
                                  {sess.detail}
                                </p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

        </div>
      </section>

      {(checkpoints.length > 0 || raceResultView.state !== 'pending') && (
        <section
          aria-label="Checkpoint dan hasil lomba"
          className="sport-card space-y-3 p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-extrabold text-white sm:text-base">
              Checkpoint &amp; Hasil Lomba
            </h2>
            <span
              className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                raceResultView.state === 'logged'
                  ? raceResultView.goalMet
                    ? 'border-[#BEF264]/40 bg-[#BEF264]/10 text-[#BEF264]'
                    : 'border-amber-400/40 bg-amber-400/10 text-amber-300'
                  : raceResultView.state === 'unlogged_past'
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                    : 'border-white/10 bg-[#18181D] text-zinc-400'
              }`}
            >
              {raceResultView.statusLabel}
            </span>
          </div>

          {raceResultView.state === 'logged' && raceResultView.actualTimeSec != null && (
            <div className="sport-subcard flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
              <div>
                <div className="font-semibold text-zinc-200">
                  Hasil Lomba Utama ({activeDistanceLabel})
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-400">
                  {raceResultView.goalMet === true
                    ? 'Target tercapai'
                    : raceResultView.goalMet === false
                      ? 'Selesai · belum mencapai target'
                      : 'Tercatat'}
                </div>
              </div>
              <div className="text-right font-mono tabular-nums">
                <div className="text-sm font-extrabold text-white">
                  {fmtHms(raceResultView.actualTimeSec)}
                </div>
                {raceResultView.diffLabel && (
                  <div
                    className={`text-[11px] font-semibold ${
                      raceResultView.goalMet ? 'text-[#BEF264]' : 'text-amber-300'
                    }`}
                  >
                    {raceResultView.diffLabel}
                  </div>
                )}
              </div>
            </div>
          )}

          {checkpoints.length > 0 && (
            <ul className="space-y-2">
              {checkpoints.map((cp) => {
                const cpDate = getCheckpointDisplayDate(
                  cp,
                  scheduleState.customSessions ?? [],
                  scheduleState.overrides,
                  workoutById,
                );
                const roleLabel =
                  cp.role === 'dress_rehearsal' ? 'Gladi Resik' : 'Checkpoint TT';
                const actualPace =
                  cp.actualTimeSec != null && cp.distanceKm > 0
                    ? fmtPace(cp.actualTimeSec / cp.distanceKm)
                    : null;
                return (
                  <li
                    key={cp.id}
                    className="sport-subcard flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-white">
                          {roleLabel} · {cp.distanceKm} km
                        </span>
                        <span className="text-[11px] text-zinc-400">
                          {cpDate ? formatDateId(cpDate) : 'Jadwal dilepas'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">
                        {cp.continuous ? 'Lari kontinu' : 'Berblok (evaluasi per blok)'}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      {cp.actualTimeSec != null ? (
                        <>
                          <div className="font-bold text-white">
                            {fmtHms(cp.actualTimeSec)}
                            {actualPace ? ` (${actualPace}/km)` : ''}
                          </div>
                          {cp.continuous && cp.predictedTargetSec != null && (
                            <div className="text-[11px] text-[#BEF264]">
                              Proyeksi {activeDistanceLabel}: {fmtHms(cp.predictedTargetSec)}
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-[11px] text-zinc-500">Belum dicatat</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {showTargetEditor && (
        <TargetRaceModal
          profile={profile}
          onClose={() => setShowTargetEditor(false)}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}
