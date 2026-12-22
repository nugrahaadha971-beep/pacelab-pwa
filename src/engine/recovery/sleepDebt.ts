// Perhitungan status utang tidur (sleep debt) 3 hari & 7 hari berbasis status tidur kanonis.
import { addDays } from '../dates.ts';
import type { CanonicalSleepStatus, IsoDate, SleepStatus } from '../types.ts';

export interface SleepDebtStatus {
  lowOrShortLast3Days: number;
  shortLast7Days: number;
  sleepDebtActive: boolean;
  chronicShortSleep: boolean;
}

/**
 * Hitung status utang tidur dari riwayat harian.
 * Status `'unknown'` / kosong tidak dihitung sebagai utang maupun sebagai `'adequate'`.
 */
export function computeSleepDebtStatus(
  sleepHistory: Readonly<Record<IsoDate, SleepStatus | CanonicalSleepStatus>> | undefined,
  refDateIso: IsoDate,
  overrideTodayStatus?: SleepStatus | CanonicalSleepStatus | null,
): SleepDebtStatus {
  const map: Record<IsoDate, SleepStatus | CanonicalSleepStatus> = { ...(sleepHistory ?? {}) };
  if (overrideTodayStatus && overrideTodayStatus !== 'unknown') {
    map[refDateIso] = overrideTodayStatus;
  }

  let lowOrShortLast3Days = 0;
  for (let d = 0; d < 3; d++) {
    const val = map[addDays(refDateIso, -d)];
    if (val === 'low' || val === 'short') lowOrShortLast3Days++;
  }

  let shortLast7Days = 0;
  for (let d = 0; d < 7; d++) {
    const val = map[addDays(refDateIso, -d)];
    if (val === 'short') shortLast7Days++;
  }

  return {
    lowOrShortLast3Days,
    shortLast7Days,
    sleepDebtActive: lowOrShortLast3Days >= 2,
    chronicShortSleep: shortLast7Days >= 3,
  };
}
