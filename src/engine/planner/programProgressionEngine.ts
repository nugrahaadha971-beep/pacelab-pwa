// Mesin evaluasi progres & auto-progression antar-level (Deload -> Konsolidasi -> Naik Level 1 Variabel).
import {
  ACWR_SWEET_SPOT_MAX,
  COMPLIANCE_PASS_PCT,
  DELOAD_VOLUME_CUT_PCT,
  EASY_RATIO_RANGE,
  EF_DECLINE_PCT,
  EF_MAX_GRADE_ELEV_M_PER_KM,
  LEVEL_UP_PACE_SEC_RANGE,
  LEVEL_UP_VOLUME_PCT_RANGE,
} from '../thresholds.ts';
import type { UserProfile, Workout } from '../types.ts';
import {
  computeProgramCompliancePct,
  evaluateCycleProgression,
  type CycleDecisionStatus,
} from '../analytics/progressSummary.ts';
import { calcWorkloadMetricsV2 } from '../analytics/workloadV2.ts';
import { efficiencyFactor } from '../analytics/workloadBase.ts';
import {
  type CustomDaySession,
  type CustomProgram,
  type CustomProgramLevel,
  makeDefaultRestDay,
} from './customProgramModel.ts';
import {
  instantiatePreset8020,
  PRESET_8020_BY_LEVEL,
} from './templates/preset8020Templates.ts';
import { addDays, dayNum, isoFromLocal } from '../dates.ts';
import type { IsoDate } from '../dates.ts';
import type { PlanSession } from './templates/scheduleTemplates.ts';

export type LevelUpOption = 'volume' | 'pace' | 'tier_up';

export interface ScheduleWorkoutMatch {
  session: PlanSession;
  workout: Workout | null;
  status: 'done' | 'missed' | 'upcoming';
  matchedBy: 'workout' | 'manual' | 'none';
}

export interface ScheduleAdherenceMetrics {
  scheduledEvaluatedCount: number;
  doneCount: number;
  missedCount: number;
  upcomingCount: number;
  matchedByWorkoutCount: number;
  matchedByManualCount: number;
  adherencePct: number | null;
  actualLowPct: number | null;
  actualHighPct: number | null;
  inEasyRange: boolean;
  efFirstHalf: number | null;
  efSecondHalf: number | null;
  efDeltaPct: number | null;
  efComparableCount: number;
  efExcludedOutliers: number;
  matches: ScheduleWorkoutMatch[];
}

export interface ProgramProgressionEvaluation {
  status: CycleDecisionStatus;
  label: string;
  isCycleFinished: boolean;
  adherencePct: number | null;
  acwrRatio: number | null;
  efDeltaPct: number | null;
  efComparableCount: number;
  actualLowPct: number | null;
  actualHighPct: number | null;
  inEasyRange: boolean;
  canPromoteTier: boolean;
  nextTier: Exclude<CustomProgramLevel, 'custom'> | null;
  nextTierLabel: string | null;
  recommendedVolumePct: number;
  recommendedPaceDeltaSec: number;
  deloadVolumeCutPct: number;
  reasons: string[];
  recommendation: string;
}

const LOW_WORKOUT_TYPES = new Set<Workout['workoutType']>(['easy', 'long_run']);
const round1 = (n: number) => Math.round(n * 10) / 10;

function medianLower(vals: number[]): number | null {
  if (vals.length === 0) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

function elevPerKm(w: Workout): number | null {
  if (w.elevationGain == null || !Number.isFinite(w.elevationGain) || w.distanceKm <= 0) {
    return null;
  }
  return Math.max(0, w.elevationGain / w.distanceKm);
}

/**
 * Cocokkan riwayat aktivitas database (`fit`, `gpx`, `manual`/QuickLog) terhadap sesi jadwal aktif
 * untuk menghitung adherencePct, rasio 80:20 aktual, dan tren EF sesi easy/steady sebanding.
 */
export function matchWorkoutsToSchedule(
  sessions: ReadonlyArray<PlanSession>,
  workouts: ReadonlyArray<Workout>,
  doneMap: Readonly<Record<string, true>> = {},
  todayIso: IsoDate,
): ScheduleAdherenceMetrics {
  const nonRace = sessions
    .filter((s) => s.kind !== 'race')
    .sort((a, b) => dayNum(a.date) - dayNum(b.date));

  // Lari Bebas tidak boleh menyelesaikan sesi program.
  const runWorkouts = workouts.filter((w) => w.workoutType !== 'walk' && !w.isUnscheduled);
  const byDate = new Map<IsoDate, Workout[]>();
  for (const w of runWorkouts) {
    const iso = isoFromLocal(w.date);
    const list = byDate.get(iso) ?? [];
    list.push(w);
    byDate.set(iso, list);
  }

  const usedWorkouts = new Set<Workout>();
  const matchedWorkouts: Workout[] = [];
  const matches: ScheduleWorkoutMatch[] = [];
  let matchedByWorkoutCount = 0;
  let matchedByManualCount = 0;

  for (const s of nonRace) {
    const candidates = (byDate.get(s.date) ?? []).filter((w) => !usedWorkouts.has(w));
    const matchedW = candidates[0] ?? null;

    if (matchedW) {
      usedWorkouts.add(matchedW);
      matchedWorkouts.push(matchedW);
      matchedByWorkoutCount += 1;
      matches.push({ session: s, workout: matchedW, status: 'done', matchedBy: 'workout' });
      continue;
    }

    if (doneMap[s.id] === true) {
      matchedByManualCount += 1;
      matches.push({ session: s, workout: null, status: 'done', matchedBy: 'manual' });
      continue;
    }

    const isPast = dayNum(s.date) < dayNum(todayIso);
    matches.push({
      session: s,
      workout: null,
      status: isPast ? 'missed' : 'upcoming',
      matchedBy: 'none',
    });
  }

  const doneCount = matches.filter((m) => m.status === 'done').length;
  const missedCount = matches.filter((m) => m.status === 'missed').length;
  const upcomingCount = matches.filter((m) => m.status === 'upcoming').length;
  const scheduledEvaluatedCount = doneCount + missedCount;
  const adherencePct = computeProgramCompliancePct(matches.map((m) => ({ status: m.status })));

  // Hitung rasio 80:20 aktual dari workout yang cocok pada jadwal (atau seluruh workout dalam rentang tanggal jadwal)
  let poolWorkouts = matchedWorkouts;
  if (poolWorkouts.length === 0 && nonRace.length > 0) {
    const minDn = dayNum(nonRace[0].date);
    const maxDn = dayNum(nonRace[nonRace.length - 1].date);
    poolWorkouts = runWorkouts.filter((w) => {
      const dn = dayNum(isoFromLocal(w.date));
      return dn >= minDn && dn <= maxDn;
    });
  }

  let lowSec = 0;
  let highSec = 0;
  for (const w of poolWorkouts) {
    if (w.durationSec <= 0) continue;
    if (w.hrZonePct && w.hrZonePct.length === 5) {
      const lowShare = (w.hrZonePct[0] + w.hrZonePct[1]) / 100;
      const highShare = Math.max(0, 1 - lowShare);
      lowSec += w.durationSec * lowShare;
      highSec += w.durationSec * highShare;
    } else if (LOW_WORKOUT_TYPES.has(w.workoutType)) {
      lowSec += w.durationSec;
    } else {
      highSec += w.durationSec;
    }
  }
  const totalSec = lowSec + highSec;
  const actualLowPct = totalSec > 0 ? Math.round((lowSec / totalSec) * 100) : null;
  const actualHighPct = actualLowPct != null ? Math.max(0, 100 - actualLowPct) : null;
  const [minEasyPct, maxEasyPct] = EASY_RATIO_RANGE;
  const inEasyRange =
    actualLowPct != null && actualLowPct >= minEasyPct && actualLowPct <= maxEasyPct;

  // Hitung tren EF pada sesi easy/long_run sebanding (GAP-setara, eksklusi outlier > 15 m/km)
  const easySteady = poolWorkouts
    .filter((w) => LOW_WORKOUT_TYPES.has(w.workoutType))
    .map((w) => ({
      w,
      ef: w.efficiencyFactor ?? efficiencyFactor(w),
      elev: elevPerKm(w),
    }))
    .filter((item): item is { w: Workout; ef: number; elev: number | null } =>
      item.ef != null && Number.isFinite(item.ef) && item.ef > 0)
    .sort((a, b) => a.w.date - b.w.date);

  const elevBaseline = medianLower(
    easySteady.map((x) => x.elev).filter((v): v is number => v != null),
  );
  const comparable = easySteady.filter(
    (x) =>
      elevBaseline == null ||
      x.elev == null ||
      Math.abs(x.elev - elevBaseline) <= EF_MAX_GRADE_ELEV_M_PER_KM,
  );
  const efExcludedOutliers = easySteady.length - comparable.length;

  let efFirstHalf: number | null = null;
  let efSecondHalf: number | null = null;
  let efDeltaPct: number | null = null;

  if (comparable.length >= 2) {
    const mid = Math.floor(comparable.length / 2);
    const first = comparable.slice(0, mid);
    const second = comparable.slice(mid);
    efFirstHalf = first.reduce((s, x) => s + x.ef, 0) / first.length;
    efSecondHalf = second.reduce((s, x) => s + x.ef, 0) / second.length;
    if (efFirstHalf > 0) {
      efDeltaPct = round1(((efSecondHalf - efFirstHalf) / efFirstHalf) * 100);
    }
  }

  return {
    scheduledEvaluatedCount,
    doneCount,
    missedCount,
    upcomingCount,
    matchedByWorkoutCount,
    matchedByManualCount,
    adherencePct,
    actualLowPct,
    actualHighPct,
    inEasyRange,
    efFirstHalf,
    efSecondHalf,
    efDeltaPct,
    efComparableCount: comparable.length,
    efExcludedOutliers,
    matches,
  };
}

export function getNextTierLevel(
  level: CustomProgramLevel,
): Exclude<CustomProgramLevel, 'custom'> | null {
  if (level === 'beginner') return 'intermediate';
  if (level === 'intermediate') return 'advanced';
  return null;
}

export function evaluateProgramProgression(input: {
  program?: CustomProgram | null;
  sessions: ReadonlyArray<PlanSession>;
  workouts: Workout[];
  doneMap?: Readonly<Record<string, true>>;
  profile: UserProfile;
  todayIso: IsoDate;
  nowMs?: number;
  externalEfDeltaPct?: number | null;
  externalEfComparableCount?: number;
}): { adherence: ScheduleAdherenceMetrics; evaluation: ProgramProgressionEvaluation } {
  const nowMs = input.nowMs ?? Date.now();
  const adherence = matchWorkoutsToSchedule(
    input.sessions,
    input.workouts,
    input.doneMap ?? {},
    input.todayIso,
  );

  const workloadV2 = calcWorkloadMetricsV2(input.workouts, input.profile, nowMs);
  const efDeltaPct =
    adherence.efComparableCount >= 2
      ? adherence.efDeltaPct
      : (input.externalEfDeltaPct ?? null);
  const efComparableCount =
    adherence.efComparableCount >= 2
      ? adherence.efComparableCount
      : (input.externalEfComparableCount ?? adherence.efComparableCount);

  const cycle = evaluateCycleProgression({
    compliancePct: adherence.adherencePct,
    acwrRatio: workloadV2.ewmaAcwr,
    ewmaChronic: workloadV2.ewmaChronic,
    efDeltaPct,
    efComparableCount,
    preferredLevelUpVariable: 'volume',
  });

  const nonRace = input.sessions.filter((s) => s.kind !== 'race');
  const lastDate = nonRace.reduce<string>(
    (max, s) => (dayNum(s.date) > dayNum(max) ? s.date : max),
    input.program?.startDate ?? input.todayIso,
  );
  const isCycleFinished =
    input.program?.status === 'completed' ||
    (nonRace.length > 0 && (adherence.upcomingCount === 0 || dayNum(lastDate) < dayNum(input.todayIso)));

  const currentLevel: CustomProgramLevel = input.program?.level ?? 'beginner';
  const nextTier = getNextTierLevel(currentLevel);
  const nextTierLabel = nextTier ? PRESET_8020_BY_LEVEL[nextTier].shortLabel : null;

  const volPct = Math.round((LEVEL_UP_VOLUME_PCT_RANGE[0] + LEVEL_UP_VOLUME_PCT_RANGE[1]) / 2); // 9%
  const paceStep = -Math.round((LEVEL_UP_PACE_SEC_RANGE[0] + LEVEL_UP_PACE_SEC_RANGE[1]) / 2); // -8 s/km

  const reasons = [...cycle.reasons];
  if (adherence.actualLowPct != null) {
    reasons.push(
      `Rasio 80:20 aktual: ${adherence.actualLowPct}% santai / ${adherence.actualHighPct}% intensitas${
        adherence.inEasyRange ? ' (sesuai rentang 75–92%)' : ' (di luar rentang 75–92%)'
      }.`,
    );
  }

  let recommendation = cycle.recommendation;
  if (cycle.status === 'level_up') {
    recommendation =
      nextTierLabel
        ? `Syarat Naik Level terpenuhi (Kepatuhan ${adherence.adherencePct}% ≥ ${COMPLIANCE_PASS_PCT}%, ACWR aman ≤ ${ACWR_SWEET_SPOT_MAX.toFixed(2)}, EF tidak turun < ${EF_DECLINE_PCT}%). Pilih SATU variabel: naikkan volume +8–10%, percepat pace 5–10 dtk/km, atau naik ke ${nextTierLabel}.`
        : `Syarat Naik Level terpenuhi (Kepatuhan ${adherence.adherencePct}% ≥ ${COMPLIANCE_PASS_PCT}%, ACWR aman, EF stabil/naik). Pilih SATU variabel: naikkan volume +8–10% atau percepat pace 5–10 dtk/km.`;
  }

  return {
    adherence,
    evaluation: {
      status: cycle.status,
      label: cycle.label,
      isCycleFinished,
      adherencePct: adherence.adherencePct,
      acwrRatio: workloadV2.ewmaAcwr,
      efDeltaPct,
      efComparableCount,
      actualLowPct: adherence.actualLowPct,
      actualHighPct: adherence.actualHighPct,
      inEasyRange: adherence.inEasyRange,
      canPromoteTier: cycle.status === 'level_up' && nextTier != null,
      nextTier,
      nextTierLabel,
      recommendedVolumePct: volPct,
      recommendedPaceDeltaSec: paceStep,
      deloadVolumeCutPct: DELOAD_VOLUME_CUT_PCT,
      reasons,
      recommendation,
    },
  };
}

function scaleDayVolume(day: CustomDaySession, factor: number): CustomDaySession {
  if (day.sessionType === 'rest') return day;
  return {
    ...day,
    durationMin:
      day.durationMin != null ? Math.max(10, Math.round(day.durationMin * factor)) : null,
    distanceKm:
      day.distanceKm != null ? Math.max(0.5, round1(day.distanceKm * factor)) : null,
  };
}

function shiftDayPace(day: CustomDaySession, deltaSecPerKm: number): CustomDaySession {
  if (day.sessionType === 'rest') return day;
  return {
    ...day,
    targetPaceMinSecPerKm:
      day.targetPaceMinSecPerKm != null
        ? Math.max(180, Math.round(day.targetPaceMinSecPerKm + deltaSecPerKm))
        : null,
    targetPaceMaxSecPerKm:
      day.targetPaceMaxSecPerKm != null
        ? Math.max(195, Math.round(day.targetPaceMaxSecPerKm + deltaSecPerKm))
        : null,
  };
}

export interface ApplyProgressionResult {
  decision: 'accepted' | 'rejected';
  completedSource: CustomProgram;
  nextProgram: CustomProgram | null;
}

/**
 * Terapkan keputusan Terima / Tolak dari saran evaluasi siklus:
 * - Tolak: tandai program selesai tanpa membuat perubahan jadwal baru.
 * - Terima: bangun siklus berikutnya (`deload`, `consolidate`, atau `level_up` 1 variabel: volume / pace / tier_up).
 */
export function applyProgramProgressionDecision(
  program: CustomProgram,
  evaluation: ProgramProgressionEvaluation,
  options: {
    action: 'accept' | 'reject';
    levelUpMode?: LevelUpOption;
    nextStartDate: IsoDate;
  },
): ApplyProgressionResult {
  const now = Date.now();
  const completedSource: CustomProgram = {
    ...program,
    status: 'completed',
    updatedAt: now,
  };

  if (options.action === 'reject') {
    return {
      decision: 'rejected',
      completedSource,
      nextProgram: null,
    };
  }

  const nextId = `prog-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const nextGen = program.generationLevel + 1;

  if (evaluation.status === 'deload') {
    const cutFactor = 1 - evaluation.deloadVolumeCutPct / 100; // 0.85
    const nextProgram: CustomProgram = {
      ...structuredClone(program),
      id: nextId,
      name: `${program.name} · Deload`,
      startDate: options.nextStartDate,
      status: 'active',
      generationLevel: nextGen,
      createdAt: now,
      updatedAt: now,
      weeks: program.weeks.map((w) => ({
        ...w,
        isDeload: w.weekNumber === 1 || w.isDeload,
        days: w.days.map((d) =>
          program.restDays.includes(d.dayOfWeek)
            ? makeDefaultRestDay(d.dayOfWeek)
            : scaleDayVolume(d, cutFactor),
        ),
      })),
    };
    return { decision: 'accepted', completedSource, nextProgram };
  }

  if (evaluation.status === 'consolidate') {
    const nextProgram: CustomProgram = {
      ...structuredClone(program),
      id: nextId,
      name: program.name,
      startDate: options.nextStartDate,
      status: 'active',
      generationLevel: program.generationLevel,
      createdAt: now,
      updatedAt: now,
    };
    return { decision: 'accepted', completedSource, nextProgram };
  }

  // status === 'level_up' (ubah SATU variabel saja)
  const mode: LevelUpOption = options.levelUpMode ?? 'volume';
  if (mode === 'tier_up' && evaluation.nextTier) {
    const preset = PRESET_8020_BY_LEVEL[evaluation.nextTier];
    const nextProgram = instantiatePreset8020(preset, options.nextStartDate, {
      id: nextId,
      generationLevel: nextGen,
      restDays: program.restDays,
    });
    return { decision: 'accepted', completedSource, nextProgram };
  }

  if (mode === 'pace') {
    const paceDelta = evaluation.recommendedPaceDeltaSec; // -8 dtk/km
    const nextProgram: CustomProgram = {
      ...structuredClone(program),
      id: nextId,
      name: `${program.name} (Lv.${nextGen})`,
      startDate: options.nextStartDate,
      status: 'active',
      generationLevel: nextGen,
      createdAt: now,
      updatedAt: now,
      weeks: program.weeks.map((w) => ({
        ...w,
        days: w.days.map((d) =>
          program.restDays.includes(d.dayOfWeek)
            ? makeDefaultRestDay(d.dayOfWeek)
            : shiftDayPace(d, paceDelta),
        ),
      })),
    };
    return { decision: 'accepted', completedSource, nextProgram };
  }

  // mode === 'volume'
  const factor = 1 + evaluation.recommendedVolumePct / 100; // 1.09
  const nextProgram: CustomProgram = {
    ...structuredClone(program),
    id: nextId,
    name: `${program.name} (Lv.${nextGen})`,
    startDate: options.nextStartDate,
    status: 'active',
    generationLevel: nextGen,
    createdAt: now,
    updatedAt: now,
    weeks: program.weeks.map((w) => ({
      ...w,
      days: w.days.map((d) =>
        program.restDays.includes(d.dayOfWeek)
          ? makeDefaultRestDay(d.dayOfWeek)
          : scaleDayVolume(d, factor),
      ),
    })),
  };
  return { decision: 'accepted', completedSource, nextProgram };
}

export function suggestNextCycleStartDate(program: CustomProgram, todayIso: IsoDate): IsoDate {
  const afterWeeks = addDays(program.startDate, program.totalWeeks * 7);
  return dayNum(afterWeeks) >= dayNum(todayIso) ? afterWeeks : todayIso;
}
