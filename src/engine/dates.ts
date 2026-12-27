// Utilitas tanggal kalender (YYYY-MM-DD) yang aman dari pergeseran zona waktu & DST.
import type { IsoDate } from './types.ts';

export type { IsoDate };

const DAY = 86_400_000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad2 = (n: number) => String(n).padStart(2, '0');

/** Indeks = Date.getUTCDay(): 0 Minggu … 6 Sabtu. */
export const WEEKDAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const;
export const WEEKDAY_LONG = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'] as const;

export function isValidIso(s: unknown): s is IsoDate {
  if (typeof s !== 'string') return false;
  const m = ISO_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export const dayNum = (iso: IsoDate): number => {
  const m = ISO_RE.exec(iso);
  if (!m) throw new Error(`Tanggal tidak valid: ${iso}`);
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY;
};

export const fromDayNum = (n: number): IsoDate => {
  const d = new Date(n * DAY);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
};

export const addDays = (iso: IsoDate, n: number): IsoDate => fromDayNum(dayNum(iso) + n);
export const weekdayOf = (iso: IsoDate): number => new Date(dayNum(iso) * DAY).getUTCDay();

/** Senin minggu yang memuat `iso`. */
export const getMondayIso = (iso: IsoDate): IsoDate => addDays(iso, -((weekdayOf(iso) + 6) % 7));

/** Konvensi tanggal lomba: WAJIB UTC (`getUTC*`) karena `<input type="date">` via `Date.parse('YYYY-MM-DD')` menyimpan UTC tengah malam; memakai getter lokal dapat menggeser tanggal di zona UTC+7/UTC-x. */
export const isoFromRaceTs = (ts: number): IsoDate => {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
};

/** Konvensi "hari ini" & tanggal sesi lari: WAJIB lokal (`getFullYear`/`getMonth`/`getDate`) agar sesuai tanggal kalender perangkat pengguna. */
export function isoFromLocal(ts: number): IsoDate {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Contoh: "Selasa, 17 Nov 2026". */
export function formatDateId(iso: IsoDate): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${WEEKDAY_LONG[weekdayOf(iso)]}, ${d} ${MONTH_SHORT[m - 1]} ${y}`;
}

/** Contoh: "17 Nov". */
export function formatDayMonth(iso: IsoDate): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]}`;
}

/** Contoh: "26 Nov 2026". */
export function formatDayMonthYear(iso: IsoDate): string {
  if (!isValidIso(iso)) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]} ${y}`;
}

export interface Remaining {
  daysRemaining: number;
  weeksRemaining: number;
}

/** daysRemaining = selisih hari kalender (target − hari ini); selalu bilangan bulat. */
export function remaining(raceIso: IsoDate, todayIso: IsoDate): Remaining {
  const daysRemaining = dayNum(raceIso) - dayNum(todayIso);
  return { daysRemaining, weeksRemaining: daysRemaining > 0 ? Math.ceil(daysRemaining / 7) : 0 };
}
