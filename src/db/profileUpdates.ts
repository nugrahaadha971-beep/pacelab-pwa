import type { HrMethod, RaceDistance, Sex, UserProfile } from '../analytics/types.ts';
import { parseDuration } from '../parsers/manual.ts';
import { isoFromRaceTs, isValidIso } from '../plans/scheduleDates.ts';

export interface ProfilePhysiologyPatch {
  age: number;
  restingHr: number;
  maxHr: number;
  hrMethod: HrMethod;
  sex: Sex;
}

export interface ProfileTargetPatch {
  targetDistance: RaceDistance;
  customDistanceKm?: number;
  targetRaceDate: number;
  targetTimeSec: number;
  weeklyTargetKm?: number;
  raceWeatherCondition?: 'cool' | 'humid_hot';
}

/**
 * Menggabungkan perubahan data fisiologis Profil tanpa pernah menimpa atau
 * mengosongkan 4 field target tersimpan (targetDistance, targetRaceDate,
 * targetTimeSec, weeklyTargetKm, customDistanceKm).
 */
export function mergeProfilePhysiology(
  existing: UserProfile | null | undefined,
  patch: ProfilePhysiologyPatch,
): UserProfile {
  const base: UserProfile = existing ?? {
    id: 'default',
    age: patch.age,
    restingHr: patch.restingHr,
    maxHr: patch.maxHr,
    hrMethod: patch.hrMethod,
    sex: patch.sex,
    targetDistance: '5K',
    targetRaceDate: 0,
    targetTimeSec: 40 * 60,
  };

  return {
    ...base,
    id: 'default',
    age: patch.age,
    restingHr: patch.restingHr,
    maxHr: patch.maxHr,
    hrMethod: patch.hrMethod,
    sex: patch.sex,
  };
}

/**
 * Menggabungkan perubahan 4 field target dari halaman/modal Target tanpa pernah
 * mengubah data fisiologis Profil (age, restingHr, maxHr, hrMethod, sex).
 */
export function mergeProfileTarget(
  existing: UserProfile,
  patch: ProfileTargetPatch,
): UserProfile {
  const { customDistanceKm: _oldCustom, weeklyTargetKm: _oldWeekly, ...rest } = existing;
  return {
    ...rest,
    id: 'default',
    targetDistance: patch.targetDistance,
    ...(patch.customDistanceKm != null && Number.isFinite(patch.customDistanceKm) && patch.customDistanceKm > 0
      ? { customDistanceKm: patch.customDistanceKm }
      : {}),
    targetRaceDate:
      Number.isFinite(patch.targetRaceDate) && patch.targetRaceDate > 0
        ? patch.targetRaceDate
        : 0,
    targetTimeSec: Math.round(patch.targetTimeSec),
    ...(patch.weeklyTargetKm != null && Number.isFinite(patch.weeklyTargetKm) && patch.weeklyTargetKm > 0
      ? { weeklyTargetKm: patch.weeklyTargetKm }
      : {}),
    ...(patch.raceWeatherCondition === 'cool' || patch.raceWeatherCondition === 'humid_hot'
      ? { raceWeatherCondition: patch.raceWeatherCondition }
      : {}),
  };
}

/**
 * Konversi input `<input type="date">` (YYYY-MM-DD) ke timestamp UTC tengah malam
 * agar aman dari pergeseran hari di zona waktu WIB (UTC+7) maupun zona lain.
 */
export function parseRaceDateInput(iso: string): number {
  const trimmed = iso.trim();
  if (!trimmed || !isValidIso(trimmed)) return 0;
  const [y, m, d] = trimmed.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Format timestamp lomba ke YYYY-MM-DD menggunakan getter UTC (pasangan parseRaceDateInput). */
export function formatRaceDateInput(ts: number): string {
  return Number.isFinite(ts) && ts > 0 ? isoFromRaceTs(ts) : '';
}

/** Parser input Target Waktu: menerima MM:SS (contoh 49:00) maupun HH:MM:SS (contoh 00:49:00 / 1:20:00). */
export function parseTargetTimeInput(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const sec = parseDuration(trimmed);
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return null;
  return sec;
}

/** Format detik Target Waktu agar konsisten dengan nilai tampil (MM:SS untuk < 1 jam, H:MM:SS untuk >= 1 jam). */
export function formatTargetTimeInput(totalSec: number): string {
  const safe = Number.isFinite(totalSec) ? Math.max(0, Math.round(totalSec)) : 0;
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
