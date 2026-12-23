import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_SLEEP_STORAGE_KEY,
  LEGACY_SCHEDULE_STORAGE_KEY,
  loadCanonicalSleepEntry,
  loadDailySleepCondition,
  removeDailySleepCondition,
  saveDailySleepCondition,
} from './dailySleepStore.ts';

function createMemoryWindow() {
  const store = new Map<string, string>();
  return {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
}

const origWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (origWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = origWindow;
  }
});

describe('dailySleepStore read-compatible & fallback aman', () => {
  it('aman saat window/localStorage tidak tersedia', () => {
    delete (globalThis as { window?: unknown }).window;
    assert.equal(loadDailySleepCondition('2026-12-22'), null);
    assert.deepEqual(loadCanonicalSleepEntry('2026-12-22'), {
      date: '2026-12-22',
      status: 'unknown',
      score: null,
      source: 'none',
    });
    assert.doesNotThrow(() => saveDailySleepCondition('2026-12-22', 'cukup'));
    assert.doesNotThrow(() => removeDailySleepCondition('2026-12-22'));
  });

  it('menangani JSON korup tanpa melempar error', () => {
    const win = createMemoryWindow();
    win.localStorage.setItem(DAILY_SLEEP_STORAGE_KEY, '{rusak');
    win.localStorage.setItem(LEGACY_SCHEDULE_STORAGE_KEY, 'not-json');
    (globalThis as { window?: unknown }).window = win;

    assert.equal(loadDailySleepCondition('2026-12-22'), null);
    assert.equal(loadCanonicalSleepEntry('2026-12-22').status, 'unknown');
    assert.doesNotThrow(() => removeDailySleepCondition('2026-12-22'));
  });

  it('membaca read-compatible lintas 3 kunci lama & menghapus entri daily_sleep_v2 dengan aman', () => {
    const win = createMemoryWindow();
    win.localStorage.setItem(
      LEGACY_SCHEDULE_STORAGE_KEY,
      JSON.stringify({
        sleepScores: { '2026-12-20': 82 },
        sleepHistory: { '2026-12-19': 'short', '2026-12-20': 'short' },
      }),
    );
    (globalThis as { window?: unknown }).window = win;

    // Prioritas sleepScores > sleepHistory
    const e20 = loadCanonicalSleepEntry('2026-12-20');
    assert.equal(e20.source, 'sleepScores');
    assert.equal(e20.status, 'adequate');
    assert.equal(e20.score, 82);

    // Fallback ke sleepHistory bila hanya itu yang tersedia
    const e19 = loadCanonicalSleepEntry('2026-12-19');
    assert.equal(e19.source, 'sleepHistory');
    assert.equal(e19.status, 'short');
    assert.equal(loadDailySleepCondition('2026-12-19'), 'pendek');

    // Simpan & hapus pada daily_sleep_v2 tidak menghapus kunci lama
    saveDailySleepCondition('2026-12-21', 'kurang');
    assert.equal(loadDailySleepCondition('2026-12-21'), 'kurang');
    removeDailySleepCondition('2026-12-21');
    assert.equal(loadDailySleepCondition('2026-12-21'), null);
    assert.equal(loadCanonicalSleepEntry('2026-12-20').source, 'sleepScores');
  });

  it('saveDailySleepCondition menyinkronkan laju_schedule_v1 yang sudah ada tanpa status bertolak belakang', () => {
    const win = createMemoryWindow();
    win.localStorage.setItem(
      LEGACY_SCHEDULE_STORAGE_KEY,
      JSON.stringify({
        sleepScores: { '2026-12-20': 40 },
        sleepHistory: { '2026-12-20': 'short' },
      }),
    );
    (globalThis as { window?: unknown }).window = win;

    saveDailySleepCondition('2026-12-20', 'cukup');
    const schedAfter = JSON.parse(win.localStorage.getItem(LEGACY_SCHEDULE_STORAGE_KEY) || '{}');
    assert.equal(schedAfter.sleepHistory['2026-12-20'], 'adequate');
    assert.equal(schedAfter.sleepScores['2026-12-20'], 92);
    assert.equal(loadCanonicalSleepEntry('2026-12-20').status, 'adequate');
  });

  it('saveDailySleepCondition mempertahankan skor numerik eksisting bila status kanonis selaras', () => {
    const win = createMemoryWindow();
    win.localStorage.setItem(
      LEGACY_SCHEDULE_STORAGE_KEY,
      JSON.stringify({
        sleepScores: { '2026-12-20': 84 },
        sleepHistory: { '2026-12-20': 'adequate' },
      }),
    );
    (globalThis as { window?: unknown }).window = win;

    saveDailySleepCondition('2026-12-20', 'cukup');
    const schedAfter = JSON.parse(win.localStorage.getItem(LEGACY_SCHEDULE_STORAGE_KEY) || '{}');
    assert.equal(schedAfter.sleepScores['2026-12-20'], 84);
    assert.equal(loadCanonicalSleepEntry('2026-12-20').score, 84);
  });
});
