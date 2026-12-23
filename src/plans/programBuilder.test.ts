import assert from 'node:assert/strict';
import test from 'node:test';
import type { UserProfile, Workout } from '../analytics/types.ts';
import {
  calculate5KPrediction,
  PREDICTION_RIEGEL_EXPONENT,
  projectRiegelTimeSec,
} from '../analytics/racePrediction.ts';
import { parseBackup } from '../db/validate.ts';
import {
  applyFlexibleProgramToSchedule,
  applyHeatAdjustment,
  buildFlexibleProgramPreview,
  defaultConfigFromPreset,
  evaluateProgramGuardrail,
  generateFlexibleProgram,
  HEAT_ADJUSTMENT_FACTOR,
  normalizeProgramGeneratorConfig,
  regenerateRemainingProgramWeeks,
  resolveEstimatedZonePaces,
  resolveWeeklyFocusAllocation,
  type ProgramGeneratorConfig,
} from './programBuilder.ts';
import {
  customProgramToPlanSessions,
  makeDefaultActiveDay,
  normalizeCustomProgram,
} from './customProgramModel.ts';
import { resolveCustomDayHrZone } from './customProgramBlocks.ts';
import { PRESET_8020_TIERS } from '../engine/planner/templates/preset8020Templates.ts';
import { BEGINNER_80_20_TEMPLATE } from '../engine/planner/templates/beginner8020Template.ts';
import { getDisplayZoneBpm } from './workoutTypes.ts';
import { DEFAULT_SCHEDULE_STATE, normalizeScheduleState } from './scheduleMutations.ts';
import { isValidIso, weekdayOf } from './scheduleDates.ts';

const VALID_KINDS = new Set(['recovery', 'long', 'speed', 'race', 'rest']);
const TODAY_ISO = '2026-11-16'; // Senin
const RACE_ISO_8W = '2027-01-10'; // Minggu, 8 minggu setelah 2026-11-16
const RACE_TS_8W = Date.parse(`${RACE_ISO_8W}T00:00:00Z`);

const BASE_PROFILE: UserProfile = {
  id: 'default',
  targetDistance: '5K',
  targetRaceDate: RACE_TS_8W,
  targetTimeSec: 2700, // 45:00 (540 dtk/km)
  age: 30,
  maxHr: 190,
  restingHr: 55,
  hrMethod: 'hrr',
};

const NOW_MS = Date.parse(`${TODAY_ISO}T06:00:00Z`);

function makeWorkout(daysAgo: number, distanceKm: number, durationSec: number): Workout {
  const date = NOW_MS - daysAgo * 86_400_000;
  return {
    id: Math.round(1000 + daysAgo),
    date,
    source: 'fit',
    workoutType: 'easy',
    distanceKm,
    durationSec,
    avgPaceSecPerKm: durationSec / distanceKm,
    avgHr: 140,
    maxHr: 158,
  } as Workout;
}

const SAMPLE_WORKOUTS: Workout[] = [
  makeWorkout(2, 5.0, 2900),
  makeWorkout(5, 6.0, 3480),
  makeWorkout(9, 5.0, 2850),
  makeWorkout(12, 7.0, 4100),
  makeWorkout(16, 4.5, 2600),
  makeWorkout(20, 6.5, 3800),
];

test('1. trainingDays [2, 5, 6] menempatkan sesi inti tepat di Selasa, Jumat, dan Sabtu', () => {
  const cfg: ProgramGeneratorConfig = {
    mode: 'focus_block',
    weeks: 4,
    daysPerWeek: 3,
    includeOptionalDay: false,
    trainingDays: [2, 5, 6],
    focusPrimary: 'race_pace',
    focusSecondary: 'cadence_strides',
    hardPairMode: 'alternate_2_1',
    progression: 'normal',
    heatAdjusted: false,
    standingDrillsOnly: true,
    autoCheckpoints: false,
  };
  const prog = generateFlexibleProgram({
    config: cfg,
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });

  const sessions = customProgramToPlanSessions(prog, 190, 55);
  assert.ok(sessions.length === 12);
  for (const s of sessions) {
    assert.ok([2, 5, 6].includes(weekdayOf(s.date)), `Tanggal ${s.date} hari=${weekdayOf(s.date)} harus Sel/Jum/Sab`);
  }
  const dayCounts = new Set(sessions.map((s) => weekdayOf(s.date)));
  assert.deepEqual([...dayCounts].sort((a, b) => a - b), [2, 5, 6]);
});

test('2. Berat + Berat pada 3 hari default alternate_2_1 memakai pola 2:1 tanpa menumpuk 2 sesi speed per minggu', () => {
  const cfg: ProgramGeneratorConfig = {
    mode: 'focus_block',
    weeks: 6,
    daysPerWeek: 3,
    includeOptionalDay: false,
    trainingDays: [2, 5, 6],
    focusPrimary: 'vo2max',
    focusSecondary: 'race_pace',
    hardPairMode: 'alternate_2_1',
    progression: 'normal',
    heatAdjusted: false,
    standingDrillsOnly: true,
    autoCheckpoints: false,
  };

  const seq = [1, 2, 3, 4, 5, 6].map((w) => resolveWeeklyFocusAllocation(cfg, w, false).speedPrimary);
  assert.deepEqual(seq, ['vo2max', 'vo2max', 'race_pace', 'vo2max', 'vo2max', 'race_pace']);

  const prog = generateFlexibleProgram({
    config: cfg,
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const sessions = customProgramToPlanSessions(prog, 190, 55);
  for (let w = 1; w <= 6; w++) {
    const weekSpeed = sessions.filter((s) => s.weekNo === w && s.kind === 'speed');
    assert.equal(weekSpeed.length, 1, `Minggu ${w} tidak boleh menumpuk >1 sesi speed`);
  }
});

test('3. Berat + Sisipan (race_pace + cadence_strides) berjalan bersamaan di minggu yang sama', () => {
  const cfg = defaultConfigFromPreset('5k_target_3d');
  const prog = generateFlexibleProgram({
    config: { ...cfg, mode: 'focus_block', weeks: 4 },
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const sessions = customProgramToPlanSessions(prog, 190, 55);
  const week1 = sessions.filter((s) => s.weekNo === 1);
  assert.ok(week1.some((s) => s.kind === 'speed' && /Race Pace/i.test(s.name)));
  assert.ok(week1.some((s) => s.kind === 'recovery' && /Kadens|Strides/i.test(s.name)));
});

test('4. focusPrimary === focusSecondary otomatis dinormalisasi menjadi none', () => {
  const normalized = normalizeProgramGeneratorConfig({
    mode: 'focus_block',
    weeks: 4,
    daysPerWeek: 3,
    includeOptionalDay: false,
    trainingDays: [2, 5, 6],
    focusPrimary: 'tempo',
    focusSecondary: 'tempo',
    hardPairMode: 'alternate_2_1',
    progression: 'normal',
    heatAdjusted: false,
    standingDrillsOnly: true,
    autoCheckpoints: false,
  });
  assert.ok(normalized);
  assert.equal(normalized.focusPrimary, 'tempo');
  assert.equal(normalized.focusSecondary, 'none');
});

test('5. Seluruh sesi keluaran lulus normalizeScheduleState tanpa ada sesi yang terbuang', () => {
  const cfg = defaultConfigFromPreset('5k_target_3d');
  const prog = generateFlexibleProgram({
    config: cfg,
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const applied = applyFlexibleProgramToSchedule(DEFAULT_SCHEDULE_STATE, prog, 190, 55);
  const rawCount = applied.customSessions?.length ?? 0;
  assert.ok(rawCount > 0);
  for (const s of applied.customSessions ?? []) {
    assert.ok(s.id.trim().length > 0);
    assert.ok(s.name.trim().length > 0);
    assert.ok(isValidIso(s.date));
    assert.ok(VALID_KINDS.has(s.kind));
  }
  const normalized = normalizeScheduleState(applied);
  assert.ok(normalized);
  assert.equal(normalized.customSessions?.length ?? 0, rawCount);
});

test('6. Koreksi panas heatAdjusted=true mengalikan pace × 1.03 selaras dengan weatherFactor 1.03 di racePrediction', () => {
  assert.equal(HEAT_ADJUSTMENT_FACTOR, 1.03);
  assert.equal(applyHeatAdjustment(540, true), 556);

  const coolProg = generateFlexibleProgram({
    config: { ...defaultConfigFromPreset('5k_target_3d'), heatAdjusted: false },
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const hotProg = generateFlexibleProgram({
    config: { ...defaultConfigFromPreset('5k_target_3d'), heatAdjusted: true },
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });

  const coolRace = coolProg.weeks.flatMap((w) => w.days).find((d) => d.sessionType === 'race');
  const hotRace = hotProg.weeks.flatMap((w) => w.days).find((d) => d.sessionType === 'race');
  assert.ok(coolRace?.targetPaceMinSecPerKm && hotRace?.targetPaceMinSecPerKm);
  assert.equal(hotRace.targetPaceMinSecPerKm, Math.round(coolRace.targetPaceMinSecPerKm * 1.03));

  const coolPred = calculate5KPrediction([makeWorkout(2, 5.0, 2700)], { weatherCondition: 'cool', now: NOW_MS });
  const hotPred = calculate5KPrediction([makeWorkout(2, 5.0, 2700)], { weatherCondition: 'humid_hot', now: NOW_MS });
  assert.ok(coolPred.estimatedSec != null && hotPred.estimatedSec != null);
  assert.equal(hotPred.estimatedSec, Math.round(coolPred.estimatedSec * 1.03));
});

test('7. Round-trip normalizeCustomProgram dan parseBackup mempertahankan seluruh field generatorConfig', () => {
  const cfg: ProgramGeneratorConfig = {
    mode: 'target_race',
    weeks: 8,
    daysPerWeek: 4,
    includeOptionalDay: true,
    trainingDays: [2, 4, 5, 6],
    focusPrimary: 'vo2max',
    focusSecondary: 'tempo',
    hardPairMode: 'two_quality',
    progression: 'progressive',
    heatAdjusted: true,
    standingDrillsOnly: false,
    autoCheckpoints: true,
  };
  const prog = generateFlexibleProgram({
    config: cfg,
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });

  const normalized = normalizeCustomProgram(prog);
  assert.ok(normalized?.generatorConfig);
  assert.deepEqual(normalized.generatorConfig, prog.generatorConfig);

  const backup = parseBackup({
    app: 'LAJU',
    version: 3,
    workouts: [],
    customPrograms: [prog],
  });
  assert.equal(backup.customPrograms?.length, 1);
  assert.deepEqual(backup.customPrograms?.[0].generatorConfig, prog.generatorConfig);
});

test('8. Mode target_race 5K membuat checkpoint_tt 3K (continuous:true) sesuai Riegel 1.09 dan kind:race tanpa checkpointId', () => {
  const prog = generateFlexibleProgram({
    config: defaultConfigFromPreset('5k_target_3d'),
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const applied = applyFlexibleProgramToSchedule(DEFAULT_SCHEDULE_STATE, prog, 190, 55);
  const raceSession = applied.customSessions?.find((s) => s.kind === 'race');
  assert.ok(raceSession, 'Harus ada sesi hari lomba kind: race');
  assert.equal(raceSession.checkpointId, undefined);
  assert.equal(raceSession.checkpointRole, undefined);

  const ttCp = applied.raceCheckpoints?.find((cp) => cp.role === 'checkpoint_tt');
  assert.ok(ttCp, 'Harus ada checkpoint TT 3K otomatis');
  assert.equal(ttCp.distanceKm, 3.0);
  assert.equal(ttCp.continuous, true);
  assert.equal(PREDICTION_RIEGEL_EXPONENT, 1.09);
  const expectedTtSec = projectRiegelTimeSec(BASE_PROFILE.targetTimeSec, 5, 3);
  assert.ok(expectedTtSec != null);
  assert.equal(ttCp.targetPaceSecPerKm, Math.round(expectedTtSec / 3));

  const drCp = applied.raceCheckpoints?.find((cp) => cp.role === 'dress_rehearsal');
  assert.ok(drCp, 'Harus ada checkpoint dress_rehearsal untuk 5K');
  assert.equal(drCp.continuous, false);
});

test('9. Mode focus_block menyetel customOnly: true dan tidak menghapus UserProfile.targetRaceDate', () => {
  const profileSnapshot = { ...BASE_PROFILE };
  const prog = generateFlexibleProgram({
    config: defaultConfigFromPreset('foundation_6w'),
    profile: profileSnapshot,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const applied = applyFlexibleProgramToSchedule(DEFAULT_SCHEDULE_STATE, prog, 190, 55);
  assert.equal(applied.customOnly, true);
  assert.equal(profileSnapshot.targetRaceDate, RACE_TS_8W);
});

test('10. Regenerasi sisa minggu (Ubah Fokus) mempertahankan seluruh sesi completed dan checkpoint ber-workoutId', () => {
  const initialProg = generateFlexibleProgram({
    config: defaultConfigFromPreset('5k_target_3d'),
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
    id: 'prog-old',
  });
  const initialState = applyFlexibleProgramToSchedule(DEFAULT_SCHEDULE_STATE, initialProg, 190, 55);
  const firstSession = initialState.customSessions![0];
  const existingCp = {
    id: 'cp-done-1',
    sessionId: firstSession.id,
    role: 'checkpoint_tt' as const,
    continuous: true,
    distanceKm: 3,
    targetPaceSecPerKm: 520,
    workoutId: 'w-999',
    actualTimeSec: 1550,
    predictedTargetSec: 2700,
  };
  const stateWithHistory = {
    ...initialState,
    done: { [firstSession.id]: true as const },
    sessionMeta: {
      [firstSession.id]: { status: 'completed' as const, completedWorkoutId: 'w-999' },
    },
    raceCheckpoints: [...(initialState.raceCheckpoints ?? []), existingCp],
  };

  const nextProg = generateFlexibleProgram({
    config: {
      ...defaultConfigFromPreset('5k_speed_up'),
      focusPrimary: 'vo2max',
      focusSecondary: 'cadence_strides',
    },
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: '2026-11-23',
    now: NOW_MS,
    id: 'prog-new',
  });
  const regenerated = regenerateRemainingProgramWeeks(
    stateWithHistory,
    nextProg,
    '2026-11-23',
    190,
    55,
  );

  assert.ok(regenerated.customSessions?.some((s) => s.id === firstSession.id));
  assert.ok(regenerated.raceCheckpoints?.some((cp) => cp.id === 'cp-done-1' && cp.workoutId === 'w-999'));
  assert.ok(
    regenerated.customSessions?.some((s) => s.date >= '2026-11-23' && /VO2max/i.test(s.name)),
    'Sesi masa depan harus mengikuti fokus baru VO2max',
  );
});

test('Guardrail: menampilkan peringatan kuning bila sisa waktu < 4 mgg (5K) atau < 8 mgg (HM)', () => {
  const short5kProfile = {
    ...BASE_PROFILE,
    targetDistance: '5K' as const,
    targetRaceDate: Date.parse('2026-12-05T00:00:00Z'), // ~2 minggu dari TODAY_ISO
  };
  const g5k = evaluateProgramGuardrail(defaultConfigFromPreset('5k_target_3d'), short5kProfile, TODAY_ISO);
  assert.equal(g5k.level, 'warning');
  assert.ok(g5k.suggestedConfig);

  const shortHmProfile = {
    ...BASE_PROFILE,
    targetDistance: '21.1K' as const,
    targetRaceDate: Date.parse('2026-12-28T00:00:00Z'), // ~6 minggu dari TODAY_ISO
  };
  const gHm = evaluateProgramGuardrail(defaultConfigFromPreset('10k_strong'), shortHmProfile, TODAY_ISO);
  assert.equal(gHm.level, 'warning');
});

test('Regresi focus_block: mengabaikan targetRaceDate & targetTimeSec (5K 45:00), tanpa race/dress_rehearsal/checkpoint/taper', () => {
  const cfg: ProgramGeneratorConfig = {
    ...defaultConfigFromPreset('foundation_6w'),
    mode: 'focus_block',
    weeks: 6,
    focusPrimary: 'race_pace',
    focusSecondary: 'aerobic_base',
    autoCheckpoints: true, // sengaja true untuk memastikan generator tetap mematikan
  };
  const profile45: UserProfile = {
    ...BASE_PROFILE,
    targetDistance: '5K',
    targetRaceDate: RACE_TS_8W,
    targetTimeSec: 45 * 60,
  };
  const profile25: UserProfile = {
    ...profile45,
    targetTimeSec: 25 * 60,
  };

  const preview45 = buildFlexibleProgramPreview({
    config: cfg,
    profile: profile45,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const preview25 = buildFlexibleProgramPreview({
    config: cfg,
    profile: profile25,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });

  assert.equal(preview45.customOnly, true);
  assert.equal(preview45.taperWeeks, 0);
  assert.equal(preview45.checkpoints.length, 0);
  assert.equal(preview45.paceSource, 'history');
  assert.equal(preview45.program.generatorConfig?.autoCheckpoints, false);

  const applied = applyFlexibleProgramToSchedule(DEFAULT_SCHEDULE_STATE, preview45.program, 190, 55);
  assert.equal(applied.customOnly, true);
  assert.equal(applied.raceCheckpoints?.length ?? 0, 0);

  const allDays45 = preview45.program.weeks.flatMap((w) => w.days);
  const allDays25 = preview25.program.weeks.flatMap((w) => w.days);
  assert.equal(allDays45.some((d) => d.sessionType === 'race' || d.checkpointRole === 'dress_rehearsal' || d.checkpointRole === 'checkpoint_tt'), false);
  assert.equal(allDays45.some((d) => /taper/i.test(d.title)), false);

  // Mengubah UserProfile.targetTimeSec tidak boleh mengubah pace blok fokus sama sekali
  const paces45 = allDays45.map((d) => [d.targetPaceMinSecPerKm, d.targetPaceMaxSecPerKm]);
  const paces25 = allDays25.map((d) => [d.targetPaceMinSecPerKm, d.targetPaceMaxSecPerKm]);
  assert.deepEqual(paces45, paces25);
});

test('Regresi focus_block tanpa riwayat lari memadai beralih ke panduan HR + RPE tanpa pace target lomba', () => {
  const cfg: ProgramGeneratorConfig = {
    ...defaultConfigFromPreset('sharp_4w'),
    mode: 'focus_block',
    weeks: 4,
  };
  const preview = buildFlexibleProgramPreview({
    config: cfg,
    profile: { ...BASE_PROFILE, targetDistance: '5K', targetTimeSec: 45 * 60, targetRaceDate: RACE_TS_8W },
    workouts: [],
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });

  assert.equal(preview.paceSource, 'hr_rpe');
  assert.equal(preview.taperWeeks, 0);
  assert.equal(preview.checkpoints.length, 0);
  const runDays = preview.program.weeks.flatMap((w) => w.days).filter((d) => d.sessionType !== 'rest');
  assert.ok(runDays.length > 0);
  assert.ok(runDays.every((d) => d.targetPaceMinSecPerKm == null && d.targetPaceMaxSecPerKm == null));
});

test('BH-02: resolveCustomDayHrZone menghormati day.hrZone pada long_run (Gladi Resik 5K Z4, long biasa Z2)', () => {
  const prog = generateFlexibleProgram({
    config: defaultConfigFromPreset('5k_target_3d'),
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const drDay = prog.weeks.flatMap((w) => w.days).find((d) => d.checkpointRole === 'dress_rehearsal');
  assert.ok(drDay, 'Gladi Resik 5K harus ada pada target_race 5K');
  assert.equal(drDay.hrZone, 4);
  assert.equal(resolveCustomDayHrZone(drDay), 4);

  const regularLong = resolveCustomDayHrZone({ sessionType: 'long_run', title: 'Long Run', hrZone: undefined });
  assert.equal(regularLong, 2);
  const longZ2 = resolveCustomDayHrZone({ sessionType: 'long_run', title: 'Long Run', hrZone: 2 });
  assert.equal(longZ2, 2);
});

test('BH-06: notes Gladi Resik 5K sesuai distanceKm dan durationMin hasil syncDayWithBlocks', () => {
  const prog = generateFlexibleProgram({
    config: defaultConfigFromPreset('5k_target_3d'),
    profile: BASE_PROFILE,
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const drDay = prog.weeks.flatMap((w) => w.days).find((d) => d.checkpointRole === 'dress_rehearsal');
  assert.ok(drDay);
  const kmComma = drDay.distanceKm!.toFixed(1).replace('.', ',');
  const kmDot = drDay.distanceKm!.toFixed(1);
  assert.ok(
    drDay.notes?.includes(kmComma) || drDay.notes?.includes(kmDot),
    `notes="${drDay.notes}" harus memuat jarak hasil sinkronisasi ${kmComma} km`,
  );
  assert.ok(
    drDay.notes?.includes(`${drDay.durationMin}`),
    `notes="${drDay.notes}" harus memuat durasi hasil sinkronisasi ${drDay.durationMin} menit`,
  );
});

test('BH-10: batas HR sesi tersimpan (long/tempo/race_pace) memakai getDisplayZoneBpm tanpa tumpang tindih', () => {
  const prog = generateFlexibleProgram({
    config: {
      ...defaultConfigFromPreset('5k_target_3d'),
      mode: 'focus_block',
      weeks: 6,
      focusPrimary: 'tempo',
      focusSecondary: 'race_pace',
      hardPairMode: 'alternate_2_1',
    },
    profile: { ...BASE_PROFILE, maxHr: 191, restingHr: 59 },
    workouts: SAMPLE_WORKOUTS,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const allDays = prog.weeks.flatMap((w) => w.days);
  const z2Display = getDisplayZoneBpm(2, 191, 59);
  const z3Display = getDisplayZoneBpm(3, 191, 59);
  const z4Display = getDisplayZoneBpm(4, 191, 59);
  const longRun = allDays.find((d) => d.sessionType === 'long_run');
  const tempo = allDays.find((d) => d.sessionType === 'tempo');
  const racePace = allDays.find((d) => d.sessionPattern === 'race_pace');
  assert.ok(longRun && tempo && racePace, 'Harus ada sesi long_run, tempo, dan race_pace');
  assert.deepEqual([longRun.targetHrMin, longRun.targetHrMax], z2Display);
  // Tempo intentionally spans Z3..Z4 using display zone endpoints
  assert.deepEqual([tempo.targetHrMin, tempo.targetHrMax], [z3Display[0], z4Display[1]]);
  assert.deepEqual([racePace.targetHrMin, racePace.targetHrMax], z4Display);
  assert.ok(longRun.targetHrMax! < tempo.targetHrMin!, `Z2 max ${longRun.targetHrMax} harus < Z3 min ${tempo.targetHrMin}`);
  assert.ok(z3Display[1] < racePace.targetHrMin!, `Z3 max ${z3Display[1]} harus < Z4 min ${racePace.targetHrMin}`);
});

test('Decouple targetTimeSec: perubahan targetTimeSec (2700→1800→1500) tidak mengubah pace, HR, durasi, atau jarak sesi latihan', () => {
  const cfg: ProgramGeneratorConfig = {
    ...defaultConfigFromPreset('5k_target_3d'),
    mode: 'target_race',
    weeks: 8,
    focusPrimary: 'tempo',
    focusSecondary: 'vo2max',
    hardPairMode: 'alternate_1_1',
    includeOptionalDay: true,
  };
  const targets = [2700, 1800, 1500];
  const snapshots = targets.map((targetTimeSec) => {
    const prog = generateFlexibleProgram({
      config: cfg,
      profile: { ...BASE_PROFILE, targetTimeSec },
      workouts: SAMPLE_WORKOUTS,
      todayIso: TODAY_ISO,
      now: NOW_MS,
    });
    return prog.weeks
      .flatMap((w) => w.days)
      .filter((d) => d.sessionType !== 'rest' && d.sessionType !== 'race' && !d.checkpointRole)
      .map((d) => ({
        title: d.title,
        sessionType: d.sessionType,
        targetPaceMinSecPerKm: d.targetPaceMinSecPerKm,
        targetPaceMaxSecPerKm: d.targetPaceMaxSecPerKm,
        targetHrMin: d.targetHrMin,
        targetHrMax: d.targetHrMax,
        durationMin: d.durationMin,
        distanceKm: d.distanceKm,
      }));
  });

  assert.ok(snapshots[0].length > 0);
  assert.deepEqual(snapshots[1], snapshots[0]);
  assert.deepEqual(snapshots[2], snapshots[0]);

  // Pastikan pula tidak ada pace/jarak buatan saat riwayat kosong pada mode target_race
  const emptySnapshots = targets.map((targetTimeSec) => {
    const prog = generateFlexibleProgram({
      config: cfg,
      profile: { ...BASE_PROFILE, targetTimeSec },
      workouts: [],
      todayIso: TODAY_ISO,
      now: NOW_MS,
    });
    return prog.weeks
      .flatMap((w) => w.days)
      .filter((d) => d.sessionType !== 'rest' && d.sessionType !== 'race' && !d.checkpointRole);
  });

  const easyEmpty = emptySnapshots[0].find((d) => d.sessionType === 'easy_z2');
  assert.ok(easyEmpty, 'Harus ada sesi easy_z2');
  assert.deepEqual(
    [easyEmpty.targetHrMin, easyEmpty.targetHrMax],
    getDisplayZoneBpm(2, BASE_PROFILE.maxHr, BASE_PROFILE.restingHr),
  );
  assert.equal(easyEmpty.targetPaceMinSecPerKm, null);
  assert.equal(easyEmpty.targetPaceMaxSecPerKm, null);
  assert.equal(easyEmpty.distanceKm, null);

  for (const list of emptySnapshots) {
    for (const d of list) {
      assert.equal(d.targetPaceMinSecPerKm, null);
      assert.equal(d.targetPaceMaxSecPerKm, null);
      assert.equal(d.distanceKm, null);
    }
  }
  assert.deepEqual(emptySnapshots[1], emptySnapshots[0]);
  assert.deepEqual(emptySnapshots[2], emptySnapshots[0]);
});

test('Riwayat 60 hari zona HR: Easy Z2 mengambil median pace aktual Z2 dan mengabaikan Z4 serta lari >60 hari', () => {
  // BASE_PROFILE maxHr 190 / restingHr 55 (HRR) -> display Z2 sekitar [136, 149]
  const z2Display = getDisplayZoneBpm(2, BASE_PROFILE.maxHr, BASE_PROFILE.restingHr);
  const z2MidHr = Math.round((z2Display[0] + z2Display[1]) / 2);
  const z4Display = getDisplayZoneBpm(4, BASE_PROFILE.maxHr, BASE_PROFILE.restingHr);

  const mixedWorkouts: Workout[] = [
    // Valid Z2 <= 60 hari: pace 580, 600, 620 -> median 600
    { ...makeWorkout(5, 5, 2900), avgHr: z2MidHr, avgPaceSecPerKm: 580 },
    { ...makeWorkout(15, 5, 3000), avgHr: z2MidHr, avgPaceSecPerKm: 600 },
    { ...makeWorkout(40, 5, 3100), avgHr: z2MidHr, avgPaceSecPerKm: 620 },
    // Z4 dalam 60 hari -> HARUS diabaikan untuk Easy Z2
    { ...makeWorkout(3, 5, 1500), avgHr: z4Display[0] + 2, avgPaceSecPerKm: 300, workoutType: 'tempo' },
    // Z2 terlalu lama (> 60 hari) -> HARUS diabaikan
    { ...makeWorkout(75, 5, 2000), avgHr: z2MidHr, avgPaceSecPerKm: 400 },
    { ...makeWorkout(90, 5, 2000), avgHr: z2MidHr, avgPaceSecPerKm: 400 },
  ];

  const prog = generateFlexibleProgram({
    config: {
      ...defaultConfigFromPreset('5k_target_3d'),
      mode: 'focus_block',
      weeks: 4,
    },
    profile: { ...BASE_PROFILE, targetTimeSec: 1500 }, // 5:00/km tidak boleh bocor ke Easy Z2
    workouts: mixedWorkouts,
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });

  const easyDay = prog.weeks.flatMap((w) => w.days).find((d) => d.sessionType === 'easy_z2');
  assert.ok(easyDay, 'Harus ada sesi easy_z2');
  assert.equal(easyDay.targetPaceMinSecPerKm, Math.round(600 * 0.96)); // 576
  assert.equal(easyDay.targetPaceMaxSecPerKm, Math.round(600 * 1.04)); // 624
});

test('Template & default hari aktif tidak menyimpan pace latihan hardcoded dan sesi tanpa pace mempertahankan distanceKm: null', () => {
  const sessionTypes = ['easy_z2', 'run_walk', 'quality_8020', 'tempo', 'long_run', 'recovery', 'race'] as const;
  for (const type of sessionTypes) {
    const day = makeDefaultActiveDay(2, type);
    assert.equal(day.targetPaceMinSecPerKm, null, `makeDefaultActiveDay(${type}) min pace harus null`);
    assert.equal(day.targetPaceMaxSecPerKm, null, `makeDefaultActiveDay(${type}) max pace harus null`);
    if (type !== 'race') {
      assert.equal(day.distanceKm, null, `makeDefaultActiveDay(${type}) distanceKm harus null`);
    }
  }

  for (const preset of PRESET_8020_TIERS) {
    assert.equal(preset.paceRangeLowSecPerKm, null, `${preset.id} paceRangeLowSecPerKm harus null`);
    assert.equal(preset.paceRangeHighSecPerKm, null, `${preset.id} paceRangeHighSecPerKm harus null`);
    for (const week of preset.weeks) {
      for (const day of week.days) {
        assert.equal(day.targetPaceMinSecPerKm, null, `${preset.id} W${week.weekNumber} ${day.title} min pace`);
        assert.equal(day.targetPaceMaxSecPerKm, null, `${preset.id} W${week.weekNumber} ${day.title} max pace`);
      }
    }
  }

  for (const week of BEGINNER_80_20_TEMPLATE.weeks) {
    for (const day of week.days) {
      for (const step of day.steps) {
        assert.equal(step.targetPaceMinSecPerKm, null, `BEGINNER W${week.weekNumber} ${day.title} step min pace`);
        assert.equal(step.targetPaceMaxSecPerKm, null, `BEGINNER W${week.weekNumber} ${day.title} step max pace`);
      }
    }
  }

  const prog = generateFlexibleProgram({
    config: {
      ...defaultConfigFromPreset('5k_target_3d'),
      mode: 'focus_block',
      weeks: 4,
    },
    profile: BASE_PROFILE,
    workouts: [],
    todayIso: TODAY_ISO,
    now: NOW_MS,
  });
  const sessions = customProgramToPlanSessions(prog, BASE_PROFILE.maxHr, BASE_PROFILE.restingHr);
  assert.ok(sessions.length > 0);
  for (const s of sessions) {
    assert.equal(s.pace ?? null, null);
    assert.equal(s.distanceKm, null);
  }
});

test('resolveEstimatedZonePaces: riwayat 1 zona (Z2 saja / Z4 saja) menurunkan semua Est. Pace dengan urutan logis & riwayat kosong = null', () => {
  const maxHr = 195;
  const restHr = 59;
  const z2 = getDisplayZoneBpm(2, maxHr, restHr);
  const z2Mid = Math.round((z2[0] + z2[1]) / 2);
  const z4 = getDisplayZoneBpm(4, maxHr, restHr);
  const z4Mid = Math.round((z4[0] + z4[1]) / 2);

  // Kosong -> semua null
  const emptyMap = resolveEstimatedZonePaces([], maxHr, restHr, NOW_MS, false);
  for (const key of ['recovery', 'easy', 'long', 'tempo', 'vo2', 'racePaceTraining'] as const) {
    assert.equal(emptyMap[key], null, `empty ${key} harus null`);
  }

  // Hanya Z2 (3 lari Easy median 430 dtk/km)
  const z2OnlyWorkouts: Workout[] = [
    { ...makeWorkout(4, 5, 2100), avgHr: z2Mid, avgPaceSecPerKm: 420 },
    { ...makeWorkout(10, 5, 2150), avgHr: z2Mid, avgPaceSecPerKm: 430 },
    { ...makeWorkout(18, 5, 2200), avgHr: z2Mid, avgPaceSecPerKm: 440 },
  ];
  const z2Map = resolveEstimatedZonePaces(z2OnlyWorkouts, maxHr, restHr, NOW_MS, false);
  assert.ok(z2Map.recovery && z2Map.easy && z2Map.long && z2Map.tempo && z2Map.vo2);
  assert.equal(z2Map.easy.isDirect, true);
  assert.equal(z2Map.easy.sourceLabel, 'riwayat zona 60 hari');
  assert.equal(z2Map.recovery.isDirect, false);
  assert.equal(z2Map.recovery.sourceLabel, 'est. dari riwayat Z2');
  assert.equal(z2Map.long.sourceLabel, 'est. dari riwayat Z2');
  assert.equal(z2Map.tempo.sourceLabel, 'est. dari riwayat Z2');
  assert.equal(z2Map.vo2.sourceLabel, 'est. dari riwayat Z2');
  assert.ok(z2Map.recovery.midSecPerKm >= z2Map.long.midSecPerKm);
  assert.ok(z2Map.long.midSecPerKm >= z2Map.easy.midSecPerKm);
  assert.ok(z2Map.easy.midSecPerKm > z2Map.tempo.midSecPerKm);
  assert.ok(z2Map.tempo.midSecPerKm > z2Map.vo2.midSecPerKm);

  // Hanya Z4 (3 lari interval median 320 dtk/km)
  const z4OnlyWorkouts: Workout[] = [
    { ...makeWorkout(3, 5, 1550), avgHr: z4Mid, avgPaceSecPerKm: 310, workoutType: 'interval' },
    { ...makeWorkout(12, 5, 1600), avgHr: z4Mid, avgPaceSecPerKm: 320, workoutType: 'interval' },
    { ...makeWorkout(21, 5, 1650), avgHr: z4Mid, avgPaceSecPerKm: 330, workoutType: 'interval' },
  ];
  const z4Map = resolveEstimatedZonePaces(z4OnlyWorkouts, maxHr, restHr, NOW_MS, false);
  assert.ok(z4Map.recovery && z4Map.easy && z4Map.long && z4Map.tempo && z4Map.vo2);
  assert.equal(z4Map.vo2.isDirect, true);
  assert.equal(z4Map.vo2.sourceLabel, 'riwayat zona 60 hari');
  assert.equal(z4Map.easy.sourceLabel, 'est. dari riwayat Z4');
  assert.equal(z4Map.tempo.sourceLabel, 'est. dari riwayat Z4');
  assert.ok(z4Map.recovery.midSecPerKm >= z4Map.long.midSecPerKm);
  assert.ok(z4Map.long.midSecPerKm >= z4Map.easy.midSecPerKm);
  assert.ok(z4Map.easy.midSecPerKm > z4Map.tempo.midSecPerKm);
  assert.ok(z4Map.tempo.midSecPerKm > z4Map.vo2.midSecPerKm);

  // Gabungan Z2 + Z4 -> tempo di tengah keduanya dengan label jujur
  const dualMap = resolveEstimatedZonePaces([...z2OnlyWorkouts, ...z4OnlyWorkouts], maxHr, restHr, NOW_MS, false);
  assert.ok(dualMap.easy && dualMap.tempo && dualMap.vo2);
  assert.equal(dualMap.easy.sourceLabel, 'riwayat zona 60 hari');
  assert.equal(dualMap.vo2.sourceLabel, 'riwayat zona 60 hari');
  assert.equal(dualMap.tempo.sourceLabel, 'est. dari riwayat Z2 & Z4');
  assert.ok(dualMap.easy.midSecPerKm > dualMap.tempo.midSecPerKm);
  assert.ok(dualMap.tempo.midSecPerKm > dualMap.vo2.midSecPerKm);
});

test('targetTimeSec (2700 -> 1800 -> 1500) tidak mengubah Est. Pace seluruh jenis sesi non-race saat riwayat hanya 1 zona', () => {
  const z2 = getDisplayZoneBpm(2, BASE_PROFILE.maxHr, BASE_PROFILE.restingHr);
  const z2Mid = Math.round((z2[0] + z2[1]) / 2);
  const z2History: Workout[] = [
    { ...makeWorkout(3, 5, 2500), avgHr: z2Mid, avgPaceSecPerKm: 500 },
    { ...makeWorkout(9, 5, 2550), avgHr: z2Mid, avgPaceSecPerKm: 510 },
    { ...makeWorkout(16, 5, 2600), avgHr: z2Mid, avgPaceSecPerKm: 520 },
  ];
  const cfg = { ...defaultConfigFromPreset('5k_target_3d'), mode: 'target_race' as const, weeks: 6 };
  const targets = [2700, 1800, 1500];

  const results = targets.map((targetTimeSec) => {
    const prog = generateFlexibleProgram({
      config: cfg,
      profile: { ...BASE_PROFILE, targetTimeSec },
      workouts: z2History,
      todayIso: TODAY_ISO,
      now: NOW_MS,
    });
    return prog.weeks
      .flatMap((w) => w.days)
      .filter((d) => d.sessionType !== 'rest' && d.sessionType !== 'race' && !d.checkpointRole)
      .map((d) => ({
        sessionType: d.sessionType,
        min: d.targetPaceMinSecPerKm,
        max: d.targetPaceMaxSecPerKm,
        hrMin: d.targetHrMin,
        hrMax: d.targetHrMax,
      }));
  });

  assert.ok(results[0].length > 0);
  // Semua sesi non-race harus punya Est. Pace (tidak null) karena ada riwayat Z2
  for (const row of results[0]) {
    assert.ok(row.min != null && row.max != null, `${row.sessionType} harus punya Est. Pace dari Z2`);
  }
  assert.deepEqual(results[1], results[0]);
  assert.deepEqual(results[2], results[0]);
});



