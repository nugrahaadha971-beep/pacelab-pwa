import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Workout } from '../analytics/types.ts';
import type { CustomProgram } from '../plans/customProgramTypes.ts';
import type { PlanSession } from '../plans/scheduleTemplates.ts';
import { addDays } from '../plans/scheduleDates.ts';
import {
  buildProgramReport,
  formatProgramReportText,
  generateNextProgramDraft,
} from './programReport.ts';

function toTs(iso: string): number {
  return Date.parse(`${iso}T06:00:00Z`);
}

function makeWorkout(
  id: number,
  iso: string,
  overrides: Partial<Workout> = {},
): Workout {
  const distanceKm = overrides.distanceKm ?? 5;
  const durationSec = overrides.durationSec ?? 2400;
  return {
    id,
    date: toTs(iso),
    source: 'fit',
    workoutType: 'easy',
    distanceKm,
    durationSec,
    avgPaceSecPerKm: Math.round(durationSec / distanceKm),
    avgHr: 145,
    maxHr: 165,
    avgCadence: 168,
    elevationGain: 20,
    rpe: 4,
    laps: [],
    ...overrides,
  };
}

function makeSampleProgram(): CustomProgram {
  const startDate = '2026-11-03'; // Selasa
  const runOffsets: number[] = [];
  for (let w = 0; w < 6; w++) {
    runOffsets.push(w * 7 + 0, w * 7 + 2, w * 7 + 4); // Sel, Kam, Sab -> 18 sesi
  }
  const sessions: PlanSession[] = runOffsets.map((off, idx) => {
    const date = addDays(startDate, off);
    const weekNo = Math.floor(idx / 3) + 1;
    const isRace = idx === runOffsets.length - 1;
    const isTt = idx === 10; // W4 Kam
    const isQuality = idx % 3 === 1 && !isTt && !isRace;
    return {
      id: `s-${idx + 1}`,
      weekNo,
      phase: isRace ? 'race' : weekNo >= 6 ? 'taper' : 'build',
      kind: isRace ? 'race' : isQuality || isTt ? 'speed' : idx % 3 === 2 ? 'long' : 'recovery',
      name: isRace
        ? 'Lomba 5K Sub-40'
        : isTt
          ? 'TT 3K Checkpoint'
          : isQuality
            ? 'Norwegian 4×4'
            : 'Easy Z2',
      steps: ['Sesi terencana'],
      date,
      baseDate: date,
      distanceKm: isRace ? 5 : isTt ? 3 : 5.5,
      durationMin: isRace ? 40 : 42,
      zone: isRace ? 'race' : isQuality ? 'interval' : 'easy',
      hr: [140, 152],
      ...(isTt ? { checkpointRole: 'checkpoint_tt', checkpointContinuous: true } : {}),
    };
  });

  const endDate = sessions[sessions.length - 1].date;
  return {
    id: 'prog-5k-test',
    name: '5K Sub-40 Norwegian',
    level: 'intermediate',
    goalType: '5k',
    totalWeeks: 6,
    restDays: [0, 1, 3, 5], // Lari: Sel(2), Kam(4), Sab(6)
    weeks: [],
    startDate,
    endDate,
    targetTimeSec: 2400,
    targetRaceDate: toTs(endDate),
    importedSessions: sessions,
    importedCheckpoints: [
      {
        id: 'cp-tt-3k',
        sessionId: 's-11',
        role: 'checkpoint_tt',
        continuous: true,
        distanceKm: 3,
        targetPaceSecPerKm: 480,
        workoutId: null,
        actualTimeSec: null,
        predictedTargetSec: null,
      },
    ],
    status: 'active',
    generationLevel: 1,
  };
}

describe('programReport', () => {
  it('menghitung adherence, kualitas, aerobik awal vs akhir, checkpoint→Riegel→race, dan cabang level_up', () => {
    const program = makeSampleProgram();
    const sessions = program.importedSessions!;

    const runs: Workout[] = sessions.map((s, idx) => {
      const weekNo = s.weekNo;
      const isRace = s.kind === 'race';
      const isTt = s.checkpointRole === 'checkpoint_tt';
      const isQuality = s.kind === 'speed' && !isTt;

      if (isRace) {
        return makeWorkout(100 + idx, s.date, {
          workoutType: 'race',
          distanceKm: 5,
          durationSec: 2340, // 39:00 -> tercapai!
          avgHr: 174,
          rpe: 9,
        });
      }
      if (isTt) {
        return makeWorkout(100 + idx, s.date, {
          workoutType: 'tempo',
          distanceKm: 3,
          durationSec: 1380, // 23:00
          avgHr: 170,
          rpe: 8,
        });
      }
      if (isQuality) {
        return makeWorkout(100 + idx, s.date, {
          workoutType: 'interval',
          distanceKm: 6,
          durationSec: 2800 - idx * 10,
          avgHr: 166,
          rpe: 8,
        });
      }
      // Easy / Long: paruh awal EF lebih rendah & walkShare tinggi, paruh akhir membaik
      const isEarly = weekNo <= 2;
      return makeWorkout(100 + idx, s.date, {
        workoutType: s.kind === 'long' ? 'long_run' : 'easy',
        distanceKm: 5.5,
        durationSec: isEarly ? 3100 : 2800,
        avgHr: isEarly ? 148 : 142,
        runSec: isEarly ? 2300 : 2660,
        walkSec: isEarly ? 800 : 140,
      });
    });

    const report = buildProgramReport(program, runs, { todayIso: '2026-12-20' });
    assert.equal(report.isCompleted, true);
    assert.equal(report.targetStatus, 'tercapai');
    assert.equal(report.adherence.plannedSessions, 18);
    assert.equal(report.adherence.completedSessions, 18);
    assert.equal(report.adherence.adherencePct, 100);
    assert.ok(report.qualitySessions.length >= 4);

    // Aerobik membaik (EF naik, HR turun, walkShare turun)
    assert.ok(report.aerobicComparison.early.avgEf != null);
    assert.ok(report.aerobicComparison.late.avgEf != null);
    assert.ok((report.aerobicComparison.efDelta ?? 0) > 0);
    assert.ok((report.aerobicComparison.hrDelta ?? 0) < 0);
    assert.ok((report.aerobicComparison.walkShareDelta ?? 0) < 0);

    // Checkpoint & Riegel tervalidasi
    assert.ok(report.validation.checkpoint != null);
    assert.ok((report.validation.checkpoint?.predictedRaceSec ?? 0) > 2000);
    assert.equal(report.validation.race?.actualTimeSec, 2340);
    assert.equal(report.targetDiffSec, -60);

    // Cabang 1: level_up
    assert.equal(report.recommendedBranch, 'level_up');
    const nextDraft = generateNextProgramDraft(report, program);
    assert.ok(nextDraft.startDate > program.endDate!);
    assert.deepEqual(nextDraft.restDays, program.restDays);
    assert.ok((nextDraft.targetTimeSec ?? 9999) < 2340);
    assert.ok((nextDraft.importedSessions?.length ?? 0) > 0);

    const text = formatProgramReportText(report);
    assert.ok(text.includes('5K Sub-40 Norwegian'));
    assert.ok(text.includes('Tercapai'));
  });

  it('memilih cabang repeat_sharpen saat hampir tercapai (selisih <= 60 dtk) & adherence >= 70%', () => {
    const program = makeSampleProgram();
    const sessions = program.importedSessions!;
    const runs: Workout[] = sessions
      .slice(0, 15) // 15/18 = 83% adherence
      .map((s, idx) =>
        makeWorkout(200 + idx, s.date, {
          workoutType: 'easy',
          distanceKm: 5,
          durationSec: 2700,
          avgHr: 144,
          runSec: 2600,
          walkSec: 100,
        }),
      );
    // Tambah race 2445 dtk (+45 dtk dari target 2400)
    const raceSession = sessions[sessions.length - 1];
    runs.push(
      makeWorkout(299, raceSession.date, {
        workoutType: 'race',
        distanceKm: 5,
        durationSec: 2445,
        avgHr: 175,
        rpe: 9,
      }),
    );

    const report = buildProgramReport(program, runs, { todayIso: '2026-12-20' });
    assert.equal(report.targetStatus, 'hampir');
    assert.equal(report.targetDiffSec, 45);
    assert.equal(report.recommendedBranch, 'repeat_sharpen');

    const draft = generateNextProgramDraft(report, program);
    assert.equal(draft.targetTimeSec, 2400);
    assert.ok(draft.totalWeeks >= 6 && draft.totalWeeks <= 7);
    assert.deepEqual(draft.restDays, program.restDays);
  });

  it('memilih cabang foundation_z2 saat adherence < 70% atau walkShare Z2 tinggi', () => {
    const program = makeSampleProgram();
    const sessions = program.importedSessions!;

    // Kasus A: adherence rendah (6/18 = 33%)
    const fewRuns = sessions.slice(0, 6).map((s, idx) =>
      makeWorkout(300 + idx, s.date, {
        workoutType: 'easy',
        distanceKm: 4,
        durationSec: 2200,
        avgHr: 146,
      }),
    );
    const reportLowAdherence = buildProgramReport(program, fewRuns, { todayIso: '2026-12-20' });
    assert.equal(reportLowAdherence.recommendedBranch, 'foundation_z2');
    const draftA = generateNextProgramDraft(reportLowAdherence, program);
    assert.equal(draftA.goalType, 'fitness');
    assert.ok(draftA.totalWeeks >= 4 && draftA.totalWeeks <= 6);
    assert.equal(draftA.targetTimeSec, undefined);

    // Kasus B: adherence tinggi tapi walkShare Z2 >= 25%
    const highWalkRuns = sessions.map((s, idx) =>
      makeWorkout(400 + idx, s.date, {
        workoutType: s.kind === 'race' ? 'race' : 'easy',
        distanceKm: 5,
        durationSec: 3000,
        avgHr: 148,
        runSec: 1800,
        walkSec: 1200, // 40%
      }),
    );
    const reportHighWalk = buildProgramReport(program, highWalkRuns, { todayIso: '2026-12-20' });
    assert.equal(reportHighWalk.aerobicComparison.walkShareHigh, true);
    assert.equal(reportHighWalk.recommendedBranch, 'foundation_z2');
  });

  it('menangani data workout kosong tanpa NaN atau error', () => {
    const program = makeSampleProgram();
    const report = buildProgramReport(program, [], { todayIso: '2026-11-10' });
    assert.equal(report.isCompleted, false);
    assert.equal(report.targetStatus, 'sedang_berjalan');
    assert.equal(report.adherence.completedSessions, 0);
    assert.equal(report.adherence.adherencePct, 0);
    assert.equal(report.adherence.actualKm, 0);
    assert.equal(report.qualitySessions.length, 0);
    assert.equal(report.aerobicComparison.early.avgEf, null);
    assert.equal(report.aerobicComparison.late.avgEf, null);
    assert.equal(report.validation.checkpoint, null);
    assert.equal(report.validation.race, null);

    const draft = generateNextProgramDraft(report, program);
    assert.ok((draft.importedSessions?.length ?? 0) > 0);
  });
});
