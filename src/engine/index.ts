// Facade publik & orchestrator tunggal src/engine/index.ts (Fase 6).
// 100% murni: tanpa React, window, localStorage, atau Dexie.
export * from './types.ts';
export * from './thresholds.ts';
export * from './dates.ts';
export * from './format.ts';
export {
  ACWR_MIN_HISTORY_DAYS,
  buildHrZoneTable,
  calcHrZonePresetRange,
  calculate5KPrediction,
  calcWeeklyVolumeKm28,
  cardiacDrift,
  currentVdot,
  DAY_MS,
  DEFAULT_MAX_HR,
  DEFAULT_RESTING_HR,
  defaultWeeklyKmFor,
  detectHrZoneLabel,
  detectPeakHr,
  distanceToKm,
  evaluateGapProbability,
  evaluateTargetProbabilityWithHorizon,
  extractActiveRunSegmentFor5K,
  fallbackPatternFromWorkoutType,
  fmtRaceClock,
  fmtShortDateId,
  formatHrWithZone,
  formatRaceDistanceLabel,
  getWorkoutWalkShare,
  HR_FIRST_RULE,
  HR_ZONE_PRESETS,
  HR_ZONES,
  hrRange,
  isStandardRaceDistance,
  MAF_BAND_BPM,
  MAF_DISTANCE_EXPONENT,
  MAF_GAIN_BLOCK_WEEKS,
  MAF_GAIN_SEC_PER_BLOCK,
  mafFormula,
  mafHr,
  mafRaceOutlook,
  mafTests,
  mafTrend,
  mafZone,
  MAX_CUSTOM_RACE_KM,
  MIN_CUSTOM_RACE_KM,
  nearestRow,
  normalizeMafAdj,
  normalizeRaceDistance,
  PACE_CHART,
  paceKeyFor,
  paceSecPerKm,
  parseCustomDistanceKm,
  PENALTY_RULES,
  penaltyPct,
  PREDICTION_ACTIVE_PACE_MAX_SEC,
  PREDICTION_MIN_SEGMENT_KM,
  PREDICTION_RIEGEL_EXPONENT,
  PREDICTION_WINDOW_DAYS,
  predictAllStandardDistancesFrom5K,
  predictRaceDistance,
  projectRiegelTimeSec,
  RACE_KM,
  RACE_SUITE_WINDOW_DAYS,
  resolveBaseSessionPattern,
  resolveHrBounds,
  resolveMaxHr,
  safeDivide,
  scaleDistanceFrom5KPrediction,
  SESSION_PATTERN_SET,
  SESSION_PATTERNS,
  speedHrSegments,
  tanakaMaxHr,
  TARGET_5K_SUB40_SEC,
  targetFor,
  targetForAdjusted,
  vdot,
  velocityFor,
  ZONE_FRACTION,
  ZONE_LABEL,
  zoneRestingHr,
  type ActiveRunSegment,
  type Calculate5KPredictionOptions,
  type HrMethod,
  type HrZoneNumber,
  type HrZonePreset,
  type HrZonePresetResult,
  type HrZoneRow,
  type MafAdjustment,
  type MafRaceOutlook,
  type MafRaceOutlookParams,
  type MafTemplateSession,
  type MafTemplateWeek,
  type MafPoint,
  type MafRaceProjection,
  type MafTrend,
  type PaceKey,
  type PredictionConfidence,
  type PredictionExclusionStats,
  type PredictionReadinessStatus,
  type PredictRaceDistanceOptions,
  type ScaledDistancePrediction,
  type SpeedHrSegment,
  type TargetProbabilityHorizon,
  type Unified5KPrediction,
  type UnifiedRaceDistancePrediction,
} from './core/index.ts';
export * from './analytics/drift.ts';
export * from './analytics/shoeMileage.ts';
export * from './analytics/workloadTypes.ts';
export * from './analytics/workloadV2.ts';
export * from './analytics/speedProof.ts';
export * from './analytics/raceDayPacing.ts';
export * from './analytics/raceRoadmap.ts';
export * from './analytics/raceEvaluation.ts';
export * from './analytics/raceDayAnalyzer.ts';
export * from './analytics/progressSummary.ts';
export * from './analytics/sessionAnalysis.ts';
export * from './analytics/achievements.ts';
export * from './analytics/activityAnalysis.ts';
export * from './analytics/activityInsightsTypes.ts';
export * from './analytics/activityInsightsMetrics.ts';
export * from './analytics/activityInsights.ts';
export * from './analytics/lapSplitUtils.ts';
export {
  acwrHistoryDays,
  banisterTrimp,
  efficiencyFactor,
  efTrend,
  sessionTrimp,
  steadyDrift,
  type Acwr,
  type AcwrStatus,
  type EfTrend,
} from './analytics/workloadBase.ts';
export {
  computeActiveTargetProjection,
  computeDevelopmentStatus30d,
  computeHeadToHeadComparison,
} from './analytics/progressionStats.ts';
export {
  compareWithPrevious,
  detectPatternFromPlanSession,
  detectPatternFromText,
  extractEasyStridesBreakdown,
  extractIntervalBreakdown,
  extractLongRunBreakdown,
  extractPlannedReps,
  extractRaceTestBreakdown,
  extractTempoBreakdown,
  findPreviousSamePatternWorkout,
  fmtPatternDec2,
  fmtPatternPace,
  getDynamicPatternHrRange,
  matchPlanForWorkout,
  PATTERN_FILTER_CHIPS,
  PATTERN_PROFILES,
  resolveSessionPattern,
} from './analytics/sessionPatterns.ts';
export * from './recovery/index.ts';
export {
  acceptAdaptationSuggestion,
  adaptBeginnerSessionBySleepScore,
  adaptPlanSessionBySleepScore,
  addCustomSession,
  analyzeMissedSchedules,
  applyAcceptedSuggestions,
  applyAdaptiveSleepSchedule,
  applyFlexibleProgramToSchedule,
  applyMissedRecoveryAction,
  applyPresetTemplate,
  applyScheduleState,
  applySleepScoreAdaptation,
  AVAILABLE_PROGRAM_TEMPLATES,
  BEGINNER_80_20_TEMPLATE,
  best5kSec,
  buildAdaptiveSuggestions,
  buildCurriculumTemplate,
  buildPlan,
  buildProgramReport,
  calcScheduleAdherence,
  calibrateFrom3k,
  categoryToKind,
  clampSleepScore,
  clearAllSessions,
  completedIds,
  completeScheduleSession,
  computeBeginnerInsights,
  customProgramToPlanSessions,
  DEFAULT_SCHEDULE_STATE,
  DEFAULT_SLEEP_SCORE,
  deleteSession,
  evaluateAdaptation,
  evaluateKeySessionCompliance14d,
  evaluateRaceResultDisplay,
  evaluateReadiness,
  evaluateTargetRecalibration,
  findRevertibleAdaptations,
  flattenPlan,
  formatProgramReportText,
  gatherAdaptiveInput,
  generateFlexibleProgram,
  generateNextProgramDraft,
  getCheckpointDisplayDate,
  getRaceDayState,
  getRaceHrTarget,
  getSessionTipsAndRules,
  inspectAdaptiveSleepContext,
  isHeavySession,
  isQualitySession,
  isSessionContentLocked,
  isSleepAdjustmentSynced,
  isTodaySessionDone,
  kindToCategory,
  matchBatchWorkoutsToCheckpoints,
  matchWorkoutToCheckpoints,
  matchWorkoutToFinalRace,
  mergeProgramCheckpointsIntoState,
  normalizePlanMode,
  normalizeScheduleState,
  PLAN_LABEL,
  PLAN_MODES,
  planProgramAutoLink,
  PRESET_8020_BY_LEVEL,
  PRESET_8020_TIERS,
  projectAcwrForAdaptiveMode,
  recalculateCheckpointPredictions,
  regenerateRemainingProgramWeeks,
  rejectAdaptationSuggestion,
  removeProgramSessionsAndCheckpoints,
  resetSchedule,
  resolvePlan,
  resolveScheduleItems,
  selectBestPlan,
  setProgramTitle,
  setSleepScore,
  SLEEP_MODERATE_NOTE,
  SLEEP_PENDEK_NOTE,
  sleepConditionToStatus,
  syncMissedSchedules,
  syncScheduleStateMissed,
  unlinkDeletedWorkout,
  unlinkProgramCheckpoints,
  unlockSessionContent,
  updateCustomSession,
  upsertEditedSession,
  type AdaptiveDecision,
  type AdaptiveInput,
  type AdaptationSuggestion,
  type BeginnerInsightsResult,
  type CustomProgram,
  type MissedScheduleAdvice,
  type PendingCheckpointConfirm,
  type Plan,
  type PlanMode,
  type PlanSelection,
  type PlanWeek,
  type ProgramDraftBranch,
  type ProgramReport,
  type ProgramTargetProposal,
  type RaceCheckpoint,
  type RaceDayPhase,
  type RaceDayState,
  type RaceHrTarget,
  type ReadinessEvaluation,
  type ScheduleAdherenceSummary,
  type ScheduleState,
  type SessionCategory,
  type TargetRecalibrationAdvice,
} from './planner/index.ts';

import {
  DEFAULT_MAX_HR,
  DEFAULT_RESTING_HR,
  SLEEP_LOW_THRESHOLD,
} from './thresholds.ts';
import { DAY_MS } from './core/math.ts';
import { resolveHrBounds } from './core/hrBounds.ts';
import { currentVdot, distanceToKm, calcWeeklyVolumeKm28 } from './core/physiology.ts';
import { mafHr } from './core/maf.ts';
import {
  predictRaceDistance,
  type UnifiedRaceDistancePrediction,
} from './core/racePrediction.ts';
import { efficiencyFactor, steadyDrift } from './analytics/workloadBase.ts';
import { calcWorkloadMetricsV2 } from './analytics/workloadV2.ts';
import type { DailyReadinessV2, WorkloadMetricsV2 } from './analytics/workloadTypes.ts';
import {
  compareProgress,
  type ProgressComparison,
} from './analytics/progressSummary.ts';
import {
  canonicalToSleepCondition,
  resolveCanonicalSleepEntry,
} from './recovery/sleepModel.ts';
import {
  computeSleepDebtStatus,
  type SleepDebtStatus,
} from './recovery/sleepDebt.ts';
import { calcDailyReadinessV2 } from './recovery/readiness.ts';
import {
  resolvePlan,
  selectBestPlan,
  type PlanMode,
  type PlanSelection,
} from './planner/planSelector.ts';
import { resolveScheduleItems } from './planner/scheduleAdherence.ts';
import {
  EF_WINDOW_DAYS,
  evaluateAdaptation,
  evaluateReadiness,
  type AdaptiveDecision,
  type LastSessionInfo,
  type ReadinessEvaluation,
} from './planner/adaptiveEngine.ts';
import {
  computeBeginnerInsights,
  type BeginnerInsightsResult,
} from './planner/beginnerInsights.ts';
import type { MafAdjustment } from './core/maf.ts';
import type { CustomProgram } from './planner/customProgramTypes.ts';
import type { ScheduleState } from './planner/scheduleMutations.ts';
import type {
  CanonicalSleepStatus,
  CurriculumId,
  HrBounds,
  IsoDate,
  PlanSession,
  ShoeItem,
  SleepEntry,
  UserProfile,
  Workout,
} from './types.ts';

export interface AppEngineInput {
  profile: UserProfile;
  workouts: readonly Workout[];
  scheduleState: ScheduleState;
  activeCustomProgram: CustomProgram | null;
  /** Riwayat tidur kanonis dari `src/storage/dailySleepStore.ts`. */
  sleepHistory: readonly SleepEntry[];
  planMode: PlanMode;
  mafAdjustment: MafAdjustment;
  shoes: readonly ShoeItem[];
  todayIso: IsoDate;
  now: number;
}

export interface CoreSnapshot {
  hrBounds: HrBounds;
  vdot: number | null;
  mafHr: number | null;
  predictionTarget: UnifiedRaceDistancePrediction;
  prediction5k: UnifiedRaceDistancePrediction;
}

export interface AnalyticsSnapshot {
  workload: WorkloadMetricsV2;
  progress28d: ProgressComparison;
  weeklyVolumeKm28: number;
  lastDriftPct: number | null;
  lastEf: number | null;
  avgEf14: number | null;
  lastSession: LastSessionInfo | null;
}

export interface RecoverySnapshot {
  todaySleep: SleepEntry | null;
  sleepDebt: SleepDebtStatus;
  readiness: DailyReadinessV2;
}

export interface AdaptationEvaluation {
  decision: AdaptiveDecision;
  readinessEvaluation: ReadinessEvaluation;
  lastSession: LastSessionInfo | null;
}

export interface PlannerSnapshot {
  planSelection: PlanSelection;
  resolvedCurriculum: CurriculumId;
  scheduleItems: readonly PlanSession[];
  todaySession: PlanSession | null;
  adaptation: AdaptationEvaluation;
  beginnerInsights: BeginnerInsightsResult;
}

export interface AppEngineContext {
  todayIso: IsoDate;
  now: number;
  core: CoreSnapshot;
  analytics: AnalyticsSnapshot;
  recovery: RecoverySnapshot;
  planner: PlannerSnapshot;
}

function resolveProfileWithSafeHr(
  profile: UserProfile,
  workouts: readonly Workout[],
): { hrBounds: HrBounds; effectiveProfile: UserProfile } {
  const hrBounds = resolveHrBounds(profile, workouts);
  const effectiveProfile: UserProfile = {
    ...profile,
    maxHr: profile.maxHr > 0 ? profile.maxHr : (hrBounds.maxHr || DEFAULT_MAX_HR),
    restingHr:
      profile.restingHr > 0 ? profile.restingHr : (hrBounds.restingHr || DEFAULT_RESTING_HR),
  };
  return { hrBounds, effectiveProfile };
}

/** Bangun snapshot lapisan `core` (HR bounds, VDOT, MAF, prediksi 5K & target lomba). */
export function buildCoreSnapshot(input: {
  profile: UserProfile;
  workouts: readonly Workout[];
  mafAdjustment: MafAdjustment;
  now: number;
}): CoreSnapshot {
  const workoutList = [...input.workouts];
  const { hrBounds } = resolveProfileWithSafeHr(input.profile, workoutList);
  const currentVdotVal = currentVdot(workoutList, input.now);
  const mafHrVal = mafHr(input.profile.age, input.mafAdjustment);

  const prediction5k = predictRaceDistance(workoutList, '5K', { now: input.now });
  const targetKm = distanceToKm(input.profile.targetDistance, input.profile.customDistanceKm);
  const predictionTarget =
    input.profile.targetDistance === '5K' && Math.abs(targetKm - 5) < 0.01
      ? prediction5k
      : predictRaceDistance(workoutList, input.profile.targetDistance, {
          now: input.now,
          customDistanceKm: input.profile.customDistanceKm,
          base5K: prediction5k.base5K,
        });

  return {
    hrBounds,
    vdot: currentVdotVal,
    mafHr: mafHrVal,
    predictionTarget,
    prediction5k,
  };
}

/** Bangun snapshot lapisan `analytics` (menghitung `calcWorkloadMetricsV2` tepat SEKALI). */
export function buildAnalyticsSnapshot(input: {
  profile: UserProfile;
  workouts: readonly Workout[];
  now: number;
}): AnalyticsSnapshot {
  const workoutList = [...input.workouts];
  const workload = calcWorkloadMetricsV2(workoutList, input.profile, input.now);
  const progress28d = compareProgress(workoutList, input.now, 28);
  const weeklyVolumeKm28 = calcWeeklyVolumeKm28(workoutList, input.now);

  const past = workoutList
    .filter((w) => w.date <= input.now)
    .sort((a, b) => b.date - a.date);
  const last = past[0] ?? null;
  if (!last) {
    return {
      workload,
      progress28d,
      weeklyVolumeKm28,
      lastDriftPct: null,
      lastEf: null,
      avgEf14: null,
      lastSession: null,
    };
  }
  const efOf = (w: Workout) => w.efficiencyFactor ?? efficiencyFactor(w);
  const baseEf = past
    .filter(
      (w) =>
        w !== last &&
        w.date > last.date - EF_WINDOW_DAYS * DAY_MS &&
        w.date <= last.date,
    )
    .map(efOf)
    .filter((v): v is number => v != null && Number.isFinite(v));

  return {
    workload,
    progress28d,
    weeklyVolumeKm28,
    lastDriftPct: steadyDrift(last),
    lastEf: efOf(last),
    avgEf14: baseEf.length ? baseEf.reduce((a, b) => a + b, 0) / baseEf.length : null,
    lastSession: {
      date: last.date,
      type: last.workoutType,
      distanceKm: last.distanceKm,
    },
  };
}

/** Bangun snapshot lapisan `recovery` (tidur kanonis `'unknown'`-safe, sleep debt, readiness V2). */
export function buildRecoverySnapshot(input: {
  profile: UserProfile;
  workouts: readonly Workout[];
  sleepHistory: readonly SleepEntry[];
  workload: WorkloadMetricsV2;
  todaySession: PlanSession | null;
  todayIso: IsoDate;
  now: number;
}): RecoverySnapshot {
  const candidatesToday = input.sleepHistory.filter((e) => e.date === input.todayIso);
  const resolvedToday = resolveCanonicalSleepEntry(input.todayIso, candidatesToday);
  const todaySleep = resolvedToday.status === 'unknown' ? null : resolvedToday;

  const historyMap: Record<IsoDate, CanonicalSleepStatus> = {};
  for (const entry of input.sleepHistory) {
    if (entry.status !== 'unknown') {
      historyMap[entry.date] = entry.status;
    }
  }
  const sleepDebt = computeSleepDebtStatus(historyMap, input.todayIso, resolvedToday.status);
  const readiness = calcDailyReadinessV2({
    dateIso: input.todayIso,
    sleepCondition: todaySleep ? canonicalToSleepCondition(todaySleep.status) : null,
    workloadV2: input.workload,
    workouts: input.workouts,
    todaySession: input.todaySession,
    profile: input.profile,
    now: input.now,
  });

  return {
    todaySleep,
    sleepDebt,
    readiness,
  };
}

/** Bangun snapshot lapisan `planner` (memakai ulang `core`, `analytics`, & `recovery` tanpa hitung ulang). */
export function buildPlannerSnapshot(input: {
  profile: UserProfile;
  workouts: readonly Workout[];
  scheduleState: ScheduleState;
  planMode: PlanMode;
  todayIso: IsoDate;
  now: number;
  core: CoreSnapshot;
  analytics: AnalyticsSnapshot;
  todaySleep: SleepEntry | null;
  scheduleItems?: readonly PlanSession[];
  todaySession?: PlanSession | null;
}): PlannerSnapshot {
  const workoutList = [...input.workouts];
  const scheduleItems =
    input.scheduleItems ??
    resolveScheduleItems(
      input.profile,
      workoutList,
      input.scheduleState,
      input.todayIso,
      input.now,
    );
  const todaySession =
    input.todaySession !== undefined
      ? input.todaySession
      : scheduleItems.find((s) => s.date === input.todayIso && s.kind !== 'rest') ??
        scheduleItems.find((s) => s.date === input.todayIso) ??
        null;

  const planSelection = selectBestPlan(
    workoutList,
    { maxHr: input.core.hrBounds.maxHr },
    { now: input.now, projected5kSec: input.core.prediction5k.estimatedSec },
  );
  const resolvedCurriculum = resolvePlan(input.planMode, planSelection);

  const decision = evaluateAdaptation({
    acwrRatio: input.analytics.workload.ewmaAcwr,
    ewmaChronic: input.analytics.workload.ewmaChronic,
    lastEf: input.analytics.lastEf,
    avgEf14: input.analytics.avgEf14,
    lastDriftPct: input.analytics.lastDriftPct,
  });

  const lastEasy = [...workoutList]
    .filter((w) => w.date <= input.now && w.workoutType === 'easy' && w.avgHr != null)
    .sort((a, b) => b.date - a.date)[0];

  const sleepScore =
    input.todaySleep?.score != null && Number.isFinite(input.todaySleep.score)
      ? input.todaySleep.score
      : null;

  const readinessEvaluation = evaluateReadiness({
    acwrRatio: input.analytics.workload.ewmaAcwr,
    ewmaChronic: input.analytics.workload.ewmaChronic,
    sleepScore: sleepScore != null ? Math.max(1, Math.min(100, sleepScore)) : null,
    lastDriftPct: input.analytics.lastDriftPct,
    efGainPct: decision.efGainPct,
    lastEasyAvgHr: lastEasy?.avgHr ?? null,
    hrProfile: {
      maxHr: input.core.hrBounds.maxHr,
      restingHr: input.core.hrBounds.restingHr,
      hrMethod: input.core.hrBounds.hrMethod,
    },
  });

  // Referensi agar konstanta threshold tetap terikat saat konsumen mengevaluasi sleep rendah.
  void SLEEP_LOW_THRESHOLD;

  const beginnerInsights = computeBeginnerInsights(workoutList, input.profile, input.now);

  return {
    planSelection,
    resolvedCurriculum,
    scheduleItems,
    todaySession,
    adaptation: {
      decision,
      readinessEvaluation,
      lastSession: input.analytics.lastSession,
    },
    beginnerInsights,
  };
}

/**
 * Orchestrator tunggal engine LAJU:
 * menghitung `core`, `analytics` (`calcWorkloadMetricsV2` sekali), `recovery`, dan `planner`
 * (`predictRaceDistance` sekali untuk 5K dan sekali bila target != 5K).
 */
export function buildAppContext(input: AppEngineInput): AppEngineContext {
  const core = buildCoreSnapshot({
    profile: input.profile,
    workouts: input.workouts,
    mafAdjustment: input.mafAdjustment,
    now: input.now,
  });

  const analytics = buildAnalyticsSnapshot({
    profile: input.profile,
    workouts: input.workouts,
    now: input.now,
  });

  const scheduleItems = resolveScheduleItems(
    input.profile,
    [...input.workouts],
    input.scheduleState,
    input.todayIso,
    input.now,
  );
  const todaySession =
    scheduleItems.find((s) => s.date === input.todayIso && s.kind !== 'rest') ??
    scheduleItems.find((s) => s.date === input.todayIso) ??
    null;

  const recovery = buildRecoverySnapshot({
    profile: input.profile,
    workouts: input.workouts,
    sleepHistory: input.sleepHistory,
    workload: analytics.workload,
    todaySession,
    todayIso: input.todayIso,
    now: input.now,
  });

  const planner = buildPlannerSnapshot({
    profile: input.profile,
    workouts: input.workouts,
    scheduleState: input.scheduleState,
    planMode: input.planMode,
    todayIso: input.todayIso,
    now: input.now,
    core,
    analytics,
    todaySleep: recovery.todaySleep,
    scheduleItems,
    todaySession,
  });

  return {
    todayIso: input.todayIso,
    now: input.now,
    core,
    analytics,
    recovery,
    planner,
  };
}
