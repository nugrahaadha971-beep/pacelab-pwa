// Hook & React Context memoisasi per lapisan engine (core, analytics, recovery, planner).
// Ditempatkan di luar src/engine/ agar src/engine/ bebas dari React.
import { createContext, useContext, useMemo } from 'react';
import {
  buildAnalyticsSnapshot,
  buildCoreSnapshot,
  buildPlannerSnapshot,
  buildRecoverySnapshot,
  type AppEngineContext,
  type CustomProgram,
  type IsoDate,
  type MafAdjustment,
  type PlanMode,
  type ScheduleState,
  type ShoeItem,
  type SleepEntry,
  type UserProfile,
  type Workout,
} from '../engine/index.ts';
import { resolveScheduleItems } from '../engine/planner/scheduleAdherence.ts';

export const AppEngineReactContext = createContext<AppEngineContext | null>(null);

/** Baca `AppEngineContext` yang disediakan `App.tsx` (null bila di luar provider). */
export function useAppEngine(): AppEngineContext | null {
  return useContext(AppEngineReactContext);
}

export interface UseAppEngineContextParams {
  profile: UserProfile | null | undefined;
  workouts: readonly Workout[];
  scheduleState: ScheduleState;
  activeCustomProgram: CustomProgram | null;
  sleepHistory: readonly SleepEntry[];
  planMode: PlanMode;
  mafAdjustment: MafAdjustment;
  shoes: readonly ShoeItem[];
  todayIso: IsoDate;
}

/**
 * Hitung timestamp stabil dari `todayIso` + jumlah & tanggal workout terakhir
 * (menghindari pemanggilan `Date.now()` mentah saat render yang mematahkan memoisasi).
 */
function computeStableNowMs(todayIso: IsoDate, workouts: readonly Workout[]): number {
  const parts = todayIso.split('-').map(Number);
  const endOfTodayLocal =
    parts.length === 3 && parts.every((n) => Number.isFinite(n))
      ? new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999).getTime()
      : 0;
  let latestWorkoutTs = 0;
  for (const w of workouts) {
    if (Number.isFinite(w.date) && w.date <= endOfTodayLocal && w.date > latestWorkoutTs) {
      latestWorkoutTs = w.date;
    }
  }
  return Math.max(endOfTodayLocal, latestWorkoutTs);
}

export function useAppEngineContext(params: UseAppEngineContextParams): AppEngineContext | null {
  const {
    profile,
    workouts,
    scheduleState,
    activeCustomProgram,
    sleepHistory,
    planMode,
    mafAdjustment,
    shoes,
    todayIso,
  } = params;

  // Kunci stabil tanpa Date.now() mentah saat render.
  const stableNow = useMemo(
    () => computeStableNowMs(todayIso, workouts),
    [todayIso, workouts],
  );

  // Lapisan 1: Core (tidak bergantung pada tidur, jadwal, atau pilihan sepatu).
  const core = useMemo(() => {
    if (!profile) return null;
    return buildCoreSnapshot({
      profile,
      workouts,
      mafAdjustment,
      now: stableNow,
    });
  }, [profile, workouts, mafAdjustment, stableNow]);

  // Lapisan 2: Analytics (calcWorkloadMetricsV2 dihitung tepat SEKALI).
  const analytics = useMemo(() => {
    if (!profile) return null;
    return buildAnalyticsSnapshot({
      profile,
      workouts,
      now: stableNow,
    });
  }, [profile, workouts, stableNow]);

  // Jadwal aktif terhidrasi (dipakai bersama oleh recovery & planner).
  const scheduleSlice = useMemo(() => {
    if (!profile) return null;
    const scheduleItems = resolveScheduleItems(
      profile,
      [...workouts],
      scheduleState,
      todayIso,
      stableNow,
    );
    const todaySession =
      scheduleItems.find((s) => s.date === todayIso && s.kind !== 'rest') ??
      scheduleItems.find((s) => s.date === todayIso) ??
      null;
    return { scheduleItems, todaySession };
  }, [profile, workouts, scheduleState, todayIso, stableNow]);

  // Lapisan 3: Recovery (perubahan tidur tidak memicu hitung ulang core/analytics).
  const recovery = useMemo(() => {
    if (!profile || !analytics || !scheduleSlice) return null;
    return buildRecoverySnapshot({
      profile,
      workouts,
      sleepHistory,
      workload: analytics.workload,
      todaySession: scheduleSlice.todaySession,
      todayIso,
      now: stableNow,
    });
  }, [profile, workouts, sleepHistory, analytics, scheduleSlice, todayIso, stableNow]);

  // Lapisan 4: Planner (memakai ulang snapshot core, analytics, dan recovery).
  const planner = useMemo(() => {
    if (!profile || !core || !analytics || !recovery || !scheduleSlice) return null;
    return buildPlannerSnapshot({
      profile,
      workouts,
      scheduleState,
      planMode,
      todayIso,
      now: stableNow,
      core,
      analytics,
      todaySleep: recovery.todaySleep,
      scheduleItems: scheduleSlice.scheduleItems,
      todaySession: scheduleSlice.todaySession,
    });
  }, [
    profile,
    workouts,
    scheduleState,
    planMode,
    todayIso,
    stableNow,
    core,
    analytics,
    recovery,
    scheduleSlice,
  ]);

  // Referensi agar signature tetap menerima activeCustomProgram & shoes tanpa recompute lapisan lain.
  void activeCustomProgram;
  void shoes;

  return useMemo(() => {
    if (!core || !analytics || !recovery || !planner) return null;
    return {
      todayIso,
      now: stableNow,
      core,
      analytics,
      recovery,
      planner,
    };
  }, [todayIso, stableNow, core, analytics, recovery, planner]);
}
