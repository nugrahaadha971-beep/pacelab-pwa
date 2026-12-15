import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isDuplicate,
  mergeWorkouts,
  normalizeAchievements,
  normalizeProfile,
  normalizeWorkout,
  parseBackup,
  PREF_KEYS,
} from './validate.ts';

const W = { date: 1_700_000_000_000, source: 'fit', workoutType: 'easy', distanceKm: 5, durationSec: 1500 };
const P = { id: 'default', age: 30, restingHr: 55, maxHr: 187, targetDistance: '10K', targetRaceDate: 0, targetTimeSec: 3000 };

test('normalizeWorkout: field minimal diterima, pace dihitung, laps default kosong', () => {
  const w = normalizeWorkout(W);
  assert.ok(w);
  assert.equal(w.avgPaceSecPerKm, 300);
  assert.deepEqual(w.laps, []);
  assert.equal(w.avgHr, null);

  const walk = normalizeWorkout({ ...W, workoutType: 'walk' });
  assert.equal(walk?.workoutType, 'walk');
});

test('normalizeWorkout: tolak jarak ≤ 0, jenis tidak dikenal, dan bukan objek', () => {
  assert.equal(normalizeWorkout({ ...W, distanceKm: 0 }), null);
  assert.equal(normalizeWorkout({ ...W, workoutType: 'yoga' }), null);
  assert.equal(normalizeWorkout('x'), null);
});

test('normalizeWorkout: catatan dan lap valid dipertahankan, lap rusak dibuang', () => {
  const w = normalizeWorkout({ ...W, note: 'tes', laps: [{ km: 1, paceSec: 300, avgHr: 140 }, { km: 'x' }] });
  assert.equal(w?.note, 'tes');
  assert.equal(w?.laps.length, 1);
  assert.equal(w?.laps[0].avgHr, 140);
});

test('normalizeProfile: Max HR harus > Resting HR; weeklyTargetKm opsional', () => {
  assert.equal(normalizeProfile({ ...P, maxHr: 50 }), null);
  assert.equal(normalizeProfile(P)?.weeklyTargetKm, undefined);
  assert.equal(normalizeProfile({ ...P, weeklyTargetKm: 40 })?.weeklyTargetKm, 40);
});

test('parseBackup: tolak berkas asing; terima LAJU maupun cadangan pacelab lama; hitung sesi yang dilewati; profil dari array', () => {
  assert.throws(() => parseBackup({ app: 'lain', workouts: [] }), /tidak valid/);
  const r = parseBackup({ app: 'LAJU', workouts: [W, { bad: true }], userProfile: [P] });
  assert.equal(r.workouts.length, 1);
  assert.equal(r.skipped, 1);
  assert.equal(r.profile?.age, 30);
  assert.equal(r.achievements, null);

  const legacy = parseBackup({ app: 'pacelab', workouts: [W] });
  assert.equal(legacy.workouts.length, 1);
});

test('normalizeAchievements & parseBackup: memvalidasi badge bertingkat, migrasi ID lama, dan kompatibel dengan cadangan tanpa achievements', () => {
  const normalized = normalizeAchievements([
    {
      id: 'single_distance',
      level: 2,
      unlockedAt: 1_700_000_005_000,
      levelUnlockedAt: { 1: 1_700_000_000_000, 2: 1_700_000_005_000 },
      notifiedLevel: 1,
    },
    // Duplikat ID lama (5k_club -> single_distance Lv.2, notified: true -> notifiedLevel 2) harus digabung
    { id: '5k_club', unlockedAt: 1_700_000_001_000, notified: true },
    { id: '100km_total', unlockedAt: 1_700_000_002_000, notified: true },
    { id: 'invalid_badge', unlockedAt: 1_700_000_000_000, notified: false },
  ]);
  assert.equal(normalized?.length, 2);
  const single = normalized?.find((r) => r.id === 'single_distance');
  const total = normalized?.find((r) => r.id === 'total_distance');
  assert.equal(single?.level, 2);
  assert.equal(single?.notifiedLevel, 2);
  assert.equal(total?.level, 3);
  assert.equal(total?.notifiedLevel, 3);

  const parsed = parseBackup({
    app: 'LAJU',
    workouts: [],
    achievements: [
      {
        id: 'total_distance',
        level: 4,
        unlockedAt: 1_700_000_000_000,
        levelUnlockedAt: { 4: 1_700_000_000_000 },
        notifiedLevel: 3,
      },
    ],
  });
  assert.equal(parsed.achievements?.length, 1);
  assert.equal(parsed.achievements?.[0].id, 'total_distance');
  assert.equal(parsed.achievements?.[0].level, 4);
  assert.equal(parsed.achievements?.[0].notifiedLevel, 3);
});

test('isDuplicate: toleransi 2 menit dan 0,1 km', () => {
  const ex = [{ date: 1_000_000, distanceKm: 5 }];
  assert.equal(isDuplicate(ex, { date: 1_000_000 + 60_000, distanceKm: 5.05 }), true);
  assert.equal(isDuplicate(ex, { date: 1_000_000 + 300_000, distanceKm: 5 }), false);
  assert.equal(isDuplicate(ex, { date: 1_000_000, distanceKm: 6 }), false);
});

test('normalizeProfile: menerima sex male/female dan mengabaikan nilai tidak dikenal', () => {
  assert.equal(normalizeProfile({ ...P, sex: 'female' })?.sex, 'female');
  assert.equal(normalizeProfile({ ...P, sex: 'male' })?.sex, 'male');
  assert.equal(normalizeProfile({ ...P, sex: 'other' })?.sex, undefined);
});

test('parseBackup membaca prefs (baru & lama) dan membuang kunci asing di luar daftar putih', () => {
  const r = parseBackup({
    app: 'LAJU',
    workouts: [],
    prefs: { laju_shoes_v1: '[]', laju_k5_v1: '00:25:00', unknown_secret_key: 'RAHASIA', x: 1 },
  });
  assert.deepEqual(r.prefs, { laju_shoes_v1: '[]', laju_k5_v1: '00:25:00' });

  const legacy = parseBackup({
    app: 'pacelab',
    workouts: [],
    prefs: { pacelab_shoes: '[]', 'pacelab.k5': '00:25:00', pacelab_unknown_key: 'RAHASIA', x: 1 },
  });
  assert.deepEqual(legacy.prefs, { laju_shoes_v1: '[]', laju_k5_v1: '00:25:00' });
  assert.equal(parseBackup({ app: 'LAJU', workouts: [] }).prefs, null);
});

test('PREF_KEYS sinkron dengan konstanta kunci penyimpanan', async () => {
  const { SHOES_KEY } = await import('../plans/shoeStore.ts');
  const { PLAN_MODE_KEY, MAF_ADJ_KEY } = await import('../plans/scheduleStore.ts');
  const { K5_KEY } = await import('../plans/k5Store.ts');
  assert.deepEqual([...PREF_KEYS].sort(), [SHOES_KEY, PLAN_MODE_KEY, MAF_ADJ_KEY, K5_KEY].sort());
});

test('mergeWorkouts: menggabungkan sesi baru dan melewati duplikat', () => {
  const base = normalizeWorkout(W)!;
  const dup = normalizeWorkout({ ...W, date: W.date + 60_000, distanceKm: 5.05 })!;
  const fresh = normalizeWorkout({ ...W, date: W.date + 86_400_000, distanceKm: 8 })!;
  const added = mergeWorkouts([base], [dup, fresh]);
  assert.equal(added.length, 1);
  assert.equal(added[0].distanceKm, 8);
});

test('normalizeProfile menjaga hrMethod yang valid dan membuang yang lain', () => {
  assert.equal(normalizeProfile({ ...P, hrMethod: 'hrmax' })?.hrMethod, 'hrmax');
  assert.equal(normalizeProfile({ ...P, hrMethod: 'hrr' })?.hrMethod, 'hrr');
  assert.equal(normalizeProfile({ ...P, hrMethod: 'x' })?.hrMethod, undefined);
  assert.equal(normalizeProfile(P)?.hrMethod, undefined);
});

test('normalizeProfile menerima jarak kustom valid seperti 7.7K dan menolak jarak di luar batas 0.5–250 km', () => {
  const custom = normalizeProfile({ ...P, targetDistance: '7.7K', customDistanceKm: 7.7 });
  assert.equal(custom?.targetDistance, '7.7K');
  assert.equal(custom?.customDistanceKm, 7.7);

  const numeric = normalizeProfile({ ...P, targetDistance: 7.7 });
  assert.equal(numeric?.targetDistance, '7.7K');

  assert.equal(normalizeProfile({ ...P, targetDistance: '0.2K' }), null);
  assert.equal(normalizeProfile({ ...P, targetDistance: '300K' }), null);
  assert.equal(normalizeProfile({ ...P, targetDistance: 'lomba lari' }), null);
});

test('normalizeWorkout menjaga field biomekanik, kalori, dan intervalLaps serta tetap kompatibel dengan rekor lama', () => {
  const rich = normalizeWorkout({
    ...W,
    calories: 320,
    maxCadence: 184,
    avgStepLengthM: 0.95,
    runAvgCadence: 174,
    runAvgStepLengthM: 0.97,
    runAvgHr: 146,
    runEfficiencyFactor: 1.12,
    walkPaceSecPerKm: 920,
    walkAvgHr: 118,
    laps: [{ km: 1, paceSec: 410, avgHr: 145, avgCadence: 174, avgStepLengthM: 0.97 }],
    intervalLaps: [
      { lap: 1, stepType: 'run', durationSec: 300, distanceKm: 1.0, paceSec: 300, avgHr: 162, maxHr: 181, avgCadence: 180, avgStepLengthM: 1.11, calories: 78 },
      { lap: 2, stepType: 'invalid_step', durationSec: 60, distanceKm: 0.1, paceSec: 600, avgHr: 130, maxHr: -5 },
      { lap: 'invalid' },
    ],
  });
  assert.ok(rich);
  assert.equal(rich.calories, 320);
  assert.equal(rich.maxCadence, 184);
  assert.equal(rich.avgStepLengthM, 0.95);
  assert.equal(rich.runAvgCadence, 174);
  assert.equal(rich.runAvgStepLengthM, 0.97);
  assert.equal(rich.runAvgHr, 146);
  assert.equal(rich.runEfficiencyFactor, 1.12);
  assert.equal(rich.walkPaceSecPerKm, 920);
  assert.equal(rich.walkAvgHr, 118);
  assert.equal(rich.laps[0].avgCadence, 174);
  assert.equal(rich.laps[0].avgStepLengthM, 0.97);
  assert.equal(rich.intervalLaps?.length, 2);
  assert.equal(rich.intervalLaps?.[0].stepType, 'run');
  assert.equal(rich.intervalLaps?.[0].maxHr, 181);
  assert.equal(rich.intervalLaps?.[0].avgStepLengthM, 1.11);
  assert.equal(rich.intervalLaps?.[1].stepType, undefined);
  assert.equal(rich.intervalLaps?.[1].maxHr, undefined);
});



