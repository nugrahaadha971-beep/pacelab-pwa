import test from 'node:test';
import assert from 'node:assert/strict';
import type { Workout } from '../analytics/types.ts';
import { PREDICTION_RIEGEL_EXPONENT, projectRiegelTimeSec } from '../analytics/racePrediction.ts';
import { parseBackup } from '../db/validate.ts';
import {
  applyCheckpointMatch,
  evaluateRaceResultDisplay,
  getCheckpointDisplayDate,
  matchBatchWorkoutsToCheckpoints,
  matchWorkoutToCheckpoints,
  mergeProgramCheckpointsIntoState,
  planProgramAutoLink,
  recalculateCheckpointPredictions,
  resolveBatchLinkedIndex,
} from './raceCheckpoints.ts';
import {
  DEFAULT_SCHEDULE_STATE,
  normalizeScheduleState,
  setSessionDate,
  type RaceCheckpoint,
  type ScheduleState,
} from './scheduleMutations.ts';
import type { PlanSession } from './scheduleTemplates.ts';
import { isSessionProtectedFromSleepAdaptation } from './sleepScheduleAdaptation.ts';
import { isoFromLocal } from './scheduleDates.ts';
import {
  applyCustomProgramToSchedule,
  importCustomProgramJson,
} from './customProgramModel.ts';

function localTs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 7, 0, 0, 0).getTime();
}

function makeWorkout(overrides: Partial<Workout> & { id?: number | string } = {}): Workout & { id?: number | string } {
  return {
    id: 1,
    date: localTs('2027-01-10'),
    source: 'fit',
    workoutType: 'tempo',
    distanceKm: 3.0,
    durationSec: 1200,
    elapsedSec: 1220,
    avgPaceSecPerKm: 400,
    avgHr: 165,
    maxHr: 178,
    avgCadence: 170,
    elevationGain: 10,
    rpe: 8,
    laps: [],
    ...overrides,
  };
}

function makeSession(overrides: Partial<PlanSession> = {}): PlanSession {
  return {
    id: 'tt-w3',
    weekNo: 3,
    phase: 'build',
    kind: 'speed',
    name: 'Time Trial 3K',
    steps: [],
    date: '2027-01-10',
    baseDate: '2027-01-10',
    distanceKm: 3.0,
    durationMin: 20,
    zone: 'test',
    hr: [160, 175],
    checkpointRole: 'checkpoint_tt',
    checkpointContinuous: true,
    checkpointId: 'cp-1',
    ...overrides,
  };
}

function makeCheckpoint(overrides: Partial<RaceCheckpoint> = {}): RaceCheckpoint {
  return {
    id: 'cp-1',
    sessionId: 'tt-w3',
    role: 'checkpoint_tt',
    continuous: true,
    distanceKm: 3.0,
    targetPaceSecPerKm: 400,
    workoutId: null,
    actualTimeSec: null,
    predictedTargetSec: null,
    ...overrides,
  };
}

test('1. Lari 3 km dalam ±1 hari, continuous: true -> tertaut & predictedTargetSec sesuai Riegel 1.09', () => {
  const session = makeSession({ date: '2027-01-10' });
  const cp = makeCheckpoint({ id: 'cp-1', sessionId: session.id, distanceKm: 3.0, continuous: true });
  const state: ScheduleState = {
    ...DEFAULT_SCHEDULE_STATE,
    customSessions: [session],
    raceCheckpoints: [cp],
  };
  const workout = makeWorkout({ id: 42, date: localTs('2027-01-11'), distanceKm: 3.05, durationSec: 1200, elapsedSec: 1250 });

  const res = matchWorkoutToCheckpoints(state, workout, 5);
  assert.equal(res.status, 'matched');
  if (res.status !== 'matched') return;
  const expected = Math.round(1200 * Math.pow(5 / 3.05, PREDICTION_RIEGEL_EXPONENT));
  assert.equal(res.checkpoint.workoutId, '42');
  assert.equal(res.checkpoint.actualTimeSec, 1200);
  assert.equal(res.checkpoint.predictedTargetSec, expected);
  assert.equal(res.checkpoint.predictedTargetSec, projectRiegelTimeSec(1200, 3.05, 5));
  assert.equal(res.state.sessionMeta?.[session.id]?.status, 'completed');
  assert.equal(res.state.sessionMeta?.[session.id]?.completedWorkoutId, '42');
});

test('2. continuous: false -> tertaut via linkedScheduleId atau konfirmasi, predictedTargetSec tetap null', () => {
  const session = makeSession({
    id: 'gr-w6',
    name: 'Gladi Resik 5.1 km',
    distanceKm: 5.1,
    checkpointRole: 'dress_rehearsal',
    checkpointContinuous: false,
    checkpointId: 'cp-gr',
  });
  const cp = makeCheckpoint({
    id: 'cp-gr',
    sessionId: session.id,
    role: 'dress_rehearsal',
    continuous: false,
    distanceKm: 5.1,
  });
  const state: ScheduleState = {
    ...DEFAULT_SCHEDULE_STATE,
    customSessions: [session],
    raceCheckpoints: [cp],
  };

  // Tanpa linkedScheduleId, ±25% harus minta konfirmasi (tidak auto-link)
  const wConfirm = makeWorkout({ id: 10, date: localTs('2027-01-10'), distanceKm: 5.0, durationSec: 2100, elapsedSec: 2160 });
  const cRes = matchWorkoutToCheckpoints(state, wConfirm, 5);
  assert.equal(cRes.status, 'confirm');

  // Dengan linkedScheduleId, langsung tertaut tapi predictedTargetSec tetap null
  const wLinked = makeWorkout({ id: 11, date: localTs('2027-01-15'), distanceKm: 5.1, durationSec: 2150, elapsedSec: 2220, linkedScheduleId: session.id });
  const lRes = matchWorkoutToCheckpoints(state, wLinked, 5);
  assert.equal(lRes.status, 'matched');
  if (lRes.status !== 'matched') return;
  assert.equal(lRes.checkpoint.workoutId, '11');
  assert.equal(lRes.checkpoint.predictedTargetSec, null);
});

test('3. Filter jarak continuous: false: 1.5 km di luar ±25% diabaikan; ~5.0 km masuk kandidat konfirmasi', () => {
  const session = makeSession({
    id: 'gr-w6',
    distanceKm: 5.1,
    checkpointRole: 'dress_rehearsal',
    checkpointContinuous: false,
    checkpointId: 'cp-gr',
  });
  const cp = makeCheckpoint({ id: 'cp-gr', sessionId: session.id, role: 'dress_rehearsal', continuous: false, distanceKm: 5.1 });
  const state: ScheduleState = { ...DEFAULT_SCHEDULE_STATE, customSessions: [session], raceCheckpoints: [cp] };

  const easyJog = makeWorkout({ id: 20, date: localTs('2027-01-10'), distanceKm: 1.5, durationSec: 700, elapsedSec: 720 });
  assert.equal(matchWorkoutToCheckpoints(state, easyJog, 5).status, 'none');

  const rehearsal = makeWorkout({ id: 21, date: localTs('2027-01-10'), distanceKm: 5.0, durationSec: 2200, elapsedSec: 2260 });
  const res = matchWorkoutToCheckpoints(state, rehearsal, 5);
  assert.equal(res.status, 'confirm');
  if (res.status === 'confirm') {
    assert.equal(res.reason, 'non_continuous');
    assert.equal(res.candidates[0].checkpoint.id, 'cp-gr');
  }
});

test('4. Log jalan kaki (walk) tidak ditautkan', () => {
  const session = makeSession();
  const cp = makeCheckpoint();
  const state: ScheduleState = { ...DEFAULT_SCHEDULE_STATE, customSessions: [session], raceCheckpoints: [cp] };
  const walk = makeWorkout({ id: 30, workoutType: 'walk', distanceKm: 3.0 });
  const res = matchWorkoutToCheckpoints(state, walk, 5);
  assert.deepEqual(res, { status: 'none', reason: 'walk_rejected' });
});

test('5. Log durationSec > elapsedSec tidak ditautkan', () => {
  const session = makeSession();
  const cp = makeCheckpoint();
  const state: ScheduleState = { ...DEFAULT_SCHEDULE_STATE, customSessions: [session], raceCheckpoints: [cp] };
  const corrupt = makeWorkout({ id: 31, distanceKm: 3.0, durationSec: 1300, elapsedSec: 1200 });
  const res = matchWorkoutToCheckpoints(state, corrupt, 5);
  assert.deepEqual(res, { status: 'none', reason: 'corrupt_duration' });
});

test('6. Dua kandidat jarak tanggal seri -> tidak auto-link, kembalikan kandidat konfirmasi', () => {
  const s1 = makeSession({ id: 'tt-a', date: '2027-01-09', checkpointId: 'cp-a' });
  const s2 = makeSession({ id: 'tt-b', date: '2027-01-11', checkpointId: 'cp-b' });
  const cp1 = makeCheckpoint({ id: 'cp-a', sessionId: 'tt-a', distanceKm: 3.0, continuous: true });
  const cp2 = makeCheckpoint({ id: 'cp-b', sessionId: 'tt-b', distanceKm: 3.0, continuous: true });
  const state: ScheduleState = { ...DEFAULT_SCHEDULE_STATE, customSessions: [s1, s2], raceCheckpoints: [cp1, cp2] };

  const w = makeWorkout({ id: 50, date: localTs('2027-01-10'), distanceKm: 3.0, durationSec: 1200 });
  const res = matchWorkoutToCheckpoints(state, w, 5);
  assert.equal(res.status, 'confirm');
  if (res.status === 'confirm') {
    assert.equal(res.reason, 'tie');
    assert.equal(res.candidates.length, 2);
  }
});

test('7. Tanggal fallback ke workout.date saat sessionId hilang & checkpoint terisi tidak ditimpa', () => {
  const wOld = makeWorkout({ id: 77, date: localTs('2027-01-08'), distanceKm: 3.0, durationSec: 1180 });
  const cpFilled = makeCheckpoint({
    id: 'cp-old',
    sessionId: 'deleted-session',
    workoutId: '77',
    actualTimeSec: 1180,
    predictedTargetSec: projectRiegelTimeSec(1180, 3.0, 5),
  });
  const displayDate = getCheckpointDisplayDate(cpFilled, [], {}, new Map([['77', wOld]]));
  assert.equal(displayDate, isoFromLocal(wOld.date));

  const state: ScheduleState = { ...DEFAULT_SCHEDULE_STATE, raceCheckpoints: [cpFilled] };
  const wNew = makeWorkout({ id: 88, date: localTs('2027-01-08'), distanceKm: 3.0, durationSec: 1100 });
  const matchRes = matchWorkoutToCheckpoints(state, wNew, 5);
  assert.deepEqual(matchRes, { status: 'none', reason: 'no_available_checkpoint' });
});

test('8. Geser tanggal sesi checkpoint 2 hari -> tanggal efektif ikut berubah, Target tidak berubah', () => {
  const session = makeSession({ id: 'tt-w3', date: '2027-01-10', checkpointId: 'cp-1' });
  const cp = makeCheckpoint({ id: 'cp-1', sessionId: 'tt-w3' });
  const state: ScheduleState = { ...DEFAULT_SCHEDULE_STATE, customSessions: [session], raceCheckpoints: [cp] };
  const shifted = setSessionDate(state, 'tt-w3', '2027-01-12');
  const displayDate = getCheckpointDisplayDate(cp, shifted.customSessions ?? [], shifted.overrides, new Map());
  assert.equal(displayDate, '2027-01-12');
});

test('9. Sesi checkpoint dilindungi dari adaptasi tidur', () => {
  const session = makeSession({ checkpointId: 'cp-1' });
  assert.equal(isSessionProtectedFromSleepAdaptation(session, [], {}), true);
});

test('10. Ekspor/impor backup menjaga raceCheckpoints & raceResult', () => {
  const session = makeSession({ id: 'tt-w3', checkpointId: 'cp-1' });
  const cp = makeCheckpoint({ id: 'cp-1', sessionId: 'tt-w3', workoutId: '99', actualTimeSec: 1200, predictedTargetSec: 2095 });
  const st: ScheduleState = {
    ...DEFAULT_SCHEDULE_STATE,
    customSessions: [session],
    raceCheckpoints: [cp],
    raceResult: { workoutId: '100', actualTimeSec: 2701 },
  };
  const parsed = parseBackup({ app: 'LAJU', workouts: [], schedule: st });
  assert.deepEqual(parsed.schedule?.raceCheckpoints, [cp]);
  assert.deepEqual(parsed.schedule?.raceResult, { workoutId: '100', actualTimeSec: 2701 });
});

test('11. Tampilan lomba utama: 45:01 vs target 45:00 -> Selesai, goalMet: false, selisih +1 dtk', () => {
  const view = evaluateRaceResultDisplay(
    { workoutId: 'race-1', actualTimeSec: 2701 },
    2700,
    '2027-02-06',
    '2027-02-07',
  );
  assert.equal(view.statusLabel, 'Selesai');
  assert.equal(view.goalMet, false);
  assert.equal(view.diffSec, 1);
  assert.equal(view.diffLabel, '+1 dtk');

  const unlogged = evaluateRaceResultDisplay(undefined, 2700, '2027-02-06', '2027-02-08');
  assert.equal(unlogged.statusLabel, 'Belum dicatat');
});

test('12. Data lama tanpa field checkpoint & raceResult tetap valid saat dinormalisasi', () => {
  const legacy = {
    days: [2, 4, 6],
    shift: 0,
    overrides: {},
    done: {},
    raceResult: 'invalid',
  };
  const norm = normalizeScheduleState(legacy);
  assert.ok(norm);
  assert.equal(norm.raceResult, undefined);
  assert.equal(norm.raceCheckpoints, undefined);
});

test('13. Impor/buat program dengan sesi race & TT saat Target profil kosong -> auto-fill Target & raceCheckpoints', () => {
  const json = JSON.stringify({
    id: 'prog-7w',
    name: 'Road to 5K',
    level: 'beginner',
    goalType: '5k',
    totalWeeks: 2,
    restDays: [1, 4],
    startDate: '2027-01-04',
    weeks: [
      {
        weekNumber: 1,
        theme: 'Uji',
        isDeload: false,
        days: [
          {
            dayOfWeek: 6,
            sessionType: 'tempo',
            title: 'TT 3K',
            durationMin: 20,
            distanceKm: 3.0,
            targetHrMin: 155,
            targetHrMax: 175,
            targetPaceMinSecPerKm: 390,
            targetPaceMaxSecPerKm: 410,
            checkpointRole: 'checkpoint_tt',
            checkpointContinuous: true,
          },
        ],
      },
    ],
  });
  const imported = importCustomProgramJson(json, { maxHr: 185, restingHr: 55 });
  const applied = applyCustomProgramToSchedule(DEFAULT_SCHEDULE_STATE, imported, 185, 55);
  assert.equal(applied.raceCheckpoints?.length, 1);
  assert.equal(applied.raceCheckpoints?.[0].continuous, true);

  const sessionsWithRace: PlanSession[] = [
    ...(applied.customSessions ?? []),
    makeSession({
      id: 'race-main',
      kind: 'race',
      name: '5K Race Day',
      date: '2027-02-06',
      distanceKm: 5,
      durationMin: 40,
      checkpointRole: undefined,
      checkpointId: undefined,
    }),
  ];
  const emptyProfile = { targetDistance: '5K' as const, targetRaceDate: 0, targetTimeSec: 0 };
  const autoPlan = planProgramAutoLink(imported.id, sessionsWithRace, emptyProfile, []);
  assert.equal(autoPlan.action, 'auto_fill');
  assert.equal(autoPlan.proposal?.raceIso, '2027-02-06');
  assert.equal(autoPlan.proposal?.targetRaceDate, Date.parse('2027-02-06T00:00:00Z'));

  const merged = mergeProgramCheckpointsIntoState(applied, autoPlan);
  assert.equal(merged.raceCheckpoints?.length, 1);
});

test('14. Buat program saat Target profil sudah ada & berbeda -> confirm_conflict (tidak menimpa diam-diam)', () => {
  const raceSession = makeSession({
    id: 'race-new',
    kind: 'race',
    name: '10K Race',
    date: '2027-04-01',
    distanceKm: 10,
    durationMin: 60,
    checkpointRole: undefined,
    checkpointId: undefined,
  });
  const existingProfile = {
    targetDistance: '5K' as const,
    targetRaceDate: Date.parse('2027-02-06T00:00:00Z'),
    targetTimeSec: 2400,
  };
  const autoPlan = planProgramAutoLink('prog-new', [raceSession], existingProfile, []);
  assert.equal(autoPlan.action, 'confirm_conflict');
  assert.equal(autoPlan.proposal?.targetDistance, '10K');
});

test('recalculateCheckpointPredictions memperbarui prediksi saat jarak Target berubah & fromKm fallback GPS', () => {
  const cp = makeCheckpoint({ id: 'cp-1', sessionId: 'tt-w3', distanceKm: 3.0, continuous: true });
  const state: ScheduleState = { ...DEFAULT_SCHEDULE_STATE, raceCheckpoints: [cp] };
  const badGpsWorkout = makeWorkout({ id: 55, distanceKm: 0, durationSec: 1200 });
  const matched = applyCheckpointMatch(state, 'cp-1', badGpsWorkout, 5);
  assert.equal(matched.raceCheckpoints?.[0].predictedTargetSec, projectRiegelTimeSec(1200, 3.0, 5));

  const recalc10k = recalculateCheckpointPredictions(matched, 10, [badGpsWorkout]);
  assert.equal(recalc10k.raceCheckpoints?.[0].predictedTargetSec, projectRiegelTimeSec(1200, 3.0, 10));

  // Jika target jarak tidak berubah, referensi ScheduleState harus identik (tidak perlu tulis ulang store).
  const unchanged = recalculateCheckpointPredictions(matched, 5, [badGpsWorkout]);
  assert.equal(unchanged, matched);
});

test('F-01: konfirmasi kandidat checkpoint untuk non_continuous (±25%) dan tie tanggal', () => {
  const cpDr = makeCheckpoint({ id: 'cp-dr', sessionId: 'dr-1', role: 'dress_rehearsal', continuous: false, distanceKm: 5.0 });
  const drSession = makeSession({ id: 'dr-1', date: '2026-12-10', checkpointId: 'cp-dr', checkpointRole: 'dress_rehearsal', checkpointContinuous: false });
  const stDr: ScheduleState = { ...DEFAULT_SCHEDULE_STATE, customSessions: [drSession], raceCheckpoints: [cpDr] };
  const drWorkout = makeWorkout({ id: 70, date: Date.parse('2026-12-10T06:00:00Z'), distanceKm: 4.1, durationSec: 1800, elapsedSec: 1820 });

  const drRes = matchWorkoutToCheckpoints(stDr, drWorkout, 5, [drSession]);
  assert.equal(drRes.status, 'confirm');
  if (drRes.status === 'confirm') {
    assert.equal(drRes.reason, 'non_continuous');
    assert.equal(drRes.candidates.length, 1);
    const linked = applyCheckpointMatch(stDr, drRes.candidates[0].checkpoint.id, drWorkout, 5);
    assert.equal(linked.raceCheckpoints?.[0].workoutId, '70');
    assert.equal(linked.raceCheckpoints?.[0].predictedTargetSec, null);
  }

  const cpA = makeCheckpoint({ id: 'cp-a', sessionId: 's-a', distanceKm: 3.0, continuous: true });
  const cpB = makeCheckpoint({ id: 'cp-b', sessionId: 's-b', distanceKm: 3.0, continuous: true });
  const sA = makeSession({ id: 's-a', date: '2026-12-10', checkpointId: 'cp-a' });
  const sB = makeSession({ id: 's-b', date: '2026-12-10', checkpointId: 'cp-b' });
  const stTie: ScheduleState = { ...DEFAULT_SCHEDULE_STATE, customSessions: [sA, sB], raceCheckpoints: [cpA, cpB] };
  const tieWorkout = makeWorkout({ id: 71, date: Date.parse('2026-12-10T06:00:00Z'), distanceKm: 3.0, durationSec: 1000 });

  const tieRes = matchWorkoutToCheckpoints(stTie, tieWorkout, 5, [sA, sB]);
  assert.equal(tieRes.status, 'confirm');
  if (tieRes.status === 'confirm') {
    assert.equal(tieRes.reason, 'tie');
    assert.equal(tieRes.candidates.length, 2);
  }
});

test('BH-03: impor batch 2 file mencocokkan file ke-2 ke checkpoint & hanya menautkan sesi tanggal cocok', () => {
  const cp = makeCheckpoint({ id: 'cp-tt2', sessionId: 'tt-2', distanceKm: 3.0, continuous: true });
  const easySession = makeSession({ id: 'easy-1', date: '2026-12-08', kind: 'recovery', checkpointId: undefined });
  const ttSession = makeSession({ id: 'tt-2', date: '2026-12-10', checkpointId: 'cp-tt2' });
  const state: ScheduleState = {
    ...DEFAULT_SCHEDULE_STATE,
    customSessions: [easySession, ttSession],
    raceCheckpoints: [cp],
  };
  const profile = { targetDistance: '5K' as const, customDistanceKm: undefined, targetRaceDate: 0 };
  const w1 = makeWorkout({ id: 101, date: Date.parse('2026-12-08T06:00:00Z'), distanceKm: 4.0, durationSec: 1600 });
  const w2 = makeWorkout({ id: 102, date: Date.parse('2026-12-10T06:00:00Z'), distanceKm: 3.0, durationSec: 960 });

  assert.equal(resolveBatchLinkedIndex([w1, w2], '2026-12-08'), 0);
  assert.equal(resolveBatchLinkedIndex([w1, w2], '2026-12-10'), 1);
  assert.equal(resolveBatchLinkedIndex([w1, w2], '2026-12-12'), -1);
  assert.equal(resolveBatchLinkedIndex([w1], '2026-12-12'), 0);

  const batchRes = matchBatchWorkoutsToCheckpoints(state, [w1, w2], profile);
  assert.equal(batchRes.changed, true);
  assert.equal(batchRes.state.raceCheckpoints?.[0].workoutId, '102');
  assert.equal(batchRes.pendingConfirms.length, 0);
});

test('BH-11: dua file ambigu dalam satu batch menghasilkan antrean 2 konfirmasi berurutan tanpa saling menimpa', () => {
  const cpDr1 = makeCheckpoint({ id: 'cp-dr1', sessionId: 'dr-1', role: 'dress_rehearsal', continuous: false, distanceKm: 5.0 });
  const cpDr2 = makeCheckpoint({ id: 'cp-dr2', sessionId: 'dr-2', role: 'dress_rehearsal', continuous: false, distanceKm: 5.0 });
  const drS1 = makeSession({ id: 'dr-1', date: '2026-12-10', checkpointId: 'cp-dr1', checkpointRole: 'dress_rehearsal', checkpointContinuous: false });
  const drS2 = makeSession({ id: 'dr-2', date: '2026-12-17', checkpointId: 'cp-dr2', checkpointRole: 'dress_rehearsal', checkpointContinuous: false });
  const state: ScheduleState = {
    ...DEFAULT_SCHEDULE_STATE,
    customSessions: [drS1, drS2],
    raceCheckpoints: [cpDr1, cpDr2],
  };
  const profile = { targetDistance: '5K' as const, customDistanceKm: undefined, targetRaceDate: 0 };
  const w1 = makeWorkout({ id: 201, date: Date.parse('2026-12-10T06:00:00Z'), distanceKm: 4.5, durationSec: 1800, elapsedSec: 1820 });
  const w2 = makeWorkout({ id: 202, date: Date.parse('2026-12-17T06:00:00Z'), distanceKm: 4.4, durationSec: 1750, elapsedSec: 1770 });

  const batchRes = matchBatchWorkoutsToCheckpoints(state, [w1, w2], profile);
  assert.equal(batchRes.pendingConfirms.length, 2);
  assert.equal(batchRes.pendingConfirms[0].workout.id, 201);
  assert.equal(batchRes.pendingConfirms[0].candidates[0].checkpoint.id, 'cp-dr1');
  assert.equal(batchRes.pendingConfirms[1].workout.id, 202);
  assert.equal(batchRes.pendingConfirms[1].candidates[0].checkpoint.id, 'cp-dr2');
});

