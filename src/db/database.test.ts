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
import { loadScheduleState, saveScheduleState } from '../plans/scheduleStore.ts';
import { loadCustomPrograms, saveCustomProgram } from '../plans/customProgramStore.ts';
import { importCustomProgramJson } from '../plans/customProgramModel.ts';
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
const origCustomPrograms = db.customPrograms;
const origAchievements = db.achievements;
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
  (db as unknown as Record<string, unknown>).customPrograms = origCustomPrograms;
  (db as unknown as Record<string, unknown>).achievements = origAchievements;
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
  localStorage.setItem(
    'laju_achievements_v1',
    JSON.stringify([
      {
        id: 'single_distance',
        level: 2,
        unlockedAt: ts,
        levelUnlockedAt: { 1: ts - 1000, 2: ts },
        notifiedLevel: 2,
      },
    ]),
  );

  const importedProg = importCustomProgramJson(
    JSON.stringify({
      id: 'prog-notes-backup',
      name: 'Program Catatan',
      level: 'beginner',
      goalType: 'fitness',
      totalWeeks: 1,
      restDays: [1, 4],
      startDate: '2026-12-07',
      weeks: [
        {
          weekNumber: 1,
          theme: 'Minggu 1',
          isDeload: false,
          days: [
            { dayOfWeek: 1, sessionType: 'rest', title: 'Rest' },
            {
              dayOfWeek: 2,
              sessionType: 'easy_z2',
              title: 'Easy Z2',
              durationMin: 30,
              distanceKm: 4,
              notes: 'Teknik Napas: Pola ritmis 3:3. Kadens & Postur: Bahu rileks.',
            },
            { dayOfWeek: 3, sessionType: 'rest', title: 'Rest' },
            { dayOfWeek: 4, sessionType: 'rest', title: 'Rest' },
            { dayOfWeek: 5, sessionType: 'rest', title: 'Rest' },
            { dayOfWeek: 6, sessionType: 'rest', title: 'Rest' },
            { dayOfWeek: 0, sessionType: 'rest', title: 'Rest' },
          ],
        },
      ],
    }),
  );
  await saveCustomProgram(importedProg);
  saveScheduleState({
    days: [0, 2, 3, 5, 6],
    shift: 0,
    overrides: {},
    done: {},
    customSessions: [
      {
        id: 'cs-note-1',
        weekNo: 1,
        phase: 'base',
        kind: 'recovery',
        name: 'Easy Pagi',
        steps: ['30 menit easy'],
        date: '2026-12-08',
        baseDate: '2026-12-08',
        distanceKm: 4,
        durationMin: 30,
        zone: 'easy',
        hr: [138, 151],
        note: 'Eksekusi: Lari santai Z2. Teknik Napas: Pola 3:3.',
      },
    ],
  });

  const json = await exportBackup();
  await clearAll();
  assert.equal(workoutsRows.length, 0);
  assert.equal(profileRows.length, 0);
  assert.equal(localStorage.getItem('laju_plan_mode_v1'), null);
  assert.equal(localStorage.getItem('laju_achievements_v1'), null);
  assert.equal((await loadCustomPrograms()).length, 0);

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
  assert.deepEqual(JSON.parse(localStorage.getItem('laju_achievements_v1') || '[]'), [
    {
      id: 'single_distance',
      level: 2,
      unlockedAt: ts,
      levelUnlockedAt: { 1: ts - 1000, 2: ts },
      notifiedLevel: 2,
    },
  ]);

  const restoredSchedule = loadScheduleState();
  assert.equal(
    restoredSchedule.customSessions?.[0]?.note,
    'Eksekusi: Lari santai Z2. Teknik Napas: Pola 3:3.',
  );
  const restoredPrograms = await loadCustomPrograms();
  assert.equal(restoredPrograms.length, 1);
  const tuesday = restoredPrograms[0].weeks[0].days.find((d) => d.dayOfWeek === 2);
  assert.equal(tuesday?.notes, 'Teknik Napas: Pola ritmis 3:3. Kadens & Postur: Bahu rileks.');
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

test('importBackup menolak JSON rusak, format cadangan tidak valid, dan berkas yang seluruh sesinya korup', async () => {
  await assert.rejects(importBackup('{bukan json'), /JSON yang valid/);
  await assert.rejects(
    importBackup(JSON.stringify({ app: 'UNKNOWN', workouts: [] })),
    /cadangan tidak valid/,
  );
  await assert.rejects(
    importBackup(JSON.stringify({ app: 'LAJU', workouts: [{ invalid: true }] })),
    /gagal dibaca atau tidak valid/,
  );
});

test('migrateLegacyDatabase mencatat APP_SCHEMA_VERSION = 5 di localStorage', async () => {
  await migrateLegacyDatabase();
  assert.equal(APP_SCHEMA_VERSION, 5);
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
    /Jarak dan durasi sesi impor tidak dapat diubah/,
  );
});

test('editWorkout: sesi impor pace 25:00/km boleh edit RPE & catatan, tolak edit jarak/durasi, sesi manual pace luar rentang tetap ditolak', async () => {
  const slowImported: Workout = {
    id: 21,
    date: Date.UTC(2026, 10, 12, 6, 0),
    source: 'gpx',
    workoutType: 'easy',
    distanceKm: 4,
    durationSec: 6000, // 1500 dtk/km = 25:00 /km (di luar 2:00–20:00 /km)
    avgPaceSecPerKm: 1500,
    avgHr: 132,
    maxHr: 148,
    avgCadence: 155,
    elevationGain: 80,
    rpe: null,
    laps: [{ km: 1, paceSec: 1500, avgHr: 130 }],
  };
  workoutsRows.push(slowImported);

  const updated = await editWorkout(
    slowImported,
    {
      date: slowImported.date,
      distanceKm: 4,
      durationSec: 6000,
      rpe: 6,
      workoutType: 'easy',
      note: 'Trail jalan menanjak',
    },
    BASE_PROFILE,
  );
  assert.equal(updated.rpe, 6);
  assert.equal(updated.note, 'Trail jalan menanjak');
  assert.equal(updated.avgPaceSecPerKm, 1500);

  await assert.rejects(
    editWorkout(
      slowImported,
      {
        date: slowImported.date,
        distanceKm: 5,
        durationSec: 6000,
        rpe: 6,
        workoutType: 'easy',
        note: '',
      },
      BASE_PROFILE,
    ),
    /Jarak dan durasi sesi impor tidak dapat diubah/,
  );

  const manual: Workout = {
    id: 22,
    date: Date.UTC(2026, 10, 13, 6, 0),
    source: 'manual',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 1800,
    avgPaceSecPerKm: 360,
    avgHr: null,
    maxHr: null,
    avgCadence: null,
    elevationGain: null,
    rpe: 5,
    laps: [],
  };
  workoutsRows.push(manual);

  await assert.rejects(
    editWorkout(
      manual,
      {
        date: manual.date,
        distanceKm: 4,
        durationSec: 6000, // 25:00/km -> harus ditolak untuk sesi manual
        rpe: 5,
        workoutType: 'easy',
        note: '',
      },
      BASE_PROFILE,
    ),
    /Pace tidak masuk akal/,
  );
});

test('importBackup mode replace: kegagalan db.customPrograms.clear() melempar error dan mengembalikan semua data lama', async () => {
  const ts = Date.UTC(2026, 10, 10, 6, 0);
  workoutsRows.push({
    id: 1,
    date: ts,
    source: 'manual',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 1800,
    avgPaceSecPerKm: 360,
    avgHr: 140,
    maxHr: 155,
    avgCadence: null,
    elevationGain: null,
    rpe: 4,
    laps: [],
    note: 'Sesi lama harus aman',
  });
  profileRows.push({ ...BASE_PROFILE, maxHr: 188 });

  const oldProg = importCustomProgramJson(
    JSON.stringify({
      id: 'prog-lama',
      name: 'Program Lama',
      level: 'beginner',
      goalType: 'fitness',
      totalWeeks: 1,
      restDays: [1, 4],
      startDate: '2026-12-07',
      weeks: [{ weekNumber: 1, theme: 'M1', isDeload: false, days: [{ dayOfWeek: 1, sessionType: 'rest', title: 'Rest' }] }],
    }),
  );
  await saveCustomProgram(oldProg);
  localStorage.setItem('laju_plan_mode_v1', 'progressive5k');
  saveScheduleState({
    days: [2, 4, 6],
    shift: 0,
    overrides: {},
    done: {},
    programTitle: 'Jadwal Lama',
  });

  let programRows = [oldProg];
  let achievementRows = [
    {
      id: 'single_distance',
      level: 1,
      unlockedAt: ts,
      levelUnlockedAt: { 1: ts },
      notifiedLevel: 1,
    },
  ];
  localStorage.setItem('laju_achievements_v1', JSON.stringify(achievementRows));

  (db as unknown as Record<string, unknown>).achievements = {
    toArray: async () => [...achievementRows],
    clear: async () => {
      achievementRows = [];
    },
    bulkPut: async (items: typeof achievementRows) => {
      achievementRows = [...items];
    },
  };
  (db as unknown as Record<string, unknown>).customPrograms = {
    toArray: async () => [...programRows],
    clear: async () => {
      throw new Error('IndexedDB customPrograms.clear gagal');
    },
    bulkPut: async (items: typeof programRows) => {
      programRows = [...items];
    },
  };

  const incomingPayload = JSON.stringify({
    app: 'LAJU',
    version: 3,
    workouts: [
      {
        date: ts + 86_400_000,
        source: 'manual',
        workoutType: 'tempo',
        distanceKm: 10,
        durationSec: 3000,
        avgPaceSecPerKm: 300,
        laps: [],
      },
    ],
    userProfile: [{ ...BASE_PROFILE, maxHr: 199 }],
    schedule: { days: [1, 3, 5], shift: 0, overrides: {}, done: {}, programTitle: 'Jadwal Baru' },
    prefs: { laju_plan_mode_v1: 'nike5k' },
    achievements: [],
    customPrograms: [
      {
        id: 'prog-baru',
        name: 'Program Baru',
        level: 'intermediate',
        goalType: '10k',
        totalWeeks: 1,
        restDays: [1, 4],
        startDate: '2026-12-14',
        weeks: [{ weekNumber: 1, theme: 'M1', isDeload: false, days: [{ dayOfWeek: 1, sessionType: 'rest', title: 'Rest' }] }],
      },
    ],
  });

  await assert.rejects(importBackup(incomingPayload, 'replace'), /customPrograms\.clear gagal/);

  // Seluruh data lama di IndexedDB dan localStorage tetap utuh
  assert.equal(workoutsRows.length, 1);
  assert.equal(workoutsRows[0].note, 'Sesi lama harus aman');
  assert.equal(profileRows[0].maxHr, 188);
  assert.equal(achievementRows.length, 1);
  assert.equal(programRows.length, 1);
  assert.equal(programRows[0].id, oldProg.id);
  assert.equal(localStorage.getItem('laju_plan_mode_v1'), 'progressive5k');
  assert.equal(loadScheduleState().programTitle, 'Jadwal Lama');
  assert.equal((await loadCustomPrograms())[0].id, oldProg.id);
});

test('importBackup mode replace: kegagalan penulisan localStorage di tengah restore memicu rollback penuh', async () => {
  const ts = Date.UTC(2026, 10, 10, 6, 0);
  workoutsRows.push({
    id: 1,
    date: ts,
    source: 'manual',
    workoutType: 'easy',
    distanceKm: 6,
    durationSec: 2100,
    avgPaceSecPerKm: 350,
    avgHr: 145,
    maxHr: 160,
    avgCadence: null,
    elevationGain: null,
    rpe: 4,
    laps: [],
    note: 'Sesi sebelum rollback',
  });
  profileRows.push({ ...BASE_PROFILE, maxHr: 186 });

  const oldProg = importCustomProgramJson(
    JSON.stringify({
      id: 'prog-awal',
      name: 'Program Awal',
      level: 'beginner',
      goalType: '5k',
      totalWeeks: 1,
      restDays: [1, 4],
      startDate: '2026-12-07',
      weeks: [{ weekNumber: 1, theme: 'M1', isDeload: false, days: [{ dayOfWeek: 1, sessionType: 'rest', title: 'Rest' }] }],
    }),
  );
  await saveCustomProgram(oldProg);
  localStorage.setItem('laju_plan_mode_v1', 'progressive5k');
  saveScheduleState({
    days: [2, 4, 6],
    shift: 0,
    overrides: {},
    done: {},
    programTitle: 'Jadwal Awal',
  });

  let programRows = [oldProg];
  (db as unknown as Record<string, unknown>).customPrograms = {
    toArray: async () => [...programRows],
    clear: async () => {
      programRows = [];
    },
    bulkPut: async (items: typeof programRows) => {
      programRows = [...items];
    },
  };

  // Simulasikan QuotaExceededError tepat saat menulis kunci custom programs di localStorage
  const origSetItem = localStorage.setItem.bind(localStorage);
  let failOnce = true;
  localStorage.setItem = (key: string, value: string) => {
    if (failOnce && key === 'laju_custom_programs_v1') {
      failOnce = false;
      throw new Error('QuotaExceededError: Penyimpanan penuh');
    }
    return origSetItem(key, value);
  };

  const incomingPayload = JSON.stringify({
    app: 'LAJU',
    version: 3,
    workouts: [
      {
        date: ts + 86_400_000,
        source: 'manual',
        workoutType: 'tempo',
        distanceKm: 12,
        durationSec: 3600,
        avgPaceSecPerKm: 300,
        laps: [],
      },
    ],
    userProfile: [{ ...BASE_PROFILE, maxHr: 201 }],
    schedule: { days: [1, 3, 5], shift: 0, overrides: {}, done: {}, programTitle: 'Jadwal Pengganti' },
    prefs: { laju_plan_mode_v1: 'nike5k' },
    customPrograms: [
      {
        id: 'prog-gagal',
        name: 'Program Gagal',
        level: 'advanced',
        goalType: '21k',
        totalWeeks: 1,
        restDays: [1, 4],
        startDate: '2026-12-14',
        weeks: [{ weekNumber: 1, theme: 'M1', isDeload: false, days: [{ dayOfWeek: 1, sessionType: 'rest', title: 'Rest' }] }],
      },
    ],
  });

  await assert.rejects(importBackup(incomingPayload, 'replace'), /QuotaExceededError/);

  assert.equal(workoutsRows.length, 1);
  assert.equal(workoutsRows[0].note, 'Sesi sebelum rollback');
  assert.equal(profileRows[0].maxHr, 186);
  assert.equal(programRows.length, 1);
  assert.equal(programRows[0].id, oldProg.id);
  assert.equal(localStorage.getItem('laju_plan_mode_v1'), 'progressive5k');
  assert.equal(loadScheduleState().programTitle, 'Jadwal Awal');
  assert.equal((await loadCustomPrograms())[0].id, oldProg.id);
});

test('exportBackup & importBackup round-trip serta rollback mencakup laju.daily_sleep_v2 dan kunci laju.raceday.*', async () => {
  profileRows.push({ ...BASE_PROFILE });
  localStorage.setItem('laju.daily_sleep_v2', '{"2026-12-14":"kurang"}');
  localStorage.setItem('laju.raceday.checklist.2026-12-20', '{"hydration":true}');
  localStorage.setItem('laju.raceday.welcomed.2026-12-20', '1');

  const json = await exportBackup();
  await clearAll();
  assert.equal(localStorage.getItem('laju.daily_sleep_v2'), null);
  assert.equal(localStorage.getItem('laju.raceday.checklist.2026-12-20'), null);
  assert.equal(localStorage.getItem('laju.raceday.welcomed.2026-12-20'), null);

  const ok = await importBackup(json, 'replace');
  assert.equal(ok.prefs, true);
  assert.equal(localStorage.getItem('laju.daily_sleep_v2'), '{"2026-12-14":"kurang"}');
  assert.equal(localStorage.getItem('laju.raceday.checklist.2026-12-20'), '{"hydration":true}');
  assert.equal(localStorage.getItem('laju.raceday.welcomed.2026-12-20'), '1');

  // Kegagalan di tengah restore harus me-rollback kunci baru dan mengembalikan kunci lama
  const origSetItem = localStorage.setItem.bind(localStorage);
  let failChecklist = true;
  localStorage.setItem = (key: string, value: string) => {
    if (failChecklist && key === 'laju.raceday.checklist.2027-01-10') {
      failChecklist = false;
      throw new Error('QuotaExceededError: checklist gagal');
    }
    return origSetItem(key, value);
  };

  const failingBackup = JSON.stringify({
    app: 'LAJU',
    version: 3,
    workouts: [],
    userProfile: [{ ...BASE_PROFILE, maxHr: 192 }],
    prefs: {
      'laju.daily_sleep_v2': '{"2027-01-10":"pendek"}',
      'laju.raceday.welcomed.2027-01-10': '1',
      'laju.raceday.checklist.2027-01-10': '{"shoes":true}',
    },
  });

  await assert.rejects(importBackup(failingBackup, 'replace'), /QuotaExceededError/);
  assert.equal(localStorage.getItem('laju.daily_sleep_v2'), '{"2026-12-14":"kurang"}');
  assert.equal(localStorage.getItem('laju.raceday.checklist.2026-12-20'), '{"hydration":true}');
  assert.equal(localStorage.getItem('laju.raceday.welcomed.2027-01-10'), null);
  assert.equal(localStorage.getItem('laju.raceday.checklist.2027-01-10'), null);
});

test('migrateLegacyDatabase melempar error saat db.open() gagal dan mereset migrationPromise agar panggilan berikutnya bisa retry', async () => {
  const origIdbDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const origOpen = db.open;
  let attempts = 0;

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {},
  });
  (db as unknown as Record<string, unknown>).open = async () => {
    attempts += 1;
    if (attempts === 1) {
      throw new Error('IndexedDB open gagal sementara');
    }
    return db;
  };
  profileRows.push({ ...BASE_PROFILE });

  try {
    await assert.rejects(migrateLegacyDatabase(), /IndexedDB open gagal sementara/);
    assert.equal(localStorage.getItem('laju_db_migrated_v1'), null);

    await migrateLegacyDatabase();
    assert.equal(attempts, 2);
    assert.equal(localStorage.getItem('laju_db_migrated_v1'), '1');
    assert.equal(localStorage.getItem(DB_SCHEMA_VERSION_KEY), String(APP_SCHEMA_VERSION));
  } finally {
    (db as unknown as Record<string, unknown>).open = origOpen;
    if (origIdbDescriptor) {
      Object.defineProperty(globalThis, 'indexedDB', origIdbDescriptor);
    } else {
      delete (globalThis as unknown as Record<string, unknown>).indexedDB;
    }
  }
});

test('editWorkout menyimpan dan menghapus linkedScheduleId serta sessionPatternOverride pada sesi impor maupun manual', async () => {
  const imported: Workout = {
    id: 31,
    date: Date.UTC(2026, 11, 10, 6, 0),
    source: 'fit',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 2100,
    avgPaceSecPerKm: 420,
    avgHr: 147,
    maxHr: 175,
    avgCadence: 169,
    elevationGain: 10,
    rpe: 4,
    laps: [],
    linkedScheduleId: null,
  };
  workoutsRows.push(imported);

  const linked = await editWorkout(
    imported,
    {
      date: imported.date,
      distanceKm: 5,
      durationSec: 2100,
      rpe: 4,
      workoutType: 'easy',
      note: '',
      linkedScheduleId: 'w2-strides',
      sessionPatternOverride: 'easy_strides',
    },
    BASE_PROFILE,
  );
  assert.equal(linked.linkedScheduleId, 'w2-strides');
  assert.equal(linked.sessionPatternOverride, 'easy_strides');
  assert.equal(workoutsRows[0].linkedScheduleId, 'w2-strides');
  assert.equal(workoutsRows[0].sessionPatternOverride, 'easy_strides');

  const cleared = await editWorkout(
    linked,
    {
      date: linked.date,
      distanceKm: 5,
      durationSec: 2100,
      rpe: 4,
      workoutType: 'easy',
      note: '',
      linkedScheduleId: null,
      sessionPatternOverride: null,
    },
    BASE_PROFILE,
  );
  assert.equal(cleared.linkedScheduleId, undefined);
  assert.equal(cleared.sessionPatternOverride, undefined);

  // Mengubah workoutType ke interval saat masih membawa override lama (easy_strides) harus sinkron ke 'interval'
  const staleLinked: Workout = {
    ...imported,
    id: 32,
    workoutType: 'easy',
    linkedScheduleId: 'w2-strides',
    sessionPatternOverride: 'easy_strides',
  };
  workoutsRows.push(staleLinked);
  const changedToInterval = await editWorkout(
    staleLinked,
    {
      date: staleLinked.date,
      distanceKm: staleLinked.distanceKm,
      durationSec: staleLinked.durationSec,
      rpe: 7,
      workoutType: 'interval',
      note: '',
      linkedScheduleId: 'w2-strides',
      sessionPatternOverride: 'easy_strides',
    },
    BASE_PROFILE,
  );
  assert.equal(changedToInterval.workoutType, 'interval');
  assert.equal(changedToInterval.sessionPatternOverride, 'interval');
});

test('exportBackup menyertakan schemaVersion: 3 dan version: 3; importBackup merge melaporkan ditambah/diperbarui/duplikat', async () => {
  const baseDate = Date.UTC(2026, 11, 20, 6, 0, 0);
  const existingRun: Workout = {
    id: 1,
    date: baseDate,
    source: 'fit',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 2400,
    avgPaceSecPerKm: 480,
    avgHr: 145,
    maxHr: 160,
    avgCadence: 164,
    elevationGain: 10,
    rpe: 5,
    laps: [],
    parserVersion: 2,
  };
  const sameRun: Workout = {
    id: 2,
    date: baseDate + 86_400_000,
    source: 'manual',
    workoutType: 'tempo',
    distanceKm: 6,
    durationSec: 2520,
    avgPaceSecPerKm: 420,
    avgHr: 162,
    maxHr: 175,
    avgCadence: 172,
    elevationGain: null,
    rpe: 7,
    laps: [],
    parserVersion: 3,
  };
  workoutsRows.push(existingRun, sameRun);

  const exportedJson = await exportBackup();
  const exported = JSON.parse(exportedJson) as Record<string, unknown>;
  assert.equal(exported.schemaVersion, 3);
  assert.equal(exported.version, 3);

  const backupPayload = JSON.stringify({
    app: 'laju',
    schemaVersion: 3,
    version: 3,
    workouts: [
      // Duplikat dgn parserVersion lebih tinggi -> updated (1)
      {
        ...existingRun,
        id: undefined,
        date: baseDate + 60_000, // +1 menit (<= 2 menit)
        distanceKm: 5.05, // +0,05 km (<= 0,1 km)
        parserVersion: 3,
        avgCadence: 166,
      },
      // Duplikat dgn parserVersion sama -> duplicates (1)
      {
        ...sameRun,
        id: undefined,
        date: baseDate + 86_400_000 + 30_000,
        distanceKm: 6.02,
        parserVersion: 3,
      },
      // Sesi baru -> workouts/added (1)
      {
        ...sameRun,
        id: undefined,
        date: baseDate + 2 * 86_400_000,
        distanceKm: 8,
        durationSec: 3600,
        avgPaceSecPerKm: 450,
        isUnscheduled: true,
      },
    ],
  });

  const res = await importBackup(backupPayload, 'merge');
  assert.equal(res.workouts, 1);
  assert.equal(res.updated, 1);
  assert.equal(res.duplicates, 1);

  const freeSaved = workoutsRows.find((w) => w.distanceKm === 8);
  assert.ok(freeSaved);
  assert.equal(freeSaved.isUnscheduled, true);
  assert.equal(freeSaved.linkedScheduleId, undefined);
});

test('editWorkout memperbarui HR/kadens/catatan lari bebas, hitung ulang TRIMP/pace, dan jaga isUnscheduled', async () => {
  const freeRun: Workout = {
    id: 40,
    date: Date.UTC(2026, 11, 21, 6, 0, 0),
    source: 'manual',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 2500,
    avgPaceSecPerKm: 500,
    avgHr: null,
    maxHr: null,
    avgCadence: null,
    elevationGain: null,
    rpe: 4,
    laps: [],
    isUnscheduled: true,
    linkedScheduleId: null,
  };
  workoutsRows.push(freeRun);

  const edited = await editWorkout(
    freeRun,
    {
      date: freeRun.date + 3_600_000,
      distanceKm: 6,
      durationSec: 2700,
      avgHr: 148,
      maxHr: 164,
      avgCadence: 168,
      rpe: 5,
      workoutType: 'tempo',
      note: 'Lari sore bebas',
      linkedScheduleId: 'should-not-link',
    },
    BASE_PROFILE,
  );
  assert.equal(edited.distanceKm, 6);
  assert.equal(edited.durationSec, 2700);
  assert.equal(edited.avgPaceSecPerKm, 450);
  assert.equal(edited.avgHr, 148);
  assert.equal(edited.maxHr, 164);
  assert.equal(edited.avgCadence, 168);
  assert.equal(edited.note, 'Lari sore bebas');
  assert.equal(edited.isUnscheduled, true);
  assert.equal(edited.linkedScheduleId, null);
  assert.ok(edited.trimp != null && edited.trimp > 0);
});




