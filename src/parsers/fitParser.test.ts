import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFit } from './fitParser.ts';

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
    [8, 4, 0x86, () => u32(420_000)],
    [9, 4, 0x86, () => u32(200_000)],
  ];
  if (timerSec !== undefined) fields.push([7, 4, 0x86, () => u32(timerSec * 1000)]);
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

test('FIT: memakai total_timer_time (field 7) bila ada, fallback ke total_elapsed_time (field 8)', () => {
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
  const pts: Array<[number, number, number, number, number]> = [
    [T0, 0, 138, 84, 9200],              // start
    [T0 + 180, 50_000, 142, 85, 9300],   // 2.78 m/s, cad 170, step 0.93m
    [T0 + 360, 100_000, 146, 86, 9500],  // 2.78 m/s, cad 172, step 0.95m (KM 1)
    [T0 + 420, 106_000, 118, 56, 0xFFFF], // 1.0 m/s walk 60s, cad 112, step missing -> derived
    [T0 + 600, 156_000, 148, 86, 9600],  // 2.78 m/s, cad 172, step 0.96m
    [T0 + 780, 206_000, 150, 88, 9800],  // 2.78 m/s, cad 176, step 0.98m (KM 2)
  ];
  for (const [ts, dist, hr, cad, step] of pts) {
    u8(0x00);
    u32(ts);
    u32(dist);
    u8(hr, cad);
    u16(step);
  }

  // Local 1: lap (global 19): start(2), timer(8), dist(9), calories(11), avg_hr(15), avg_cad(17), avg_step(134), avg_speed(110, mm/s)
  u8(0x41, 0, 0); u16(19);
  u8(8, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 11, 2, 0x84, 15, 1, 0x02, 17, 1, 0x02, 134, 2, 0x84, 110, 2, 0x84);
  // Lap 1: 360s, 1000m, 75 kkal, HR 144, cad 85 (->170), step 9400 (0.94m), speed 2778 (2.778 m/s)
  u8(0x01); u32(T0); u32(360_000); u32(100_000); u16(75); u8(144, 85); u16(9400); u16(2778);
  // Lap 2: 420s, 1060m, 80 kkal, HR 140, cad 78 (->156), step 8900 (0.89m), speed 2524 (2.524 m/s)
  u8(0x01); u32(T0 + 360); u32(420_000); u32(106_000); u16(80); u8(140, 78); u16(8900); u16(2524);

  // Local 2: session (global 18): start(2), timer(7), elapsed(8), dist(9), calories(11), sport(5), avg_hr(16), max_hr(17), avg_cad(18), max_cad(19), avg_step(142)
  u8(0x42, 0, 0); u16(18);
  u8(11, 2, 4, 0x86, 7, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 11, 2, 0x84, 5, 1, 0x00, 16, 1, 0x02, 17, 1, 0x02, 18, 1, 0x02, 19, 1, 0x02, 142, 2, 0x84);
  u8(0x02); u32(T0); u32(780_000); u32(780_000); u32(206_000); u16(155); u8(1, 142, 152, 82, 91); u16(9300);

  const buf = new Uint8Array([14, 16, 0, 0, b.length & 255, (b.length >>> 8) & 255, (b.length >>> 16) & 255, (b.length >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0, ...b, 0, 0]).buffer;
  const r = parseFit(buf);

  assert.equal(r.calories, 155);
  assert.equal(r.maxCadence, 182);
  assert.equal(r.avgStepLengthM, 0.93);
  assert.equal(r.laps.length, 2);
  assert.ok((r.laps[0].avgCadence ?? 0) >= 170);
  assert.ok((r.laps[0].avgStepLengthM ?? 0) > 0.9);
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


