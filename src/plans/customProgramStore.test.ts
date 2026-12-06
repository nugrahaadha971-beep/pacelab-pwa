import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCustomProgramToSchedule,
  customProgramToPlanSessions,
  deleteCustomProgram,
  duplicateProgramForEdit,
  exportCustomProgramJson,
  getActiveCustomProgram,
  getActiveCustomProgramId,
  importCustomProgramJson,
  loadCustomPrograms,
  normalizeCustomProgram,
  saveCustomProgram,
  setActiveCustomProgramId,
} from './customProgramStore.ts';
import {
  ADVANCED_80_20,
  BEGINNER_80_20,
  instantiatePreset8020,
  INTERMEDIATE_80_20,
  PRESET_8020_TIERS,
  weeklyDistanceKm,
} from './preset8020Templates.ts';
import { AVAILABLE_PROGRAM_TEMPLATES, recommend8020PresetId } from './planSelector.ts';
import { DEFAULT_SCHEDULE_STATE, weekdayOf } from './schedule.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

const origLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: createMemoryStorage(),
  });
});

afterEach(() => {
  if (origLocalStorageDescriptor) {
    Object.defineProperty(globalThis, 'localStorage', origLocalStorageDescriptor);
  } else {
    delete (globalThis as unknown as Record<string, unknown>).localStorage;
  }
});

test('3 preset 80:20 (Pemula, Menengah, Lanjut): 6 minggu, Senin & Kamis libur, Minggu 4 Deload, volume sesuai spesifikasi', () => {
  assert.equal(PRESET_8020_TIERS.length, 3);
  assert.equal(AVAILABLE_PROGRAM_TEMPLATES.beginner_80_20, BEGINNER_80_20);
  assert.equal(AVAILABLE_PROGRAM_TEMPLATES.intermediate_80_20, INTERMEDIATE_80_20);
  assert.equal(AVAILABLE_PROGRAM_TEMPLATES.advanced_80_20, ADVANCED_80_20);

  for (const preset of PRESET_8020_TIERS) {
    assert.equal(preset.totalWeeks, 6);
    assert.equal(preset.weeks.length, 6);
    assert.deepEqual(preset.restDays, [1, 4]);
    assert.equal(preset.weeks[3].isDeload, true, `${preset.id} minggu ke-4 harus deload`);

    for (const week of preset.weeks) {
      const mon = week.days.find((d) => d.dayOfWeek === 1);
      const thu = week.days.find((d) => d.dayOfWeek === 4);
      assert.equal(mon?.sessionType, 'rest');
      assert.equal(thu?.sessionType, 'rest');
      if (!week.isDeload) {
        const km = weeklyDistanceKm(week);
        assert.ok(
          km >= preset.volumeRangeKm[0] && km <= preset.volumeRangeKm[1],
          `${preset.id} W${week.weekNumber} volume ${km} km di luar rentang ${preset.volumeRangeKm.join('–')}`,
        );
      }
    }
  }

  // Verifikasi target spesifik per tier
  assert.deepEqual(BEGINNER_80_20.hrZoneLow, [115, 142]);
  assert.deepEqual(BEGINNER_80_20.hrZoneHigh, [152, 168]);
  assert.deepEqual(INTERMEDIATE_80_20.hrZoneLow, [125, 145]);
  assert.deepEqual(INTERMEDIATE_80_20.hrZoneHigh, [162, 178]);
  assert.deepEqual(ADVANCED_80_20.hrZoneLow, [128, 146]);
  assert.deepEqual(ADVANCED_80_20.hrZoneHigh, [168, 186]);

  const intLongRuns = INTERMEDIATE_80_20.weeks
    .filter((w) => !w.isDeload)
    .map((w) => w.days.find((d) => d.sessionType === 'long_run')?.distanceKm ?? 0);
  assert.ok(intLongRuns.every((km) => km >= 6.0 && km <= 8.5));

  const advLongRuns = ADVANCED_80_20.weeks
    .filter((w) => !w.isDeload)
    .map((w) => w.days.find((d) => d.sessionType === 'long_run')?.distanceKm ?? 0);
  assert.ok(advLongRuns.every((km) => km >= 9.0 && km <= 13.0));
});

test('customProgramStore: CRUD localStorage fallback, aktifkan ke ScheduleState, duplikat, & ekspor/impor JSON', async () => {
  const prog = instantiatePreset8020('intermediate_80_20', '2026-11-16');
  const saved = await saveCustomProgram(prog);
  setActiveCustomProgramId(saved.id);

  const list = await loadCustomPrograms();
  assert.equal(list.length, 1);
  assert.equal(getActiveCustomProgramId(), saved.id);
  const active = await getActiveCustomProgram();
  assert.equal(active?.id, saved.id);

  // Terapkan ke ScheduleState -> libur Senin (1) dan Kamis (4) tidak menghasilkan sesi
  const sessions = customProgramToPlanSessions(saved, 190);
  assert.equal(sessions.length, 30); // 6 minggu × 5 hari aktif
  for (const s of sessions) {
    const dow = weekdayOf(s.date);
    assert.ok(dow !== 1 && dow !== 4, `Hari libur terlanggar pada ${s.date}`);
  }

  const nextSchedule = applyCustomProgramToSchedule(DEFAULT_SCHEDULE_STATE, saved, 190);
  assert.equal(nextSchedule.customOnly, true);
  assert.deepEqual(nextSchedule.days, [0, 2, 3, 5, 6]);
  assert.equal(nextSchedule.customSessions?.length, 30);

  // Duplikasi preset untuk diedit
  const cloned = duplicateProgramForEdit(saved, 'Menengah Editan');
  assert.notEqual(cloned.id, saved.id);
  assert.equal(cloned.name, 'Menengah Editan');

  // Ekspor & Impor JSON round-trip
  const json = exportCustomProgramJson(cloned);
  const imported = importCustomProgramJson(json);
  assert.equal(imported.name, 'Menengah Editan');
  assert.equal(imported.totalWeeks, 6);
  assert.deepEqual(imported.restDays, [1, 4]);
  assert.notEqual(imported.id, cloned.id);

  assert.throws(() => importCustomProgramJson('{bukan json'), /valid/);
  assert.throws(() => importCustomProgramJson(JSON.stringify({ id: 'x' })), /valid/);

  // Hapus program aktif
  await deleteCustomProgram(saved.id);
  assert.equal((await loadCustomPrograms()).length, 0);
  assert.equal(getActiveCustomProgramId(), null);
});

test('normalizeCustomProgram melakukan clamping & rekomendasi tier 80:20 sesuai volume 28 hari', () => {
  const norm = normalizeCustomProgram({
    id: 'p1',
    name: 'Uji Clamp',
    totalWeeks: 99,
    restDays: [4, 1, 9],
    startDate: '2026-11-16',
    weeks: [
      {
        weekNumber: 1,
        theme: 'W1',
        isDeload: false,
        days: [
          {
            dayOfWeek: 2,
            sessionType: 'quality_8020',
            title: 'Tempo',
            durationMin: 40,
            distanceKm: 6,
            targetHrMin: 175,
            targetHrMax: 160,
            targetPaceMinSecPerKm: 420,
            targetPaceMaxSecPerKm: 360,
          },
        ],
      },
    ],
  });
  assert.ok(norm != null);
  assert.equal(norm.totalWeeks, 12);
  assert.deepEqual(norm.restDays, [1, 4]);
  const tue = norm.weeks[0].days.find((d) => d.dayOfWeek === 2)!;
  assert.equal(tue.targetHrMin, 160);
  assert.equal(tue.targetHrMax, 175);
  assert.equal(tue.targetPaceMinSecPerKm, 360);
  assert.equal(tue.targetPaceMaxSecPerKm, 420);

  const now = Date.UTC(2026, 10, 20);
  assert.equal(recommend8020PresetId([], now), 'beginner_80_20');
});
