import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { UserProfile, Workout } from '../analytics/types.ts';
import { DAY_MS } from '../analytics/workload.ts';
import { addCustomSession, applyPresetTemplate, DEFAULT_SCHEDULE_STATE, isoFromLocal } from '../plans/schedule.ts';
import {
  completeScheduleSessionState,
  saveScheduleState,
  unlinkDeletedWorkoutState,
} from '../plans/scheduleStore.ts';
import { nextSession } from './nextSession.ts';

// localStorage tiruan: lingkungan tes Node tidak punya penyimpanan browser.
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};

const NOW = Date.now();
const TODAY = isoFromLocal(NOW);

const profile = (age: number, targetRaceDate = NOW + 70 * DAY_MS): UserProfile => ({
  id: 'default',
  age,
  restingHr: 55,
  maxHr: 180,
  targetDistance: '5K',
  targetRaceDate,
  targetTimeSec: 1500,
});

const run = (daysAgo: number, o: Partial<Workout> = {}): Workout => ({
  date: NOW - daysAgo * DAY_MS,
  source: 'manual',
  workoutType: 'easy',
  distanceKm: 4,
  durationSec: 2480,
  avgPaceSecPerKm: 620,
  avgHr: 138,
  maxHr: 150,
  avgCadence: null,
  elevationGain: null,
  rpe: null,
  laps: [],
  ...o,
});

beforeEach(() => store.clear());

test('jadwal kalender dasar tanpa planMode menghasilkan sesi berikutnya, HR fisiologis, dan paceText null bila riwayat kosong', () => {
  const n = nextSession(profile(40), [], NOW);
  assert.ok(n);
  assert.ok(n.session.kind === 'recovery' || n.session.kind === 'long' || n.session.kind === 'race');
  assert.deepEqual(n.hr, [128, 148], 'HR zona mudah 71–82% dari maxHr 180');
  if (n.session.kind === 'recovery' || n.session.kind === 'long') {
    assert.equal(n.paceText, null);
  }
});

test('sesi kustom pengguna diprioritaskan pada tanggal hari ini dengan HR, pace, dan durasi sesuai input', () => {
  const st = addCustomSession(DEFAULT_SCHEDULE_STATE, {
    date: TODAY,
    kind: 'speed',
    name: 'Tempo Kustom Hari Ini',
    durationMin: 38,
    distanceKm: 6,
    hr: [155, 168],
    pace: [265, 285],
  });
  saveScheduleState(st);

  // Beban 4 minggu seimbang agar ACWR tetap di zona sweet_spot (tidak memicu penyesuaian high_load)
  const balanced = [run(2), run(9), run(16), run(23)];
  const n = nextSession(profile(35), balanced, NOW);
  assert.ok(n);
  assert.equal(n.isToday, true);
  assert.equal(n.dayLabel, 'Hari ini');
  assert.equal(n.session.name, 'Tempo Kustom Hari Ini');
  assert.deepEqual(n.hr, [155, 168]);
  assert.equal(n.paceText, '4:25–4:45 /km');
  assert.equal(n.durationMin, 38);
});

test('mode customOnly kosong mengembalikan null agar Beranda mengarahkan ke tab Program', () => {
  const emptySt = applyPresetTemplate(DEFAULT_SCHEDULE_STATE, 'empty', { todayIso: TODAY });
  saveScheduleState(emptySt);

  const n = nextSession(profile(35), [], NOW);
  assert.equal(n, null);
});

test('sesi kustom tetap terbaca meski targetRaceDate belum diatur', () => {
  const st = addCustomSession(DEFAULT_SCHEDULE_STATE, {
    date: TODAY,
    kind: 'recovery',
    name: 'Easy Mandiri',
    durationMin: 25,
    hr: [128, 142],
  });
  saveScheduleState(st);

  const n = nextSession(profile(35, 0), [], NOW);
  assert.ok(n);
  assert.equal(n.session.name, 'Easy Mandiri');
  assert.deepEqual(n.hr, [128, 142]);
  assert.equal(n.durationMin, 25);
});

test('nextSession: konsisten saat pergantian hari Asia/Jakarta (UTC+7 pukul 01:30 WIB)', () => {
  const prevTz = process.env.TZ;
  process.env.TZ = 'Asia/Jakarta';
  try {
    // 2026-12-01T18:30:00Z = 2026-12-02 01:30 WIB
    const wibNow = Date.UTC(2026, 11, 1, 18, 30, 0);
    const wibToday = isoFromLocal(wibNow);
    assert.equal(wibToday, '2026-12-02');

    const st = addCustomSession(DEFAULT_SCHEDULE_STATE, {
      date: '2026-12-02',
      kind: 'recovery',
      name: 'Lari Pagi WIB',
      durationMin: 30,
      hr: [130, 145],
    });
    saveScheduleState(st);

    const n = nextSession(profile(32, 0), [], wibNow);
    assert.ok(n);
    assert.equal(n.session.date, '2026-12-02');
    assert.equal(n.isToday, true);
    assert.equal(n.dayLabel, 'Hari ini');
    assert.equal(n.session.name, 'Lari Pagi WIB');
  } finally {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  }
});

test('nextSession melewati sesi berjenis rest di hari ini dan menampilkan sesi lari aktif berikutnya', () => {
  const tomorrow = isoFromLocal(NOW + DAY_MS);
  let st = addCustomSession(DEFAULT_SCHEDULE_STATE, {
    date: TODAY,
    kind: 'rest',
    name: 'Istirahat Penuh',
    durationMin: null,
    distanceKm: null,
  });
  st = addCustomSession(st, {
    date: tomorrow,
    kind: 'recovery',
    name: 'Easy Besok',
    durationMin: 30,
    distanceKm: 4.5,
  });
  saveScheduleState({ ...st, customOnly: true });

  const nStandalone = nextSession(profile(32, 0), [], NOW);
  assert.ok(nStandalone);
  assert.equal(nStandalone.session.kind, 'recovery');
  assert.equal(nStandalone.session.name, 'Easy Besok');
  assert.equal(nStandalone.session.date, tomorrow);

  saveScheduleState(st);
  const nRace = nextSession(profile(32), [], NOW);
  assert.ok(nRace);
  assert.notEqual(nRace.session.kind, 'rest');
  assert.equal(nRace.session.date, tomorrow);
});

test('setelah workout hari ini dihapus dan di-unlink, nextSession kembali menampilkan sesi hari ini', () => {
  const tomorrow = isoFromLocal(NOW + DAY_MS);
  let st = addCustomSession(DEFAULT_SCHEDULE_STATE, {
    date: TODAY,
    kind: 'recovery',
    name: 'Easy Hari Ini',
    durationMin: 30,
    distanceKm: 4,
  });
  st = addCustomSession(st, {
    date: tomorrow,
    kind: 'long',
    name: 'Long Run Besok',
    durationMin: 55,
    distanceKm: 8,
  });
  const todaySess = st.customSessions?.[0];
  assert.ok(todaySess);

  st = { ...st, customOnly: true };
  saveScheduleState(st);
  const completed = completeScheduleSessionState(st, todaySess, '501', NOW);
  const linkedRun = run(0, { id: 501, linkedScheduleId: todaySess.id });

  const afterDone = nextSession(profile(32, 0), [linkedRun], NOW);
  assert.ok(afterDone);
  assert.equal(afterDone.session.date, tomorrow);
  assert.equal(afterDone.session.name, 'Long Run Besok');

  // Simulasi hapus dari Riwayat: workout hilang & unlinkDeletedWorkoutState dijalankan
  const unlinkRes = unlinkDeletedWorkoutState('501', [], completed);
  assert.equal(unlinkRes.changed, true);

  const afterDelete = nextSession(profile(32, 0), [], NOW);
  assert.ok(afterDelete);
  assert.equal(afterDelete.isToday, true);
  assert.equal(afterDelete.session.date, TODAY);
  assert.equal(afterDelete.session.name, 'Easy Hari Ini');
});

