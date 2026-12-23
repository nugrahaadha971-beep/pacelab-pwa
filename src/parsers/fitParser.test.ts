import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFit } from './fitParser.ts';
import { fitToActivity } from './core/fitActivity.ts';
import { toDraft } from './core/toDraft.ts';
import { detectActivityCategory } from './detectActivityCategory.ts';
import { buildActivityInsights } from '../engine/analytics/activityInsights.ts';
import { CURRENT_PARSER_VERSION } from '../analytics/thresholds.ts';

const T0 = 1_100_000_000; // timestamp FIT (detik sejak 1989-12-31)

/** Berkas FIT sintetis: record (definisi lokal 0), record terkompresi, session (lokal 1). */
function buildFit(): ArrayBuffer {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  u8(0x40, 0, 0); u16(20); u8(3, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02);
  u8(0x00); u32(T0); u32(0); u8(140);
  u8(0x00); u32(T0 + 300); u32(100000); u8(150);
  u8(0x80 | ((T0 + 305) & 0x1f)); u32(200000); u8(160);

  u8(0x41, 0, 0); u16(18); u8(6, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 16, 1, 0x02, 17, 1, 0x02, 22, 2, 0x84);
  u8(0x01); u32(T0); u32(305000); u32(200000); u8(150, 160); u16(25);

  const n = b.length;
  const hdr = [14, 16, 0, 0, n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0];
  return new Uint8Array([...hdr, ...b, 0, 0]).buffer;
}

test('FIT: jarak, durasi, HR, elevasi dari session', () => {
  const r = parseFit(buildFit());
  assert.equal(r.source, 'fit');
  assert.equal(r.distanceKm, 2);
  assert.equal(r.durationSec, 305);
  assert.equal(r.avgHr, 150);
  assert.equal(r.maxHr, 160);
  assert.equal(r.elevationGain, 25);
  assert.equal(r.date, (T0 + 631065600) * 1000);
});

test('FIT: split per km dari record', () => {
  assert.equal(parseFit(buildFit()).laps[0].paceSec, 300);
});

test('FIT: tolak berkas bukan FIT', () => {
  assert.throws(() => parseFit(new ArrayBuffer(20)), /Bukan berkas FIT/);
});

test('FIT: berkas terpotong melempar error ramah, bukan RangeError', () => {
  // Header valid dengan dataSize = 10, tapi definisi record terpotong
  const bytes = new Uint8Array([
    14, 16, 0, 0, 10, 0, 0, 0, 0x2e, 0x46, 0x49, 0x54, 0, 0,
    0x40, 0, 0, 20, 0, 5, 253, 4, 0, 0,
    0, 0,
  ]);
  assert.throws(() => parseFit(bytes.buffer), /terpotong/i);
});

function buildFitWithSessionExtra({ sport, cadence, timerSec }: { sport?: number; cadence?: number; timerSec?: number }): ArrayBuffer {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  u8(0x41, 0, 0); u16(18);
  const fields: Array<[number, number, number, () => void]> = [
    [2, 4, 0x86, () => u32(T0)],
    [7, 4, 0x86, () => u32(420_000)],
    [9, 4, 0x86, () => u32(200_000)],
  ];
  if (timerSec !== undefined) fields.push([8, 4, 0x86, () => u32(timerSec * 1000)]);
  if (sport !== undefined) fields.push([5, 1, 0x00, () => u8(sport)]);
  if (cadence !== undefined) fields.push([18, 1, 0x02, () => u8(cadence)]);
  u8(fields.length);
  for (const [num, size, base] of fields) u8(num, size, base);
  u8(0x01);
  for (const [, , , write] of fields) write();

  const n = b.length;
  const hdr = [14, 16, 0, 0, n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0];
  return new Uint8Array([...hdr, ...b, 0, 0]).buffer;
}

test('FIT: menolak sport non-lari (mis. sepeda=2) dan menerima running (1)', () => {
  assert.throws(() => parseFit(buildFitWithSessionExtra({ sport: 2 })), /bukan aktivitas lari/i);
  assert.equal(parseFit(buildFitWithSessionExtra({ sport: 1 })).distanceKm, 2);
});

test('FIT: cadence >= 120 dianggap sudah spm dan tidak dikali 2 lagi', () => {
  assert.equal(parseFit(buildFitWithSessionExtra({ sport: 1, cadence: 174 })).avgCadence, 174);
  assert.equal(parseFit(buildFitWithSessionExtra({ sport: 1, cadence: 86 })).avgCadence, 172);
});

test('FIT: memakai total_timer_time (field 8) bila ada, fallback ke total_elapsed_time (field 7)', () => {
  const withPause = parseFit(buildFitWithSessionExtra({ sport: 1, timerSec: 300 }));
  assert.equal(withPause.durationSec, 300);
  assert.equal(withPause.avgPaceSecPerKm, 150);

  const withoutTimer = parseFit(buildFitWithSessionExtra({ sport: 1 }));
  assert.equal(withoutTimer.durationSec, 420);
  assert.equal(withoutTimer.avgPaceSecPerKm, 210);
});

test('FIT: mengekstrak total_calories, max_cadence, step_length (0.1 mm & turunan), pesan lap, serta metrik lari aktif', () => {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  // Local 0: record (global 20): ts(253), dist(5, cm), hr(3), cad(4), step_length(85, uint16 0.1mm)
  u8(0x40, 0, 0); u16(20);
  u8(5, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02, 85, 2, 0x84);
  const pushRec = (ts: number, dist: number, hr: number, cad: number, step: number) => {
    u8(0x00); u32(ts); u32(dist); u8(hr, cad); u16(step);
  };
  const pushSpan = (fromT: number, toT: number, fromD: number, toD: number, hr: number, cad: number, step: number, dtSec = 30) => {
    const steps = Math.round((toT - fromT) / dtSec);
    for (let k = 1; k <= steps; k++) {
      const dist = k === steps ? toD : Math.round(fromD + ((toD - fromD) * k) / steps);
      pushRec(fromT + k * dtSec, dist, hr, cad, step);
    }
  };
  // Interval ≤ 30 dtk agar tidak terpicu guard jeda PAUSE_GAP_SEC (30 dtk)
  pushRec(T0, 0, 138, 84, 9200);                              // start
  pushSpan(T0, T0 + 180, 0, 50_000, 142, 85, 9300);           // 2.78 m/s, cad 170, step 0.93m
  pushSpan(T0 + 180, T0 + 360, 50_000, 100_000, 146, 86, 9500); // 2.78 m/s, cad 172, step 0.95m (KM 1)
  pushSpan(T0 + 360, T0 + 420, 100_000, 106_000, 118, 56, 0xFFFF); // 1.0 m/s walk 60s, cad 112, step missing -> derived
  pushSpan(T0 + 420, T0 + 600, 106_000, 156_000, 148, 86, 9600); // 2.78 m/s, cad 172, step 0.96m
  pushSpan(T0 + 600, T0 + 780, 156_000, 206_000, 150, 88, 9800); // 2.78 m/s, cad 176, step 0.98m (KM 2)

  // Local 1: lap (global 19): start(2), timer(8), dist(9), calories(11), avg_hr(15), avg_cad(17), avg_step(134), avg_speed(110, mm/s)
  u8(0x41, 0, 0); u16(19);
  u8(8, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 11, 2, 0x84, 15, 1, 0x02, 17, 1, 0x02, 134, 2, 0x84, 110, 2, 0x84);
  // Lap 1: 360s, 1000m, 75 kkal, HR 144, cad 85 (->170), step 9400 (0.94m), speed 2778 (2.778 m/s)
  u8(0x01); u32(T0); u32(360_000); u32(100_000); u16(75); u8(144, 85); u16(9400); u16(2778);
  // Lap 2: 420s, 1060m, 80 kkal, HR 140, cad 78 (->156), step 8900 (0.89m), speed 2524 (2.524 m/s)
  u8(0x01); u32(T0 + 360); u32(420_000); u32(106_000); u16(80); u8(140, 78); u16(8900); u16(2524);

  // Local 2: session (global 18): start(2), elapsed(7), timer(8), dist(9), calories(11), sport(5), avg_hr(16), max_hr(17), avg_cad(18), max_cad(19), avg_step(142)
  u8(0x42, 0, 0); u16(18);
  u8(11, 2, 4, 0x86, 7, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 11, 2, 0x84, 5, 1, 0x00, 16, 1, 0x02, 17, 1, 0x02, 18, 1, 0x02, 19, 1, 0x02, 142, 2, 0x84);
  u8(0x02); u32(T0); u32(780_000); u32(780_000); u32(206_000); u16(155); u8(1, 142, 152, 82, 91); u16(9300);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const r = parseFit(buf);

  assert.equal(r.calories, 155);
  assert.equal(r.maxCadence, 182);
  assert.equal(r.avgStepLengthM, 0.93);
  assert.equal(r.laps.length, 2);
  assert.equal(r.laps[0].avgCadence, 171);
  assert.equal(r.laps[0].avgStepLengthM, 0.94);
  assert.equal(r.laps[1].avgCadence, 165);
  assert.equal(r.intervalLaps?.length, 2);
  assert.equal(r.intervalLaps?.[0].lap, 1);
  assert.equal(r.intervalLaps?.[0].calories, 75);
  assert.equal(r.intervalLaps?.[0].avgCadence, 170);
  assert.equal(r.intervalLaps?.[0].avgStepLengthM, 0.94);

  // Active run & walk breakdown
  assert.equal(r.runSec, 720);
  assert.equal(r.walkSec, 60);
  assert.ok((r.runAvgCadence ?? 0) >= 171);
  assert.ok((r.runAvgStepLengthM ?? 0) >= 0.94);
  assert.ok((r.runAvgHr ?? 0) >= 145);
  assert.ok((r.runEfficiencyFactor ?? 0) > 1);
  assert.ok((r.walkPaceSecPerKm ?? 0) >= 950);
  assert.equal(r.walkAvgHr, 118);
  assert.equal(r.walkAvgCadence, 112);
  assert.equal(r.walkAvgStepLengthM, 0.54);
});

test('FIT: fallback session.avgCadence mengabaikan record cadence bernilai 0', () => {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  // Local 0: record (ts, dist, hr, cad)
  u8(0x40, 0, 0); u16(20);
  u8(4, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02);
  const rows = [
    [T0, 0, 120, 0],
    [T0 + 20, 0, 122, 0],
    [T0 + 40, 5_000, 140, 84],
    [T0 + 60, 10_000, 144, 86],
  ];
  for (const [ts, dist, hr, cad] of rows) {
    u8(0x00); u32(ts); u32(dist); u8(hr, cad);
  }

  // Local 1: session tanpa field avg_cadence (18)
  u8(0x41, 0, 0); u16(18);
  u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
  u8(0x01); u32(T0); u32(60_000); u32(10_000); u8(1);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const r = parseFit(buf);
  assert.equal(r.avgCadence, 170);
});

test('FIT: laps[] memakai bobot Δt dan melewati jeda (dt > 10 dtk dan kecepatan < 0.5 m/s)', () => {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  u8(0x40, 0, 0); u16(20);
  u8(4, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02);
  const rec = (ts: number, dist: number, hr: number, cad: number) => {
    u8(0x00); u32(ts); u32(dist); u8(hr, cad);
  };
  let ts = T0;
  let dist = 0;
  rec(ts, dist, 130, 70);
  // 5 × 2 dtk = 10 dtk @ 140 spm (2.5 m/s -> 25 m)
  for (let i = 0; i < 5; i++) {
    ts += 2;
    dist += 500;
    rec(ts, dist, 140, 70);
  }
  // Jeda 60 dtk hanya maju 5 m (< 0.5 m/s) dengan kadens rendah 100 spm -> harus dilewati
  ts += 60;
  dist += 500;
  rec(ts, dist, 115, 50);
  // 13 × 30 dtk = 390 dtk @ 180 spm (2.5 m/s -> 975 m; total 1005 m memicu KM 1)
  for (let i = 0; i < 13; i++) {
    ts += 30;
    dist += 7_500;
    rec(ts, dist, 152, 90);
  }

  u8(0x41, 0, 0); u16(18);
  u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
  u8(0x01); u32(T0); u32(400_000); u32(dist); u8(1);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const r = parseFit(buf);
  assert.equal(r.laps.length, 1);
  // Bobot Δt tanpa jeda: (140*10 + 180*390) / 400 = 179
  assert.equal(r.laps[0].avgCadence, 179);
  assert.equal(Math.round(r.laps[0].paceSec), 398);
});

test('FIT: mengekstrak max_heart_rate (field 16) dan intensity (field 23) untuk tipe lap Warmup/Kerja/Recover/Cooldown', () => {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  // Local 1: lap (global 19): start(2), timer(8), dist(9), avg_hr(15), max_hr(16), avg_cad(17), intensity(23)
  u8(0x41, 0, 0); u16(19);
  u8(7, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 15, 1, 0x02, 16, 1, 0x02, 17, 1, 0x02, 23, 1, 0x00);
  // Lap 1: Warmup (2), 180s, 350m, avgHR 128, maxHR 138, cad 80 (160)
  u8(0x01); u32(T0); u32(180_000); u32(35_000); u8(128, 138, 80, 2);
  // Lap 2: Active/Kerja (0), 75s, 190m, avgHR 166, maxHR 184, cad 84 (168)
  u8(0x01); u32(T0 + 180); u32(75_000); u32(19_000); u8(166, 184, 84, 0);
  // Lap 3: Rest/Recover (1), 45s, 60m, avgHR 136, maxHR 158, cad 58 (116)
  u8(0x01); u32(T0 + 255); u32(45_000); u32(6_000); u8(136, 158, 58, 1);
  // Lap 4: Cooldown (3), 120s, 220m, avgHR 132, maxHR 144, cad 76 (152)
  u8(0x01); u32(T0 + 300); u32(120_000); u32(22_000); u8(132, 144, 76, 3);

  // Local 2: session (global 18)
  u8(0x42, 0, 0); u16(18);
  u8(5, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00, 16, 1, 0x02);
  u8(0x02); u32(T0); u32(420_000); u32(82_000); u8(1, 145);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const r = parseFit(buf);

  assert.equal(r.intervalLaps?.length, 4);
  assert.deepEqual(
    r.intervalLaps?.map((l) => l.stepType),
    ['warmup', 'run', 'recover', 'cooldown'],
  );
  assert.equal(r.intervalLaps?.[1].avgHr, 166);
  assert.equal(r.intervalLaps?.[1].maxHr, 184);
  assert.equal(r.intervalLaps?.[1].avgCadence, 168);
  assert.equal(r.intervalLaps?.[1].distanceKm, 0.19);
});

test('FIT: mengklasifikasikan lap Run vs Recover otomatis bila intensity tidak ada tapi kontras pace jelas', () => {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  // Local 1: lap tanpa field intensity (23)
  u8(0x41, 0, 0); u16(19);
  u8(5, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 15, 1, 0x02, 16, 1, 0x02);
  // 4 lap bergantian cepat (~6:30/km) dan jalan (~12:30/km)
  u8(0x01); u32(T0); u32(75_000); u32(19_000); u8(162, 178);
  u8(0x01); u32(T0 + 75); u32(45_000); u32(6_000); u8(138, 155);
  u8(0x01); u32(T0 + 120); u32(75_000); u32(19_000); u8(168, 183);
  u8(0x01); u32(T0 + 195); u32(45_000); u32(6_000); u8(140, 158);

  u8(0x42, 0, 0); u16(18);
  u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
  u8(0x02); u32(T0); u32(240_000); u32(50_000); u8(1);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const r = parseFit(buf);

  assert.deepEqual(
    r.intervalLaps?.map((l) => l.stepType),
    ['run', 'recover', 'run', 'recover'],
  );
  assert.equal(r.intervalLaps?.[2].maxHr, 183);
});

test('FIT: file rpm_per_foot dengan spike record[4]=118 (236 spm), sess[19]=118, atau spike tunggal <=220 tidak menghasilkan maxCadence anomali', () => {
  const build = (recCads: number[], sessMaxCad: number) => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => { b.push(...xs); };
    const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
    const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

    u8(0x40, 0, 0); u16(20);
    u8(4, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02);
    recCads.forEach((cad, i) => {
      u8(0x00);
      u32(T0 + i * 2);
      u32(i * 500);
      u8(155, cad);
    });

    // session: start(2), timer(7), dist(9), sport(5), avg_cad(18), max_cad(19)
    u8(0x41, 0, 0); u16(18);
    u8(6, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00, 18, 1, 0x02, 19, 1, 0x02);
    u8(0x01); u32(T0); u32((recCads.length - 1) * 2000); u32((recCads.length - 1) * 500); u8(1, 82, sessMaxCad);

    return new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  };

  // Spike raw=118 (236 spm > 225) di record dan session[19]
  const r236 = parseFit(build([82, 83, 82, 84, 118, 83, 82, 84], 118));
  assert.equal(r236.avgCadence, 164);
  assert.equal(r236.maxCadence, 168);

  // Spike tunggal raw=108 (216 spm <= 220 tapi jauh di atas p99 tanpa dukungan tetangga)
  const r216 = parseFit(build([82, 83, 82, 84, 108, 83, 82, 84], 108));
  assert.equal(r216.maxCadence, 168);
});

test('FIT: file bersatuan spm dengan titik jalan 118 spm tidak digandakan menjadi 236 spm', () => {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  u8(0x40, 0, 0); u16(20);
  u8(4, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02);
  const cads = [162, 164, 166, 118, 116, 164, 168, 164];
  let distCm = 0;
  // Interval 15 dtk (5 interval lari = 75 dtk >= MIN_RUN_PHASE_SEC 60 dtk) agar fase lari tetap terpisah dari jalan
  cads.forEach((cad, i) => {
    if (i > 0) distCm += cad < 130 ? 1800 : 3600; // 1.2 m/s jalan vs 2.4 m/s lari (dt = 15 dtk)
    u8(0x00);
    u32(T0 + i * 15);
    u32(distCm);
    u8(cad < 130 ? 128 : 160, cad);
  });

  // session dengan avg_cadence 158 (>= 120 -> satuan spm) dan max_cadence 168
  u8(0x41, 0, 0); u16(18);
  u8(6, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00, 18, 1, 0x02, 19, 1, 0x02);
  u8(0x01); u32(T0); u32((cads.length - 1) * 15000); u32(distCm); u8(1, 158, 168);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const r = parseFit(buf);
  assert.equal(r.avgCadence, 158);
  assert.equal(r.maxCadence, 168);
  assert.equal(r.walkAvgCadence, 117);
});

test('FIT: hr=0 (dropout) dibuang dari avgHr/lap dan maxHr=245 atau spike tunggal 215 ditolak', () => {
  const build = (hrs: number[], sessAvgHr: number | null, sessMaxHr: number | null) => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => { b.push(...xs); };
    const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
    const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

    u8(0x40, 0, 0); u16(20);
    u8(4, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02);
    hrs.forEach((hr, i) => {
      u8(0x00);
      u32(T0 + i * 2);
      u32(i * 500);
      u8(hr, 82);
    });

    u8(0x41, 0, 0); u16(18);
    u8(6, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00, 16, 1, 0x02, 17, 1, 0x02);
    u8(0x01); u32(T0); u32((hrs.length - 1) * 2000); u32((hrs.length - 1) * 500);
    u8(1, sessAvgHr ?? 0xff, sessMaxHr ?? 0xff);

    return new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  };

  // hr=0 harus diabaikan dari avgHr; sessMaxHr=245 (>220) ditolak
  const rDrop = parseFit(build([0, 150, 152, 0, 154, 156, 152, 150], null, 245));
  assert.equal(rDrop.avgHr, 152);
  assert.equal(rDrop.maxHr, 156);

  // Spike tunggal 215 jauh di atas pRef tanpa dukungan tetangga harus ditolak
  const rSpike = parseFit(build([150, 152, 151, 215, 153, 152, 151, 150], null, 215));
  assert.equal(rSpike.maxHr, 153);
});

test('FIT: sisa km terakhir parsial 2,97 km di-flush dengan distM dan isPartial=true', () => {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  u8(0x40, 0, 0); u16(20);
  u8(4, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02);
  const rows: [number, number, number][] = [
    [T0, 0, 140],
    [T0 + 568, 100_000, 148],     // KM 1: 1000 m, 568 dtk (9:28)
    [T0 + 1110, 200_000, 156],    // KM 2: 1000 m, 542 dtk (9:02)
    [T0 + 1755, 297_000, 162],    // KM 3 parsial: 970 m, 645 dtk (11:05)
  ];
  for (const [ts, distCm, hr] of rows) {
    u8(0x00); u32(ts); u32(distCm); u8(hr, 80);
  }
  u8(0x41, 0, 0); u16(18);
  u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
  u8(0x01); u32(T0); u32(1755_000); u32(297_000); u8(1);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const r = parseFit(buf);
  assert.equal(r.laps.length, 3);
  assert.equal(r.laps[0].distM, 1000);
  assert.equal(r.laps[0].isPartial, undefined);
  assert.equal(r.laps[2].km, 3);
  assert.equal(r.laps[2].distM, 970);
  assert.equal(r.laps[2].isPartial, true);
  assert.ok(Math.abs(r.laps[2].paceSec - (645 * 1000) / 970) < 0.5);
  assert.equal(r.parserVersion, CURRENT_PARSER_VERSION);
});

test('fitToActivity: lonjakan speedMs > 9 m/s diset null dan parserVersion terisi di parseFit', () => {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  u8(0x40, 0, 0); u16(20);
  u8(4, 253, 4, 0x86, 5, 4, 0x86, 6, 2, 0x84, 3, 1, 0x02);
  u8(0x00); u32(T0); u32(0); u16(3000); u8(140);       // 3.0 m/s (valid)
  u8(0x00); u32(T0 + 10); u32(15_000); u16(12000); u8(145); // 12.0 m/s (outlier -> null)
  u8(0x00); u32(T0 + 20); u32(18_000); u16(3000); u8(148);  // 3.0 m/s (valid)

  u8(0x41, 0, 0); u16(18);
  u8(3, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86);
  u8(0x01); u32(T0); u32(20_000); u32(18_000);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const act = fitToActivity(buf);
  assert.equal(act.points[0].speedMs, 3);
  assert.equal(act.points[1].speedMs, null);
  assert.equal(act.points[2].speedMs, 3);

  const draft = parseFit(buf);
  assert.equal(draft.parserVersion, CURRENT_PARSER_VERSION);
});

test('FIT: profil session field 7=total_elapsed_time (730274 ms) dan field 8=total_timer_time (535263 ms)', () => {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  // Session: start(2), total_elapsed_time(7)=730274, total_timer_time(8)=535263, total_distance(9)=76840 (768.4 m), sport(5)=11 (walking)
  u8(0x41, 0, 0); u16(18);
  u8(5, 2, 4, 0x86, 7, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
  u8(0x01); u32(T0); u32(730_274); u32(535_263); u32(76_840); u8(11);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const act = fitToActivity(buf);
  assert.ok(Math.abs(act.movingSec - 535.263) < 0.05, `movingSec=${act.movingSec}`);
  assert.ok(Math.abs(act.elapsedSec - 730.274) < 0.05, `elapsedSec=${act.elapsedSec}`);
  assert.ok(act.movingSec <= act.elapsedSec);

  const draft = parseFit(buf);
  assert.equal(draft.durationSec, 535);
  assert.equal(draft.elapsedSec, 730);
  assert.ok(draft.durationSec <= draft.elapsedSec);
  // 535.263 / 0.7684 ≈ 696.59 dtk/km ≈ 11:36/km
  assert.ok(Math.abs(draft.avgPaceSecPerKm - 696.6) < 1, `avgPace=${draft.avgPaceSecPerKm}`);
  const wholeSec = Math.floor(draft.avgPaceSecPerKm);
  assert.equal(`${Math.floor(wholeSec / 60)}:${String(wholeSec % 60).padStart(2, '0')}`, '11:36');
});

test('Batch 2 Kasus B: normalizeStepLengthM menolak 0.31 m (id 18), 1.21 m (id 8), dan 1.35 m (id 9) saat kontradiktif', () => {
  const b: number[] = [];
  const u8 = (...xs: number[]) => { b.push(...xs); };
  const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
  const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

  // Local 1: lap (start, timer, dist, avg_hr, avg_cad, avg_step 134, avg_speed 110)
  u8(0x41, 0, 0); u16(19);
  u8(7, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 15, 1, 0x02, 17, 1, 0x02, 134, 2, 0x84, 110, 2, 0x84);
  // Lap 1 (id: 18): 1.0 km, 656 s, 126 spm, raw step 3100 (0.31 m) -> wajib koreksi ke ≈ 0.73 m
  u8(0x01); u32(T0); u32(656_000); u32(100_000); u8(142, 126); u16(3100); u16(1525);
  // Lap 2 (id: 8 lap 1): pace 967.9 s/km (1.033 m/s), 88 spm, raw step 12100 (1.21 m) -> tolak 1.21, fallback 0.70 m
  u8(0x01); u32(T0 + 656); u32(967_900); u32(100_000); u8(118, 88); u16(12100); u16(1033);
  // Lap 3 (id: 9 lap 6): pace 569.4 s/km (1.756 m/s), 78 spm, raw step 13500 (1.35 m) -> tolak 1.35, null
  u8(0x01); u32(T0 + 1624); u32(569_400); u32(100_000); u8(148, 78); u16(13500); u16(1756);

  // Local 2: session (sport=1 running)
  u8(0x42, 0, 0); u16(18);
  u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
  u8(0x02); u32(T0); u32(2_193_300); u32(300_000); u8(1);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const r = fitToActivity(buf);
  assert.equal(r.intervalLaps?.length, 3);
  assert.equal(r.intervalLaps?.[0].avgStepLengthM, 0.73);
  assert.equal(r.intervalLaps?.[1].avgStepLengthM, 0.7);
  assert.equal(r.intervalLaps?.[2].avgStepLengthM, undefined);
});

test('Batch 2 Kasus C: sesi walk (id 13, 25, 31, 32) mengoreksi avgCadence summary/intervalLap tercemar 0 dan spike maxCadence 176', () => {
  const runCase = (summaryCad: number, movingCad: number, stepSpeedMm: number, withPlateau176 = false) => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => { b.push(...xs); };
    const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
    const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };

    // Local 0: record (ts, dist cm, hr, cad, enhanced_speed mm/s)
    u8(0x40, 0, 0); u16(20);
    u8(5, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02, 73, 2, 0x84);
    let ts = T0;
    let distCm = 0;
    const rec = (t: number, d: number, hr: number, cad: number, spd: number) => {
      u8(0x00); u32(t); u32(d); u8(hr, cad); u16(spd);
    };
    rec(ts, distCm, 102, movingCad, stepSpeedMm);
    for (let i = 1; i <= 12; i++) {
      ts += 5;
      const isSpike = withPlateau176 && (i === 5 || i === 6);
      const isZero = i === 2 || i === 3;
      if (isZero) {
        rec(ts, distCm, 98, 0, 0);
      } else {
        distCm += Math.round((stepSpeedMm * 5) / 10);
        rec(ts, distCm, 105, isSpike ? 176 : movingCad, stepSpeedMm);
      }
    }

    // Local 1: lap (start, timer, dist, avg_hr, avg_cad 17)
    u8(0x41, 0, 0); u16(19);
    u8(5, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 15, 1, 0x02, 17, 1, 0x02);
    u8(0x01); u32(T0); u32(60_000); u32(distCm); u8(104, summaryCad);

    // Local 2: session (sport=11 walking, avg_cad=summaryCad, max_cad=176 bila plateau)
    u8(0x42, 0, 0); u16(18);
    u8(7, 2, 4, 0x86, 7, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00, 18, 1, 0x02, 19, 1, 0x02);
    u8(0x02); u32(T0); u32(60_000); u32(60_000); u32(distCm); u8(11, summaryCad, withPlateau176 ? 176 : movingCad);

    const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
    return parseFit(buf);
  };

  // id: 13 (76 vs 106), id: 25 (88 vs 113), id: 31 (94 vs 111), id: 32 (106 vs 120 + plateau 176)
  for (const [sumCad, movCad, spdMm, expectedStep] of [
    [76, 106, 1010, 0.57],
    [88, 113, 1280, 0.68],
    [94, 111, 1090, 0.59],
    [106, 120, 1420, 0.71],
  ] as const) {
    const r = runCase(sumCad, movCad, spdMm, movCad === 120);
    assert.equal(r.avgCadence, movCad, `summary=${sumCad} moving=${movCad}`);
    assert.equal(r.intervalLaps?.[0].avgCadence, movCad);
    assert.ok(Math.abs((r.intervalLaps?.[0].avgStepLengthM ?? 0) - expectedStep) <= 0.05);
    if (movCad === 120) {
      assert.equal(r.maxCadence, 120);
    }
  }
});

test('Batch 2 Tambahan: filter micro-lap cooldown (id 2), 998.2 m tidak isPartial (id 11), dan tail ~19.6 m diabaikan (id 30)', () => {
  // id: 2 — 6 micro-laps 1–13 s / 0–7 m tersaring, stride nyata 15 s / 70 m tetap dipertahankan
  {
    const b: number[] = [];
    const u8 = (...xs: number[]) => { b.push(...xs); };
    const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
    const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };
    u8(0x41, 0, 0); u16(19);
    u8(3, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86);
    u8(0x01); u32(T0); u32(300_000); u32(100_000);
    u8(0x01); u32(T0 + 300); u32(15_000); u32(7_000); // stride nyata 15 s / 70 m
    for (let k = 0; k < 6; k++) {
      u8(0x01); u32(T0 + 315 + k * 5); u32((1 + k * 2) * 1000); u32(k * 100); // 1-11 s, 0-5 m
    }
    u8(0x42, 0, 0); u16(18);
    u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
    u8(0x02); u32(T0); u32(350_000); u32(107_500); u8(1);
    const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
    const r = fitToActivity(buf);
    assert.equal(r.intervalLaps?.length, 2);
    assert.equal(r.intervalLaps?.[1].distanceKm, 0.07);
  }

  // id: 11 — 998.2 m tidak ditandai isPartial: true; id: 30 — 2.02175 km menyisakan 19.6 m tanpa split parsial ke-3
  const buildDistFit = (rows: Array<[number, number]>, totalDistCm: number) => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => { b.push(...xs); };
    const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
    const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };
    u8(0x40, 0, 0); u16(20);
    u8(3, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02);
    for (const [dt, dCm] of rows) {
      u8(0x00); u32(T0 + dt); u32(dCm); u8(148);
    }
    u8(0x41, 0, 0); u16(18);
    u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
    u8(0x01); u32(T0); u32(rows[rows.length - 1][0] * 1000); u32(totalDistCm); u8(1);
    const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
    return fitToActivity(buf);
  };

  const act11 = buildDistFit([[0, 0], [500, 99_820]], 99_820);
  assert.equal(act11.laps.length, 1);
  assert.equal(act11.laps[0].isPartial, undefined);
  assert.equal(act11.laps[0].distM, 998.2);

  const act30 = buildDistFit([[0, 0], [450, 100_110], [900, 200_215], [912, 202_175]], 202_175);
  assert.equal(act30.laps.length, 2);
  assert.equal(act30.distanceM, 2021.75);
});

test('Batch 3: FIT lap tanpa records (summary murni, campuran, korup dist=0/dur=0/step=0.31) selaras dengan buildSplits', () => {
  const wrapFit = (b: number[]) =>
    new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;

  // (a) Summary murni (indoor/treadmill tanpa records) + (c) lap korup dist=0, dur=0, step=0.31, speed=15 m/s, HR=0/245, cad=250
  {
    const b: number[] = [];
    const u8 = (...xs: number[]) => { b.push(...xs); };
    const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
    const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };
    u8(0x41, 0, 0); u16(19);
    u8(8, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 15, 1, 0x02, 16, 1, 0x02, 17, 1, 0x02, 134, 2, 0x84, 110, 2, 0x84);
    // Lap 1 valid: 1000 m, 400 s, HR 148/160, cad 164, step 9140 (0.914 m), speed 2500 (2.5 m/s)
    u8(0x01); u32(T0); u32(400_000); u32(100_000); u8(148, 160, 164); u16(9140); u16(2500);
    // Lap 2 korup: dist=0, dur=60s, HR=0/245, cad=250, step=3100 (0.31 m), speed=15000 (15 m/s -> spike ditolak)
    u8(0x01); u32(T0 + 400); u32(60_000); u32(0); u8(0, 245, 250); u16(3100); u16(15_000);
    // Lap 3 korup: dur=0, dist=500m, HR=150/162, cad=126, step=3100 (0.31 m), speed=0
    u8(0x01); u32(T0 + 460); u32(0); u32(50_000); u8(150, 162, 126); u16(3100); u16(0);

    u8(0x42, 0, 0); u16(18);
    u8(5, 2, 4, 0x86, 7, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
    u8(0x02); u32(T0); u32(460_000); u32(460_000); u32(150_000); u8(1);

    const act = fitToActivity(wrapFit(b));
    assert.equal(act.points.length, 0);
    assert.equal(act.laps.length, 0);
    assert.equal(act.intervalLaps?.length, 3);
    assert.equal(act.intervalLaps?.[0].avgStepLengthM, 0.91);
    assert.equal(act.intervalLaps?.[1].paceSec, 0);
    assert.equal(act.intervalLaps?.[1].avgHr, null);
    assert.equal(act.intervalLaps?.[1].maxHr, undefined);
    assert.equal(act.intervalLaps?.[1].avgCadence, undefined);
    assert.equal(act.intervalLaps?.[1].avgStepLengthM, undefined);
    assert.equal(act.intervalLaps?.[2].paceSec, 0);
    assert.equal(act.intervalLaps?.[2].avgStepLengthM, undefined);

    const draft = toDraft(act);
    assert.equal(draft.parserVersion, 3);
    assert.equal(draft.runSec, undefined);
    assert.equal(draft.walkSec, undefined);

    // Selaras dengan buildActivityInsights (buildSplits fallback ke intervalLaps yang valid)
    const insights = buildActivityInsights(act);
    assert.equal(insights.splits.length, 1);
    assert.equal(insights.splits[0].distanceM, 1000);
    assert.equal(insights.splits[0].durationSec, 400);
    assert.equal(insights.splits[0].cadenceSpm, 164);
    assert.ok(insights.splits.every((s) => Number.isFinite(s.paceSecPerKm) && Number.isFinite(s.durationSec)));
  }

  // (b) FIT campuran: lap 1 ada records, lap 2 tanpa records
  {
    const b: number[] = [];
    const u8 = (...xs: number[]) => { b.push(...xs); };
    const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
    const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };
    u8(0x40, 0, 0); u16(20);
    u8(4, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02);
    u8(0x00); u32(T0); u32(0); u8(146, 166);
    u8(0x00); u32(T0 + 150); u32(50_000); u8(152, 168);
    u8(0x00); u32(T0 + 300); u32(100_000); u8(156, 170);

    u8(0x41, 0, 0); u16(19);
    u8(6, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 15, 1, 0x02, 17, 1, 0x02, 134, 2, 0x84);
    u8(0x01); u32(T0); u32(300_000); u32(100_000); u8(154, 168); u16(11900); // ada records
    u8(0x01); u32(T0 + 301); u32(200_000); u32(50_000); u8(158, 162); u16(3100); // tanpa records, step 0.31 -> 0.93

    u8(0x42, 0, 0); u16(18);
    u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
    u8(0x02); u32(T0); u32(500_000); u32(150_000); u8(1);

    const act = fitToActivity(wrapFit(b));
    assert.equal(act.intervalLaps?.length, 2);
    assert.equal(act.intervalLaps?.[0].avgHr, 154);
    assert.equal(act.intervalLaps?.[1].avgHr, 158);
    assert.equal(act.intervalLaps?.[1].avgStepLengthM, 0.93);
    assert.ok(Number.isFinite(act.intervalLaps?.[1].paceSec));
  }
});

test('Batch 3: fallback wktStepIndex dengan intensity kosong/non-standar tepat untuk interval vs warmup+main+cooldown', () => {
  const wrapFit = (b: number[]) =>
    new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;

  const buildWktFit = (laps: Array<[number, number, number, number, number]>) => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => { b.push(...xs); };
    const u16 = (v: number) => { b.push(v & 255, (v >>> 8) & 255); };
    const u32 = (v: number) => { b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); };
    // lap: start(2), timer(8), dist(9), avg_hr(15), intensity(23), wkt_step_index(71)
    u8(0x41, 0, 0); u16(19);
    u8(6, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 15, 1, 0x02, 23, 1, 0x00, 71, 1, 0x02);
    let ts = T0;
    let totalDur = 0;
    let totalDist = 0;
    for (const [durS, distM, hr, intensity, wktIdx] of laps) {
      u8(0x01); u32(ts); u32(durS * 1000); u32(distM * 100); u8(hr, intensity, wktIdx);
      ts += durS;
      totalDur += durS;
      totalDist += distM;
    }
    u8(0x42, 0, 0); u16(18);
    u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
    u8(0x02); u32(T0); u32(totalDur * 1000); u32(totalDist * 100); u8(1);
    return fitToActivity(wrapFit(b));
  };

  // Interval terstruktur Garmin dengan intensity non-standar (255/9) tetap terdeteksi 'interval'
  const intervalAct = buildWktFit([
    [300, 500, 132, 2, 0],   // warmup (600 s/km)
    [120, 350, 168, 255, 1], // work (~343 s/km)
    [90, 140, 140, 9, 2],    // recover (~643 s/km)
    [120, 350, 174, 255, 1], // work (~343 s/km)
    [90, 140, 144, 9, 2],    // recover (~643 s/km)
    [300, 450, 136, 3, 3],   // cooldown (667 s/km)
  ]);
  const resInterval = detectActivityCategory(intervalAct, toDraft(intervalAct));
  assert.equal(resInterval.recommendedWorkoutType, 'interval');

  // Warmup + 1 main + Cooldown dengan intensity kosong (255) TIDAK salah jadi 'interval'
  const wuMainCd = buildWktFit([
    [300, 500, 130, 255, 0], // warmup (600 s/km)
    [600, 1500, 152, 255, 1], // single main (400 s/km)
    [300, 450, 132, 255, 2], // cooldown (667 s/km)
  ]);
  const resEasy = detectActivityCategory(wuMainCd, toDraft(wuMainCd));
  assert.equal(resEasy.recommendedWorkoutType, 'easy');
});



