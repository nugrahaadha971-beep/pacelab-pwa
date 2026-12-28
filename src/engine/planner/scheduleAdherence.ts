// Sinkronisasi status jadwal, kalkulasi progres & kepatuhan program penuh, peta minggu, tips eksekusi, dan penasihat sesi terlewat (100% lokal-first).
import type { UserProfile, Workout } from '../types.ts';
import { currentVdot, defaultWeeklyKmFor, velocityFor, ZONE_FRACTION } from '../core/physiology.ts';
import { calcWorkloadMetricsV2 } from '../analytics/workloadV2.ts';
import { calcWeeklyVolumeKm28, safeDivide } from '../analytics/workloadBase.ts';
import { hrRange, resolveMaxHr } from '../core/hrZones.ts';
import { fmtKm, fmtPace } from '../core/pace.ts';
import {
  addDays,
  applyScheduleState,
  buildCustomSessionRecord,
  buildPlan,
  dayNum,
  flattenPlan,
  fromDayNum,
  getMondayIso,
  isoFromLocal,
  isoFromRaceTs,
  isValidIso,
  weekdayOf,
} from './schedule.ts';
import type {
  IsoDate,
  Phase,
  PlanSession,
  ScheduleSessionMeta,
  ScheduleState,
  ScheduleStatus,
} from './schedule.ts';

export type { ScheduleSessionMeta, ScheduleStatus };

export interface WeekBreakdown {
  weekNumber: number;
  phaseLabel: string;
  startDate: IsoDate;
  endDate: IsoDate;
  completedCount: number;
  rescheduledCount: number;
  missedCount: number;
  skippedSafeCount: number;
  upcomingCount: number;
  totalCount: number;
  isCurrentWeek: boolean;
  sessions: PlanSession[];
}

export interface ScheduleAdherenceSummary {
  /** Jumlah sesi selesai + 0.5 * sesi digeser dalam program aktif. */
  completedTotal: number;
  completedCount: number;
  missedCount: number;
  rescheduledCount: number;
  skippedSafeCount: number;
  upcomingCount: number;
  /** Total seluruh sesi terjadwal di program aktif (Minggu 1 s.d. akhir). */
  totalProgramSessions: number;
  /** Sisa sesi yang belum selesai/terlewat dalam program aktif. */
  remainingSessionsCount: number;
  /** Progres penyelesaian seluruh program (0–100%). */
  overallProgressPct: number;
  /** Jumlah sesi jatuh tempo hingga hari ini (date <= todayIso, tidak termasuk skipped_safe). */
  dueSessionsCount: number;
  /** Kepatuhan sejauh ini (0–100%). Jika dueSessionsCount === 0 maka 100. */
  adherencePct: number;
  /** Posisi minggu berjalan & total minggu program aktif. */
  currentWeekNumber: number;
  totalWeeks: number;
  /** Rincian per minggu untuk Peta Minggu Rolling Horizontal. */
  weeksBreakdown: WeekBreakdown[];
}

export type MissedRuleCode =
  | 'RULE_HIGH_ACWR'
  | 'RULE_MULTI_MISSED'
  | 'RULE_QUALITY_SHIFTABLE'
  | 'RULE_QUALITY_CONGESTED'
  | 'RULE_EASY_MISSED';

export type MissedRecoveryActionType =
  | 'mark_safe'
  | 'shift_quality_today'
  | 'convert_to_easy'
  | 'convert_today_reentry';

export interface MissedScheduleAdvice {
  ruleCode: MissedRuleCode;
  actionType: MissedRecoveryActionType;
  actionLabel: string;
  title: string;
  diagnosis: string;
  recommendation: string;
  tone: 'good' | 'warn' | 'bad';
  acwrRatio: number | null;
  hoursToNextHeavy: number | null;
  missedSessionIds: string[];
  primaryMissedSession: PlanSession;
}

export interface SessionRuleItem {
  title: string;
  description: string;
}

export interface SessionTipsAndRules {
  pacingStrategy: string;
  standingWarmup: string[];
  breathingAndCadence: string;
  weatherCompensation: string;
  scheduleRules: SessionRuleItem[];
}

const QUALITY_NAME_RE = /tempo|interval|vo2|speed|fartlek|threshold|kualitas/i;

const PHASE_LABEL: Record<Phase, string> = {
  base: 'Base',
  build: 'Build',
  taper: 'Taper',
  race: 'Hari Lomba',
};

export function isQualitySession(s: Pick<PlanSession, 'kind' | 'zone' | 'name'>): boolean {
  return (
    s.kind === 'speed' ||
    s.zone === 'interval' ||
    s.zone === 'test' ||
    QUALITY_NAME_RE.test(s.name)
  );
}

export function isHeavySession(s: Pick<PlanSession, 'kind' | 'zone' | 'name'>): boolean {
  return isQualitySession(s) || s.kind === 'long' || s.kind === 'race';
}

function workoutMatchesSessionCategory(
  w: Pick<Workout, 'workoutType'>,
  session: Pick<PlanSession, 'kind' | 'zone' | 'name'>,
): boolean {
  if (w.workoutType === 'walk') return false;
  if (session.kind === 'race') return w.workoutType === 'race';
  if (isQualitySession(session)) {
    return w.workoutType === 'tempo' || w.workoutType === 'interval' || w.workoutType === 'race';
  }
  if (session.kind === 'long') {
    return w.workoutType === 'long_run' || w.workoutType === 'easy';
  }
  if (session.kind === 'recovery') {
    return w.workoutType === 'easy' || w.workoutType === 'long_run';
  }
  return true;
}

/**
 * Status selesai terpadu untuk sesi terjadwal (dipakai Beranda, nextSession, & sinkronisasi jadwal).
 * Prioritas: status completed / completedWorkoutId / done[id] / linkedScheduleId.
 * Fallback ke lari tanpa tautan di hari yang sama hanya bila:
 * - bukan jalan kaki & sesi bukan rest, dan
 * - hanya ada 1 sesi lari terjadwal pada tanggal tsb ATAU kategori workout cocok dengan sesi.
 */
export function isTodaySessionDone(
  session: Pick<PlanSession, 'id' | 'date' | 'kind' | 'zone' | 'name' | 'status' | 'completedWorkoutId'>,
  state: Pick<ScheduleState, 'done' | 'sessionMeta'>,
  workouts: readonly Workout[],
  sessionsOnSameDay: readonly Pick<PlanSession, 'id' | 'date' | 'kind'>[] = [session],
): boolean {
  if (session.kind === 'rest') return false;
  const meta = state.sessionMeta?.[session.id];
  if (meta?.manualUnchecked && !state.done?.[session.id]) {
    return false;
  }
  if (
    session.status === 'completed' ||
    Boolean(session.completedWorkoutId) ||
    meta?.status === 'completed' ||
    Boolean(meta?.completedWorkoutId) ||
    Boolean(state.done?.[session.id])
  ) {
    return true;
  }
  if (workouts.some((w) => !w.isUnscheduled && w.linkedScheduleId === session.id)) {
    return true;
  }
  const runSessionsOnDay = sessionsOnSameDay.filter(
    (s) => s.date === session.date && s.kind !== 'rest',
  );
  const singleRunSession = runSessionsOnDay.length <= 1;
  return workouts.some(
    (w) =>
      !w.isUnscheduled &&
      w.workoutType !== 'walk' &&
      !w.linkedScheduleId &&
      isoFromLocal(w.date) === session.date &&
      (singleRunSession || workoutMatchesSessionCategory(w, session)),
  );
}

function findMatchingWorkout(
  session: Pick<PlanSession, 'id' | 'date' | 'kind' | 'zone' | 'name'>,
  workouts: readonly Workout[],
  todayIso: IsoDate,
  sessionsOnSameDay: readonly Pick<PlanSession, 'id' | 'date' | 'kind'>[] = [session],
): Workout | undefined {
  const direct = workouts.find((w) => !w.isUnscheduled && w.linkedScheduleId === session.id);
  if (direct) return direct;
  if (dayNum(session.date) <= dayNum(todayIso)) {
    const runSessionsOnDay = sessionsOnSameDay.filter(
      (s) => s.date === session.date && s.kind !== 'rest',
    );
    const singleRunSession = runSessionsOnDay.length <= 1;
    return workouts.find(
      (w) =>
        !w.isUnscheduled &&
        w.workoutType !== 'walk' &&
        !w.linkedScheduleId &&
        isoFromLocal(w.date) === session.date &&
        (singleRunSession || workoutMatchesSessionCategory(w, session)),
    );
  }
  return undefined;
}

/**
 * Mengembalikan daftar sesi aktif (baik mode program kustom/standalone maupun kalender target lomba),
 * terurut kronologis dan sudah terhidrasi metadata status.
 */
export function resolveScheduleItems(
  profile: UserProfile,
  workouts: readonly Workout[],
  state: ScheduleState,
  todayIso: IsoDate,
  now = Date.now(),
): PlanSession[] {
  const raceIso = profile.targetRaceDate > 0 ? isoFromRaceTs(profile.targetRaceDate) : null;
  const deletedSet = new Set(state.deletedIds ?? []);
  const useStandalone = !raceIso || state.customOnly === true;

  let rawSessions: PlanSession[];
  if (useStandalone) {
    rawSessions = [...(state.customSessions ?? [])]
      .filter((item) => !deletedSet.has(item.id))
      .map((item) => ({ ...item, date: state.overrides[item.id] ?? item.date }))
      .sort((a, b) => dayNum(a.date) - dayNum(b.date));
  } else {
    const startWeeklyKm = calcWeeklyVolumeKm28(workouts, now);
    const vd = currentVdot(workouts as Workout[], now);
    const easyVel = vd != null ? velocityFor(vd, ZONE_FRACTION.easy) : 0;
    const easyPace = easyVel > 0 ? safeDivide(60000, easyVel, 360) : 360;
    const maxHr = resolveMaxHr(profile, workouts as Workout[]);
    const maxWeeklyKm =
      profile.weeklyTargetKm ?? defaultWeeklyKmFor(profile.targetDistance, profile.customDistanceKm);

    const basePlan = buildPlan({
      raceIso,
      todayIso,
      days: state.days,
      raceName: `${profile.targetDistance} · Hari Lomba`,
      startWeeklyKm,
      maxWeeklyKm,
      easyPaceSecPerKm: easyPace,
      curriculum: 'custom',
      maxHr,
    });
    const applied = applyScheduleState(basePlan, state, raceIso);
    rawSessions = flattenPlan(applied);
  }

  const sessionsByDate = new Map<IsoDate, PlanSession[]>();
  for (const item of rawSessions) {
    const list = sessionsByDate.get(item.date);
    if (list) list.push(item);
    else sessionsByDate.set(item.date, [item]);
  }

  return rawSessions.map((item) => {
    const meta = state.sessionMeta?.[item.id];
    const merged: PlanSession = meta ? { ...item, ...meta } : { ...item };
    if (merged.kind === 'rest') {
      return {
        ...merged,
        status: 'upcoming',
      };
    }
    const matched = findMatchingWorkout(
      merged,
      workouts,
      todayIso,
      sessionsByDate.get(merged.date) ?? [merged],
    );
    const hasDoneFlag = Boolean(state.done[merged.id]);
    const isManualUnchecked = Boolean(meta?.manualUnchecked) && !hasDoneFlag;

    if (!isManualUnchecked && (matched || hasDoneFlag)) {
      if (merged.status !== 'skipped_safe' || matched?.linkedScheduleId === merged.id || hasDoneFlag) {
        return {
          ...merged,
          status: 'completed',
          ...(matched?.id != null && !merged.completedWorkoutId
            ? { completedWorkoutId: String(matched.id) }
            : {}),
          ...(matched && !merged.completedAt ? { completedAt: matched.date } : {}),
        };
      }
    }

    return {
      ...merged,
      status: merged.status ?? 'upcoming',
    };
  });
}

/**
 * Menandai otomatis sesi dengan `date < todayIso` yang masih `'upcoming'`
 * (atau `'rescheduled'` yang sudah lewat) dan belum punya `completedWorkoutId` menjadi `'missed'`.
 */
export function syncMissedSchedules(
  items: readonly PlanSession[],
  todayIso: IsoDate,
  workouts: readonly Workout[] = [],
  doneMap: Readonly<Record<string, true>> = {},
  sessionMetaMap: Readonly<Record<string, ScheduleSessionMeta>> = {},
): PlanSession[] {
  const todayDn = dayNum(todayIso);
  return items.map((item) => {
    if (item.kind === 'rest') {
      return { ...item, status: 'upcoming' };
    }
    const itemDn = dayNum(item.date);
    const isDoneManual = Boolean(doneMap[item.id]);
    const isManualUnchecked = Boolean(sessionMetaMap?.[item.id]?.manualUnchecked) && !isDoneManual;
    const directWorkout = isManualUnchecked
      ? undefined
      : workouts.find((w) => !w.isUnscheduled && w.linkedScheduleId === item.id);
    const dayWorkout =
      !isManualUnchecked && itemDn <= todayDn
        ? workouts.find(
            (w) => !w.isUnscheduled && w.workoutType !== 'walk' && isoFromLocal(w.date) === item.date,
          )
        : undefined;

    if (
      !isManualUnchecked &&
      (item.status === 'completed' ||
        Boolean(item.completedWorkoutId) ||
        Boolean(directWorkout) ||
        isDoneManual ||
        (dayWorkout && item.status !== 'skipped_safe'))
    ) {
      const wid =
        item.completedWorkoutId ??
        (directWorkout?.id != null
          ? String(directWorkout.id)
          : dayWorkout?.id != null
            ? String(dayWorkout.id)
            : undefined);
      return {
        ...item,
        status: 'completed',
        ...(wid ? { completedWorkoutId: wid } : {}),
        ...(item.completedAt == null && (directWorkout || dayWorkout)
          ? { completedAt: (directWorkout ?? dayWorkout)!.date }
          : {}),
      };
    }

    if (item.status === 'skipped_safe') {
      return item;
    }

    if (itemDn < todayDn && (!item.status || item.status === 'upcoming' || item.status === 'rescheduled')) {
      return { ...item, status: 'missed' };
    }

    return { ...item, status: item.status ?? 'upcoming' };
  });
}

/**
 * Sinkronisasi `ScheduleState.sessionMeta` & `customSessions` bila ada perubahan status `'missed'` / `'completed'`.
 */
export function syncScheduleStateMissed(
  state: ScheduleState,
  items: readonly PlanSession[],
  workouts: readonly Workout[],
  todayIso: IsoDate,
): { state: ScheduleState; items: PlanSession[]; changed: boolean } {
  const synced = syncMissedSchedules(items, todayIso, workouts, state.done, state.sessionMeta);
  const nextMeta: Record<string, ScheduleSessionMeta> = { ...(state.sessionMeta ?? {}) };
  let changed = false;

  for (const s of synced) {
    const prev = state.sessionMeta?.[s.id];
    const isManualUnchecked = Boolean(prev?.manualUnchecked) && !state.done[s.id];
    const shouldPersistMissed = s.status === 'missed' && prev?.status !== 'missed';
    const shouldPersistLinkedCompleted =
      !isManualUnchecked &&
      s.status === 'completed' &&
      Boolean(s.completedWorkoutId) &&
      (prev?.status !== 'completed' || prev?.completedWorkoutId !== s.completedWorkoutId);

    if (shouldPersistMissed || shouldPersistLinkedCompleted) {
      nextMeta[s.id] = {
        ...(prev ?? {}),
        status: s.status,
        ...(s.completedWorkoutId ? { completedWorkoutId: s.completedWorkoutId } : {}),
        ...(s.completedAt ? { completedAt: s.completedAt } : {}),
        ...(s.rescheduledFromDate ? { rescheduledFromDate: s.rescheduledFromDate } : {}),
      };
      changed = true;
    }
  }

  let nextCustom = state.customSessions;
  if (changed && state.customSessions) {
    nextCustom = state.customSessions.map((cs) => {
      const m = nextMeta[cs.id];
      return m ? { ...cs, ...m } : cs;
    });
  }

  if (!changed) {
    return { state, items: synced, changed: false };
  }

  return {
    state: {
      ...state,
      ...(nextCustom ? { customSessions: nextCustom } : {}),
      ...(Object.keys(nextMeta).length > 0 ? { sessionMeta: nextMeta } : {}),
    },
    items: synced,
    changed: true,
  };
}

function resolveWeekPhaseLabel(sessions: readonly PlanSession[]): string {
  if (sessions.some((s) => s.kind === 'race' || s.phase === 'race')) return PHASE_LABEL.race;
  if (sessions.some((s) => s.phase === 'taper')) return PHASE_LABEL.taper;
  if (sessions.some((s) => s.phase === 'build')) return PHASE_LABEL.build;
  if (sessions.some((s) => s.phase === 'base')) return PHASE_LABEL.base;
  return 'Latihan';
}

/**
 * Menghitung progres program keseluruhan (Minggu 1 s.d. akhir), tingkat kepatuhan hingga hari ini,
 * serta pengelompokan mingguan (`weeksBreakdown`) untuk Peta Minggu Rolling Horizontal.
 */
export function calcScheduleAdherence(
  items: readonly PlanSession[],
  opts: {
    todayIso: IsoDate;
  },
): ScheduleAdherenceSummary {
  const todayDn = dayNum(opts.todayIso);
  const sorted = [...items]
    .filter((s) => s.kind !== 'rest')
    .sort((a, b) => dayNum(a.date) - dayNum(b.date));

  let completedCount = 0;
  let missedCount = 0;
  let rescheduledCount = 0;
  let skippedSafeCount = 0;
  let upcomingCount = 0;
  let dueSessionsCount = 0;

  const normalizedItems = sorted.map((s) => {
    const dn = dayNum(s.date);
    const status: ScheduleStatus = s.status ?? (dn < todayDn ? 'missed' : 'upcoming');
    return { ...s, status };
  });

  for (const s of normalizedItems) {
    const dn = dayNum(s.date);
    const status = s.status;

    if (status === 'completed') completedCount++;
    else if (status === 'missed') missedCount++;
    else if (status === 'rescheduled') rescheduledCount++;
    else if (status === 'skipped_safe') skippedSafeCount++;
    else upcomingCount++;

    if (dn <= todayDn && status !== 'skipped_safe') {
      dueSessionsCount++;
    }
  }

  const completedTotal = completedCount + rescheduledCount * 0.5;
  const totalProgramSessions = normalizedItems.length;
  const remainingSessionsCount = normalizedItems.filter(
    (s) => s.status === 'upcoming' || (s.status === 'rescheduled' && dayNum(s.date) >= todayDn),
  ).length;

  const overallProgressPct =
    totalProgramSessions === 0
      ? 0
      : Math.min(100, Math.round((completedTotal / Math.max(1, totalProgramSessions)) * 100));

  const adherencePct =
    dueSessionsCount === 0
      ? 100
      : Math.min(100, Math.round((completedTotal / dueSessionsCount) * 100));

  const weeksBreakdown: WeekBreakdown[] = [];
  if (normalizedItems.length > 0) {
    const firstMonday = getMondayIso(normalizedItems[0].date);
    const lastMonday = getMondayIso(normalizedItems[normalizedItems.length - 1].date);
    const weekSpanCount = Math.max(
      1,
      Math.min(52, Math.floor((dayNum(lastMonday) - dayNum(firstMonday)) / 7) + 1),
    );

    for (let i = 0; i < weekSpanCount; i++) {
      const startDate = addDays(firstMonday, i * 7);
      const endDate = addDays(startDate, 6);
      const startDn = dayNum(startDate);
      const endDn = dayNum(endDate);
      const weekSessions = normalizedItems.filter((s) => {
        const dn = dayNum(s.date);
        return dn >= startDn && dn <= endDn;
      });

      const wCompleted = weekSessions.filter((s) => s.status === 'completed').length;
      const wRescheduled = weekSessions.filter((s) => s.status === 'rescheduled').length;
      const wMissed = weekSessions.filter((s) => s.status === 'missed').length;
      const wSkipped = weekSessions.filter((s) => s.status === 'skipped_safe').length;
      const wUpcoming = weekSessions.filter((s) => s.status === 'upcoming').length;

      weeksBreakdown.push({
        weekNumber: i + 1,
        phaseLabel: resolveWeekPhaseLabel(weekSessions),
        startDate,
        endDate,
        completedCount: wCompleted,
        rescheduledCount: wRescheduled,
        missedCount: wMissed,
        skippedSafeCount: wSkipped,
        upcomingCount: wUpcoming,
        totalCount: weekSessions.length,
        isCurrentWeek: todayDn >= startDn && todayDn <= endDn,
        sessions: weekSessions,
      });
    }
  }

  const totalWeeks = weeksBreakdown.length;
  const currentIdx = weeksBreakdown.findIndex((w) => w.isCurrentWeek);
  const currentWeekNumber =
    currentIdx >= 0
      ? weeksBreakdown[currentIdx].weekNumber
      : totalWeeks === 0
        ? 0
        : todayDn < dayNum(weeksBreakdown[0].startDate)
          ? 1
          : totalWeeks;

  return {
    completedTotal,
    completedCount,
    missedCount,
    rescheduledCount,
    skippedSafeCount,
    upcomingCount,
    totalProgramSessions,
    remainingSessionsCount,
    overallProgressPct,
    dueSessionsCount,
    adherencePct,
    currentWeekNumber,
    totalWeeks,
    weeksBreakdown,
  };
}

/**
 * Mesin aturan penasihat sesi terlewat (100% lokal tanpa API eksternal).
 */
export function analyzeMissedSchedules(input: {
  scheduleItems: readonly PlanSession[];
  workouts: readonly Workout[];
  profile: UserProfile;
  acwrRatio?: number | null;
  targetRaceIso?: IsoDate | null;
  todayIso: IsoDate;
  now?: number;
}): MissedScheduleAdvice | null {
  const { scheduleItems, workouts, profile, todayIso } = input;
  const now = input.now ?? Date.now();
  const todayDn = dayNum(todayIso);
  const weekAgoDn = todayDn - 7;

  const missedIn7Days = scheduleItems
    .filter((s) => {
      const dn = dayNum(s.date);
      return dn >= weekAgoDn && dn < todayDn && s.status === 'missed';
    })
    .sort((a, b) => dayNum(b.date) - dayNum(a.date));

  if (missedIn7Days.length === 0) return null;

  const resolvedAcwrRatio =
    input.acwrRatio !== undefined
      ? input.acwrRatio
      : calcWorkloadMetricsV2(
          workouts,
          {
            age: profile.age,
            restingHr: profile.restingHr,
            maxHr: resolveMaxHr(profile, workouts as Workout[]) ?? profile.maxHr,
          },
          now,
        ).ewmaAcwr;

  const targetRaceIso =
    input.targetRaceIso !== undefined
      ? input.targetRaceIso
      : profile.targetRaceDate > 0
        ? isoFromRaceTs(profile.targetRaceDate)
        : null;

  let minHoursToHeavy: number | null = null;
  for (const s of scheduleItems) {
    if (s.status === 'completed' || s.status === 'skipped_safe' || s.status === 'missed') continue;
    const dn = dayNum(s.date);
    if (dn < todayDn) continue;
    if (!isHeavySession(s)) continue;
    const hours = (dn - todayDn) * 24;
    if (minHoursToHeavy == null || hours < minHoursToHeavy) minHoursToHeavy = hours;
  }
  if (targetRaceIso && isValidIso(targetRaceIso)) {
    const raceDn = dayNum(targetRaceIso);
    if (raceDn >= todayDn) {
      const raceHours = (raceDn - todayDn) * 24;
      if (minHoursToHeavy == null || raceHours < minHoursToHeavy) {
        minHoursToHeavy = raceHours;
      }
    }
  }

  const primary = missedIn7Days[0];
  const missedIds = missedIn7Days.map((s) => s.id);
  const acwrText = resolvedAcwrRatio != null ? resolvedAcwrRatio.toFixed(2) : null;

  if (resolvedAcwrRatio != null && resolvedAcwrRatio > 1.35) {
    return {
      ruleCode: 'RULE_HIGH_ACWR',
      actionType: 'mark_safe',
      actionLabel: 'Tandai Aman',
      title: 'Istirahat / Jalan Santai 20 Menit',
      diagnosis: `ACWR saat ini ${acwrText} (> 1,35), menandakan beban latihan 7 hari terakhir melonjak di atas zona aman.`,
      recommendation:
        'Sistem mengonfirmasi melewatkan sesi sudah tepat untuk menjaga pemulihan. Ambil istirahat penuh atau jalan santai 20 menit hari ini.',
      tone: 'bad',
      acwrRatio: resolvedAcwrRatio,
      hoursToNextHeavy: minHoursToHeavy,
      missedSessionIds: missedIds,
      primaryMissedSession: primary,
    };
  }

  if (missedIn7Days.length >= 2 || (resolvedAcwrRatio != null && resolvedAcwrRatio < 0.75)) {
    const reasonParts: string[] = [];
    if (missedIn7Days.length >= 2) reasonParts.push(`${missedIn7Days.length} sesi terlewat dalam 7 hari terakhir`);
    if (resolvedAcwrRatio != null && resolvedAcwrRatio < 0.75) reasonParts.push(`ACWR ${acwrText} (< 0,75)`);
    return {
      ruleCode: 'RULE_MULTI_MISSED',
      actionType: 'convert_today_reentry',
      actionLabel: 'Ubah Jadwal Hari Ini ke Re-entry',
      title: 'Sesi Re-entry 25–30 Menit (Z1–Z2)',
      diagnosis: `${reasonParts.join(' dan ')}; sensitivitas otot terhadap intensitas tinggi menurun sementara.`,
      recommendation:
        'Mulai kembali dengan sesi Re-entry santai 25–30 menit di Zona 1–2 sebelum kembali menyentuh latihan kecepatan (Z4–Z5).',
      tone: 'warn',
      acwrRatio: resolvedAcwrRatio,
      hoursToNextHeavy: minHoursToHeavy,
      missedSessionIds: missedIds,
      primaryMissedSession: primary,
    };
  }

  if (isQualitySession(primary)) {
    const has48hGap = minHoursToHeavy == null || minHoursToHeavy >= 48;
    const acwrOk = resolvedAcwrRatio == null || resolvedAcwrRatio <= 1.3;

    if (has48hGap && acwrOk) {
      const gapDesc =
        minHoursToHeavy != null ? `${minHoursToHeavy} jam lagi` : '≥ 48 jam lagi';
      return {
        ruleCode: 'RULE_QUALITY_SHIFTABLE',
        actionType: 'shift_quality_today',
        actionLabel: 'Geser Jadwal Otomatis',
        title: 'Geser Sesi Kualitas ke Hari Ini',
        diagnosis: `Sesi kualitas (${primary.name}) terlewat${acwrText ? `, ACWR saat ini ${acwrText}` : ''}, dan sesi berat berikutnya masih ${gapDesc}.`,
        recommendation:
          'Jendela pemulihan ≥ 48 jam masih aman. Geser sesi kualitas yang terlewat ke slot hari ini (sesi ringan hari ini digeser otomatis ke hari kosong berikutnya).',
        tone: 'warn',
        acwrRatio: resolvedAcwrRatio,
        hoursToNextHeavy: minHoursToHeavy,
        missedSessionIds: missedIds,
        primaryMissedSession: primary,
      };
    }

    return {
      ruleCode: 'RULE_QUALITY_CONGESTED',
      actionType: 'convert_to_easy',
      actionLabel: '1-Tap Konversi ke Easy',
      title: 'Ganti dengan Easy Run 30 Menit (Z2)',
      diagnosis:
        !acwrOk && acwrText
          ? `Sesi kualitas (${primary.name}) terlewat saat ACWR ${acwrText} mendekati batas atas.`
          : `Sesi kualitas (${primary.name}) terlewat, tetapi sesi berat berikutnya hanya berjarak ${minHoursToHeavy ?? 24} jam (< 48 jam).`,
      recommendation:
        'Menggeser sesi kualitas berisiko melanggar aturan Hard-Easy. Konversi menjadi Easy Run 30 menit (Z2) agar konsisten tanpa overtraining.',
      tone: 'warn',
      acwrRatio: resolvedAcwrRatio,
      hoursToNextHeavy: minHoursToHeavy,
      missedSessionIds: missedIds,
      primaryMissedSession: primary,
    };
  }

  return {
    ruleCode: 'RULE_EASY_MISSED',
    actionType: 'mark_safe',
    actionLabel: 'Tandai Aman',
    title: 'Lanjutkan Jadwal Normal',
    diagnosis: `Terlewat 1× ${primary.name}${acwrText ? ` dengan ACWR ${acwrText}` : ''}. Pengurangan volume ringan tidak menurunkan kebugaran aerobik.`,
    recommendation:
      'Lanjutkan jadwal berikutnya secara normal. Jangan menggandakan jarak sesi hari ini untuk mengejar ketertinggalan.',
    tone: 'good',
    acwrRatio: resolvedAcwrRatio,
    hoursToNextHeavy: minHoursToHeavy,
    missedSessionIds: missedIds,
    primaryMissedSession: primary,
  };
}

function findNextOpenSlot(
  todayIso: IsoDate,
  occupiedDates: Set<IsoDate>,
  preferredDays: readonly number[],
  raceIso: IsoDate | null,
): IsoDate {
  const startDn = dayNum(todayIso) + 1;
  const maxDn = raceIso && isValidIso(raceIso) ? Math.min(startDn + 14, dayNum(raceIso) - 1) : startDn + 14;

  for (let d = startDn; d <= maxDn; d++) {
    const iso = fromDayNum(d);
    if (preferredDays.includes(weekdayOf(iso)) && !occupiedDates.has(iso)) {
      return iso;
    }
  }
  for (let d = startDn; d <= maxDn; d++) {
    const iso = fromDayNum(d);
    if (!occupiedDates.has(iso)) {
      return iso;
    }
  }
  return addDays(todayIso, 1);
}

/**
 * Menerapkan aksi rekomendasi 1-ketuk ke `ScheduleState` secara immutable.
 */
export function applyMissedRecoveryAction(
  state: ScheduleState,
  advice: MissedScheduleAdvice,
  items: readonly PlanSession[],
  profile: UserProfile,
  workouts: readonly Workout[],
  todayIso: IsoDate,
): ScheduleState {
  const sessionMeta: Record<string, ScheduleSessionMeta> = { ...(state.sessionMeta ?? {}) };
  const overrides = { ...state.overrides };
  let customSessions = state.customSessions ? state.customSessions.map((s) => ({ ...s })) : undefined;
  const maxHr = resolveMaxHr(profile, workouts as Workout[]);
  const easyHr = hrRange('easy', maxHr);
  const raceIso = profile.targetRaceDate > 0 ? isoFromRaceTs(profile.targetRaceDate) : null;

  const markIdsSkippedSafe = (ids: string[]) => {
    for (const id of ids) {
      sessionMeta[id] = {
        ...(sessionMeta[id] ?? {}),
        status: 'skipped_safe',
      };
      if (customSessions) {
        customSessions = customSessions.map((s) =>
          s.id === id ? { ...s, status: 'skipped_safe' } : s,
        );
      }
    }
  };

  if (advice.actionType === 'mark_safe') {
    markIdsSkippedSafe(advice.missedSessionIds);
  } else if (advice.actionType === 'shift_quality_today') {
    const primary = advice.primaryMissedSession;
    const todayItem = items.find(
      (s) => s.date === todayIso && s.status !== 'completed' && s.id !== primary.id,
    );

    if (todayItem && !isHeavySession(todayItem)) {
      const occupied = new Set(items.map((s) => s.date));
      occupied.add(todayIso);
      const nextSlot = findNextOpenSlot(todayIso, occupied, state.days, raceIso);
      overrides[todayItem.id] = nextSlot;
      sessionMeta[todayItem.id] = {
        ...(sessionMeta[todayItem.id] ?? {}),
        status: 'rescheduled',
        rescheduledFromDate: todayItem.date,
      };
      if (customSessions) {
        customSessions = customSessions.map((s) =>
          s.id === todayItem.id
            ? { ...s, date: nextSlot, status: 'rescheduled', rescheduledFromDate: todayItem.date }
            : s,
        );
      }
    }

    overrides[primary.id] = todayIso;
    sessionMeta[primary.id] = {
      ...(sessionMeta[primary.id] ?? {}),
      status: 'rescheduled',
      rescheduledFromDate: primary.date,
    };
    if (customSessions) {
      const existsInCustom = customSessions.some((s) => s.id === primary.id);
      if (existsInCustom) {
        customSessions = customSessions.map((s) =>
          s.id === primary.id
            ? { ...s, date: todayIso, status: 'rescheduled', rescheduledFromDate: primary.date }
            : s,
        );
      }
    }
  } else if (advice.actionType === 'convert_to_easy') {
    markIdsSkippedSafe(advice.missedSessionIds);
    const hasTodaySession = items.some((s) => s.date === todayIso);
    if (!hasTodaySession) {
      const list = customSessions ?? [];
      const newId = `custom-easy-conv-${todayIso}-${Date.now().toString(36)}`;
      const record = buildCustomSessionRecord(
        {
          id: newId,
          date: todayIso,
          kind: 'recovery',
          name: 'Easy Run 30 Menit (Z2)',
          durationMin: 30,
          distanceKm: 4.5,
          hr: easyHr,
          steps: ['10 menit mulai santai', '15 menit zona aerobik nyaman (Z2)', '5 menit pendinginan'],
          note: `Pengganti aman sesi ${advice.primaryMissedSession.name} agar menjaga pola Hard-Easy.`,
        },
        newId,
      );
      const withStatus: PlanSession = {
        ...record,
        convertedFrom: advice.primaryMissedSession.kind,
        status: 'rescheduled',
        rescheduledFromDate: advice.primaryMissedSession.date,
      };
      sessionMeta[newId] = {
        status: 'rescheduled',
        rescheduledFromDate: advice.primaryMissedSession.date,
      };
      customSessions = [...list, withStatus].sort((a, b) => dayNum(a.date) - dayNum(b.date));
    }
  } else if (advice.actionType === 'convert_today_reentry') {
    markIdsSkippedSafe(advice.missedSessionIds);
    const todayActive = items.find(
      (s) => s.date === todayIso && s.status !== 'completed' && s.kind !== 'race',
    );
    const list = customSessions ?? [];
    const reentryId = todayActive?.id ?? `custom-reentry-${todayIso}-${Date.now().toString(36)}`;
    const record = buildCustomSessionRecord(
      {
        id: reentryId,
        date: todayIso,
        kind: 'recovery',
        name: 'Re-entry Easy Run 25–30 Menit',
        durationMin: 28,
        distanceKm: 4,
        hr: easyHr,
        steps: [
          '5 menit jalan cepat & pemanasan berdiri',
          '18–20 menit lari sangat santai di Zona 1–2',
          '5 menit pendinginan jalan santai',
        ],
        note: 'Sesi Re-entry setelah jeda latihan: utamakan napas rileks dan jangan memaksa kecepatan.',
      },
      reentryId,
    );
    const withStatus: PlanSession = {
      ...record,
      ...(todayActive ? { convertedFrom: todayActive.kind } : {}),
      status: 'rescheduled',
      rescheduledFromDate: advice.primaryMissedSession.date,
    };
    sessionMeta[reentryId] = {
      status: 'rescheduled',
      rescheduledFromDate: advice.primaryMissedSession.date,
    };
    const filtered = list.filter((s) => s.id !== reentryId);
    customSessions = [...filtered, withStatus].sort((a, b) => dayNum(a.date) - dayNum(b.date));
  }

  return {
    ...state,
    initialized: true,
    overrides,
    ...(customSessions ? { customSessions } : {}),
    sessionMeta,
  };
}

/**
 * Menandai satu item jadwal selesai dan menautkannya dengan ID workout tersimpan.
 */
export function completeScheduleSession(
  state: ScheduleState,
  session: Pick<PlanSession, 'id'>,
  workoutId: string,
  completedAt = Date.now(),
): ScheduleState {
  const done = { ...state.done, [session.id]: true as const };
  const { manualUnchecked: _mu, ...prevMeta } = state.sessionMeta?.[session.id] ?? {};
  const nextEntry: ScheduleSessionMeta = {
    ...prevMeta,
    status: 'completed',
    completedWorkoutId: workoutId,
    completedAt,
  };
  const sessionMeta: Record<string, ScheduleSessionMeta> = {
    ...(state.sessionMeta ?? {}),
    [session.id]: nextEntry,
  };
  const customSessions = state.customSessions?.map((s) =>
    s.id === session.id ? { ...s, ...nextEntry } : s,
  );

  return {
    ...state,
    initialized: true,
    done,
    sessionMeta,
    ...(customSessions ? { customSessions } : {}),
  };
}

/**
 * Menghasilkan panduan eksekusi dinamis (Tips & Tricks + 3 Aturan Jadwal) sesuai jenis sesi.
 * Pemanasan hanya menggunakan gerakan berdiri (tanpa gerakan berbaring/lantai).
 */
export function getSessionTipsAndRules(
  session: Pick<PlanSession, 'kind' | 'zone' | 'name' | 'pace' | 'hr'>,
  profile: UserProfile,
  workouts: readonly Workout[],
): SessionTipsAndRules {
  const paceHint = session.pace
    ? session.pace[0] === session.pace[1]
      ? fmtKm(session.pace[0])
      : `${fmtPace(session.pace[0])}–${fmtPace(session.pace[1])} /km`
    : null;

  let pacingStrategy: string;
  let standingWarmup: string[];
  let breathingAndCadence: string;

  if (session.kind === 'speed' || session.zone === 'interval' || session.zone === 'test') {
    pacingStrategy = paceHint
      ? `Repetisi pertama masuk terkontrol di batas lambat target (${paceHint}), jaga sisa tenaga untuk repetisi akhir agar tidak drop di paruh kedua.`
      : 'Jangan langsung tancap gas di awal repetisi. Masuk 10–15% lebih tenang pada interval pertama, lalu stabilkan di batas target pada repetisi berikutnya.';
    standingWarmup = [
      'Wall Tibialis Raises 2 × 15 repetisi (berdiri bersandar di dinding)',
      'Quick Ankle Bounces di tempat 2 × 20 detik untuk aktivasi elastisitas tendon',
      'Standing Leg Swings depan-belakang & samping 10× per kaki (berpegangan dinding)',
      'Jogging ringan 8–10 menit + 3 × 15 detik strides progresif sebelum interval utama',
    ];
    breathingAndCadence =
      'Gunakan pola napas 2:2 (2 langkah hirup, 2 langkah hembus) saat kerja cepat dan 3:4 saat pemulihan. Pertahankan kadens lincah di kisaran 170–178 spm.';
  } else if (session.kind === 'long') {
    pacingStrategy = paceHint
      ? `Mulai 10–15 detik/km lebih santai dari target (${paceHint}) pada 2 km pertama, lalu kunci ritme stabil di Zona aerobik hingga 75% jarak sebelum menjaga tenaga menuju finis.`
      : 'Gunakan strategi negative split halus: paruh awal terasa sangat ringan agar simpanan glikogen dan detak jantung tetap stabil hingga kilometer akhir.';
    standingWarmup = [
      'Wall Tibialis Raises 1 × 15 repetisi untuk mencegah pegal tulang kering',
      'Standing Calf Raises perlahan 2 × 12 repetisi dengan tumit penuh',
      'Standing Hip Circles & Leg Swings 10× per kaki untuk melonggarkan panggul',
      'Mulai 5 menit pertama sebagai jogging paling santai sebagai pemanasan berjalan',
    ];
    breathingAndCadence =
      'Jaga pola napas ritmis 3:3 atau 3:4 (tetap mampu mengucapkan 1 kalimat utuh). Target kadens ekonomis 164–170 spm dengan langkah pendek di bawah pinggul.';
  } else if (session.kind === 'race') {
    pacingStrategy = paceHint
      ? `Start konservatif 3–5 detik/km lebih tenang di 1 km pertama dari target (${paceHint}), stabil di tengah lomba, lalu percepat bertahap pada 20% jarak terakhir.`
      : 'Hindari terbawa arus sprint di garis start. Kunci ritme target pada setengah jarak awal, lalu habiskan sisa tenaga secara bertahap di 1–2 km terakhir.';
    standingWarmup = [
      'Wall Tibialis Raises 1 × 12 repetisi + Ankle Circles berdiri 10× tiap arah',
      'Quick Ankle Bounces ringan 2 × 15 detik di area start',
      'Standing Leg Swings 8× per kaki + 3 × 60 meter strides santai 10 menit sebelum start',
    ];
    breathingAndCadence =
      'Mulai dengan pola napas 3:3 di kilometer awal lalu turun ke 2:2 saat memasuki fase dorongan akhir. Jaga kadens stabil di 172–180 spm.';
  } else if (session.kind === 'rest') {
    pacingStrategy =
      'Tanpa beban lari (TRIMP = 0). Prioritaskan tidur ≥7 jam, hidrasi cukup (air/elektrolit), dan hanya sisipkan jalan santai 10–15 menit di Zona 1 bila tubuh terasa nyaman.';
    standingWarmup = [
      'Wall Tibialis Raises perlahan 2 × 12 repetisi (berdiri bersandar di dinding, ramah shin-splints)',
      'Peregangan betis (Standing Calf Stretch) 2 × 25 detik per kaki tanpa memantul',
      'Standing Hip Circles & Leg Swings ringan 8× per kaki untuk melonggarkan pinggul & pergelangan',
    ];
    breathingAndCadence =
      'Jika melakukan jalan santai opsional, jaga napas hidung rileks dan langkah pendek ringan tanpa menaikkan detak jantung ke Zona 2.';
  } else {
    const recentWalkOnly = workouts.filter((w) => w.workoutType === 'walk').length === workouts.length;
    pacingStrategy = recentWalkOnly
      ? 'Fokus membangun kebiasaan aerobik: mulai perlahan dan prioritaskan zona HR mudah daripada angka pace.'
      : paceHint
        ? `Pertahankan intensitas santai (${paceHint}) sepanjang sesi; sesi mudah berfungsi memulihkan jaringan otot dan memperkaya kapiler aerobik.`
        : 'Berlarilah dengan perasaan 3–4/10 (masih bisa mengobrol lancar). Bila tanjakan menaikkan detak jantung, pelankan langkah atau sisipkan jalan kaki.';
    standingWarmup = [
      'Wall Tibialis Raises 1 × 15 repetisi (berdiri tegak)',
      'Quick Ankle Bounces ringan 2 × 15 detik',
      'Standing Leg Swings depan-belakang 10× per kaki (tanpa gerakan berbaring)',
    ];
    breathingAndCadence =
      'Terapkan pola napas santai 3:4 atau 4:4 (hirup lewat hidung/mulut rileks). Bidik kadens ringan 162–168 spm tanpa melebarkan langkah ke depan.';
  }

  const maxHr = resolveMaxHr(profile, workouts as Workout[]) ?? profile.maxHr;
  const weatherCompensation = maxHr
    ? `Pada suhu panas atau lembap tropis, detak jantung wajar naik +5–8 bpm pada kecepatan yang sama (cardiac drift). Jika HR mendekati batas atas zona (maks ${maxHr} bpm), turunkan pace 10–20 detik/km agar beban tubuh tetap di zona target.`
    : 'Pada suhu panas atau lembap, detak jantung wajar naik +5–8 bpm untuk kecepatan yang sama. Prioritaskan rasa usaha (RPE) dan ritme napas dibanding memaksakan angka pace.';

  return {
    pacingStrategy,
    standingWarmup,
    breathingAndCadence,
    weatherCompensation,
    scheduleRules: [
      {
        title: 'Aturan 48 Jam',
        description:
          'Beri jeda minimal 48 jam antara dua sesi intensitas tinggi (Speed/Interval/Tempo atau Long Run berat) agar otot dan sistem saraf pulih.',
      },
      {
        title: 'Aturan Hard-Easy',
        description:
          'Setiap sesi kualitas atau jarak jauh wajib diikuti hari Easy Run (Z1–Z2) atau hari istirahat penuh keesokan harinya.',
      },
      {
        title: 'Aturan Anti-Balas Dendam',
        description:
          'Jika sebuah sesi terlewat, jangan menggabungkan jarak atau menambah kecepatan di sesi berikutnya untuk menebusnya.',
      },
    ],
  };
}
