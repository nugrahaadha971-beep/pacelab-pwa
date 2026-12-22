// Utilitas murni: Laporan Hasil Program otomatis (Post-Program Report) & generator draf program lanjutan (rule-based, tanpa AI/server/Dexie).
import { riegelProject } from '../analytics/predictor.ts';
import type { Workout, WorkoutType } from '../analytics/types.ts';
import { efficiencyFactor } from '../analytics/workload.ts';
import { customProgramToPlanSessions } from '../plans/customProgramModel.ts';
import {
  DAY_LABEL_ID,
  type CustomDaySession,
  type CustomProgram,
  type CustomProgramGoalType,
  type CustomProgramLevel,
  type CustomProgramWeek,
} from '../plans/customProgramTypes.ts';
import {
  addDays,
  dayNum,
  getMondayIso,
  isoFromLocal,
  isValidIso,
  weekdayOf,
  type IsoDate,
} from '../plans/scheduleDates.ts';
import type { RaceCheckpoint } from '../plans/scheduleMutations.ts';
import type { PlanSession } from '../plans/scheduleTemplates.ts';

export type ProgramTargetStatus =
  | 'tercapai'
  | 'hampir'
  | 'belum_tercapai'
  | 'sedang_berjalan';

export type ProgramDraftBranch =
  | 'level_up'
  | 'repeat_sharpen'
  | 'foundation_z2';

export interface ProgramQualitySessionEntry {
  date: IsoDate;
  title: string;
  workoutType: WorkoutType;
  avgPaceSecPerKm: number;
  avgHr: number | null;
  rpe: number | null;
  distanceKm: number;
}

export interface AerobicPeriodStats {
  label: string;
  count: number;
  avgEf: number | null;
  avgHr: number | null;
  avgWalkShare: number | null;
}

export interface ProgramAerobicComparison {
  early: AerobicPeriodStats;
  late: AerobicPeriodStats;
  efDelta: number | null;
  hrDelta: number | null;
  walkShareDelta: number | null;
  walkShareHigh: boolean;
}

export interface ProgramCheckpointValidation {
  name: string;
  date: IsoDate;
  distanceKm: number;
  actualTimeSec: number;
  predictedRaceSec: number | null;
}

export interface ProgramRaceValidation {
  name: string;
  date: IsoDate;
  distanceKm: number;
  actualTimeSec: number;
  targetTimeSec: number | null;
  diffFromTargetSec: number | null;
  diffFromPredictionSec: number | null;
}

export interface ProgramReport {
  programId: string;
  programName: string;
  startDate: IsoDate;
  endDate: IsoDate;
  totalWeeks: number;
  goalType: CustomProgramGoalType;
  targetTimeSec: number | null;
  targetDistanceKm: number;
  isCompleted: boolean;
  targetStatus: ProgramTargetStatus;
  targetStatusLabel: string;
  targetDiffSec: number | null;
  adherence: {
    plannedSessions: number;
    completedSessions: number;
    adherencePct: number;
    plannedKm: number;
    actualKm: number;
    totalDurationMin: number;
  };
  qualitySessions: ProgramQualitySessionEntry[];
  aerobicComparison: ProgramAerobicComparison;
  validation: {
    checkpoint: ProgramCheckpointValidation | null;
    race: ProgramRaceValidation | null;
  };
  recommendation: string;
  recommendedBranch: ProgramDraftBranch;
  runDays: number[];
}

export interface BuildProgramReportOptions {
  todayIso?: IsoDate;
  scheduleCheckpoints?: readonly RaceCheckpoint[];
  scheduleSessions?: readonly PlanSession[];
  targetDistanceKm?: number;
}

const HIGH_WALK_SHARE_THRESHOLD = 0.25;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function mean(vals: readonly number[]): number | null {
  if (vals.length === 0) return null;
  const total = vals.reduce((acc, v) => acc + v, 0);
  const res = total / vals.length;
  return Number.isFinite(res) ? res : null;
}

function computeWalkShare(w: Workout): number | null {
  const moveSec = (w.runSec ?? 0) + (w.walkSec ?? 0);
  if (moveSec > 0 && w.walkSec != null && Number.isFinite(w.walkSec)) {
    return Math.max(0, Math.min(1, w.walkSec / moveSec));
  }
  if (w.walkSec != null && Number.isFinite(w.walkSec) && w.walkSec > 0 && w.durationSec > 0) {
    return Math.max(0, Math.min(1, w.walkSec / w.durationSec));
  }
  return null;
}

function inferTargetDistanceKm(program: CustomProgram, sessions: readonly PlanSession[], fallback?: number): number {
  const raceSession = sessions.find((s) => s.kind === 'race' && s.distanceKm != null && s.distanceKm > 0);
  if (raceSession?.distanceKm) return raceSession.distanceKm;
  if (program.goalType === '5k') return 5;
  if (program.goalType === '10k') return 10;
  if (fallback != null && Number.isFinite(fallback) && fallback > 0) return fallback;
  return 5;
}

function formatDurationSec(sec: number): string {
  const abs = Math.max(0, Math.round(Math.abs(sec)));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatPaceCompact(secPerKm: number): string {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return '—';
  const total = Math.round(secPerKm);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}/km`;
}

function formatSignedSec(diffSec: number): string {
  const rounded = Math.round(diffSec);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  return `${sign}${Math.abs(rounded)} dtk`;
}

function defaultTitleForWorkoutType(t: WorkoutType): string {
  switch (t) {
    case 'interval':
      return 'Sesi Interval';
    case 'tempo':
      return 'Sesi Tempo';
    case 'long_run':
      return 'Long Run';
    case 'race':
      return 'Race Day';
    case 'walk':
      return 'Jalan Santai';
    default:
      return 'Easy Run';
  }
}

function statusLabelFor(status: ProgramTargetStatus): string {
  switch (status) {
    case 'tercapai':
      return 'Tercapai';
    case 'hampir':
      return 'Hampir Tercapai';
    case 'belum_tercapai':
      return 'Belum Tercapai';
    default:
      return 'Sedang Berjalan';
  }
}

function resolvePlannedSessions(
  program: CustomProgram,
  scheduleSessions?: readonly PlanSession[],
): PlanSession[] {
  if (program.importedSessions && program.importedSessions.length > 0) {
    return program.importedSessions
      .filter((s) => s.kind !== 'rest')
      .sort((a, b) => dayNum(a.date) - dayNum(b.date));
  }
  if (scheduleSessions && scheduleSessions.length > 0) {
    const prefix = `cp-${program.id}-`;
    const matched = scheduleSessions.filter((s) => s.id.startsWith(prefix) && s.kind !== 'rest');
    if (matched.length > 0) {
      return matched.sort((a, b) => dayNum(a.date) - dayNum(b.date));
    }
  }
  return customProgramToPlanSessions(program)
    .filter((s) => s.kind !== 'rest')
    .sort((a, b) => dayNum(a.date) - dayNum(b.date));
}

function findMatchingWorkout(
  targetDate: IsoDate,
  candidates: readonly Workout[],
  usedIndices: Set<number>,
  toleranceDays: number,
  preferredTypes?: readonly WorkoutType[],
): { workout: Workout; index: number } | null {
  const targetNum = dayNum(targetDate);
  let bestIdx = -1;
  let bestScore = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    if (usedIndices.has(i)) continue;
    const w = candidates[i];
    if (w.workoutType === 'walk') continue;
    const wIso = isoFromLocal(w.date);
    const diff = Math.abs(dayNum(wIso) - targetNum);
    if (diff > toleranceDays) continue;

    const typePenalty =
      preferredTypes && preferredTypes.length > 0 && !preferredTypes.includes(w.workoutType) ? 0.4 : 0;
    const score = diff + typePenalty;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestIdx < 0) return null;
  return { workout: candidates[bestIdx], index: bestIdx };
}

function buildAerobicPeriodStats(label: string, list: readonly Workout[]): AerobicPeriodStats {
  const efs: number[] = [];
  const hrs: number[] = [];
  const walks: number[] = [];

  for (const w of list) {
    const ef = w.efficiencyFactor ?? efficiencyFactor(w);
    if (ef != null && Number.isFinite(ef) && ef > 0) efs.push(ef);
    if (w.avgHr != null && Number.isFinite(w.avgHr) && w.avgHr > 0) hrs.push(w.avgHr);
    const ws = computeWalkShare(w);
    if (ws != null) walks.push(ws);
  }

  const avgEfRaw = mean(efs);
  const avgHrRaw = mean(hrs);
  const avgWsRaw = mean(walks);

  return {
    label,
    count: list.length,
    avgEf: avgEfRaw != null ? round2(avgEfRaw) : null,
    avgHr: avgHrRaw != null ? Math.round(avgHrRaw) : null,
    avgWalkShare: avgWsRaw != null ? round2(avgWsRaw) : null,
  };
}

function determineRunDays(program: CustomProgram, plannedSessions: readonly PlanSession[]): number[] {
  const fromSessions = [...new Set(plannedSessions.map((s) => weekdayOf(s.date)))].sort((a, b) => a - b);
  if (fromSessions.length > 0) return fromSessions;
  const fromRest = [0, 1, 2, 3, 4, 5, 6].filter((d) => !program.restDays.includes(d));
  return fromRest.length > 0 ? fromRest : [2, 4, 6];
}

function buildRecommendation(
  branch: ProgramDraftBranch,
  adherencePct: number,
  targetStatus: ProgramTargetStatus,
  targetDiffSec: number | null,
  walkShareHigh: boolean,
  walkShareDelta: number | null,
): string {
  const walkNote =
    walkShareDelta != null && walkShareDelta <= -0.05
      ? ` Rasio jalan turun ${Math.round(Math.abs(walkShareDelta) * 100)}%, efisiensi aerobik membaik.`
      : walkShareHigh
        ? ' Rasio jalan di sesi Z2 masih tinggi, fokuskan konsistensi aerobik ringan.'
        : '';

  if (branch === 'level_up') {
    return `Target tercapai dengan kepatuhan kuat (${adherencePct}%). Siap naikkan target pada siklus berikutnya dengan struktur progresi serupa.${walkNote}`;
  }
  if (branch === 'repeat_sharpen') {
    const gapText = targetDiffSec != null && targetDiffSec > 0 ? `selisih ${Math.round(targetDiffSec)} dtk` : 'jarak tipis';
    return `Sangat dekat dengan target (${gapText}, kepatuhan ${adherencePct}%). Ulangi siklus 6–7 minggu dengan target sama dan sedikit pertajam sesi kualitas.${walkNote}`;
  }
  if (targetStatus === 'sedang_berjalan') {
    return `Program sedang berjalan (kepatuhan sementara ${adherencePct}%). Jaga ritme sesi easy Z2 dan tuntaskan sesi kunci sesuai jadwal.${walkNote}`;
  }
  if (adherencePct < 70) {
    return `Kepatuhan masih di bawah 70% (${adherencePct}%). Turunkan intensitas sementara ke blok pondasi Z2 (4–6 minggu) agar ritme latihan kembali konsisten.${walkNote}`;
  }
  if (walkShareHigh) {
    return `Basis aerobik Z2 belum stabil karena porsi jalan masih tinggi. Masuk ke blok pondasi Z2 (4–6 minggu) sebelum mengulang interval berat.`;
  }
  return `Target belum tercapai optimal (kepatuhan ${adherencePct}%). Gunakan blok pondasi Z2 singkat untuk membangun ulang efisiensi sebelum naik ke siklus lomba.`;
}

export function buildProgramReport(
  program: CustomProgram,
  runs: readonly Workout[],
  opts?: BuildProgramReportOptions,
): ProgramReport {
  const todayIso = opts?.todayIso ?? isoFromLocal(Date.now());
  const planned = resolvePlannedSessions(program, opts?.scheduleSessions);
  const startDate = program.startDate;
  const maxSessionDate = planned.length > 0 ? planned[planned.length - 1].date : null;
  const computedEndDate = addDays(getMondayIso(startDate), Math.max(1, program.totalWeeks) * 7 - 1);
  const endDate =
    program.endDate && isValidIso(program.endDate)
      ? program.endDate
      : maxSessionDate && dayNum(maxSessionDate) > dayNum(computedEndDate)
        ? maxSessionDate
        : maxSessionDate && dayNum(maxSessionDate) >= dayNum(startDate)
          ? maxSessionDate
          : computedEndDate;

  const targetDistanceKm = inferTargetDistanceKm(program, planned, opts?.targetDistanceKm);
  const targetTimeSec =
    program.targetTimeSec != null && Number.isFinite(program.targetTimeSec) && program.targetTimeSec > 0
      ? Math.round(program.targetTimeSec)
      : null;

  const startNum = dayNum(startDate);
  const endNum = dayNum(endDate);

  // Saring workout lari dalam rentang [startDate - 1, endDate + 1] untuk toleransi sesi kunci
  const extendedRuns = [...runs]
    .filter((w) => {
      if (w.workoutType === 'walk') return false;
      const wNum = dayNum(isoFromLocal(w.date));
      return wNum >= startNum - 1 && wNum <= endNum + 1;
    })
    .sort((a, b) => a.date - b.date);

  const runsInRange = extendedRuns.filter((w) => {
    const wNum = dayNum(isoFromLocal(w.date));
    return wNum >= startNum && wNum <= endNum;
  });

  // 1. Adherence & Volume
  const usedWorkoutIndices = new Set<number>();
  let completedSessions = 0;
  for (const session of planned) {
    const isKey = session.kind === 'race' || session.checkpointRole != null;
    const tolerance = isKey ? 1 : 1;
    const preferredTypes: WorkoutType[] | undefined =
      session.kind === 'race'
        ? ['race']
        : session.kind === 'speed'
          ? ['interval', 'tempo']
          : session.kind === 'long'
            ? ['long_run', 'easy']
            : ['easy', 'long_run'];
    const match = findMatchingWorkout(session.date, extendedRuns, usedWorkoutIndices, tolerance, preferredTypes);
    if (match) {
      usedWorkoutIndices.add(match.index);
      completedSessions++;
    }
  }

  const plannedSessions = planned.length;
  const adherencePct =
    plannedSessions > 0 ? Math.min(100, Math.round((completedSessions / plannedSessions) * 100)) : 0;
  const plannedKm = round1(
    planned.reduce((sum, s) => sum + (s.distanceKm != null && s.distanceKm > 0 ? s.distanceKm : 0), 0),
  );
  const actualKm = round1(
    runsInRange.reduce((sum, w) => sum + (Number.isFinite(w.distanceKm) && w.distanceKm > 0 ? w.distanceKm : 0), 0),
  );
  const totalDurationMin = Math.round(
    runsInRange.reduce((sum, w) => sum + (Number.isFinite(w.durationSec) && w.durationSec > 0 ? w.durationSec : 0), 0) / 60,
  );

  // 2. Progresi Sesi Kualitas (interval / tempo)
  const plannedByDate = new Map<IsoDate, PlanSession>();
  for (const s of planned) {
    if (!plannedByDate.has(s.date) || s.kind === 'speed' || s.kind === 'race') {
      plannedByDate.set(s.date, s);
    }
  }
  const qualitySessions: ProgramQualitySessionEntry[] = runsInRange
    .filter((w) => w.workoutType === 'interval' || w.workoutType === 'tempo')
    .map((w) => {
      const date = isoFromLocal(w.date);
      const matchedPlan =
        plannedByDate.get(date) ??
        plannedByDate.get(addDays(date, -1)) ??
        plannedByDate.get(addDays(date, 1));
      return {
        date,
        title: matchedPlan?.name || defaultTitleForWorkoutType(w.workoutType),
        workoutType: w.workoutType,
        avgPaceSecPerKm: w.avgPaceSecPerKm,
        avgHr: w.avgHr != null && w.avgHr > 0 ? Math.round(w.avgHr) : null,
        rpe: w.rpe != null && w.rpe > 0 ? w.rpe : null,
        distanceKm: round1(w.distanceKm),
      };
    });

  // 3. Efisiensi Aerobik (Awal Minggu 1–2 vs Akhir Minggu 5–6 / sebelum taper)
  const week0MondayNum = dayNum(getMondayIso(startDate));
  const easyLongRuns = runsInRange.filter((w) => w.workoutType === 'easy' || w.workoutType === 'long_run');
  const earlyStartWeek = 1;
  const earlyEndWeek = program.totalWeeks >= 4 ? 2 : 1;
  const lateEndWeek = program.totalWeeks >= 7 ? 6 : Math.max(earlyEndWeek + 1, program.totalWeeks - 1);
  const lateStartWeek = program.totalWeeks >= 6 ? Math.max(earlyEndWeek + 1, lateEndWeek - 1) : earlyEndWeek + 1;

  const earlyRuns = easyLongRuns.filter((w) => {
    const wk = Math.floor((dayNum(isoFromLocal(w.date)) - week0MondayNum) / 7) + 1;
    return wk >= earlyStartWeek && wk <= earlyEndWeek;
  });
  const lateRuns = easyLongRuns.filter((w) => {
    const wk = Math.floor((dayNum(isoFromLocal(w.date)) - week0MondayNum) / 7) + 1;
    return wk >= lateStartWeek && wk <= lateEndWeek;
  });

  const earlyLabel = earlyStartWeek === earlyEndWeek ? `Minggu ${earlyStartWeek}` : `Minggu ${earlyStartWeek}–${earlyEndWeek}`;
  const lateLabel = lateStartWeek === lateEndWeek ? `Minggu ${lateStartWeek}` : `Minggu ${lateStartWeek}–${lateEndWeek}`;
  const earlyStats = buildAerobicPeriodStats(earlyLabel, earlyRuns);
  const lateStats = buildAerobicPeriodStats(lateLabel, lateRuns);

  const efDelta =
    earlyStats.avgEf != null && lateStats.avgEf != null
      ? round2(lateStats.avgEf - earlyStats.avgEf)
      : null;
  const hrDelta =
    earlyStats.avgHr != null && lateStats.avgHr != null
      ? lateStats.avgHr - earlyStats.avgHr
      : null;
  const walkShareDelta =
    earlyStats.avgWalkShare != null && lateStats.avgWalkShare != null
      ? round2(lateStats.avgWalkShare - earlyStats.avgWalkShare)
      : null;

  const latestWalkShare = lateStats.avgWalkShare ?? earlyStats.avgWalkShare;
  const walkShareHigh = latestWalkShare != null && latestWalkShare >= HIGH_WALK_SHARE_THRESHOLD;

  // 4. Validasi Checkpoint -> Race Day
  const allCheckpoints: RaceCheckpoint[] = [
    ...(program.importedCheckpoints ?? []),
    ...(opts?.scheduleCheckpoints ?? []),
  ];
  const seenCpIds = new Set<string>();
  const uniqueCheckpoints = allCheckpoints.filter((cp) => {
    if (seenCpIds.has(cp.id)) return false;
    seenCpIds.add(cp.id);
    return true;
  });

  let checkpointValidation: ProgramCheckpointValidation | null = null;
  const cpSession = planned.find((s) => s.checkpointRole === 'checkpoint_tt' || s.checkpointRole === 'dress_rehearsal');
  const primaryCp = uniqueCheckpoints[0] ?? null;

  if (cpSession || primaryCp) {
    const cpDate = cpSession?.date ?? null;
    const cpWorkout =
      primaryCp?.workoutId != null
        ? runs.find((w) => String(w.id) === primaryCp.workoutId) ?? null
        : cpDate
          ? findMatchingWorkout(cpDate, extendedRuns, new Set(), 1)?.workout ?? null
          : null;
    const cpDist = cpWorkout?.distanceKm && cpWorkout.distanceKm > 0
      ? cpWorkout.distanceKm
      : (primaryCp?.distanceKm ?? cpSession?.distanceKm ?? 0);
    const cpTime =
      primaryCp?.actualTimeSec && primaryCp.actualTimeSec > 0
        ? primaryCp.actualTimeSec
        : cpWorkout?.durationSec && cpWorkout.durationSec > 0
          ? Math.round(cpWorkout.durationSec)
          : null;

    if (cpDist > 0 && cpTime != null && cpTime > 0) {
      const predicted = riegelProject(cpTime, cpDist, targetDistanceKm);
      checkpointValidation = {
        name: cpSession?.name ?? `Checkpoint ${round1(cpDist)}K`,
        date: cpWorkout ? isoFromLocal(cpWorkout.date) : (cpDate ?? startDate),
        distanceKm: round1(cpDist),
        actualTimeSec: cpTime,
        predictedRaceSec: predicted > 0 ? Math.round(predicted) : null,
      };
    }
  }

  let raceValidation: ProgramRaceValidation | null = null;
  const racePlan = planned.find((s) => s.kind === 'race') ?? null;
  let raceWorkout: Workout | null = null;
  if (racePlan) {
    raceWorkout = findMatchingWorkout(racePlan.date, extendedRuns, new Set(), 1, ['race'])?.workout ?? null;
  }
  if (!raceWorkout) {
    raceWorkout = runsInRange.find((w) => w.workoutType === 'race') ?? null;
  }

  if (raceWorkout && raceWorkout.durationSec > 0) {
    const actualTimeSec = Math.round(raceWorkout.durationSec);
    const diffFromTargetSec = targetTimeSec != null ? actualTimeSec - targetTimeSec : null;
    const diffFromPredictionSec =
      checkpointValidation?.predictedRaceSec != null
        ? actualTimeSec - checkpointValidation.predictedRaceSec
        : null;
    raceValidation = {
      name: racePlan?.name ?? 'Race Day',
      date: isoFromLocal(raceWorkout.date),
      distanceKm: round1(raceWorkout.distanceKm),
      actualTimeSec,
      targetTimeSec,
      diffFromTargetSec,
      diffFromPredictionSec,
    };
  }

  const isCompleted = dayNum(todayIso) > endNum || raceValidation != null;
  let targetStatus: ProgramTargetStatus = 'sedang_berjalan';
  const targetDiffSec = raceValidation?.diffFromTargetSec ?? null;

  if (raceValidation != null) {
    if (targetTimeSec != null) {
      if (raceValidation.actualTimeSec <= targetTimeSec) targetStatus = 'tercapai';
      else if (raceValidation.actualTimeSec - targetTimeSec <= 60) targetStatus = 'hampir';
      else targetStatus = 'belum_tercapai';
    } else {
      targetStatus = 'tercapai';
    }
  } else if (isCompleted) {
    targetStatus = 'belum_tercapai';
  }

  // 5. Rekomendasi Rule-Based
  let recommendedBranch: ProgramDraftBranch;
  if (targetStatus === 'tercapai' && adherencePct >= 80) {
    recommendedBranch = 'level_up';
  } else if (adherencePct < 70 || walkShareHigh) {
    recommendedBranch = 'foundation_z2';
  } else if (
    (targetStatus === 'hampir' || (targetDiffSec != null && targetDiffSec <= 60)) &&
    adherencePct >= 70
  ) {
    recommendedBranch = 'repeat_sharpen';
  } else {
    recommendedBranch = 'foundation_z2';
  }

  const recommendation = buildRecommendation(
    recommendedBranch,
    adherencePct,
    targetStatus,
    targetDiffSec,
    walkShareHigh,
    walkShareDelta,
  );

  const runDays = determineRunDays(program, planned);

  return {
    programId: program.id,
    programName: program.name,
    startDate,
    endDate,
    totalWeeks: program.totalWeeks,
    goalType: program.goalType,
    targetTimeSec,
    targetDistanceKm: round1(targetDistanceKm),
    isCompleted,
    targetStatus,
    targetStatusLabel: statusLabelFor(targetStatus),
    targetDiffSec,
    adherence: {
      plannedSessions,
      completedSessions,
      adherencePct,
      plannedKm,
      actualKm,
      totalDurationMin,
    },
    qualitySessions,
    aerobicComparison: {
      early: earlyStats,
      late: lateStats,
      efDelta,
      hrDelta,
      walkShareDelta,
      walkShareHigh,
    },
    validation: {
      checkpoint: checkpointValidation,
      race: raceValidation,
    },
    recommendation,
    recommendedBranch,
    runDays,
  };
}

function findNextStartDate(afterEndDate: IsoDate, runDays: readonly number[]): IsoDate {
  const nextMonday = addDays(getMondayIso(afterEndDate), 7);
  const preferred = runDays.includes(2) ? 2 : runDays[0] ?? 2;
  const offset = (preferred + 6) % 7;
  const candidate = addDays(nextMonday, offset);
  return dayNum(candidate) > dayNum(afterEndDate) ? candidate : addDays(candidate, 7);
}

function roundTo15Sec(sec: number): number {
  return Math.max(600, Math.round(sec / 15) * 15);
}

function nextLevel(level: CustomProgramLevel, bump: boolean): CustomProgramLevel {
  if (!bump) return level;
  if (level === 'beginner') return 'intermediate';
  if (level === 'intermediate') return 'advanced';
  return level === 'custom' ? 'intermediate' : level;
}

export function generateNextProgramDraft(
  report: ProgramReport,
  prevProgram: CustomProgram,
): CustomProgram {
  const branch = report.recommendedBranch;
  const runDays = report.runDays.length > 0 ? [...report.runDays].sort((a, b) => a - b) : [2, 4, 6];
  const restDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => !runDays.includes(d));
  const startDate = findNextStartDate(report.endDate, runDays);
  const week0Monday = getMondayIso(startDate);
  const raceDistKm = report.targetDistanceKm > 0 ? report.targetDistanceKm : 5;
  const goalType: CustomProgramGoalType =
    branch === 'foundation_z2'
      ? 'fitness'
      : prevProgram.goalType === 'custom' && raceDistKm === 5
        ? '5k'
        : prevProgram.goalType;

  let totalWeeks: number;
  let draftName: string;
  let draftTargetTimeSec: number | undefined;
  let level: CustomProgramLevel;

  if (branch === 'level_up') {
    totalWeeks = Math.max(6, Math.min(8, report.totalWeeks || 7));
    const baseTarget = report.validation.race?.actualTimeSec ?? report.targetTimeSec ?? 2400;
    draftTargetTimeSec = roundTo15Sec(baseTarget * 0.96);
    draftName = `${prevProgram.name} · Target ${formatDurationSec(draftTargetTimeSec)}`;
    level = nextLevel(prevProgram.level, true);
  } else if (branch === 'repeat_sharpen') {
    totalWeeks = Math.max(6, Math.min(7, report.totalWeeks || 7));
    draftTargetTimeSec = report.targetTimeSec ?? report.validation.race?.targetTimeSec ?? undefined;
    draftName = `${prevProgram.name} · Siklus Ulang`;
    level = prevProgram.level;
  } else {
    totalWeeks = Math.max(4, Math.min(6, 5));
    draftTargetTimeSec = undefined;
    draftName = `Blok Pondasi Z2 (${totalWeeks} Mgg)`;
    level = prevProgram.level === 'advanced' ? 'intermediate' : 'beginner';
  }

  const targetPace = draftTargetTimeSec ? Math.round(draftTargetTimeSec / raceDistKm) : 480;
  const easyPaceLow = Math.round(targetPace * 1.18);
  const easyPaceHigh = Math.round(targetPace * 1.3);

  const importedSessions: PlanSession[] = [];
  const importedCheckpoints: RaceCheckpoint[] = [];
  const weeks: CustomProgramWeek[] = [];
  const draftId = `draft-${Date.now().toString(36)}`;
  const qualitySlotIdx = runDays.length >= 2 ? 1 : 0;
  const longSlotIdx = runDays.length - 1;
  const checkpointWeek = branch === 'foundation_z2' ? null : Math.max(3, totalWeeks - 3);

  for (let w = 1; w <= totalWeeks; w++) {
    const isTaper = branch !== 'foundation_z2' && w === totalWeeks;
    const isDeload = w === Math.max(3, Math.floor(totalWeeks / 2) + 1) && totalWeeks >= 6;
    const weekMonday = addDays(week0Monday, (w - 1) * 7);
    const days: CustomDaySession[] = [];

    for (const dow of [1, 2, 3, 4, 5, 6, 0] as const) {
      if (!runDays.includes(dow)) {
        days.push({
          dayOfWeek: dow,
          dayLabel: DAY_LABEL_ID[dow],
          sessionType: 'rest',
          title: 'Libur Lari (Rest Total)',
          durationMin: null,
          distanceKm: null,
          targetHrMin: null,
          targetHrMax: null,
          targetPaceMinSecPerKm: null,
          targetPaceMaxSecPerKm: null,
        });
        continue;
      }

      const slotIdx = runDays.indexOf(dow);
      const offset = (dow + 6) % 7;
      const date = addDays(weekMonday, offset);
      const isRaceDay = branch !== 'foundation_z2' && w === totalWeeks && slotIdx === longSlotIdx;
      const isCheckpoint =
        checkpointWeek != null && w === checkpointWeek && slotIdx === qualitySlotIdx && !isRaceDay;
      const isQuality = slotIdx === qualitySlotIdx && !isRaceDay && !isCheckpoint;
      const isLong = slotIdx === longSlotIdx && !isRaceDay;

      let sessionType: CustomDaySession['sessionType'] = 'easy_z2';
      let title = 'Easy Z2 Aerobik';
      let durationMin = 35;
      let distanceKm = round1(Math.max(3.5, (durationMin * 60) / easyPaceHigh));
      let pace: [number, number] = [easyPaceLow, easyPaceHigh];
      let kind: PlanSession['kind'] = 'recovery';
      let zone: PlanSession['zone'] = 'easy';
      let checkpointRole: PlanSession['checkpointRole'] = undefined;
      let notes = 'Jaga napas santai dan detak jantung stabil di Z2.';

      if (isRaceDay) {
        sessionType = 'race';
        kind = 'race';
        zone = 'race';
        distanceKm = raceDistKm;
        durationMin = draftTargetTimeSec ? Math.round(draftTargetTimeSec / 60) : 40;
        title = `Lomba ${raceDistKm}K${draftTargetTimeSec ? ` (${formatDurationSec(draftTargetTimeSec)})` : ''}`;
        pace = [Math.max(210, targetPace - 5), targetPace + 5];
        notes = 'Pacing stabil sesuai rencana lomba.';
      } else if (isCheckpoint) {
        sessionType = 'tempo';
        kind = 'speed';
        zone = 'test';
        distanceKm = round1(Math.max(3, raceDistKm * 0.6));
        durationMin = Math.round((distanceKm * targetPace) / 60);
        title = `TT ${distanceKm}K Checkpoint`;
        pace = [Math.max(210, targetPace - 8), targetPace + 4];
        checkpointRole = 'checkpoint_tt';
        notes = 'Simulasi usaha merata untuk validasi Riegel menuju hari lomba.';
      } else if (isQuality) {
        if (branch === 'foundation_z2') {
          sessionType = 'easy_z2';
          kind = 'recovery';
          zone = 'easy';
          durationMin = w >= totalWeeks - 1 ? 40 : 35;
          distanceKm = round1(Math.max(3.5, (durationMin * 60) / easyPaceHigh));
          title = w >= totalWeeks - 1 ? 'Easy Z2 + 4 Strides Ringan' : 'Easy Z2 Konsistensi';
          notes = w >= totalWeeks - 1
            ? 'Lari santai Z2 diakhiri 4×20 dtk strides rileks.'
            : 'Fokus membangun dasar aerobik tanpa beban interval berat.';
        } else if (branch === 'repeat_sharpen') {
          const isNorwegian = w % 2 === 1 && !isTaper;
          sessionType = isNorwegian ? 'quality_8020' : 'tempo';
          kind = 'speed';
          zone = 'interval';
          durationMin = isTaper ? 30 : isDeload ? 38 : 48;
          distanceKm = round1(isTaper ? 4 : isDeload ? 5.5 : 7);
          title = isTaper
            ? 'Taper Sharpening 3×3 mnt'
            : isNorwegian
              ? 'Norwegian 4×4 mnt (Z4)'
              : 'Tempo Threshold Terkontrol';
          pace = [Math.max(210, targetPace - 10), targetPace + 5];
          notes = isNorwegian
            ? 'Pemanasan 10 mnt, 4×4 mnt usaha kuat Z4 (pulih 3 mnt Z1–Z2), pendinginan 10 mnt.'
            : 'Pemanasan 10 mnt, tempo stabil dekat pace lomba, pendinginan 10 mnt.';
        } else {
          const isInterval = w % 2 === 1 && !isTaper;
          sessionType = isInterval ? 'quality_8020' : 'tempo';
          kind = 'speed';
          zone = 'interval';
          durationMin = isTaper ? 32 : isDeload ? 40 : 48;
          distanceKm = round1(isTaper ? 4.2 : isDeload ? 5.5 : 6.8 + w * 0.2);
          title = isTaper
            ? 'Taper Race Pace 3×1K'
            : isInterval
              ? 'Norwegian 4×4 mnt (Progresi)'
              : 'Tempo Progresif Z3–Z4';
          pace = [Math.max(210, targetPace - 12), targetPace + 4];
          notes = 'Target ditingkatkan bertahap; jaga form dan pemulihan antar blok.';
        }
      } else if (isLong) {
        sessionType = 'long_run';
        kind = 'long';
        zone = 'easy';
        durationMin = branch === 'foundation_z2'
          ? 45 + w * 4
          : isTaper
            ? 35
            : isDeload
              ? 48
              : 52 + w * 4;
        distanceKm = round1(Math.max(5, (durationMin * 60) / ((easyPaceLow + easyPaceHigh) / 2)));
        title = isTaper ? 'Long Run Ringan (Taper)' : 'Long Run Aerobik Z2';
        notes = 'Pertahankan ritme aerobik konsisten dan asupan hidrasi.';
      } else {
        durationMin = isTaper ? 25 : isDeload ? 30 : 35 + Math.min(10, w * 2);
        distanceKm = round1(Math.max(3, (durationMin * 60) / ((easyPaceLow + easyPaceHigh) / 2)));
        title = 'Easy Z2 Aerobik';
      }

      days.push({
        dayOfWeek: dow,
        dayLabel: DAY_LABEL_ID[dow],
        sessionType,
        title,
        durationMin,
        distanceKm,
        targetHrMin: null,
        targetHrMax: null,
        targetPaceMinSecPerKm: pace[0],
        targetPaceMaxSecPerKm: pace[1],
        notes,
        ...(checkpointRole ? { checkpointRole, checkpointContinuous: true } : {}),
      });

      const sessionId = `cp-${draftId}-w${w}-d${dow}-${date}`;
      importedSessions.push({
        id: sessionId,
        weekNo: w,
        phase: isRaceDay ? 'race' : isTaper ? 'taper' : w <= 2 ? 'base' : 'build',
        kind,
        name: title,
        steps: [notes],
        date,
        baseDate: date,
        distanceKm,
        durationMin,
        zone,
        hr: null,
        pace,
        note: notes,
        ...(checkpointRole ? { checkpointRole, checkpointContinuous: true } : {}),
      });

      if (checkpointRole) {
        importedCheckpoints.push({
          id: `cp-${draftId}-tt-w${w}`,
          sessionId,
          role: checkpointRole,
          continuous: true,
          distanceKm,
          targetPaceSecPerKm: targetPace,
          workoutId: null,
          actualTimeSec: null,
          predictedTargetSec: null,
        });
      }
    }

    weeks.push({
      weekNumber: w,
      theme: isTaper
        ? 'Taper & Race'
        : isDeload
          ? 'Deload & Pemulihan'
          : branch === 'foundation_z2'
            ? `Pondasi Aerobik ${w}`
            : `Progresi ${w}`,
      isDeload,
      days,
    });
  }

  importedSessions.sort((a, b) => dayNum(a.date) - dayNum(b.date));
  const endDate = importedSessions[importedSessions.length - 1]?.date ?? addDays(startDate, totalWeeks * 7 - 1);
  const raceSession = importedSessions.find((s) => s.kind === 'race');
  const targetRaceDate = raceSession ? Date.parse(`${raceSession.date}T00:00:00Z`) : undefined;

  return {
    id: draftId,
    name: draftName,
    level,
    goalType,
    totalWeeks,
    restDays,
    weeks,
    startDate,
    endDate,
    ...(draftTargetTimeSec != null ? { targetTimeSec: draftTargetTimeSec } : {}),
    ...(targetRaceDate != null ? { targetRaceDate } : {}),
    importedSessions,
    ...(importedCheckpoints.length > 0 ? { importedCheckpoints } : {}),
    status: 'active',
    generationLevel: (prevProgram.generationLevel ?? 1) + 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export function formatProgramReportText(report: ProgramReport): string {
  const lines: string[] = [
    `# Laporan Program: ${report.programName}`,
    `Periode: ${report.startDate} s.d. ${report.endDate} (${report.totalWeeks} minggu)`,
    `Status Target: ${report.targetStatusLabel}${report.targetDiffSec != null ? ` (${formatSignedSec(report.targetDiffSec)})` : ''}`,
    `Kepatuhan: ${report.adherence.adherencePct}% (${report.adherence.completedSessions}/${report.adherence.plannedSessions} sesi)`,
    `Volume Aktual: ${report.adherence.actualKm} km / ${report.adherence.plannedKm} km rencana (${report.adherence.totalDurationMin} mnt)`,
    '',
    '## Efisiensi Aerobik (Awal vs Akhir)',
    `- EF: ${report.aerobicComparison.early.avgEf ?? '—'} → ${report.aerobicComparison.late.avgEf ?? '—'}`,
    `- Avg HR Z2: ${report.aerobicComparison.early.avgHr ?? '—'} → ${report.aerobicComparison.late.avgHr ?? '—'} bpm`,
    `- WalkShare: ${report.aerobicComparison.early.avgWalkShare != null ? `${Math.round(report.aerobicComparison.early.avgWalkShare * 100)}%` : '—'} → ${report.aerobicComparison.late.avgWalkShare != null ? `${Math.round(report.aerobicComparison.late.avgWalkShare * 100)}%` : '—'}`,
  ];

  if (report.qualitySessions.length > 0) {
    lines.push('', '## Jejak Sesi Kualitas');
    for (const q of report.qualitySessions) {
      lines.push(
        `- ${q.date} · ${q.title} · ${formatPaceCompact(q.avgPaceSecPerKm)} · HR ${q.avgHr ?? '—'}${q.rpe != null ? ` · RPE ${q.rpe}` : ''}`,
      );
    }
  }

  if (report.validation.checkpoint || report.validation.race) {
    lines.push('', '## Validasi Checkpoint & Race Day');
    if (report.validation.checkpoint) {
      const cp = report.validation.checkpoint;
      lines.push(
        `- Checkpoint ${cp.name} (${cp.distanceKm} km): ${formatDurationSec(cp.actualTimeSec)}${cp.predictedRaceSec != null ? ` → Prediksi Riegel ${formatDurationSec(cp.predictedRaceSec)}` : ''}`,
      );
    }
    if (report.validation.race) {
      const rc = report.validation.race;
      lines.push(
        `- Aktual Race (${rc.distanceKm} km): ${formatDurationSec(rc.actualTimeSec)}${rc.targetTimeSec != null ? ` vs Target ${formatDurationSec(rc.targetTimeSec)} (${formatSignedSec(rc.actualTimeSec - rc.targetTimeSec)})` : ''}`,
      );
    }
  }

  lines.push('', '## Rekomendasi Selanjutnya', report.recommendation);
  return lines.join('\n');
}
