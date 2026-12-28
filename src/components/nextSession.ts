import type { AppEngineContext, PlanSession, UserProfile, Workout } from '../engine/index.ts';
import { currentVdot, defaultWeeklyKmFor, distanceToKm, velocityFor, ZONE_FRACTION } from '../engine/core/physiology.ts';
import { predictRaceDistance } from '../engine/core/racePrediction.ts';
import { fmtKm, fmtPace } from '../engine/format.ts';
import { nearestRow, paceSecPerKm } from '../engine/core/pace.ts';
import { hrRange, resolveMaxHr, zoneRestingHr } from '../engine/core/hrZones.ts';
import { calcWeeklyVolumeKm28, safeDivide } from '../engine/analytics/workloadBase.ts';
import {
  applyAcceptedSuggestions,
  buildAdaptiveSuggestions,
  evaluateAdaptation,
  gatherAdaptiveInput,
} from '../engine/planner/adaptiveEngine.ts';
import { resolveEstimatedZonePaces } from '../engine/planner/programBuilder.ts';
import { resolveSessionModalCategory } from '../engine/planner/sessionModalGuide.ts';
import {
  applyScheduleState, buildPlan, completedIds, dayNum, flattenPlan, formatDayMonth, isoFromLocal, isoFromRaceTs,
} from '../engine/planner/schedule.ts';
import { isTodaySessionDone } from '../engine/planner/scheduleAdherence.ts';
import { loadScheduleState } from '../storage/scheduleStore.ts';
import { loadK5 } from '../storage/k5Store.ts';
import { parseDuration } from '../parsers/manual.ts';
import { fmtHms, todayStr } from './format.ts';

export interface NextSession {
  session: PlanSession;
  /** "Hari ini", "Besok", atau tanggal singkat. */
  dayLabel: string;
  isToday: boolean;
  /** Pace target siap tampil (mis. "6:10–6:30"), atau null bila belum bisa dihitung. */
  paceText: string | null;
  /** Rentang detak jantung target (bpm), atau null bila detak jantung maksimal belum diisi. */
  hr: [number, number] | null;
  durationMin: number | null;
}

/**
 * Sesi terdekat yang belum selesai dari jadwal aktif pengguna
 * (`customSessions` / jadwal kalender dasar).
 * Mengembalikan null bila belum ada jadwal aktif atau semua sesi sudah selesai.
 */
export function nextSession(
  profile: UserProfile,
  workouts: Workout[],
  now: number,
  engineCtx?: AppEngineContext | null,
): NextSession | null {
  const todayIso = engineCtx?.todayIso ?? todayStr(now);
  const raceIso = profile.targetRaceDate ? isoFromRaceTs(profile.targetRaceDate) : null;
  const st = loadScheduleState();

  const hasCustom = Boolean(st.customSessions && st.customSessions.length > 0);
  if ((st.customOnly || st.clearedByUser) && !hasCustom) {
    return null;
  }
  if (!raceIso && !hasCustom) {
    return null;
  }

  const target = profile.targetDistance;
  const targetKm = distanceToKm(target, profile.customDistanceKm);
  const pred =
    engineCtx?.core.predictionTarget ??
    predictRaceDistance(workouts, target, {
      customDistanceKm: profile.customDistanceKm,
      weatherCondition: 'cool',
      now,
    });

  const startWeeklyKm = calcWeeklyVolumeKm28(workouts, now);
  const vd = currentVdot(workouts, now);
  const easyVel = vd != null ? velocityFor(vd, ZONE_FRACTION.easy) : 0;
  const easyVdot = easyVel > 0 ? safeDivide(60000, easyVel, 360) : 360;

  const saved = loadK5();
  const pred5kSec = pred.base5K.estimatedSec;
  const k5 = parseDuration(saved ?? (pred5kSec != null ? fmtHms(pred5kSec) : ''));
  const row = k5 != null ? nearestRow(k5) : null;
  const easyPace = paceSecPerKm('rec', row) ?? easyVdot;

  const maxHr = resolveMaxHr(profile, workouts);
  const hrProfile = { maxHr, restingHr: profile.restingHr, hrMethod: profile.hrMethod };
  const maxWeeklyKm = profile.weeklyTargetKm ?? defaultWeeklyKmFor(target, profile.customDistanceKm);
  const workoutDays = new Set(
    workouts.filter((w) => !w.isUnscheduled && w.workoutType !== 'walk').map((w) => isoFromLocal(w.date)),
  );
  const decision =
    engineCtx?.planner.adaptation.decision ??
    evaluateAdaptation(gatherAdaptiveInput(workouts, profile, now).input);

  const effectiveSleepScores = (() => {
    if (!engineCtx) return st.sleepScores;
    const base = { ...(st.sleepScores ?? {}) };
    if (engineCtx.recovery.todaySleep?.score != null) {
      base[todayIso] = engineCtx.recovery.todaySleep.score;
    } else if (!engineCtx.recovery.todaySleep) {
      delete base[todayIso];
    }
    return base;
  })();

  let s: PlanSession | undefined;
  let totalWeeks = 1;

  if (raceIso) {
    const base = buildPlan({
      raceIso,
      todayIso,
      days: st.days,
      raceName: `${target} · Hari Lomba / Uji PB`,
      startWeeklyKm,
      maxWeeklyKm,
      easyPaceSecPerKm: easyPace,
      curriculum: 'custom',
      maxHr,
    });
    const plan = applyScheduleState(base, st, raceIso);
    totalWeeks = Math.max(1, plan.totalWeeks);
    const flat = flattenPlan(plan);
    const done = completedIds(flat, workoutDays, st, todayIso);
    const todaySessions = flat.filter((x) => x.date === todayIso);
    const isDoneForNext = (x: PlanSession) =>
      x.date === todayIso ? isTodaySessionDone(x, st, workouts, todaySessions) : done.has(x.id);
    const suggestions = buildAdaptiveSuggestions({
      sessions: flat,
      decision,
      todayIso,
      done,
      sleepScores: effectiveSleepScores,
      hrProfile,
      decisions: st.adaptationDecisions,
    });
    const sessions = applyAcceptedSuggestions(flat, suggestions);
    s = sessions
      .filter(
        (x) =>
          !isDoneForNext(x) &&
          x.kind !== 'rest' &&
          x.status !== 'skipped_safe' &&
          x.status !== 'missed' &&
          dayNum(x.date) >= dayNum(todayIso),
      )
      .sort((a, b) => dayNum(a.date) - dayNum(b.date))[0];
  } else {
    const deletedSet = new Set(st.deletedIds ?? []);
    const standalone = [...(st.customSessions ?? [])]
      .filter((item) => !deletedSet.has(item.id))
      .map((item) => ({
        ...item,
        ...(st.sessionMeta?.[item.id] ?? {}),
        date: st.overrides[item.id] ?? item.date,
      }))
      .sort((a, b) => dayNum(a.date) - dayNum(b.date));
    const done = completedIds(standalone, workoutDays, st, todayIso);
    const todaySessions = standalone.filter((x) => x.date === todayIso);
    const isDoneForNext = (x: PlanSession) =>
      x.date === todayIso ? isTodaySessionDone(x, st, workouts, todaySessions) : done.has(x.id);
    const suggestions = buildAdaptiveSuggestions({
      sessions: standalone,
      decision,
      todayIso,
      done,
      sleepScores: effectiveSleepScores,
      hrProfile,
      decisions: st.adaptationDecisions,
    });
    const sessions = applyAcceptedSuggestions(standalone, suggestions);
    s = sessions.find(
      (x) =>
        !isDoneForNext(x) &&
        x.kind !== 'rest' &&
        x.status !== 'skipped_safe' &&
        x.status !== 'missed' &&
        dayNum(x.date) >= dayNum(todayIso),
    );
  }

  if (!s) return null;

  const targetPace = safeDivide(profile.targetTimeSec, targetKm, 360);
  const currentPace = pred.estimatedSec != null ? safeDivide(pred.estimatedSec, targetKm, 360) : null;

  return buildNextSessionView(s, profile, workouts, now, {
    easyPace,
    targetPace,
    currentPace,
    totalWeeks,
    maxHr,
  });
}

export function buildNextSessionView(
  s: PlanSession,
  profile: UserProfile,
  workouts: Workout[],
  now = Date.now(),
  computed?: {
    easyPace: number;
    targetPace: number;
    currentPace: number | null;
    totalWeeks: number;
    maxHr: number | null;
  },
): NextSession {
  const todayIso = todayStr(now);
  const target = profile.targetDistance;
  const targetKm = distanceToKm(target, profile.customDistanceKm);

  const vd = computed ? null : currentVdot(workouts, now);
  const easyVel = vd != null ? velocityFor(vd, ZONE_FRACTION.easy) : 0;
  const easyVdot = easyVel > 0 ? safeDivide(60000, easyVel, 360) : 360;
  const saved = computed ? null : loadK5();
  const pred = computed
    ? null
    : predictRaceDistance(workouts, target, {
        customDistanceKm: profile.customDistanceKm,
        weatherCondition: 'cool',
        now,
      });
  const pred5kSec = pred?.base5K.estimatedSec ?? null;
  const k5 = computed ? null : parseDuration(saved ?? (pred5kSec != null ? fmtHms(pred5kSec) : ''));
  const row = k5 != null ? nearestRow(k5) : null;

  const easyPace = computed?.easyPace ?? (paceSecPerKm('rec', row) ?? easyVdot);
  const maxHr = computed ? computed.maxHr : resolveMaxHr(profile, workouts);
  const targetPace = computed?.targetPace ?? safeDivide(profile.targetTimeSec, targetKm, 360);
  const currentPace = computed
    ? computed.currentPace
    : pred?.estimatedSec != null
      ? safeDivide(pred.estimatedSec, targetKm, 360)
      : null;
  const totalWeeks = computed?.totalWeeks ?? Math.max(1, s.weekNo);

  const isRest = s.kind === 'rest';
  const easy = s.kind === 'recovery' || s.kind === 'long';
  let paceText: string | null = null;
  if (!isRest) {
    if (s.pace) {
      paceText = s.pace[0] === s.pace[1] ? fmtKm(s.pace[0]) : `${fmtPace(s.pace[0])}–${fmtPace(s.pace[1])} /km`;
    } else if (s.kind === 'race') {
      paceText = fmtKm(targetPace);
    } else if (maxHr != null && maxHr > 0) {
      const restHr = zoneRestingHr(profile);
      const estMap = resolveEstimatedZonePaces(workouts, maxHr, restHr, now, false);
      const cat = resolveSessionModalCategory(s);
      const entry =
        cat === 'recovery'
          ? estMap.recovery
          : cat === 'long'
            ? estMap.long
            : cat === 'tempo'
              ? estMap.tempo
              : cat === 'vo2max'
                ? estMap.vo2
                : estMap.easy;
      if (entry) {
        paceText =
          entry.range[0] === entry.range[1]
            ? fmtKm(entry.range[0])
            : `${fmtPace(entry.range[0])}–${fmtPace(entry.range[1])} /km`;
      }
    }
  }

  const fallbackHr = s.zone ? hrRange(s.zone, maxHr) : hrRange(easy ? 'easy' : s.kind === 'race' ? 'race' : 'interval', maxHr);
  const effectiveHr = isRest ? null : (s.hr ?? fallbackHr);

  const diff = dayNum(s.date) - dayNum(todayIso);
  return {
    session: s,
    dayLabel: diff === 0 ? 'Hari ini' : diff === 1 ? 'Besok' : diff === -1 ? 'Kemarin' : formatDayMonth(s.date),
    isToday: diff === 0,
    paceText,
    hr: effectiveHr ? [effectiveHr[0], effectiveHr[1]] : null,
    durationMin: s.adjDurationMin ?? s.durationMin ?? null,
  };
}
