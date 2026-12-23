import assert from 'node:assert/strict';
import test from 'node:test';
import type { UserProfile, Workout } from '../analytics/types.ts';
import {
  buildPatternGuidance,
  calcBaseCadenceSpm,
  DEFAULT_BASE_CADENCE_SPM,
} from './sessionGuidance.ts';
import {
  defaultConfigFromPreset,
  generateFlexibleProgram,
  type ProgramGeneratorConfig,
} from './programBuilder.ts';
import {
  customProgramToPlanSessions,
  normalizeCustomProgram,
} from './customProgramModel.ts';
import {
  DEFAULT_SCHEDULE_STATE,
  normalizeScheduleState,
} from './scheduleMutations.ts';
import { applyCustomProgramToSchedule } from './customProgramModel.ts';
import { buildCustomSessionRecord } from './scheduleTemplates.ts';
import { getDisplayZoneBpm, type WorkoutBlock } from './workoutTypes.ts';

const TODAY_ISO = '2026-11-16';
const NOW_MS = Date.parse(`${TODAY_ISO}T06:00:00Z`);

const PROFILE_5K: UserProfile = {
  id: 'default',
  targetDistance: '5K',
  targetRaceDate: Date.parse('2027-01-10T00:00:00Z'),
  targetTimeSec: 2400, // 40:00 => 480 dtk/km
  age: 32,
  maxHr: 191,
  restingHr: 59,
  hrMethod: 'hrr',
};

function makeRun(
  daysAgo: number,
  avgCadence: number | null,
  workoutType: Workout['workoutType'] = 'easy',
  distanceKm = 5,
  durationSec = 2600,
): Workout {
  return {
    id: 500 + daysAgo,
    date: NOW_MS - daysAgo * 86_400_000,
    source: 'fit',
    workoutType,
    distanceKm,
    durationSec,
    avgPaceSecPerKm: durationSec / distanceKm,
    avgHr: 142,
    maxHr: 158,
    avgCadence,
  } as Workout;
}

function sumBlocksDistanceKm(blocks: WorkoutBlock[], fallbackPace = 390): number {
  let meters = 0;
  for (const b of blocks) {
    const steps = b.type === 'step' ? [b] : b.steps;
    const mult = b.type === 'repeat' ? b.count : 1;
    for (const s of steps) {
      const pace =
        s.paceRange && s.paceRange[0] > 0 && s.paceRange[1] > 0
          ? (s.paceRange[0] + s.paceRange[1]) / 2
          : fallbackPace;
      if (s.durationType === 'time' && s.durationValue) {
        meters += (s.durationValue / pace) * 1000 * mult;
      } else if (s.durationType === 'distance' && s.durationValue) {
        meters += s.durationValue * mult;
      }
    }
  }
  return meters / 1000;
}

test('calcBaseCadenceSpm memakai median lari murni (150–200 spm, walkShare <= 0.15, >= 3 sampel) dan fallback 162 saat kurang', () => {
  const empty = calcBaseCadenceSpm([]);
  assert.equal(empty.spm, DEFAULT_BASE_CADENCE_SPM);
  assert.equal(empty.isEstimated, true);
  assert.equal(empty.cadenceEstimated, true);

  const sub150Only = calcBaseCadenceSpm([
    makeRun(1, 115, 'walk'),
    makeRun(2, 140, 'easy'),
    makeRun(3, 142, 'easy'),
    makeRun(4, 0, 'easy'),
    makeRun(5, Number.NaN, 'easy'),
    makeRun(6, 215, 'easy'),
  ]);
  assert.equal(sub150Only.spm, 162);
  assert.equal(sub150Only.isEstimated, true);
  assert.equal(sub150Only.cadenceEstimated, true);

  // < 3 sampel valid -> fallback 162
  const tooFew = calcBaseCadenceSpm([
    makeRun(1, 162, 'easy'),
    makeRun(2, 164, 'easy'),
  ]);
  assert.equal(tooFew.spm, 162);
  assert.equal(tooFew.cadenceEstimated, true);

  // Campuran walk (115), run-walk (140 / walkShare > 0.15), dan lari murni (160, 162, 164)
  const mixed = calcBaseCadenceSpm([
    makeRun(1, 115, 'walk'),
    makeRun(2, 140, 'easy'),
    { ...makeRun(3, 158, 'easy'), runSec: 1200, walkSec: 600 }, // walkShare = 0.33 > 0.15 -> diabaikan
    { ...makeRun(4, 156, 'easy'), walkShare: 0.25 } as Workout & { walkShare: number }, // diabaikan
    makeRun(5, 160, 'easy'),
    makeRun(6, 162, 'easy'),
    makeRun(7, 164, 'long_run'),
    makeRun(8, 184, 'interval'),
  ]);
  assert.equal(mixed.spm, 162);
  assert.equal(mixed.isEstimated, false);
  assert.equal(mixed.cadenceEstimated, false);
  assert.equal(mixed.sampleCount, 3);

  // Pastikan sesi tempo dari riwayat campuran menghasilkan target >= 163 spm (165–170 spm)
  const tempoProg = generateFlexibleProgram({
    config: {
      ...defaultConfigFromPreset('10k_strong'),
      mode: 'focus_block',
      weeks: 4,
      focusPrimary: 'tempo',
      focusSecondary: 'none',
    },
    profile: PROFILE_5K,
    workouts: [
      makeRun(1, 115, 'walk'),
      makeRun(2, 140, 'easy'),
      { ...makeRun(3, 155, 'easy'), runSec: 1200, walkSec: 500 },
      makeRun(5, 160, 'easy'),
      makeRun(6, 162, 'easy'),
      makeRun(7, 164, 'long_run'),
    ],
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const tempoSession = customProgramToPlanSessions(tempoProg, 191, 59).find(
    (s) => s.sessionPattern === 'tempo',
  );
  assert.ok(tempoSession?.targetCadenceSpm);
  assert.deepEqual(tempoSession.targetCadenceSpm, [165, 170]);
  assert.ok(tempoSession.targetCadenceSpm[0] >= 163);
});

test('sesi cadence & easy_strides memiliki targetCadenceSpm, formCues, executionTips spesifik, dan ignoreHr:true di blok stride', () => {
  const workouts = [
    makeRun(2, 166, 'easy'),
    makeRun(5, 166, 'easy'),
    makeRun(9, 166, 'long_run'),
  ];
  const cfg: ProgramGeneratorConfig = {
    ...defaultConfigFromPreset('5k_target_3d'),
    mode: 'focus_block',
    weeks: 4,
    includeOptionalDay: false,
  };
  const prog = generateFlexibleProgram({
    config: cfg,
    profile: PROFILE_5K,
    workouts,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const sessions = customProgramToPlanSessions(prog, PROFILE_5K.maxHr, PROFILE_5K.restingHr);

  const easyStrides = sessions.find((s) => s.sessionPattern === 'easy_strides');
  const cadence = sessions.find((s) => s.sessionPattern === 'cadence');
  assert.ok(easyStrides, 'Harus menghasilkan sesi easy_strides');
  assert.ok(cadence, 'Harus menghasilkan sesi cadence');

  // easy_strides: base 166 + [12..20] = [178, 186]
  assert.deepEqual(easyStrides.targetCadenceSpm, [178, 186]);
  assert.ok((easyStrides.formCues?.length ?? 0) >= 2);
  assert.ok((easyStrides.executionTips?.length ?? 0) >= 2);
  assert.ok(easyStrides.executionTips!.some((t) => /Stride/i.test(t.title + ' ' + t.body)));
  assert.equal(easyStrides.ignoreHr, undefined);

  const easyBlock = easyStrides.structuredSteps?.find((b) => b.type === 'step');
  const strideRepeat = easyStrides.structuredSteps?.find((b) => b.type === 'repeat');
  assert.ok(easyBlock && easyBlock.type === 'step');
  assert.equal(easyBlock.ignoreHr, undefined);
  assert.ok(strideRepeat && strideRepeat.type === 'repeat');
  const strideWorkStep = strideRepeat.steps.find((st) => st.kind === 'run');
  assert.ok(strideWorkStep);
  assert.equal(strideWorkStep.ignoreHr, true);
  assert.deepEqual(strideWorkStep.cadenceRange, [178, 186]);
  assert.deepEqual(strideWorkStep.rpeRange, [7, 8]);

  // cadence: base 166 + [4..8] = [170, 174], primaryMetric: 'cadence', RPE 3-5
  assert.deepEqual(cadence.targetCadenceSpm, [170, 174]);
  assert.deepEqual(cadence.targetRpe, [3, 5]);
  assert.equal(cadence.primaryMetric, 'cadence');
  assert.ok((cadence.formCues?.length ?? 0) >= 2);
  assert.ok((cadence.executionTips?.length ?? 0) >= 2);
  assert.ok(cadence.executionTips!.some((t) => /Irama|Kadens/i.test(t.title + ' ' + t.body)));

  // standalone strides harus punya ignoreHr: true
  const standaloneStrides = buildPatternGuidance({ pattern: 'strides', baseCadenceSpm: 162 });
  assert.equal(standaloneStrides.ignoreHr, true);
  assert.deepEqual(standaloneStrides.targetCadenceSpm, [174, 182]);
});

test('vo2max tidak menurunkan pace dari targetTimeSec; gunakan riwayat aktual Z4/Z5 (intervalLaps) atau null', () => {
  const profile10k: UserProfile = {
    ...PROFILE_5K,
    targetDistance: '10K',
    targetTimeSec: 3600, // 60:00 10K
  };
  const cfg: ProgramGeneratorConfig = {
    ...defaultConfigFromPreset('5k_speed_up'),
    mode: 'target_race',
    weeks: 4,
    focusPrimary: 'vo2max',
    focusSecondary: 'none',
  };

  // Tanpa riwayat Z4/Z5, pace tetap null (tidak ditebak dari Riegel/targetTimeSec)
  const progEmpty = generateFlexibleProgram({
    config: cfg,
    profile: profile10k,
    workouts: [makeRun(2, 165, 'easy')],
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const vo2Empty = customProgramToPlanSessions(progEmpty, 191, 59).find(
    (s) => s.sessionPattern === 'vo2max',
  );
  assert.ok(vo2Empty);
  assert.equal(vo2Empty.pace ?? null, null);
  assert.deepEqual(vo2Empty.targetRpe, [8, 9]);
  assert.ok(vo2Empty.executionTips?.some((t) => /Repetisi Pertama|Abaikan HR/i.test(t.title)));

  // Dengan riwayat intervalLaps aktual Z4/Z5 (<=60 hari), pace mengikuti median lap kerja
  const z4z5History: Workout[] = [
    {
      ...makeRun(5, 180, 'interval', 6, 2200),
      avgHr: 162,
      intervalLaps: [
        { lap: 1, stepType: 'run', distanceKm: 0.39, durationSec: 120, paceSec: 310, avgHr: 175 },
        { lap: 2, stepType: 'run', distanceKm: 0.38, durationSec: 120, paceSec: 320, avgHr: 176 },
      ],
    },
    {
      ...makeRun(12, 180, 'interval', 6, 2200),
      avgHr: 164,
      intervalLaps: [
        { lap: 1, stepType: 'run', distanceKm: 0.4, durationSec: 120, paceSec: 300, avgHr: 177 },
      ],
    },
  ];
  const progWithHist = generateFlexibleProgram({
    config: cfg,
    profile: profile10k,
    workouts: z4z5History,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const vo2Hist = customProgramToPlanSessions(progWithHist, 191, 59).find(
    (s) => s.sessionPattern === 'vo2max',
  );
  assert.ok(vo2Hist?.pace, 'VO2max harus mendapat pace dari riwayat intervalLaps aktual');
  assert.ok(vo2Hist.pace[0] < 320 && vo2Hist.pace[1] > 300);

  // Mengubah targetTimeSec tidak boleh mengubah pace VO2max berbasis riwayat
  const progFastTarget = generateFlexibleProgram({
    config: cfg,
    profile: { ...profile10k, targetTimeSec: 2100 },
    workouts: z4z5History,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const vo2Fast = customProgramToPlanSessions(progFastTarget, 191, 59).find(
    (s) => s.sessionPattern === 'vo2max',
  );
  assert.deepEqual(vo2Fast?.pace, vo2Hist.pace);
});

test('estimatedDistanceKm cocok dengan akumulasi blok saat pace tersedia dan null saat pace belum ada', () => {
  const prog = generateFlexibleProgram({
    config: {
      ...defaultConfigFromPreset('5k_target_3d'),
      mode: 'focus_block',
      weeks: 4,
    },
    profile: PROFILE_5K,
    workouts: [makeRun(2, 166, 'easy'), makeRun(4, 166, 'easy'), makeRun(6, 166, 'long_run')],
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const sessions = customProgramToPlanSessions(prog, 191, 59);
  for (const s of sessions) {
    if (!s.structuredSteps?.length || s.kind === 'race' || s.checkpointRole) continue;
    if (!s.pace) {
      assert.equal(
        s.distanceKm,
        null,
        `Sesi "${s.name}" tanpa pace tidak boleh mengarang distanceKm=${s.distanceKm}`,
      );
      continue;
    }
    const midPace = Math.round((s.pace[0] + s.pace[1]) / 2);
    const expectedKm = sumBlocksDistanceKm(s.structuredSteps, midPace);
    assert.ok(
      s.distanceKm != null && Math.abs(s.distanceKm - expectedKm) <= 0.15,
      `Sesi "${s.name}": distanceKm=${s.distanceKm} vs sumBlocks=${expectedKm.toFixed(2)}`,
    );
  }
});

test('round-trip normalizeCustomProgram dan normalizeScheduleState mempertahankan field baru & sesi lama tetap valid', () => {
  const prog = generateFlexibleProgram({
    config: {
      ...defaultConfigFromPreset('5k_target_3d'),
      mode: 'focus_block',
      weeks: 4,
    },
    profile: PROFILE_5K,
    workouts: [makeRun(2, 164, 'easy'), makeRun(5, 168, 'easy'), makeRun(8, 166, 'long_run')],
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });

  const normProg = normalizeCustomProgram(JSON.parse(JSON.stringify(prog)));
  assert.ok(normProg);
  const strideDayOrig = prog.weeks.flatMap((w) => w.days).find((d) => d.sessionPattern === 'easy_strides');
  const strideDayNorm = normProg.weeks.flatMap((w) => w.days).find((d) => d.sessionPattern === 'easy_strides');
  assert.ok(strideDayOrig && strideDayNorm);
  assert.deepEqual(strideDayNorm.targetCadenceSpm, strideDayOrig.targetCadenceSpm);
  assert.deepEqual(strideDayNorm.targetRpe, strideDayOrig.targetRpe);
  assert.equal(strideDayNorm.primaryMetric, strideDayOrig.primaryMetric);
  assert.deepEqual(strideDayNorm.formCues, strideDayOrig.formCues);
  assert.deepEqual(strideDayNorm.executionTips, strideDayOrig.executionTips);

  const applied = applyCustomProgramToSchedule(DEFAULT_SCHEDULE_STATE, normProg, 191, 59);
  const normState = normalizeScheduleState(JSON.parse(JSON.stringify(applied)));
  assert.ok(normState?.customSessions?.length);
  const sOrig = applied.customSessions!.find((s) => s.sessionPattern === 'easy_strides')!;
  const sNorm = normState.customSessions!.find((s) => s.sessionPattern === 'easy_strides')!;
  assert.deepEqual(sNorm.targetCadenceSpm, sOrig.targetCadenceSpm);
  assert.deepEqual(sNorm.formCues, sOrig.formCues);
  assert.deepEqual(sNorm.executionTips, sOrig.executionTips);

  const normStrideRep = sNorm.structuredSteps?.find((b) => b.type === 'repeat');
  assert.ok(normStrideRep && normStrideRep.type === 'repeat');
  const normStrideRun = normStrideRep.steps.find((st) => st.kind === 'run');
  assert.equal(normStrideRun?.ignoreHr, true);
  assert.deepEqual(normStrideRun?.cadenceRange, sOrig.targetCadenceSpm);

  // Sesi lama tanpa field baru tetap valid dan tidak memunculkan key ekstra
  const legacy = buildCustomSessionRecord(
    { date: '2026-11-20', kind: 'recovery', name: 'Easy Lama', durationMin: 30, distanceKm: 4 },
    'legacy-1',
  );
  assert.equal('sessionPattern' in legacy, false);
  assert.equal('targetCadenceSpm' in legacy, false);
  assert.equal('ignoreHr' in legacy, false);
  const normLegacyState = normalizeScheduleState({
    ...DEFAULT_SCHEDULE_STATE,
    customSessions: [legacy],
  });
  assert.equal(normLegacyState?.customSessions?.length, 1);
  assert.equal('sessionPattern' in normLegacyState!.customSessions![0], false);
});

test('getDisplayZoneBpm mencegah batas zona HR saling tumpang tindih', () => {
  const z1 = getDisplayZoneBpm(1, 191, 59);
  const z2 = getDisplayZoneBpm(2, 191, 59);
  const z3 = getDisplayZoneBpm(3, 191, 59);
  const z4 = getDisplayZoneBpm(4, 191, 59);
  const z5 = getDisplayZoneBpm(5, 191, 59);
  assert.equal(z1[1], z2[0] - 1);
  assert.equal(z2[1], z3[0] - 1);
  assert.equal(z3[1], z4[0] - 1);
  assert.equal(z4[1], z5[0] - 1);
});
