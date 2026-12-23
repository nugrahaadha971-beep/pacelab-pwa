// Tipe data, konstanta hari, dan pembuat hari default untuk CustomProgram.
import type { HrZoneNumber } from '../core/hrZones.ts';
import type { IsoDate } from '../dates.ts';
import type { CheckpointRole, PlanSession } from './templates/scheduleTemplates.ts';
import type { RaceCheckpoint } from './scheduleMutations.ts';
import type { ExecutionTip, PlanSessionPattern, PrimaryMetric } from './sessionGuidance.ts';

export type CustomProgramLevel = 'beginner' | 'intermediate' | 'advanced' | 'custom';
export type CustomProgramGoalType = 'fitness' | '5k' | '10k' | 'custom';
export type CustomProgramStatus = 'active' | 'completed';
export type CustomDaySessionType =
  | 'rest'
  | 'easy_z2'
  | 'run_walk'
  | 'quality_8020'
  | 'tempo'
  | 'long_run'
  | 'recovery'
  | 'race';

export type FocusId =
  | 'aerobic_base'      // kategori: sisipan / ringan
  | 'cadence_strides'   // kategori: sisipan / ringan (+ drill berdiri)
  | 'race_pace'         // kategori: berat (slot speed)
  | 'tempo'             // kategori: berat (slot speed)
  | 'vo2max';           // kategori: berat (slot speed)

export type HardPairMode = 'alternate_2_1' | 'alternate_1_1' | 'two_quality';
export type ProgramGeneratorMode = 'target_race' | 'focus_block';
export type ProgramProgressionRate = 'conservative' | 'normal' | 'progressive';

export interface ProgramGeneratorConfig {
  mode: ProgramGeneratorMode;
  weeks: number;                        // target_race: dari sisa hari (maks 12); focus_block: 4/6/8
  daysPerWeek: 3 | 4 | 5;
  includeOptionalDay: boolean;          // +1 hari recovery ringan (mis. Rabu)
  trainingDays: number[];               // 0=Minggu..6=Sabtu, default [2, 5, 6]
  focusPrimary: FocusId;
  focusSecondary: FocusId | 'none';
  hardPairMode: HardPairMode;           // default 'alternate_2_1'
  progression: ProgramProgressionRate;
  heatAdjusted: boolean;                // true = pace latihan × 1.03 (lebih lambat 3%)
  standingDrillsOnly: boolean;          // opsional: fokus penguatan & mobilitas ringan berdiri
  autoCheckpoints: boolean;             // default true pada mode target_race
}

export interface CustomDaySession {
  dayOfWeek: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  dayLabel?: string;
  sessionType: CustomDaySessionType;
  title: string;
  durationMin: number | null;
  distanceKm: number | null;
  repeatCount?: number | null;
  workSec?: number | null;
  recoverSec?: number | null;
  targetHrMin: number | null;
  targetHrMax: number | null;
  hrZone?: HrZoneNumber;
  targetPaceMinSecPerKm: number | null;
  targetPaceMaxSecPerKm: number | null;
  warmupSec?: number | null;
  warmupZone?: HrZoneNumber;
  cooldownSec?: number | null;
  cooldownZone?: HrZoneNumber;
  notes?: string;
  checkpointRole?: CheckpointRole;
  checkpointContinuous?: boolean;
  sessionPattern?: PlanSessionPattern;
  targetCadenceSpm?: [number, number];
  targetRpe?: [number, number];
  primaryMetric?: PrimaryMetric;
  ignoreHr?: boolean;
  formCues?: string[];
  executionTips?: ExecutionTip[];
}

export interface CustomProgramWeek {
  weekNumber: number;
  theme: string;
  isDeload: boolean;
  days: CustomDaySession[];
}

export interface CustomProgram {
  id: string;
  name: string;
  level: CustomProgramLevel;
  goalType: CustomProgramGoalType;
  totalWeeks: number; // 1..12
  restDays: number[]; // array 0..6, default [1, 4] (Senin & Kamis)
  weeks: CustomProgramWeek[];
  startDate: IsoDate;
  endDate?: IsoDate;
  targetTimeSec?: number;
  targetRaceDate?: number;
  importedSessions?: PlanSession[];
  importedCheckpoints?: RaceCheckpoint[];
  status: CustomProgramStatus;
  generationLevel: number; // default 1
  sourceTemplateId?: string;
  generatorConfig?: ProgramGeneratorConfig;
  createdAt?: number;
  updatedAt?: number;
}

export const DAY_ORDER_MON_FIRST: readonly (0 | 1 | 2 | 3 | 4 | 5 | 6)[] = [1, 2, 3, 4, 5, 6, 0];
export const DAY_LABEL_ID: Record<number, string> = {
  0: 'Minggu',
  1: 'Senin',
  2: 'Selasa',
  3: 'Rabu',
  4: 'Kamis',
  5: 'Jumat',
  6: 'Sabtu',
};

export const DEFAULT_REST_DAYS: number[] = [1, 4];

export function makeDefaultRestDay(dayOfWeek: 0 | 1 | 2 | 3 | 4 | 5 | 6): CustomDaySession {
  return {
    dayOfWeek,
    dayLabel: DAY_LABEL_ID[dayOfWeek],
    sessionType: 'rest',
    title: 'Libur Lari (Rest Total)',
    durationMin: null,
    distanceKm: null,
    repeatCount: null,
    workSec: null,
    recoverSec: null,
    targetHrMin: null,
    targetHrMax: null,
    targetPaceMinSecPerKm: null,
    targetPaceMaxSecPerKm: null,
    notes: 'Istirahat penuh atau peregangan ringan 10 menit.',
  };
}

export function makeDefaultActiveDay(
  dayOfWeek: 0 | 1 | 2 | 3 | 4 | 5 | 6,
  sessionType: Exclude<CustomDaySessionType, 'rest'> = 'easy_z2',
): CustomDaySession {
  const defaults: Record<Exclude<CustomDaySessionType, 'rest'>, Omit<CustomDaySession, 'dayOfWeek' | 'dayLabel'>> = {
    easy_z2: {
      sessionType: 'easy_z2',
      title: 'Easy Z2 Aerobik',
      durationMin: 35,
      distanceKm: null,
      repeatCount: null,
      workSec: null,
      recoverSec: null,
      targetHrMin: 125,
      targetHrMax: 145,
      targetPaceMinSecPerKm: null,
      targetPaceMaxSecPerKm: null,
    },
    run_walk: {
      sessionType: 'run_walk',
      title: 'Run-Walk Z1–Z2',
      durationMin: 30,
      distanceKm: null,
      repeatCount: 6,
      workSec: 90,
      recoverSec: 120,
      targetHrMin: 115,
      targetHrMax: 142,
      targetPaceMinSecPerKm: null,
      targetPaceMaxSecPerKm: null,
    },
    quality_8020: {
      sessionType: 'quality_8020',
      title: 'Quality 80:20 Interval',
      durationMin: 35,
      distanceKm: null,
      repeatCount: 5,
      workSec: 90,
      recoverSec: 120,
      targetHrMin: 152,
      targetHrMax: 170,
      targetPaceMinSecPerKm: null,
      targetPaceMaxSecPerKm: null,
    },
    tempo: {
      sessionType: 'tempo',
      title: 'Cruise Tempo 20%',
      durationMin: 38,
      distanceKm: null,
      repeatCount: 2,
      workSec: 480,
      recoverSec: 120,
      targetHrMin: 162,
      targetHrMax: 178,
      targetPaceMinSecPerKm: null,
      targetPaceMaxSecPerKm: null,
    },
    long_run: {
      sessionType: 'long_run',
      title: 'Long Run Z2',
      durationMin: 55,
      distanceKm: null,
      repeatCount: null,
      workSec: null,
      recoverSec: null,
      targetHrMin: 125,
      targetHrMax: 145,
      targetPaceMinSecPerKm: null,
      targetPaceMaxSecPerKm: null,
    },
    recovery: {
      sessionType: 'recovery',
      title: 'Recovery Easy 25 Menit',
      durationMin: 25,
      distanceKm: null,
      repeatCount: null,
      workSec: null,
      recoverSec: null,
      targetHrMin: 110,
      targetHrMax: 132,
      targetPaceMinSecPerKm: null,
      targetPaceMaxSecPerKm: null,
    },
    race: {
      sessionType: 'race',
      title: 'Hari Lomba',
      durationMin: 45,
      distanceKm: 5.0,
      repeatCount: null,
      workSec: null,
      recoverSec: null,
      targetHrMin: 162,
      targetHrMax: 185,
      hrZone: 4,
      targetPaceMinSecPerKm: null,
      targetPaceMaxSecPerKm: null,
    },
  };
  return {
    dayOfWeek,
    dayLabel: DAY_LABEL_ID[dayOfWeek],
    ...defaults[sessionType],
  };
}
