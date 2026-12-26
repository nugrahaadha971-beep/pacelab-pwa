import test from 'node:test';
import assert from 'node:assert/strict';
import type { UserProfile, Workout } from './types.ts';
import { analyzeWorkoutPeriod, analyzeWorkoutSession, computeWeightedHalfSplit } from './sessionAnalysis.ts';
import { DAY_MS } from './workload.ts';

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);

const profile: UserProfile = {
  id: 'default',
  age: 25, // 180 - 25 = 155 bpm MAF
  restingHr: 55,
  maxHr: 190,
  targetDistance: '5K',
  targetRaceDate: Date.UTC(2027, 0, 31),
  targetTimeSec: 1620,
};

let seq = 0;
function makeWorkout(overrides: Partial<Workout>): Workout {
  return {
    id: ++seq,
    date: NOW - DAY_MS,
    source: 'fit',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 2100, // 7:00 /km
    avgPaceSecPerKm: 420,
    avgHr: 150,
    maxHr: 154,
    avgCadence: 168,
    elevationGain: 15,
    rpe: 4,
    laps: [
      { km: 1, paceSec: 425, avgHr: 147 },
      { km: 2, paceSec: 420, avgHr: 149 },
      { km: 3, paceSec: 418, avgHr: 150 },
      { km: 4, paceSec: 418, avgHr: 151 },
      { km: 5, paceSec: 419, avgHr: 152 },
    ],
    ...overrides,
  };
}

test('MAF: sesi disiplin di zona 145-155 bpm dinilai optimal (Sudah sesuai target)', () => {
  const w = makeWorkout({ avgHr: 150, maxHr: 154 });
  const res = analyzeWorkoutSession(w, { profile, curriculum: 'maf', mafAdjustment: 0 });
  assert.equal(res.targetZone, 'maf');
  assert.deepEqual(res.targetHrRange, [145, 155]);
  assert.equal(res.status, 'optimal');
  assert.equal(res.verdictLabel, 'Sudah sesuai target');
  assert.match(res.summary, /sudah benar/i);
});

test('MAF: HR rata-rata melewati batas atas 155 bpm dinilai off_target', () => {
  const w = makeWorkout({ avgHr: 162, maxHr: 168 });
  const res = analyzeWorkoutSession(w, { profile, curriculum: 'maf', mafAdjustment: 0 });
  assert.equal(res.status, 'off_target');
  assert.equal(res.verdictLabel, 'Belum sesuai zona target');
  assert.match(res.summary, /\+7 bpm/);
  assert.match(res.nextAction, /155 bpm/);
});

test('MAF: HR rata-rata masuk zona (151 bpm) tapi maxHr loncat ke 164 bpm dinilai caution', () => {
  const w = makeWorkout({ avgHr: 151, maxHr: 164 });
  const res = analyzeWorkoutSession(w, { profile, curriculum: 'maf', mafAdjustment: 0 });
  assert.equal(res.status, 'caution');
  assert.equal(res.verdictLabel, 'Sudah baik, perlu penyesuaian');
  assert.match(res.summary, /164 bpm/);
});

test('MAF: melambat di paruh kedua demi menjaga HR tetap di zona MAF dinilai positif pada pacing', () => {
  const w = makeWorkout({
    avgHr: 151,
    maxHr: 155,
    laps: [
      { km: 1, paceSec: 400, avgHr: 149 },
      { km: 2, paceSec: 405, avgHr: 151 },
      { km: 3, paceSec: 430, avgHr: 152 },
      { km: 4, paceSec: 435, avgHr: 152 },
    ],
  });
  const res = analyzeWorkoutSession(w, { profile, curriculum: 'maf', mafAdjustment: 0 });
  const paceCheck = res.checks.find((c) => c.key === 'pacing');
  assert.ok(paceCheck);
  assert.equal(paceCheck.tone, 'good');
  assert.match(paceCheck.title, /menjaga HR/i);
});

test('MAF: cardiac drift > 5% memicu status caution meski rata-rata HR masuk zona', () => {
  const w = makeWorkout({
    avgHr: 150,
    maxHr: 155,
    laps: [
      { km: 1, paceSec: 420, avgHr: 145 },
      { km: 2, paceSec: 420, avgHr: 146 },
      { km: 3, paceSec: 420, avgHr: 154 },
      { km: 4, paceSec: 420, avgHr: 155 },
    ],
  });
  const res = analyzeWorkoutSession(w, { profile, curriculum: 'maf', mafAdjustment: 0 });
  assert.equal(res.status, 'caution');
  assert.ok((res.metrics.driftPct ?? 0) > 5);
});

test('Program lain (Nike/Progresif): Easy Run memakai zona dinamis %HRR profil (60–70% HRR) dan menilai off_target saat HR tinggi', () => {
  // restingHr 55, maxHr 190 -> Z2 60–70% HRR = 55 + 0.6..0.7 * 135 = 136–150 bpm
  const w = makeWorkout({ workoutType: 'easy', avgHr: 165, maxHr: 172 });
  const res = analyzeWorkoutSession(w, { profile, curriculum: 'nike5k' });
  assert.equal(res.targetZone, 'easy');
  assert.deepEqual(res.targetHrRange, [136, 150]);
  assert.equal(res.status, 'off_target');
});

test('Sesi Interval: evaluasi memakai HR puncak lap karena jeda istirahat menurunkan HR rata-rata', () => {
  // maxHr 190 -> interval 90-96% = 171-183 bpm
  const w = makeWorkout({
    workoutType: 'interval',
    avgHr: 154,
    maxHr: 178,
    laps: [
      { km: 1, paceSec: 420, avgHr: 138 },
      { km: 2, paceSec: 270, avgHr: 176 },
      { km: 3, paceSec: 450, avgHr: 142 },
      { km: 4, paceSec: 268, avgHr: 178 },
    ],
  });
  const res = analyzeWorkoutSession(w, { profile, curriculum: 'nike5k' });
  assert.equal(res.targetZone, 'interval');
  assert.equal(res.status, 'optimal');
});

test('Sesi tanpa data HR menghasilkan status incomplete', () => {
  const w = makeWorkout({ source: 'manual', avgHr: null, maxHr: null, laps: [] });
  const res = analyzeWorkoutSession(w, { profile, curriculum: 'maf' });
  assert.equal(res.status, 'incomplete');
  assert.equal(res.verdictLabel, 'Data HR belum lengkap');
});

test('analyzeWorkoutPeriod menghitung persentase kepatuhan periode secara akurat', () => {
  const ws = [
    makeWorkout({ date: NOW - 1 * DAY_MS, avgHr: 150, maxHr: 154 }), // optimal
    makeWorkout({ date: NOW - 2 * DAY_MS, avgHr: 162, maxHr: 168 }), // off_target
    makeWorkout({ date: NOW - 3 * DAY_MS, avgHr: 149, maxHr: 153 }), // optimal
    makeWorkout({ date: NOW - 40 * DAY_MS, avgHr: 150, maxHr: 154 }), // di luar 28 hari
  ];
  const period = analyzeWorkoutPeriod(ws, NOW, 28, { profile, curriculum: 'maf' });
  assert.equal(period.summary.total, 3);
  assert.equal(period.summary.optimal, 2);
  assert.equal(period.summary.offTarget, 1);
  assert.equal(period.summary.compliancePct, 67);
});

// ── v2.3.0: aturan MAF usia ≤ 16 dan tanpa patokan pace VDOT ────────────────

test('MAF usia ≤ 16: batas HR memakai 165 bpm (zona 155–165); label & pesan menyebut aturan 165', () => {
  const young: UserProfile = { ...profile, age: 14 };
  const w = makeWorkout({ avgHr: 160, maxHr: 162 });
  const res = analyzeWorkoutSession(w, { profile: young, curriculum: 'maf', mafAdjustment: 0 });
  assert.equal(res.targetZone, 'maf');
  assert.deepEqual(res.targetHrRange, [155, 165]);
  assert.equal(res.status, 'optimal');
  assert.equal(res.targetZoneLabel, 'Zona MAF (180 − usia; 165 untuk usia ≤ 16)');
  // Usia tidak valid: tidak ada batas, dan pesan meminta usia dengan aturan yang sama.
  const noAge = analyzeWorkoutSession(w, { profile: { ...profile, age: 0 }, curriculum: 'maf', mafAdjustment: 0 });
  assert.equal(noAge.targetHrRange, null);
  const hrCheck = noAge.checks.find((c) => c.key === 'hr');
  assert.match(hrCheck?.detail ?? '', /\(180 − usia; 165 untuk usia ≤ 16\)/);
});

test('MAF tanpa catatan pace MAF (mafPaceSecPerKm null): dievaluasi dari zona HR, tidak memakai pace VDOT', () => {
  const w = makeWorkout({ avgHr: 150, maxHr: 154 }); // jenis easy, zona MAF 145–155 pada usia 25
  const res = analyzeWorkoutSession(w, { profile, curriculum: 'maf', mafAdjustment: 0, mafPaceSecPerKm: null, easyPaceSecPerKm: 360 });
  assert.equal(res.targetZone, 'maf');
  assert.deepEqual(res.targetHrRange, [145, 155]);
  assert.equal(res.status, 'optimal');
  // Patokan VDOT (360 dtk/km = 6:00) tidak mengubah hasil apa pun dan tidak muncul di teks.
  const without = analyzeWorkoutSession(w, { profile, curriculum: 'maf', mafAdjustment: 0, mafPaceSecPerKm: null });
  assert.deepEqual(res.checks, without.checks);
  const text = [res.summary, res.nextAction, ...res.checks.flatMap((c) => [c.title, c.detail])].join(' ');
  assert.doesNotMatch(text, /patokan santai|6:00/);
});

test('sesi tanpa HR: ringkasan menampilkan durasi aktual dari durationSec (M:SS)', () => {
  const w = makeWorkout({ source: 'manual', avgHr: null, maxHr: null, laps: [], distanceKm: 1.5, durationSec: 485 });
  const res = analyzeWorkoutSession(w, { profile, curriculum: 'maf' });
  assert.equal(res.status, 'incomplete');
  assert.match(res.summary, /1\.50 km \(8:05\)/);
});

test('Zona HR dinamis mengikuti %HRR Karvonen dan %HRmaks sesuai pengaturan profil', () => {
  // Profil Karvonen: restingHr 56, maxHr 196 -> Z2 60–70% HRR = 140–154 bpm
  const hrrProfile: UserProfile = { ...profile, restingHr: 56, maxHr: 196, hrMethod: 'hrr' };
  const w = makeWorkout({ workoutType: 'easy', avgHr: 148, maxHr: 153 });
  const resHrr = analyzeWorkoutSession(w, { profile: hrrProfile, curriculum: 'progressive5k' });
  assert.deepEqual(resHrr.targetHrRange, [140, 154]);
  assert.equal(resHrr.status, 'optimal');
  assert.match(resHrr.targetZoneLabel, /60–70% HRR/);
  assert.equal(resHrr.metrics.avgHrrPct, 66);
  assert.equal(resHrr.metrics.avgHrPctLabel, '66% HRR');

  // Profil %HRmaks: maxHr 196 -> Z2 60–70% HRmaks = 118–137 bpm
  const maxProfile: UserProfile = { ...hrrProfile, hrMethod: 'hrmax' };
  const resMax = analyzeWorkoutSession(w, { profile: maxProfile, curriculum: 'progressive5k' });
  assert.deepEqual(resMax.targetHrRange, [118, 137]);
  assert.equal(resMax.status, 'off_target');
  assert.match(resMax.targetZoneLabel, /60–70% HRmaks/);
  assert.equal(resMax.metrics.avgHrrPct, null);
  assert.equal(resMax.metrics.avgHrPctLabel, '76% HRmaks');
});

test('matchedPlan kustom dari program jadwal dipakai sebagai rentang HR target aktif', () => {
  const w = makeWorkout({ workoutType: 'easy', avgHr: 146, maxHr: 151 });
  const dateIso = new Date(w.date).toISOString().slice(0, 10);
  const res = analyzeWorkoutSession(w, {
    profile,
    curriculum: 'custom',
    plannedSessions: [
      {
        id: 'cp-test-1',
        weekNo: 1,
        phase: 'base',
        kind: 'recovery',
        name: 'Easy Aerobic Z2',
        steps: ['Easy 40 menit Z2'],
        date: dateIso,
        baseDate: dateIso,
        distanceKm: null,
        durationMin: 40,
        pace: null,
        zone: 'easy',
        hr: [140, 154],
      },
    ],
  });
  assert.deepEqual(res.targetHrRange, [140, 154]);
  assert.equal(res.status, 'optimal');
});

test('driftReason menjelaskan alasan drift tidak tersedia dan metrik biomekanik aktif dihitung', () => {
  const shortRun = makeWorkout({
    workoutType: 'easy',
    durationSec: 1200,
    laps: [
      { km: 1, paceSec: 420, avgHr: 142, avgCadence: 172, avgStepLengthM: 0.83 },
      { km: 2, paceSec: 425, avgHr: 144, avgCadence: 170, avgStepLengthM: 0.83 },
    ],
    calories: 182,
    maxCadence: 178,
    runPaceSecPerKm: 410,
    runAvgCadence: 172,
    runAvgStepLengthM: 0.85,
    runAvgHr: 145,
    runEfficiencyFactor: 1.01,
  });
  const res = analyzeWorkoutSession(shortRun, { profile, curriculum: 'progressive5k' });
  assert.equal(res.metrics.driftPct, null);
  assert.equal(res.metrics.driftReason, 'Butuh min. 4 km dengan data HR');
  const underThresholdRun = analyzeWorkoutSession({ ...shortRun, durationSec: 900 }, { profile, curriculum: 'progressive5k' });
  assert.equal(underThresholdRun.metrics.driftReason, 'Butuh durasi kontinu ≥ 20 mnt');
  assert.equal(res.metrics.calories, 182);
  assert.equal(res.metrics.runAvgCadence, 172);
  assert.equal(res.metrics.maxCadence, 178);
  assert.equal(res.metrics.runAvgStepLengthM, 0.85);
  assert.equal(res.metrics.runEf, 1.01);
  assert.match(res.metrics.biomechanicalNote ?? '', /172 spm/);
});

test('biomechanicalNote: sesi interval dan tempo tidak memakai frasa "ritme santai" dan menampilkan kadens kerja pada interval', () => {
  const intervalRun = makeWorkout({
    workoutType: 'interval',
    avgPaceSecPerKm: 389,
    avgHr: 162,
    maxHr: 184,
    avgCadence: 132,
    runAvgCadence: 164,
    runAvgStepLengthM: 0.94,
    maxCadence: 236, // data lama di IndexedDB yang harus disanitasi defensif
    intervalLaps: [
      { lap: 1, stepType: 'warmup', durationSec: 300, distanceKm: 0.7, paceSec: 428, avgHr: 140, avgCadence: 160 },
      { lap: 2, stepType: 'run', durationSec: 120, distanceKm: 0.35, paceSec: 343, avgHr: 175, maxHr: 182, avgCadence: 167 },
      { lap: 3, stepType: 'recover', durationSec: 60, distanceKm: 0.08, paceSec: 750, avgHr: 146, avgCadence: 112 },
      { lap: 4, stepType: 'run', durationSec: 120, distanceKm: 0.35, paceSec: 343, avgHr: 177, maxHr: 184, avgCadence: 167 },
    ],
  });
  const resInterval = analyzeWorkoutSession(intervalRun, { profile, curriculum: 'progressive5k' });
  assert.doesNotMatch(resInterval.metrics.biomechanicalNote ?? '', /ritme santai/i);
  assert.match(resInterval.metrics.biomechanicalNote ?? '', /kadens kerja 167 spm/i);
  assert.equal(resInterval.metrics.maxCadence, null);

  const tempoRun = makeWorkout({
    workoutType: 'tempo',
    avgHr: 168,
    maxHr: 176,
    avgCadence: 162,
    runAvgCadence: 162,
    runAvgStepLengthM: 0.99,
  });
  const resTempo = analyzeWorkoutSession(tempoRun, { profile, curriculum: 'progressive5k' });
  assert.doesNotMatch(resTempo.metrics.biomechanicalNote ?? '', /ritme santai/i);
  assert.match(resTempo.metrics.biomechanicalNote ?? '', /ritme kerja terkendali/i);
});

test('splitDeltaSec berbobot jarak: km terakhir parsial 0,97 km (11:05/km) mencegah bias negatif -26 dtk', () => {
  const partialSession = makeWorkout({
    workoutType: 'tempo',
    distanceKm: 2.97,
    durationSec: 1755,
    avgPaceSecPerKm: 1755 / 2.97,
    laps: [
      { km: 1, paceSec: 568, avgHr: 148, distM: 1000 },
      { km: 2, paceSec: 542, avgHr: 156, distM: 1000 },
      { km: 3, paceSec: (645 * 1000) / 970, avgHr: 162, distM: 970, isPartial: true },
    ],
  });
  const res = analyzeWorkoutSession(partialSession, { profile, curriculum: 'progressive5k' });
  assert.ok(res.metrics.splitDeltaSec != null && res.metrics.splitDeltaSec > 50);

  // Ekor sangat pendek (< 500 m) dikecualikan bila sudah ada >= 2 lap penuh
  const tinyTail = makeWorkout({
    workoutType: 'easy',
    distanceKm: 2.2,
    durationSec: 1240,
    avgPaceSecPerKm: 1240 / 2.2,
    laps: [
      { km: 1, paceSec: 560, avgHr: 140, distM: 1000 },
      { km: 2, paceSec: 540, avgHr: 144, distM: 1000 },
      { km: 3, paceSec: 700, avgHr: 130, distM: 200, isPartial: true },
    ],
  });
  const resTiny = analyzeWorkoutSession(tinyTail, { profile, curriculum: 'progressive5k' });
  assert.equal(Math.round(resTiny.metrics.splitDeltaSec ?? 0), -20);
});

test('narrativeItems Easy Z2 lengkap: merangkum semua kartu metrik, spike HR, label EF bertanggal, dan tanpa duplikasi verbatim', () => {
  const hrrProfile: UserProfile = { ...profile, restingHr: 59, maxHr: 195, hrMethod: 'hrr' }; // Z2 141-154
  const prevEasy = makeWorkout({
    date: NOW - 4 * DAY_MS,
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 2250,
    avgPaceSecPerKm: 450,
    avgHr: 147,
    efficiencyFactor: 0.91,
  });
  const curEasy = makeWorkout({
    date: NOW - DAY_MS,
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 2150,
    avgPaceSecPerKm: 430,
    runPaceSecPerKm: 422,
    avgHr: 149,
    maxHr: 179, // spike jauh di atas Z2 (154)
    avgCadence: 166,
    runAvgCadence: 170,
    runAvgStepLengthM: 0.85,
    elevationGain: 28,
    calories: 320,
    efficiencyFactor: 0.95,
    runEfficiencyFactor: 0.97,
    trimp: 58,
    laps: [
      { km: 1, paceSec: 418, avgHr: 142, distM: 1000 },
      { km: 2, paceSec: 420, avgHr: 146, distM: 1000 },
      { km: 3, paceSec: 438, avgHr: 151, distM: 1000 },
      { km: 4, paceSec: 441, avgHr: 153, distM: 1000 },
    ],
  });

  const res = analyzeWorkoutSession(curEasy, {
    profile: hrrProfile,
    curriculum: 'progressive5k',
    previousWorkouts: [prevEasy, curEasy],
    shoeName: 'Asics Cumulus 28',
  });

  const items = res.narrativeItems ?? [];
  const keys = items.map((i) => i.key);
  assert.deepEqual(keys, ['hr', 'pace', 'cadence', 'ef', 'load', 'calories_shoe']);

  const hrItem = items.find((i) => i.key === 'hr')!;
  assert.match(hrItem.text, /149 bpm/);
  assert.match(hrItem.text, /% HRR/);
  assert.match(hrItem.text, /179 bpm/);
  assert.match(hrItem.text, /drift|akselerasi|spike/i);

  const efItem = items.find((i) => i.key === 'ef')!;
  assert.match(efItem.text, /EF 0,95/);
  assert.match(efItem.text, /EF Lari 0,97/);
  assert.match(efItem.text, /vs sesi terakhir \(\d+ [A-Za-z]+\)/);

  const loadItem = items.find((i) => i.key === 'load')!;
  assert.match(loadItem.text, /TRIMP 58/);
  assert.match(loadItem.text, /sedang/i);
  assert.match(loadItem.text, /cardiac drift/i);
  assert.match(loadItem.text, /\+28 m/);

  const csItem = items.find((i) => i.key === 'calories_shoe')!;
  assert.match(csItem.text, /320 kkal/);
  assert.match(csItem.text, /Asics Cumulus 28/);

  // Tidak ada duplikasi verbatim antara summary di luar akordeon dan teks item di dalam akordeon
  assert.doesNotMatch(res.summary, /\n|•/);
  const sentences = res.summary.split(/(?<=\.)\s+/).filter(Boolean);
  assert.ok(sentences.length >= 2 && sentences.length <= 4, `Expected 2-4 sentences, got ${sentences.length}`);
  assert.match(res.summary, /149 bpm/);
  assert.match(res.summary, /179 bpm/);
  assert.match(res.summary, /drift|akselerasi|sensor/i);
  assert.match(res.summary, /7:10 \/km/);
  assert.match(res.summary, /EF\)\s*0,95/);
  assert.match(res.summary, /vs sesi terakhir \(\d+ [A-Za-z]+\)/);
  assert.match(res.summary, /TRIMP 58/);
  assert.match(res.summary, /\+28 m/);
  assert.match(res.summary, /170 spm/);
  assert.doesNotMatch(res.summary, /\.\.|,\.|,\s*\./);
  for (const it of items) {
    assert.notEqual(it.text.trim(), res.summary.trim());
    assert.doesNotMatch(it.text, /\b(null|undefined|NaN)\b|(?<!\d)–|–(?!\d)/);
  }
  assert.doesNotMatch(res.summary, /\b(null|undefined|NaN)\b|(?<!\d)–|–(?!\d)/);
});

test('split parsial 0,45 km: splitDeltaSec, splitRatio, dan narasi Pace konsisten (tidak kontradiktif Negative Split)', () => {
  const w = makeWorkout({
    workoutType: 'easy',
    distanceKm: 4.45,
    durationSec: 1920,
    avgPaceSecPerKm: 431,
    splitRatio: 0.94, // nilai lama basi yang tidak boleh menimpa hitungan berbobot
    avgHr: 147,
    maxHr: 152,
    laps: [
      { km: 1, paceSec: 420, avgHr: 144, distM: 1000 },
      { km: 2, paceSec: 420, avgHr: 146, distM: 1000 },
      { km: 3, paceSec: 441, avgHr: 149, distM: 1000 },
      { km: 4, paceSec: 441, avgHr: 150, distM: 1000 },
      { km: 5, paceSec: 320, avgHr: 152, distM: 450, isPartial: true },
    ],
  });

  const split = computeWeightedHalfSplit(w.laps);
  assert.equal(Math.round(split.splitDeltaSec ?? 0), 21);
  assert.equal(split.excludedPartialCount, 1);
  assert.equal(split.partialLapDistM, 450);
  assert.ok((split.splitRatio ?? 0) > 1.02);

  const res = analyzeWorkoutSession(w, {
    profile: { ...profile, restingHr: 59, maxHr: 195, hrMethod: 'hrr' },
    curriculum: 'progressive5k',
  });
  const paceItem = (res.narrativeItems ?? []).find((i) => i.key === 'pace')!;
  assert.match(paceItem.text, /Positive Split/);
  assert.doesNotMatch(paceItem.text, /Negative Split/i);
  assert.match(paceItem.text, /0,45 km/);
  assert.match(res.summary, /Positive Split \+21 dtk\/km/);
  assert.match(res.summary, /tanpa lap akhir parsial 0,45 km/);
  assert.doesNotMatch(res.summary, /Negative Split/i);
});

test('data parsial / null / NaN: metrik kosong dilewati bersih tanpa null, undefined, NaN, atau –', () => {
  const sparse = makeWorkout({
    source: 'manual',
    workoutType: 'easy',
    distanceKm: 3,
    durationSec: 1350,
    avgPaceSecPerKm: 450,
    avgHr: null,
    maxHr: null,
    avgCadence: null,
    runAvgCadence: null,
    avgStepLengthM: null,
    runAvgStepLengthM: null,
    efficiencyFactor: Number.NaN,
    calories: null,
    elevationGain: null,
    laps: [],
  });
  const res = analyzeWorkoutSession(sparse, { profile, curriculum: 'progressive5k' });
  const items = res.narrativeItems ?? [];
  assert.equal(items.some((i) => i.key === 'hr'), false);
  assert.equal(items.some((i) => i.key === 'ef'), false);
  assert.equal(items.some((i) => i.key === 'cadence'), false);
  assert.equal(items.some((i) => i.key === 'calories_shoe'), false);

  const combined = [res.summary, res.nextAction, ...items.map((i) => i.text)].join(' ');
  assert.doesNotMatch(combined, /\b(null|undefined|NaN)\b|–/);
  assert.doesNotMatch(res.summary, /\.\.|,\.|,\s*\.|\n|•/);
});

