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
  isValidSleepCondition,
  isValidSleepStatus,
  resolveCanonicalSleepEntry,
} from '../engine/recovery/sleepModel.ts';
import type { IsoDate, SleepCondition, SleepEntry, SleepStatus } from '../engine/types.ts';

export const DAILY_SLEEP_STORAGE_KEY = 'laju.daily_sleep_v2';
export const LEGACY_SCHEDULE_STORAGE_KEY = 'laju_schedule_v1';

function readJsonRecord(key: string): Record<string, unknown> | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key);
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

export function saveDailySleepCondition(dateIso: IsoDate, condition: SleepCondition): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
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
    window.localStorage.setItem(DAILY_SLEEP_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Abaikan jika penyimpanan lokal tidak tersedia
  }
}

export function removeDailySleepCondition(dateIso: IsoDate): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const parsed = readJsonRecord(DAILY_SLEEP_STORAGE_KEY);
    if (!parsed) return;
    const next: Record<string, SleepCondition> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k !== dateIso && isValidSleepCondition(v)) next[k] = v;
    }
    if (Object.keys(next).length > 0) {
      window.localStorage.setItem(DAILY_SLEEP_STORAGE_KEY, JSON.stringify(next));
    } else {
      window.localStorage.removeItem(DAILY_SLEEP_STORAGE_KEY);
    }
  } catch {
    // Abaikan jika penyimpanan lokal tidak tersedia
  }
}
