// src/plans/beginner8020Template.ts
import { SLEEP_LOW_THRESHOLD, SLEEP_MODERATE_ADAPT_THRESHOLD } from '../../thresholds.ts';
import { calcHrZonePresetRange, type HrMethod } from '../../core/hrZones.ts';

export type IntensityBucket = 'low_80' | 'high_20' | 'rest';

export interface WorkoutIntervalStep {
  phase: 'warmup' | 'work' | 'recover' | 'cooldown';
  durationSec: number;
  targetHrMin: number;
  targetHrMax: number;
  targetPaceMinSecPerKm: number;
  targetPaceMaxSecPerKm: number;
  instruction: string;
}

export interface DaySessionTemplate {
  dayOfWeek: 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Minggu, 1 = Senin, ..., 6 = Sabtu
  dayLabel: string;
  isRestDay: boolean;
  isOptional?: boolean;
  bucket: IntensityBucket;
  title: string;
  totalDurationMin: number;
  estimatedDistanceKm: number;
  repeatCount?: number;
  steps: WorkoutIntervalStep[];
  notes: string;
}

export interface WeekPlanTemplate {
  weekNumber: number;
  theme: string;
  isDeload: boolean;
  ratioSummary: { lowPct: number; highPct: number };
  days: DaySessionTemplate[];
}

export interface ProgramTemplate8020 {
  id: string;
  name: string;
  description: string;
  restDays: number[]; // [1, 4] -> Senin & Kamis
  baselineCalibration: {
    distanceKm: number;
    durationSec: number;
    avgPaceSecPerKm: number;
    avgHrBpm: number;
  };
  hrZones: {
    low80: { min: number; max: number; highAlertBpm: number };
    grayZoneAvoid: { min: number; max: number };
    high20: { min: number; max: number };
  };
  weeks: WeekPlanTemplate[];
}

const WARMUP_3M: WorkoutIntervalStep = {
  phase: 'warmup',
  durationSec: 180,
  targetHrMin: 105,
  targetHrMax: 124,
  targetPaceMinSecPerKm: 660, // 11:00/km
  targetPaceMaxSecPerKm: 750, // 12:30/km
  instruction: 'Jalan santai pemanasan, napas lewat hidung.',
};

const COOLDOWN_3M: WorkoutIntervalStep = {
  phase: 'cooldown',
  durationSec: 180,
  targetHrMin: 105,
  targetHrMax: 124,
  targetPaceMinSecPerKm: 660,
  targetPaceMaxSecPerKm: 750,
  instruction: 'Jalan santai pendinginan hingga detak jantung turun.',
};

const COOLDOWN_4M: WorkoutIntervalStep = {
  ...COOLDOWN_3M,
  durationSec: 240,
};

function buildRunWalkZ2(
  dayOfWeek: DaySessionTemplate['dayOfWeek'],
  dayLabel: string,
  title: string,
  repeats: number,
  runSec: number,
  walkSec: number,
  maxHr = 142,
  estKm = 2.5,
): DaySessionTemplate {
  const totalMin = Math.round((360 + repeats * (runSec + walkSec)) / 60);
  return {
    dayOfWeek,
    dayLabel,
    isRestDay: false,
    bucket: 'low_80',
    title,
    totalDurationMin: totalMin,
    estimatedDistanceKm: estKm,
    repeatCount: repeats,
    steps: [
      WARMUP_3M,
      {
        phase: 'work',
        durationSec: runSec,
        targetHrMin: 125,
        targetHrMax: maxHr,
        targetPaceMinSecPerKm: 555, // 09:15/km
        targetPaceMaxSecPerKm: 630, // 10:30/km
        instruction: `Shuffle jog pelan (langkah pendek). Set Garmin High HR Alert di ${maxHr + 1} bpm.`,
      },
      {
        phase: 'recover',
        durationSec: walkSec,
        targetHrMin: 105,
        targetHrMax: 125,
        targetPaceMinSecPerKm: 660,
        targetPaceMaxSecPerKm: 720,
        instruction: 'Jalan kaki aktif sampai napas dan HR stabil kembali.',
      },
      COOLDOWN_3M,
    ],
    notes: 'Porsi 80% Low Intensity. Jika HR tembus batas atas, langsung beralih ke jalan.',
  };
}

function buildQuality20(
  repeats: number,
  workSec: number,
  walkSec: number,
  hrMin: number,
  hrMax: number,
  estKm: number,
): DaySessionTemplate {
  const totalMin = Math.round((420 + repeats * (workSec + walkSec)) / 60);
  return {
    dayOfWeek: 2,
    dayLabel: 'Selasa',
    isRestDay: false,
    bucket: 'high_20',
    title: `Quality 20%: ${repeats}×(${workSec}dtk Z3–4 / ${walkSec}dtk Jalan)`,
    totalDurationMin: totalMin,
    estimatedDistanceKm: estKm,
    repeatCount: repeats,
    steps: [
      WARMUP_3M,
      {
        phase: 'work',
        durationSec: workSec,
        targetHrMin: hrMin,
        targetHrMax: hrMax,
        targetPaceMinSecPerKm: 435, // 07:15/km
        targetPaceMaxSecPerKm: 495, // 08:15/km
        instruction: `Joging bertenaga ke zona ${hrMin}–${hrMax} bpm (bukan sprint maksimal).`,
      },
      {
        phase: 'recover',
        durationSec: walkSec,
        targetHrMin: 105,
        targetHrMax: 128,
        targetPaceMinSecPerKm: 660,
        targetPaceMaxSecPerKm: 750,
        instruction: 'Jalan santai pemulihan penuh sebelum repetisi berikutnya.',
      },
      COOLDOWN_4M,
    ],
    notes: 'Porsi 20% stimulus aerobik/VO2max. Jika pasca-dinas malam (Sleep Score < 60), tukar dengan hari Jumat.',
  };
}

const REST_SENIN: DaySessionTemplate = {
  dayOfWeek: 1,
  dayLabel: 'Senin',
  isRestDay: true,
  bucket: 'rest',
  title: 'Libur Lari (Rest Total)',
  totalDurationMin: 0,
  estimatedDistanceKm: 0,
  steps: [],
  notes: 'Istirahat penuh atau peregangan ringan 10 menit.',
};

const REST_KAMIS: DaySessionTemplate = {
  dayOfWeek: 4,
  dayLabel: 'Kamis',
  isRestDay: true,
  bucket: 'rest',
  title: 'Libur Lari (Rest Total)',
  totalDurationMin: 0,
  estimatedDistanceKm: 0,
  steps: [],
  notes: 'Pemulihan tengah minggu sebelum sesi akhir pekan.',
};

const EASY_WALK_RABU: DaySessionTemplate = {
  dayOfWeek: 3,
  dayLabel: 'Rabu',
  isRestDay: false,
  isOptional: true,
  bucket: 'low_80',
  title: 'Jalan Cepat Santai 80% (Opsional)',
  totalDurationMin: 20,
  estimatedDistanceKm: 1.7,
  steps: [
    {
      phase: 'work',
      durationSec: 1200,
      targetHrMin: 115,
      targetHrMax: 130,
      targetPaceMinSecPerKm: 660,
      targetPaceMaxSecPerKm: 720,
      instruction: 'Jalan cepat ritme konstan untuk sirkulasi pemulihan.',
    },
  ],
  notes: 'Boleh dijadikan libur penuh jika aktivitas kerja sedang padat.',
};

const RECOVERY_MINGGU = (durationMin = 20): DaySessionTemplate => ({
  dayOfWeek: 0,
  dayLabel: 'Minggu',
  isRestDay: false,
  bucket: 'low_80',
  title: `Recovery Walk ${durationMin} Menit`,
  totalDurationMin: durationMin,
  estimatedDistanceKm: Number((durationMin * 0.085).toFixed(1)),
  steps: [
    {
      phase: 'work',
      durationSec: durationMin * 60,
      targetHrMin: 105,
      targetHrMax: 122,
      targetPaceMinSecPerKm: 690,
      targetPaceMaxSecPerKm: 750,
      instruction: 'Jalan santai pemulihan pasca sesi utama Sabtu.',
    },
  ],
  notes: 'Durasi pemulihan selalu lebih ringan dari sesi Sabtu.',
});

export const BEGINNER_80_20_TEMPLATE: ProgramTemplate8020 = {
  id: 'beginner-80-20-mon-thu-off',
  name: 'Pemula 80:20 Terkalibrasi (Senin & Kamis Libur)',
  description:
    'Program 6 minggu berbasis polarisasi 80% intensitas rendah (Z1–Z2) dan 20% stimulus (Z3–Z4), dikalibrasi dari baseline 2,13 km @ 10:17/km (146 bpm).',
  restDays: [1, 4],
  baselineCalibration: {
    distanceKm: 2.13,
    durationSec: 1316, // 21:56
    avgPaceSecPerKm: 617, // 10:17/km
    avgHrBpm: 146,
  },
  hrZones: {
    low80: { min: 115, max: 142, highAlertBpm: 143 },
    grayZoneAvoid: { min: 143, max: 151 },
    high20: { min: 152, max: 168 },
  },
  weeks: [
    {
      weekNumber: 1,
      theme: 'Fondasi 80:20 & Kontrol Zona',
      isDeload: false,
      ratioSummary: { lowPct: 82, highPct: 18 },
      days: [
        REST_SENIN,
        buildQuality20(5, 60, 120, 152, 164, 2.2),
        EASY_WALK_RABU,
        REST_KAMIS,
        buildRunWalkZ2(5, 'Jumat', 'Easy 80%: 6×(1m Jog / 2m Jalan)', 6, 60, 120, 142, 2.2),
        buildRunWalkZ2(6, 'Sabtu', 'Long Easy 80%: 7×(1m Jog / 2m Jalan)', 7, 60, 120, 142, 2.5),
        RECOVERY_MINGGU(20),
      ],
    },
    {
      weekNumber: 2,
      theme: 'Perpanjang Fase Joging Z2',
      isDeload: false,
      ratioSummary: { lowPct: 80, highPct: 20 },
      days: [
        REST_SENIN,
        buildQuality20(6, 60, 120, 154, 166, 2.5),
        EASY_WALK_RABU,
        REST_KAMIS,
        buildRunWalkZ2(5, 'Jumat', 'Easy 80%: 6×(90dtk Jog / 2m Jalan)', 6, 90, 120, 142, 2.5),
        buildRunWalkZ2(6, 'Sabtu', 'Long Easy 80%: 7×(90dtk Jog / 2m Jalan)', 7, 90, 120, 142, 2.9),
        RECOVERY_MINGGU(20),
      ],
    },
    {
      weekNumber: 3,
      theme: 'Progresi Durasi Aerobik',
      isDeload: false,
      ratioSummary: { lowPct: 81, highPct: 19 },
      days: [
        REST_SENIN,
        buildQuality20(5, 90, 120, 154, 166, 2.5),
        EASY_WALK_RABU,
        REST_KAMIS,
        buildRunWalkZ2(5, 'Jumat', 'Easy 80%: 6×(2m Jog / 2m Jalan)', 6, 120, 120, 142, 2.9),
        buildRunWalkZ2(6, 'Sabtu', 'Long Easy 80%: 7×(2m Jog / 2m Jalan)', 7, 120, 120, 142, 3.3),
        RECOVERY_MINGGU(20),
      ],
    },
    {
      weekNumber: 4,
      theme: 'Deload Week (Serap Adaptasi)',
      isDeload: true,
      ratioSummary: { lowPct: 84, highPct: 16 },
      days: [
        REST_SENIN,
        buildQuality20(4, 60, 120, 152, 160, 1.9),
        {
          ...EASY_WALK_RABU,
          isRestDay: true,
          bucket: 'rest',
          title: 'Libur Pemulihan Deload',
          totalDurationMin: 0,
          estimatedDistanceKm: 0,
          steps: [],
        },
        REST_KAMIS,
        buildRunWalkZ2(5, 'Jumat', 'Easy Deload: 5×(90dtk Jog / 2m Jalan)', 5, 90, 120, 138, 2.1),
        buildRunWalkZ2(6, 'Sabtu', 'Long Deload: 6×(90dtk Jog / 2m Jalan)', 6, 90, 120, 138, 2.5),
        RECOVERY_MINGGU(15),
      ],
    },
    {
      weekNumber: 5,
      theme: 'Pembangunan Stamina 3 Menit',
      isDeload: false,
      ratioSummary: { lowPct: 80, highPct: 20 },
      days: [
        REST_SENIN,
        buildQuality20(5, 120, 120, 155, 168, 2.7),
        EASY_WALK_RABU,
        REST_KAMIS,
        buildRunWalkZ2(5, 'Jumat', 'Easy 80%: 5×(3m Jog / 2m Jalan)', 5, 180, 120, 142, 3.0),
        buildRunWalkZ2(6, 'Sabtu', 'Long Easy 80%: 6×(3m Jog / 2m Jalan)', 6, 180, 120, 142, 3.6),
        RECOVERY_MINGGU(20),
      ],
    },
    {
      weekNumber: 6,
      theme: 'Uji Efisiensi Aerobik',
      isDeload: false,
      ratioSummary: { lowPct: 80, highPct: 20 },
      days: [
        REST_SENIN,
        buildQuality20(6, 90, 90, 155, 168, 2.6),
        EASY_WALK_RABU,
        REST_KAMIS,
        buildRunWalkZ2(5, 'Jumat', 'Easy 80%: 3×(5m Jog / 2m Jalan)', 3, 300, 120, 142, 2.7),
        {
          dayOfWeek: 6,
          dayLabel: 'Sabtu',
          isRestDay: false,
          bucket: 'low_80',
          title: 'Tes Efisiensi 30 Menit Run-Walk Z2',
          totalDurationMin: 30,
          estimatedDistanceKm: 3.1,
          steps: [
            WARMUP_3M,
            {
              phase: 'work',
              durationSec: 1440, // 24 menit bebas run-walk Z2
              targetHrMin: 128,
              targetHrMax: 144,
              targetPaceMinSecPerKm: 540, // 09:00/km
              targetPaceMaxSecPerKm: 615, // 10:15/km
              instruction: 'Atur rasio joging-jalan secara alami sambil menjaga Avg HR ≤ 144 bpm.',
            },
            COOLDOWN_3M,
          ],
          notes: 'Bandingkan Avg Pace hasil sesi ini dengan baseline 10:17/km pada HR serupa.',
        },
        RECOVERY_MINGGU(20),
      ],
    },
  ],
};

/**
 * Helper adaptasi harian berdasarkan Sleep Score (integrasi Laju Adaptive Engine).
 * Jika `hrProfile` dengan `maxHr` tersedia, target HR diturunkan relatif dari Zona 1–2 pengguna.
 */
export function adaptBeginnerSessionBySleepScore(
  session: DaySessionTemplate,
  sleepScore: number | null | undefined,
  hrProfile?: { maxHr?: number | null; restingHr?: number | null; hrMethod?: HrMethod } | null,
): DaySessionTemplate {
  if (
    session.isRestDay ||
    sleepScore == null ||
    !Number.isFinite(sleepScore) ||
    sleepScore >= SLEEP_MODERATE_ADAPT_THRESHOLD
  ) {
    return session;
  }

  const maxHr = hrProfile?.maxHr;
  const restHr = hrProfile?.hrMethod === 'hrmax' ? null : (hrProfile?.restingHr ?? null);
  const z1 = maxHr && maxHr > 0 ? calcHrZonePresetRange(1, maxHr, restHr) : null;
  const z2 = maxHr && maxHr > 0 ? calcHrZonePresetRange(2, maxHr, restHr) : null;

  if (sleepScore < SLEEP_LOW_THRESHOLD) {
    const recHrMin = z1 ? z1.min : 105;
    const recHrMax = z2 ? z2.min : 125;
    return {
      ...session,
      bucket: 'low_80',
      title: '[Adaptasi Kurang Tidur] Jalan Santai 20 Menit',
      totalDurationMin: 20,
      estimatedDistanceKm: 1.6,
      repeatCount: 1,
      steps: [
        {
          phase: 'work',
          durationSec: 1200,
          targetHrMin: recHrMin,
          targetHrMax: recHrMax,
          targetPaceMinSecPerKm: 690,
          targetPaceMaxSecPerKm: 750,
          instruction: `Sleep Score < ${SLEEP_LOW_THRESHOLD}: tunda intensitas tinggi, fokus pemulihan ringan.`,
        },
      ],
      notes: 'Disarankan oleh mesin kesiapan tidur.',
    };
  }

  // Sleep Score 60–74: turunkan sesi Quality 20% menjadi Easy 80% ringan sesuai Zona 2
  if (session.bucket === 'high_20') {
    const easyHrMin = z2 ? z2.min : 125;
    const easyHrMax = z2 ? z2.max : 138;
    const adapted = buildRunWalkZ2(
      session.dayOfWeek,
      session.dayLabel,
      '[Adaptasi Sleep 60–74] Easy 80%: 5×(1m Jog / 2m Jalan)',
      5,
      60,
      120,
      easyHrMax,
      2.0,
    );
    return {
      ...adapted,
      steps: adapted.steps.map((st) =>
        st.phase === 'work'
          ? { ...st, targetHrMin: easyHrMin, targetHrMax: easyHrMax }
          : st,
      ),
    };
  }

  return session;
}
