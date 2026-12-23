import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { UserProfile, Workout } from '../analytics/types.ts';
import { DAY_MS } from '../analytics/workload.ts';
import { customProgramToPlanSessions } from './customProgramStore.ts';
import { instantiatePreset8020 } from './preset8020Templates.ts';
import {
  applyProgramProgressionDecision,
  evaluateProgramProgression,
  matchWorkoutsToSchedule,
} from './programProgressionEngine.ts';
import { addDays } from './scheduleDates.ts';

const PROFILE: UserProfile = {
  id: 'default',
  age: 30,
  maxHr: 190,
  restingHr: 55,
  hrMethod: 'hrr',
  targetDistance: '5K',
  targetTimeSec: 1500,
  targetRaceDate: 0,
};

function mkWorkout(
  dateIso: string,
  overrides: Partial<Workout> = {},
): Workout {
  const [y, m, d] = dateIso.split('-').map(Number);
  return {
    date: new Date(y, m - 1, d, 6, 30, 0, 0).getTime(),
    source: 'fit',
    distanceKm: 5,
    durationSec: 2250, // 7:30/km
    avgPaceSecPerKm: 450,
    avgHr: 138,
    maxHr: 150,
    avgCadence: null,
    rpe: null,
    elevationGain: 15,
    workoutType: 'easy',
    efficiencyFactor: 0.96,
    trimp: 48,
    hrZonePct: [20, 65, 12, 3, 0],
    laps: [],
    ...overrides,
  };
}

test('matchWorkoutsToSchedule mencocokkan workout FIT/GPX/manual, menghitung rasio 80:20 aktual & mengecualikan outlier tanjakan EF', () => {
  const prog = instantiatePreset8020('beginner_80_20', '2026-11-02');
  const sessions = customProgramToPlanSessions(prog, PROFILE.maxHr);
  const week1 = sessions.filter((s) => s.weekNo === 1); // 5 sesi di 2026-11-03 .. 2026-11-08

  const workouts: Workout[] = [
    mkWorkout(week1[0].date, { source: 'fit', workoutType: 'interval', avgHr: 158, hrZonePct: [20, 45, 20, 15, 0] }),
    mkWorkout(week1[1].date, { source: 'gpx', workoutType: 'easy', efficiencyFactor: 0.90, elevationGain: 12 }),
    mkWorkout(week1[2].date, { source: 'manual', workoutType: 'easy', efficiencyFactor: 0.92, elevationGain: 15 }),
    // Outlier tanjakan curam (elevasi 200m / 5km = 40 m/km) tidak boleh merusak tren EF datar
    mkWorkout(week1[3].date, { source: 'fit', workoutType: 'long_run', efficiencyFactor: 0.65, elevationGain: 200 }),
  ];

  // 4 cocok workout + 1 manual doneMap
  const metrics = matchWorkoutsToSchedule(
    week1,
    workouts,
    { [week1[4].id]: true },
    '2026-11-09',
  );

  assert.equal(metrics.doneCount, 5);
  assert.equal(metrics.missedCount, 0);
  assert.equal(metrics.matchedByWorkoutCount, 4);
  assert.equal(metrics.matchedByManualCount, 1);
  assert.equal(metrics.adherencePct, 100);
  assert.equal(metrics.efExcludedOutliers, 1);
  assert.equal(metrics.efComparableCount, 2);
  assert.ok((metrics.efDeltaPct ?? 0) > 0);
  assert.ok(metrics.actualLowPct != null && metrics.actualHighPct != null);
  assert.equal(metrics.actualLowPct + metrics.actualHighPct, 100);
});

test('evaluateProgramProgression menerapkan urutan aturan: ACWR > 1.30 -> deload, adherence < 75 / EF turun -> consolidate, lulus -> level_up', () => {
  const prog = instantiatePreset8020('beginner_80_20', '2026-10-05');
  const sessions = customProgramToPlanSessions(prog, PROFILE.maxHr);
  const w1 = sessions.filter((s) => s.weekNo === 1);

  const todayIso = addDays(prog.startDate, 8);
  const nowDate = new Date(2026, 9, 13, 8, 0, 0);
  const nowMs = nowDate.getTime();

  // Skenario 1: adherence 100% + EF naik, tapi beban 7 hari terakhir melonjak vs kronis 21 hari -> ACWR > 1.30 -> Deload (-15%)
  const lightChronicBase: Workout[] = Array.from({ length: 8 }, (_, idx) =>
    mkWorkout('2026-09-20', {
      date: nowMs - (24 - idx * 2) * DAY_MS,
      trimp: 25,
      durationSec: 1200,
      avgHr: 124,
      efficiencyFactor: 0.9,
    }),
  );
  const matchedHighLoad = w1.map((s, idx) =>
    mkWorkout(s.date, {
      efficiencyFactor: 0.92 + idx * 0.02,
      trimp: 280,
      durationSec: 5400,
      avgHr: 174,
    }),
  );
  const evalDeload = evaluateProgramProgression({
    program: prog,
    sessions: w1,
    workouts: [...lightChronicBase, ...matchedHighLoad],
    profile: PROFILE,
    todayIso,
    nowMs,
  });
  assert.equal(evalDeload.evaluation.status, 'deload');
  assert.equal(evalDeload.evaluation.deloadVolumeCutPct, 15);

  // Skenario 2: Kepatuhan rendah (< 75%) -> Konsolidasi
  const lowComplianceWorkouts = [mkWorkout(w1[0].date, { trimp: 40 })];
  const evalConsolidate = evaluateProgramProgression({
    program: prog,
    sessions: w1,
    workouts: lowComplianceWorkouts,
    profile: PROFILE,
    todayIso,
    nowMs: new Date(2026, 9, 12, 8, 0, 0).getTime(),
    externalEfDeltaPct: 1.5,
    externalEfComparableCount: 4,
  });
  assert.equal(evalConsolidate.evaluation.adherencePct, 20);
  assert.equal(evalConsolidate.evaluation.status, 'consolidate');

  // Skenario 3: Kepatuhan >= 75%, ACWR aman (<= 1.30), EF naik -> Naik Level (bisa pilih 1 variabel)
  const levelUpNow = new Date(2026, 9, 12, 8, 0, 0).getTime();
  const baselineHistory: Workout[] = Array.from({ length: 15 }, (_, i) => ({
    ...mkWorkout('2026-09-10'),
    date: levelUpNow - (27 - Math.floor(i * 1.25)) * DAY_MS,
    durationSec: 2250,
    avgHr: 138,
    efficiencyFactor: 0.9,
  }));
  const goodWeekWorkouts = w1.map((s, idx) =>
    mkWorkout(s.date, {
      durationSec: 2250,
      avgHr: 138,
      efficiencyFactor: 0.92 + idx * 0.02,
    }),
  );
  const evalLevelUp = evaluateProgramProgression({
    program: prog,
    sessions: w1,
    workouts: [...baselineHistory, ...goodWeekWorkouts],
    profile: PROFILE,
    todayIso,
    nowMs: levelUpNow,
  });
  assert.equal(evalLevelUp.evaluation.adherencePct, 100);
  assert.equal(evalLevelUp.evaluation.status, 'level_up');
  assert.equal(evalLevelUp.evaluation.canPromoteTier, true);
  assert.equal(evalLevelUp.evaluation.nextTier, 'intermediate');
});

test('applyProgramProgressionDecision: Terima/Tolak, Deload -15%, & Naik Level hanya ubah 1 variabel', () => {
  const prog = instantiatePreset8020('beginner_80_20', '2026-10-05');
  const origDay = prog.weeks[0].days.find((d) => d.dayOfWeek === 6)!; // Long run 4.2 km
  assert.equal(origDay.targetPaceMinSecPerKm, null);
  assert.equal(origDay.targetPaceMaxSecPerKm, null);

  const progWithPace = {
    ...prog,
    weeks: prog.weeks.map((w, wi) =>
      wi !== 0
        ? w
        : {
            ...w,
            days: w.days.map((d) =>
              d.dayOfWeek === 6
                ? { ...d, targetPaceMinSecPerKm: 560, targetPaceMaxSecPerKm: 620 }
                : d,
            ),
          },
    ),
  };
  const origPaceDay = progWithPace.weeks[0].days.find((d) => d.dayOfWeek === 6)!;

  const baseEval = {
    status: 'level_up' as const,
    label: 'Naik Level',
    isCycleFinished: true,
    adherencePct: 92,
    acwrRatio: 1.05,
    efDeltaPct: 3.2,
    efComparableCount: 6,
    actualLowPct: 82,
    actualHighPct: 18,
    inEasyRange: true,
    canPromoteTier: true,
    nextTier: 'intermediate' as const,
    nextTierLabel: 'Menengah 80:20',
    recommendedVolumePct: 9,
    recommendedPaceDeltaSec: -8,
    deloadVolumeCutPct: 15,
    reasons: [],
    recommendation: 'Siap naik level',
  };

  // Tolak -> nextProgram null
  const rejected = applyProgramProgressionDecision(prog, baseEval, {
    action: 'reject',
    nextStartDate: '2026-11-16',
  });
  assert.equal(rejected.decision, 'rejected');
  assert.equal(rejected.nextProgram, null);

  // Terima Naik Level (Volume +9% saja, pace tidak berubah)
  const upVol = applyProgramProgressionDecision(progWithPace, baseEval, {
    action: 'accept',
    levelUpMode: 'volume',
    nextStartDate: '2026-11-16',
  });
  const volDay = upVol.nextProgram!.weeks[0].days.find((d) => d.dayOfWeek === 6)!;
  assert.equal(upVol.completedSource.status, 'completed');
  assert.equal(upVol.nextProgram!.generationLevel, 2);
  assert.ok((volDay.distanceKm ?? 0) > (origPaceDay.distanceKm ?? 0));
  assert.equal(volDay.targetPaceMinSecPerKm, origPaceDay.targetPaceMinSecPerKm);

  // Terima Naik Level (Pace -8 dtk/km saja, volume tidak berubah)
  const upPace = applyProgramProgressionDecision(progWithPace, baseEval, {
    action: 'accept',
    levelUpMode: 'pace',
    nextStartDate: '2026-11-16',
  });
  const paceDay = upPace.nextProgram!.weeks[0].days.find((d) => d.dayOfWeek === 6)!;
  assert.equal(paceDay.distanceKm, origPaceDay.distanceKm);
  assert.equal(paceDay.targetPaceMinSecPerKm, 552);
  assert.equal(paceDay.targetPaceMaxSecPerKm, 612);

  // Terima Naik Tier (Beginner -> Intermediate)
  const upTier = applyProgramProgressionDecision(prog, baseEval, {
    action: 'accept',
    levelUpMode: 'tier_up',
    nextStartDate: '2026-11-16',
  });
  assert.equal(upTier.nextProgram!.level, 'intermediate');
  assert.deepEqual(upTier.nextProgram!.restDays, [1, 4]);

  // Terima Deload (-15% volume)
  const deloaded = applyProgramProgressionDecision(
    prog,
    { ...baseEval, status: 'deload', canPromoteTier: false },
    { action: 'accept', nextStartDate: '2026-11-16' },
  );
  const delDay = deloaded.nextProgram!.weeks[0].days.find((d) => d.dayOfWeek === 6)!;
  assert.equal(deloaded.nextProgram!.weeks[0].isDeload, true);
  assert.ok((delDay.distanceKm ?? 0) < (origDay.distanceKm ?? 0));
});
