import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SCHEDULE_STATE, DEFAULT_SLEEP_SCORE, toggleDone } from './schedule.ts';
import {
  MAF_ADJ_KEY,
  PLAN_MODE_KEY,
  SCHEDULE_KEY,
  acceptAdaptationSuggestionState,
  addCustomSessionState,
  applyPresetTemplateState,
  clearAllSessionsState,
  completeScheduleSessionState,
  getSleepScoreForDate,
  loadMafAdj,
  loadPlanMode,
  loadScheduleState,
  rejectAdaptationSuggestionState,
  resetScheduleState,
  saveMafAdj,
  savePlanMode,
  saveScheduleState,
  setSleepScoreState,
  unlinkDeletedWorkoutState,
} from './scheduleStore.ts';
import { K5_KEY, loadK5, saveK5 } from './k5Store.ts';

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

test('loadScheduleState mengembalikan default saat kosong dan saat JSON di localStorage korup', () => {
  const initial = loadScheduleState();
  assert.deepEqual(initial.days, DEFAULT_SCHEDULE_STATE.days);
  assert.equal(initial.initialized, false);

  localStorage.setItem(SCHEDULE_KEY, '{rusak total');
  const fromCorrupt = loadScheduleState();
  assert.deepEqual(fromCorrupt.days, DEFAULT_SCHEDULE_STATE.days);
  assert.equal(fromCorrupt.initialized, false);

  localStorage.setItem(SCHEDULE_KEY, 'null');
  const fromNull = loadScheduleState();
  assert.deepEqual(fromNull.days, DEFAULT_SCHEDULE_STATE.days);
  assert.equal(fromNull.initialized, false);
});

test('saveScheduleState, sleepScore, sesi kustom, preset, dan reset tersimpan konsisten di localStorage', () => {
  let state = loadScheduleState();
  state = setSleepScoreState(state, '2026-11-20', 92);
  assert.equal(getSleepScoreForDate(state, '2026-11-20'), 92);
  assert.equal(localStorage.getItem('laju_sleep_score_v1'), null);
  assert.equal(DEFAULT_SLEEP_SCORE, null);
  assert.equal(getSleepScoreForDate(state, '2026-11-21'), null);

  state = setSleepScoreState(state, '2026-11-20', null);
  assert.equal(getSleepScoreForDate(state, '2026-11-20'), null);

  state = acceptAdaptationSuggestionState(state, 'speed1:high_load');
  assert.equal(loadScheduleState().adaptationDecisions?.['speed1:high_load'], 'accepted');
  state = rejectAdaptationSuggestionState(state, 'speed1:high_load');
  assert.equal(loadScheduleState().adaptationDecisions?.['speed1:high_load'], 'rejected');

  state = setSleepScoreState(state, '2026-11-20', 92);

  state = addCustomSessionState(state, {
    date: '2026-11-21',
    kind: 'recovery',
    name: 'Easy Pagi',
    distanceKm: 4,
    durationMin: 26,
  });
  saveScheduleState(state);

  const reloaded = loadScheduleState();
  assert.equal(reloaded.initialized, true);
  assert.equal(reloaded.sleepScores?.['2026-11-20'], 92);
  assert.equal(reloaded.customSessions?.length, 1);
  assert.equal(reloaded.customSessions?.[0].name, 'Easy Pagi');

  const preset = applyPresetTemplateState(reloaded, 'base5k', {
    todayIso: '2026-11-20',
    raceIso: '2026-12-20',
    maxHr: 188,
  });
  assert.equal(preset.customOnly, true);
  assert.ok((preset.customSessions?.length ?? 0) > 0);

  const cleared = clearAllSessionsState(preset);
  assert.equal(cleared.clearedByUser, true);
  assert.equal(loadScheduleState().clearedByUser, true);

  const reset = resetScheduleState(cleared);
  assert.equal(reset.clearedByUser, undefined);
  assert.equal(reset.shift, 0);
});

test('loadPlanMode/savePlanMode dan loadMafAdj/saveMafAdj melakukan round-trip & normalisasi nilai tidak valid', () => {
  assert.equal(loadPlanMode(), 'auto');
  savePlanMode('maf');
  assert.equal(loadPlanMode(), 'maf');
  localStorage.setItem(PLAN_MODE_KEY, 'tidak_valid');
  assert.equal(loadPlanMode(), 'auto');

  assert.equal(loadMafAdj(), 0);
  saveMafAdj(5);
  assert.equal(loadMafAdj(), 5);
  localStorage.setItem(MAF_ADJ_KEY, 'NaN');
  assert.equal(loadMafAdj(), 0);
});

test('loadK5 dan saveK5 menyimpan serta membaca waktu 5K dengan fallback null saat penyimpanan tidak tersedia', () => {
  assert.equal(loadK5(), null);
  saveK5('24:30');
  assert.equal(localStorage.getItem(K5_KEY), '24:30');
  assert.equal(loadK5(), '24:30');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('storage disabled');
    },
  });
  assert.equal(loadK5(), null);
  assert.doesNotThrow(() => saveK5('25:00'));
});

test('toggleDone benar-benar melepas status selesai hasil unggahan dan bertahan melewati reload localStorage', () => {
  let state = addCustomSessionState(loadScheduleState(), {
    date: '2026-12-10',
    kind: 'recovery',
    name: 'Easy Test',
    distanceKm: 4,
    durationMin: 30,
  });
  const session = state.customSessions?.[0];
  assert.ok(session);

  state = completeScheduleSessionState(state, session, '42', 1765350000000);
  assert.equal(state.done[session.id], true);
  assert.equal(state.sessionMeta?.[session.id]?.completedWorkoutId, '42');
  assert.equal(state.customSessions?.[0].status, 'completed');

  const unchecked = toggleDone(state, session.id, { currentlyCompleted: true });
  saveScheduleState(unchecked);
  const reloaded = loadScheduleState();
  assert.equal(reloaded.done[session.id], undefined);
  assert.equal(reloaded.sessionMeta?.[session.id]?.status, undefined);
  assert.equal(reloaded.sessionMeta?.[session.id]?.completedWorkoutId, undefined);
  assert.equal(reloaded.sessionMeta?.[session.id]?.manualUnchecked, true);
  assert.equal(reloaded.customSessions?.[0].status, undefined);
  assert.equal(reloaded.customSessions?.[0].completedWorkoutId, undefined);

  const rechecked = toggleDone(reloaded, session.id, { currentlyCompleted: false });
  assert.equal(rechecked.done[session.id], true);
  assert.equal(rechecked.sessionMeta?.[session.id]?.status, 'completed');
  assert.equal(rechecked.sessionMeta?.[session.id]?.manualUnchecked, undefined);
});

test('unlinkDeletedWorkoutState mereset sesi terkait saat workout dihapus atau memindahkan ke tautan pengganti', () => {
  let state = addCustomSessionState(loadScheduleState(), {
    date: '2026-12-10',
    kind: 'recovery',
    name: 'Easy Hapus',
    distanceKm: 5,
    durationMin: 35,
  });
  const session = state.customSessions?.[0];
  assert.ok(session);

  state = completeScheduleSessionState(state, session, '101', 1765350000000);
  state = {
    ...state,
    raceCheckpoints: [
      {
        id: 'cp-1',
        sessionId: session.id,
        role: 'checkpoint_tt',
        continuous: true,
        distanceKm: 5,
        targetPaceSecPerKm: 360,
        workoutId: '101',
        actualTimeSec: 1800,
        predictedTargetSec: 1800,
      },
    ],
  };
  saveScheduleState(state);

  const unlinked = unlinkDeletedWorkoutState('101', []);
  assert.equal(unlinked.changed, true);
  const reloaded = loadScheduleState();
  assert.equal(reloaded.done[session.id], undefined);
  assert.equal(reloaded.sessionMeta?.[session.id], undefined);
  assert.equal(reloaded.customSessions?.[0].status, undefined);
  assert.equal(reloaded.customSessions?.[0].completedWorkoutId, undefined);
  assert.equal(reloaded.raceCheckpoints?.[0].workoutId, null);

  // Jika masih ada workout lari pengganti yang tertaut ke sesi sama, tautan dipindahkan
  const completedAgain = completeScheduleSessionState(reloaded, session, '202', 1765350000000);
  const replaced = unlinkDeletedWorkoutState(
    '202',
    [
      {
        id: 303,
        date: 1765353600000,
        source: 'manual',
        workoutType: 'easy',
        distanceKm: 5,
        durationSec: 2100,
        avgPaceSecPerKm: 420,
        avgHr: 140,
        maxHr: 155,
        avgCadence: null,
        elevationGain: null,
        rpe: 4,
        laps: [],
        linkedScheduleId: session.id,
      },
    ],
    completedAgain,
  );
  assert.equal(replaced.changed, true);
  assert.equal(replaced.state.done[session.id], true);
  assert.equal(replaced.state.sessionMeta?.[session.id]?.completedWorkoutId, '303');
  assert.equal(replaced.state.customSessions?.[0].completedWorkoutId, '303');
});

