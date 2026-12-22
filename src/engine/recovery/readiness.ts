// Kalkulator Kesiapan Harian & Adaptasi Tidur (V2) — murni tanpa akses storage/DOM.
// Selaras ambang terpusat: ACWR_SWEET_SPOT_MIN = 0.8, ACWR_SWEET_SPOT_MAX = 1.3,
// CHRONIC_BASELINE_MIN_TRIMP = 30, dan tidur null -> 'unknown' (tidak diasumsikan 'cukup' / 84).
import type { IsoDate, PlanSession, SleepCondition, UserProfile, Workout } from '../types.ts';
import {
  ACWR_SWEET_SPOT_MAX,
  ACWR_SWEET_SPOT_MIN,
  CHRONIC_BASELINE_MIN_TRIMP,
} from '../thresholds.ts';
import { isoFromLocal } from '../dates.ts';
import { resolveMaxHr, tanakaMaxHr } from '../core/hrBounds.ts';
import { calcHrZonePresetRange, zoneRestingHr } from '../core/hrZones.ts';
import {
  clampV2,
  classifyHrZoneIndex,
  resolveHrBoundsV2,
  SLEEP_CONDITION_OPTIONS,
  type DailyReadinessV2,
  type WorkloadMetricsV2,
} from '../analytics/workloadTypes.ts';
import { calcWorkloadMetricsV2 } from '../analytics/workloadV2.ts';
import { sleepConditionToCanonical } from './sleepModel.ts';

export function isSessionQualityOrHard(
  session: Pick<PlanSession, 'kind' | 'zone' | 'name'> | null | undefined,
): boolean {
  if (!session || session.kind === 'rest') return false;
  return (
    session.kind === 'speed' ||
    session.zone === 'interval' ||
    session.zone === 'test' ||
    /tempo|interval|vo2|speed|fartlek|threshold|kualitas/i.test(session.name)
  );
}

/**
 * Kalkulator Kesiapan Harian & Adaptasi Tidur (V2):
 * Menggabungkan Kondisi Tidur (bila diisi) + EWMA ACWR + Jam sejak sesi berat terakhir.
 * - Jika `sleepCondition === null`, status tidur dilaporkan `'unknown'` dengan `sleepScore: null`
 *   (tidak diasumsikan `'cukup'` / skor 84).
 * - Ambang beban berlebih diselaraskan ke `ACWR_SWEET_SPOT_MAX` (1,30) dengan guard fondasi kronis
 *   `ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP` (30).
 */
export function calcDailyReadinessV2(input: {
  dateIso?: IsoDate;
  sleepCondition: SleepCondition | null;
  workloadV2?: WorkloadMetricsV2 | null;
  workouts: ReadonlyArray<Workout>;
  todaySession?: Pick<PlanSession, 'kind' | 'zone' | 'name' | 'status' | 'date'> | null;
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod' | 'sex'> | null;
  now?: number;
}): DailyReadinessV2 {
  const now = input.now ?? Date.now();
  const dateIso = input.dateIso ?? isoFromLocal(now);
  const workload =
    input.workloadV2 ?? calcWorkloadMetricsV2(input.workouts, input.profile, now);
  const hrBounds = resolveHrBoundsV2(input.profile, input.workouts);

  const sleepStatus = sleepConditionToCanonical(input.sleepCondition);
  const effectiveSleep: SleepCondition | 'unknown' =
    input.sleepCondition != null ? input.sleepCondition : 'unknown';
  const sleepOption =
    input.sleepCondition != null
      ? SLEEP_CONDITION_OPTIONS.find((o) => o.id === input.sleepCondition) ?? null
      : null;
  const sleepScore: number | null = sleepOption != null ? sleepOption.sleepScore : null;

  const ewmaAcwr = workload.ewmaAcwr;
  const hasMatureChronic = workload.ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP;
  let acwrScore = 82;
  if (ewmaAcwr != null) {
    if (!hasMatureChronic && ewmaAcwr > ACWR_SWEET_SPOT_MAX) acwrScore = 80;
    else if (ewmaAcwr >= ACWR_SWEET_SPOT_MIN && ewmaAcwr <= ACWR_SWEET_SPOT_MAX) acwrScore = 95;
    else if (ewmaAcwr > ACWR_SWEET_SPOT_MAX) {
      acwrScore = clampV2(
        Math.round(92 - (ewmaAcwr - (ACWR_SWEET_SPOT_MAX - 0.1)) * 115),
        20,
        68,
      );
    } else acwrScore = 78;
  }

  const hardSessions = input.workouts
    .filter((w) => {
      if (w.workoutType === 'walk' || !Number.isFinite(w.date) || w.date > now) return false;
      const isHardType =
        w.workoutType === 'interval' ||
        w.workoutType === 'tempo' ||
        w.workoutType === 'race' ||
        w.workoutType === 'long_run';
      const isHardRpe = w.rpe != null && w.rpe >= 7;
      const isHardHr =
        w.avgHr != null &&
        classifyHrZoneIndex(w.avgHr, hrBounds.restingHr, hrBounds.maxHr, hrBounds.hrMethod) >= 3;
      return isHardType || isHardRpe || isHardHr || w.durationSec >= 55 * 60;
    })
    .sort((a, b) => b.date - a.date);

  const hoursSinceLastHard =
    hardSessions.length > 0
      ? Math.max(0, Math.round((now - hardSessions[0].date) / 3_600_000))
      : null;

  let recoveryTimeScore = 95;
  if (hoursSinceLastHard != null) {
    if (hoursSinceLastHard < 24) recoveryTimeScore = 48;
    else if (hoursSinceLastHard < 48) recoveryTimeScore = 76;
    else recoveryTimeScore = 95;
  }

  // Bila tidur belum diisi (`sleepScore === null`), normalisasi ulang bobot ke komponen terukur
  // (ACWR 0,35 + waktu pulih 0,20) tanpa mengasumsikan skor tidur optimistis 84.
  const rawScore =
    sleepScore != null
      ? sleepScore * 0.45 + acwrScore * 0.35 + recoveryTimeScore * 0.2
      : (acwrScore * 0.35 + recoveryTimeScore * 0.2) / 0.55;
  let readinessScorePct = clampV2(Math.round(rawScore), 5, 100);
  if (input.sleepCondition === 'pendek') {
    readinessScorePct = Math.min(readinessScorePct, 58);
  }
  if (hasMatureChronic && ewmaAcwr != null && ewmaAcwr > ACWR_SWEET_SPOT_MAX) {
    readinessScorePct = Math.min(readinessScorePct, 62);
  }

  const todaySession = input.todaySession ?? null;
  const isTodayQuality =
    todaySession != null &&
    todaySession.status !== 'completed' &&
    isSessionQualityOrHard(todaySession);

  const downgradeReasons: string[] = [];
  if (input.sleepCondition === 'pendek') {
    downgradeReasons.push('Kondisi tidur pendek (< 5 jam)');
  }
  if (hasMatureChronic && ewmaAcwr != null && ewmaAcwr > ACWR_SWEET_SPOT_MAX) {
    downgradeReasons.push(
      `EWMA ACWR ${ewmaAcwr.toFixed(2).replace('.', ',')} (> ${ACWR_SWEET_SPOT_MAX.toFixed(2).replace('.', ',')}, beban berlebih)`,
    );
  }

  const shouldDowngrade = isTodayQuality && downgradeReasons.length > 0;
  const downgradeTitle = shouldDowngrade ? 'Saran Penyesuaian Intensitas Hari Ini' : null;
  const downgradeMessage = shouldDowngrade
    ? 'Turunkan intensitas hari ini ke Recovery / Easy Run Z1–Z2 (20–30 mnt) atau Istirahat'
    : null;

  let readinessLabel: DailyReadinessV2['readinessLabel'] = 'Prima';
  let readinessTone: DailyReadinessV2['readinessTone'] = 'good';
  if (readinessScorePct < 60 || shouldDowngrade) {
    readinessLabel = 'Perlu Ringankan';
    readinessTone = 'bad';
  } else if (todaySession?.kind === 'rest') {
    readinessLabel = 'Hari Istirahat';
    readinessTone = 'good';
  } else if (sleepScore == null || readinessScorePct < 78) {
    readinessLabel = 'Cukup Siap';
    readinessTone = 'warn';
  }

  return {
    dateIso,
    sleepCondition: input.sleepCondition,
    effectiveSleepCondition: effectiveSleep,
    sleepStatus,
    sleepScore,
    acwrScore,
    recoveryTimeScore,
    ewmaAcwr,
    hoursSinceLastHard,
    readinessScorePct,
    readinessLabel,
    readinessTone,
    shouldDowngrade,
    downgradeTitle,
    downgradeMessage,
    downgradeReasons,
    recommendedEasyMinutes: 25,
    recommendedEasyKm: 3.5,
  };
}

/** Helper rentang HR Z1–Z2 (untuk adaptasi downgrade jadwal). */
export function resolveRecoveryZ1Z2HrRange(
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'>,
  workouts: ReadonlyArray<Workout>,
): [number, number] | null {
  const maxHr = resolveMaxHr(profile, [...workouts]) ?? (profile.age > 0 ? tanakaMaxHr(profile.age) : null);
  const restHr = zoneRestingHr(profile);
  const z1 = calcHrZonePresetRange(1, maxHr, restHr);
  const z2 = calcHrZonePresetRange(2, maxHr, restHr);
  if (!z1 || !z2) return null;
  return [z1.min, z2.max];
}
