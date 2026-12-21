// Kalkulator Kesiapan Harian & Adaptasi Tidur (V2).
import type { UserProfile, Workout } from './types.ts';
import { ACWR_SWEET_SPOT_MIN } from './thresholds.ts';
import { tanakaMaxHr } from './workload.ts';
import { calcHrZonePresetRange, resolveMaxHr, zoneRestingHr } from '../plans/hrZones.ts';
import { isoFromLocal } from '../plans/scheduleDates.ts';
import type { IsoDate, PlanSession } from '../plans/schedule.ts';
import {
  clampV2,
  classifyHrZoneIndex,
  DAILY_SLEEP_STORAGE_KEY,
  resolveHrBoundsV2,
  SLEEP_CONDITION_OPTIONS,
  type DailyReadinessV2,
  type SleepCondition,
  type WorkloadMetricsV2,
} from './engineV2Types.ts';
import {
  calcWorkloadMetricsV2,
  CHRONIC_BASELINE_MIN_TRIMP,
} from './engineV2Workload.ts';

function isValidSleepCondition(v: unknown): v is SleepCondition {
  return v === 'cukup' || v === 'kurang' || v === 'pendek';
}

export function loadDailySleepCondition(dateIso: IsoDate): SleepCondition | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(DAILY_SLEEP_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const val = parsed[dateIso];
    return isValidSleepCondition(val) ? val : null;
  } catch {
    return null;
  }
}

export function saveDailySleepCondition(dateIso: IsoDate, condition: SleepCondition): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const map: Record<string, SleepCondition> = {};
    const raw = window.localStorage.getItem(DAILY_SLEEP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (isValidSleepCondition(v)) map[k] = v;
        }
      }
    }
    map[dateIso] = condition;
    const sortedKeys = Object.keys(map).sort().slice(-45);
    const trimmed: Record<string, SleepCondition> = {};
    for (const k of sortedKeys) trimmed[k] = map[k];
    window.localStorage.setItem(DAILY_SLEEP_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Abaikan jika penyimpanan lokal tidak tersedia
  }
}

export function removeDailySleepCondition(dateIso: IsoDate): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(DAILY_SLEEP_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return;
    const next: Record<string, SleepCondition> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k !== dateIso && isValidSleepCondition(v)) next[k] = v;
    }
    if (Object.keys(next).length > 0) {
      window.localStorage.setItem(DAILY_SLEEP_STORAGE_KEY, JSON.stringify(next));
    } else {
      window.localStorage.removeItem(DAILY_SLEEP_STORAGE_KEY);
    }
  } catch {
    // Abaikan jika penyimpanan lokal tidak tersedia
  }
}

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
 * Menggabungkan Kondisi Tidur + EWMA ACWR + Jam sejak sesi berat terakhir.
 * Jika tidur < 5 jam ('pendek') atau EWMA ACWR > 1.35 pada hari jadwal Speed/Tempo/Interval,
 * mengeluarkan rekomendasi downgrade ke Recovery / Easy Run Z1–Z2 (20–30 mnt) atau Istirahat.
 */
export function calcDailyReadinessV2(input: {
  dateIso?: IsoDate;
  sleepCondition: SleepCondition | null;
  workloadV2?: WorkloadMetricsV2 | null;
  workouts: ReadonlyArray<Workout>;
  todaySession?: Pick<PlanSession, 'kind' | 'zone' | 'name' | 'status' | 'date'> | null;
  profile?: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'> | null;
  now?: number;
}): DailyReadinessV2 {
  const now = input.now ?? Date.now();
  const dateIso = input.dateIso ?? isoFromLocal(now);
  const workload =
    input.workloadV2 ?? calcWorkloadMetricsV2(input.workouts, input.profile, now);
  const hrBounds = resolveHrBoundsV2(input.profile, input.workouts);

  const effectiveSleep: SleepCondition = input.sleepCondition ?? 'cukup';
  const sleepOption =
    SLEEP_CONDITION_OPTIONS.find((o) => o.id === effectiveSleep) ?? SLEEP_CONDITION_OPTIONS[0];
  const sleepScore = input.sleepCondition ? sleepOption.sleepScore : 84;

  const ewmaAcwr = workload.ewmaAcwr;
  const hasMatureChronic = workload.ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP;
  let acwrScore = 82;
  if (ewmaAcwr != null) {
    if (!hasMatureChronic && ewmaAcwr > 1.3) acwrScore = 80;
    else if (ewmaAcwr >= ACWR_SWEET_SPOT_MIN && ewmaAcwr <= 1.25) acwrScore = 95;
    else if (ewmaAcwr > 1.25 && ewmaAcwr <= 1.35) acwrScore = 72;
    else if (ewmaAcwr > 1.35) acwrScore = clampV2(Math.round(92 - (ewmaAcwr - 1.2) * 115), 20, 68);
    else acwrScore = 78;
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

  let readinessScorePct = clampV2(
    Math.round(sleepScore * 0.45 + acwrScore * 0.35 + recoveryTimeScore * 0.2),
    5,
    100,
  );
  if (input.sleepCondition === 'pendek') {
    readinessScorePct = Math.min(readinessScorePct, 58);
  }
  if (hasMatureChronic && ewmaAcwr != null && ewmaAcwr > 1.35) {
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
  if (hasMatureChronic && ewmaAcwr != null && ewmaAcwr > 1.35) {
    downgradeReasons.push(
      `EWMA ACWR ${ewmaAcwr.toFixed(2).replace('.', ',')} (> 1,35, beban berlebih)`,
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
  } else if (readinessScorePct < 78) {
    readinessLabel = 'Cukup Siap';
    readinessTone = 'warn';
  }

  return {
    dateIso,
    sleepCondition: input.sleepCondition,
    effectiveSleepCondition: effectiveSleep,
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
