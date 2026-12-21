import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFit } from './fitParser.ts';
import { fitToActivity } from './core/fitActivity.ts';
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

