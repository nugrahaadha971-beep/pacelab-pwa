import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_LOCAL_KEYS,
  migrateLegacyLocalStorage,
  wipeLocalKeys,
} from './localKeys.ts';

test('ALL_LOCAL_KEYS mencakup kunci sepatu, jadwal, program kustom, K5, dan backup tanpa duplikat', () => {
  assert.equal(new Set(ALL_LOCAL_KEYS).size, ALL_LOCAL_KEYS.length);
  for (const required of [
    'laju_shoes_v1',
    'laju_shoe_v1',
    'laju_schedule_v1',
    'laju_plan_mode_v1',
    'laju_maf_adj_v1',
    'laju_k5_v1',
    'laju_last_backup_v1',
    'laju_custom_programs_v1',
    'laju_active_custom_program_v1',
    'laju_achievements_v1',
    'laju.daily_sleep_v2',
  ]) {
    assert.ok(ALL_LOCAL_KEYS.includes(required), `harus mencakup ${required}`);
  }
});

test('migrateLegacyLocalStorage memigrasikan kunci pacelab lama ke laju_* tanpa menimpa data baru yang sudah ada', () => {
  const store = new Map<string, string>([
    ['pacelab.schedule', '{"days":[2,4,6]}'],
    ['pacelab_shoes', '[{"id":"s1","name":"Peg 41"}]'],
    ['pacelab.k5', '00:24:30'],
    ['laju_k5_v1', '00:23:10'],
  ]);

  const count = migrateLegacyLocalStorage({
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  });

  assert.equal(count, 2);
  assert.equal(store.get('laju_schedule_v1'), '{"days":[2,4,6]}');
  assert.equal(store.get('laju_shoes_v1'), '[{"id":"s1","name":"Peg 41"}]');
  assert.equal(store.get('laju_k5_v1'), '00:23:10');
});

test('wipeLocalKeys menghapus seluruh kunci LAJU serta kunci dinamis raceday/tidur dan tetap berjalan pada Storage minimal', () => {
  const store = new Map<string, string>(ALL_LOCAL_KEYS.map((k) => [k, '1']));
  store.set('pacelab.schedule', 'old');
  store.set('laju_sleep_score_v1', '{"score":80}');
  store.set('laju.daily_sleep_v2', '{"2026-12-14":"kurang"}');
  store.set('laju.raceday.checklist.2026-12-20', '{"gear":true}');
  store.set('laju.raceday.welcomed.2026-12-20', '1');
  store.set('kunci_lain_bukan_laju', 'aman');
  let throwOnce = true;

  const failed = wipeLocalKeys({
    get length() {
      return store.size;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(k: string) {
      if (throwOnce && k === 'laju_shoes_v1') {
        throwOnce = false;
        throw new Error('terkunci');
      }
      store.delete(k);
    },
  });

  assert.equal(failed, 1);
  assert.equal(store.get('kunci_lain_bukan_laju'), 'aman');
  assert.equal(store.has('laju_schedule_v1'), false);
  assert.equal(store.has('laju_sleep_score_v1'), false);
  assert.equal(store.has('laju.daily_sleep_v2'), false);
  assert.equal(store.has('laju.raceday.checklist.2026-12-20'), false);
  assert.equal(store.has('laju.raceday.welcomed.2026-12-20'), false);
  assert.equal(store.has('pacelab.schedule'), false);
  assert.equal(store.has('laju_shoes_v1'), true);

  // Storage minimal tanpa length/key tetap aman tanpa throw
  const minimalDeleted: string[] = [];
  const minFailed = wipeLocalKeys({
    removeItem(k: string) {
      minimalDeleted.push(k);
    },
  });
  assert.equal(minFailed, 0);
  assert.ok(minimalDeleted.includes('laju.daily_sleep_v2'));
});
