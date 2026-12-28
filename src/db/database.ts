import Dexie, { type Table } from 'dexie';
import type { UserProfile, Workout } from '../analytics/types.ts';
import { mergeAchievementRecords, type AchievementRecord } from '../analytics/achievements.ts';
import {
  ACTIVE_CUSTOM_PROGRAM_ID_KEY,
  CUSTOM_PROGRAMS_KEY,
  getActiveCustomProgramId,
  loadCustomPrograms,
  normalizeCustomProgram,
  setActiveCustomProgramId,
  type CustomProgram,
} from '../plans/customProgramStore.ts';
import {
  isDynamicRaceDayPrefKey,
  mergeWorkoutsDetailed,
  normalizeAchievements,
  parseBackup,
  PREF_KEYS,
} from './validate.ts';
import { migrateLegacyLocalStorage, wipeLocalKeys } from './localKeys.ts';
import { normalizeScheduleState } from '../plans/schedule.ts';
import { loadScheduleState, SCHEDULE_KEY } from '../plans/scheduleStore.ts';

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
  } catch (err) {
    console.warn('[database] gagal menyimpan versi skema lokal:', err);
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
    } catch (err) {
      migrationPromise = null;
      throw err;
    }
  })();

  return migrationPromise;
}

export type ImportMode = 'replace' | 'merge';

function collectDynamicPrefKeysFromStorage(): string[] {
  if (
    typeof localStorage === 'undefined' ||
    typeof localStorage.length !== 'number' ||
    typeof localStorage.key !== 'function'
  ) {
    return [];
  }
  const allKeys: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    try {
      const k = localStorage.key(i);
      if (typeof k === 'string') allKeys.push(k);
    } catch {
      /* abaikan */
    }
  }
  return allKeys.filter((k) => isDynamicRaceDayPrefKey(k));
}

function readPrefs(): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof localStorage === 'undefined') return out;
  const keys = new Set<string>([...PREF_KEYS, ...collectDynamicPrefKeysFromStorage()]);
  for (const k of keys) {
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
  } catch (err) {
    console.warn('[database] gagal menyimpan achievements ke localStorage:', err);
  }
  try {
    if (typeof indexedDB !== 'undefined' && db.achievements && typeof db.achievements.bulkPut === 'function') {
      if (mode === 'replace') await db.achievements.clear();
      if (toSave.length > 0) await db.achievements.bulkPut(toSave);
    }
  } catch (err) {
    console.warn('[database] gagal menyimpan achievements ke IndexedDB:', err);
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
      schemaVersion: 3,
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

interface DexieRestoreSnapshot {
  workouts: Workout[];
  profiles: UserProfile[];
  achievements: AchievementRecord[] | null;
  customPrograms: CustomProgram[] | null;
}

function isDexieTableUsable(table: unknown): boolean {
  if (typeof table !== 'object' || table === null) return false;
  const candidate = table as { toArray?: unknown; clear?: unknown; bulkPut?: unknown };
  const hasMethods =
    typeof candidate.toArray === 'function' &&
    typeof candidate.clear === 'function' &&
    typeof candidate.bulkPut === 'function';
  if (!hasMethods) return false;
  // Di Node tanpa IndexedDB, instance Table Dexie asli memiliki properti `.db` dan akan melempar MissingAPIError;
  // mock test tidak memiliki `.db` sehingga tetap bisa diuji secara langsung.
  return typeof indexedDB !== 'undefined' || !('db' in candidate);
}

function snapshotLocalKeys(keys: readonly string[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  if (typeof localStorage === 'undefined') return out;
  for (const key of keys) {
    try {
      out[key] = localStorage.getItem(key);
    } catch {
      out[key] = null;
    }
  }
  return out;
}

function restoreLocalKeys(snapshot: Record<string, string | null>): void {
  if (typeof localStorage === 'undefined') return;
  for (const [key, value] of Object.entries(snapshot)) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (err) {
      console.warn(`[database] gagal rollback localStorage kunci "${key}":`, err);
    }
  }
}

async function restoreDexieSnapshot(
  snapshot: DexieRestoreSnapshot,
  achievementsDexieReady: boolean,
  customProgramsDexieReady: boolean,
): Promise<void> {
  await db.transaction('rw', [db.workouts, db.userProfile, db.achievements, db.customPrograms], async () => {
    await db.workouts.clear();
    if (snapshot.workouts.length > 0) {
      await db.workouts.bulkAdd(snapshot.workouts);
    }
    await db.userProfile.clear();
    for (const p of snapshot.profiles) {
      await db.userProfile.put(p);
    }
    if (achievementsDexieReady && snapshot.achievements !== null) {
      await db.achievements.clear();
      if (snapshot.achievements.length > 0) {
        await db.achievements.bulkPut(snapshot.achievements);
      }
    }
    if (customProgramsDexieReady && snapshot.customPrograms !== null) {
      await db.customPrograms.clear();
      if (snapshot.customPrograms.length > 0) {
        await db.customPrograms.bulkPut(snapshot.customPrograms);
      }
    }
  });
}

/**
 * Memulihkan cadangan dalam mode 'replace' (ganti semua) atau 'merge' (gabung sesi tanpa duplikat).
 *
 * Batasan atomisitas & rollback lintas-penyimpanan:
 * - Seluruh tabel IndexedDB (`workouts`, `userProfile`, `achievements`, `customPrograms`) ditulis dalam satu
 *   transaksi Dexie agar bersifat atomik penuh di browser; bila salah satu tabel gagal, Dexie membatalkan semuanya.
 * - `localStorage` (`schedule`, `prefs`, `achievements`, `customPrograms`, `activeCustomProgramId`) tidak memiliki
 *   transaksi bawaan browser, sehingga pembaruan `localStorage` baru dijalankan SETELAH transaksi IndexedDB berhasil.
 * - Jika penulisan `localStorage` gagal, fungsi melakukan rollback best-effort terhadap snapshot `localStorage`
 *   dan kompensasi ke IndexedDB sebelum melempar error. Namun, apabila tab/browser ditutup paksa tepat di antara
 *   commit IndexedDB dan selesainya penulisan `localStorage` (atau kompensasi gagal), keadaan sementara bisa tidak sinkron.
 */
export async function importBackup(
  json: string,
  mode: ImportMode = 'replace',
): Promise<{
  workouts: number;
  updated: number;
  duplicates: number;
  skipped: number;
  profile: boolean;
  schedule: boolean;
  prefs: boolean;
}> {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('Berkas bukan JSON yang valid.');
  }
  const { workouts, profile, skipped, schedule, prefs, achievements, customPrograms } = parseBackup(data);
  if (workouts.length === 0 && skipped > 0) {
    throw new Error('Semua sesi di berkas cadangan gagal dibaca atau tidak valid.');
  }

  // Tahap 1: Susun & validasi seluruh payload baru di memori sebelum mengubah atau menghapus data apa pun.
  const now = Date.now();
  let nextAchievements: AchievementRecord[] | null = null;
  if (achievements !== null) {
    if (mode === 'merge') {
      const existing = await readStoredAchievements();
      nextAchievements = mergeAchievementRecords(existing, achievements);
    } else {
      nextAchievements = [...achievements];
    }
  } else if (mode === 'replace') {
    nextAchievements = [];
  }

  let nextPrograms: CustomProgram[] | null = null;
  let nextActiveProgramId: string | null | undefined;
  if (customPrograms !== null) {
    const normalizedIncoming: CustomProgram[] = [];
    for (const prog of customPrograms) {
      const normalized = normalizeCustomProgram({
        ...prog,
        createdAt: prog.createdAt ?? now,
        updatedAt: prog.updatedAt ?? now,
      });
      if (!normalized) {
        throw new Error('Data program kustom di berkas cadangan tidak valid.');
      }
      normalizedIncoming.push(normalized);
    }

    if (mode === 'replace') {
      nextPrograms = [...normalizedIncoming].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
      const rawActive =
        typeof data === 'object' &&
        data !== null &&
        typeof (data as Record<string, unknown>).activeCustomProgramId === 'string'
          ? ((data as Record<string, unknown>).activeCustomProgramId as string)
          : null;
      nextActiveProgramId =
        (rawActive && nextPrograms.find((p) => p.id === rawActive)?.id) ??
        nextPrograms.find((p) => p.status === 'active')?.id ??
        nextPrograms[0]?.id ??
        null;
    } else {
      const existing = await loadCustomPrograms();
      const existingIds = new Set(existing.map((p) => p.id));
      const fresh = normalizedIncoming.filter((p) => !existingIds.has(p.id));
      nextPrograms = [...existing, ...fresh].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    }
  }

  const scheduleApplied = mode === 'replace' && schedule !== null;
  let nextScheduleJson: string | null = null;
  if (scheduleApplied && schedule) {
    const nextSchedule = { ...schedule, initialized: true };
    const normalizedSchedule = normalizeScheduleState(nextSchedule) ?? nextSchedule;
    nextScheduleJson = JSON.stringify(normalizedSchedule);
  }

  const prefsApplied = mode === 'replace' && prefs !== null;

  // Tahap 2: Ambil snapshot state sebelumnya (IndexedDB + localStorage) untuk rollback.
  const achievementsDexieReady = isDexieTableUsable(db.achievements);
  const customProgramsDexieReady = isDexieTableUsable(db.customPrograms);

  const [prevWorkouts, prevProfiles, prevAchievementsDexie, prevCustomProgramsDexie] = await Promise.all([
    db.workouts.toArray(),
    db.userProfile.toArray(),
    achievementsDexieReady ? db.achievements.toArray() : Promise.resolve(null),
    customProgramsDexieReady ? db.customPrograms.toArray() : Promise.resolve(null),
  ]);
  const dexieSnapshot: DexieRestoreSnapshot = {
    workouts: prevWorkouts,
    profiles: prevProfiles,
    achievements: prevAchievementsDexie,
    customPrograms: prevCustomProgramsDexie,
  };

  const dynamicPrefKeys = new Set<string>(collectDynamicPrefKeysFromStorage());
  if (prefs) {
    for (const k of Object.keys(prefs)) {
      if (isDynamicRaceDayPrefKey(k)) dynamicPrefKeys.add(k);
    }
  }

  const keysToSnapshot: string[] = [
    SCHEDULE_KEY,
    ACHIEVEMENTS_STORAGE_KEY,
    CUSTOM_PROGRAMS_KEY,
    ACTIVE_CUSTOM_PROGRAM_ID_KEY,
    ...PREF_KEYS,
    ...dynamicPrefKeys,
  ];
  const prevLocalStorage = snapshotLocalKeys(keysToSnapshot);

  let added = workouts.length;
  let updated = 0;
  let duplicates = 0;
  let profileRestored = false;

  // Tahap 3: Terapkan seluruh perubahan IndexedDB dalam satu transaksi Dexie.
  try {
    await db.transaction('rw', [db.workouts, db.userProfile, db.achievements, db.customPrograms], async () => {
      if (mode === 'replace') {
        await db.workouts.clear();
        if (workouts.length) await db.workouts.bulkAdd(workouts);
        if (profile) {
          await db.userProfile.put(profile);
          profileRestored = true;
        }
      } else {
        const existing = await db.workouts.toArray();
        const { fresh, upgraded } = mergeWorkoutsDetailed(existing, workouts);
        if (fresh.length) await db.workouts.bulkAdd(fresh);
        if (upgraded.length) await db.workouts.bulkPut(upgraded);
        added = fresh.length;
        updated = upgraded.length;
        duplicates = Math.max(0, workouts.length - fresh.length - upgraded.length);
        if (profile && !(await db.userProfile.get('default'))) {
          await db.userProfile.put(profile);
          profileRestored = true;
        }
      }

      if (nextAchievements !== null && achievementsDexieReady) {
        if (mode === 'replace') await db.achievements.clear();
        if (nextAchievements.length > 0) await db.achievements.bulkPut(nextAchievements);
      }

      if (nextPrograms !== null && customProgramsDexieReady) {
        if (mode === 'replace') await db.customPrograms.clear();
        if (nextPrograms.length > 0) await db.customPrograms.bulkPut(nextPrograms);
      }
    });
  } catch (dbErr) {
    // Jika transaksi tidak didukung penuh oleh mock/lingkungan non-IDB, pulihkan snapshot semampunya.
    try {
      await restoreDexieSnapshot(dexieSnapshot, achievementsDexieReady, customProgramsDexieReady);
    } catch (compErr) {
      // Tetap lempar error asli, tetapi catat kegagalan kompensasi agar terlihat di diagnosa.
      console.warn('[database] kompensasi IndexedDB gagal saat rollback impor:', compErr);
    }
    throw dbErr;
  }

  // Tahap 4: Terapkan perubahan localStorage HANYA setelah penulisan IndexedDB berhasil.
  try {
    if (typeof localStorage !== 'undefined') {
      if (scheduleApplied && nextScheduleJson !== null) {
        localStorage.setItem(SCHEDULE_KEY, nextScheduleJson);
      }

      if (prefsApplied && prefs) {
        for (const [k, v] of Object.entries(prefs)) {
          localStorage.setItem(k, v);
        }
      }

      if (nextAchievements !== null) {
        localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(nextAchievements));
      }

      if (nextPrograms !== null) {
        if (nextPrograms.length > 0) {
          localStorage.setItem(CUSTOM_PROGRAMS_KEY, JSON.stringify(nextPrograms));
        } else {
          localStorage.removeItem(CUSTOM_PROGRAMS_KEY);
        }
        if (mode === 'replace') {
          setActiveCustomProgramId(nextActiveProgramId ?? null);
        }
      }
    }
  } catch (localErr) {
    restoreLocalKeys(prevLocalStorage);
    try {
      await restoreDexieSnapshot(dexieSnapshot, achievementsDexieReady, customProgramsDexieReady);
    } catch (compErr) {
      console.warn('[database] kompensasi IndexedDB gagal setelah error localStorage:', compErr);
    }
    throw localErr;
  }

  return {
    workouts: added,
    updated,
    duplicates,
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
  } catch (err) {
    console.warn('[database] gagal membersihkan tabel customPrograms:', err);
  }
  try {
    if (typeof indexedDB !== 'undefined' && db.achievements && typeof db.achievements.clear === 'function') {
      await db.achievements.clear();
    }
  } catch (err) {
    console.warn('[database] gagal membersihkan tabel achievements:', err);
  }
  try {
    if (typeof indexedDB !== 'undefined') {
      await Dexie.delete(LEGACY_DB_NAME).catch((err) => {
        console.warn('[database] gagal menghapus DB lama:', err);
      });
    }
  } catch (err) {
    console.warn('[database] gagal menghapus DB lama:', err);
  }
  try {
    wipeLocalKeys(localStorage);
  } catch (err) {
    console.warn('[database] gagal membersihkan kunci localStorage:', err);
  }
}
