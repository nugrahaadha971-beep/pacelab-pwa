import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACHIEVEMENT_DEFINITIONS,
  evaluateAchievementsFromData,
  type AchievementRecord,
} from './achievements.ts';
import type { Workout } from './types.ts';

const DAY_MS = 86_400_000;
const BASE_TS = new Date(2026, 9, 5, 10, 0).getTime(); // Senin, 5 Okt 2026 10:00 lokal

const mk = (overrides: Partial<Workout> = {}): Workout => ({
  date: BASE_TS,
  source: 'manual',
  workoutType: 'easy',
  distanceKm: 4,
  durationSec: 1500,
  avgPaceSecPerKm: 375,
  avgHr: 140,
  maxHr: 155,
  avgCadence: null,
  elevationGain: null,
  rpe: 5,
  laps: [],
  ...overrides,
});

test('ACHIEVEMENT_DEFINITIONS berisi tepat 10 kategori badge dengan masing-masing 4 tingkatan', () => {
  assert.equal(ACHIEVEMENT_DEFINITIONS.length, 10);
  const ids = new Set(ACHIEVEMENT_DEFINITIONS.map((d) => d.id));
  assert.equal(ids.size, 10);
  for (const def of ACHIEVEMENT_DEFINITIONS) {
    assert.equal(def.tiers.length, 4);
    assert.deepEqual(
      def.tiers.map((t) => t.level),
      [1, 2, 3, 4],
    );
  }
});

test('aktivitas walk dikecualikan dari seluruh 10 kategori badge', () => {
  const now = BASE_TS + 30 * DAY_MS;
  const walks: Workout[] = Array.from({ length: 12 }, (_, i) =>
    mk({
      date: new Date(2026, 9, 5 + i, 5, 30).getTime(),
      source: 'fit',
      workoutType: 'walk',
      distanceKm: 25,
      durationSec: 6000,
      avgHr: 120,
      avgCadence: 180,
      efficiencyFactor: 0.9,
    }),
  );

  const res = evaluateAchievementsFromData({ workouts: walks, now });
  assert.equal(res.totalLevelsUnlocked, 0);
  assert.equal(res.maxLevelsTotal, 40);
  for (const s of res.statuses) {
    assert.equal(s.level, 0, `${s.id} harus tetap Lv.0`);
    assert.equal(s.unlocked, false);
  }
});

test('single_distance, total_distance, dan time_on_feet naik tingkat bertahap hingga Lv.4 Berlian', () => {
  const now = BASE_TS + 60 * DAY_MS;

  // 1 sesi 21.1 km dalam 95 menit + 9 sesi @ 26 km = total > 250 km
  const runs: Workout[] = [
    mk({ date: BASE_TS + 1 * DAY_MS, distanceKm: 3.2, durationSec: 1800 }), // 30 mnt -> single Lv.1, time Lv.1
    mk({ date: BASE_TS + 2 * DAY_MS, distanceKm: 5.5, durationSec: 2700 }), // 45 mnt -> single Lv.2, time Lv.2
    mk({ date: BASE_TS + 3 * DAY_MS, distanceKm: 10.2, durationSec: 3600 }), // 60 mnt -> single Lv.3, time Lv.3
    mk({ date: BASE_TS + 4 * DAY_MS, distanceKm: 21.1, durationSec: 5400 }), // 90 mnt -> single Lv.4, time Lv.4
  ];

  const mid = evaluateAchievementsFromData({ workouts: runs, now });
  const single = mid.statuses.find((s) => s.id === 'single_distance')!;
  const total = mid.statuses.find((s) => s.id === 'total_distance')!;
  const time = mid.statuses.find((s) => s.id === 'time_on_feet')!;
  assert.equal(single.level, 4);
  assert.equal(single.isMax, true);
  assert.equal(time.level, 4);
  assert.equal(total.level, 1); // 40 km -> Lv.1 (>= 25 km), menuju Lv.2 (50 km)
  assert.equal(total.nextLevel, 2);

  // Tambah 215 km lagi -> total > 250 km -> total_distance Lv.4
  const extraRuns = Array.from({ length: 10 }, (_, idx) =>
    mk({ date: BASE_TS + (10 + idx) * DAY_MS, distanceKm: 21.5, durationSec: 5400 }),
  );
  const full = evaluateAchievementsFromData({ workouts: [...runs, ...extraRuns], now });
  assert.equal(full.statuses.find((s) => s.id === 'total_distance')?.level, 4);
});

test('z2_discipline (HR<=144, >=25 mnt) dan vo2_max (interval/tempo atau Z4-Z5 >= 8 mnt) mengevaluasi jumlah sesi tiap level', () => {
  const now = BASE_TS + 30 * DAY_MS;
  const z2Runs = Array.from({ length: 10 }, (_, i) =>
    mk({
      date: BASE_TS + i * DAY_MS,
      workoutType: i % 2 === 0 ? 'easy' : 'long_run',
      distanceKm: 4,
      durationSec: 1500, // tepat 25 menit
      avgHr: 142,
    }),
  );
  // 1 sesi easy tapi durasi 24 menit -> tidak dihitung
  const shortZ2 = mk({ date: BASE_TS + 11 * DAY_MS, workoutType: 'easy', durationSec: 1440, avgHr: 135 });

  // 2 sesi tempo + 3 sesi interval + 1 sesi easy dengan 10 menit Z4-Z5 => total 6 sesi VO2 (>= 5 -> Lv.2)
  const vo2Runs: Workout[] = [
    mk({ date: BASE_TS + 12 * DAY_MS, workoutType: 'tempo', durationSec: 1200 }),
    mk({ date: BASE_TS + 13 * DAY_MS, workoutType: 'interval', durationSec: 1200 }),
    mk({ date: BASE_TS + 14 * DAY_MS, workoutType: 'tempo', durationSec: 1200 }),
    mk({ date: BASE_TS + 15 * DAY_MS, workoutType: 'interval', durationSec: 1200 }),
    mk({ date: BASE_TS + 16 * DAY_MS, workoutType: 'easy', durationSec: 1800, hrZonePct: [10, 20, 40, 20, 10] }), // 30%*30m = 9m Z4-Z5
  ];

  const res = evaluateAchievementsFromData({
    workouts: [...z2Runs, shortZ2, ...vo2Runs],
    now,
  });

  const z2 = res.statuses.find((s) => s.id === 'z2_discipline')!;
  const vo2 = res.statuses.find((s) => s.id === 'vo2_max')!;
  assert.equal(z2.level, 2); // 10 sesi -> Lv.2 Perak
  assert.equal(z2.nextLevel, 3);
  assert.equal(vo2.level, 2); // 5 sesi -> Lv.2 Perak
});

test('run_economy (.fit >= 2 km) dan cadence_mastery (>= 2 km) mengevaluasi ambang 4 level dengan akurat', () => {
  const now = BASE_TS + 20 * DAY_MS;
  const workouts: Workout[] = [
    // manual tidak dihitung run_economy meski EF 0.90, tapi dihitung cadence_mastery (>= 2 km)
    mk({ date: BASE_TS + 1 * DAY_MS, source: 'manual', distanceKm: 5, durationSec: 1500, efficiencyFactor: 0.9, avgCadence: 166 }),
    // .fit < 2 km tidak dihitung keduanya
    mk({ date: BASE_TS + 2 * DAY_MS, source: 'fit', distanceKm: 1.8, durationSec: 500, efficiencyFactor: 0.85, avgCadence: 180 }),
    // .fit >= 2 km dengan EF 0.77 -> Lv.3 Emas; kadens 173 -> Lv.4 Berlian
    mk({ date: BASE_TS + 3 * DAY_MS, source: 'fit', distanceKm: 4, durationSec: 1200, efficiencyFactor: 0.77, avgCadence: 173 }),
  ];

  const res = evaluateAchievementsFromData({ workouts, now });
  const eco = res.statuses.find((s) => s.id === 'run_economy')!;
  const cad = res.statuses.find((s) => s.id === 'cadence_mastery')!;
  assert.equal(eco.level, 3);
  assert.equal(eco.tierName, 'Emas');
  assert.equal(cad.level, 4);
  assert.equal(cad.tierName, 'Berlian');
  assert.equal(cad.isMax, true);
});

test('consistency_streak (minggu >= 3 lari), early_dusk_runner (04:30-07:00 & 16:30-18:30), dan record_5k (<= 50/45/40/35 mnt)', () => {
  const now = BASE_TS + 40 * DAY_MS;

  // 3 minggu masing-masing 3 sesi -> consistency_streak Lv.2
  // 3 sesi di 05:30 dan 17:15 -> early_dusk_runner Lv.1
  // 1 sesi 5 km dalam 38:00 (2280 s) -> record_5k Lv.3 Emas (<= 40:00)
  const workouts: Workout[] = [
    // Minggu 1
    mk({ date: new Date(2026, 9, 5, 5, 30).getTime(), distanceKm: 5, durationSec: 2280 }), // subuh + 5K 38:00
    mk({ date: new Date(2026, 9, 7, 17, 15).getTime(), distanceKm: 4, durationSec: 1800 }), // sore
    mk({ date: new Date(2026, 9, 9, 10, 0).getTime(), distanceKm: 4, durationSec: 1800 }), // siang (bukan dawn/dusk)
    // Minggu 2
    mk({ date: new Date(2026, 9, 12, 6, 45).getTime(), distanceKm: 4, durationSec: 1800 }), // subuh (3 total)
    mk({ date: new Date(2026, 9, 14, 12, 0).getTime(), distanceKm: 4, durationSec: 1800 }),
    mk({ date: new Date(2026, 9, 16, 12, 0).getTime(), distanceKm: 4, durationSec: 1800 }),
    // Minggu 3
    mk({ date: new Date(2026, 9, 19, 12, 0).getTime(), distanceKm: 4, durationSec: 1800 }),
    mk({ date: new Date(2026, 9, 21, 12, 0).getTime(), distanceKm: 4, durationSec: 1800 }),
    mk({ date: new Date(2026, 9, 23, 12, 0).getTime(), distanceKm: 4, durationSec: 1800 }),
  ];

  const res = evaluateAchievementsFromData({ workouts, now });
  assert.equal(res.statuses.find((s) => s.id === 'consistency_streak')?.level, 2);
  assert.equal(res.statuses.find((s) => s.id === 'early_dusk_runner')?.level, 1);
  assert.equal(res.statuses.find((s) => s.id === 'record_5k')?.level, 3);
});

test('deteksi naik tingkat (level-up) hanya memicu newlyUnlocked saat level > notifiedLevel', () => {
  const now = BASE_TS + 15 * DAY_MS;
  const existing: AchievementRecord[] = [
    {
      id: 'single_distance',
      level: 1,
      unlockedAt: BASE_TS,
      levelUnlockedAt: { 1: BASE_TS },
      notifiedLevel: 1,
    },
  ];

  const res = evaluateAchievementsFromData({
    workouts: [mk({ date: BASE_TS + 3 * DAY_MS, distanceKm: 6, durationSec: 2100 })],
    existing,
    now,
  });

  const single = res.statuses.find((s) => s.id === 'single_distance')!;
  assert.equal(single.level, 2);
  assert.equal(single.previousLevel, 1);
  assert.equal(single.notified, false);

  const newly = res.newlyUnlocked.find((s) => s.id === 'single_distance')!;
  assert.ok(newly);
  assert.equal(newly.previousLevel, 1);
  assert.equal(newly.level, 2);
  assert.equal(newly.tierName, 'Perak');
});
