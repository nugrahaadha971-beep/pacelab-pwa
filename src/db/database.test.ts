import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_SCHEMA_VERSION,
  DB_SCHEMA_VERSION_KEY,
  clearAll,
  db,
  exportBackup,
  importBackup,
  migrateLegacyDatabase,
} from './database.ts';
import { editWorkout } from './workoutEdit.ts';
import type { UserProfile, Workout } from '../analytics/types.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

const origLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const origWorkouts = db.workouts;
const origUserProfile = db.userProfile;
const origTransaction = db.transaction;

let workoutsRows: Workout[] = [];
let profileRows: UserProfile[] = [];
let nextId = 1;

const BASE_PROFILE: UserProfile = {
  id: 'default',
  age: 30,
  restingHr: 55,
  maxHr: 185,
  sex: 'male',
  targetDistance: '5K',
  targetRaceDate: Date.UTC(2027, 2, 14),
  targetTimeSec: 1500,
  weeklyTargetKm: 25,
};

beforeEach(() => {
  workoutsRows = [];
  profileRows = [];
  nextId = 1;

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: createMemoryStorage(),
  });

  (db as unknown as Record<string, unknown>).transaction = async (
    _mode: string,
    ...args: unknown[]
  ) => {
    const fn = args[args.length - 1] as () => Promise<unknown>;
    return fn();
  };

  (db as unknown as Record<string, unknown>).workouts = {
    toArray: async () => workoutsRows.map((w) => ({ ...w })),
    clear: async () => {
      workoutsRows = [];
    },
    bulkAdd: async (items: Workout[]) => {
      for (const item of items) {
        const assigned = item.id != null ? item.id : nextId++;
        workoutsRows.push({ ...item, id: assigned });
      }
      return nextId - 1;
    },
    bulkPut: async (items: Workout[]) => {
      for (const item of items) {
        const assigned = item.id != null ? item.id : nextId++;
        workoutsRows.push({ ...item, id: assigned });
      }
      return nextId - 1;
    },
    put: async (item: Workout) => {
      const assigned = item.id != null ? item.id : nextId++;
      const idx = workoutsRows.findIndex((w) => w.id === assigned);
      const next = { ...item, id: assigned };
      if (idx >= 0) workoutsRows[idx] = next;
      else workoutsRows.push(next);
      return assigned;
    },
    count: async () => workoutsRows.length,
  };

  (db as unknown as Record<string, unknown>).userProfile = {
    toArray: async () => profileRows.map((p) => ({ ...p })),
    put: async (p: UserProfile) => {
      const idx = profileRows.findIndex((x) => x.id === p.id);
      if (idx >= 0) profileRows[idx] = { ...p };
      else profileRows.push({ ...p });
      return p.id;
    },
    get: async (id: string) => profileRows.find((p) => p.id === id),
    clear: async () => {
      profileRows = [];
    },
    count: async () => profileRows.length,
  };
});

afterEach(() => {
  (db as unknown as Record<string, unknown>).workouts = origWorkouts;
  (db as unknown as Record<string, unknown>).userProfile = origUserProfile;
  (db as unknown as Record<string, unknown>).transaction = origTransaction;

  if (origLocalStorageDescriptor) {
    Object.defineProperty(globalThis, 'localStorage', origLocalStorageDescriptor);
  } else {
    delete (globalThis as unknown as Record<string, unknown>).localStorage;
  }
});

test('exportBackup dan importBackup (mode replace): round-trip data sesi, profil, jadwal, dan preferensi', async () => {
  const ts = Date.UTC(2026, 10, 10, 6, 0);
  workoutsRows.push({
    id: 1,
    date: ts,
    source: 'manual',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 1800,
    avgPaceSecPerKm: 360,
    avgHr: 145,
    maxHr: 160,
    avgCadence: 170,
    elevationGain: 15,
    rpe: 4,
    trimp: 52,
    efficiencyFactor: 1.15,
    laps: [],
    note: 'Lari pagi ringan',
  });
  profileRows.push({ ...BASE_PROFILE });
  localStorage.setItem('laju_plan_mode_v1', 'progressive5k');

  const json = await exportBackup();
  await clearAll();
  assert.equal(workoutsRows.length, 0);
  assert.equal(profileRows.length, 0);
  assert.equal(localStorage.getItem('laju_plan_mode_v1'), null);

  const restored = await importBackup(json, 'replace');
  assert.equal(restored.workouts, 1);
  assert.equal(restored.skipped, 0);
  assert.equal(restored.profile, true);
  assert.equal(restored.schedule, true);
  assert.equal(restored.prefs, true);
  assert.equal(workoutsRows.length, 1);
  assert.equal(workoutsRows[0].note, 'Lari pagi ringan');
  assert.equal(profileRows[0].maxHr, 185);
  assert.equal(localStorage.getItem('laju_plan_mode_v1'), 'progressive5k');
});

test('importBackup mode merge: lewati sesi duplikat dan tambah sesi baru', async () => {
  const baseDate = Date.UTC(2026, 10, 10, 6, 0);
  workoutsRows.push({
    id: 10,
    date: baseDate,
    source: 'fit',
    workoutType: 'easy',
    distanceKm: 6,
    durationSec: 2100,
    avgPaceSecPerKm: 350,
    avgHr: 148,
    maxHr: 162,
    avgCadence: null,
    elevationGain: null,
    rpe: null,
    laps: [],
  });

  const payload = JSON.stringify({
    app: 'LAJU',
    version: 3,
    workouts: [
      {
        date: baseDate + 60_000, // selisih 1 menit, jarak sama → duplikat
        source: 'gpx',
        workoutType: 'easy',
        distanceKm: 6.02,
        durationSec: 2105,
        avgPaceSecPerKm: 350,
        avgHr: null,
        maxHr: null,
        avgCadence: null,
        elevationGain: null,
        rpe: null,
        laps: [],
      },
      {
        date: baseDate + 86_400_000, // hari berikutnya → sesi baru
        source: 'manual',
        workoutType: 'long_run',
        distanceKm: 10,
        durationSec: 3600,
        avgPaceSecPerKm: 360,
        avgHr: 150,
        maxHr: null,
        avgCadence: null,
        elevationGain: null,
        rpe: 5,
        laps: [],
      },
    ],
    userProfile: [BASE_PROFILE],
  });

  const res = await importBackup(payload, 'merge');
  assert.equal(res.workouts, 1);
  assert.equal(workoutsRows.length, 2);
  assert.equal(res.profile, true);
});

test('importBackup menolak JSON rusak dan format cadangan tidak valid', async () => {
  await assert.rejects(importBackup('{bukan json'), /JSON yang valid/);
  await assert.rejects(
    importBackup(JSON.stringify({ app: 'UNKNOWN', workouts: [] })),
    /cadangan tidak valid/,
  );
});

test('migrateLegacyDatabase mencatat APP_SCHEMA_VERSION di localStorage', async () => {
  await migrateLegacyDatabase();
  assert.equal(localStorage.getItem(DB_SCHEMA_VERSION_KEY), String(APP_SCHEMA_VERSION));
});

test('editWorkout memperbarui metrik sesi manual dan menolak input tidak valid / edit jarak sesi impor', async () => {
  const manual: Workout = {
    id: 7,
    date: Date.UTC(2026, 10, 11, 6, 0),
    source: 'manual',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 1800,
    avgPaceSecPerKm: 360,
    avgHr: 142,
    maxHr: 156,
    avgCadence: null,
    elevationGain: null,
    rpe: 4,
    laps: [{ km: 1, paceSec: 360, avgHr: 140 }],
  };
  workoutsRows.push(manual);

  const edited = await editWorkout(
    manual,
    {
      date: manual.date,
      distanceKm: 8,
      durationSec: 2640,
      rpe: 6,
      workoutType: 'tempo',
      note: 'Tempo stabil',
      shoeId: 'shoe-1',
    },
    BASE_PROFILE,
  );
  assert.equal(edited.id, 7);
  assert.equal(edited.source, 'manual');
  assert.equal(edited.laps.length, 1);
  assert.equal(edited.avgPaceSecPerKm, 330);
  assert.equal(edited.workoutType, 'tempo');
  assert.ok(edited.trimp != null && edited.trimp > 0);
  assert.ok(edited.efficiencyFactor != null && edited.efficiencyFactor > 0);

  await assert.rejects(
    editWorkout(
      manual,
      {
        date: manual.date,
        distanceKm: 0,
        durationSec: 1800,
        rpe: 4,
        workoutType: 'easy',
        note: '',
      },
      BASE_PROFILE,
    ),
    /Jarak harus/,
  );

  await assert.rejects(
    editWorkout(
      manual,
      {
        date: manual.date,
        distanceKm: 5,
        durationSec: 300, // 60 s/km < 120 s/km
        rpe: 4,
        workoutType: 'easy',
        note: '',
      },
      BASE_PROFILE,
    ),
    /Pace tidak masuk akal/,
  );

  const imported: Workout = { ...manual, id: 8, source: 'fit' };
  await assert.rejects(
    editWorkout(
      imported,
      {
        date: imported.date,
        distanceKm: 6,
        durationSec: 1800,
        rpe: 5,
        workoutType: 'easy',
        note: '',
      },
      BASE_PROFILE,
    ),
    /tidak dapat diubah/,
  );
});
