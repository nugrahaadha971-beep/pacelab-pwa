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
