// Tiga preset program bawaan 6 minggu berbasis polarisasi 80:20 (Senin & Kamis libur, Minggu ke-4 Deload).
import type {
  CustomDaySession,
  CustomProgram,
  CustomProgramLevel,
  CustomProgramWeek,
} from './customProgramModel.ts';
import { DAY_LABEL_ID, DEFAULT_REST_DAYS, makeDefaultRestDay } from './customProgramModel.ts';
import type { IsoDate } from './scheduleDates.ts';

export interface Preset8020Definition {
  id: 'beginner_80_20' | 'intermediate_80_20' | 'advanced_80_20';
  name: string;
  shortLabel: string;
  level: Exclude<CustomProgramLevel, 'custom'>;
  goalType: CustomProgram['goalType'];
  tagline: string;
  volumeRangeKm: readonly [number, number];
  longRunRangeKm: readonly [number, number] | null;
  hrZoneLow: readonly [number, number];
  hrZoneHigh: readonly [number, number];
  paceRangeLowSecPerKm: readonly [number, number];
  paceRangeHighSecPerKm: readonly [number, number];
  restDays: number[];
  totalWeeks: number;
  weeks: CustomProgramWeek[];
}

const restMon = (): CustomDaySession => makeDefaultRestDay(1);
const restThu = (): CustomDaySession => makeDefaultRestDay(4);

function day(
  dayOfWeek: CustomDaySession['dayOfWeek'],
  sessionType: Exclude<CustomDaySession['sessionType'], 'rest'>,
  title: string,
  distanceKm: number,
  durationMin: number,
  hr: [number, number],
  pace: [number, number],
  extra?: { repeatCount?: number; workSec?: number; recoverSec?: number; notes?: string },
): CustomDaySession {
  return {
    dayOfWeek,
    dayLabel: DAY_LABEL_ID[dayOfWeek],
    sessionType,
    title,
    distanceKm: Math.round(distanceKm * 10) / 10,
    durationMin: Math.round(durationMin),
    repeatCount: extra?.repeatCount ?? null,
    workSec: extra?.workSec ?? null,
    recoverSec: extra?.recoverSec ?? null,
    targetHrMin: hr[0],
    targetHrMax: hr[1],
    targetPaceMinSecPerKm: pace[0],
    targetPaceMaxSecPerKm: pace[1],
    ...(extra?.notes ? { notes: extra.notes } : {}),
  };
}

// ── 1. BEGINNER 80:20 (15–22 km/minggu, Run-Walk Z1–Z2 ≤ 142 bpm, Quality Z3–Z4 152–168 bpm) ──

const BEG_LOW_HR: [number, number] = [115, 142];
const BEG_HIGH_HR: [number, number] = [152, 168];
const BEG_LOW_PACE: [number, number] = [555, 720]; // 09:15–12:00 /km
const BEG_HIGH_PACE: [number, number] = [435, 495]; // 07:15–08:15 /km

export const BEGINNER_80_20: Preset8020Definition = {
  id: 'beginner_80_20',
  name: 'Pemula 80:20 (Run-Walk Fondasi)',
  shortLabel: 'Pemula 80:20',
  level: 'beginner',
  goalType: 'fitness',
  tagline: 'Run-walk Z1–Z2 (≤ 142 bpm, ~09:15–12:00/km) & interval Z3–Z4 (152–168 bpm), 15–22 km/minggu.',
  volumeRangeKm: [15, 22],
  longRunRangeKm: [4.2, 6.2],
  hrZoneLow: BEG_LOW_HR,
  hrZoneHigh: BEG_HIGH_HR,
  paceRangeLowSecPerKm: BEG_LOW_PACE,
  paceRangeHighSecPerKm: BEG_HIGH_PACE,
  restDays: [...DEFAULT_REST_DAYS],
  totalWeeks: 6,
  weeks: [
    // M1: 2.8 + 2.5 + 3.2 + 4.2 + 2.3 = 15.0 km
    {
      weekNumber: 1,
      theme: 'Fondasi Run-Walk & Kontrol HR ≤ 142 bpm',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: 5×(60dtk Z3–4 / 120dtk Jalan)', 2.8, 25, BEG_HIGH_HR, BEG_HIGH_PACE, { repeatCount: 5, workSec: 60, recoverSec: 120, notes: 'Stimulus 20% Z3–Z4 terkontrol.' }),
        day(3, 'run_walk', 'Easy 80%: Run-Walk 6×(1m Jog / 2m Jalan)', 2.5, 26, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 6, workSec: 60, recoverSec: 120 }),
        restThu(),
        day(5, 'run_walk', 'Easy 80%: Run-Walk 7×(1m Jog / 90dtk Jalan)', 3.2, 30, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 7, workSec: 60, recoverSec: 90 }),
        day(6, 'long_run', 'Long Run-Walk 80% Z1–Z2', 4.2, 42, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 9, workSec: 90, recoverSec: 120 }),
        day(0, 'recovery', 'Recovery Walk & Jog Ringan', 2.3, 25, [108, 132], [600, 720]),
      ],
    },
    // M2: 3.2 + 2.8 + 3.8 + 4.7 + 2.5 = 17.0 km
    {
      weekNumber: 2,
      theme: 'Perpanjang Fase Joging Z2',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: 6×(60dtk Z3–4 / 120dtk Jalan)', 3.2, 28, BEG_HIGH_HR, BEG_HIGH_PACE, { repeatCount: 6, workSec: 60, recoverSec: 120 }),
        day(3, 'run_walk', 'Easy 80%: Run-Walk 6×(90dtk Jog / 2m Jalan)', 2.8, 28, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 6, workSec: 90, recoverSec: 120 }),
        restThu(),
        day(5, 'run_walk', 'Easy 80%: Run-Walk 7×(90dtk Jog / 90dtk Jalan)', 3.8, 34, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 7, workSec: 90, recoverSec: 90 }),
        day(6, 'long_run', 'Long Run-Walk 80% Z2', 4.7, 46, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 10, workSec: 90, recoverSec: 90 }),
        day(0, 'recovery', 'Recovery Run-Walk Santai', 2.5, 25, [108, 132], [600, 720]),
      ],
    },
    // M3: 3.6 + 3.4 + 4.4 + 5.3 + 2.8 = 19.5 km
    {
      weekNumber: 3,
      theme: 'Progresi Durasi Aerobik 80:20',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: 6×(90dtk Z3–4 / 120dtk Jalan)', 3.6, 30, BEG_HIGH_HR, BEG_HIGH_PACE, { repeatCount: 6, workSec: 90, recoverSec: 120 }),
        day(3, 'run_walk', 'Easy 80%: Run-Walk 6×(2m Jog / 90dtk Jalan)', 3.4, 32, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 6, workSec: 120, recoverSec: 90 }),
        restThu(),
        day(5, 'run_walk', 'Easy 80%: Run-Walk 7×(2m Jog / 90dtk Jalan)', 4.4, 40, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 7, workSec: 120, recoverSec: 90 }),
        day(6, 'long_run', 'Long Run-Walk 80% Z2', 5.3, 52, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 9, workSec: 150, recoverSec: 90 }),
        day(0, 'recovery', 'Recovery Walk & Easy Jog', 2.8, 28, [108, 132], [585, 700]),
      ],
    },
    // M4 Deload: 2.5 + 2.3 + 3.0 + 3.7 + 2.0 = 13.5 km
    {
      weekNumber: 4,
      theme: 'Minggu ke-4 Deload (Serap Adaptasi)',
      isDeload: true,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality Deload: 4×(60dtk Z3–4 / 120dtk Jalan)', 2.5, 22, [150, 162], BEG_HIGH_PACE, { repeatCount: 4, workSec: 60, recoverSec: 120, notes: 'Minggu Deload: kurangi volume tanpa memaksa pace.' }),
        day(3, 'recovery', 'Recovery Easy Deload', 2.3, 24, [110, 134], BEG_LOW_PACE),
        restThu(),
        day(5, 'run_walk', 'Easy Deload: 5×(90dtk Jog / 2m Jalan)', 3.0, 28, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 5, workSec: 90, recoverSec: 120 }),
        day(6, 'long_run', 'Long Deload Run-Walk 80%', 3.7, 36, [115, 138], BEG_LOW_PACE),
        day(0, 'recovery', 'Recovery Walk 20 Menit', 2.0, 20, [105, 126], [620, 720]),
      ],
    },
    // M5: 3.8 + 3.7 + 4.8 + 5.7 + 3.0 = 21.0 km
    {
      weekNumber: 5,
      theme: 'Pembangunan Stamina 3 Menit Jog',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: 5×(2m Z3–4 / 2m Jalan)', 3.8, 32, BEG_HIGH_HR, BEG_HIGH_PACE, { repeatCount: 5, workSec: 120, recoverSec: 120 }),
        day(3, 'run_walk', 'Easy 80%: Run-Walk 5×(3m Jog / 2m Jalan)', 3.7, 35, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 5, workSec: 180, recoverSec: 120 }),
        restThu(),
        day(5, 'run_walk', 'Easy 80%: Run-Walk 6×(3m Jog / 90dtk Jalan)', 4.8, 43, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 6, workSec: 180, recoverSec: 90 }),
        day(6, 'long_run', 'Long Run-Walk 80% Puncak', 5.7, 55, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 7, workSec: 210, recoverSec: 90 }),
        day(0, 'recovery', 'Recovery Easy Jog', 3.0, 28, [112, 136], [580, 690]),
      ],
    },
    // M6: 4.0 + 3.9 + 5.0 + 6.1 + 3.0 = 22.0 km
    {
      weekNumber: 6,
      theme: 'Uji Efisiensi Aerobik 80:20',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: 6×(90dtk Z3–4 / 90dtk Jalan)', 4.0, 32, BEG_HIGH_HR, BEG_HIGH_PACE, { repeatCount: 6, workSec: 90, recoverSec: 90 }),
        day(3, 'run_walk', 'Easy 80%: Run-Walk 4×(5m Jog / 90dtk Jalan)', 3.9, 36, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 4, workSec: 300, recoverSec: 90 }),
        restThu(),
        day(5, 'run_walk', 'Easy 80%: Run-Walk 5×(4m Jog / 90dtk Jalan)', 5.0, 44, BEG_LOW_HR, BEG_LOW_PACE, { repeatCount: 5, workSec: 240, recoverSec: 90 }),
        day(6, 'long_run', 'Tes Efisiensi Long Run-Walk Z2', 6.1, 58, [120, 142], [555, 660], { notes: 'Evaluasi efisiensi aerobik di akhir siklus.' }),
        day(0, 'recovery', 'Recovery Santai Penutup Siklus', 3.0, 28, [110, 134], [585, 700]),
      ],
    },
  ],
};

// ── 2. INTERMEDIATE 80:20 (24–34 km/minggu, Z2 125–145 bpm + strides, Quality 162–178 bpm, LR 6–8.5 km) ──

const INT_LOW_HR: [number, number] = [125, 145];
const INT_HIGH_HR: [number, number] = [162, 178];
const INT_LOW_PACE: [number, number] = [435, 495]; // 07:15–08:15 /km
const INT_HIGH_PACE: [number, number] = [340, 375]; // 05:40–06:15 /km

export const INTERMEDIATE_80_20: Preset8020Definition = {
  id: 'intermediate_80_20',
  name: 'Menengah 80:20 (Nonstop Z2 + Cruise Tempo)',
  shortLabel: 'Menengah 80:20',
  level: 'intermediate',
  goalType: '5k',
  tagline: 'Lari nonstop Z2 (125–145 bpm, ~07:15–08:15/km) + strides, Cruise Tempo & 400–800m (162–178 bpm), 24–34 km/minggu.',
  volumeRangeKm: [24, 34],
  longRunRangeKm: [6.0, 8.5],
  hrZoneLow: INT_LOW_HR,
  hrZoneHigh: INT_HIGH_HR,
  paceRangeLowSecPerKm: INT_LOW_PACE,
  paceRangeHighSecPerKm: INT_HIGH_PACE,
  restDays: [...DEFAULT_REST_DAYS],
  totalWeeks: 6,
  weeks: [
    // M1: 4.5 + 4.5 + 5.0 + 6.0 + 4.0 = 24.0 km
    {
      weekNumber: 1,
      theme: 'Adaptasi Lari Nonstop Z2 & Cruise Tempo',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: Interval 6×400m Z4', 4.5, 34, INT_HIGH_HR, INT_HIGH_PACE, { repeatCount: 6, workSec: 110, recoverSec: 90, notes: 'Pemanasan 10m, 6×400m terkontrol, pendinginan 8m.' }),
        day(3, 'easy_z2', 'Easy Z2 Nonstop + 4×20dtk Strides', 4.5, 35, INT_LOW_HR, INT_LOW_PACE, { notes: 'Lari nonstop santai, akhiri 4 strides rileks.' }),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Aerobik Stabil', 5.0, 38, INT_LOW_HR, INT_LOW_PACE),
        day(6, 'long_run', 'Long Run Z2 Dasar', 6.0, 48, INT_LOW_HR, [445, 505]),
        day(0, 'recovery', 'Recovery Easy Z1–Z2', 4.0, 32, [118, 138], [465, 520]),
      ],
    },
    // M2: 5.5 + 5.0 + 5.5 + 7.0 + 4.5 = 27.5 km
    {
      weekNumber: 2,
      theme: 'Penguatan Cruise Tempo & Strides',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'tempo', 'Quality 20%: Cruise Tempo 2×8 Menit', 5.5, 38, INT_HIGH_HR, INT_HIGH_PACE, { repeatCount: 2, workSec: 480, recoverSec: 120 }),
        day(3, 'easy_z2', 'Easy Z2 + 4×20dtk Strides', 5.0, 38, INT_LOW_HR, INT_LOW_PACE),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Aerobik', 5.5, 42, INT_LOW_HR, INT_LOW_PACE),
        day(6, 'long_run', 'Long Run Z2 Progresif Halus', 7.0, 55, INT_LOW_HR, [440, 500]),
        day(0, 'recovery', 'Recovery Jog Z1–Z2', 4.5, 36, [118, 138], [465, 520]),
      ],
    },
    // M3: 6.0 + 5.5 + 6.5 + 8.0 + 5.0 = 31.0 km
    {
      weekNumber: 3,
      theme: 'Volume Menengah & Interval 600–800m',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: 5×600m (162–178 bpm)', 6.0, 42, INT_HIGH_HR, INT_HIGH_PACE, { repeatCount: 5, workSec: 150, recoverSec: 105 }),
        day(3, 'easy_z2', 'Easy Z2 + 5×20dtk Strides', 5.5, 42, INT_LOW_HR, INT_LOW_PACE),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Steady', 6.5, 50, INT_LOW_HR, INT_LOW_PACE),
        day(6, 'long_run', 'Long Run Z2 8 km', 8.0, 62, INT_LOW_HR, [440, 500]),
        day(0, 'recovery', 'Recovery Easy Z1–Z2', 5.0, 40, [118, 138], [465, 520]),
      ],
    },
    // M4 Deload: 4.5 + 3.5 + 4.0 + 5.5 + 3.5 = 21.0 km
    {
      weekNumber: 4,
      theme: 'Minggu ke-4 Deload (Pemulihan Struktur)',
      isDeload: true,
      days: [
        restMon(),
        day(2, 'tempo', 'Quality Deload: 3×5 Menit Tempo Ringan', 4.5, 32, [156, 170], INT_HIGH_PACE, { repeatCount: 3, workSec: 300, recoverSec: 120 }),
        day(3, 'recovery', 'Recovery Easy Z1–Z2', 3.5, 28, [118, 136], [465, 520]),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Ringan', 4.0, 32, INT_LOW_HR, INT_LOW_PACE),
        day(6, 'long_run', 'Long Run Deload 5.5 km', 5.5, 43, [122, 142], INT_LOW_PACE),
        day(0, 'recovery', 'Recovery Jog 28 Menit', 3.5, 28, [116, 136], [465, 525]),
      ],
    },
    // M5: 6.5 + 6.0 + 7.5 + 8.5 + 5.5 = 34.0 km
    {
      weekNumber: 5,
      theme: 'Puncak Siklus Menengah (34 km)',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: 5×800m Z4 (162–178 bpm)', 6.5, 45, INT_HIGH_HR, INT_HIGH_PACE, { repeatCount: 5, workSec: 210, recoverSec: 120 }),
        day(3, 'easy_z2', 'Easy Z2 + 5×20dtk Strides', 6.0, 46, INT_LOW_HR, INT_LOW_PACE),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Aerobik', 7.5, 56, INT_LOW_HR, INT_LOW_PACE),
        day(6, 'long_run', 'Long Run Puncak 8.5 km', 8.5, 66, INT_LOW_HR, [435, 495]),
        day(0, 'recovery', 'Recovery Easy Z1–Z2', 5.5, 43, [118, 138], [460, 515]),
      ],
    },
    // M6: 6.0 + 5.5 + 7.0 + 8.0 + 5.0 = 31.5 km
    {
      weekNumber: 6,
      theme: 'Konsolidasi & Evaluasi EF Z2',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'tempo', 'Quality 20%: Cruise Tempo 2×10 Menit', 6.0, 42, INT_HIGH_HR, INT_HIGH_PACE, { repeatCount: 2, workSec: 600, recoverSec: 120 }),
        day(3, 'easy_z2', 'Easy Z2 + 4×20dtk Strides', 5.5, 42, INT_LOW_HR, INT_LOW_PACE),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Kontrol HR', 7.0, 53, INT_LOW_HR, INT_LOW_PACE),
        day(6, 'long_run', 'Long Run Evaluasi 8.0 km', 8.0, 62, INT_LOW_HR, INT_LOW_PACE),
        day(0, 'recovery', 'Recovery Easy Penutup', 5.0, 39, [118, 138], [460, 515]),
      ],
    },
  ],
};

// ── 3. ADVANCED 80:20 (36–50 km/minggu, Z2 128–146 bpm, VO2max & Threshold 168–186 bpm, LR 9–13 km) ──

const ADV_LOW_HR: [number, number] = [128, 146];
const ADV_HIGH_HR: [number, number] = [168, 186];
const ADV_LOW_PACE: [number, number] = [390, 450]; // 06:30–07:30 /km
const ADV_HIGH_PACE: [number, number] = [305, 345]; // 05:05–05:45 /km

export const ADVANCED_80_20: Preset8020Definition = {
  id: 'advanced_80_20',
  name: 'Lanjut 80:20 (VO2max & Threshold 50 km)',
  shortLabel: 'Lanjut 80:20',
  level: 'advanced',
  goalType: '10k',
  tagline: 'Easy Z2 (128–146 bpm, ~06:30–07:30/km), VO2max 800–1200m & Threshold (168–186 bpm), Long Run 9–13 km, 36–50 km/minggu.',
  volumeRangeKm: [36, 50],
  longRunRangeKm: [9.0, 13.0],
  hrZoneLow: ADV_LOW_HR,
  hrZoneHigh: ADV_HIGH_HR,
  paceRangeLowSecPerKm: ADV_LOW_PACE,
  paceRangeHighSecPerKm: ADV_HIGH_PACE,
  restDays: [...DEFAULT_REST_DAYS],
  totalWeeks: 6,
  weeks: [
    // M1: 7.0 + 6.5 + 7.5 + 9.0 + 6.0 = 36.0 km
    {
      weekNumber: 1,
      theme: 'Fondasi Volume 36 km & VO2max 800m',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: VO2max 5×800m (168–186 bpm)', 7.0, 44, ADV_HIGH_HR, ADV_HIGH_PACE, { repeatCount: 5, workSec: 185, recoverSec: 120 }),
        day(3, 'easy_z2', 'Easy Z2 + 4×20dtk Strides', 6.5, 45, ADV_LOW_HR, ADV_LOW_PACE),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Aerobik Steady', 7.5, 52, ADV_LOW_HR, ADV_LOW_PACE),
        day(6, 'long_run', 'Long Run Z2 9.0 km', 9.0, 63, ADV_LOW_HR, ADV_LOW_PACE),
        day(0, 'recovery', 'Recovery Easy Z1–Z2', 6.0, 44, [120, 140], [420, 465]),
      ],
    },
    // M2: 8.0 + 7.0 + 8.5 + 10.5 + 7.0 = 41.0 km
    {
      weekNumber: 2,
      theme: 'Threshold Kontinu & Daya Tahan Aerobik',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'tempo', 'Quality 20%: Threshold 3×8 Menit (168–186 bpm)', 8.0, 48, ADV_HIGH_HR, ADV_HIGH_PACE, { repeatCount: 3, workSec: 480, recoverSec: 120 }),
        day(3, 'easy_z2', 'Easy Z2 + 5×20dtk Strides', 7.0, 49, ADV_LOW_HR, ADV_LOW_PACE),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Aerobik', 8.5, 58, ADV_LOW_HR, ADV_LOW_PACE),
        day(6, 'long_run', 'Long Run Z2 10.5 km', 10.5, 72, ADV_LOW_HR, ADV_LOW_PACE),
        day(0, 'recovery', 'Recovery Easy Z1–Z2', 7.0, 50, [120, 140], [420, 465]),
      ],
    },
    // M3: 9.0 + 8.0 + 9.5 + 12.0 + 7.5 = 46.0 km
    {
      weekNumber: 3,
      theme: 'VO2max 1000m & Long Run 12 km',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: VO2max 5×1000m (168–186 bpm)', 9.0, 52, ADV_HIGH_HR, ADV_HIGH_PACE, { repeatCount: 5, workSec: 230, recoverSec: 120 }),
        day(3, 'easy_z2', 'Easy Z2 + 6×20dtk Strides', 8.0, 55, ADV_LOW_HR, ADV_LOW_PACE),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Steady', 9.5, 65, ADV_LOW_HR, ADV_LOW_PACE),
        day(6, 'long_run', 'Long Run Z2 12.0 km', 12.0, 82, ADV_LOW_HR, ADV_LOW_PACE),
        day(0, 'recovery', 'Recovery Easy Z1–Z2', 7.5, 53, [120, 140], [420, 465]),
      ],
    },
    // M4 Deload: 6.0 + 5.5 + 6.5 + 8.5 + 5.5 = 32.0 km
    {
      weekNumber: 4,
      theme: 'Minggu ke-4 Deload (Pemulihan Superkompensasi)',
      isDeload: true,
      days: [
        restMon(),
        day(2, 'tempo', 'Quality Deload: 3×5 Menit Threshold Terkontrol', 6.0, 38, [162, 178], ADV_HIGH_PACE, { repeatCount: 3, workSec: 300, recoverSec: 120 }),
        day(3, 'recovery', 'Recovery Easy Deload', 5.5, 39, [120, 138], [420, 465]),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Ringan', 6.5, 45, ADV_LOW_HR, ADV_LOW_PACE),
        day(6, 'long_run', 'Long Run Deload 8.5 km', 8.5, 59, [125, 143], ADV_LOW_PACE),
        day(0, 'recovery', 'Recovery Santai 40 Menit', 5.5, 40, [118, 138], [420, 470]),
      ],
    },
    // M5: 9.5 + 9.0 + 10.5 + 13.0 + 8.0 = 50.0 km
    {
      weekNumber: 5,
      theme: 'Puncak Siklus Lanjut (50 km, LR 13 km)',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'quality_8020', 'Quality 20%: VO2max 4×1200m (168–186 bpm)', 9.5, 54, ADV_HIGH_HR, ADV_HIGH_PACE, { repeatCount: 4, workSec: 280, recoverSec: 135 }),
        day(3, 'easy_z2', 'Easy Z2 + 6×20dtk Strides', 9.0, 62, ADV_LOW_HR, ADV_LOW_PACE),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Aerobik', 10.5, 72, ADV_LOW_HR, ADV_LOW_PACE),
        day(6, 'long_run', 'Long Run Puncak 13.0 km', 13.0, 88, ADV_LOW_HR, ADV_LOW_PACE),
        day(0, 'recovery', 'Recovery Easy Z1–Z2', 8.0, 56, [120, 140], [415, 460]),
      ],
    },
    // M6: 8.5 + 7.5 + 9.5 + 11.5 + 7.5 = 44.5 km
    {
      weekNumber: 6,
      theme: 'Taper Ringan & Uji Efisiensi Threshold',
      isDeload: false,
      days: [
        restMon(),
        day(2, 'tempo', 'Quality 20%: Threshold 25 Menit Stabil', 8.5, 50, ADV_HIGH_HR, ADV_HIGH_PACE),
        day(3, 'easy_z2', 'Easy Z2 + 4×20dtk Strides', 7.5, 51, ADV_LOW_HR, ADV_LOW_PACE),
        restThu(),
        day(5, 'easy_z2', 'Easy Z2 Aerobik', 9.5, 65, ADV_LOW_HR, ADV_LOW_PACE),
        day(6, 'long_run', 'Long Run Evaluasi 11.5 km', 11.5, 78, ADV_LOW_HR, ADV_LOW_PACE),
        day(0, 'recovery', 'Recovery Easy Penutup', 7.5, 52, [120, 140], [415, 460]),
      ],
    },
  ],
};

export const PRESET_8020_TIERS: readonly Preset8020Definition[] = [
  BEGINNER_80_20,
  INTERMEDIATE_80_20,
  ADVANCED_80_20,
];

export const PRESET_8020_BY_ID: Record<Preset8020Definition['id'], Preset8020Definition> = {
  beginner_80_20: BEGINNER_80_20,
  intermediate_80_20: INTERMEDIATE_80_20,
  advanced_80_20: ADVANCED_80_20,
};

export const PRESET_8020_BY_LEVEL: Record<Exclude<CustomProgramLevel, 'custom'>, Preset8020Definition> = {
  beginner: BEGINNER_80_20,
  intermediate: INTERMEDIATE_80_20,
  advanced: ADVANCED_80_20,
};

export function weeklyDistanceKm(week: CustomProgramWeek): number {
  const sum = week.days.reduce((acc, d) => acc + (d.sessionType === 'rest' ? 0 : d.distanceKm ?? 0), 0);
  return Math.round(sum * 10) / 10;
}

/** Ubah salah satu dari 3 preset bawaan menjadi `CustomProgram` siap simpan/diedit/diaktifkan. */
export function instantiatePreset8020(
  presetOrId: Preset8020Definition | Preset8020Definition['id'],
  startDate: IsoDate,
  opts?: { id?: string; name?: string; generationLevel?: number; restDays?: number[] },
): CustomProgram {
  const preset = typeof presetOrId === 'string' ? PRESET_8020_BY_ID[presetOrId] : presetOrId;
  const now = Date.now();
  const restDays = opts?.restDays ? [...opts.restDays].sort((a, b) => a - b) : [...preset.restDays];

  return {
    id: opts?.id ?? `preset-${preset.id}-${now.toString(36)}`,
    name: opts?.name?.trim() || preset.name,
    level: preset.level,
    goalType: preset.goalType,
    totalWeeks: preset.totalWeeks,
    restDays,
    weeks: structuredClone(preset.weeks).map((w) => ({
      ...w,
      days: w.days.map((d) =>
        restDays.includes(d.dayOfWeek) ? makeDefaultRestDay(d.dayOfWeek) : d,
      ),
    })),
    startDate,
    status: 'active',
    generationLevel: opts?.generationLevel ?? 1,
    sourceTemplateId: preset.id,
    createdAt: now,
    updatedAt: now,
  };
}
