// Persistensi lokal kondisi tidur harian kanonis & read-compatible terhadap 3 sumber lama:
// 1. laju_schedule_v1.sleepScores (skor 1..100)
// 2. laju.daily_sleep_v2 ('cukup'|'kurang'|'pendek')
// 3. laju_schedule_v1.sleepHistory ('adequate'|'low'|'short')
// Tidak menghapus kunci lama agar rollback tetap aman.
import {
  buildSleepEntryFromCondition,
  buildSleepEntryFromHistory,
  buildSleepEntryFromScore,
  canonicalToSleepCondition,
  canonicalToSleepScore,
  canonicalToSleepStatus,
  isValidSleepCondition,
  isValidSleepStatus,
  resolveCanonicalSleepEntry,
  sleepConditionToCanonical,
  sleepScoreToCanonical,
} from '../engine/recovery/sleepModel.ts';
import type { IsoDate, SleepCondition, SleepEntry, SleepStatus } from '../engine/types.ts';

export const DAILY_SLEEP_STORAGE_KEY = 'laju.daily_sleep_v2';
export const LEGACY_SCHEDULE_STORAGE_KEY = 'laju_schedule_v1';

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof globalThis !== 'undefined') {
      const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
      if (ls) return ls;
    }
    return null;
  } catch {
    return null;
  }
}

function readJsonRecord(key: string): Record<string, unknown> | null {
  try {
    const storage = getStorage();
    if (!storage) return null;
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Baca entri tidur kanonis untuk `dateIso` secara read-compatible dari 3 sumber penyimpanan.
 * Prioritas konflik: timestamp terbaru (bila tersedia) → `sleepScores` > `daily_sleep_v2` > `sleepHistory`.
 * Bila tidak ada data valid di ketiga sumber, mengembalikan `{ date, status: 'unknown', score: null, source: 'none' }`.
 */
export function loadCanonicalSleepEntry(dateIso: IsoDate): SleepEntry {
  const candidates: Array<SleepEntry | null> = [];

  const dailyMap = readJsonRecord(DAILY_SLEEP_STORAGE_KEY);
  if (dailyMap) {
    const rawDaily = dailyMap[dateIso];
    if (isValidSleepCondition(rawDaily)) {
      candidates.push(buildSleepEntryFromCondition(dateIso, rawDaily));
    }
  }

  const sched = readJsonRecord(LEGACY_SCHEDULE_STORAGE_KEY);
  if (sched) {
    const scores = sched.sleepScores;
    if (scores && typeof scores === 'object' && !Array.isArray(scores)) {
      const rawScore = (scores as Record<string, unknown>)[dateIso];
      if (typeof rawScore === 'number' && Number.isFinite(rawScore)) {
        candidates.push(buildSleepEntryFromScore(dateIso, rawScore));
      }
    }
    const history = sched.sleepHistory;
    if (history && typeof history === 'object' && !Array.isArray(history)) {
      const rawHist = (history as Record<string, unknown>)[dateIso];
      if (isValidSleepStatus(rawHist)) {
        candidates.push(buildSleepEntryFromHistory(dateIso, rawHist));
      }
    }
  }

  return resolveCanonicalSleepEntry(dateIso, candidates);
}

/**
 * Baca seluruh riwayat tidur kanonis terurut per tanggal dari 3 sumber penyimpanan lama.
 */
export function loadCanonicalSleepHistory(): SleepEntry[] {
  const dateSet = new Set<IsoDate>();
  const dailyMap = readJsonRecord(DAILY_SLEEP_STORAGE_KEY);
  if (dailyMap) {
    for (const k of Object.keys(dailyMap)) dateSet.add(k);
  }
  const sched = readJsonRecord(LEGACY_SCHEDULE_STORAGE_KEY);
  if (sched) {
    const scores = sched.sleepScores;
    if (scores && typeof scores === 'object' && !Array.isArray(scores)) {
      for (const k of Object.keys(scores as Record<string, unknown>)) dateSet.add(k);
    }
    const history = sched.sleepHistory;
    if (history && typeof history === 'object' && !Array.isArray(history)) {
      for (const k of Object.keys(history as Record<string, unknown>)) dateSet.add(k);
    }
  }
  return [...dateSet]
    .sort()
    .map((d) => loadCanonicalSleepEntry(d))
    .filter((e) => e.status !== 'unknown');
}

/**
 * Baca kondisi tidur harian (`'cukup'|'kurang'|'pendek'|null`).
 * Tetap mengutamakan kunci `laju.daily_sleep_v2` bila tersedia, atau jatuh kembali secara
 * read-compatible ke `laju_schedule_v1.sleepScores` / `sleepHistory`.
 */
export function loadDailySleepCondition(dateIso: IsoDate): SleepCondition | null {
  try {
    const dailyMap = readJsonRecord(DAILY_SLEEP_STORAGE_KEY);
    if (dailyMap) {
      const val = dailyMap[dateIso];
      if (isValidSleepCondition(val)) return val;
    }
    const canonical = loadCanonicalSleepEntry(dateIso);
    return canonicalToSleepCondition(canonical.status);
  } catch {
    return null;
  }
}

/**
 * Sinkronkan `sleepHistory` & `sleepScores` di `laju_schedule_v1` (hanya bila key sudah ada)
 * agar penulisan harian tidak tertimpa balik oleh status bertolak belakang pada tanggal sama.
 * Skor numerik eksisting dipertahankan bila status kanonisnya sudah selaras.
 */
function syncLegacyScheduleSleep(storage: StorageLike, dateIso: IsoDate, condition: SleepCondition): void {
  const sched = readJsonRecord(LEGACY_SCHEDULE_STORAGE_KEY);
  if (!sched) return;
  const canonical = sleepConditionToCanonical(condition);
  const mappedHistory: SleepStatus | null = canonicalToSleepStatus(canonical);
  if (!mappedHistory) return;

  let changed = false;
  const nextHistory: Record<string, unknown> =
    sched.sleepHistory && typeof sched.sleepHistory === 'object' && !Array.isArray(sched.sleepHistory)
      ? { ...(sched.sleepHistory as Record<string, unknown>) }
      : {};
  if (nextHistory[dateIso] !== mappedHistory) {
    nextHistory[dateIso] = mappedHistory;
    sched.sleepHistory = nextHistory;
    changed = true;
  }

  const nextScores: Record<string, unknown> =
    sched.sleepScores && typeof sched.sleepScores === 'object' && !Array.isArray(sched.sleepScores)
      ? { ...(sched.sleepScores as Record<string, unknown>) }
      : {};
  const existingScore = nextScores[dateIso];
  const existingMatches =
    typeof existingScore === 'number' &&
    Number.isFinite(existingScore) &&
    sleepScoreToCanonical(existingScore) === canonical;
  if (!existingMatches) {
    const fallbackScore = canonicalToSleepScore(canonical);
    if (fallbackScore != null) {
      nextScores[dateIso] = fallbackScore;
      sched.sleepScores = nextScores;
      changed = true;
    }
  }

  if (changed) {
    storage.setItem(LEGACY_SCHEDULE_STORAGE_KEY, JSON.stringify(sched));
  }
}

export function saveDailySleepCondition(dateIso: IsoDate, condition: SleepCondition): void {
  try {
    const storage = getStorage();
    if (!storage) return;
    const map: Record<string, SleepCondition> = {};
    const parsed = readJsonRecord(DAILY_SLEEP_STORAGE_KEY);
    if (parsed) {
      for (const [k, v] of Object.entries(parsed)) {
        if (isValidSleepCondition(v)) map[k] = v;
      }
    }
    map[dateIso] = condition;
    const sortedKeys = Object.keys(map).sort().slice(-45);
    const trimmed: Record<string, SleepCondition> = {};
    for (const k of sortedKeys) trimmed[k] = map[k];
    storage.setItem(DAILY_SLEEP_STORAGE_KEY, JSON.stringify(trimmed));
    syncLegacyScheduleSleep(storage, dateIso, condition);
  } catch {
    // Abaikan jika penyimpanan lokal tidak tersedia
  }
}

export function removeDailySleepCondition(dateIso: IsoDate): void {
  try {
    const storage = getStorage();
    if (!storage) return;
    const parsed = readJsonRecord(DAILY_SLEEP_STORAGE_KEY);
    if (parsed) {
      const next: Record<string, SleepCondition> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (k !== dateIso && isValidSleepCondition(v)) next[k] = v;
      }
      if (Object.keys(next).length > 0) {
        storage.setItem(DAILY_SLEEP_STORAGE_KEY, JSON.stringify(next));
      } else {
        storage.removeItem(DAILY_SLEEP_STORAGE_KEY);
      }
    }
    const sched = readJsonRecord(LEGACY_SCHEDULE_STORAGE_KEY);
    if (sched) {
      let changed = false;
      if (sched.sleepHistory && typeof sched.sleepHistory === 'object' && !Array.isArray(sched.sleepHistory)) {
        const hist = { ...(sched.sleepHistory as Record<string, unknown>) };
        if (dateIso in hist) {
          delete hist[dateIso];
          sched.sleepHistory = hist;
          changed = true;
        }
      }
      if (sched.sleepScores && typeof sched.sleepScores === 'object' && !Array.isArray(sched.sleepScores)) {
        const scores = { ...(sched.sleepScores as Record<string, unknown>) };
        if (dateIso in scores) {
          delete scores[dateIso];
          sched.sleepScores = scores;
          changed = true;
        }
      }
      if (changed) {
        storage.setItem(LEGACY_SCHEDULE_STORAGE_KEY, JSON.stringify(sched));
      }
    }
  } catch {
    // Abaikan jika penyimpanan lokal tidak tersedia
  }
}
