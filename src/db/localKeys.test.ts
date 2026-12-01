import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_LOCAL_KEYS,
  migrateLegacyLocalStorage,
  wipeLocalKeys,
} from './localKeys.ts';

test('ALL_LOCAL_KEYS mencakup kunci Gemini, cache AI Coach, sepatu, jadwal, sleep score, K5, backup, tanpa duplikat', () => {
  assert.equal(new Set(ALL_LOCAL_KEYS).size, ALL_LOCAL_KEYS.length);
  for (const required of [
    'laju_gemini_api_key',
    'laju_gemini_model',
    'laju_ai_cache_v1',
    'laju_shoes_v1',
    'laju_shoe_v1',
    'laju_schedule_v1',
    'laju_sleep_score_v1',
    'laju_k5_v1',
    'laju_last_backup_v1',
  ]) {
    assert.ok(ALL_LOCAL_KEYS.includes(required), `harus mencakup ${required}`);
  }
});

test('migrateLegacyLocalStorage memigrasikan kunci pacelab lama ke laju_* tanpa menimpa data baru yang sudah ada', () => {
  const store = new Map<string, string>([
    ['pacelab_gemini_api_key', 'AIzaLegacyKey'],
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

  assert.equal(count, 3);
  assert.equal(store.get('laju_gemini_api_key'), 'AIzaLegacyKey');
  assert.equal(store.get('laju_schedule_v1'), '{"days":[2,4,6]}');
  assert.equal(store.get('laju_shoes_v1'), '[{"id":"s1","name":"Peg 41"}]');
  assert.equal(store.get('laju_k5_v1'), '00:23:10');
});

test('wipeLocalKeys menghapus seluruh kunci LAJU serta kunci lama dan tetap melanjutkan bila ada yang gagal', () => {
  const store = new Map<string, string>(ALL_LOCAL_KEYS.map((k) => [k, '1']));
  store.set('pacelab_gemini_api_key', 'old');
  store.set('kunci_lain_bukan_laju', 'aman');
  let throwOnce = true;

  const failed = wipeLocalKeys({
    removeItem(k: string) {
      if (throwOnce && k === 'laju_gemini_api_key') {
        throwOnce = false;
        throw new Error('terkunci');
      }
      store.delete(k);
    },
  });

  assert.equal(failed, 1);
  assert.equal(store.get('kunci_lain_bukan_laju'), 'aman');
  assert.equal(store.has('laju_ai_cache_v1'), false);
  assert.equal(store.has('pacelab_gemini_api_key'), false);
  assert.equal(store.has('laju_gemini_api_key'), true);
});
