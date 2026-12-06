import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adaptBeginnerSessionBySleepScore,
  BEGINNER_80_20_TEMPLATE,
} from './beginner8020Template.ts';
import {
  applyPresetTemplate,
  buildCurriculumTemplate,
  buildPlan,
  DEFAULT_SCHEDULE_STATE,
  flattenPlan,
  PROGRAM_TEMPLATES,
  weekdayOf,
} from './schedule.ts';
import {
  AVAILABLE_PROGRAM_TEMPLATES,
  normalizePlanMode,
  PLAN_LABEL,
  PLAN_MODES,
  resolvePlan,
  selectBestPlan,
} from './planSelector.ts';
import {
  adaptPlanSessionBySleepScore,
  applySleepScoreAdaptation,
} from './adaptiveEngine.ts';

test('BEGINNER_80_20_TEMPLATE: 6 minggu, libur Senin & Kamis, terkalibrasi baseline 2,13 km', () => {
  assert.equal(BEGINNER_80_20_TEMPLATE.id, 'beginner-80-20-mon-thu-off');
  assert.deepEqual(BEGINNER_80_20_TEMPLATE.restDays, [1, 4]);
  assert.deepEqual(BEGINNER_80_20_TEMPLATE.baselineCalibration, {
    distanceKm: 2.13,
    durationSec: 1316,
    avgPaceSecPerKm: 617,
    avgHrBpm: 146,
  });
  assert.equal(BEGINNER_80_20_TEMPLATE.weeks.length, 6);

  for (const w of BEGINNER_80_20_TEMPLATE.weeks) {
    assert.equal(w.days.length, 7);
    const mon = w.days.find((d) => d.dayOfWeek === 1);
    const thu = w.days.find((d) => d.dayOfWeek === 4);
    assert.equal(mon?.isRestDay, true);
    assert.equal(thu?.isRestDay, true);
    assert.equal(mon?.bucket, 'rest');
    assert.equal(thu?.bucket, 'rest');
  }

  // Minggu 4 Deload Week
  const w4 = BEGINNER_80_20_TEMPLATE.weeks[3];
  assert.equal(w4.isDeload, true);
  assert.equal(w4.days.find((d) => d.dayOfWeek === 3)?.isRestDay, true);
});

test('adaptBeginnerSessionBySleepScore: <60 ke jalan santai 20 mnt, 60-74 turunkan high_20, >=75 tetap', () => {
  const w1 = BEGINNER_80_20_TEMPLATE.weeks[0];
  const restMon = w1.days.find((d) => d.dayOfWeek === 1)!;
  const qualityTue = w1.days.find((d) => d.dayOfWeek === 2)!;
  const easyFri = w1.days.find((d) => d.dayOfWeek === 5)!;

  assert.equal(qualityTue.bucket, 'high_20');
  assert.equal(easyFri.bucket, 'low_80');

  // Rest day tidak berubah meski sleep score rendah
  assert.equal(adaptBeginnerSessionBySleepScore(restMon, 40), restMon);

  // Sleep score >= 75 tidak mengubah sesi
  assert.equal(adaptBeginnerSessionBySleepScore(qualityTue, 75), qualityTue);
  assert.equal(adaptBeginnerSessionBySleepScore(qualityTue, 90), qualityTue);

  // Sleep score < 60: paksa Jalan Santai 20 Menit
  const lowSleepQuality = adaptBeginnerSessionBySleepScore(qualityTue, 55);
  assert.equal(lowSleepQuality.bucket, 'low_80');
  assert.match(lowSleepQuality.title, /Adaptasi Kurang Tidur/);
  assert.equal(lowSleepQuality.totalDurationMin, 20);
  assert.equal(lowSleepQuality.estimatedDistanceKm, 1.6);
  assert.equal(lowSleepQuality.steps[0].targetHrMax, 125);

  const lowSleepEasy = adaptBeginnerSessionBySleepScore(easyFri, 50);
  assert.equal(lowSleepEasy.totalDurationMin, 20);

  // Sleep score 60-74: hanya turunkan high_20 ke Easy 80% 5x(1m/2m), low_80 tetap
  const modQuality = adaptBeginnerSessionBySleepScore(qualityTue, 68);
  assert.equal(modQuality.bucket, 'low_80');
  assert.match(modQuality.title, /Adaptasi Sleep 60–74/);
  assert.equal(modQuality.repeatCount, 5);
  assert.equal(modQuality.estimatedDistanceKm, 2.0);
  assert.equal(modQuality.steps.find((s) => s.phase === 'work')?.targetHrMax, 138);

  const modEasy = adaptBeginnerSessionBySleepScore(easyFri, 68);
  assert.equal(modEasy, easyFri);
});

test('Integrasi scheduleTemplates, scheduleMutations, planSelector, dan adaptiveEngine', () => {
  assert.equal(PROGRAM_TEMPLATES.beginner8020, BEGINNER_80_20_TEMPLATE);
  assert.equal(AVAILABLE_PROGRAM_TEMPLATES.beginner8020, BEGINNER_80_20_TEMPLATE);
  assert.ok(PLAN_MODES.includes('beginner8020'));
  assert.equal(PLAN_LABEL.beginner8020, BEGINNER_80_20_TEMPLATE.name);
  assert.equal(normalizePlanMode('beginner8020'), 'beginner8020');

  const sel = selectBestPlan([], { maxHr: 185 });
  assert.equal(resolvePlan('beginner8020', sel), 'beginner8020');

  // buildCurriculumTemplate
  const tpl = buildCurriculumTemplate('beginner8020', 617);
  assert.equal(tpl.weeks.length, 6);
  assert.equal(tpl.weeks[0].sessions.length, 5); // Selasa, Rabu, Jumat, Sabtu, Minggu

  // applyPresetTemplate('beginner8020') — 2026-11-16 adalah Senin
  const applied = applyPresetTemplate(DEFAULT_SCHEDULE_STATE, 'beginner8020', {
    todayIso: '2026-11-16',
    maxHr: 185,
  });
  assert.equal(applied.programTitle, BEGINNER_80_20_TEMPLATE.name);
  assert.equal(applied.customOnly, true);
  assert.deepEqual(applied.days, [0, 2, 3, 5, 6]);
  assert.ok((applied.customSessions?.length ?? 0) === 29); // 5*5 + 4 (deload W4) = 29 sesi

  for (const s of applied.customSessions ?? []) {
    const wd = weekdayOf(s.date);
    assert.ok(wd !== 1 && wd !== 4, `Hari libur Senin/Kamis tidak boleh ada sesi (${s.date})`);
    assert.ok((s.structuredSteps?.length ?? 0) >= 1);
  }

  // buildPlan dengan curriculum 'beginner8020'
  const built = buildPlan({
    raceIso: '2026-12-27',
    todayIso: '2026-11-16',
    days: [0, 2, 3, 5, 6],
    raceName: '5K Uji Efisiensi',
    startWeeklyKm: 10,
    maxWeeklyKm: 20,
    easyPaceSecPerKm: 617,
    curriculum: 'beginner8020',
    maxHr: 185,
  });
  assert.equal(built.weeks.length, 6);
  assert.ok(flattenPlan(built).some((s) => s.name.includes('Quality 20%')));

  // adaptPlanSessionBySleepScore & applySleepScoreAdaptation pada PlanSession nyata
  const tueSession = (applied.customSessions ?? []).find((s) => weekdayOf(s.date) === 2)!;
  assert.equal(tueSession.kind, 'speed');

  const adaptedLow = adaptPlanSessionBySleepScore(tueSession, 52);
  assert.equal(adaptedLow.kind, 'recovery');
  assert.equal(adaptedLow.convertedFrom, 'speed');
  assert.match(adaptedLow.name, /Adaptasi Kurang Tidur/);
  assert.equal(adaptedLow.durationMin, 20);
  assert.equal(adaptedLow.distanceKm, 1.6);
  assert.deepEqual(adaptedLow.hr, [105, 125]);

  const sleepBatch = applySleepScoreAdaptation(
    applied.customSessions ?? [],
    { [tueSession.date]: 68 },
    new Set(),
  );
  const adaptedMod = sleepBatch.sessions.find((s) => s.id === tueSession.id)!;
  assert.equal(adaptedMod.kind, 'recovery');
  assert.match(adaptedMod.name, /Adaptasi Sleep 60–74/);
  assert.equal(adaptedMod.distanceKm, 2.0);
  assert.deepEqual(adaptedMod.hr, [125, 138]);
  assert.equal(sleepBatch.notes.length, 1);
  assert.equal(sleepBatch.notes[0].code, 'sleep_moderate');
});
