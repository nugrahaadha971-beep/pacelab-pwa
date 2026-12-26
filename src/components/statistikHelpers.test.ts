import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  build14DayConsistencyDots,
  buildHistoryMiniPaceStrip,
  buildSmoothBezierPath,
  buildTrendChartSeries,
  buildWorkoutSplitAnalysis,
  calc8020IntensitySplit,
  formatWorkoutDisplayTitle,
  getActiveShoeSummary,
} from './statistikHelpers.ts';
import type { UserProfile, Workout } from '../analytics/types.ts';
import type { ShoeItem } from '../plans/shoeStore.ts';

const DAY = 86_400_000;
const PROFILE: UserProfile = {
  id: 'default',
  age: 30,
  restingHr: 58,
  maxHr: 192,
  targetDistance: '5K',
  targetRaceDate: Date.now() + 30 * DAY,
  targetTimeSec: 2390,
  weeklyTargetKm: 25,
};

const mkWorkout = (o: Partial<Workout>): Workout => ({
  id: 1,
  date: Date.now() - DAY,
  source: 'fit',
  workoutType: 'easy',
  distanceKm: 5,
  durationSec: 2400,
  avgPaceSecPerKm: 480,
  avgHr: 146,
  maxHr: 158,
  avgCadence: 162,
  elevationGain: 12,
  rpe: 4,
  laps: [],
  ...o,
});

test('build14DayConsistencyDots mengecualikan jalan kaki dan menandai 14 hari berurutan', () => {
  const now = new Date('2026-12-13T10:00:00').getTime();
  const ws = [
    mkWorkout({ date: new Date('2026-12-13T06:00:00').getTime(), distanceKm: 5, workoutType: 'tempo' }),
    mkWorkout({ date: new Date('2026-12-11T06:00:00').getTime(), distanceKm: 4.5, workoutType: 'easy' }),
    mkWorkout({ date: new Date('2026-12-12T06:00:00').getTime(), distanceKm: 3.0, workoutType: 'walk' }),
  ];

  const res = build14DayConsistencyDots(ws, now);
  assert.equal(res.sessions, 2);
  assert.equal(res.totalKm, 9.5);
  assert.equal(res.activeDots.length, 14);
  assert.equal(res.activeDots[13], true); // hari ini
  assert.equal(res.activeDots[12], false); // kemarin hanya walk
  assert.equal(res.activeDots[11], true); // 2 hari lalu
});

test('calc8020IntensitySplit menghitung proporsi Z1-Z2 vs Z3-Z5 dari hrZonePct dan fallback HR', () => {
  const now = new Date('2026-12-13T10:00:00').getTime();
  const ws = [
    mkWorkout({ date: now - 2 * DAY, durationSec: 2400, hrZonePct: [10, 80, 10, 0, 0] }),
    mkWorkout({ date: now - 5 * DAY, durationSec: 1200, hrZonePct: [0, 20, 40, 40, 0] }),
    mkWorkout({ date: now - 3 * DAY, durationSec: 1800, workoutType: 'walk', hrZonePct: [100, 0, 0, 0, 0] }),
  ];

  const res = calc8020IntensitySplit(ws, PROFILE, now);
  assert.equal(res.hasData, true);
  // 2400*0.9 + 1200*0.2 = 2160 + 240 = 2400 / 3600 = 67%
  assert.equal(res.easyPct, 67);
  assert.equal(res.hardPct, 33);
  assert.equal(res.isIdeal, false);
  assert.equal(res.intensityStatus, 'too_hard');
});

test('buildTrendChartSeries menormalkan pace lebih cepat lebih tinggi & menghasilkan bezier valid', () => {
  const now = new Date('2026-12-13T12:00:00').getTime();
  const ws = [
    mkWorkout({ id: 1, date: now - 10 * DAY, avgPaceSecPerKm: 560, avgHr: 150 }),
    mkWorkout({ id: 2, date: now - 5 * DAY, avgPaceSecPerKm: 510, avgHr: 154 }),
    mkWorkout({ id: 3, date: now - 1 * DAY, avgPaceSecPerKm: 470, avgHr: 162, workoutType: 'tempo' }),
    mkWorkout({ id: 4, date: now - 2 * DAY, avgPaceSecPerKm: 700, workoutType: 'walk' }),
  ];

  const paceSeries = buildTrendChartSeries(ws, PROFILE, 'pace', 14, now);
  assert.equal(paceSeries.hasData, true);
  assert.equal(paceSeries.points.length, 3);
  // Titik tercepat (470 dtk/km) harus memiliki nilai normalisasi (Y visual) lebih tinggi dari titik terlambat (560 dtk/km)
  assert.ok(paceSeries.points[2].norm > paceSeries.points[0].norm);
  assert.ok(paceSeries.points[2].deltaPositive);

  const bezier = buildSmoothBezierPath([
    { x: 24, y: 80 },
    { x: 160, y: 50 },
    { x: 316, y: 24 },
  ]);
  assert.ok(bezier.startsWith('M 24.0 80.0 C'));
});

test('buildWorkoutSplitAnalysis memakai laps asli bila ada dan estimasi saat manual tanpa laps', () => {
  const realFit = mkWorkout({
    workoutType: 'tempo',
    avgPaceSecPerKm: 476,
    laps: [
      { km: 1, paceSec: 488, avgHr: 156 },
      { km: 2, paceSec: 480, avgHr: 164 },
      { km: 3, paceSec: 472, avgHr: 171 },
      { km: 4, paceSec: 462, avgHr: 178 },
    ],
  });

  const realRes = buildWorkoutSplitAnalysis(realFit);
  assert.equal(realRes.isEstimated, false);
  assert.equal(realRes.blocks.length, 4);
  assert.equal(realRes.blocks[3].isFastest, true);
  assert.equal(realRes.strategyLabel, 'Negative Split ✓');

  const manualNoLaps = mkWorkout({
    source: 'manual',
    distanceKm: 5,
    durationSec: 2500,
    avgPaceSecPerKm: 500,
    laps: [],
  });

  const estRes = buildWorkoutSplitAnalysis(manualNoLaps);
  assert.equal(estRes.isEstimated, true);
  assert.equal(estRes.blocks.length, 5);
  assert.ok(estRes.blocks.some((b) => b.isFastest));
});

test('getActiveShoeSummary memilih sepatu utama aktif dan menghitung sisa umur km', () => {
  const shoes: ShoeItem[] = [
    { id: 's1', name: 'Cumulus 28', initialKm: 100, maxKm: 700, isDefault: true },
    { id: 's2', name: 'Pegasus 41', initialKm: 50, maxKm: 600, isDefault: false },
  ];
  const ws = [mkWorkout({ distanceKm: 42, shoeId: 's1' })];
  const summary = getActiveShoeSummary(ws, shoes);
  assert.ok(summary);
  assert.equal(summary.name, 'Cumulus 28');
  assert.equal(summary.totalKm, 142);
  assert.equal(summary.maxKm, 700);
});

test('buildWorkoutSplitAnalysis memformat km parsial, memboboti avgPaceSec, dan memfilter HR luar rentang', () => {
  const partialWorkout = mkWorkout({
    distanceKm: 2.3,
    durationSec: 1300,
    avgPaceSecPerKm: 565,
    laps: [
      { km: 1, paceSec: 500, avgHr: 145, distM: 1000 },
      { km: 2, paceSec: 520, avgHr: 245, distM: 1000 },
      { km: 3, paceSec: 700, avgHr: 158, distM: 300, isPartial: true },
    ],
  });
  const res = buildWorkoutSplitAnalysis(partialWorkout);
  assert.equal(res.blocks[2].kmLabel, 'KM 3 (0,30 km)');
  assert.equal(res.blocks[1].hr, null);
  // 2 lap substansial (>= 500 m): rata-rata berbobot = (500 + 520) / 2 = 510 (mengabaikan ekor 300 m)
  assert.equal(res.avgPaceSec, 510);
});

test('buildHistoryMiniPaceStrip menyembunyikan 0/1 split, memakai KM/S sesuai lap, dan meringkas >6 split', () => {
  assert.equal(buildHistoryMiniPaceStrip(mkWorkout({ laps: [] })).visible, false);
  assert.equal(
    buildHistoryMiniPaceStrip(mkWorkout({ laps: [{ km: 1, paceSec: 420, avgHr: 145, distM: 1000 }] })).visible,
    false,
  );

  const km3 = buildHistoryMiniPaceStrip(
    mkWorkout({
      workoutType: 'easy',
      laps: [
        { km: 1, paceSec: 450, avgHr: 142, distM: 1000 },
        { km: 2, paceSec: 440, avgHr: 146, distM: 1000 },
        { km: 3, paceSec: 430, avgHr: 150, distM: 1000 },
      ],
    }),
  );
  assert.equal(km3.visible, true);
  assert.equal(km3.overflowCount, 0);
  assert.equal(km3.isNeutralOrderLabel, false);
  assert.deepEqual(
    km3.items.map((x) => x.label),
    ['KM1', 'KM2', 'KM3'],
  );

  const mixed = buildHistoryMiniPaceStrip(
    mkWorkout({
      workoutType: 'easy',
      laps: [
        { km: 1, paceSec: 450, avgHr: 142, distM: 1000 },
        { km: 2, paceSec: 440, avgHr: 146, distM: 1000 },
        { km: 3, paceSec: 460, avgHr: 148, distM: 400, isPartial: true },
      ],
    }),
  );
  assert.deepEqual(
    mixed.items.map((x) => x.label),
    ['KM1', 'KM2', 'S3'],
  );

  const interval = buildHistoryMiniPaceStrip(
    mkWorkout({
      workoutType: 'interval',
      laps: [
        { km: 1, paceSec: 300, avgHr: 170, distM: 400 },
        { km: 2, paceSec: 305, avgHr: 172, distM: 400 },
        { km: 3, paceSec: 298, avgHr: 175, distM: 400 },
      ],
    }),
  );
  assert.equal(interval.isNeutralOrderLabel, true);
  assert.deepEqual(
    interval.items.map((x) => x.label),
    ['S1', 'S2', 'S3'],
  );

  const long8 = buildHistoryMiniPaceStrip(
    mkWorkout({
      workoutType: 'long_run',
      laps: Array.from({ length: 8 }, (_, idx) => ({
        km: idx + 1,
        paceSec: 420 + idx * 2,
        avgHr: 144 + idx,
        distM: 1000,
      })),
    }),
  );
  assert.equal(long8.items.length, 6);
  assert.equal(long8.overflowCount, 2);
});

test('formatWorkoutDisplayTitle menyamakan desimal judul otomatis walk dengan metrik dan menjaga note manual', () => {
  assert.equal(formatWorkoutDisplayTitle({ workoutType: 'walk', distanceKm: 0.77 }), 'Jalan Kaki 0.77 km');
  assert.equal(formatWorkoutDisplayTitle({ workoutType: 'walk', distanceKm: 1.0 }), 'Jalan Kaki 1 km');
  assert.equal(
    formatWorkoutDisplayTitle({ workoutType: 'walk', distanceKm: 0.77, note: 'Jalan Sore Santai' }),
    'Jalan Sore Santai',
  );
});

test('calc8020IntensitySplit memboboti lap parsial sesuai distM/1000', () => {
  const now = new Date('2026-12-13T10:00:00').getTime();
  // 1 lap easy 1000m @ 500s/km = 500s easy; 1 lap parsial keras 200m @ 500s/km = 100s hard
  // Rasio berbobot = 500 / 600 = 83% easy (tanpa bobot distM akan salah menjadi 50% easy)
  const ws = [
    mkWorkout({
      date: now - 1 * DAY,
      durationSec: 600,
      distanceKm: 1.2,
      hrZonePct: undefined,
      laps: [
        { km: 1, paceSec: 500, avgHr: 145, distM: 1000 }, // Z2 (easy)
        { km: 2, paceSec: 500, avgHr: 175, distM: 200, isPartial: true }, // Z4 (hard)
      ],
    }),
  ];
  const res = calc8020IntensitySplit(ws, PROFILE, now);
  assert.equal(res.hasData, true);
  assert.equal(res.easyPct, 83);
  assert.equal(res.hardPct, 17);
  assert.equal(res.isIdeal, true);
  assert.equal(res.intensityStatus, 'balanced');
});

test('Batch 2: calc8020IntensitySplit membedakan balanced (75–92%) vs base_building (>92%)', () => {
  const now = new Date('2026-12-13T10:00:00').getTime();
  const baseOnly = calc8020IntensitySplit(
    [
      mkWorkout({ date: now - 2 * DAY, durationSec: 2400, hrZonePct: [30, 70, 0, 0, 0] }),
      mkWorkout({ date: now - 4 * DAY, durationSec: 1800, hrZonePct: [20, 76, 4, 0, 0] }),
    ],
    PROFILE,
    now,
  );
  assert.equal(baseOnly.hasData, true);
  assert.ok(baseOnly.easyPct > 92);
  assert.equal(baseOnly.intensityStatus, 'base_building');
  assert.equal(baseOnly.isIdeal, false);
  assert.match(baseOnly.statusLabel, /Fondasi Aerobik/i);

  const empty = calc8020IntensitySplit([], PROFILE, now);
  assert.equal(empty.intensityStatus, 'insufficient');
  assert.equal(empty.isIdeal, false);
});

test('Batch 2: ProgressionChartsCard memisahkan memo geometry dari selectedIdx dan memfilter pace finite > 0', () => {
  const src = readFileSync(new URL('./ProgressionChartsCard.tsx', import.meta.url), 'utf8');
  assert.match(src, /const geometry = useMemo\(\(\) => \{[\s\S]*?\}, \[chartData\]\);/);
  assert.match(src, /const layout = useMemo\(\(\) => \{[\s\S]*?\}, \[geometry, selectedIdx\]\);/);
  assert.match(
    src,
    /const paceEntries = pts[\s\S]*?Number\.isFinite\(e\.val\) && e\.val > 0/,
  );
});

