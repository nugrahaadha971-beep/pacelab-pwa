import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tanakaMaxHr, banisterTrimp, sessionTrimp, acwr, acwrHistoryDays, ACWR_MIN_HISTORY_DAYS, efficiencyFactor, efTrend, steadyDrift, DAY_MS } from './workload.ts';
import { riegelProject, predictAll, penaltyPct } from './predictor.ts';
import { parseDuration } from '../parsers/manual.ts';
import type { Workout } from './types';

const HR = { restingHr: 50, maxHr: 187 };
const mk = (o: Partial<Workout>): Workout => ({
  date: 0, source: 'manual', workoutType: 'easy', distanceKm: 5, durationSec: 1500, avgPaceSecPerKm: 300,
  avgHr: 140, maxHr: null, avgCadence: null, elevationGain: null, rpe: 4, laps: [], ...o,
});

test('Tanaka: usia 30 → 187 bpm', () => assert.equal(tanakaMaxHr(30), 187));

test('Banister: ΔHR 0 → 0; ΔHR 1 → durasi × 0,64 × e^1,92', () => {
  assert.equal(banisterTrimp(60, 50, 50, 187), 0);
  assert.ok(Math.abs(banisterTrimp(60, 187, 50, 187) - 60 * 0.64 * Math.exp(1.92)) < 1e-9);
});

test('Session-RPE tanpa HR: 50 menit × RPE 6 × 0,25 = 75', () => {
  assert.equal(sessionTrimp({ durationSec: 3000, avgHr: null, rpe: 6 }, HR), 75);
});

test('ACWR beban konstan = 1,0 (kronis = total 28 hari ÷ 4)', () => {
  const now = 1000 * DAY_MS;
  const ws = Array.from({ length: 28 }, (_, i) => mk({ date: now - i * DAY_MS, rpe: null, avgHr: null, durationSec: 6000 }));
  // 6000 dtk = 100 menit; pakai RPE 1 agar TRIMP ternormalisasi = 100 × 1 × 0,25 = 25/hari
  const ws2 = ws.map((w) => ({ ...w, rpe: 1 }));
  const r = acwr(ws2, HR, now);
  assert.equal(r.acute, 175);
  assert.equal(r.chronicWeekly, 175);
  assert.equal(r.ratio, 1);
  assert.equal(r.status, 'sweet_spot');
});

test('ACWR tanpa data kronis → unknown', () => {
  assert.equal(acwr([], HR, 1000 * DAY_MS).status, 'unknown');
});

test('EF = (m/menit) ÷ HR', () => {
  assert.equal(efficiencyFactor({ distanceKm: 10, durationSec: 3000, avgHr: 150 })?.toFixed(4), '1.3333');
});

test('Tren EF naik ≥ 2% → Kapasitas Aerobik Meningkat', () => {
  const now = 500 * DAY_MS;
  const ws = [mk({ date: now - 20 * DAY_MS, efficiencyFactor: 1.4 }), mk({ date: now - 3 * DAY_MS, efficiencyFactor: 1.45 })];
  const t = efTrend(ws, now);
  assert.ok(t.changePct != null && t.changePct > 3.5);
  assert.equal(t.improving, true);
});

test('Riegel (eksponen 1,09): 5K 21:40 → 10K ≈ 46:07', () => {
  assert.ok(Math.abs(riegelProject(1300, 5, 10) - 2767) < 2);
});

test('Prediksi: penalti hanya untuk 21,1K & 42,2K', () => {
  const now = 100 * DAY_MS;
  const ws = [mk({ date: now - 2 * DAY_MS, distanceKm: 10, durationSec: 2700, workoutType: 'easy' })];
  const p = predictAll(ws, now);
  assert.equal(p['5K']!.penaltyPct, 0);
  assert.equal(p['5K']!.finalSec, p['5K']!.baseSec);
  assert.ok(p['42.2K']!.penaltyPct > 0.15);
  assert.ok(p['42.2K']!.finalSec > p['42.2K']!.baseSec);
});

test('Parser durasi HH:MM:SS dan MM:SS', () => {
  assert.equal(parseDuration('1:05:30'), 3930);
  assert.equal(parseDuration('45:15'), 2715);
  assert.equal(parseDuration('1:75:00'), null);
  assert.equal(parseDuration(''), null);
});

test('ACWR: pengguna baru (< 14 hari riwayat) tidak dinilai Kelelahan tinggi', () => {
  const now = Date.UTC(2026, 10, 26);
  const p = { restingHr: 55, maxHr: 185 };
  const baru = acwr([mk({ date: now - 1 * DAY_MS }), mk({ date: now - 3 * DAY_MS }), mk({ date: now - 5 * DAY_MS })], p, now);
  assert.equal(baru.ratio, null);
  assert.equal(baru.status, 'unknown');
  assert.equal(acwrHistoryDays([mk({ date: now - 5 * DAY_MS })], now), 6);
  assert.equal(ACWR_MIN_HISTORY_DAYS, 14);
  const stabil = acwr(
    Array.from({ length: 14 }, (_, i) => mk({ date: now - (i * 2 + 0.5) * DAY_MS, durationSec: 1800, avgHr: 140, rpe: 5 })),
    p,
    now,
  );
  assert.equal(stabil.status, 'sweet_spot');
});

test('Banister TRIMP wanita memakai koefisien 0,86 / 1,67 dan default tetap pria', () => {
  const pria = banisterTrimp(60, 150, 55, 185);
  const wanita = banisterTrimp(60, 150, 55, 185, 'female');
  assert.equal(pria, banisterTrimp(60, 150, 55, 185, 'male'));
  assert.notEqual(pria, wanita);
  const dhr = (150 - 55) / (185 - 55);
  assert.ok(Math.abs(wanita - 60 * dhr * 0.86 * Math.exp(1.67 * dhr)) < 1e-9);
});

test('steadyDrift hanya menghitung cardiac drift untuk sesi easy & long_run', () => {
  const laps = [
    { km: 1, paceSec: 360, avgHr: 140 },
    { km: 2, paceSec: 360, avgHr: 142 },
    { km: 3, paceSec: 360, avgHr: 152 },
    { km: 4, paceSec: 360, avgHr: 156 },
  ];
  assert.ok(steadyDrift({ workoutType: 'easy', laps }) != null);
  assert.ok(steadyDrift({ workoutType: 'long_run', laps }) != null);
  assert.equal(steadyDrift({ workoutType: 'interval', laps }), null);
  assert.equal(steadyDrift({ workoutType: 'tempo', laps }), null);
});

test('jarak kustom (7.7K): distanceToKm, normalizeRaceDistance, defaultWeeklyKmFor, dan predictForDistance', async () => {
  const {
    distanceToKm,
    normalizeRaceDistance,
    defaultWeeklyKmFor,
    predictForDistance,
  } = await import('./predictor.ts');

  assert.equal(distanceToKm('5K'), 5);
  assert.equal(distanceToKm('10K'), 10);
  assert.equal(distanceToKm('21.1K'), 21.0975);
  assert.equal(distanceToKm('42.2K'), 42.195);
  assert.equal(distanceToKm('7.7K'), 7.7);
  assert.equal(distanceToKm('7,7 km'), 7.7);

  assert.equal(normalizeRaceDistance('7.7K'), '7.7K');
  assert.equal(normalizeRaceDistance(7.7), '7.7K');
  assert.equal(normalizeRaceDistance('0.2K'), null);
  assert.equal(normalizeRaceDistance('300K'), null);
  assert.equal(normalizeRaceDistance('abaikan'), null);

  assert.equal(defaultWeeklyKmFor('7.7K'), 23);
  assert.equal(defaultWeeklyKmFor('21.1K'), 45);

  const now = 100 * DAY_MS;
  const ws = [mk({ date: now - 2 * DAY_MS, distanceKm: 5, durationSec: 1500, workoutType: 'easy' })];
  const pred = predictForDistance(ws, now, '7.7K', 7.7);
  assert.ok(pred);
  assert.equal(pred.distance, '7.7K');
  assert.equal(pred.penaltyPct, 0);
  const expectedSec = riegelProject(1500, 5, 7.7);
  assert.ok(Math.abs(pred.finalSec - expectedSec) < 0.01);
});

test('penaltyPct menskalakan basis mingguan untuk riwayat pendek (14 hari = 7,56% untuk 3×10 km/minggu pada 21,1K)', () => {
  const now = 100 * DAY_MS;
  const days = [13, 11, 9, 6, 4, 2];
  const ws14 = days.map((d, i) =>
    mk({
      date: now - d * DAY_MS,
      distanceKm: 10,
      durationSec: 3600,
      workoutType: i === 5 ? 'long_run' : 'easy',
    }),
  );
  const pen14 = penaltyPct('21.1K', ws14, now);
  // Volume: 60 km / 2 minggu = 30 km/mgg -> 12% * (1 - 30/45) = 4,00%; Long run 10 km -> 8% * (1 - 10/18) = 3,56%
  assert.ok(Math.abs(pen14 - (0.04 + 0.08 * (8 / 18))) < 1e-9, `pen14=${pen14}`);

  // Riwayat 21 hari (3 minggu) dengan 90 km total -> tetap 30 km/mgg -> penalti tetap 7,56%
  const ws21 = [
    ...ws14,
    mk({ date: now - 20 * DAY_MS, distanceKm: 10, durationSec: 3600, workoutType: 'easy' }),
    mk({ date: now - 18 * DAY_MS, distanceKm: 10, durationSec: 3600, workoutType: 'easy' }),
    mk({ date: now - 16 * DAY_MS, distanceKm: 10, durationSec: 3600, workoutType: 'easy' }),
  ];
  const pen21 = penaltyPct('21.1K', ws21, now);
  assert.ok(Math.abs(pen21 - pen14) < 1e-9, `pen21=${pen21}`);
});


