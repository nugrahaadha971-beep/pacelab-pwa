import test from 'node:test';
import assert from 'node:assert/strict';
import type { UserProfile, Workout } from './types.ts';
import type { PlanSession } from '../plans/schedule.ts';
import {
  compareWithPrevious,
  detectPatternFromPlanSession,
  detectPatternFromText,
  extractEasyStridesBreakdown,
  extractIntervalBreakdown,
  extractLongRunBreakdown,
  extractRaceTestBreakdown,
  extractTempoBreakdown,
  findPreviousSamePatternWorkout,
  getDynamicPatternHrRange,
  matchPlanForWorkout,
  resolveSessionPattern,
} from './sessionPatterns.ts';
import { analyzeWorkoutPeriod, analyzeWorkoutSession } from './sessionAnalysis.ts';
import { DAY_MS } from './workload.ts';

const NOW = Date.UTC(2026, 11, 15, 6, 0, 0);

// Profil HRR 195/59 (seperti cadangan nyata)
const HRR_PROFILE: UserProfile = {
  id: 'default',
  age: 30,
  restingHr: 59,
  maxHr: 195,
  hrMethod: 'hrr',
  targetDistance: '5K',
  targetRaceDate: Date.UTC(2027, 1, 14),
  targetTimeSec: 1800, // 6:00 /km
};

let seq = 0;
function makeWorkout(overrides: Partial<Workout> = {}): Workout {
  return {
    id: ++seq,
    date: NOW - DAY_MS,
    source: 'fit',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 2100,
    avgPaceSecPerKm: 420,
    avgHr: 147,
    maxHr: 153,
    avgCadence: 168,
    elevationGain: 12,
    rpe: 4,
    laps: [
      { km: 1, paceSec: 424, avgHr: 144, avgCadence: 168 },
      { km: 2, paceSec: 420, avgHr: 146, avgCadence: 169 },
      { km: 3, paceSec: 418, avgHr: 147, avgCadence: 168 },
      { km: 4, paceSec: 420, avgHr: 148, avgCadence: 167 },
      { km: 5, paceSec: 418, avgHr: 149, avgCadence: 168 },
    ],
    ...overrides,
  };
}

function makePlan(overrides: Partial<PlanSession> = {}): PlanSession {
  return {
    id: 'plan-1',
    weekNo: 1,
    phase: 'base',
    kind: 'recovery',
    name: 'Easy Run Z2',
    steps: ['30 menit Easy Z2'],
    date: new Date(NOW - DAY_MS).toISOString().slice(0, 10),
    baseDate: new Date(NOW - DAY_MS).toISOString().slice(0, 10),
    distanceKm: 5,
    durationMin: 35,
    zone: 'easy',
    hr: [141, 154],
    ...overrides,
  };
}

test('matchPlanForWorkout memprioritaskan linkedScheduleId sebelum fallback tanggal+kind', () => {
  const dateIso = new Date(NOW - DAY_MS).toISOString().slice(0, 10);
  const sameDayEasy = makePlan({ id: 'same-day-easy', date: dateIso, kind: 'recovery', name: 'Easy Z2' });
  const linkedOtherDayStrides = makePlan({
    id: 'w2-strides',
    date: new Date(NOW - 3 * DAY_MS).toISOString().slice(0, 10),
    kind: 'recovery',
    name: 'Easy + 4 Strides',
  });

  const workout = makeWorkout({ linkedScheduleId: 'w2-strides' });
  const matched = matchPlanForWorkout(workout, [sameDayEasy, linkedOtherDayStrides]);
  assert.equal(matched?.id, 'w2-strides');

  // Edit override linkedScheduleId mengalahkan workout.linkedScheduleId
  const overridden = matchPlanForWorkout(workout, [sameDayEasy, linkedOtherDayStrides], {
    linkedScheduleId: 'same-day-easy',
  });
  assert.equal(overridden?.id, 'same-day-easy');

  // Tanpa linkedScheduleId, fallback ke tanggal yang sama + kind cocok, lalu ±1 hari
  const unlinked = makeWorkout({ linkedScheduleId: null, workoutType: 'tempo' });
  const nextDayTempo = makePlan({
    id: 'next-day-tempo',
    date: new Date(NOW).toISOString().slice(0, 10),
    kind: 'speed',
    name: 'Tempo 20m',
  });
  assert.equal(matchPlanForWorkout(unlinked, [nextDayTempo])?.id, 'next-day-tempo');
});

test('deteksi pola kata kunci dan prioritas resolveSessionPattern bekerja deterministik', () => {
  assert.equal(detectPatternFromText('Easy Z2 + 4 Strides 100m', 'recovery'), 'easy_strides');
  assert.equal(detectPatternFromText('Billat 30-30 VO2max', 'speed'), 'interval');
  assert.equal(detectPatternFromText('Fartlek 8x1 menit cepat', 'speed'), 'interval');
  assert.equal(detectPatternFromText('Threshold Cruise 25m', 'speed'), 'tempo');
  assert.equal(detectPatternFromText('Tes Efisiensi 30 Menit Run-Walk Z2', 'recovery'), 'easy');
  assert.equal(detectPatternFromText('Shakeout Recovery Jog', 'recovery'), 'recovery');
  assert.equal(detectPatternFromText('Long Run 14 km', 'long'), 'long_run');
  assert.equal(detectPatternFromText('Tes 5K Time Trial', 'speed'), 'race_test');

  const repeatPlan = makePlan({
    id: 'rep-plan',
    kind: 'speed',
    name: 'Kecepatan Track',
    zone: 'interval',
    structuredSteps: [
      { id: 'w', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 600, targetType: 'hr_zone', hrZone: 2 },
      {
        id: 'r',
        type: 'repeat',
        count: 6,
        steps: [
          { id: 'run', type: 'step', kind: 'run', durationType: 'distance', durationValue: 400, targetType: 'hr_zone', hrZone: 4 },
          { id: 'rec', type: 'step', kind: 'recover', durationType: 'time', durationValue: 90, targetType: 'hr_zone', hrZone: 1 },
        ],
      },
    ],
  });
  assert.equal(detectPatternFromPlanSession(repeatPlan), 'interval');

  const workout = makeWorkout({ workoutType: 'easy', sessionPatternOverride: 'tempo' });
  assert.equal(resolveSessionPattern(workout, repeatPlan), 'tempo');
  assert.equal(resolveSessionPattern(workout, repeatPlan, { sessionPatternOverride: 'recovery' }), 'recovery');
  assert.equal(resolveSessionPattern(makeWorkout({ workoutType: 'long_run' }), null), 'long_run');
});

test('zona HR dinamis memakai HRR profil (195/59) tanpa hardcode', () => {
  // HRR = 195 - 59 = 136.
  // Z1 50-60% HRR = 127-141; Z2 60-70% HRR = 141-154; Z3 70-80% HRR = 154-168; Z4 80-90% HRR = 168-181
  assert.deepEqual(getDynamicPatternHrRange(1, HRR_PROFILE, 195), [127, 141]);
  assert.deepEqual(getDynamicPatternHrRange(2, HRR_PROFILE, 195), [141, 154]);
  assert.deepEqual(getDynamicPatternHrRange(3, HRR_PROFILE, 195), [154, 168]);
  assert.deepEqual(getDynamicPatternHrRange(4, HRR_PROFILE, 195), [168, 181]);
});

test('easy_strides: tidak memicu peringatan "HR sempat melonjak" dan mengevaluasi 2 fase dengan aman', () => {
  const plan = makePlan({ id: 'es-1', kind: 'recovery', name: 'Easy Z2 + 4 Strides' });
  const withLaps = makeWorkout({
    linkedScheduleId: 'es-1',
    avgHr: 152,
    maxHr: 176, // lonjakan normal dari blok strides
    maxCadence: 196,
    laps: [
      { km: 1, paceSec: 430, avgHr: 145, avgCadence: 168 },
      { km: 2, paceSec: 428, avgHr: 147, avgCadence: 169 },
      { km: 3, paceSec: 425, avgHr: 149, avgCadence: 170 },
      { km: 4, paceSec: 380, avgHr: 160, avgCadence: 178 },
    ],
    intervalLaps: [
      { lap: 1, stepType: 'warmup', durationSec: 1500, distanceKm: 3.5, paceSec: 429, avgHr: 147, maxHr: 153, avgCadence: 169 },
      { lap: 2, stepType: 'run', durationSec: 20, distanceKm: 0.1, paceSec: 200, avgHr: 168, maxHr: 174, avgCadence: 192, avgStepLengthM: 1.56 },
      { lap: 3, stepType: 'recover', durationSec: 60, distanceKm: 0.08, paceSec: 750, avgHr: 144, maxHr: 160 },
      { lap: 4, stepType: 'run', durationSec: 20, distanceKm: 0.1, paceSec: 198, avgHr: 170, maxHr: 176, avgCadence: 196, avgStepLengthM: 1.58 },
    ],
  });

  const bd = extractEasyStridesBreakdown(withLaps, plan);
  assert.equal(bd.hasStructuredLaps, true);
  assert.equal(bd.easyPhase?.avgHr, 147);
  assert.equal(bd.stridesPhase?.repsHit, 2);
  assert.equal(bd.stridesPhase?.repsPlanned, 4);
  assert.equal(bd.stridesPhase?.peakCadence, 196);

  const res = analyzeWorkoutSession(withLaps, {
    profile: HRR_PROFILE,
    curriculum: 'progressive5k',
    plannedSessions: [plan],
  });
  assert.equal(res.pattern, 'easy_strides');
  assert.equal(res.status, 'optimal');
  assert.equal(res.intervalFitNote, null);
  const combinedText = [res.summary, ...res.checks.map((c) => `${c.title} ${c.detail}`)].join(' ');
  assert.doesNotMatch(combinedText, /HR sempat melonjak/i);

  // Fallback non-blocking saat intervalLaps kosong
  const withoutLaps = makeWorkout({
    linkedScheduleId: 'es-1',
    avgHr: 149,
    maxHr: 175,
    intervalLaps: undefined,
  });
  const resNoLaps = analyzeWorkoutSession(withoutLaps, {
    profile: HRR_PROFILE,
    curriculum: 'progressive5k',
    plannedSessions: [plan],
  });
  assert.equal(resNoLaps.pattern, 'easy_strides');
  assert.equal(resNoLaps.status, 'optimal');
  assert.match(resNoLaps.intervalFitNote ?? '', /Data interval lap FIT belum tersedia/i);
  assert.doesNotMatch([resNoLaps.summary, ...resNoLaps.checks.map((c) => c.title)].join(' '), /HR sempat melonjak/i);
});

test('interval: meredam drift & split keseluruhan serta menghitung fade dan pemulihan HR', () => {
  const plan = makePlan({ id: 'int-1', kind: 'speed', name: 'VO2max 4×800m', zone: 'interval' });
  const w = makeWorkout({
    workoutType: 'interval',
    linkedScheduleId: 'int-1',
    avgHr: 160,
    maxHr: 184,
    intervalLaps: [
      { lap: 1, stepType: 'warmup', durationSec: 600, distanceKm: 1.4, paceSec: 428, avgHr: 142 },
      { lap: 2, stepType: 'run', durationSec: 180, distanceKm: 0.8, paceSec: 225, avgHr: 173, maxHr: 181, avgCadence: 186 },
      { lap: 3, stepType: 'recover', durationSec: 90, distanceKm: 0.15, paceSec: 600, avgHr: 151 },
      { lap: 4, stepType: 'run', durationSec: 188, distanceKm: 0.8, paceSec: 235, avgHr: 176, maxHr: 184, avgCadence: 184 },
      { lap: 5, stepType: 'recover', durationSec: 90, distanceKm: 0.15, paceSec: 600, avgHr: 156 },
    ],
  });

  const bd = extractIntervalBreakdown(w, plan);
  assert.equal(bd.hasStructuredLaps, true);
  assert.equal(bd.repsHit, 2);
  assert.equal(bd.repsPlanned, 4);
  assert.equal(bd.workAvgPaceSec, 230);
  assert.equal(bd.fadePct, 4.4);
  assert.equal(bd.spreadPct, 4.4);
  assert.equal(bd.avgHrRecoveryBpm, 29); // ((181-151)+(184-156))/2 = (30+28)/2 = 29

  const res = analyzeWorkoutSession(w, {
    profile: HRR_PROFILE,
    curriculum: 'progressive5k',
    plannedSessions: [plan],
  });
  assert.equal(res.pattern, 'interval');
  assert.equal(res.checks.some((c) => c.key === 'drift'), false);
  const pacingCheck = res.checks.find((c) => c.key === 'pacing');
  assert.match(pacingCheck?.title ?? '', /pace kerja/i);

  // Fallback tanpa intervalLaps
  const missingLaps = analyzeWorkoutSession(
    makeWorkout({ workoutType: 'interval', linkedScheduleId: 'int-1', avgHr: 162, maxHr: 180, intervalLaps: [] }),
    { profile: HRR_PROFILE, curriculum: 'progressive5k', plannedSessions: [plan] },
  );
  assert.match(missingLaps.intervalFitNote ?? '', /Data interval lap FIT belum tersedia/i);
  assert.equal(missingLaps.checks.some((c) => c.key === 'drift'), false);
});

test('interval: fadePct bertanda negatif pada negative fade dan tetap menyimpan spreadPct', () => {
  const plan = makePlan({ id: 'int-neg', kind: 'speed', name: 'Interval 3×800m', zone: 'interval' });
  const negFade = makeWorkout({
    workoutType: 'interval',
    linkedScheduleId: 'int-neg',
    avgHr: 165,
    maxHr: 185,
    intervalLaps: [
      { lap: 1, stepType: 'run', durationSec: 320, distanceKm: 0.8, paceSec: 400, avgHr: 168, maxHr: 176 },
      { lap: 2, stepType: 'recover', durationSec: 90, distanceKm: 0.15, paceSec: 600, avgHr: 145 },
      { lap: 3, stepType: 'run', durationSec: 304, distanceKm: 0.8, paceSec: 380, avgHr: 172, maxHr: 180 },
      { lap: 4, stepType: 'recover', durationSec: 90, distanceKm: 0.15, paceSec: 600, avgHr: 150 },
      { lap: 5, stepType: 'run', durationSec: 288, distanceKm: 0.8, paceSec: 360, avgHr: 176, maxHr: 185 },
    ],
  });
  const bd = extractIntervalBreakdown(negFade, plan);
  // 3 rep ganjil: bandingkan rep 1 (400) vs rep 3 (360) -> (360 - 400) / 400 = -10.0%
  assert.equal(bd.fadePct, -10);
  // spreadPct = (400 - 360) / 360 = +11.1%
  assert.equal(bd.spreadPct, 11.1);

  const res = analyzeWorkoutSession(negFade, {
    profile: HRR_PROFILE,
    curriculum: 'progressive5k',
    plannedSessions: [plan],
  });
  const pacingCheck = res.checks.find((c) => c.key === 'pacing');
  assert.match(pacingCheck?.detail ?? '', /Negative fade 10,0%/i);
  assert.doesNotMatch(res.summary, /melambat -/i);
});

test('recovery, tempo, long_run, dan race_test mengevaluasi metrik spesifik pola masing-masing', () => {
  // Recovery Z1 (127-141 bpm pada HRR 195/59)
  const rec = analyzeWorkoutSession(
    makeWorkout({
      workoutType: 'easy',
      sessionPatternOverride: 'recovery',
      avgHr: 134,
      maxHr: 140,
    }),
    { profile: HRR_PROFILE, curriculum: 'progressive5k' },
  );
  assert.equal(rec.pattern, 'recovery');
  assert.deepEqual(rec.targetHrRange, [127, 141]);
  assert.equal(rec.status, 'optimal');
  assert.equal(rec.checks.some((c) => c.key === 'drift'), false);

  // Tempo dengan warmup/cooldown terpisah
  const tempoWorkout = makeWorkout({
    workoutType: 'tempo',
    avgHr: 158,
    maxHr: 169,
    hrZonePct: [5, 15, 55, 22, 3],
    intervalLaps: [
      { lap: 1, stepType: 'warmup', durationSec: 600, distanceKm: 1.4, paceSec: 428, avgHr: 138 },
      { lap: 2, stepType: 'run', durationSec: 600, distanceKm: 1.85, paceSec: 324, avgHr: 159 },
      { lap: 3, stepType: 'run', durationSec: 600, distanceKm: 1.88, paceSec: 319, avgHr: 164 },
      { lap: 4, stepType: 'cooldown', durationSec: 300, distanceKm: 0.7, paceSec: 430, avgHr: 145 },
    ],
  });
  const tempoBd = extractTempoBreakdown(tempoWorkout);
  assert.equal(tempoBd.hasCoreSeparation, true);
  assert.equal(tempoBd.coreStrategyLabel, 'Negative Split');
  assert.equal(tempoBd.timeInZ3Z4Pct, 77);

  // Long run breakdown: 25% akhir HR & drop kadens
  const lr = makeWorkout({
    workoutType: 'long_run',
    laps: [
      { km: 1, paceSec: 420, avgHr: 142, avgCadence: 172 },
      { km: 2, paceSec: 420, avgHr: 145, avgCadence: 171 },
      { km: 3, paceSec: 422, avgHr: 148, avgCadence: 170 },
      { km: 4, paceSec: 424, avgHr: 152, avgCadence: 166 },
    ],
  });
  const lrBd = extractLongRunBreakdown(lr);
  assert.equal(lrBd.finalQuarterAvgHr, 152);
  assert.equal(lrBd.cadenceDropSpm, 6);

  // Race / Test: membandingkan pace target & VDOT serta tidak memakai baseline EF Easy
  const racePlan = makePlan({ id: 'race-1', kind: 'race', name: 'Tes 5K Target', test: '5k', zone: 'race' });
  const raceWorkout = makeWorkout({
    workoutType: 'race',
    linkedScheduleId: 'race-1',
    distanceKm: 5,
    durationSec: 1750, // 5:50 /km = 350 s/km vs target 360 s/km (-10 s/km)
    avgPaceSecPerKm: 350,
    avgHr: 178,
    maxHr: 188,
    laps: [
      { km: 1, paceSec: 355, avgHr: 170, avgCadence: 178 },
      { km: 2, paceSec: 352, avgHr: 175, avgCadence: 179 },
      { km: 3, paceSec: 352, avgHr: 179, avgCadence: 178 },
      { km: 4, paceSec: 350, avgHr: 182, avgCadence: 177 },
      { km: 5, paceSec: 341, avgHr: 185, avgCadence: 180 },
    ],
  });
  const raceBd = extractRaceTestBreakdown(raceWorkout, 360);
  assert.equal(raceBd.paceDeltaSecPerKm, -10);
  assert.equal(raceBd.cadenceStableLate, true);
  assert.ok((raceBd.estimatedVdot ?? 0) > 25);

  const raceRes = analyzeWorkoutSession(raceWorkout, {
    profile: HRR_PROFILE,
    curriculum: 'progressive5k',
    plannedSessions: [racePlan],
    baselineEf: 1.25,
    targetRacePaceSecPerKm: 360,
  });
  assert.equal(raceRes.pattern, 'race_test');
  assert.equal(raceRes.metrics.efDiffPct, null);
  assert.equal(raceRes.checks.some((c) => c.key === 'schedule_ef' && /Baseline Easy/i.test(c.title)), false);
});

test('compareWithPrevious membandingkan hanya terhadap sesi sebelumnya dengan pola yang sama', () => {
  const prevEasy = makeWorkout({ id: 1, date: NOW - 7 * DAY_MS, workoutType: 'easy', avgHr: 150, efficiencyFactor: 1.05 });
  const middleTempo = makeWorkout({ id: 2, date: NOW - 4 * DAY_MS, workoutType: 'tempo', avgHr: 165, efficiencyFactor: 1.2 });
  const prevStrides = makeWorkout({
    id: 3,
    date: NOW - 3 * DAY_MS,
    workoutType: 'easy',
    sessionPatternOverride: 'easy_strides',
    avgHr: 149,
    maxCadence: 186,
  });
  const curStrides = makeWorkout({
    id: 4,
    date: NOW - DAY_MS,
    workoutType: 'easy',
    sessionPatternOverride: 'easy_strides',
    avgHr: 146,
    maxCadence: 194,
  });

  const all = [prevEasy, middleTempo, prevStrides, curStrides];
  const matchedPrev = findPreviousSamePatternWorkout(curStrides, 'easy_strides', all);
  assert.equal(matchedPrev?.id, 3);

  const cmp = compareWithPrevious(curStrides, matchedPrev, 'easy_strides');
  assert.equal(cmp.hasPrevious, true);
  assert.match(cmp.headline, /vs Easy\+Strides/i);
  assert.match(cmp.headline, /Peak kadens \+8 spm/);

  const firstCmp = compareWithPrevious(curStrides, null, 'easy_strides');
  assert.equal(firstCmp.hasPrevious, false);
  assert.equal(firstCmp.headline, 'Sesi Easy+Strides pertama');

  const period = analyzeWorkoutPeriod(all, NOW, 28, { profile: HRR_PROFILE, curriculum: 'progressive5k' });
  assert.equal(period.items[0].comparison.hasPrevious, true); // curStrides vs prevStrides
});

test('regresi Sel 15 Des (Interval 2.97 km): ubah workoutType ke interval mengalahkan Easy+Strides di hari yang sama maupun linkedScheduleId lama', () => {
  const dateIso = '2026-12-15';
  const sessionTs = Date.UTC(2026, 11, 15, 6, 30, 0);
  const tuesdayStridesPlan = makePlan({
    id: 'sel-15-strides',
    date: dateIso,
    baseDate: dateIso,
    kind: 'recovery',
    name: 'Easy Z2 + 4 Strides',
    steps: ['30m Easy Z2', '4x15s Strides'],
    hr: [141, 154],
  });

  // Kasus 1: sudah disimpan sebagai interval tanpa sessionPatternOverride (linkedScheduleId null maupun tertaut lama)
  const intervalNoOverride = makeWorkout({
    id: 15,
    date: sessionTs,
    workoutType: 'interval',
    distanceKm: 2.97,
    durationSec: 1120,
    avgHr: 162,
    maxHr: 184,
    linkedScheduleId: null,
  });
  assert.equal(resolveSessionPattern(intervalNoOverride, tuesdayStridesPlan), 'interval');
  assert.equal(matchPlanForWorkout(intervalNoOverride, [tuesdayStridesPlan]), null);

  const prevStrides = makeWorkout({
    id: 11,
    date: Date.UTC(2026, 11, 11, 6, 0, 0),
    workoutType: 'easy',
    sessionPatternOverride: 'easy_strides',
    maxCadence: 192,
  });

  const analysis = analyzeWorkoutSession(intervalNoOverride, {
    profile: HRR_PROFILE,
    curriculum: 'progressive5k',
    plannedSessions: [tuesdayStridesPlan],
    previousWorkouts: [prevStrides, intervalNoOverride],
  });
  assert.equal(analysis.pattern, 'interval');
  assert.equal(analysis.patternChipLabel, 'Interval');
  assert.deepEqual(analysis.targetHrRange, [168, 181]);
  assert.equal(analysis.comparison.headline, 'Sesi Interval pertama');

  // Kasus 2: workoutType diubah lewat edit dari 'easy' -> 'interval' saat masih ada linkedScheduleId lama
  const easyLinked = makeWorkout({
    id: 16,
    date: sessionTs,
    workoutType: 'easy',
    linkedScheduleId: 'sel-15-strides',
  });
  assert.equal(
    resolveSessionPattern(easyLinked, tuesdayStridesPlan, { workoutType: 'interval' }),
    'interval',
  );
  // Prioritas #1 tetap sessionPatternOverride manual jika diberikan
  assert.equal(
    resolveSessionPattern(easyLinked, tuesdayStridesPlan, {
      workoutType: 'interval',
      sessionPatternOverride: 'tempo',
    }),
    'tempo',
  );
});

test('extractIntervalBreakdown: avgHrRecoveryBpm bertanda menyertakan pasangan wHr <= rHr dan rasio valid', () => {
  const intervalW = makeWorkout({
    id: 21,
    workoutType: 'interval',
    intervalLaps: [
      { lap: 1, stepType: 'run', durationSec: 120, distanceKm: 0.4, paceSec: 300, avgHr: 165, maxHr: 170 },
      { lap: 2, stepType: 'recover', durationSec: 60, distanceKm: 0.1, paceSec: 600, avgHr: 150 }, // +20
      { lap: 3, stepType: 'run', durationSec: 120, distanceKm: 0.4, paceSec: 300, avgHr: 168, maxHr: 170 },
      { lap: 4, stepType: 'recover', durationSec: 60, distanceKm: 0.1, paceSec: 600, avgHr: 176 }, // -6 (HR naik)
    ],
  });
  const bd = extractIntervalBreakdown(intervalW);
  assert.equal(bd.hrRecoveryPairsUsed, 2);
  assert.equal(bd.hrRecoveryPairsTotal, 2);
  assert.equal(bd.avgHrRecoveryBpm, 7); // (20 + (-6)) / 2 = 7
  assert.equal(bd.avgHrRecoveryRateBpmPerMin, 7);
});

test('compareWithPrevious: long_run drift memakai guard durationSec/walkShare dan label beda workoutType jelas', () => {
  const shortPrev = makeWorkout({
    id: 22,
    date: Date.UTC(2026, 11, 10),
    workoutType: 'long_run',
    durationSec: 600, // < 1200 -> drift null
    laps: [
      { km: 1, paceSec: 480, avgHr: 140 },
      { km: 2, paceSec: 480, avgHr: 165 },
    ],
  });
  const shortCur = makeWorkout({
    id: 23,
    date: Date.UTC(2026, 11, 17),
    workoutType: 'long_run',
    durationSec: 600,
    laps: [
      { km: 1, paceSec: 480, avgHr: 140 },
      { km: 2, paceSec: 480, avgHr: 175 },
    ],
  });
  const cmpLong = compareWithPrevious(shortCur, shortPrev, 'long_run');
  assert.equal(cmpLong.deltas.some((d) => d.label === 'Drift'), false);

  const prevEasy = makeWorkout({
    id: 24,
    date: Date.UTC(2026, 11, 11),
    workoutType: 'easy',
    sessionPatternOverride: 'easy_strides',
  });
  const curTempo = makeWorkout({
    id: 25,
    date: Date.UTC(2026, 11, 18),
    workoutType: 'tempo',
    sessionPatternOverride: 'easy_strides',
  });
  const cmpCross = compareWithPrevious(curTempo, prevEasy, 'easy_strides');
  assert.ok(cmpCross.headline.includes('(easy)'), `headline=${cmpCross.headline}`);
});

