import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatWeekRange, localIsoDate, weekDays } from './weekDays.ts';

test('weekDays: 7 hari berurutan melewati pergantian bulan dan tahun', () => {
  const d = weekDays('2026-12-29');
  assert.deepEqual(d.map((x) => x.iso), [
    '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04',
  ]);
  assert.deepEqual(d.map((x) => x.dayLabel), ['Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min', 'Sen']);
});

test('weekDays: tidak terpengaruh zona waktu (hari selalu bertambah tepat 1)', () => {
  const d = weekDays('2027-03-27');
  assert.equal(d[1].iso, '2027-03-28');
  assert.equal(d[6].iso, '2027-04-02');
});

test('formatWeekRange: satu tahun vs lintas tahun', () => {
  assert.equal(formatWeekRange('2026-12-14', '2026-12-20'), '14 Des – 20 Des 2026');
  assert.equal(formatWeekRange('2026-12-29', '2027-01-04'), '29 Des 2026 – 4 Jan 2027');
});

test('localIsoDate: pergantian hari dini hari (00:30 WIB) di Asia/Jakarta (UTC+7) tidak mundur ke hari kemarin', () => {
  const prevTz = process.env.TZ;
  process.env.TZ = 'Asia/Jakarta';
  try {
    // 2026-12-01T17:30:00Z = 2026-12-02 00:30:00 WIB (UTC+7)
    const wibEarlyMorning = Date.UTC(2026, 11, 1, 17, 30, 0);
    assert.equal(localIsoDate(wibEarlyMorning), '2026-12-02');

    // 2026-12-01T23:59:00Z = 2026-12-02 06:59:00 WIB (masih pagi sebelum 07:00 WIB)
    const wibPreSeven = Date.UTC(2026, 11, 1, 23, 59, 0);
    assert.equal(localIsoDate(wibPreSeven), '2026-12-02');

    // Deretan minggu yang dimulai dari tanggal WIB tersebut tetap konsisten
    const strip = weekDays(localIsoDate(wibEarlyMorning), 3);
    assert.deepEqual(strip.map((x) => x.iso), ['2026-12-02', '2026-12-03', '2026-12-04']);
  } finally {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  }
});
