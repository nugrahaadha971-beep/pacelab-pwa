import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isDuplicate,
  mergeWorkouts,
  mergeWorkoutsDetailed,
  normalizeAchievements,
  normalizeProfile,
  normalizeWorkout,
  parseBackup,
  PREF_KEYS,
} from './validate.ts';

const W = { date: 1_700_000_000_000, source: 'fit' as const, workoutType: 'easy' as const, distanceKm: 5, durationSec: 1500 };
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

test('parseBackup membaca prefs (baru, lama, tidur harian, & raceday dinamis) dan membuang kunci asing di luar daftar putih', () => {
  const tooLong = 'x'.repeat(200_001);
  const r = parseBackup({
    app: 'LAJU',
    workouts: [],
    prefs: {
      laju_shoes_v1: '[]',
      laju_k5_v1: '00:25:00',
      'laju.daily_sleep_v2': '{"2026-12-14":"kurang"}',
      'laju.raceday.checklist.2026-12-20': '{"gel":true}',
      'laju.raceday.welcomed.2026-12-20': '1',
      'laju.raceday.checklist.2026-12-21': tooLong,
      unknown_secret_key: 'RAHASIA',
      x: 1,
    },
  });
  assert.deepEqual(r.prefs, {
    laju_shoes_v1: '[]',
    laju_k5_v1: '00:25:00',
    'laju.daily_sleep_v2': '{"2026-12-14":"kurang"}',
    'laju.raceday.checklist.2026-12-20': '{"gel":true}',
    'laju.raceday.welcomed.2026-12-20': '1',
  });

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
  const { DAILY_SLEEP_STORAGE_KEY } = await import('../analytics/engineV2Types.ts');
  assert.deepEqual(
    [...PREF_KEYS].sort(),
    [SHOES_KEY, PLAN_MODE_KEY, MAF_ADJ_KEY, K5_KEY, DAILY_SLEEP_STORAGE_KEY].sort(),
  );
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

  // Backup lama tanpa walkAvgCadence/walkAvgStepLengthM tetap valid
  const legacyNoWalk = normalizeWorkout(W);
  assert.ok(legacyNoWalk);
  assert.equal(legacyNoWalk.walkAvgCadence, undefined);
  assert.equal(legacyNoWalk.walkAvgStepLengthM, undefined);

  // Nilai fase jalan valid dibulatkan; nilai tidak valid dibuang
  const withWalk = normalizeWorkout({ ...W, walkAvgCadence: 112.6, walkAvgStepLengthM: 0.644 });
  assert.equal(withWalk?.walkAvgCadence, 113);
  assert.equal(withWalk?.walkAvgStepLengthM, 0.64);

  const withInvalidWalk = normalizeWorkout({ ...W, walkAvgCadence: 0, walkAvgStepLengthM: -0.5 });
  assert.equal(withInvalidWalk?.walkAvgCadence, undefined);
  assert.equal(withInvalidWalk?.walkAvgStepLengthM, undefined);
});

test('normalizeWorkout: kompatibel dengan cadangan lama (linkedScheduleId: null) dan memvalidasi sessionPatternOverride', () => {
  const legacy = normalizeWorkout({ ...W, linkedScheduleId: null });
  assert.ok(legacy);
  assert.equal(legacy.linkedScheduleId, undefined);
  assert.equal(legacy.sessionPatternOverride, undefined);

  const validPattern = normalizeWorkout({
    ...W,
    linkedScheduleId: 'w2-strides',
    sessionPatternOverride: 'easy_strides',
  });
  assert.equal(validPattern?.linkedScheduleId, 'w2-strides');
  assert.equal(validPattern?.sessionPatternOverride, 'easy_strides');

  const invalidPattern = normalizeWorkout({
    ...W,
    sessionPatternOverride: 'unknown_pattern',
  });
  assert.ok(invalidPattern);
  assert.equal(invalidPattern.sessionPatternOverride, undefined);

  const backup = parseBackup({
    app: 'LAJU',
    workouts: [{ ...W, linkedScheduleId: null }],
  });
  assert.equal(backup.workouts.length, 1);
  assert.equal(backup.workouts[0].linkedScheduleId, undefined);
});

test('backup round-trip: sleepHistory dan sleepAdaptation (originalSnapshot, appliedForDate, appliedOnDate) bertahan dan dapat di-undo', async () => {
  const { applyAdaptiveSleepSchedule } = await import('../plans/sleepScheduleAdaptation.ts');
  const { DEFAULT_SCHEDULE_STATE } = await import('../plans/schedule.ts');
  const { normalizeProfile: normProf } = await import('./validate.ts');

  const todayIso = '2026-12-18';
  const now = Date.UTC(2026, 11, 18, 7, 0, 0);
  const prof = normProf({ ...P, hrMethod: 'hrr', maxHr: 195, restingHr: 58 })!;
  const origSession = {
    id: 'fri-tempo-rt',
    weekNo: 1,
    totalWeeks: 8,
    phase: 'build' as const,
    date: todayIso,
    baseDate: todayIso,
    dayLabel: 'Jum',
    kind: 'speed' as const,
    zone: 'interval' as const,
    name: 'Tempo 35m',
    distanceKm: 6,
    durationMin: 35,
    status: 'upcoming' as const,
    steps: ['Pemanasan 10m', 'Tempo 20m', 'Pendinginan 5m'],
  };
  const initialState = {
    ...DEFAULT_SCHEDULE_STATE,
    customOnly: true,
    customSessions: [origSession],
  };

  const adapted = applyAdaptiveSleepSchedule({
    state: initialState,
    resolvedItems: [origSession],
    todayIso,
    sleepStatus: 'short',
    profile: prof,
    workouts: [],
    now,
  });
  assert.equal(adapted.changed, true);
  assert.equal(adapted.state.sleepHistory?.[todayIso], 'short');
  const adaptedSession = adapted.state.customSessions!.find((s) => s.id === 'fri-tempo-rt');
  assert.ok(adaptedSession?.sleepAdaptation);
  assert.equal(adaptedSession.sleepAdaptation.appliedForDate, todayIso);
  assert.equal(adaptedSession.sleepAdaptation.appliedOnDate, todayIso);
  assert.equal(adaptedSession.sleepAdaptation.originalSnapshot.name, 'Tempo 35m');

  // Simulasi export -> JSON -> parseBackup -> restore
  const exportedJson = JSON.stringify({
    app: 'LAJU',
    workouts: [{ ...W, date: now - 86_400_000 }],
    userProfile: prof,
    schedule: adapted.state,
  });
  const parsed = parseBackup(JSON.parse(exportedJson));
  assert.ok(parsed.schedule);
  assert.equal(parsed.schedule.sleepHistory?.[todayIso], 'short');
  const restoredSession = parsed.schedule.customSessions?.find((s) => s.id === 'fri-tempo-rt');
  assert.ok(restoredSession?.sleepAdaptation);
  assert.equal(restoredSession.sleepAdaptation.appliedForDate, todayIso);
  assert.equal(restoredSession.sleepAdaptation.appliedOnDate, todayIso);
  assert.equal(restoredSession.sleepAdaptation.originalSnapshot.name, 'Tempo 35m');
  assert.equal(restoredSession.sleepAdaptation.originalSnapshot.durationMin, 35);

  // Undo pasca-restore harus mengembalikan sesi asli dan menghapus sleepHistory hari ini
  const undone = applyAdaptiveSleepSchedule({
    state: parsed.schedule,
    resolvedItems: parsed.schedule.customSessions!,
    todayIso,
    undo: true,
    profile: parsed.profile!,
    workouts: parsed.workouts,
    now,
  });
  assert.equal(undone.changed, true);
  assert.equal(undone.state.sleepHistory?.[todayIso], undefined);
  const afterUndo = undone.state.customSessions?.find((s) => s.id === 'fri-tempo-rt');
  assert.equal(afterUndo?.name, 'Tempo 35m');
  assert.equal(afterUndo?.durationMin, 35);
  assert.equal(afterUndo?.sleepAdaptation, undefined);
});

test('normalizeWorkout: backup lama tanpa distM/isPartial pada LapSplit tetap valid dan field opsional baru dipertahankan', () => {
  const legacy = normalizeWorkout({
    ...W,
    laps: [{ km: 1, paceSec: 568, avgHr: 148 }],
  });
  assert.ok(legacy);
  assert.equal(legacy.laps[0].distM, undefined);
  assert.equal(legacy.laps[0].isPartial, undefined);

  const partial = normalizeWorkout({
    ...W,
    laps: [
      { km: 1, paceSec: 568, avgHr: 148, distM: 1000 },
      { km: 2, paceSec: 665, avgHr: 162, distM: 970.44, isPartial: true },
      { km: 3, paceSec: 600, avgHr: 150, distM: -50, isPartial: 'yes' },
    ],
  });
  assert.ok(partial);
  assert.equal(partial.laps[0].distM, 1000);
  assert.equal(partial.laps[1].distM, 970.4);
  assert.equal(partial.laps[1].isPartial, true);
  assert.equal(partial.laps[2].distM, undefined);
  assert.equal(partial.laps[2].isPartial, undefined);
});

test('normalizeWorkout: sanitasi maxCadence/HR korup dan validasi parserVersion opsional', () => {
  const dirty = normalizeWorkout({
    ...W,
    avgHr: 0,
    maxHr: 255,
    maxCadence: 236,
    parserVersion: -1,
    laps: [{ km: 1, paceSec: 480, avgHr: 245 }],
  });
  assert.ok(dirty);
  assert.equal(dirty.avgHr, null);
  assert.equal(dirty.maxHr, null);
  assert.equal(dirty.maxCadence, undefined);
  assert.equal(dirty.parserVersion, undefined);
  assert.equal(dirty.laps[0].avgHr, null);

  const v2 = normalizeWorkout({ ...W, parserVersion: 2 });
  assert.ok(v2);
  assert.equal(v2.parserVersion, 2);
});

test('mergeWorkoutsDetailed: upgrade duplikat parserVersion lebih tinggi dan jaga anotasi pengguna', () => {
  const existing = {
    ...W,
    id: 42,
    avgPaceSecPerKm: 300,
    avgHr: 150,
    maxHr: 170,
    avgCadence: 165,
    elevationGain: 0,
    rpe: 7,
    note: 'Catatan lama',
    shoeId: 'shoe-1',
    linkedScheduleId: 'sched-99',
    sessionPatternOverride: 'easy_strides' as const,
    laps: [{ km: 1, paceSec: 300, avgHr: 150 }],
  };
  const incomingV2 = {
    ...existing,
    id: undefined,
    rpe: null,
    note: undefined,
    shoeId: undefined,
    linkedScheduleId: null,
    sessionPatternOverride: undefined,
    parserVersion: 2,
    laps: [{ km: 1, paceSec: 300, avgHr: 150, distM: 1000 }],
  };
  const { fresh, upgraded } = mergeWorkoutsDetailed([existing], [incomingV2]);
  assert.equal(fresh.length, 0);
  assert.equal(upgraded.length, 1);
  assert.equal(upgraded[0].id, 42);
  assert.equal(upgraded[0].linkedScheduleId, 'sched-99');
  assert.equal(upgraded[0].sessionPatternOverride, 'easy_strides');
  assert.equal(upgraded[0].rpe, 7);
  assert.equal(upgraded[0].note, 'Catatan lama');
  assert.equal(upgraded[0].shoeId, 'shoe-1');
  assert.equal(upgraded[0].parserVersion, 2);
  assert.equal(upgraded[0].laps[0].distM, 1000);
});

test('normalizeWorkout: cap defensif membuang/membatasi nilai ekstrem tanpa menghapus sesi', () => {
  const manyLaps = Array.from({ length: 520 }, (_, i) => ({
    km: i + 1,
    paceSec: 400,
    avgHr: 150,
    avgCadence: 260,
  }));
  const manyIntervals = Array.from({ length: 510 }, (_, i) => ({
    lap: i + 1,
    durationSec: 60,
    distanceKm: 0.2,
    paceSec: 300,
    avgCadence: 240,
  }));
  const extreme = normalizeWorkout({
    ...W,
    durationSec: 1500,
    note: 'a'.repeat(5500),
    hrZonePct: [500, 500, 0, 0, 0],
    rpe: 100,
    trimp: -20,
    efficiencyFactor: -1.5,
    elevationGain: -10,
    avgCadence: -50,
    runSec: 2000,
    walkSec: 1800,
    laps: manyLaps,
    intervalLaps: manyIntervals,
  });
  assert.ok(extreme);
  assert.equal(extreme.laps.length, 500);
  assert.equal(extreme.laps[0].avgCadence, undefined);
  assert.equal(extreme.intervalLaps?.length, 500);
  assert.equal(extreme.intervalLaps?.[0].avgCadence, undefined);
  assert.equal(extreme.note?.length, 5000);
  assert.equal(extreme.hrZonePct, undefined);
  assert.equal(extreme.rpe, null);
  assert.equal(extreme.trimp, null);
  assert.equal(extreme.efficiencyFactor, null);
  assert.equal(extreme.elevationGain, null);
  assert.equal(extreme.avgCadence, null);
  assert.equal(extreme.runSec, 789);
  assert.equal(extreme.walkSec, 711);
  assert.ok((extreme.runSec ?? 0) + (extreme.walkSec ?? 0) <= extreme.durationSec);

  // hrZonePct valid dengan pembulatan total <= 105 tetap diterima, elemen negatif ditolak
  const validZones = normalizeWorkout({ ...W, hrZonePct: [10, 40, 30, 15, 6] });
  assert.deepEqual(validZones?.hrZonePct, [10, 40, 30, 15, 6]);
  const negZones = normalizeWorkout({ ...W, hrZonePct: [-1, 50, 50, 0, 0] });
  assert.equal(negZones?.hrZonePct, undefined);
  const badCad = normalizeWorkout({ ...W, avgCadence: 245 });
  assert.equal(badCad?.avgCadence, null);
});

test('Batch 2 Kasus A (id 17): normalizeWorkout menjaga invariansi runSec + walkSec <= durationSec', () => {
  const w = normalizeWorkout({
    ...W,
    durationSec: 1499,
    elapsedSec: 1753,
    runSec: 646,
    walkSec: 867,
  });
  assert.ok(w);
  assert.equal(w.durationSec, 1499);
  assert.ok((w.runSec ?? 0) + (w.walkSec ?? 0) <= w.durationSec);
  assert.equal((w.runSec ?? 0) + (w.walkSec ?? 0), 1499);
  assert.equal(w.runSec, 640);
  assert.equal(w.walkSec, 859);
});

test('Batch 3: backup lama parserVersion 2 lolos normalizeWorkout & upgrade ke 3 menjaga sessionPatternOverride (id 10/29)', () => {
  const legacyId10 = normalizeWorkout({
    ...W,
    id: 10,
    parserVersion: 2,
    rpe: 8,
    hrZonePct: [5, 10, 20, 45, 20],
    linkedScheduleId: 'sched-race-10',
    sessionPatternOverride: 'race_test',
  });
  const legacyId29 = normalizeWorkout({
    ...W,
    id: 29,
    date: W.date + 86_400_000,
    parserVersion: 2,
    rpe: 7,
    hrZonePct: [10, 25, 25, 30, 10],
    linkedScheduleId: 'sched-int-29',
    sessionPatternOverride: 'interval',
  });
  assert.ok(legacyId10 && legacyId29);
  assert.equal(legacyId10.parserVersion, 2);
  assert.equal(legacyId10.sessionPatternOverride, 'race_test');
  assert.equal(legacyId10.rpe, 8);
  assert.deepEqual(legacyId10.hrZonePct, [5, 10, 20, 45, 20]);
  assert.equal(legacyId10.linkedScheduleId, 'sched-race-10');
  assert.equal(legacyId29.parserVersion, 2);
  assert.equal(legacyId29.sessionPatternOverride, 'interval');
  assert.equal(legacyId29.linkedScheduleId, 'sched-int-29');

  const existing = [
    { ...legacyId10, id: 10 },
    { ...legacyId29, id: 29 },
  ];
  const incomingV3 = [
    {
      ...legacyId10,
      id: undefined,
      parserVersion: 3,
      rpe: null,
      linkedScheduleId: null,
      sessionPatternOverride: undefined,
      avgCadence: 172,
    },
    {
      ...legacyId29,
      id: undefined,
      parserVersion: 3,
      rpe: null,
      linkedScheduleId: null,
      sessionPatternOverride: undefined,
      avgCadence: 168,
    },
  ];
  const { fresh, upgraded } = mergeWorkoutsDetailed(existing, incomingV3);
  assert.equal(fresh.length, 0);
  assert.equal(upgraded.length, 2);
  assert.equal(upgraded[0].parserVersion, 3);
  assert.equal(upgraded[0].sessionPatternOverride, 'race_test');
  assert.equal(upgraded[0].rpe, 8);
  assert.equal(upgraded[0].linkedScheduleId, 'sched-race-10');
  assert.equal(upgraded[0].avgCadence, 172);
  assert.equal(upgraded[1].parserVersion, 3);
  assert.equal(upgraded[1].sessionPatternOverride, 'interval');
  assert.equal(upgraded[1].rpe, 7);
  assert.equal(upgraded[1].linkedScheduleId, 'sched-int-29');
  assert.equal(upgraded[1].avgCadence, 168);
});

test('parseBackup: v3 tanpa schemaVersion, default 3, tolak versi baru, tolak berkas bukan LAJU', () => {
  const v3NoSchema = parseBackup({
    app: 'laju',
    version: 3,
    workouts: [W],
  });
  assert.equal(v3NoSchema.schemaVersion, 3);
  assert.equal(v3NoSchema.workouts.length, 1);

  const noVersionAtAll = parseBackup({
    app: 'laju',
    workouts: [W],
  });
  assert.equal(noVersionAtAll.schemaVersion, 3);
  assert.equal(noVersionAtAll.workouts.length, 1);

  assert.throws(
    () =>
      parseBackup({
        app: 'laju',
        schemaVersion: 4,
        version: 4,
        workouts: [W],
      }),
    /Perbarui aplikasi untuk memulihkan cadangan ini/,
  );

  assert.throws(
    () =>
      parseBackup({
        app: 'laju',
        version: 5,
        workouts: [W],
      }),
    /Perbarui aplikasi untuk memulihkan cadangan ini/,
  );

  assert.throws(
    () =>
      parseBackup({
        app: 'other-running-app',
        schemaVersion: 3,
        workouts: [W],
      }),
    /Berkas cadangan tidak valid/,
  );
});

test('isUnscheduled bertahan di normalizeWorkout dan upgrade mergeWorkoutsDetailed', () => {
  const free = normalizeWorkout({
    ...W,
    source: 'manual',
    isUnscheduled: true,
    linkedScheduleId: 'should-be-dropped',
    parserVersion: 2,
  });
  assert.ok(free);
  assert.equal(free.isUnscheduled, true);
  assert.equal(free.linkedScheduleId, undefined);

  const incoming = normalizeWorkout({
    ...W,
    source: 'manual',
    parserVersion: 3,
    avgCadence: 170,
  });
  assert.ok(incoming);
  const { fresh, upgraded } = mergeWorkoutsDetailed([{ ...free, id: 77 }], [incoming]);
  assert.equal(fresh.length, 0);
  assert.equal(upgraded.length, 1);
  assert.equal(upgraded[0].isUnscheduled, true);
  assert.equal(upgraded[0].linkedScheduleId, null);
  assert.equal(upgraded[0].avgCadence, 170);
});
