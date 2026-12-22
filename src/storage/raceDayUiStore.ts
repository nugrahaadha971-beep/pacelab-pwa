// Persistensi lokal UI Hari H Lomba (checklist & penanda sambutan per tanggal lomba).

/** Prefix kunci localStorage untuk checklist interaktif per tanggal lomba. */
export const RACE_DAY_CHECKLIST_PREFIX = 'laju.raceday.checklist.';

export const getRaceDayChecklistKey = (raceDateIso: string): string =>
  `${RACE_DAY_CHECKLIST_PREFIX}${raceDateIso}`;

export function loadRaceChecklist(raceDateIso: string): Record<string, boolean> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(getRaceDayChecklistKey(raceDateIso));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveRaceChecklist(raceDateIso: string, checked: Record<string, boolean>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(getRaceDayChecklistKey(raceDateIso), JSON.stringify(checked));
  } catch {
    // Abaikan bila localStorage tidak tersedia.
  }
}

/** Prefix kunci localStorage agar pop-up sambutan Hari H otomatis tampil sekali per tanggal lomba. */
export const RACE_DAY_WELCOMED_PREFIX = 'laju.raceday.welcomed.';

export const getRaceDayWelcomedKey = (raceDateIso: string): string =>
  `${RACE_DAY_WELCOMED_PREFIX}${raceDateIso}`;

export function hasWelcomedRaceDay(raceDateIso: string): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(getRaceDayWelcomedKey(raceDateIso)) === '1';
  } catch {
    return false;
  }
}

export function markRaceDayWelcomed(raceDateIso: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(getRaceDayWelcomedKey(raceDateIso), '1');
  } catch {
    // Abaikan bila localStorage tidak tersedia.
  }
}
