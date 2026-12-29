import type { LapStepType, SessionPattern, Source, UserProfile, Workout, WorkoutType } from '../analytics/types.ts';
import {
  ACHIEVEMENT_DEFINITIONS,
  mergeAchievementRecords,
  type AchievementId,
  type AchievementRecord,
  type AchievementTierLevel,
  type AchievementUnlockedLevel,
} from '../analytics/achievements.ts';
import { normalizeRaceDistance, parseCustomDistanceKm } from '../analytics/predictor.ts';
import { normalizeScheduleState } from '../plans/schedule.ts';
import type { ScheduleState } from '../plans/schedule.ts';
import { normalizeCustomProgram, type CustomProgram } from '../plans/customProgramModel.ts';
import { DAILY_SLEEP_STORAGE_KEY } from '../analytics/engineV2Types.ts';
import {
  MAX_VALID_CADENCE_SPM,
  MAX_VALID_HR_BPM,
  MIN_VALID_HR_BPM,
} from '../analytics/thresholds.ts';
import { RACE_DAY_CHECKLIST_PREFIX, RACE_DAY_WELCOMED_PREFIX } from '../plans/raceDay.ts';

const SOURCES: readonly string[] = ['fit', 'gpx', 'manual'];
const TYPES: readonly string[] = ['easy', 'tempo', 'interval', 'long_run', 'race', 'walk'];
const LAP_STEP_TYPES: readonly string[] = ['warmup', 'run', 'recover', 'cooldown', 'lap'];
const SESSION_PATTERNS: readonly string[] = ['recovery', 'easy', 'easy_strides', 'long_run', 'tempo', 'interval', 'race_test'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const sanitizeHrOrNull = (v: unknown): number | null => {
  const n = numOrNull(v);
  if (n == null || n < MIN_VALID_HR_BPM || n > MAX_VALID_HR_BPM) return null;
  return n;
};
const sanitizeCadenceOrNull = (v: unknown): number | null => {
  if (!pos(v) || v > MAX_VALID_CADENCE_SPM) return null;
  return Math.round(v);
};

const MAX_LAPS = 500;
const MAX_NOTE_LEN = 5000;
const MAX_HR_ZONE_PCT_SUM = 105;

/** Validasi + normalisasi satu sesi dari cadangan. Mengembalikan null bila tidak layak dipakai. */
export function normalizeWorkout(raw: unknown): Workout | null {
  if (!isObj(raw)) return null;
  if (!pos(raw.date) || !pos(raw.distanceKm) || !pos(raw.durationSec)) return null;
  if (typeof raw.source !== 'string' || !SOURCES.includes(raw.source)) return null;
  if (typeof raw.workoutType !== 'string' || !TYPES.includes(raw.workoutType)) return null;

  const laps: Workout['laps'] = [];
  if (Array.isArray(raw.laps)) {
    for (const l of raw.laps) {
      if (laps.length >= MAX_LAPS) break;
      if (isObj(l) && pos(l.km) && pos(l.paceSec)) {
        const lapCad = sanitizeCadenceOrNull(l.avgCadence);
        laps.push({
          km: l.km,
          paceSec: l.paceSec,
          avgHr: sanitizeHrOrNull(l.avgHr),
          ...(lapCad != null ? { avgCadence: lapCad } : {}),
          ...(pos(l.avgStepLengthM) ? { avgStepLengthM: Math.round(l.avgStepLengthM * 100) / 100 } : {}),
          ...(pos(l.distM) ? { distM: Math.round(l.distM * 10) / 10 } : {}),
          ...(typeof l.isPartial === 'boolean' ? { isPartial: l.isPartial } : {}),
        });
      }
    }
  }

  const nonNegNum = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;

  const intervalLaps: NonNullable<Workout['intervalLaps']> = [];
  if (Array.isArray(raw.intervalLaps)) {
    for (const il of raw.intervalLaps) {
      if (intervalLaps.length >= MAX_LAPS) break;
      if (isObj(il) && pos(il.lap) && nonNegNum(il.durationSec) !== undefined && nonNegNum(il.distanceKm) !== undefined) {
        const stepType =
          typeof il.stepType === 'string' && LAP_STEP_TYPES.includes(il.stepType)
            ? (il.stepType as LapStepType)
            : undefined;
        const maxHrVal = sanitizeHrOrNull(il.maxHr);
        const ilCad = sanitizeCadenceOrNull(il.avgCadence);
        intervalLaps.push({
          lap: Math.round(il.lap),
          ...(stepType ? { stepType } : {}),
          durationSec: Math.round(il.durationSec as number),
          distanceKm: Math.round((il.distanceKm as number) * 1000) / 1000,
          paceSec: pos(il.paceSec) ? il.paceSec : null,
          avgHr: sanitizeHrOrNull(il.avgHr),
          ...(maxHrVal != null ? { maxHr: Math.round(maxHrVal) } : {}),
          ...(ilCad != null ? { avgCadence: ilCad } : {}),
          ...(pos(il.avgStepLengthM) ? { avgStepLengthM: Math.round(il.avgStepLengthM * 100) / 100 } : {}),
          ...(nonNegNum(il.calories) !== undefined ? { calories: Math.round(il.calories as number) } : {}),
        });
      }
    }
  }

  const hrZonePct =
    Array.isArray(raw.hrZonePct) &&
    raw.hrZonePct.length === 5 &&
    raw.hrZonePct.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100) &&
    raw.hrZonePct.reduce((sum: number, n: number) => sum + n, 0) <= MAX_HR_ZONE_PCT_SUM
      ? (raw.hrZonePct as [number, number, number, number, number])
      : undefined;

  const nonNegOrNull = (v: unknown): number | null => {
    const n = numOrNull(v);
    return n != null && n >= 0 ? n : null;
  };
  const rpeRaw = numOrNull(raw.rpe);
  const rpeVal = rpeRaw != null && rpeRaw >= 1 && rpeRaw <= 10 ? rpeRaw : null;
  const noteStr = typeof raw.note === 'string' && raw.note ? raw.note.slice(0, MAX_NOTE_LEN) : undefined;
  const rawRunSec = nonNegNum(raw.runSec);
  const rawWalkSec = nonNegNum(raw.walkSec);
  let runSecVal = rawRunSec;
  let walkSecVal = rawWalkSec;
  if (runSecVal !== undefined && walkSecVal !== undefined && runSecVal + walkSecVal > raw.durationSec) {
    const scale = raw.durationSec / (runSecVal + walkSecVal);
    runSecVal = Math.floor(runSecVal * scale);
    walkSecVal = Math.min(walkSecVal, Math.floor(raw.durationSec - runSecVal));
  } else {
    if (runSecVal !== undefined) runSecVal = Math.min(runSecVal, raw.durationSec);
    if (walkSecVal !== undefined) walkSecVal = Math.min(walkSecVal, raw.durationSec);
  }

  const maxCadenceVal = sanitizeCadenceOrNull(raw.maxCadence);
  const runAvgHrVal = sanitizeHrOrNull(raw.runAvgHr);
  const walkAvgHrVal = sanitizeHrOrNull(raw.walkAvgHr);
  const parserVersion =
    typeof raw.parserVersion === 'number' &&
    Number.isInteger(raw.parserVersion) &&
    raw.parserVersion > 0
      ? raw.parserVersion
      : undefined;

  return {
    date: raw.date,
    source: raw.source as Source,
    workoutType: raw.workoutType as WorkoutType,
    distanceKm: raw.distanceKm,
    durationSec: raw.durationSec,
    avgPaceSecPerKm: pos(raw.avgPaceSecPerKm) ? raw.avgPaceSecPerKm : raw.durationSec / raw.distanceKm,
    avgHr: sanitizeHrOrNull(raw.avgHr),
    maxHr: sanitizeHrOrNull(raw.maxHr),
    avgCadence: sanitizeCadenceOrNull(raw.avgCadence),
    elevationGain: nonNegOrNull(raw.elevationGain),
    rpe: rpeVal,
    trimp: nonNegOrNull(raw.trimp),
    efficiencyFactor: nonNegOrNull(raw.efficiencyFactor),
    laps,
    ...(noteStr ? { note: noteStr } : {}),
    ...(typeof raw.shoeId === 'string' && raw.shoeId ? { shoeId: raw.shoeId } : {}),
    ...(pos(raw.elapsedSec) ? { elapsedSec: raw.elapsedSec } : {}),
    ...(pos(raw.splitRatio) ? { splitRatio: raw.splitRatio } : {}),
    ...(hrZonePct ? { hrZonePct } : {}),
    ...(runSecVal !== undefined ? { runSec: runSecVal } : {}),
    ...(walkSecVal !== undefined ? { walkSec: walkSecVal } : {}),
    ...(raw.runPaceSecPerKm === null || pos(raw.runPaceSecPerKm) ? { runPaceSecPerKm: raw.runPaceSecPerKm } : {}),
    ...(nonNegNum(raw.walkCount) !== undefined ? { walkCount: nonNegNum(raw.walkCount) } : {}),
    ...(nonNegNum(raw.calories) !== undefined ? { calories: Math.round(raw.calories as number) } : {}),
    ...(maxCadenceVal != null ? { maxCadence: maxCadenceVal } : {}),
    ...(pos(raw.avgStepLengthM) ? { avgStepLengthM: Math.round(raw.avgStepLengthM * 100) / 100 } : {}),
    ...(pos(raw.runAvgCadence) ? { runAvgCadence: Math.round(raw.runAvgCadence) } : {}),
    ...(pos(raw.runAvgStepLengthM) ? { runAvgStepLengthM: Math.round(raw.runAvgStepLengthM * 100) / 100 } : {}),
    ...(runAvgHrVal != null ? { runAvgHr: Math.round(runAvgHrVal) } : {}),
    ...(pos(raw.runEfficiencyFactor) ? { runEfficiencyFactor: raw.runEfficiencyFactor } : {}),
    ...(pos(raw.walkPaceSecPerKm) ? { walkPaceSecPerKm: raw.walkPaceSecPerKm } : {}),
    ...(walkAvgHrVal != null ? { walkAvgHr: Math.round(walkAvgHrVal) } : {}),
    ...(pos(raw.walkAvgCadence) ? { walkAvgCadence: Math.round(raw.walkAvgCadence) } : {}),
    ...(pos(raw.walkAvgStepLengthM) ? { walkAvgStepLengthM: Math.round(raw.walkAvgStepLengthM * 100) / 100 } : {}),
    ...(intervalLaps.length > 0 ? { intervalLaps } : {}),
    ...(raw.isUnscheduled === true
      ? { isUnscheduled: true }
      : typeof raw.linkedScheduleId === 'string' && raw.linkedScheduleId.trim()
        ? { linkedScheduleId: raw.linkedScheduleId.trim() }
        : {}),
    ...(typeof raw.sessionPatternOverride === 'string' && SESSION_PATTERNS.includes(raw.sessionPatternOverride)
      ? { sessionPatternOverride: raw.sessionPatternOverride as SessionPattern }
      : {}),
    ...(parserVersion !== undefined ? { parserVersion } : {}),
  };
}

export function normalizeProfile(raw: unknown): UserProfile | null {
  if (!isObj(raw)) return null;
  if (!pos(raw.age) || !pos(raw.restingHr) || !pos(raw.maxHr) || raw.maxHr <= raw.restingHr) return null;
  const targetDistance = normalizeRaceDistance(raw.targetDistance);
  if (!targetDistance) return null;
  if (!pos(raw.targetTimeSec)) return null;
  const customDistanceKm = parseCustomDistanceKm(raw.customDistanceKm);
  return {
    id: 'default',
    age: raw.age,
    restingHr: raw.restingHr,
    maxHr: raw.maxHr,
    ...(raw.sex === 'male' || raw.sex === 'female' ? { sex: raw.sex } : {}),
    targetDistance,
    ...(customDistanceKm != null ? { customDistanceKm } : {}),
    targetRaceDate: typeof raw.targetRaceDate === 'number' && Number.isFinite(raw.targetRaceDate) ? raw.targetRaceDate : 0,
    targetTimeSec: raw.targetTimeSec,
    ...(pos(raw.weeklyTargetKm) ? { weeklyTargetKm: raw.weeklyTargetKm } : {}),
    ...(raw.hrMethod === 'hrr' || raw.hrMethod === 'hrmax' ? { hrMethod: raw.hrMethod } : {}),
  };
}

/** Preferensi localStorage yang ikut cadangan. Kunci asing di luar daftar putih diabaikan. */
export const PREF_KEYS = [
  'laju_shoes_v1',
  'laju_plan_mode_v1',
  'laju_maf_adj_v1',
  'laju_k5_v1',
  DAILY_SLEEP_STORAGE_KEY,
] as const;

const LEGACY_PREF_MAP: Record<string, (typeof PREF_KEYS)[number]> = {
  pacelab_shoes: 'laju_shoes_v1',
  'pacelab.planMode': 'laju_plan_mode_v1',
  'pacelab.mafAdj': 'laju_maf_adj_v1',
  'pacelab.k5': 'laju_k5_v1',
};

const MAX_PREF_LEN = 200_000;

export function isDynamicRaceDayPrefKey(key: string): boolean {
  return (
    key.startsWith(RACE_DAY_CHECKLIST_PREFIX) ||
    key.startsWith(RACE_DAY_WELCOMED_PREFIX)
  );
}

export function normalizePrefs(raw: unknown): Record<string, string> | null {
  if (!isObj(raw)) return null;
  const out: Record<string, string> = {};
  for (const [legacyKey, nextKey] of Object.entries(LEGACY_PREF_MAP)) {
    const v = raw[legacyKey];
    if (typeof v === 'string' && v.length <= MAX_PREF_LEN) out[nextKey] = v;
  }
  for (const k of PREF_KEYS) {
    const v = raw[k];
    if (typeof v === 'string' && v.length <= MAX_PREF_LEN) out[k] = v;
  }
  for (const [k, v] of Object.entries(raw)) {
    if (isDynamicRaceDayPrefKey(k) && typeof v === 'string' && v.length <= MAX_PREF_LEN) {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

const VALID_ACHIEVEMENT_IDS = new Set<string>(ACHIEVEMENT_DEFINITIONS.map((d) => d.id));

const LEGACY_ACHIEVEMENT_MAP: Record<
  string,
  { id: AchievementId; defaultLevel: AchievementUnlockedLevel }
> = {
  '5k_club': { id: 'single_distance', defaultLevel: 2 },
  '100km_total': { id: 'total_distance', defaultLevel: 3 },
  z2_master: { id: 'z2_discipline', defaultLevel: 1 },
  streak: { id: 'consistency_streak', defaultLevel: 1 },
  vo2_max: { id: 'vo2_max', defaultLevel: 2 },
  run_economy: { id: 'run_economy', defaultLevel: 2 },
};

export function normalizeAchievements(raw: unknown): AchievementRecord[] | null {
  if (!Array.isArray(raw)) return null;
  const parsed: AchievementRecord[] = [];
  for (const item of raw) {
    if (!isObj(item) || typeof item.id !== 'string') continue;

    let id: AchievementId | null = null;
    let fallbackLevel: AchievementUnlockedLevel = 1;
    if (VALID_ACHIEVEMENT_IDS.has(item.id)) {
      id = item.id as AchievementId;
      fallbackLevel = LEGACY_ACHIEVEMENT_MAP[item.id]?.defaultLevel ?? 1;
    } else if (LEGACY_ACHIEVEMENT_MAP[item.id]) {
      id = LEGACY_ACHIEVEMENT_MAP[item.id].id;
      fallbackLevel = LEGACY_ACHIEVEMENT_MAP[item.id].defaultLevel;
    }
    if (!id) continue;

    const hasExplicitLevel = typeof item.level === 'number' && Number.isFinite(item.level);
    const rawLevel = hasExplicitLevel ? Math.floor(item.level as number) : fallbackLevel;
    const level = Math.max(1, Math.min(4, rawLevel)) as AchievementUnlockedLevel;

    const unlockedAt =
      typeof item.unlockedAt === 'number' && Number.isFinite(item.unlockedAt) && item.unlockedAt > 0
        ? item.unlockedAt
        : Date.now();

    const levelUnlockedAt: Partial<Record<AchievementUnlockedLevel, number>> = {};
    if (isObj(item.levelUnlockedAt)) {
      for (const lvl of [1, 2, 3, 4] as const) {
        const ts = item.levelUnlockedAt[String(lvl)];
        if (lvl <= level && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
          levelUnlockedAt[lvl] = ts;
        }
      }
    }
    if (levelUnlockedAt[level] === undefined) {
      levelUnlockedAt[level] = unlockedAt;
    }

    let notifiedLevel: AchievementTierLevel = 0;
    if (typeof item.notifiedLevel === 'number' && Number.isFinite(item.notifiedLevel)) {
      notifiedLevel = Math.max(0, Math.min(level, Math.floor(item.notifiedLevel))) as AchievementTierLevel;
    } else if (item.notified === true) {
      notifiedLevel = level;
    }

    parsed.push({
      id,
      level,
      unlockedAt,
      levelUnlockedAt,
      notifiedLevel,
    });
  }
  return mergeAchievementRecords([], parsed);
}

export const SUPPORTED_BACKUP_VERSION = 3;

export interface ParsedBackup {
  schemaVersion: number;
  workouts: Workout[];
  profile: UserProfile | null;
  skipped: number;
  schedule: ScheduleState | null;
  prefs: Record<string, string> | null;
  achievements: AchievementRecord[] | null;
  customPrograms: CustomProgram[] | null;
}

export function parseBackup(data: unknown): ParsedBackup {
  const appId = isObj(data) && typeof data.app === 'string' ? data.app.toLowerCase() : '';
  if (!isObj(data) || (appId !== 'laju' && appId !== 'pacelab') || !Array.isArray(data.workouts)) {
    throw new Error('Berkas cadangan tidak valid.');
  }
  const rawVersion =
    data.schemaVersion !== undefined
      ? data.schemaVersion
      : data.version !== undefined
        ? data.version
        : SUPPORTED_BACKUP_VERSION;
  // Terima juga "4" (teks) agar cadangan dari versi lebih baru tetap ditolak.
  const numericVersion = Number(rawVersion);
  const schemaVersion =
    Number.isFinite(numericVersion) && numericVersion > 0 ? numericVersion : SUPPORTED_BACKUP_VERSION;
  if (schemaVersion > SUPPORTED_BACKUP_VERSION) {
    throw new Error('Perbarui aplikasi untuk memulihkan cadangan ini');
  }
  const workouts: Workout[] = [];
  let skipped = 0;
  for (const raw of data.workouts) {
    const w = normalizeWorkout(raw);
    if (w) workouts.push(w);
    else skipped++;
  }
  const rawProfile = Array.isArray(data.userProfile) ? data.userProfile[0] : data.userProfile;
  const customPrograms = Array.isArray(data.customPrograms)
    ? data.customPrograms
        .map((p) => normalizeCustomProgram(p))
        .filter((p): p is CustomProgram => p !== null)
    : null;
  return {
    schemaVersion,
    workouts,
    profile: normalizeProfile(rawProfile),
    skipped,
    schedule: normalizeScheduleState(data.schedule),
    prefs: normalizePrefs(data.prefs),
    achievements: normalizeAchievements(data.achievements),
    customPrograms,
  };
}

type Key = Pick<Workout, 'date' | 'distanceKm'>;

/** Sesi dianggap sama bila mulainya berselisih ≤ 2 menit dan jaraknya ≤ 0,1 km (FIT dan GPX dari lari yang sama). */
export function isDuplicate(existing: Key[], d: Key): boolean {
  return existing.some((w) => Math.abs(w.date - d.date) <= 120_000 && Math.abs(w.distanceKm - d.distanceKm) <= 0.1);
}

export interface MergeWorkoutsResult {
  fresh: Workout[];
  upgraded: Workout[];
}

const findDuplicateIndex = (existing: ReadonlyArray<Workout>, d: Key): number =>
  existing.findIndex(
    (w) => Math.abs(w.date - d.date) <= 120_000 && Math.abs(w.distanceKm - d.distanceKm) <= 0.1,
  );

/**
 * Menggabungkan sesi masuk dengan daftar sesi yang sudah ada.
 * - Sesi baru masuk ke `fresh`.
 * - Duplikat dengan `parserVersion` lebih tinggi masuk ke `upgraded` sambil mempertahankan
 *   anotasi pengguna (`id`, `linkedScheduleId`, `rpe`, `note`, `shoeId`).
 */
export function mergeWorkoutsDetailed(
  existing: ReadonlyArray<Workout>,
  incoming: ReadonlyArray<Workout>,
): MergeWorkoutsResult {
  const pool: Workout[] = [...existing];
  const fresh: Workout[] = [];
  const upgraded: Workout[] = [];

  for (const w of incoming) {
    const idx = findDuplicateIndex(pool, w);
    if (idx === -1) {
      pool.push(w);
      fresh.push(w);
      continue;
    }
    const prev = pool[idx];
    const incomingVer = w.parserVersion ?? 1;
    const prevVer = prev.parserVersion ?? 1;
    if (incomingVer > prevVer) {
      const keepUnscheduled =
        prev.isUnscheduled === true || (w.isUnscheduled === true && !prev.linkedScheduleId);
      const merged: Workout = {
        ...w,
        ...(prev.id !== undefined ? { id: prev.id } : {}),
        ...(keepUnscheduled
          ? { isUnscheduled: true, linkedScheduleId: null }
          : prev.linkedScheduleId !== undefined
            ? { linkedScheduleId: prev.linkedScheduleId }
            : {}),
        ...(prev.sessionPatternOverride !== undefined ? { sessionPatternOverride: prev.sessionPatternOverride } : {}),
        ...(prev.rpe !== undefined ? { rpe: prev.rpe } : {}),
        ...(prev.note !== undefined ? { note: prev.note } : {}),
        ...(prev.shoeId !== undefined ? { shoeId: prev.shoeId } : {}),
      };
      pool[idx] = merged;
      upgraded.push(merged);
    }
  }
  return { fresh, upgraded };
}

/** Menggabungkan sesi masuk dengan daftar sesi yang sudah ada, melewati duplikat via `isDuplicate`. */
export function mergeWorkouts(existing: ReadonlyArray<Workout>, incoming: ReadonlyArray<Workout>): Workout[] {
  return mergeWorkoutsDetailed(existing, incoming).fresh;
}
