import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadDailySleepCondition,
  removeDailySleepCondition,
  saveDailySleepCondition,
} from './dailySleepStore.ts';
import {
  hasWelcomedRaceDay,
  loadRaceChecklist,
  markRaceDayWelcomed,
  saveRaceChecklist,
} from './raceDayUiStore.ts';
import { loadK5, saveK5 } from './k5Store.ts';
import { loadShoes, saveShoes } from './shoeStore.ts';
import { loadMafAdj, loadPlanMode, loadScheduleState } from './scheduleStore.ts';
import { getActiveCustomProgramId, loadCustomProgramsLocal } from './customProgramStore.ts';

test('storage helpers aman saat localStorage/window tidak tersedia', () => {
  assert.equal(loadDailySleepCondition('2026-12-22'), null);
  assert.doesNotThrow(() => saveDailySleepCondition('2026-12-22', 'cukup'));
  assert.doesNotThrow(() => removeDailySleepCondition('2026-12-22'));

  assert.deepEqual(loadRaceChecklist('2026-12-22'), {});
  assert.doesNotThrow(() => saveRaceChecklist('2026-12-22', { shoes: true }));
  assert.equal(hasWelcomedRaceDay('2026-12-22'), false);
  assert.doesNotThrow(() => markRaceDayWelcomed('2026-12-22'));

  assert.equal(loadK5(), null);
  assert.doesNotThrow(() => saveK5('30:00'));

  assert.deepEqual(loadShoes(), []);
  assert.doesNotThrow(() => saveShoes([]));

  assert.equal(loadPlanMode(), 'auto');
  assert.equal(loadMafAdj(), 0);
  assert.equal(loadScheduleState().initialized, false);

  assert.deepEqual(loadCustomProgramsLocal(), []);
  assert.equal(getActiveCustomProgramId(), null);
});
