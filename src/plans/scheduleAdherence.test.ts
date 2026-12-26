import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { UserProfile, Workout } from '../analytics/types.ts';
import { DAY_MS } from '../analytics/workload.ts';
import {
  autoCompleted,
  completedIds,
  DEFAULT_SCHEDULE_STATE,
  normalizeScheduleState,
  toggleDone,
  type PlanSession,
  type ScheduleState,
} from './schedule.ts';
import {
  analyzeMissedSchedules,
  applyMissedRecoveryAction,
  calcScheduleAdherence,
  completeScheduleSession,
  getSessionTipsAndRules,
  isTodaySessionDone,
  resolveScheduleItems,
  syncMissedSchedules,
  syncScheduleStateMissed,
} from './scheduleAdherence.ts';

const TODAY = '2026-12-10';
const NOW = new Date('2026-12-10T08:00:00').getTime();

const sampleProfile: UserProfile = {
  id: 'default',
  age: 30,
  restingHr: 54,
  maxHr: 185,
  targetDistance: '5K',
  targetRaceDate: Date.UTC(2027, 1, 1),
  targetTimeSec: 1500,
};

const makeSession = (
  id: string,
  date: string,
  overrides: Partial<PlanSession> = {},
): PlanSession => ({
  id,
  weekNo: 1,
  phase: 'build',
  kind: 'recovery',
  name: 'Easy Run',
  steps: [],
  date,
  baseDate: date,
  distanceKm: 5,
  durationMin: 35,
  zone: 'easy',
  hr: [130, 148],
  status: 'upcoming',
  ...overrides,
});

const makeWorkout = (
  dateIso: string,
  overrides: Partial<Workout> = {},
): Workout => ({
  id: 101,
  date: new Date(`${dateIso}T07:00:00`).getTime(),
  source: 'manual',
  workoutType: 'easy',
  distanceKm: 5,
  durationSec: 2100,
  avgPaceSecPerKm: 420,
  avgHr: 140,
  maxHr: 155,
  avgCadence: 168,
  elevationGain: 15,
  rpe: 4,
  laps: [],
  ...overrides,
});

test('syncMissedSchedules otomatis menandai sesi lewat sebagai missed dan menjaga sesi tertaut/hari ini', () => {
  const items: PlanSession[] = [
    makeSession('s-past-miss', '2026-12-08'),
    makeSession('s-past-linked', '2026-12-07'),
    makeSession('s-past-safe', '2026-12-06', { status: 'skipped_safe' }),
    makeSession('s-today', '2026-12-10'),
    makeSession('s-future', '2026-12-12'),
  ];

  const workouts: Workout[] = [
    makeWorkout('2026-12-07', { id: 55, linkedScheduleId: 's-past-linked' }),
  ];

  const synced = syncMissedSchedules(items, TODAY, workouts, {});
  assert.equal(synced.find((s) => s.id === 's-past-miss')?.status, 'missed');
  assert.equal(synced.find((s) => s.id === 's-past-linked')?.status, 'completed');
  assert.equal(synced.find((s) => s.id === 's-past-linked')?.completedWorkoutId, '55');
  assert.equal(synced.find((s) => s.id === 's-past-safe')?.status, 'skipped_safe');
  assert.equal(synced.find((s) => s.id === 's-today')?.status, 'upcoming');
  assert.equal(synced.find((s) => s.id === 's-future')?.status, 'upcoming');
});

test('calcScheduleAdherence menghitung overallProgressPct, adherencePct, dan weeksBreakdown program aktif', () => {
  const items: PlanSession[] = [
    makeSession('w1-1', '2026-12-01', { phase: 'base', status: 'completed' }),
    makeSession('w1-2', '2026-12-03', { phase: 'base', status: 'completed' }),
    makeSession('w1-3', '2026-12-05', { phase: 'base', status: 'missed' }),
    makeSession('w2-1', '2026-12-08', { phase: 'build', status: 'completed' }),
    makeSession('w2-2', '2026-12-10', { phase: 'build', status: 'upcoming' }),
    makeSession('w3-1', '2026-12-15', { phase: 'taper', status: 'upcoming' }),
  ];

  const summary = calcScheduleAdherence(items, { todayIso: TODAY });
  // completedTotal = 3, totalProgramSessions = 6 -> 50%
  assert.equal(summary.completedCount, 3);
  assert.equal(summary.completedTotal, 3);
  assert.equal(summary.missedCount, 1);
  assert.equal(summary.totalProgramSessions, 6);
  assert.equal(summary.remainingSessionsCount, 2);
  assert.equal(summary.overallProgressPct, 50);
  // dueSessionsCount (<= 2026-12-10, non-skipped_safe) = 5 -> 3 / 5 = 60%
  assert.equal(summary.dueSessionsCount, 5);
  assert.equal(summary.adherencePct, 60);
  assert.equal(summary.totalWeeks, 3);
  assert.equal(summary.currentWeekNumber, 2);
  assert.equal(summary.weeksBreakdown[0].weekNumber, 1);
  assert.equal(summary.weeksBreakdown[0].phaseLabel, 'Base');
  assert.equal(summary.weeksBreakdown[0].completedCount, 2);
  assert.equal(summary.weeksBreakdown[0].totalCount, 3);
  assert.equal(summary.weeksBreakdown[1].isCurrentWeek, true);
  assert.equal(summary.weeksBreakdown[2].phaseLabel, 'Taper');

  // Dengan sesi digeser (* 0.5) & skipped_safe (dikecualikan dari dueSessionsCount)
  const mixed: PlanSession[] = [
    makeSession('r1', '2026-12-07', { status: 'completed' }),
    makeSession('r2', '2026-12-08', { status: 'rescheduled' }),
    makeSession('r3', '2026-12-09', { status: 'skipped_safe' }),
    makeSession('r4', '2026-12-15', { status: 'upcoming' }),
  ];
  const sMix = calcScheduleAdherence(mixed, { todayIso: TODAY });
  // completedTotal = 1 + 0.5 = 1.5; totalProgram = 4 -> 38%
  assert.equal(sMix.completedTotal, 1.5);
  assert.equal(sMix.overallProgressPct, 38);
  // dueSessionsCount excludes skipped_safe and future -> 2 -> 1.5 / 2 = 75%
  assert.equal(sMix.dueSessionsCount, 2);
  assert.equal(sMix.adherencePct, 75);

  // Jika dueSessionsCount === 0 -> adherencePct === 100
  const futureOnly = calcScheduleAdherence(
    [makeSession('f1', '2026-12-15', { status: 'upcoming' })],
    { todayIso: TODAY },
  );
  assert.equal(futureOnly.dueSessionsCount, 0);
  assert.equal(futureOnly.adherencePct, 100);
  assert.equal(futureOnly.overallProgressPct, 0);
});

test('analyzeMissedSchedules RULE_EASY_MISSED & apply mark_safe', () => {
  const items: PlanSession[] = [
    makeSession('easy-miss', '2026-12-09', { kind: 'recovery', name: 'Easy Run Pagi', status: 'missed' }),
    makeSession('easy-next', '2026-12-11', { kind: 'recovery', name: 'Easy Run Berikutnya', status: 'upcoming' }),
  ];
  const advice = analyzeMissedSchedules({
    scheduleItems: items,
    workouts: [],
    profile: sampleProfile,
    acwrRatio: 1.05,
    todayIso: TODAY,
    now: NOW,
  });
  assert.ok(advice);
  assert.equal(advice.ruleCode, 'RULE_EASY_MISSED');
  assert.equal(advice.actionType, 'mark_safe');

  const nextState = applyMissedRecoveryAction(
    DEFAULT_SCHEDULE_STATE,
    advice,
    items,
    sampleProfile,
    [],
    TODAY,
  );
  assert.equal(nextState.sessionMeta?.['easy-miss']?.status, 'skipped_safe');
});

test('analyzeMissedSchedules RULE_QUALITY_SHIFTABLE & RULE_QUALITY_CONGESTED', () => {
  const missedSpeed = makeSession('spd-miss', '2026-12-08', {
    kind: 'speed',
    zone: 'interval',
    name: 'Interval 5×600m',
    status: 'missed',
  });
  const todayEasy = makeSession('easy-today', '2026-12-10', {
    kind: 'recovery',
    name: 'Easy Run',
    status: 'upcoming',
  });
  const futureLongFar = makeSession('long-far', '2026-12-13', {
    kind: 'long',
    name: 'Long Run',
    status: 'upcoming',
  });

  // Celah >= 48 jam (10 Des -> 13 Des = 72 jam), ACWR 0.95 -> SHIFTABLE
  const shiftable = analyzeMissedSchedules({
    scheduleItems: [missedSpeed, todayEasy, futureLongFar],
    workouts: [],
    profile: sampleProfile,
    acwrRatio: 0.95,
    todayIso: TODAY,
    now: NOW,
  });
  assert.ok(shiftable);
  assert.equal(shiftable.ruleCode, 'RULE_QUALITY_SHIFTABLE');
  assert.equal(shiftable.actionType, 'shift_quality_today');

  const baseState: ScheduleState = {
    ...DEFAULT_SCHEDULE_STATE,
    customOnly: true,
    customSessions: [missedSpeed, todayEasy, futureLongFar],
  };
  const shiftedState = applyMissedRecoveryAction(
    baseState,
    shiftable,
    [missedSpeed, todayEasy, futureLongFar],
    sampleProfile,
    [],
    TODAY,
  );
  const movedSpeed = shiftedState.customSessions?.find((s) => s.id === 'spd-miss');
  const pushedEasy = shiftedState.customSessions?.find((s) => s.id === 'easy-today');
  assert.equal(movedSpeed?.date, TODAY);
  assert.equal(movedSpeed?.status, 'rescheduled');
  assert.equal(movedSpeed?.rescheduledFromDate, '2026-12-08');
  assert.ok(pushedEasy && pushedEasy.date > TODAY);
  assert.equal(pushedEasy?.status, 'rescheduled');

  // Celah < 48 jam (10 Des -> 11 Des = 24 jam) -> CONGESTED
  const tomorrowLong = makeSession('long-tmrw', '2026-12-11', {
    kind: 'long',
    name: 'Long Run',
    status: 'upcoming',
  });
  const congested = analyzeMissedSchedules({
    scheduleItems: [missedSpeed, tomorrowLong],
    workouts: [],
    profile: sampleProfile,
    acwrRatio: 1.0,
    todayIso: TODAY,
    now: NOW,
  });
  assert.ok(congested);
  assert.equal(congested.ruleCode, 'RULE_QUALITY_CONGESTED');
  assert.equal(congested.actionType, 'convert_to_easy');

  const convertedState = applyMissedRecoveryAction(
    { ...DEFAULT_SCHEDULE_STATE, customOnly: true, customSessions: [missedSpeed, tomorrowLong] },
    congested,
    [missedSpeed, tomorrowLong],
    sampleProfile,
    [],
    TODAY,
  );
  assert.equal(convertedState.sessionMeta?.['spd-miss']?.status, 'skipped_safe');
  const todayEasyConv = convertedState.customSessions?.find((s) => s.date === TODAY);
  assert.ok(todayEasyConv);
  assert.equal(todayEasyConv?.kind, 'recovery');
  assert.equal(todayEasyConv?.durationMin, 30);
});

test('analyzeMissedSchedules RULE_MULTI_MISSED & RULE_HIGH_ACWR', () => {
  const multiItems: PlanSession[] = [
    makeSession('m1', '2026-12-06', { status: 'missed' }),
    makeSession('m2', '2026-12-08', { status: 'missed' }),
    makeSession('t1', '2026-12-10', { kind: 'speed', name: 'Tempo', status: 'upcoming' }),
  ];

  const multiAdvice = analyzeMissedSchedules({
    scheduleItems: multiItems,
    workouts: [],
    profile: sampleProfile,
    acwrRatio: 0.9,
    todayIso: TODAY,
    now: NOW,
  });
  assert.ok(multiAdvice);
  assert.equal(multiAdvice.ruleCode, 'RULE_MULTI_MISSED');
  assert.equal(multiAdvice.actionType, 'convert_today_reentry');

  const reentryState = applyMissedRecoveryAction(
    { ...DEFAULT_SCHEDULE_STATE, customOnly: true, customSessions: multiItems },
    multiAdvice,
    multiItems,
    sampleProfile,
    [],
    TODAY,
  );
  assert.equal(reentryState.sessionMeta?.['m1']?.status, 'skipped_safe');
  assert.equal(reentryState.sessionMeta?.['m2']?.status, 'skipped_safe');
  const todaySession = reentryState.customSessions?.find((s) => s.date === TODAY);
  assert.equal(todaySession?.kind, 'recovery');
  assert.match(todaySession?.name ?? '', /Re-entry/i);

  // ACWR rendah (< 0.75) walau hanya 1 sesi terlewat -> juga RULE_MULTI_MISSED
  const lowAcwrAdvice = analyzeMissedSchedules({
    scheduleItems: [makeSession('m-single', '2026-12-09', { status: 'missed' })],
    workouts: [],
    profile: sampleProfile,
    acwrRatio: 0.68,
    todayIso: TODAY,
    now: NOW,
  });
  assert.equal(lowAcwrAdvice?.ruleCode, 'RULE_MULTI_MISSED');

  // ACWR tinggi (> 1.35) -> RULE_HIGH_ACWR
  const highAcwrAdvice = analyzeMissedSchedules({
    scheduleItems: [makeSession('m-high', '2026-12-09', { status: 'missed' })],
    workouts: [],
    profile: sampleProfile,
    acwrRatio: 1.44,
    todayIso: TODAY,
    now: NOW,
  });
  assert.ok(highAcwrAdvice);
  assert.equal(highAcwrAdvice.ruleCode, 'RULE_HIGH_ACWR');
  assert.equal(highAcwrAdvice.actionType, 'mark_safe');
});

test('completeScheduleSession menautkan workout dan lolos normalizeScheduleState', () => {
  const session = makeSession('s-complete', TODAY, { kind: 'speed', name: 'Tempo' });
  const initialState: ScheduleState = {
    ...DEFAULT_SCHEDULE_STATE,
    customOnly: true,
    customSessions: [session],
  };

  const completed = completeScheduleSession(initialState, session, 'w-999', NOW);
  assert.equal(completed.done['s-complete'], true);
  assert.equal(completed.sessionMeta?.['s-complete']?.status, 'completed');
  assert.equal(completed.sessionMeta?.['s-complete']?.completedWorkoutId, 'w-999');

  const rehydrated = normalizeScheduleState(JSON.parse(JSON.stringify(completed)));
  assert.ok(rehydrated);
  assert.equal(rehydrated.sessionMeta?.['s-complete']?.status, 'completed');
  assert.equal(rehydrated.sessionMeta?.['s-complete']?.completedWorkoutId, 'w-999');

  const syncResult = syncScheduleStateMissed(
    initialState,
    [makeSession('past-item', '2026-12-05')],
    [makeWorkout('2026-12-05', { id: 777, linkedScheduleId: 'past-item' })],
    TODAY,
  );
  assert.equal(syncResult.changed, true);
  assert.equal(syncResult.items[0].status, 'completed');
  assert.equal(syncResult.items[0].completedWorkoutId, '777');
});

test('getSessionTipsAndRules menyediakan pemanasan berdiri saja dan 3 aturan jadwal', () => {
  const tips = getSessionTipsAndRules(
    makeSession('s1', TODAY, { kind: 'speed', name: 'Interval' }),
    sampleProfile,
    [{ ...makeWorkout('2026-12-05'), date: NOW - 5 * DAY_MS }],
  );
  assert.ok(tips.standingWarmup.some((w) => /Wall Tibialis Raises/i.test(w)));
  assert.ok(tips.standingWarmup.some((w) => /Ankle Bounces/i.test(w)));
  assert.ok(!tips.standingWarmup.some((w) => /berbaring|plank|bridge/i.test(w)));
  assert.equal(tips.scheduleRules.length, 3);
});

test('sesi kind: rest tidak pernah ditandai missed/completed dan tidak memengaruhi adherencePct', () => {
  const items: PlanSession[] = [
    makeSession('run-done', '2026-12-07', { kind: 'recovery', status: 'completed' }),
    makeSession('rest-past', '2026-12-08', {
      kind: 'rest',
      name: 'Hari Istirahat',
      distanceKm: null,
      durationMin: null,
      status: 'upcoming',
    }),
    makeSession('rest-today', TODAY, {
      kind: 'rest',
      name: 'Istirahat Aktif',
      distanceKm: null,
      durationMin: null,
      status: 'upcoming',
    }),
    makeSession('run-upcoming', '2026-12-12', { kind: 'long', status: 'upcoming' }),
  ];

  const workouts: Workout[] = [makeWorkout('2026-12-07'), makeWorkout('2026-12-08')];
  const synced = syncMissedSchedules(items, TODAY, workouts, { 'rest-past': true });

  assert.equal(synced.find((s) => s.id === 'rest-past')?.status, 'upcoming');
  assert.equal(synced.find((s) => s.id === 'rest-today')?.status, 'upcoming');

  const workoutDays = new Set(['2026-12-07', '2026-12-08']);
  const doneSet = completedIds(items, workoutDays, { ...DEFAULT_SCHEDULE_STATE, done: { 'rest-past': true } }, TODAY);
  assert.equal(doneSet.has('rest-past'), false);
  assert.equal(doneSet.has('rest-today'), false);
  assert.equal(autoCompleted(items[1], workoutDays, TODAY), false);

  const summary = calcScheduleAdherence(synced, { todayIso: TODAY });
  assert.equal(summary.totalProgramSessions, 2);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.missedCount, 0);
  assert.equal(summary.dueSessionsCount, 1);
  assert.equal(summary.adherencePct, 100);
});

test('isTodaySessionDone: lari easy tanpa tautan tidak menutup sesi speed bila ada 2 sesi lari hari yang sama', () => {
  const easySession = makeSession('today-easy', TODAY, { kind: 'recovery', name: 'Easy Run' });
  const speedSession = makeSession('today-speed', TODAY, { kind: 'speed', name: 'Interval 4×400m', zone: 'interval' });
  const restSession = makeSession('today-rest', TODAY, { kind: 'rest', name: 'Istirahat' });

  const unlinkedEasyRun: Workout = makeWorkout(TODAY, { workoutType: 'easy' });
  const unlinkedWalk: Workout = makeWorkout(TODAY, { workoutType: 'walk' });

  // Multi-sesi hari ini: lari easy unlinked hanya menutup sesi recovery, BUKAN sesi speed
  const twoRunSessions = [easySession, speedSession];
  assert.equal(isTodaySessionDone(easySession, DEFAULT_SCHEDULE_STATE, [unlinkedEasyRun], twoRunSessions), true);
  assert.equal(isTodaySessionDone(speedSession, DEFAULT_SCHEDULE_STATE, [unlinkedEasyRun], twoRunSessions), false);

  // Sesi rest tidak pernah dianggap selesai
  assert.equal(isTodaySessionDone(restSession, { ...DEFAULT_SCHEDULE_STATE, done: { 'today-rest': true } }, [unlinkedEasyRun], [restSession]), false);

  // Jalan kaki tidak menutup sesi lari walau hanya ada 1 sesi terjadwal
  assert.equal(isTodaySessionDone(speedSession, DEFAULT_SCHEDULE_STATE, [unlinkedWalk], [speedSession]), false);

  // Bila hanya ada 1 sesi lari terjadwal hari ini, lari unlinked menutupnya
  assert.equal(isTodaySessionDone(speedSession, DEFAULT_SCHEDULE_STATE, [unlinkedEasyRun], [speedSession]), true);

  // Tautan langsung (linkedScheduleId) selalu menang untuk sesi terkait saja
  const linkedToSpeed: Workout = makeWorkout(TODAY, { workoutType: 'easy', linkedScheduleId: 'today-speed' });
  assert.equal(isTodaySessionDone(speedSession, DEFAULT_SCHEDULE_STATE, [linkedToSpeed], twoRunSessions), true);
  assert.equal(isTodaySessionDone(easySession, DEFAULT_SCHEDULE_STATE, [linkedToSpeed], twoRunSessions), false);
});

test('manualUnchecked mencegah auto-override status completed dan dibersihkan saat selesai ulang', () => {
  const todaySession = makeSession('s-uncheck', TODAY, { kind: 'recovery', name: 'Easy Pagi' });
  const workoutToday = makeWorkout(TODAY, { id: 88, linkedScheduleId: 's-uncheck' });
  const baseState: ScheduleState = {
    ...DEFAULT_SCHEDULE_STATE,
    customOnly: true,
    customSessions: [todaySession],
  };

  const completed = completeScheduleSession(baseState, todaySession, '88', NOW);
  const unchecked = toggleDone(completed, 's-uncheck', { currentlyCompleted: true });

  assert.equal(unchecked.done['s-uncheck'], undefined);
  assert.equal(unchecked.sessionMeta?.['s-uncheck']?.manualUnchecked, true);
  assert.equal(
    completedIds([todaySession], new Set([TODAY]), unchecked, TODAY).has('s-uncheck'),
    false,
  );
  assert.equal(
    isTodaySessionDone(todaySession, unchecked, [workoutToday], [todaySession]),
    false,
  );

  const resolved = resolveScheduleItems(sampleProfile, [workoutToday], unchecked, TODAY, NOW);
  assert.equal(resolved[0].status, 'upcoming');

  const synced = syncMissedSchedules(resolved, TODAY, [workoutToday], unchecked.done, unchecked.sessionMeta);
  assert.equal(synced[0].status, 'upcoming');

  const persisted = syncScheduleStateMissed(unchecked, resolved, [workoutToday], TODAY);
  assert.equal(persisted.changed, false);
  assert.equal(persisted.items[0].status, 'upcoming');

  // Saat diselesaikan ulang secara eksplisit, manualUnchecked dibersihkan
  const recompleted = completeScheduleSession(unchecked, todaySession, '88', NOW + 1000);
  assert.equal(recompleted.sessionMeta?.['s-uncheck']?.manualUnchecked, undefined);
  assert.equal(recompleted.sessionMeta?.['s-uncheck']?.status, 'completed');
  assert.equal(
    isTodaySessionDone(todaySession, recompleted, [workoutToday], [todaySession]),
    true,
  );
});


