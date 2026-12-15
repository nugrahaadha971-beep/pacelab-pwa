import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SCHEDULE_STATE, DEFAULT_SLEEP_SCORE } from './schedule.ts';
import {
  MAF_ADJ_KEY,
  PLAN_MODE_KEY,
  SCHEDULE_KEY,
  acceptAdaptationSuggestionState,
  addCustomSessionState,
  applyPresetTemplateState,
  clearAllSessionsState,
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
