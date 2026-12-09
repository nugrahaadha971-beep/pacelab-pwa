import Dexie, { type Table } from 'dexie';
import type { UserProfile, Workout } from '../analytics/types.ts';
import { mergeAchievementRecords, type AchievementRecord } from '../analytics/achievements.ts';
import {
  CUSTOM_PROGRAMS_KEY,
  getActiveCustomProgramId,
  loadCustomPrograms,
  saveCustomProgram,
  setActiveCustomProgramId,
  type CustomProgram,
} from '../plans/customProgramStore.ts';
import { mergeWorkouts, normalizeAchievements, parseBackup, PREF_KEYS } from './validate.ts';
import { migrateLegacyLocalStorage, wipeLocalKeys } from './localKeys.ts';
import { loadScheduleState, saveScheduleState } from '../plans/scheduleStore.ts';

export const APP_SCHEMA_VERSION = 5;
export const DB_SCHEMA_VERSION_KEY = 'laju_schema_version';
const DB_MIGRATED_KEY = 'laju_db_migrated_v1';
const LEGACY_DB_NAME = 'pacelab';
const ACHIEVEMENTS_STORAGE_KEY = 'laju_achievements_v1';

class LajuDB extends Dexie {
  workouts!: Table<Workout, number>;
  userProfile!: Table<UserProfile, string>;
  customPrograms!: Table<CustomProgram, string>;
  achievements!: Table<AchievementRecord, string>;

  constructor() {
    super('laju');
    this.version(1).stores({
      workouts: '++id, date, source, workoutType',
      userProfile: 'id',
    });
    this.version(2).stores({
      workouts: '++id, date, source, workoutType',
      userProfile: 'id',
      customPrograms: 'id, status, level, startDate',
    });
    this.version(3).stores({
      workouts: '++id, date, source, workoutType',
      userProfile: 'id',
      customPrograms: 'id, status, level, startDate',
      achievements: 'id',
    });
  }
}

export const db = new LajuDB();

let migrationPromise: Promise<void> | null = null;

function markSchemaVersion(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DB_SCHEMA_VERSION_KEY, String(APP_SCHEMA_VERSION));
    }
  } catch {
    /* abaikan bila penyimpanan lokal tidak tersedia */
  }
}

/** Memigrasikan IndexedDB lama (`pacelab`) ke `laju` dan menyinkronkan versi skema sebelum UI dirender. */
export async function migrateLegacyDatabase(): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    migrateLegacyLocalStorage();
    markSchemaVersion();
    return;
  }
  if (migrationPromise) return migrationPromise;

  migrationPromise = (async () => {
    try {
      migrateLegacyLocalStorage();
      await db.open();
      if (localStorage.getItem(DB_MIGRATED_KEY) === '1') {
        markSchemaVersion();
        return;
      }

      const [existingWorkouts, existingProfiles] = await Promise.all([
        db.workouts.count(),
        db.userProfile.count(),
      ]);
      if (existingWorkouts > 0 || existingProfiles > 0) {
        localStorage.setItem(DB_MIGRATED_KEY, '1');
        markSchemaVersion();
        return;
      }

      const legacyExists = await Dexie.exists(LEGACY_DB_NAME);
      if (!legacyExists) {
        localStorage.setItem(DB_MIGRATED_KEY, '1');
        markSchemaVersion();
        return;
      }

      const legacyDb = new Dexie(LEGACY_DB_NAME);
      legacyDb.version(1).stores({
        workouts: '++id, date, source, workoutType',
        userProfile: 'id',
      });
      await legacyDb.open();

      try {
        const [legacyWorkouts, legacyProfiles] = await Promise.all([
          legacyDb.table<Workout, number>('workouts').toArray(),
          legacyDb.table<UserProfile, string>('userProfile').toArray(),
        ]);

        if (legacyWorkouts.length > 0 || legacyProfiles.length > 0) {
          await db.transaction('rw', db.workouts, db.userProfile, async () => {
            if (legacyProfiles.length > 0) {
              await db.userProfile.bulkPut(legacyProfiles);
            }
            if (legacyWorkouts.length > 0) {
              await db.workouts.bulkPut(legacyWorkouts);
            }
          });
        }
      } finally {
        legacyDb.close();
      }

      localStorage.setItem(DB_MIGRATED_KEY, '1');
      markSchemaVersion();
    } catch {
      /* migrasi gagal atau IndexedDB diblokir: biarkan aplikasi tetap berjalan */
    }
  })();

  return migrationPromise;
}

export type ImportMode = 'replace' | 'merge';

function readPrefs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of PREF_KEYS) {
    try {
      const v = localStorage.getItem(k);
      if (v != null) out[k] = v;
    } catch {
      /* abaikan */
    }
  }
  return out;
}

async function readStoredAchievements(): Promise<AchievementRecord[]> {
  let fromDexie: AchievementRecord[] = [];
  try {
    if (typeof indexedDB !== 'undefined' && db.achievements && typeof db.achievements.toArray === 'function') {
      fromDexie = normalizeAchievements(await db.achievements.toArray()) ?? [];
    }
  } catch {
    /* abaikan bila Dexie belum siap */
  }
  let fromLocal: AchievementRecord[] = [];
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(ACHIEVEMENTS_STORAGE_KEY);
      if (raw) {
        fromLocal = normalizeAchievements(JSON.parse(raw)) ?? [];
      }
    }
  } catch {
    /* abaikan */
  }
  return mergeAchievementRecords(fromLocal, fromDexie);
}

async function writeStoredAchievements(records: ReadonlyArray<AchievementRecord>, mode: ImportMode): Promise<void> {
  let toSave = [...records];
  if (mode === 'merge') {
    const existing = await readStoredAchievements();
    toSave = mergeAchievementRecords(existing, records);
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(toSave));
    }
  } catch {
    /* abaikan */
  }
  try {
    if (typeof indexedDB !== 'undefined' && db.achievements && typeof db.achievements.bulkPut === 'function') {
      if (mode === 'replace') await db.achievements.clear();
      if (toSave.length > 0) await db.achievements.bulkPut(toSave);
    }
  } catch {
    /* abaikan */
  }
}

export async function exportBackup(): Promise<string> {
  const [workouts, profiles, achievements, customPrograms] = await Promise.all([
    db.workouts.toArray(),
    db.userProfile.toArray(),
    readStoredAchievements(),
    loadCustomPrograms(),
  ]);
  const activeCustomProgramId = getActiveCustomProgramId();
  return JSON.stringify(
    {
      app: 'LAJU',
      version: 3,
      exportedAt: Date.now(),
      workouts,
      userProfile: profiles,
      schedule: loadScheduleState(),
      prefs: readPrefs(),
      achievements,
      customPrograms,
      ...(activeCustomProgramId ? { activeCustomProgramId } : {}),
    },
    null,
    2,
  );
}

/** Memulihkan cadangan dalam mode 'replace' (ganti semua) atau 'merge' (gabung sesi tanpa duplikat). */
export async function importBackup(
  json: string,
  mode: ImportMode = 'replace',
): Promise<{ workouts: number; skipped: number; profile: boolean; schedule: boolean; prefs: boolean }> {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('Berkas bukan JSON yang valid.');
  }
  const { workouts, profile, skipped, schedule, prefs, achievements, customPrograms } = parseBackup(data);
  let added = workouts.length;
  let profileRestored = false;

  await db.transaction('rw', db.workouts, db.userProfile, async () => {
    if (mode === 'replace') {
      await db.workouts.clear();
      if (workouts.length) await db.workouts.bulkAdd(workouts);
      if (profile) {
        await db.userProfile.put(profile);
        profileRestored = true;
      }
    } else {
      const existing = await db.workouts.toArray();
      const fresh = mergeWorkouts(existing, workouts);
      if (fresh.length) await db.workouts.bulkAdd(fresh);
      added = fresh.length;
      if (profile && !(await db.userProfile.get('default'))) {
        await db.userProfile.put(profile);
        profileRestored = true;
      }
    }
  });

  const scheduleApplied = mode === 'replace' && schedule !== null;
  if (scheduleApplied && schedule) saveScheduleState(schedule);

  const prefsApplied = mode === 'replace' && prefs !== null;
  if (prefsApplied && prefs) {
    for (const [k, v] of Object.entries(prefs)) {
      try {
        localStorage.setItem(k, v);
      } catch {
        /* abaikan */
      }
    }
  }

  if (achievements !== null) {
    await writeStoredAchievements(achievements, mode);
  } else if (mode === 'replace') {
    await writeStoredAchievements([], 'replace');
  }

  if (customPrograms !== null) {
    if (mode === 'replace') {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(CUSTOM_PROGRAMS_KEY);
        }
      } catch {
        /* abaikan */
      }
      try {
        if (typeof indexedDB !== 'undefined' && db.customPrograms && typeof db.customPrograms.clear === 'function') {
          await db.customPrograms.clear();
        }
      } catch {
        /* abaikan */
      }
      setActiveCustomProgramId(null);
      for (const prog of customPrograms) {
        await saveCustomProgram(prog);
      }
      const rawActive =
        typeof data === 'object' &&
        data !== null &&
        typeof (data as Record<string, unknown>).activeCustomProgramId === 'string'
          ? ((data as Record<string, unknown>).activeCustomProgramId as string)
          : null;
      const resolvedActive =
        (rawActive && customPrograms.find((p) => p.id === rawActive)?.id) ??
        customPrograms.find((p) => p.status === 'active')?.id ??
        customPrograms[0]?.id ??
        null;
      setActiveCustomProgramId(resolvedActive);
    } else {
      const existing = await loadCustomPrograms();
      const existingIds = new Set(existing.map((p) => p.id));
      for (const prog of customPrograms) {
        if (!existingIds.has(prog.id)) {
          await saveCustomProgram(prog);
        }
      }
    }
  }

  return {
    workouts: added,
    skipped,
    profile: profileRestored,
    schedule: scheduleApplied,
    prefs: prefsApplied,
  };
}

export async function clearAll(): Promise<void> {
  await db.transaction('rw', db.workouts, db.userProfile, async () => {
    await db.workouts.clear();
    await db.userProfile.clear();
  });
  try {
    if (db.customPrograms && typeof db.customPrograms.clear === 'function') {
      await db.customPrograms.clear();
    }
  } catch {
    /* abaikan bila tabel belum diinisialisasi */
  }
  try {
    if (typeof indexedDB !== 'undefined' && db.achievements && typeof db.achievements.clear === 'function') {
      await db.achievements.clear();
    }
  } catch {
    /* abaikan */
  }
  try {
    if (typeof indexedDB !== 'undefined') {
      await Dexie.delete(LEGACY_DB_NAME).catch(() => undefined);
    }
  } catch {
    /* abaikan */
  }
  try {
    wipeLocalKeys(localStorage);
  } catch {
    /* localStorage tidak tersedia */
  }
}
