// Model tidur kanonis tunggal (read-compatible dengan daily_sleep_v2, sleepScores, dan sleepHistory).
// Semantik tunggal: data kosong / null selalu direpresentasikan sebagai 'unknown' (bukan 'cukup'/'adequate').
import {
  SLEEP_LOW_THRESHOLD,
  SLEEP_MODERATE_ADAPT_THRESHOLD,
  SLEEP_PRIMA_THRESHOLD,
} from '../thresholds.ts';
import type {
  CanonicalSleepStatus,
  IsoDate,
  SleepCondition,
  SleepEntry,
  SleepEntrySource,
  SleepStatus,
} from '../types.ts';

export type { CanonicalSleepStatus, SleepCondition, SleepEntry, SleepEntrySource, SleepStatus };

/** Prioritas sumber tidur bila timestamp `updatedAt` tidak tersedia atau seri. */
export const SLEEP_SOURCE_PRIORITY: Record<SleepEntrySource, number> = {
  sleepScores: 3,
  daily_sleep_v2: 2,
  sleepHistory: 1,
  none: 0,
};

export function isValidSleepCondition(v: unknown): v is SleepCondition {
  return v === 'cukup' || v === 'kurang' || v === 'pendek';
}

export function isValidSleepStatus(v: unknown): v is SleepStatus {
  return v === 'adequate' || v === 'low' || v === 'short';
}

export function clampSleepScore(raw: number): number {
  return Math.max(1, Math.min(100, Math.round(raw)));
}

/**
 * Konversi `SleepCondition` (`'cukup'|'kurang'|'pendek'`) ke `CanonicalSleepStatus`.
 * Nilai `null`/`undefined`/invalid → `'unknown'`.
 */
export function sleepConditionToCanonical(
  cond: SleepCondition | null | undefined,
): CanonicalSleepStatus {
  if (cond === 'cukup') return 'adequate';
  if (cond === 'kurang') return 'low';
  if (cond === 'pendek') return 'short';
  return 'unknown';
}

/**
 * Konversi `SleepStatus` atau `SleepCondition` ke `CanonicalSleepStatus`.
 * Nilai `null`/`undefined`/invalid → `'unknown'`.
 */
export function sleepStatusToCanonical(
  status: SleepStatus | SleepCondition | CanonicalSleepStatus | null | undefined,
): CanonicalSleepStatus {
  if (status === 'adequate' || status === 'cukup') return 'adequate';
  if (status === 'low' || status === 'kurang') return 'low';
  if (status === 'short' || status === 'pendek') return 'short';
  return 'unknown';
}

/**
 * Konversi skor tidur numerik (`1..100`) ke `CanonicalSleepStatus`:
 * - `< SLEEP_LOW_THRESHOLD` (`< 60`) → `'short'` (pemulihan berat)
 * - `60..74` (`< SLEEP_MODERATE_ADAPT_THRESHOLD` = `75`) → `'low'` (adaptasi moderat)
 * - `>= 75` (`SLEEP_PRIMA_THRESHOLD` = `80` termasuk `'adequate'` / prima) → `'adequate'`
 * - `null`/`undefined`/non-finit → `'unknown'`
 */
export function sleepScoreToCanonical(
  score: number | null | undefined,
): CanonicalSleepStatus {
  if (score == null || !Number.isFinite(score)) return 'unknown';
  const clamped = clampSleepScore(score);
  if (clamped < SLEEP_LOW_THRESHOLD) return 'short';
  if (clamped < SLEEP_MODERATE_ADAPT_THRESHOLD) return 'low';
  return 'adequate';
}

/** Apakah skor tidur numerik tergolong prima (`>= SLEEP_PRIMA_THRESHOLD` = 80). */
export function isSleepScorePrima(score: number | null | undefined): boolean {
  return score != null && Number.isFinite(score) && clampSleepScore(score) >= SLEEP_PRIMA_THRESHOLD;
}

/** Konversi kanonis ke `SleepCondition` lama (`'unknown'` → `null`). */
export function canonicalToSleepCondition(status: CanonicalSleepStatus): SleepCondition | null {
  if (status === 'adequate') return 'cukup';
  if (status === 'low') return 'kurang';
  if (status === 'short') return 'pendek';
  return null;
}

/** Konversi kanonis ke `SleepStatus` lama (`'unknown'` → `null`). */
export function canonicalToSleepStatus(status: CanonicalSleepStatus): SleepStatus | null {
  if (status === 'adequate' || status === 'low' || status === 'short') return status;
  return null;
}

/** Skor tidur default untuk masing-masing status kanonis (`'unknown'` → `null`). */
export function canonicalToSleepScore(status: CanonicalSleepStatus): number | null {
  if (status === 'adequate') return 92;
  if (status === 'low') return 66;
  if (status === 'short') return 34;
  return null;
}

export function buildSleepEntryFromCondition(
  date: IsoDate,
  cond: SleepCondition | null | undefined,
  updatedAt?: number,
): SleepEntry | null {
  const status = sleepConditionToCanonical(cond);
  if (status === 'unknown') return null;
  return {
    date,
    status,
    score: canonicalToSleepScore(status),
    source: 'daily_sleep_v2',
    ...(updatedAt != null && Number.isFinite(updatedAt) ? { updatedAt } : {}),
  };
}

export function buildSleepEntryFromScore(
  date: IsoDate,
  score: number | null | undefined,
  updatedAt?: number,
): SleepEntry | null {
  const status = sleepScoreToCanonical(score);
  if (status === 'unknown' || score == null) return null;
  return {
    date,
    status,
    score: clampSleepScore(score),
    source: 'sleepScores',
    ...(updatedAt != null && Number.isFinite(updatedAt) ? { updatedAt } : {}),
  };
}

export function buildSleepEntryFromHistory(
  date: IsoDate,
  rawStatus: SleepStatus | null | undefined,
  updatedAt?: number,
): SleepEntry | null {
  const status = sleepStatusToCanonical(rawStatus);
  if (status === 'unknown') return null;
  return {
    date,
    status,
    score: canonicalToSleepScore(status),
    source: 'sleepHistory',
    ...(updatedAt != null && Number.isFinite(updatedAt) ? { updatedAt } : {}),
  };
}

/**
 * Resolver konflik lintas 3 sumber tidur pada tanggal yang sama:
 * 1. Bila kandidat memiliki `updatedAt` valid, timestamp terbaru menang.
 * 2. Bila tidak ada timestamp (atau sama), prioritas sumber berlaku:
 *    `sleepScores` > `daily_sleep_v2` > `sleepHistory`.
 * 3. Bila semua kosong/tidak valid, kembalikan `status: 'unknown'`, `score: null`, `source: 'none'`.
 */
export function resolveCanonicalSleepEntry(
  date: IsoDate,
  candidates: ReadonlyArray<SleepEntry | null | undefined>,
): SleepEntry {
  const valid = candidates.filter(
    (c): c is SleepEntry => c != null && c.status !== 'unknown' && c.source !== 'none',
  );
  if (valid.length === 0) {
    return { date, status: 'unknown', score: null, source: 'none' };
  }
  const hasAnyTimestamp = valid.some((c) => typeof c.updatedAt === 'number' && Number.isFinite(c.updatedAt));
  const sorted = [...valid].sort((a, b) => {
    if (hasAnyTimestamp) {
      const tsA = typeof a.updatedAt === 'number' && Number.isFinite(a.updatedAt) ? a.updatedAt : -Infinity;
      const tsB = typeof b.updatedAt === 'number' && Number.isFinite(b.updatedAt) ? b.updatedAt : -Infinity;
      if (tsB !== tsA) return tsB - tsA;
    }
    return SLEEP_SOURCE_PRIORITY[b.source] - SLEEP_SOURCE_PRIORITY[a.source];
  });
  return sorted[0];
}
