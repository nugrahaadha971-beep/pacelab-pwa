import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { UserProfile, Workout } from '../engine/types.ts';
import {
  calcScheduleAdherence,
  isTodaySessionDone,
  resolveScheduleItems,
  syncMissedSchedules,
} from '../engine/planner/scheduleAdherence.ts';
import { completedIds, type PlanSession, type ScheduleState } from '../engine/planner/schedule.ts';
import { calcWeeklyVolumeKm28 } from '../engine/core/physiology.ts';
import { calcWorkloadMetricsV2 } from '../engine/analytics/workloadV2.ts';

function baseScheduleState(customSessions: PlanSession[]): ScheduleState {
  return {
    days: [1, 3, 5],
    shift: 0,
    overrides: {},
    done: {},
    customOnly: true,
    customSessions,
  };
}

const PROFILE: UserProfile = {
  id: 'default',
  age: 25,
  restingHr: 58,
  maxHr: 195,
  sex: 'male',
  targetDistance: '5K',
  targetRaceDate: 0,
  targetTimeSec: 2400,
  weeklyTargetKm: 25,
};

const TODAY_ISO = '2026-12-27';
const TODAY_NOON = new Date(2026, 11, 27, 12, 0, 0).getTime();

function makeSession(overrides: Partial<PlanSession> = {}): PlanSession {
  return {
    id: 'sched-today',
    weekNo: 1,
    phase: 'base',
    date: TODAY_ISO,
    baseDate: TODAY_ISO,
    kind: 'recovery',
    name: 'Easy Run 35 mnt',
    steps: [],
    distanceKm: 4.5,
    durationMin: 35,
    status: 'upcoming',
    ...overrides,
  };
}

function makeRun(overrides: Partial<Workout> = {}): Workout {
  return {
    id: 101,
    date: TODAY_NOON,
    source: 'manual',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 2400,
    avgPaceSecPerKm: 480,
    avgHr: 145,
    maxHr: 162,
    avgCadence: 166,
    elevationGain: null,
    rpe: 5,
    trimp: 52,
    laps: [],
    ...overrides,
  };
}

describe('Lari Bebas (isUnscheduled)', () => {
  it('tidak menyelesaikan atau menautkan sesi jadwal, namun tetap dihitung ke jarak dan beban', () => {
    const session = makeSession();
    const state = baseScheduleState([session]);
    const freeRun = makeRun({
      id: 201,
      distanceKm: 6.2,
      isUnscheduled: true,
      linkedScheduleId: 'sched-today', // bahkan jika field tautan sempat terbawa
    });

    assert.equal(isTodaySessionDone(session, state, [freeRun], [session]), false);

    const synced = syncMissedSchedules([session], TODAY_ISO, [freeRun], {}, {});
    assert.equal(synced[0].status, 'upcoming');
    assert.equal(synced[0].completedWorkoutId, undefined);

    const resolved = resolveScheduleItems(PROFILE, [freeRun], state, TODAY_ISO, TODAY_NOON);
    assert.equal(resolved[0].status, 'upcoming');
    assert.equal(resolved[0].completedWorkoutId, undefined);

    const adherence = calcScheduleAdherence(resolved, { todayIso: TODAY_ISO });
    assert.equal(adherence.completedCount, 0);
    assert.equal(adherence.overallProgressPct, 0);
    assert.equal(adherence.adherencePct, 0);

    const workoutDaysExcludingFree = new Set(
      [freeRun].filter((w) => !w.isUnscheduled && w.workoutType !== 'walk').map(() => TODAY_ISO),
    );
    assert.equal(completedIds([session], workoutDaysExcludingFree, state, TODAY_ISO).size, 0);

    // Tetap dihitung di volume dan TRIMP / beban
    const volBefore = calcWeeklyVolumeKm28([], TODAY_NOON);
    const volAfter = calcWeeklyVolumeKm28([freeRun], TODAY_NOON);
    assert.ok(volAfter > volBefore);
    const workload = calcWorkloadMetricsV2([freeRun], PROFILE, TODAY_NOON);
    assert.ok(workload.totalTrimp7d > 0);
    assert.ok(workload.ewmaAcute > 0);
  });

  it('lari normal tanpa isUnscheduled di hari jadwal tetap menyelesaikan sesi seperti biasa', () => {
    const session = makeSession();
    const state = baseScheduleState([session]);
    const normalRun = makeRun({ id: 202, distanceKm: 4.5 });

    assert.equal(isTodaySessionDone(session, state, [normalRun], [session]), true);

    const synced = syncMissedSchedules([session], TODAY_ISO, [normalRun], {}, {});
    assert.equal(synced[0].status, 'completed');
    assert.equal(synced[0].completedWorkoutId, '202');

    const resolved = resolveScheduleItems(PROFILE, [normalRun], state, TODAY_ISO, TODAY_NOON);
    assert.equal(resolved[0].status, 'completed');
    const adherence = calcScheduleAdherence(resolved, { todayIso: TODAY_ISO });
    assert.equal(adherence.completedCount, 1);
    assert.equal(adherence.overallProgressPct, 100);
    assert.equal(adherence.adherencePct, 100);
  });
});
