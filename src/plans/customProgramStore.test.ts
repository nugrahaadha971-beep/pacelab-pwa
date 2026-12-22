import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCustomProgramToSchedule,
  customProgramToPlanSessions,
  deleteCustomProgram,
  duplicateProgramForEdit,
  exportCustomProgramJson,
  extractWarmupCooldownFromNotes,
  extractZoneFromTitle,
  getActiveCustomProgram,
  getActiveCustomProgramId,
  importCustomProgramJson,
  isBorderlineZ4Z5ShortInterval,
  loadCustomPrograms,
  mergeCustomProgramsById,
  normalizeCustomProgram,
  resolveCustomDayHrZone,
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
import { AVAILABLE_PROGRAM_TEMPLATES } from './planSelector.ts';
import { DEFAULT_SCHEDULE_STATE, weekdayOf } from './schedule.ts';
import { getZoneBpm, summarizeWorkout } from './workoutTypes.ts';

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
});

test('importCustomProgramJson: pemetaan Zona HR Karvonen akurat (RHR 59, MaxHR 191) & tidak turun ke Z1', () => {
  const maxHr = 191;
  const restingHr = 59;
  // Verifikasi rentang Karvonen profil acuan
  assert.deepEqual(getZoneBpm(1, maxHr, restingHr), [125, 138]);
  assert.deepEqual(getZoneBpm(2, maxHr, restingHr), [138, 151]);
  assert.deepEqual(getZoneBpm(3, maxHr, restingHr), [151, 165]);
  assert.deepEqual(getZoneBpm(4, maxHr, restingHr), [165, 178]);
  assert.deepEqual(getZoneBpm(5, maxHr, restingHr), [178, 191]);

  assert.equal(extractZoneFromTitle('Easy Run Z2'), 2);
  assert.equal(extractZoneFromTitle('Tempo Zone 3'), 3);
  assert.equal(extractZoneFromTitle('Threshold Zona 4'), 4);
  assert.equal(extractZoneFromTitle('VO2Max Z5'), 5);
  assert.equal(extractZoneFromTitle('Recovery Z1'), 1);

  const payload = {
    app: 'LAJU',
    kind: 'custom_program',
    version: 1,
    program: {
      id: 'uji-karvonen',
      name: 'Program Uji Karvonen',
      level: 'beginner',
      goalType: '10k',
      totalWeeks: 1,
      restDays: [1, 4],
      startDate: '2026-12-07',
      weeks: [
        {
          weekNumber: 1,
          theme: 'Minggu 1',
          isDeload: false,
          days: [
            { dayOfWeek: 1, sessionType: 'rest', title: 'Rest' },
            {
              dayOfWeek: 2,
              sessionType: 'easy_z2',
              title: 'Easy Aerobic Run (Z2)',
              durationMin: 35,
              distanceKm: 5,
              targetHrMin: 120,
              targetHrMax: 142,
            },
            {
              dayOfWeek: 3,
              sessionType: 'recovery',
              title: 'Recovery Shakeout',
              durationMin: 25,
              distanceKm: 3,
              targetHrMin: 115,
              targetHrMax: 135,
            },
            { dayOfWeek: 4, sessionType: 'rest', title: 'Rest' },
            {
              dayOfWeek: 5,
              sessionType: 'recovery',
              title: 'Recovery Zone 2',
              durationMin: 30,
              distanceKm: 4,
              targetHrMin: 120,
              targetHrMax: 140,
            },
            {
              dayOfWeek: 6,
              sessionType: 'tempo',
              title: 'Cruise Tempo Z3',
              durationMin: 40,
              distanceKm: 6,
              targetHrMin: 148,
              targetHrMax: 162,
            },
            {
              dayOfWeek: 0,
              sessionType: 'long_run',
              title: 'Long Run',
              durationMin: 60,
              distanceKm: 8,
              targetHrMin: 120,
              targetHrMax: 142,
            },
          ],
        },
      ],
    },
  };

  const imported = importCustomProgramJson(JSON.stringify(payload), { maxHr, restingHr });
  const days = imported.weeks[0].days;

  const tue = days.find((d) => d.dayOfWeek === 2)!;
  assert.equal(tue.hrZone, 2);
  assert.equal(tue.targetHrMin, 138);
  assert.equal(tue.targetHrMax, 151);

  const wed = days.find((d) => d.dayOfWeek === 3)!;
  assert.equal(wed.hrZone, 1);
  assert.equal(wed.targetHrMin, 125);
  assert.equal(wed.targetHrMax, 138);

  const fri = days.find((d) => d.dayOfWeek === 5)!;
  assert.equal(fri.hrZone, 2);
  assert.equal(fri.targetHrMin, 138);
  assert.equal(fri.targetHrMax, 151);

  const sat = days.find((d) => d.dayOfWeek === 6)!;
  assert.equal(sat.hrZone, 3);
  assert.equal(sat.targetHrMin, 151);
  assert.equal(sat.targetHrMax, 165);

  const sun = days.find((d) => d.dayOfWeek === 0)!;
  assert.equal(sun.hrZone, 2);
  assert.equal(sun.targetHrMin, 138);
  assert.equal(sun.targetHrMax, 151);

  assert.equal(
    resolveCustomDayHrZone({ sessionType: 'quality_8020', title: 'Interval Zone 5' }),
    5,
  );

  // Verifikasi konversi ke PlanSession & structuredSteps mengikuti Karvonen aktif
  const sessions = customProgramToPlanSessions(imported, maxHr, restingHr);
  assert.equal(sessions.length, 5);

  const tueSession = sessions.find((s) => weekdayOf(s.date) === 2)!;
  assert.equal(tueSession.kind, 'recovery');
  assert.deepEqual(tueSession.hr, [138, 151]);
  assert.equal(tueSession.structuredSteps?.[0]?.type, 'step');
  if (tueSession.structuredSteps?.[0]?.type === 'step') {
    assert.equal(tueSession.structuredSteps[0].targetType, 'hr_zone');
    assert.equal(tueSession.structuredSteps[0].hrZone, 2);
  }

  const wedSession = sessions.find((s) => weekdayOf(s.date) === 3)!;
  assert.deepEqual(wedSession.hr, [125, 138]);
  if (wedSession.structuredSteps?.[0]?.type === 'step') {
    assert.equal(wedSession.structuredSteps[0].targetType, 'hr_zone');
    assert.equal(wedSession.structuredSteps[0].hrZone, 1);
  }

  const sunSession = sessions.find((s) => weekdayOf(s.date) === 0)!;
  assert.equal(sunSession.kind, 'long');
  assert.deepEqual(sunSession.hr, [138, 151]);
});

test('importCustomProgramJson: pola Run-Walk pada easy_z2 & long_run tetap berkategori Easy/Long Run dengan target Z2', () => {
  const maxHr = 191;
  const restingHr = 59;

  const payload = {
    id: 'run-walk-import',
    name: 'Program Run-Walk Z2',
    level: 'beginner',
    goalType: 'fitness',
    totalWeeks: 1,
    restDays: [1, 4],
    startDate: '2026-12-07',
    weeks: [
      {
        weekNumber: 1,
        theme: 'Minggu 1',
        isDeload: false,
        days: [
          { dayOfWeek: 1, sessionType: 'rest', title: 'Rest' },
          {
            dayOfWeek: 2,
            sessionType: 'easy_z2',
            title: 'Easy Run-Walk 4m/1m',
            durationMin: 30,
            distanceKm: 4.0,
            repeatCount: 6,
            workSec: 240,
            recoverSec: 60,
            targetHrMin: 120,
            targetHrMax: 142,
          },
          { dayOfWeek: 3, sessionType: 'rest', title: 'Rest' },
          { dayOfWeek: 4, sessionType: 'rest', title: 'Rest' },
          { dayOfWeek: 5, sessionType: 'rest', title: 'Rest' },
          { dayOfWeek: 6, sessionType: 'rest', title: 'Rest' },
          {
            dayOfWeek: 0,
            sessionType: 'long_run',
            title: 'Long Run-Walk Z2',
            durationMin: 50,
            distanceKm: 6.5,
            repeatCount: 10,
            workSec: 240,
            recoverSec: 60,
            targetHrMin: 118,
            targetHrMax: 140,
          },
        ],
      },
    ],
  };

  const imported = importCustomProgramJson(JSON.stringify(payload), { maxHr, restingHr });
  const schedule = applyCustomProgramToSchedule(DEFAULT_SCHEDULE_STATE, imported, maxHr, restingHr);
  const sessions = schedule.customSessions ?? [];
  assert.equal(sessions.length, 2);

  const easyRw = sessions.find((s) => weekdayOf(s.date) === 2)!;
  assert.equal(easyRw.kind, 'recovery');
  assert.deepEqual(easyRw.hr, [138, 151]);
  assert.equal(easyRw.structuredSteps?.length, 1);
  assert.equal(easyRw.structuredSteps?.[0]?.type, 'repeat');
  if (easyRw.structuredSteps?.[0]?.type === 'repeat') {
    assert.equal(easyRw.structuredSteps[0].count, 6);
    const [runStep, recStep] = easyRw.structuredSteps[0].steps;
    assert.equal(runStep.kind, 'run');
    assert.equal(runStep.durationValue, 240);
    assert.equal(runStep.targetType, 'hr_zone');
    assert.equal(runStep.hrZone, 2);
    assert.equal(recStep.kind, 'recover');
    assert.equal(recStep.durationValue, 60);
    assert.equal(recStep.targetType, 'hr_zone');
    assert.equal(recStep.hrZone, 1);
  }

  const longRw = sessions.find((s) => weekdayOf(s.date) === 0)!;
  assert.equal(longRw.kind, 'long');
  assert.deepEqual(longRw.hr, [138, 151]);
  assert.equal(longRw.structuredSteps?.[0]?.type, 'repeat');
  if (longRw.structuredSteps?.[0]?.type === 'repeat') {
    assert.equal(longRw.structuredSteps[0].count, 10);
    assert.equal(longRw.structuredSteps[0].steps[0].hrZone, 2);
  }
});

test('structuredSteps: parsing WU/CD dari notes, fallback dinamis (bukan 3:00 Z1), kalibrasi Z4-Z5 interval pendek, & hitung ulang durasi', () => {
  const maxHr = 191;
  const restingHr = 59;

  // 1. Uji parser notes langsung
  assert.deepEqual(extractWarmupCooldownFromNotes('WU 8m Z2, CD 4m'), {
    warmupSec: 480,
    warmupZone: 2,
    cooldownSec: 240,
  });
  assert.deepEqual(extractWarmupCooldownFromNotes('WU 10m Z2; CD 6m'), {
    warmupSec: 600,
    warmupZone: 2,
    cooldownSec: 360,
  });
  assert.deepEqual(extractWarmupCooldownFromNotes('Pemanasan 12m Z2, pendinginan 8m'), {
    warmupSec: 720,
    warmupZone: 2,
    cooldownSec: 480,
  });

  // 2. Uji deteksi borderline Z4–Z5 interval pendek (<= 90 dtk)
  assert.equal(
    isBorderlineZ4Z5ShortInterval(
      {
        sessionType: 'quality_8020',
        title: 'Interval 8×60s',
        workSec: 60,
        targetHrMin: 168,
        targetHrMax: 182,
      },
      maxHr,
      restingHr,
    ),
    true,
  );
  assert.equal(
    isBorderlineZ4Z5ShortInterval(
      {
        sessionType: 'quality_8020',
        title: 'VO2max 4×4m',
        workSec: 240,
        targetHrMin: 168,
        targetHrMax: 182,
      },
      maxHr,
      restingHr,
    ),
    false,
  );

  const payload = {
    app: 'LAJU',
    kind: 'custom_program',
    version: 1,
    program: {
      id: 'uji-wu-cd-interval',
      name: 'Program Uji Interval Dinamis',
      level: 'intermediate',
      goalType: '10k',
      totalWeeks: 1,
      restDays: [1, 4],
      startDate: '2026-12-07',
      weeks: [
        {
          weekNumber: 1,
          theme: 'Minggu 1',
          isDeload: false,
          days: [
            { dayOfWeek: 1, sessionType: 'rest', title: 'Rest' },
            // Selasa: Interval pendek <= 90s dengan notes WU 8m Z2 + CD 4m + HR perbatasan Z4-Z5 (168-182)
            {
              dayOfWeek: 2,
              sessionType: 'quality_8020',
              title: 'Interval 6×60dtk Z5',
              durationMin: null,
              distanceKm: null,
              repeatCount: 6,
              workSec: 60,
              recoverSec: 90,
              targetHrMin: 168,
              targetHrMax: 182,
              notes: 'WU 8m Z2, 6x(60s/90s), CD 4m',
            },
            // Rabu: Run-Walk tanpa notes (fallback WU 5m Z1-Z2, CD 3-5m Z1)
            {
              dayOfWeek: 3,
              sessionType: 'run_walk',
              title: 'Easy Run-Walk Z2',
              durationMin: 28,
              distanceKm: 3.5,
              repeatCount: 6,
              workSec: 90,
              recoverSec: 90,
              targetHrMin: 138,
              targetHrMax: 151,
            },
            { dayOfWeek: 4, sessionType: 'rest', title: 'Rest' },
            // Jumat: Interval Z4 tanpa WU/CD di notes -> fallback WU 8-10m Z2 + CD 5m Z1 (bukan 3:00 Z1!)
            {
              dayOfWeek: 5,
              sessionType: 'quality_8020',
              title: 'Interval 5×3m Z4',
              durationMin: 40,
              distanceKm: 6.0,
              repeatCount: 5,
              workSec: 180,
              recoverSec: 120,
              targetHrMin: 165,
              targetHrMax: 178,
            },
            // Sabtu: Tempo dengan field eksplisit warmupMin & cooldownMin
            {
              dayOfWeek: 6,
              sessionType: 'tempo',
              title: 'Cruise Tempo Z3',
              durationMin: 35,
              distanceKm: 5.5,
              repeatCount: 2,
              workSec: 480,
              recoverSec: 120,
              warmupMin: 10,
              warmupZone: 2,
              cooldownMin: 6,
              targetHrMin: 151,
              targetHrMax: 165,
            },
            // Minggu: Long Run-Walk dengan sisa waktu >= 240s -> fallback WU 5m Z1-2 + CD 3-5m Z1
            {
              dayOfWeek: 0,
              sessionType: 'long_run',
              title: 'Long Run-Walk Z2',
              durationMin: 45,
              distanceKm: 6.0,
              repeatCount: 7,
              workSec: 240,
              recoverSec: 60,
              targetHrMin: 138,
              targetHrMax: 151,
            },
          ],
        },
      ],
    },
  };

  const imported = importCustomProgramJson(JSON.stringify(payload), { maxHr, restingHr });
  const sessions = customProgramToPlanSessions(imported, maxHr, restingHr);
  assert.equal(sessions.length, 5);

  // Selasa: WU 8m Z2 (480s), Repeat 6x(60s custom_hr 168-182 + 90s Z1), CD 4m Z1 (240s) -> total 480 + 900 + 240 = 1620s = 27 mnt
  const tue = sessions.find((s) => weekdayOf(s.date) === 2)!;
  assert.deepEqual(tue.hr, [168, 182]);
  assert.equal(tue.durationMin, 27);
  assert.ok((tue.distanceKm ?? 0) > 0);
  assert.equal(tue.structuredSteps?.length, 3);
  const [tueWu, tueRep, tueCd] = tue.structuredSteps!;
  assert.equal(tueWu.type, 'step');
  if (tueWu.type === 'step') {
    assert.equal(tueWu.kind, 'warmup');
    assert.equal(tueWu.durationValue, 480);
    assert.equal(tueWu.hrZone, 2);
  }
  assert.equal(tueRep.type, 'repeat');
  if (tueRep.type === 'repeat') {
    const [runStep, recStep] = tueRep.steps;
    assert.equal(runStep.targetType, 'custom_hr');
    assert.deepEqual(runStep.hrRange, [168, 182]);
    assert.equal(recStep.kind, 'recover');
    assert.equal(recStep.targetType, 'custom_hr');
    assert.deepEqual(recStep.hrRange, [125, 151]);
    assert.match(recStep.note ?? '', /Jalan aktif Z1–Z2/);
  }
  assert.equal(tueCd.type, 'step');
  if (tueCd.type === 'step') {
    assert.equal(tueCd.kind, 'cooldown');
    assert.equal(tueCd.durationValue, 240);
    assert.equal(tueCd.hrZone, 1);
  }
  const tueSum = summarizeWorkout(tue.structuredSteps!, maxHr, restingHr);
  assert.equal(tueSum.totalSec, 1620);
  assert.equal(tueSum.durationMin, 27);
  assert.deepEqual(tueSum.hrRange, [168, 182]);

  // Rabu (Run-Walk): WU 5m (300s) di Z1–Z2, CD 3–5m (180..300s) di Z1 -> 300 + 1080 + 300 = 1680s = 28 mnt
  const wed = sessions.find((s) => weekdayOf(s.date) === 3)!;
  assert.equal(wed.structuredSteps?.length, 3);
  if (wed.structuredSteps?.[0]?.type === 'step' && wed.structuredSteps?.[2]?.type === 'step') {
    assert.equal(wed.structuredSteps[0].durationValue, 300);
    assert.ok(wed.structuredSteps[0].hrZone === 1 || wed.structuredSteps[0].hrZone === 2);
    assert.ok(
      (wed.structuredSteps[2].durationValue ?? 0) >= 180 &&
        (wed.structuredSteps[2].durationValue ?? 0) <= 300,
    );
    assert.equal(wed.structuredSteps[2].hrZone, 1);
  }
  assert.equal(wed.durationMin, 28);

  // Jumat (Interval Z4 tanpa notes): WU 8–10m Z2 (600s), CD 5m Z1 (300s) -> 600 + 1500 + 300 = 2400s = 40 mnt
  const fri = sessions.find((s) => weekdayOf(s.date) === 5)!;
  assert.equal(fri.structuredSteps?.length, 3);
  if (fri.structuredSteps?.[0]?.type === 'step' && fri.structuredSteps?.[2]?.type === 'step') {
    assert.ok(
      (fri.structuredSteps[0].durationValue ?? 0) >= 480 &&
        (fri.structuredSteps[0].durationValue ?? 0) <= 600,
    );
    assert.equal(fri.structuredSteps[0].hrZone, 2);
    assert.equal(fri.structuredSteps[2].durationValue, 300);
    assert.equal(fri.structuredSteps[2].hrZone, 1);
  }
  if (fri.structuredSteps?.[1]?.type === 'repeat') {
    const friRec = fri.structuredSteps[1].steps[1];
    assert.equal(friRec.kind, 'recover');
    assert.equal(friRec.targetType, 'custom_hr');
    assert.deepEqual(friRec.hrRange, [125, 151]);
    assert.match(friRec.note ?? '', /Jalan aktif Z1–Z2/);
  }
  assert.equal(fri.durationMin, 40);

  // Sabtu (Tempo field eksplisit): WU 10m (600s) Z2 + 2*(480+120) (1200s) + CD 6m (360s) = 2160s = 36 mnt
  const sat = sessions.find((s) => weekdayOf(s.date) === 6)!;
  assert.equal(sat.durationMin, 36);
  if (sat.structuredSteps?.[0]?.type === 'step' && sat.structuredSteps?.[2]?.type === 'step') {
    assert.equal(sat.structuredSteps[0].durationValue, 600);
    assert.equal(sat.structuredSteps[0].hrZone, 2);
    assert.equal(sat.structuredSteps[2].durationValue, 360);
    assert.equal(sat.structuredSteps[2].hrZone, 1);
  }

  // Minggu (Long Run-Walk): repeat = 7*(240+60) = 2100s (35m), sisa 10m -> WU 5m (300s) Z2 + CD 5m (300s) Z1 = 45 mnt
  const sun = sessions.find((s) => weekdayOf(s.date) === 0)!;
  assert.equal(sun.kind, 'long');
  assert.equal(sun.durationMin, 45);
  assert.equal(sun.structuredSteps?.length, 3);
  if (sun.structuredSteps?.[0]?.type === 'step' && sun.structuredSteps?.[2]?.type === 'step') {
    assert.equal(sun.structuredSteps[0].durationValue, 300);
    assert.ok(sun.structuredSteps[0].hrZone === 1 || sun.structuredSteps[0].hrZone === 2);
    assert.equal(sun.structuredSteps[2].durationValue, 300);
    assert.equal(sun.structuredSteps[2].hrZone, 1);
  }
});

test('F-02 & F-11: mergeCustomProgramsById memilih updatedAt terbaru & saveScheduleState melaporkan kegagalan storage', async () => {
  const { getLastScheduleSaveError, saveScheduleState } = await import('./scheduleStore.ts');
  const { DEFAULT_SCHEDULE_STATE } = await import('./scheduleMutations.ts');

  const dexieOld = instantiatePreset8020(BEGINNER_80_20, '2026-11-16', { id: 'p-1', name: 'Versi Dexie Lama' });
  dexieOld.updatedAt = 1000;
  const localNew = instantiatePreset8020(BEGINNER_80_20, '2026-11-16', { id: 'p-1', name: 'Versi Lokal Baru' });
  localNew.updatedAt = 2000;
  const dexieOnly = instantiatePreset8020(INTERMEDIATE_80_20, '2026-11-16', { id: 'p-2', name: 'Hanya Dexie' });
  dexieOnly.updatedAt = 1500;
  const localOnly = instantiatePreset8020(ADVANCED_80_20, '2026-11-16', { id: 'p-3', name: 'Hanya Lokal' });
  localOnly.updatedAt = 3000;

  const merged = mergeCustomProgramsById([dexieOld, dexieOnly], [localNew, localOnly]);
  assert.equal(merged.length, 3);
  assert.equal(merged.find((p) => p.id === 'p-1')?.name, 'Versi Lokal Baru');
  assert.equal(merged.find((p) => p.id === 'p-2')?.name, 'Hanya Dexie');
  assert.equal(merged.find((p) => p.id === 'p-3')?.name, 'Hanya Lokal');
  assert.deepEqual(merged.map((p) => p.id), ['p-3', 'p-1', 'p-2']);

  // Simulasi kuota localStorage penuh saat saveScheduleState
  const origStorage = (globalThis as Record<string, unknown>).localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    },
  });
  try {
    const ok = saveScheduleState(DEFAULT_SCHEDULE_STATE);
    assert.equal(ok, false);
    assert.match(getLastScheduleSaveError() ?? '', /QuotaExceededError/);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: origStorage,
    });
  }
});

test('BH-07: deleteCustomProgram gagal Dexie tidak menghapus localStorage; saveCustomProgram tidak menimpa saat toArray() gagal', async () => {
  const { db } = await import('../db/database.ts');
  const prog = instantiatePreset8020('beginner_80_20', '2026-11-16', { id: 'p-bh07', name: 'Uji BH-07' });
  await saveCustomProgram(prog);
  setActiveCustomProgramId(prog.id);

  const origIdbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const origTable = db.customPrograms;

  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
  try {
    // 1) Delete gagal di Dexie → harus melempar & tidak boleh menghapus dari localStorage / activeId
    db.customPrograms = {
      toArray: async () => [prog],
      put: async () => prog.id,
      bulkPut: async () => prog.id,
      delete: async () => {
        throw new Error('DexieDeleteFailed');
      },
    } as unknown as typeof db.customPrograms;

    await assert.rejects(() => deleteCustomProgram(prog.id), /DexieDeleteFailed/);
    const afterFailedDelete = await loadCustomPrograms();
    assert.equal(afterFailedDelete.some((p) => p.id === prog.id), true);
    assert.equal(getActiveCustomProgramId(), prog.id);

    // 2) saveCustomProgram saat toArray() gagal → harus melempar & tidak boleh menimpa localStorage
    const other = instantiatePreset8020('intermediate_80_20', '2026-11-16', { id: 'p-other', name: 'Baru' });
    db.customPrograms = {
      toArray: async () => {
        throw new Error('DexieReadFailed');
      },
      put: async () => other.id,
      bulkPut: async () => other.id,
      delete: async () => {},
    } as unknown as typeof db.customPrograms;

    await assert.rejects(() => saveCustomProgram(other), /DexieReadFailed/);
    const rawAfterFailedSave = localStorage.getItem('laju_custom_programs_v1') ?? '';
    assert.ok(rawAfterFailedSave.includes('p-bh07'), 'localStorage tidak boleh tertimpa saat toArray() gagal');
    assert.ok(!rawAfterFailedSave.includes('p-other'), 'program baru tidak boleh tersimpan setengah saat toArray() gagal');
  } finally {
    db.customPrograms = origTable;
    if (origIdbDesc) {
      Object.defineProperty(globalThis, 'indexedDB', origIdbDesc);
    } else {
      delete (globalThis as Record<string, unknown>).indexedDB;
    }
  }
});

test('importCustomProgramJson: mendukung payload customSessions (21 sesi, 7 mgg, mulai 2026-12-22, targetTimeSec 2400) tanpa fallback dummy 6 mgg / 2026-12-21', () => {
  // 21 sesi selama 7 minggu (Selasa, Kamis, Sabtu) dimulai 2026-12-22
  const dates: string[] = [];
  const startMs = Date.parse('2026-12-22T00:00:00Z');
  for (let w = 0; w < 7; w++) {
    for (const offset of [0, 2, 4]) {
      const d = new Date(startMs + (w * 7 + offset) * 86_400_000);
      dates.push(d.toISOString().slice(0, 10));
    }
  }
  assert.equal(dates.length, 21);

  const customSessions = dates.map((date, idx) => {
    const isRace = idx === dates.length - 1;
    const isTt = idx === 11;
    return {
      id: `norwegian-s-${idx + 1}`,
      weekNo: Math.floor(idx / 3) + 1,
      phase: isRace ? 'race' : idx >= 18 ? 'taper' : 'build',
      kind: isRace ? 'race' : idx % 3 === 1 ? 'speed' : idx % 3 === 2 ? 'long' : 'recovery',
      name: isRace ? 'Lomba 5K Sub-40' : isTt ? 'TT 3K Checkpoint' : `Sesi Norwegian ${idx + 1}`,
      steps: ['Pemanasan 10 mnt', 'Inti', 'Pendinginan 10 mnt'],
      date,
      baseDate: date,
      distanceKm: isRace ? 5 : isTt ? 3 : 6,
      durationMin: isRace ? 40 : 45,
      zone: isRace ? 'race' : idx % 3 === 1 ? 'interval' : 'easy',
      hr: isRace ? [168, 182] : [138, 152],
      pace: isRace ? [475, 485] : [480, 520],
      ...(isTt ? { checkpointRole: 'checkpoint_tt', checkpointContinuous: true } : {}),
    };
  });

  const payload = {
    programTitle: '5K Sub-40 Norwegian',
    startDate: '2026-12-22',
    endDate: dates[dates.length - 1],
    totalWeeks: 7,
    targetTimeSec: 2400,
    targetRaceDate: Date.parse(`${dates[dates.length - 1]}T00:00:00Z`),
    customSessions,
    raceCheckpoints: [
      {
        id: 'cp-tt-3k',
        sessionId: 'norwegian-s-12',
        role: 'checkpoint_tt',
        continuous: true,
        distanceKm: 3,
        targetPaceSecPerKm: 480,
        workoutId: null,
        actualTimeSec: null,
        predictedTargetSec: null,
      },
    ],
  };

  const imported = importCustomProgramJson(JSON.stringify(payload), { maxHr: 191, restingHr: 59 });
  assert.equal(imported.name, '5K Sub-40 Norwegian');
  assert.equal(imported.startDate, '2026-12-22');
  assert.equal(imported.endDate, dates[dates.length - 1]);
  assert.equal(imported.totalWeeks, 7);
  assert.equal(imported.targetTimeSec, 2400);
  assert.equal(imported.importedSessions?.length, 21);
  assert.equal(imported.importedCheckpoints?.length, 1);

  const schedule = applyCustomProgramToSchedule(DEFAULT_SCHEDULE_STATE, imported, 191, 59);
  assert.equal(schedule.customOnly, true);
  assert.equal(schedule.programTitle, '5K Sub-40 Norwegian');
  assert.equal(schedule.customSessions?.length, 21);
  assert.equal(schedule.customSessions?.[0].date, '2026-12-22');
  assert.equal(schedule.customSessions?.[20].date, dates[dates.length - 1]);
  assert.equal(schedule.raceCheckpoints?.some((cp) => cp.id === 'cp-tt-3k'), true);

  // Round-trip ekspor -> impor ulang tetap mempertahankan 21 sesi & metadata
  const exported = exportCustomProgramJson(imported);
  const reimported = importCustomProgramJson(exported, { maxHr: 191, restingHr: 59 });
  assert.equal(reimported.startDate, '2026-12-22');
  assert.equal(reimported.totalWeeks, 7);
  assert.equal(reimported.targetTimeSec, 2400);
  assert.equal(reimported.importedSessions?.length, 21);

  // JSON kosong tanpa weeks maupun customSessions harus ditolak (tidak boleh membuat 6 mgg dummy)
  assert.throws(
    () => importCustomProgramJson(JSON.stringify({ id: 'kosong', name: 'Kosong', weeks: [] })),
    /valid/,
  );

  // JSON weeks tanpa restDays tidak boleh menimpa sesi Senin/Kamis menjadi rest
  const withoutRestDays = importCustomProgramJson(
    JSON.stringify({
      name: 'Senin Kamis Aktif',
      startDate: '2026-12-21',
      weeks: [
        {
          weekNumber: 1,
          theme: 'W1',
          isDeload: false,
          days: [
            { dayOfWeek: 1, sessionType: 'easy_z2', title: 'Easy Senin', durationMin: 30, distanceKm: 4 },
            { dayOfWeek: 4, sessionType: 'quality_8020', title: 'Interval Kamis', durationMin: 40, distanceKm: 6 },
          ],
        },
      ],
    }),
  );
  assert.equal(withoutRestDays.restDays.includes(1), false);
  assert.equal(withoutRestDays.restDays.includes(4), false);
  assert.equal(customProgramToPlanSessions(withoutRestDays).length, 2);
});
