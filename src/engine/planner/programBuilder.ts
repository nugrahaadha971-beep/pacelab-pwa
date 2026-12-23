// Generator program latihan fleksibel berbasis Preset Cepat & 2 Fokus (Utama + Pendamping).
// Output selalu berupa CustomProgram standar yang kompatibel dengan applyCustomProgramToSchedule & normalizeScheduleState.
import type { UserProfile, Workout } from '../types.ts';
import { distanceToKm } from '../core/physiology.ts';
import {
  PREDICTION_RIEGEL_EXPONENT,
  projectRiegelTimeSec,
} from '../core/racePrediction.ts';
import { getWorkoutWalkShare } from '../core/walkShare.ts';
import { calcWeeklyVolumeKm28 } from '../analytics/workloadBase.ts';
import { DEFAULT_MAX_HR, resolveMaxHr, zoneRestingHr, type HrZoneNumber } from '../core/hrZones.ts';
import { addDays, dayNum, getMondayIso, isoFromLocal, isoFromRaceTs, isValidIso, remaining } from '../dates.ts';
import { getDisplayZoneBpm, summarizeWorkout } from './workoutTypes.ts';
import { customDayToWorkoutBlocks } from './customProgramBlocks.ts';
import {
  buildPatternGuidance,
  calcBaseCadenceSpm,
} from './sessionGuidance.ts';
import {
  DAY_LABEL_ID,
  DAY_ORDER_MON_FIRST,
  makeDefaultRestDay,
  type CustomDaySession,
  type CustomProgram,
  type CustomProgramGoalType,
  type CustomProgramWeek,
  type FocusId,
  type HardPairMode,
  type ProgramGeneratorConfig,
  type ProgramGeneratorMode,
  type ProgramProgressionRate,
} from './customProgramTypes.ts';
import {
  applyCustomProgramToSchedule,
  customProgramToPlanSessions,
  normalizeProgramGeneratorConfig,
} from './customProgramModel.ts';
import type { RaceCheckpoint, ScheduleState } from './scheduleMutations.ts';
import type { CheckpointRole, PlanSession } from './templates/scheduleTemplates.ts';

export type {
  FocusId,
  HardPairMode,
  ProgramGeneratorConfig,
  ProgramGeneratorMode,
  ProgramProgressionRate,
};
export { normalizeProgramGeneratorConfig };

export const HEAT_ADJUSTMENT_FACTOR = 1.03;

const PROGRESSION_RATE_MAP: Record<ProgramProgressionRate, number> = {
  conservative: 0.05,
  normal: 0.08,
  progressive: 0.10,
};

const HARD_FOCUS_SET: ReadonlySet<FocusId> = new Set<FocusId>([
  'race_pace',
  'tempo',
  'vo2max',
]);

export interface FocusMeta {
  id: FocusId;
  label: string;
  shortLabel: string;
  category: 'hard' | 'light';
  description: string;
}

export const FOCUS_META: Record<FocusId, FocusMeta> = {
  aerobic_base: {
    id: 'aerobic_base',
    label: 'Pondasi Aerobik',
    shortLabel: 'Aerobik Z2',
    category: 'light',
    description: 'Bangun daya tahan dasar Z2 & volume stabil.',
  },
  cadence_strides: {
    id: 'cadence_strides',
    label: 'Kadens & Strides',
    shortLabel: 'Kadens/Strides',
    category: 'light',
    description: 'Efisiensi langkah, strides ringan & drill berdiri.',
  },
  race_pace: {
    id: 'race_pace',
    label: 'Race Pace',
    shortLabel: 'Race Pace',
    category: 'hard',
    description: 'Latih ritme spesifik kecepatan target lomba.',
  },
  tempo: {
    id: 'tempo',
    label: 'Tempo / Ambang',
    shortLabel: 'Tempo',
    category: 'hard',
    description: 'Tingkatkan ketahanan laktat di ritme stabil cepat.',
  },
  vo2max: {
    id: 'vo2max',
    label: 'VO2max Interval',
    shortLabel: 'VO2max',
    category: 'hard',
    description: 'Repetitio cepat untuk angkat plafon kecepatan.',
  },
};

export const FOCUS_ORDER: readonly FocusId[] = [
  'race_pace',
  'tempo',
  'vo2max',
  'aerobic_base',
  'cadence_strides',
];

export const isHardFocus = (id: FocusId): boolean => HARD_FOCUS_SET.has(id);

export const isHardPair = (primary: FocusId, secondary: FocusId | 'none'): boolean =>
  secondary !== 'none' && secondary !== primary && isHardFocus(primary) && isHardFocus(secondary);

export interface ProgramBuilderPreset {
  id: string;
  label: string;
  shortDescription: string;
  config: ProgramGeneratorConfig;
}

export const PROGRAM_BUILDER_PRESETS: readonly ProgramBuilderPreset[] = [
  {
    id: '5k_target_3d',
    label: '5K Target · 3 Hari',
    shortDescription: '3 hari inti Sel/Jum/Sab + 1 hari opsional ringan',
    config: {
      mode: 'target_race',
      weeks: 6,
      daysPerWeek: 3,
      includeOptionalDay: true,
      trainingDays: [2, 5, 6],
      focusPrimary: 'race_pace',
      focusSecondary: 'cadence_strides',
      hardPairMode: 'alternate_2_1',
      progression: 'normal',
      heatAdjusted: false,
      standingDrillsOnly: true,
      autoCheckpoints: true,
    },
  },
  {
    id: '5k_speed_up',
    label: '5K Naik Kecepatan',
    shortDescription: 'VO2max + Race Pace · rotasi 2:1 aman',
    config: {
      mode: 'target_race',
      weeks: 6,
      daysPerWeek: 3,
      includeOptionalDay: false,
      trainingDays: [2, 5, 6],
      focusPrimary: 'vo2max',
      focusSecondary: 'race_pace',
      hardPairMode: 'alternate_2_1',
      progression: 'normal',
      heatAdjusted: false,
      standingDrillsOnly: true,
      autoCheckpoints: true,
    },
  },
  {
    id: '10k_strong',
    label: '10K Stabil & Kuat',
    shortDescription: 'Tempo + Pondasi Aerobik Z2',
    config: {
      mode: 'target_race',
      weeks: 8,
      daysPerWeek: 3,
      includeOptionalDay: false,
      trainingDays: [2, 5, 6],
      focusPrimary: 'tempo',
      focusSecondary: 'aerobic_base',
      hardPairMode: 'alternate_2_1',
      progression: 'normal',
      heatAdjusted: false,
      standingDrillsOnly: true,
      autoCheckpoints: true,
    },
  },
  {
    id: 'foundation_6w',
    label: 'Pondasi & Efisiensi',
    shortDescription: 'Blok fokus 6 mgg tanpa lomba · Z2 + Strides',
    config: {
      mode: 'focus_block',
      weeks: 6,
      daysPerWeek: 3,
      includeOptionalDay: false,
      trainingDays: [2, 5, 6],
      focusPrimary: 'aerobic_base',
      focusSecondary: 'cadence_strides',
      hardPairMode: 'alternate_2_1',
      progression: 'conservative',
      heatAdjusted: false,
      standingDrillsOnly: true,
      autoCheckpoints: false,
    },
  },
  {
    id: 'sharp_4w',
    label: 'Blok Tajam 4 Mgg',
    shortDescription: 'Blok fokus 4 mgg tanpa lomba · VO2max + Kadens',
    config: {
      mode: 'focus_block',
      weeks: 4,
      daysPerWeek: 3,
      includeOptionalDay: false,
      trainingDays: [2, 5, 6],
      focusPrimary: 'vo2max',
      focusSecondary: 'cadence_strides',
      hardPairMode: 'alternate_2_1',
      progression: 'normal',
      heatAdjusted: false,
      standingDrillsOnly: true,
      autoCheckpoints: false,
    },
  },
];

export function defaultConfigFromPreset(presetId: string): ProgramGeneratorConfig {
  const found = PROGRAM_BUILDER_PRESETS.find((p) => p.id === presetId) ?? PROGRAM_BUILDER_PRESETS[0];
  return { ...found.config, trainingDays: [...found.config.trainingDays] };
}

export function buildDefaultGeneratorConfig(
  profile?: Pick<UserProfile, 'targetDistance' | 'customDistanceKm' | 'targetRaceDate'>,
  todayIso?: string,
): ProgramGeneratorConfig {
  const hasFutureRace = Boolean(
    profile &&
      profile.targetRaceDate > 0 &&
      todayIso &&
      isValidIso(todayIso) &&
      remaining(isoFromRaceTs(profile.targetRaceDate), todayIso).daysRemaining > 0,
  );
  if (!hasFutureRace) {
    return defaultConfigFromPreset('foundation_6w');
  }
  const distKm = distanceToKm(profile!.targetDistance, profile!.customDistanceKm);
  if (distKm >= 9) {
    return defaultConfigFromPreset('10k_strong');
  }
  return defaultConfigFromPreset('5k_target_3d');
}

export function applyHeatAdjustment(paceSecPerKm: number, heatAdjusted: boolean): number {
  const safe = Math.max(150, paceSecPerKm);
  return Math.round(heatAdjusted ? safe * HEAT_ADJUSTMENT_FACTOR : safe);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Hitung baseline volume mingguan aktual dari riwayat 6 minggu terakhir (fallback 4 minggu via calcWeeklyVolumeKm28).
 * Menjaga lantai minimal agar program baru tetap realistis bila riwayat masih kosong.
 */
export function calcBaselineWeeklyKm(workouts: readonly Workout[], now = Date.now()): number {
  const SIX_WEEKS_MS = 42 * 86_400_000;
  const cutoff = now - SIX_WEEKS_MS;
  const running = workouts.filter(
    (w) =>
      w.workoutType !== 'walk' &&
      Number.isFinite(w.date) &&
      w.date >= cutoff &&
      w.date <= now &&
      Number.isFinite(w.distanceKm) &&
      w.distanceKm > 0,
  );

  if (running.length >= 3) {
    const oldest = Math.min(...running.map((w) => w.date));
    const spanWeeks = Math.max(4, Math.min(6, (now - oldest) / (7 * 86_400_000)));
    const totalKm = running.reduce((sum, w) => sum + w.distanceKm, 0);
    return round1(Math.max(8, Math.min(80, totalKm / spanWeeks)));
  }

  const avg28 = calcWeeklyVolumeKm28(workouts as Workout[], now);
  return round1(Math.max(8, Math.min(80, avg28 > 0 ? avg28 : 12)));
}

const OPTIONAL_DAY_PRIORITY: readonly (0 | 1 | 2 | 3 | 4 | 5 | 6)[] = [3, 4, 1, 0, 2, 5, 6];

export function resolveEffectiveTrainingDays(config: ProgramGeneratorConfig): {
  coreDays: (0 | 1 | 2 | 3 | 4 | 5 | 6)[];
  optionalDay: (0 | 1 | 2 | 3 | 4 | 5 | 6) | null;
  activeDays: (0 | 1 | 2 | 3 | 4 | 5 | 6)[];
  restDays: number[];
} {
  const fallback: number[] =
    config.daysPerWeek === 4 ? [2, 4, 5, 6] : config.daysPerWeek === 5 ? [2, 3, 4, 5, 6] : [2, 5, 6];
  const rawUnique = [...new Set(config.trainingDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
  const base = rawUnique.length >= 3 ? rawUnique : fallback;

  // Pastikan jumlah hari inti sesuai daysPerWeek (pakai input user dulu, lengkapi bila kurang).
  const coreSet = new Set<number>(base.slice(0, config.daysPerWeek));
  for (const cand of [2, 5, 6, 4, 3, 0, 1]) {
    if (coreSet.size >= config.daysPerWeek) break;
    coreSet.add(cand);
  }
  const coreDays = ([...coreSet].sort((a, b) => a - b)) as (0 | 1 | 2 | 3 | 4 | 5 | 6)[];

  let optionalDay: (0 | 1 | 2 | 3 | 4 | 5 | 6) | null = null;
  if (config.includeOptionalDay && coreDays.length < 7) {
    optionalDay = OPTIONAL_DAY_PRIORITY.find((d) => !coreSet.has(d)) ?? null;
  }

  const activeSet = new Set<number>(coreDays);
  if (optionalDay != null) activeSet.add(optionalDay);
  const activeDays = ([...activeSet].sort((a, b) => a - b)) as (0 | 1 | 2 | 3 | 4 | 5 | 6)[];
  const restDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => !activeSet.has(d));

  return { coreDays, optionalDay, activeDays, restDays };
}

/** Pilih 2 hari kualitas berjarak minimal 2 hari (>= 48 jam) di dalam daftar coreDays. */
function pickTwoQualityDays(coreDays: readonly (0 | 1 | 2 | 3 | 4 | 5 | 6)[]): [0 | 1 | 2 | 3 | 4 | 5 | 6, 0 | 1 | 2 | 3 | 4 | 5 | 6] {
  const ordered = DAY_ORDER_MON_FIRST.filter((d) => coreDays.includes(d));
  for (let i = 0; i < ordered.length; i++) {
    for (let j = i + 1; j < ordered.length; j++) {
      const a = ordered[i];
      const b = ordered[j];
      const diffLinear = Math.abs(DAY_ORDER_MON_FIRST.indexOf(a) - DAY_ORDER_MON_FIRST.indexOf(b));
      const diffWrap = 7 - diffLinear;
      if (Math.min(diffLinear, diffWrap) >= 2) {
        return [a, b];
      }
    }
  }
  return [ordered[0] ?? 2, ordered[ordered.length - 1] ?? 5];
}

export interface WeeklyFocusAllocation {
  weekNumber: number;
  isTaper: boolean;
  speedPrimary: FocusId | null;
  speedSecondary: FocusId | null;
  lightInsert: FocusId | null;
  rotationTag: string;
}

export function resolveWeeklyFocusAllocation(
  config: ProgramGeneratorConfig,
  weekNumber: number,
  isTaper: boolean,
): WeeklyFocusAllocation {
  const primary = config.focusPrimary;
  const secondary: FocusId | 'none' =
    config.focusSecondary === primary ? 'none' : config.focusSecondary;

  const primaryHard = isHardFocus(primary);
  const secondaryHard = secondary !== 'none' && isHardFocus(secondary);

  if (isTaper) {
    const lightInsert: FocusId | null =
      secondary !== 'none' && !secondaryHard
        ? secondary
        : !primaryHard
          ? primary
          : 'cadence_strides';
    return {
      weekNumber,
      isTaper: true,
      speedPrimary: primaryHard ? 'race_pace' : null,
      speedSecondary: null,
      lightInsert,
      rotationTag: 'Taper & Sharpening',
    };
  }

  // Sisipan + Sisipan (atau Sisipan tunggal): tanpa sesi speed berat.
  if (!primaryHard && !secondaryHard) {
    const insert: FocusId =
      secondary === 'cadence_strides' || primary === 'cadence_strides'
        ? 'cadence_strides'
        : 'aerobic_base';
    return {
      weekNumber,
      isTaper: false,
      speedPrimary: null,
      speedSecondary: null,
      lightInsert: insert,
      rotationTag: FOCUS_META[insert].shortLabel,
    };
  }

  // Berat + Sisipan (atau Sisipan + Berat): jalan bersamaan setiap minggu.
  if (primaryHard !== secondaryHard) {
    const hard = primaryHard ? primary : (secondary as FocusId);
    const light = primaryHard ? (secondary === 'none' ? null : secondary) : primary;
    return {
      weekNumber,
      isTaper: false,
      speedPrimary: hard,
      speedSecondary: null,
      lightInsert: light,
      rotationTag: light
        ? `${FOCUS_META[hard].shortLabel} + ${FOCUS_META[light].shortLabel}`
        : FOCUS_META[hard].shortLabel,
    };
  }

  // Berat + Berat
  if (config.daysPerWeek >= 4 && config.hardPairMode === 'two_quality' && secondary !== 'none') {
    return {
      weekNumber,
      isTaper: false,
      speedPrimary: primary,
      speedSecondary: secondary,
      lightInsert: null,
      rotationTag: `2 Sesi Kualitas (${FOCUS_META[primary].shortLabel} & ${FOCUS_META[secondary].shortLabel})`,
    };
  }

  // Berat + Berat pada 3 hari (atau mode rotasi): TIDAK menumpuk 2 sesi speed dalam 1 minggu.
  const idx = weekNumber - 1;
  if (config.hardPairMode === 'alternate_1_1' && secondary !== 'none') {
    const active = idx % 2 === 0 ? primary : secondary;
    return {
      weekNumber,
      isTaper: false,
      speedPrimary: active,
      speedSecondary: null,
      lightInsert: null,
      rotationTag: `Rotasi 1:1 · ${FOCUS_META[active].shortLabel}`,
    };
  }

  // Default terkunci: alternate_2_1 -> M1-M2 Utama, M3 Pendamping, M4-M5 Utama, M6 Pendamping...
  const active = secondary !== 'none' && idx % 3 === 2 ? secondary : primary;
  return {
    weekNumber,
    isTaper: false,
    speedPrimary: active,
    speedSecondary: null,
    lightInsert: null,
    rotationTag: `Rotasi 2:1 · ${FOCUS_META[active].shortLabel}`,
  };
}

export interface ProgramGuardrail {
  level: 'none' | 'warning';
  message: string | null;
  weeksLeft: number | null;
  suggestedConfig: ProgramGeneratorConfig | null;
}

export function evaluateProgramGuardrail(
  config: ProgramGeneratorConfig,
  profile: Pick<UserProfile, 'targetDistance' | 'customDistanceKm' | 'targetRaceDate'>,
  todayIso: string,
): ProgramGuardrail {
  if (config.mode !== 'target_race' || !(profile.targetRaceDate > 0) || !isValidIso(todayIso)) {
    return { level: 'none', message: null, weeksLeft: null, suggestedConfig: null };
  }
  const raceIso = isoFromRaceTs(profile.targetRaceDate);
  if (!isValidIso(raceIso)) {
    return { level: 'none', message: null, weeksLeft: null, suggestedConfig: null };
  }
  const { daysRemaining } = remaining(raceIso, todayIso);
  const weeksLeft = Math.max(0, Math.floor(daysRemaining / 7));
  const distKm = distanceToKm(profile.targetDistance, profile.customDistanceKm);
  const isLongRace = distKm > 10.5;
  const minWeeks = isLongRace ? 8 : 4;

  if (daysRemaining > 0 && weeksLeft < minWeeks) {
    return {
      level: 'warning',
      weeksLeft,
      message: `Sisa waktu ke lomba sekitar ${weeksLeft} minggu (< ${minWeeks} minggu). Disarankan mode maintenance/taper agar tetap bugar di hari lomba.`,
      suggestedConfig: {
        ...config,
        trainingDays: [...config.trainingDays],
        progression: 'conservative',
        focusPrimary: 'race_pace',
        focusSecondary: 'none',
        hardPairMode: 'alternate_2_1',
      },
    };
  }

  return { level: 'none', message: null, weeksLeft, suggestedConfig: null };
}

export type ProgramPaceSource = 'target_race' | 'history' | 'hr_rpe';

const PACE_SOURCE_LABEL: Record<ProgramPaceSource, string> = {
  target_race: 'Target Aktif',
  history: 'Riwayat aktual zona HR',
  hr_rpe: 'Panduan HR + RPE',
};

const SIXTY_DAYS_MS = 60 * 86_400_000;
const MIN_HISTORY_SAMPLES = 2;

function calcMedianNumber(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function getZoneBoundsSpan(
  zones: readonly HrZoneNumber[],
  maxHr: number,
  restingHr: number | null,
): [number, number] {
  const first = getDisplayZoneBpm(zones[0], maxHr, restingHr);
  const last = getDisplayZoneBpm(zones[zones.length - 1], maxHr, restingHr);
  return [first[0], last[1]];
}

function workoutMatchesZones(
  w: Workout,
  zones: readonly HrZoneNumber[],
  maxHr: number,
  restingHr: number | null,
): boolean {
  const [zMin, zMax] = getZoneBoundsSpan(zones, maxHr, restingHr);
  if (w.hrZonePct && w.hrZonePct.length === 5) {
    const pctSum = w.hrZonePct.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
    if (pctSum > 0) {
      const targetShare = zones.reduce((s, z) => s + (w.hrZonePct![z - 1] ?? 0), 0);
      // Easy Z2: toleransi kecil di Z1 tidak masalah selama dominan Z1+Z2 dan ada porsi Z2 nyata.
      if (zones.length === 1 && zones[0] === 2) {
        const z1PlusZ2 = (w.hrZonePct[0] ?? 0) + (w.hrZonePct[1] ?? 0);
        return z1PlusZ2 >= 65 && (w.hrZonePct[1] ?? 0) >= 35;
      }
      const threshold = zones.length === 1 ? 50 : 40;
      return targetShare >= threshold;
    }
  }
  if (w.avgHr != null && Number.isFinite(w.avgHr) && w.avgHr > 0) {
    return w.avgHr >= zMin && w.avgHr <= zMax;
  }
  return false;
}

export function resolveZoneHistoryPace(
  workouts: readonly Workout[],
  zones: readonly HrZoneNumber[],
  maxHr: number,
  restingHr: number | null,
  now: number,
): number | null {
  const [zMin, zMax] = getZoneBoundsSpan(zones, maxHr, restingHr);
  const isHighZone = zones.some((z) => z >= 4);
  const recent = workouts.filter((w) => {
    if (w.workoutType === 'walk') return false;
    if (!Number.isFinite(w.date) || w.date < now - SIXTY_DAYS_MS || w.date > now + 86_400_000) {
      return false;
    }
    return true;
  });

  const paceSamples: number[] = [];

  for (const w of recent) {
    // Untuk zona tinggi (Z4/Z5), utamakan segmen kerja intervalLaps bila tersedia.
    if (isHighZone && Array.isArray(w.intervalLaps) && w.intervalLaps.length > 0) {
      let matchedLap = false;
      for (const lap of w.intervalLaps) {
        if (lap.stepType === 'warmup' || lap.stepType === 'cooldown' || lap.stepType === 'recover') {
          continue;
        }
        if (!Number.isFinite(lap.durationSec) || lap.durationSec < 20) continue;
        if (lap.paceSec == null || !Number.isFinite(lap.paceSec) || lap.paceSec < 180 || lap.paceSec > 900) {
          continue;
        }
        if (lap.avgHr != null && Number.isFinite(lap.avgHr) && lap.avgHr >= zMin && lap.avgHr <= zMax) {
          paceSamples.push(lap.paceSec);
          matchedLap = true;
        }
      }
      if (matchedLap) continue;
    }

    const walkShare = getWorkoutWalkShare(w);
    if (walkShare != null && walkShare > 0.15) continue;
    if (!Number.isFinite(w.distanceKm) || w.distanceKm <= 0) continue;
    if (!Number.isFinite(w.durationSec) || w.durationSec <= 0) continue;
    const pace = w.avgPaceSecPerKm > 0 ? w.avgPaceSecPerKm : w.durationSec / w.distanceKm;
    if (!Number.isFinite(pace) || pace < 180 || pace > 900) continue;
    if (workoutMatchesZones(w, zones, maxHr, restingHr)) {
      paceSamples.push(pace);
    }
  }

  if (paceSamples.length < MIN_HISTORY_SAMPLES) return null;
  const median = calcMedianNumber(paceSamples);
  return median != null && Number.isFinite(median) ? Math.round(median) : null;
}

export const EST_PACE_DERIVATION = {
  /** Recovery Z1: ~10% lebih lambat dari Easy Z2, dibatasi +45 s/d +75 dtk/km. */
  recoveryFromEasyRatio: 1.10,
  recoveryMinOffsetSec: 45,
  recoveryMaxOffsetSec: 75,
  /** Long Run Z2: +10 dtk/km lebih santai dari Easy Z2 (rentang +0..+20 dtk/km). */
  longFromEasyOffsetSec: 10,
  /** Tempo Z3–Z4: ~12% lebih cepat dari Easy Z2 (rentang ~10–15%). */
  tempoFromEasyRatio: 0.88,
  /** VO2max Z4–Z5: ~18% lebih cepat dari Easy Z2, atau ~7% lebih cepat dari Tempo. */
  vo2FromEasyRatio: 0.82,
  vo2FromTempoRatio: 0.93,
  /** Race pace training slot saat riwayat tersedia. */
  racePaceFromVo2Ratio: 1.03,
} as const;

export type EstPaceKey = 'recovery' | 'easy' | 'long' | 'tempo' | 'vo2' | 'racePaceTraining';

export interface EstimatedPaceEntry {
  midSecPerKm: number;
  range: [number, number];
  /** true jika dihitung langsung dari riwayat zona tersebut (min. 2 sampel 60 hari). */
  isDirect: boolean;
  /** Label sumber jujur untuk UI, mis. "riwayat zona 60 hari" atau "est. dari riwayat Z2". */
  sourceLabel: string;
}

export type EstimatedPaceMap = Record<EstPaceKey, EstimatedPaceEntry | null>;

type PacePair = [number, number] | null;

function buildRangeAround(
  midPace: number | null,
  lowFactor: number,
  highFactor: number,
  heatAdjusted: boolean,
): PacePair {
  if (midPace == null || !Number.isFinite(midPace) || midPace <= 0) return null;
  const clamped = Math.max(180, Math.min(900, midPace));
  return [
    applyHeatAdjustment(clamped * lowFactor, heatAdjusted),
    applyHeatAdjustment(clamped * highFactor, heatAdjusted),
  ];
}

function clampPaceSec(sec: number): number {
  return Math.max(180, Math.min(900, Math.round(sec)));
}

function recoveryFromEasy(easySec: number): number {
  const byRatio = easySec * EST_PACE_DERIVATION.recoveryFromEasyRatio;
  const minVal = easySec + EST_PACE_DERIVATION.recoveryMinOffsetSec;
  const maxVal = easySec + EST_PACE_DERIVATION.recoveryMaxOffsetSec;
  return clampPaceSec(Math.max(minVal, Math.min(maxVal, byRatio)));
}

/**
 * Resolusi `Est. Pace` berjenjang murni dari riwayat lari 60 hari terakhir
 * (TANPA pernah memakai `userProfile.targetTimeSec`):
 * - Prioritas 1: median langsung zona terkait (`resolveZoneHistoryPace`, min. 2 sampel).
 * - Prioritas 2: turunan fisiologis antar-zona bila zona terkait < 2 sampel.
 * - Prioritas 3: `null` hanya bila tidak ada riwayat valid di zona mana pun.
 *
 * Menjamin urutan logis: `recovery >= long >= easy > tempo > vo2max`.
 */
export function resolveEstimatedZonePaces(
  workouts: readonly Workout[],
  maxHr: number,
  restingHr: number | null,
  now: number,
  heatAdjusted = false,
): EstimatedPaceMap {
  const z1Direct = resolveZoneHistoryPace(workouts, [1], maxHr, restingHr, now);
  const z2Direct = resolveZoneHistoryPace(workouts, [2], maxHr, restingHr, now);
  const z3OnlyDirect = resolveZoneHistoryPace(workouts, [3], maxHr, restingHr, now);
  const z45Direct = resolveZoneHistoryPace(workouts, [4, 5], maxHr, restingHr, now);
  // Gunakan span [3, 4] hanya bila baik Z3 maupun Z4–Z5 murni belum memenuhi min. 2 sampel,
  // sehingga riwayat Z4 murni tidak pernah bertabrakan dengan tempo.
  const z34Direct =
    z3OnlyDirect != null
      ? z3OnlyDirect
      : z45Direct == null
        ? resolveZoneHistoryPace(workouts, [3, 4], maxHr, restingHr, now)
        : null;
  const tempoDirectSourceLabel = 'riwayat zona 60 hari';

  if (z1Direct == null && z2Direct == null && z34Direct == null && z45Direct == null) {
    return {
      recovery: null,
      easy: null,
      long: null,
      tempo: null,
      vo2: null,
      racePaceTraining: null,
    };
  }

  // Tentukan jangkar Easy Z2 beserta label sumbernya
  let easyMid: number;
  let easyDirect = false;
  let easySource: string;

  if (z2Direct != null) {
    easyMid = clampPaceSec(z2Direct);
    easyDirect = true;
    easySource = 'riwayat zona 60 hari';
  } else if (z34Direct != null) {
    easyMid = clampPaceSec(z34Direct / EST_PACE_DERIVATION.tempoFromEasyRatio);
    easySource = 'est. dari riwayat Z3–Z4';
  } else if (z45Direct != null) {
    easyMid = clampPaceSec(z45Direct / EST_PACE_DERIVATION.vo2FromEasyRatio);
    easySource = 'est. dari riwayat Z4';
  } else {
    easyMid = clampPaceSec(z1Direct! / EST_PACE_DERIVATION.recoveryFromEasyRatio);
    easySource = 'est. dari riwayat Z1';
  }

  // Long Run Z2 (selalu santai >= Easy Z2)
  const longMid = clampPaceSec(easyMid + EST_PACE_DERIVATION.longFromEasyOffsetSec);
  const longSource = easyDirect ? 'est. dari riwayat Z2' : easySource;

  // Recovery Z1 (selalu >= Long Run Z2)
  let recoveryMid: number;
  let recoveryDirect = false;
  let recoverySource: string;
  if (z1Direct != null) {
    recoveryMid = clampPaceSec(z1Direct);
    recoveryDirect = true;
    recoverySource = 'riwayat zona 60 hari';
  } else {
    recoveryMid = recoveryFromEasy(easyMid);
    recoverySource = easyDirect ? 'est. dari riwayat Z2' : easySource;
  }

  // VO2max / Interval Z4–Z5
  let vo2Mid: number;
  let vo2Direct = false;
  let vo2Source: string;
  if (z45Direct != null) {
    vo2Mid = clampPaceSec(z45Direct);
    vo2Direct = true;
    vo2Source = 'riwayat zona 60 hari';
  } else if (z34Direct != null) {
    vo2Mid = clampPaceSec(z34Direct * EST_PACE_DERIVATION.vo2FromTempoRatio);
    vo2Source = 'est. dari riwayat Z3–Z4';
  } else {
    vo2Mid = clampPaceSec(easyMid * EST_PACE_DERIVATION.vo2FromEasyRatio);
    vo2Source = easyDirect ? 'est. dari riwayat Z2' : easySource;
  }

  // Tempo Z3–Z4 (di antara Easy Z2 dan VO2max bila keduanya langsung tersedia)
  let tempoMid: number;
  let tempoDirect = false;
  let tempoSource: string;
  if (z34Direct != null) {
    tempoMid = clampPaceSec(z34Direct);
    tempoDirect = true;
    tempoSource = tempoDirectSourceLabel;
  } else if (z2Direct != null && z45Direct != null) {
    tempoMid = clampPaceSec((easyMid + vo2Mid) / 2);
    tempoSource = 'est. dari riwayat Z2 & Z4';
  } else if (z45Direct != null) {
    tempoMid = clampPaceSec(vo2Mid / EST_PACE_DERIVATION.vo2FromTempoRatio);
    tempoSource = 'est. dari riwayat Z4';
  } else {
    tempoMid = clampPaceSec(easyMid * EST_PACE_DERIVATION.tempoFromEasyRatio);
    tempoSource = easyDirect ? 'est. dari riwayat Z2' : easySource;
  }

  // Jaga urutan monotonik bila data historis lintas zona saling tumpang tindih ekstrem
  if (recoveryMid < longMid) {
    recoveryMid = longMid;
    if (!recoveryDirect) recoverySource = easyDirect ? 'est. dari riwayat Z2' : easySource;
  }
  if (tempoMid >= easyMid) {
    tempoMid = clampPaceSec(Math.min(easyMid - 10, easyMid * EST_PACE_DERIVATION.tempoFromEasyRatio));
    tempoDirect = false;
    tempoSource = easyDirect ? 'est. dari riwayat Z2' : easySource;
  }
  if (vo2Mid >= tempoMid) {
    vo2Mid = clampPaceSec(Math.min(tempoMid - 10, tempoMid * EST_PACE_DERIVATION.vo2FromTempoRatio));
    vo2Direct = false;
    vo2Source = tempoDirect ? 'est. dari riwayat Z3–Z4' : tempoSource;
  }

  const racePaceTrainingMid = clampPaceSec(
    Math.min(tempoMid, Math.max(vo2Mid, vo2Mid * EST_PACE_DERIVATION.racePaceFromVo2Ratio)),
  );
  const racePaceTrainingSource = vo2Direct ? 'est. dari riwayat Z4' : vo2Source;

  const mkEntry = (
    mid: number,
    lowFactor: number,
    highFactor: number,
    isDirect: boolean,
    sourceLabel: string,
  ): EstimatedPaceEntry => ({
    midSecPerKm: mid,
    range: buildRangeAround(mid, lowFactor, highFactor, heatAdjusted)!,
    isDirect,
    sourceLabel,
  });

  return {
    recovery: mkEntry(recoveryMid, 0.97, 1.03, recoveryDirect, recoverySource),
    easy: mkEntry(easyMid, 0.96, 1.04, easyDirect, easySource),
    long: mkEntry(longMid, 0.97, 1.03, false, longSource),
    tempo: mkEntry(tempoMid, 0.97, 1.03, tempoDirect, tempoSource),
    vo2: mkEntry(vo2Mid, 0.97, 1.03, vo2Direct, vo2Source),
    racePaceTraining: mkEntry(racePaceTrainingMid, 0.97, 1.03, false, racePaceTrainingSource),
  };
}

function resolveTargetPaces(
  profile: Pick<UserProfile, 'targetDistance' | 'customDistanceKm' | 'targetTimeSec'>,
  heatAdjusted: boolean,
  _mode: ProgramGeneratorMode = 'target_race',
  workouts: readonly Workout[] = [],
  now = Date.now(),
  hrBounds: { maxHr: number; restingHr: number | null } = { maxHr: DEFAULT_MAX_HR, restingHr: null },
): {
  paceSource: ProgramPaceSource;
  hasPaceTarget: boolean;
  raceDistKm: number;
  raceTimeSec: number;
  racePaceSecPerKm: number;
  recovery: PacePair;
  easy: PacePair;
  long: PacePair;
  tempo: PacePair;
  vo2: PacePair;
  racePaceTraining: PacePair;
} {
  // targetTimeSec hanya dipakai untuk tujuan akhir lomba (Hari Lomba & Checkpoint Riegel),
  // TIDAK PERNAH untuk menurunkan pace/HR latihan harian.
  const raceDistKm = Math.max(1, distanceToKm(profile.targetDistance, profile.customDistanceKm));
  const raceTimeSec =
    Number.isFinite(profile.targetTimeSec) && profile.targetTimeSec > 60
      ? Math.round(profile.targetTimeSec)
      : Math.round(raceDistKm * 480);
  const racePaceSecPerKm = applyHeatAdjustment(raceTimeSec / raceDistKm, heatAdjusted);

  const estimated = resolveEstimatedZonePaces(
    workouts,
    hrBounds.maxHr,
    hrBounds.restingHr,
    now,
    heatAdjusted,
  );

  const recovery = estimated.recovery?.range ?? null;
  const easy = estimated.easy?.range ?? null;
  const long = estimated.long?.range ?? null;
  const tempo = estimated.tempo?.range ?? null;
  const vo2 = estimated.vo2?.range ?? null;
  const racePaceTraining = estimated.racePaceTraining?.range ?? null;

  const hasAnyHistoryPace =
    recovery != null ||
    easy != null ||
    long != null ||
    tempo != null ||
    vo2 != null ||
    racePaceTraining != null;

  return {
    paceSource: hasAnyHistoryPace ? 'history' : 'hr_rpe',
    hasPaceTarget: hasAnyHistoryPace,
    raceDistKm,
    raceTimeSec,
    racePaceSecPerKm,
    recovery,
    easy,
    long,
    tempo,
    vo2,
    racePaceTraining,
  };
}

function standingDrillNote(standingDrillsOnly: boolean): string {
  return standingDrillsOnly
    ? 'Penguatan & mobilitas ringan: 2×20 heel raise, 2×30 dtk single-leg balance, 2×20 dtk high-knee march.'
    : 'Penguatan & mobilitas ringan: heel raise, single-leg balance, dan core singkat.';
}

function syncDayWithBlocks(
  day: CustomDaySession,
  maxHr: number,
  restingHr: number | null,
): CustomDaySession {
  if (day.sessionType === 'rest' || day.sessionType === 'race') {
    return day;
  }
  const blocks = customDayToWorkoutBlocks(day, `sync-w-d${day.dayOfWeek}`, true, maxHr, restingHr);
  if (blocks.length === 0) return day;
  const hasPace =
    day.targetPaceMinSecPerKm != null &&
    day.targetPaceMaxSecPerKm != null &&
    day.targetPaceMinSecPerKm > 0 &&
    day.targetPaceMaxSecPerKm > 0;
  const paceMid = hasPace
    ? Math.round((day.targetPaceMinSecPerKm! + day.targetPaceMaxSecPerKm!) / 2)
    : 390;
  const summary = summarizeWorkout(blocks, maxHr, restingHr, paceMid);
  return {
    ...day,
    durationMin: summary.durationMin,
    // Jangan pernah mengarang jarak sintetis dari fallback 6:30/km bila pace aktual tidak tersedia.
    distanceKm: hasPace
      ? (summary.distanceKm > 0 ? summary.distanceKm : day.distanceKm)
      : null,
  };
}

function roundToNearest5(min: number): number {
  return Math.round(min / 5) * 5;
}

function buildQualityDay(opts: {
  dow: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  focus: FocusId;
  weekNo: number;
  isTaper: boolean;
  isDeload: boolean;
  distanceKm: number;
  paces: ReturnType<typeof resolveTargetPaces>;
  maxHr: number;
  restingHr: number | null;
  heatAdjusted: boolean;
  baseCadenceSpm: number;
}): CustomDaySession {
  const {
    dow,
    focus,
    weekNo,
    isTaper,
    isDeload,
    distanceKm,
    paces,
    maxHr,
    restingHr,
    heatAdjusted,
    baseCadenceSpm,
  } = opts;
  const heatSuffix = heatAdjusted ? ' · Koreksi panas +3%' : '';
  const z3 = getDisplayZoneBpm(3, maxHr, restingHr);
  const z4 = getDisplayZoneBpm(4, maxHr, restingHr);
  const z5 = getDisplayZoneBpm(5, maxHr, restingHr);

  if (isTaper) {
    const taperPace = paces.racePaceTraining;
    const dKm = taperPace ? round1(Math.max(3.0, distanceKm * 0.72)) : null;
    const guidance = buildPatternGuidance({
      pattern: 'race_pace',
      baseCadenceSpm,
      repeatCount: 3,
      workSec: 120,
      recoverSec: 120,
      heatAdjusted,
    });
    const taperNote = taperPace
      ? ' · Acuan pace dari riwayat zona HR.'
      : ' · Sesuai HR Z4 / RPE 7–8 (pace mengikuti kondisi).';
    return syncDayWithBlocks({
      dayOfWeek: dow,
      dayLabel: DAY_LABEL_ID[dow],
      sessionType: 'quality_8020',
      title: `Sharpening Taper (M${weekNo})`,
      durationMin: 25,
      distanceKm: dKm,
      repeatCount: 3,
      workSec: 120,
      recoverSec: 120,
      targetHrMin: z4[0],
      targetHrMax: z4[1],
      hrZone: 4,
      targetPaceMinSecPerKm: taperPace ? taperPace[0] : null,
      targetPaceMaxSecPerKm: taperPace ? taperPace[1] : null,
      warmupSec: 480,
      warmupZone: 2,
      cooldownSec: 300,
      cooldownZone: 1,
      notes: `WU 8m Z2 · 3×2 menit cepat terkontrol · CD 5m Z1${heatSuffix}${taperNote}`,
      ...guidance,
    }, maxHr, restingHr);
  }

  if (focus === 'vo2max') {
    const reps = isDeload ? 4 : Math.min(6, 4 + Math.floor((weekNo - 1) / 2));
    const vo2Pace = paces.vo2;
    const hrRpeSuffix = vo2Pace
      ? ' · Acuan pace dari riwayat zona HR.'
      : ' · Sesuai HR Z5 / RPE 8–9 (pace mengikuti kondisi).';
    const guidance = buildPatternGuidance({
      pattern: 'vo2max',
      baseCadenceSpm,
      repeatCount: reps,
      workSec: 120,
      recoverSec: 120,
      heatAdjusted,
    });
    return syncDayWithBlocks({
      dayOfWeek: dow,
      dayLabel: DAY_LABEL_ID[dow],
      sessionType: 'quality_8020',
      title: `VO2max Interval (${reps}×2 menit)`,
      durationMin: Math.round(14 + (reps * 4)),
      distanceKm: vo2Pace ? round1(Math.max(3.5, distanceKm)) : null,
      repeatCount: reps,
      workSec: 120,
      recoverSec: 120,
      targetHrMin: z5[0],
      targetHrMax: z5[1],
      hrZone: 4,
      targetPaceMinSecPerKm: vo2Pace ? vo2Pace[0] : null,
      targetPaceMaxSecPerKm: vo2Pace ? vo2Pace[1] : null,
      warmupSec: 480,
      warmupZone: 2,
      cooldownSec: 360,
      cooldownZone: 1,
      notes: `WU 8m Z2 · ${reps}×2m cepat rasio 1:1 (rec 2m jog/jalan ringan) · CD 6m Z1${heatSuffix}${hrRpeSuffix}`,
      ...guidance,
    }, maxHr, restingHr);
  }

  if (focus === 'tempo') {
    const workSec = isDeload ? 360 : 480;
    const reps = isDeload ? 2 : weekNo >= 4 ? 3 : 2;
    const tempoPace = paces.tempo;
    const hrRpeSuffix = tempoPace
      ? ' · Acuan pace dari riwayat zona HR.'
      : ' · Sesuai HR Z3–Z4 / RPE 6–7 (pace mengikuti kondisi).';
    const guidance = buildPatternGuidance({
      pattern: 'tempo',
      baseCadenceSpm,
      repeatCount: reps,
      workSec,
      recoverSec: 120,
      heatAdjusted,
    });
    return syncDayWithBlocks({
      dayOfWeek: dow,
      dayLabel: DAY_LABEL_ID[dow],
      sessionType: 'tempo',
      title: `Tempo / Ambang (${reps}×${Math.round(workSec / 60)} menit)`,
      durationMin: Math.round(14 + (reps * (workSec + 120)) / 60),
      distanceKm: tempoPace ? round1(Math.max(4.0, distanceKm)) : null,
      repeatCount: reps,
      workSec,
      recoverSec: 120,
      targetHrMin: z3[0],
      targetHrMax: z4[1],
      hrZone: 3,
      targetPaceMinSecPerKm: tempoPace ? tempoPace[0] : null,
      targetPaceMaxSecPerKm: tempoPace ? tempoPace[1] : null,
      warmupSec: 480,
      warmupZone: 2,
      cooldownSec: 360,
      cooldownZone: 1,
      notes: `WU 8m Z2 · ${reps}×${Math.round(workSec / 60)}m tempo stabil (rec 2m mudah) · CD 6m Z1${heatSuffix}${hrRpeSuffix}`,
      ...guidance,
    }, maxHr, restingHr);
  }

  // race_pace (sesi latihan harian tetap tidak menarik pace dari targetTimeSec)
  const reps = isDeload ? 3 : Math.min(5, 3 + Math.floor((weekNo - 1) / 2));
  const rpPace = paces.racePaceTraining;
  const hrRpeSuffix = rpPace
    ? ' · Acuan pace dari riwayat zona HR.'
    : ' · Sesuai HR Z4 / RPE 7–8 (pace mengikuti kondisi).';
  const guidance = buildPatternGuidance({
    pattern: 'race_pace',
    baseCadenceSpm,
    repeatCount: reps,
    workSec: 180,
    recoverSec: 90,
    heatAdjusted,
  });
  return syncDayWithBlocks({
    dayOfWeek: dow,
    dayLabel: DAY_LABEL_ID[dow],
    sessionType: 'quality_8020',
    title: `Race Pace (${reps}×3 menit)`,
    durationMin: Math.round(14 + reps * 4.5),
    distanceKm: rpPace ? round1(Math.max(3.5, distanceKm)) : null,
    repeatCount: reps,
    workSec: 180,
    recoverSec: 90,
    targetHrMin: z4[0],
    targetHrMax: z4[1],
    hrZone: 4,
    targetPaceMinSecPerKm: rpPace ? rpPace[0] : null,
    targetPaceMaxSecPerKm: rpPace ? rpPace[1] : null,
    warmupSec: 480,
    warmupZone: 2,
    cooldownSec: 360,
    cooldownZone: 1,
    notes: `WU 8m Z2 · ${reps}×3m di ritme cepat terkontrol (rec 90 dtk mudah) · CD 6m Z1${heatSuffix}${hrRpeSuffix}`,
    ...guidance,
  }, maxHr, restingHr);
}

function buildEasyOrLightDay(opts: {
  dow: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  distanceKm: number;
  lightInsert: FocusId | null;
  paces: ReturnType<typeof resolveTargetPaces>;
  maxHr: number;
  restingHr: number | null;
  standingDrillsOnly: boolean;
  heatAdjusted: boolean;
  baseCadenceSpm: number;
  weekNo: number;
  easySlotIndex?: number;
  focusPrimary?: FocusId;
  isOptional?: boolean;
}): CustomDaySession {
  const {
    dow,
    distanceKm,
    lightInsert,
    paces,
    maxHr,
    restingHr,
    standingDrillsOnly,
    heatAdjusted,
    baseCadenceSpm,
    weekNo,
    easySlotIndex = 0,
    focusPrimary,
    isOptional,
  } = opts;
  const hrZone: HrZoneNumber = isOptional ? 1 : 2;
  const [hrMin, hrMax] = getDisplayZoneBpm(hrZone, maxHr, restingHr);
  const km = round1(Math.max(2.0, distanceKm));
  const sessionPace = isOptional ? paces.recovery : paces.easy;
  const durMin = sessionPace
    ? Math.max(18, Math.round((km * Math.round((sessionPace[0] + sessionPace[1]) / 2)) / 60))
    : Math.max(20, Math.min(60, roundToNearest5(km * 7.5)));
  const heatSuffix = heatAdjusted ? ' · Koreksi panas +3%' : '';

  const easyPaceFields: { targetPaceMinSecPerKm: number | null; targetPaceMaxSecPerKm: number | null } = sessionPace
    ? { targetPaceMinSecPerKm: sessionPace[0], targetPaceMaxSecPerKm: sessionPace[1] }
    : { targetPaceMinSecPerKm: null, targetPaceMaxSecPerKm: null };
  const hrRpeNote = sessionPace
    ? ''
    : isOptional
      ? ' · Sesuai HR Z1 / RPE 2–3 (pace mengikuti kondisi).'
      : ' · Sesuai HR Z2 / RPE 3–4 (pace mengikuti kondisi).';

  if (isOptional) {
    const cappedDur = Math.min(30, durMin);
    const guidance = buildPatternGuidance({
      pattern: 'recovery',
      baseCadenceSpm,
      durationMin: cappedDur,
      heatAdjusted,
    });
    return syncDayWithBlocks({
      dayOfWeek: dow,
      dayLabel: DAY_LABEL_ID[dow],
      sessionType: 'recovery',
      title: 'Recovery Easy Z1 (Opsional)',
      durationMin: cappedDur,
      distanceKm: sessionPace ? Math.min(3.5, km) : null,
      repeatCount: null,
      workSec: null,
      recoverSec: null,
      targetHrMin: hrMin,
      targetHrMax: hrMax,
      hrZone: 1,
      ...easyPaceFields,
      notes: `Sesi opsional ringan; sesuaikan ke hari lain atau Easy bila kurang tidur / lelah${heatSuffix}${hrRpeNote}`,
      ...guidance,
    }, maxHr, restingHr);
  }

  if (lightInsert === 'cadence_strides') {
    // Selang-seling easy_strides dan cadence antar minggu/slot agar kedua pola terwakili dengan struktur jelas.
    const preferCadenceFirst = focusPrimary === 'cadence_strides';
    const isCadenceSlot = preferCadenceFirst
      ? (weekNo + easySlotIndex) % 2 === 1
      : (weekNo + easySlotIndex) % 2 === 0;

    if (isCadenceSlot) {
      const reps = 4;
      const workSec = 120;
      const recoverSec = 60;
      const guidance = buildPatternGuidance({
        pattern: 'cadence',
        baseCadenceSpm,
        repeatCount: reps,
        workSec,
        recoverSec,
        durationMin: Math.max(24, durMin),
        heatAdjusted,
      });
      return syncDayWithBlocks({
        dayOfWeek: dow,
        dayLabel: DAY_LABEL_ID[dow],
        sessionType: 'easy_z2',
        title: `Easy Z2 + Latihan Kadens (${reps}×2 menit)`,
        durationMin: Math.max(24, 8 + reps * 3 + 5),
        distanceKm: sessionPace ? km : null,
        repeatCount: reps,
        workSec,
        recoverSec,
        targetHrMin: hrMin,
        targetHrMax: hrMax,
        hrZone: 2,
        ...easyPaceFields,
        warmupSec: 480,
        warmupZone: 2,
        cooldownSec: 300,
        cooldownZone: 1,
        notes: `${standingDrillNote(standingDrillsOnly)}${heatSuffix}${hrRpeNote}`,
        ...guidance,
      }, maxHr, restingHr);
    }

    const strideReps = 4;
    const strideSec = 18;
    const strideRecSec = 75;
    const guidance = buildPatternGuidance({
      pattern: 'easy_strides',
      baseCadenceSpm,
      repeatCount: strideReps,
      workSec: strideSec,
      recoverSec: strideRecSec,
      durationMin: durMin + Math.round((strideReps * (strideSec + strideRecSec)) / 60),
      heatAdjusted,
    });
    return syncDayWithBlocks({
      dayOfWeek: dow,
      dayLabel: DAY_LABEL_ID[dow],
      sessionType: 'easy_z2',
      title: 'Easy Z2 + Strides',
      durationMin: durMin + Math.round((strideReps * (strideSec + strideRecSec)) / 60),
      distanceKm: sessionPace ? km : null,
      repeatCount: strideReps,
      workSec: strideSec,
      recoverSec: strideRecSec,
      targetHrMin: hrMin,
      targetHrMax: hrMax,
      hrZone: 2,
      ...easyPaceFields,
      notes: `${standingDrillNote(standingDrillsOnly)}${heatSuffix}${hrRpeNote}`,
      ...guidance,
    }, maxHr, restingHr);
  }

  const guidance = buildPatternGuidance({
    pattern: 'easy',
    baseCadenceSpm,
    durationMin: durMin,
    heatAdjusted,
  });
  return syncDayWithBlocks({
    dayOfWeek: dow,
    dayLabel: DAY_LABEL_ID[dow],
    sessionType: 'easy_z2',
    title: 'Easy Z2 Aerobik',
    durationMin: durMin,
    distanceKm: sessionPace ? km : null,
    repeatCount: null,
    workSec: null,
    recoverSec: null,
    targetHrMin: hrMin,
    targetHrMax: hrMax,
    hrZone: 2,
    ...easyPaceFields,
    notes: `Jaga napas santai & HR stabil di Z2 untuk pondasi aerobik${heatSuffix}${hrRpeNote}`,
    ...guidance,
  }, maxHr, restingHr);
}

function buildLongRunDay(opts: {
  dow: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  distanceKm: number;
  lightInsert: FocusId | null;
  paces: ReturnType<typeof resolveTargetPaces>;
  maxHr: number;
  restingHr: number | null;
  standingDrillsOnly: boolean;
  heatAdjusted: boolean;
  baseCadenceSpm: number;
}): CustomDaySession {
  const {
    dow,
    distanceKm,
    lightInsert,
    paces,
    maxHr,
    restingHr,
    standingDrillsOnly,
    heatAdjusted,
    baseCadenceSpm,
  } = opts;
  const [hrMin, hrMax] = getDisplayZoneBpm(2, maxHr, restingHr);
  const km = round1(Math.max(3.5, distanceKm));
  const longPace = paces.long;
  const durMin = longPace
    ? Math.max(25, Math.round((km * Math.round((longPace[0] + longPace[1]) / 2)) / 60))
    : Math.max(30, Math.min(120, roundToNearest5(km * 7.8)));
  const heatSuffix = heatAdjusted ? ' · Koreksi panas +3%' : '';
  const stridesCue =
    lightInsert === 'cadence_strides'
      ? ` Sisipkan fokus kadens ringan di 10 menit terakhir. ${standingDrillNote(standingDrillsOnly)}`
      : '';
  const hrRpeNote = longPace ? '' : ' · Sesuai HR Z2 / RPE 3–4 (pace mengikuti kondisi).';
  const guidance = buildPatternGuidance({
    pattern: 'long',
    baseCadenceSpm,
    durationMin: durMin,
    distanceKm: longPace ? km : null,
    heatAdjusted,
  });

  return syncDayWithBlocks({
    dayOfWeek: dow,
    dayLabel: DAY_LABEL_ID[dow],
    sessionType: 'long_run',
    title: 'Long Run Z2',
    durationMin: durMin,
    distanceKm: longPace ? km : null,
    repeatCount: null,
    workSec: null,
    recoverSec: null,
    targetHrMin: hrMin,
    targetHrMax: hrMax,
    hrZone: 2,
    targetPaceMinSecPerKm: longPace ? longPace[0] : null,
    targetPaceMaxSecPerKm: longPace ? longPace[1] : null,
    notes: `Lari panjang santai di Z2; fokus konsistensi & efisiensi langkah.${stridesCue}${heatSuffix}${hrRpeNote}`,
    ...guidance,
  }, maxHr, restingHr);
}

interface PlannedCheckpointSpec {
  role: CheckpointRole;
  continuous: boolean;
  distanceKm: number;
  durationMin: number | null;
  targetDaysOut: number;
  title: string;
  targetPaceSecPerKm: number;
  notes: string;
}

export function buildAutoCheckpointSpecs(
  profile: Pick<UserProfile, 'targetDistance' | 'customDistanceKm' | 'targetTimeSec'>,
  heatAdjusted: boolean,
): PlannedCheckpointSpec[] {
  const raceKm = Math.max(1, distanceToKm(profile.targetDistance, profile.customDistanceKm));
  if (raceKm < 3) return [];

  const raceTimeSec =
    Number.isFinite(profile.targetTimeSec) && profile.targetTimeSec > 60
      ? Math.round(profile.targetTimeSec)
      : Math.round(raceKm * 480);

  if (raceKm >= 4.5 && raceKm <= 5.5) {
    const ttKm = 3.0;
    const rawTtSec = projectRiegelTimeSec(raceTimeSec, raceKm, ttKm) ?? (raceTimeSec / raceKm) * ttKm;
    const ttPace = applyHeatAdjustment(rawTtSec / ttKm, heatAdjusted);
    const drPace = applyHeatAdjustment((raceTimeSec / raceKm) * 1.10, heatAdjusted);
    return [
      {
        role: 'dress_rehearsal',
        continuous: false,
        distanceKm: 5.1,
        durationMin: 45,
        targetDaysOut: 14,
        title: 'Gladi Resik 5K (Simulasi Race)',
        targetPaceSecPerKm: drPace,
        notes: 'Simulasi ritme & perlengkapan lomba termasuk pemanasan & pendinginan.',
      },
      {
        role: 'checkpoint_tt',
        continuous: true,
        distanceKm: ttKm,
        durationMin: Math.max(10, Math.round((ttPace * ttKm) / 60)),
        targetDaysOut: 11,
        title: 'Checkpoint TT 3K',
        targetPaceSecPerKm: ttPace,
        notes: `Target pace Riegel (${PREDICTION_RIEGEL_EXPONENT}). Rekam blok inti 3K terpisah dari WU/CD agar lolos filter ±10%.`,
      },
    ];
  }

  if (raceKm >= 9.5 && raceKm <= 10.5) {
    const ttKm = 5.0;
    const rawTtSec = projectRiegelTimeSec(raceTimeSec, raceKm, ttKm) ?? (raceTimeSec / raceKm) * ttKm;
    const ttPace = applyHeatAdjustment(rawTtSec / ttKm, heatAdjusted);
    return [
      {
        role: 'checkpoint_tt',
        continuous: true,
        distanceKm: ttKm,
        durationMin: Math.max(15, Math.round((ttPace * ttKm) / 60)),
        targetDaysOut: 14,
        title: 'Checkpoint TT 5K',
        targetPaceSecPerKm: ttPace,
        notes: `Target pace Riegel (${PREDICTION_RIEGEL_EXPONENT}). Rekam blok inti 5K terpisah dari WU/CD agar lolos filter ±10%.`,
      },
    ];
  }

  const ttKm = round1(Math.max(3, raceKm * 0.55));
  const rawTtSec = projectRiegelTimeSec(raceTimeSec, raceKm, ttKm) ?? (raceTimeSec / raceKm) * ttKm;
  const ttPace = applyHeatAdjustment(rawTtSec / ttKm, heatAdjusted);
  return [
    {
      role: 'checkpoint_tt',
      continuous: true,
      distanceKm: ttKm,
      durationMin: Math.max(15, Math.round((ttPace * ttKm) / 60)),
      targetDaysOut: 12,
      title: `Checkpoint TT ${ttKm.toFixed(1)}K`,
      targetPaceSecPerKm: ttPace,
      notes: `Target pace Riegel (${PREDICTION_RIEGEL_EXPONENT}). Rekam blok inti terpisah dari WU/CD agar lolos filter ±10%.`,
    },
  ];
}

export interface GenerateProgramInput {
  config: ProgramGeneratorConfig;
  profile: UserProfile;
  workouts: readonly Workout[];
  todayIso: string;
  startDate?: string;
  id?: string;
  name?: string;
  now?: number;
}

function buildDefaultProgramName(config: ProgramGeneratorConfig, profile: UserProfile): string {
  const primary = FOCUS_META[config.focusPrimary].shortLabel;
  const secondary =
    config.focusSecondary !== 'none' && config.focusSecondary !== config.focusPrimary
      ? ` + ${FOCUS_META[config.focusSecondary].shortLabel}`
      : '';
  if (config.mode === 'focus_block') {
    return `Blok Fokus ${config.weeks} Mgg · ${primary}${secondary}`;
  }
  return `Program ${profile.targetDistance} · ${primary}${secondary}`;
}

function resolveGoalType(
  config: ProgramGeneratorConfig,
  raceDistKm: number,
): CustomProgramGoalType {
  if (config.mode === 'focus_block') return 'fitness';
  if (raceDistKm >= 4.5 && raceDistKm <= 5.5) return '5k';
  if (raceDistKm >= 9.5 && raceDistKm <= 10.5) return '10k';
  return 'custom';
}

export function generateFlexibleProgram(input: GenerateProgramInput): CustomProgram {
  const now = input.now ?? Date.now();
  const normalizedCfg = normalizeProgramGeneratorConfig(input.config) ?? defaultConfigFromPreset('5k_target_3d');
  const todayIso = isValidIso(input.todayIso) ? input.todayIso : getMondayIso(isoFromLocal(now));

  const maxHr = resolveMaxHr(input.profile, input.workouts as Workout[]) ?? DEFAULT_MAX_HR;
  const restingHr = zoneRestingHr(input.profile);
  const paces = resolveTargetPaces(
    input.profile,
    normalizedCfg.heatAdjusted,
    normalizedCfg.mode,
    input.workouts,
    now,
    { maxHr, restingHr },
  );
  const baselineKm = calcBaselineWeeklyKm(input.workouts, now);
  const baseCadenceSpm = calcBaseCadenceSpm(input.workouts).spm;
  const growthRate = PROGRESSION_RATE_MAP[normalizedCfg.progression];

  const hasRaceDate =
    normalizedCfg.mode === 'target_race' &&
    Number.isFinite(input.profile.targetRaceDate) &&
    input.profile.targetRaceDate > 0;
  const raceIsoRaw = hasRaceDate ? isoFromRaceTs(input.profile.targetRaceDate) : '';
  const raceIso = isValidIso(raceIsoRaw) ? raceIsoRaw : null;

  let totalWeeks = normalizedCfg.weeks;
  let startDate = input.startDate && isValidIso(input.startDate) ? input.startDate : getMondayIso(todayIso);

  if (normalizedCfg.mode === 'target_race' && raceIso) {
    const rem = remaining(raceIso, todayIso);
    if (rem.daysRemaining > 0) {
      totalWeeks = Math.max(1, Math.min(12, rem.weeksRemaining));
      const raceWeekMonday = getMondayIso(raceIso);
      const calculatedStart = addDays(raceWeekMonday, -(totalWeeks - 1) * 7);
      startDate = dayNum(calculatedStart) < dayNum(getMondayIso(todayIso))
        ? getMondayIso(todayIso)
        : calculatedStart;
    } else {
      totalWeeks = Math.max(1, Math.min(12, normalizedCfg.weeks));
    }
  } else {
    totalWeeks = Math.max(1, Math.min(12, normalizedCfg.weeks));
  }

  const effectiveConfig: ProgramGeneratorConfig = {
    ...normalizedCfg,
    weeks: totalWeeks,
    autoCheckpoints: normalizedCfg.mode === 'target_race' ? normalizedCfg.autoCheckpoints : false,
  };

  const { coreDays, optionalDay, restDays } = resolveEffectiveTrainingDays(effectiveConfig);
  const orderedCoreMonFirst = DAY_ORDER_MON_FIRST.filter((d) => coreDays.includes(d));
  const longRunDow = orderedCoreMonFirst[orderedCoreMonFirst.length - 1] ?? 6;
  const [qualityDayA, qualityDayB] = pickTwoQualityDays(coreDays);
  const primarySpeedDow = qualityDayA === longRunDow
    ? (orderedCoreMonFirst[0] ?? 2)
    : qualityDayA;
  const secondarySpeedDow = qualityDayB === longRunDow || qualityDayB === primarySpeedDow
    ? (orderedCoreMonFirst.find((d) => d !== longRunDow && d !== primarySpeedDow) ?? null)
    : qualityDayB;

  const taperWeeks =
    normalizedCfg.mode === 'target_race'
      ? totalWeeks >= 6
        ? 2
        : totalWeeks >= 3
          ? 1
          : 0
      : 0;

  const week0Monday = getMondayIso(startDate);
  const weeks: CustomProgramWeek[] = [];

  let peakTrackerKm = baselineKm;

  for (let wIdx = 0; wIdx < totalWeeks; wIdx++) {
    const weekNumber = wIdx + 1;
    const isTaper = taperWeeks > 0 && weekNumber > totalWeeks - taperWeeks;
    const isDeload =
      !isTaper &&
      ((totalWeeks === 4 && weekNumber === 3) ||
        (totalWeeks >= 5 && weekNumber % 4 === 0 && weekNumber < totalWeeks));

    const alloc = resolveWeeklyFocusAllocation(effectiveConfig, weekNumber, isTaper);

    // Volume mingguan bertahap dari baseline riwayat workouts.
    const buildFactor = Math.pow(1 + growthRate, Math.min(wIdx, Math.max(0, totalWeeks - taperWeeks - 1)));
    let weeklyKm = baselineKm * buildFactor;
    if (isDeload) {
      weeklyKm *= 0.78;
    } else if (isTaper) {
      const taperStep = totalWeeks - weekNumber; // 0 = minggu lomba, 1 = minggu H-14
      weeklyKm = peakTrackerKm * (taperStep === 0 ? 0.60 : 0.78);
    } else {
      peakTrackerKm = Math.max(peakTrackerKm, weeklyKm);
    }
    weeklyKm = round1(Math.max(6, weeklyKm));

    // Distribusi volume ke hari inti.
    const longShare = coreDays.length === 3 ? 0.42 : coreDays.length === 4 ? 0.36 : 0.32;
    const speedShare = alloc.speedPrimary
      ? alloc.speedSecondary
        ? 0.22
        : 0.28
      : 0;
    const totalSpeedShares = (alloc.speedPrimary ? speedShare : 0) + (alloc.speedSecondary ? speedShare : 0);
    const easyDaysCount = Math.max(
      1,
      coreDays.length - 1 - (alloc.speedPrimary ? 1 : 0) - (alloc.speedSecondary && secondarySpeedDow != null ? 1 : 0),
    );
    const easyShare = Math.max(0.10, (1 - longShare - totalSpeedShares) / easyDaysCount);

    let easySlotIdx = 0;
    const days: CustomDaySession[] = DAY_ORDER_MON_FIRST.map((dow) => {
      if (dow === optionalDay) {
        return buildEasyOrLightDay({
          dow,
          distanceKm: Math.min(3.5, Math.max(2.0, weeklyKm * 0.14)),
          lightInsert: null,
          paces,
          maxHr,
          restingHr,
          standingDrillsOnly: effectiveConfig.standingDrillsOnly,
          heatAdjusted: effectiveConfig.heatAdjusted,
          baseCadenceSpm,
          weekNo: weekNumber,
          isOptional: true,
        });
      }

      if (!coreDays.includes(dow)) {
        return makeDefaultRestDay(dow);
      }

      if (dow === longRunDow) {
        return buildLongRunDay({
          dow,
          distanceKm: weeklyKm * longShare,
          lightInsert: alloc.lightInsert,
          paces,
          maxHr,
          restingHr,
          standingDrillsOnly: effectiveConfig.standingDrillsOnly,
          heatAdjusted: effectiveConfig.heatAdjusted,
          baseCadenceSpm,
        });
      }

      if (alloc.speedPrimary && dow === primarySpeedDow) {
        return buildQualityDay({
          dow,
          focus: alloc.speedPrimary,
          weekNo: weekNumber,
          isTaper,
          isDeload,
          distanceKm: weeklyKm * speedShare,
          paces,
          maxHr,
          restingHr,
          heatAdjusted: effectiveConfig.heatAdjusted,
          baseCadenceSpm,
        });
      }

      if (alloc.speedSecondary && secondarySpeedDow != null && dow === secondarySpeedDow) {
        return buildQualityDay({
          dow,
          focus: alloc.speedSecondary,
          weekNo: weekNumber,
          isTaper,
          isDeload,
          distanceKm: weeklyKm * speedShare,
          paces,
          maxHr,
          restingHr,
          heatAdjusted: effectiveConfig.heatAdjusted,
          baseCadenceSpm,
        });
      }

      return buildEasyOrLightDay({
        dow,
        distanceKm: weeklyKm * easyShare,
        lightInsert: alloc.lightInsert,
        paces,
        maxHr,
        restingHr,
        standingDrillsOnly: effectiveConfig.standingDrillsOnly,
        heatAdjusted: effectiveConfig.heatAdjusted,
        baseCadenceSpm,
        weekNo: weekNumber,
        easySlotIndex: easySlotIdx++,
        focusPrimary: effectiveConfig.focusPrimary,
      });
    });

    const themeSuffix = isDeload ? ' · Deload' : '';
    weeks.push({
      weekNumber,
      theme: `${alloc.rotationTag}${themeSuffix}`,
      isDeload,
      days,
    });
  }

  // Tempelkan Checkpoint Otomatis & Hari Lomba pada mode target_race.
  if (effectiveConfig.mode === 'target_race' && raceIso) {
    const raceDn = dayNum(raceIso);
    const getWeekAndSlot = (targetIso: string): { wIdx: number; dIdx: number; dow: 0 | 1 | 2 | 3 | 4 | 5 | 6 } | null => {
      const targetDn = dayNum(targetIso);
      const wIdx = Math.floor((targetDn - dayNum(week0Monday)) / 7);
      if (wIdx < 0 || wIdx >= weeks.length) return null;
      const dow = ((targetDn - dayNum(addDays(week0Monday, wIdx * 7))) + 1) % 7 as 0 | 1 | 2 | 3 | 4 | 5 | 6;
      const dIdx = weeks[wIdx].days.findIndex((d) => d.dayOfWeek === dow);
      if (dIdx < 0) return null;
      return { wIdx, dIdx, dow };
    };

    if (effectiveConfig.autoCheckpoints) {
      const specs = buildAutoCheckpointSpecs(input.profile, effectiveConfig.heatAdjusted);
      const [z4Min, z4Max] = getDisplayZoneBpm(4, maxHr, restingHr);
      for (const spec of specs) {
        const targetIso = addDays(raceIso, -spec.targetDaysOut);
        if (dayNum(targetIso) < dayNum(todayIso)) continue;
        const slot = getWeekAndSlot(targetIso);
        if (!slot) continue;
        // Hindari menimpa race day itu sendiri.
        if (dayNum(targetIso) === raceDn) continue;
        const cpGuidance = buildPatternGuidance({
          pattern: spec.role,
          baseCadenceSpm,
          durationMin: spec.durationMin,
          distanceKm: spec.distanceKm,
          heatAdjusted: effectiveConfig.heatAdjusted,
          continuous: spec.continuous,
          riegelExponent: PREDICTION_RIEGEL_EXPONENT,
        });
        const cpDay: CustomDaySession = {
          dayOfWeek: slot.dow,
          dayLabel: DAY_LABEL_ID[slot.dow],
          sessionType: spec.role === 'checkpoint_tt' ? 'tempo' : 'long_run',
          title: spec.title,
          durationMin: spec.durationMin,
          distanceKm: spec.distanceKm,
          repeatCount: null,
          workSec: null,
          recoverSec: null,
          targetHrMin: z4Min,
          targetHrMax: z4Max,
          hrZone: 4,
          targetPaceMinSecPerKm: spec.targetPaceSecPerKm,
          targetPaceMaxSecPerKm: spec.targetPaceSecPerKm,
          notes: spec.notes,
          checkpointRole: spec.role,
          checkpointContinuous: spec.continuous,
          ...cpGuidance,
        };
        const syncedCp = syncDayWithBlocks(cpDay, maxHr, restingHr);
        if (spec.role === 'dress_rehearsal') {
          const syncedDur = syncedCp.durationMin ?? spec.durationMin;
          const syncedKm = syncedCp.distanceKm ?? spec.distanceKm;
          const kmLabel = syncedKm != null ? `${syncedKm.toFixed(1).replace('.', ',')} km` : null;
          const durLabel = syncedDur != null ? `~${syncedDur} menit` : null;
          const detail = [durLabel, kmLabel].filter(Boolean).join(' / ');
          syncedCp.notes = detail
            ? `Simulasi ritme & perlengkapan lomba (${detail}) termasuk pemanasan & pendinginan.`
            : 'Simulasi ritme & perlengkapan lomba termasuk pemanasan & pendinginan.';
        }
        weeks[slot.wIdx].days[slot.dIdx] = syncedCp;
      }
    }

    const raceSlot = getWeekAndSlot(raceIso);
    if (raceSlot) {
      const [rMin, rMax] = getDisplayZoneBpm(4, maxHr, restingHr);
      const raceGuidance = buildPatternGuidance({
        pattern: 'race',
        baseCadenceSpm,
        durationMin: Math.max(10, Math.round(paces.raceTimeSec / 60)),
        distanceKm: round1(paces.raceDistKm),
        heatAdjusted: effectiveConfig.heatAdjusted,
      });
      weeks[raceSlot.wIdx].days[raceSlot.dIdx] = {
        dayOfWeek: raceSlot.dow,
        dayLabel: DAY_LABEL_ID[raceSlot.dow],
        sessionType: 'race',
        title: `Hari Lomba ${input.profile.targetDistance}`,
        durationMin: Math.max(10, Math.round(paces.raceTimeSec / 60)),
        distanceKm: round1(paces.raceDistKm),
        repeatCount: null,
        workSec: null,
        recoverSec: null,
        targetHrMin: rMin,
        targetHrMax: rMax,
        hrZone: 4,
        targetPaceMinSecPerKm: paces.racePaceSecPerKm,
        targetPaceMaxSecPerKm: paces.racePaceSecPerKm,
        notes: effectiveConfig.heatAdjusted
          ? 'Target lomba dengan penyesuaian cuaca panas (+3%).'
          : 'Jalankan sesuai strategi pacing lomba.',
        ...raceGuidance,
      };
    }
  }

  const progId = input.id?.trim() || `flex-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id: progId,
    name: input.name?.trim() || buildDefaultProgramName(effectiveConfig, input.profile),
    level: 'custom',
    goalType: resolveGoalType(effectiveConfig, paces.raceDistKm),
    totalWeeks,
    restDays,
    weeks,
    startDate,
    status: 'active',
    generationLevel: 1,
    sourceTemplateId: 'flexible_builder',
    generatorConfig: effectiveConfig,
    createdAt: now,
    updatedAt: now,
  };
}

export interface FlexibleProgramPreview {
  programName: string;
  week1Summary: Array<{ dayLabel: string; title: string; kindLabel: string }>;
  weekAltSummary: Array<{ dayLabel: string; title: string; kindLabel: string }> | null;
  volumeStartKm: number;
  volumePeakKm: number;
  totalWeeks: number;
  taperWeeks: number;
  paceSource: ProgramPaceSource;
  paceSourceLabel: string;
  customOnly: true;
  rotationBadge: string | null;
  checkpoints: Array<{ title: string; role: CheckpointRole; distanceKm: number; continuous: boolean }>;
  guardrail: ProgramGuardrail;
  program: CustomProgram;
}

function summarizeWeekForPreview(week: CustomProgramWeek): Array<{ dayLabel: string; title: string; kindLabel: string }> {
  return week.days
    .filter((d) => d.sessionType !== 'rest')
    .map((d) => ({
      dayLabel: DAY_LABEL_ID[d.dayOfWeek],
      title: d.title,
      kindLabel: d.distanceKm != null ? `${d.distanceKm.toFixed(1)} km` : d.durationMin != null ? `${d.durationMin} mnt` : '—',
    }));
}

function weekTotalKm(week: CustomProgramWeek): number {
  return round1(
    week.days.reduce((sum, d) => sum + (d.sessionType === 'rest' || d.sessionType === 'race' ? 0 : (d.distanceKm ?? 0)), 0),
  );
}

export function buildFlexibleProgramPreview(input: Omit<GenerateProgramInput, 'id' | 'name'>): FlexibleProgramPreview {
  const now = input.now ?? Date.now();
  const program = generateFlexibleProgram({ ...input, now });
  const cfg = program.generatorConfig!;
  const maxHr = resolveMaxHr(input.profile, input.workouts as Workout[]) ?? DEFAULT_MAX_HR;
  const restingHr = zoneRestingHr(input.profile);
  const paceMeta = resolveTargetPaces(input.profile, cfg.heatAdjusted, cfg.mode, input.workouts, now, { maxHr, restingHr });
  const hardPair = isHardPair(cfg.focusPrimary, cfg.focusSecondary);
  const altWeek = hardPair
    ? program.weeks.find((w) => w.weekNumber > 1 && w.theme !== program.weeks[0]?.theme && !w.isDeload) ?? null
    : null;
  const nonDeloadKm = program.weeks.filter((w) => !w.isDeload).map(weekTotalKm);
  const volumeStartKm = weekTotalKm(program.weeks[0]);
  const volumePeakKm = nonDeloadKm.length > 0 ? Math.max(...nonDeloadKm) : volumeStartKm;

  const checkpoints: FlexibleProgramPreview['checkpoints'] = [];
  for (const w of program.weeks) {
    for (const d of w.days) {
      if (d.checkpointRole && d.distanceKm != null) {
        checkpoints.push({
          title: d.title,
          role: d.checkpointRole,
          distanceKm: d.distanceKm,
          continuous: d.checkpointContinuous === true,
        });
      }
    }
  }

  let rotationBadge: string | null = null;
  if (hardPair && cfg.daysPerWeek === 3) {
    rotationBadge = cfg.hardPairMode === 'alternate_1_1' ? 'Rotasi 1:1' : 'Rotasi 2:1';
  } else if (hardPair && cfg.daysPerWeek >= 4 && cfg.hardPairMode === 'two_quality') {
    rotationBadge = '2 Sesi Kualitas';
  }

  const taperWeeks =
    cfg.mode === 'target_race'
      ? program.totalWeeks >= 6
        ? 2
        : program.totalWeeks >= 3
          ? 1
          : 0
      : 0;

  return {
    programName: program.name,
    week1Summary: summarizeWeekForPreview(program.weeks[0]),
    weekAltSummary: altWeek ? summarizeWeekForPreview(altWeek) : null,
    volumeStartKm,
    volumePeakKm,
    totalWeeks: program.totalWeeks,
    taperWeeks,
    paceSource: paceMeta.paceSource,
    paceSourceLabel: PACE_SOURCE_LABEL[paceMeta.paceSource],
    customOnly: true,
    rotationBadge,
    checkpoints,
    guardrail: evaluateProgramGuardrail(cfg, input.profile, input.todayIso),
    program,
  };
}

/** Terapkan program fleksibel ke ScheduleState tanpa pernah mengubah UserProfile.targetRaceDate. */
export function applyFlexibleProgramToSchedule(
  state: ScheduleState,
  program: CustomProgram,
  maxHr?: number | null,
  restingHr?: number | null,
): ScheduleState {
  const applied = applyCustomProgramToSchedule(state, program, maxHr, restingHr);
  return {
    ...applied,
    customOnly: true,
  };
}

/**
 * Regenerasi hanya sisa minggu (sesi upcoming pada date >= todayIso).
 * Sesi completed, sesi lampau (< todayIso), dan seluruh checkpoint yang sudah punya workoutId WAJIB dipertahankan.
 */
export function regenerateRemainingProgramWeeks(
  existingState: ScheduleState,
  newProgram: CustomProgram,
  todayIso: string,
  maxHr?: number | null,
  restingHr?: number | null,
): ScheduleState {
  const todayDn = dayNum(todayIso);
  const existingCheckpoints = existingState.raceCheckpoints ?? [];
  const linkedCheckpoints = existingCheckpoints.filter((cp) => cp.workoutId != null);
  const linkedSessionIds = new Set(linkedCheckpoints.map((cp) => cp.sessionId).filter(Boolean));
  const linkedCheckpointIds = new Set(linkedCheckpoints.map((cp) => cp.id));

  const preservedSessions: PlanSession[] = (existingState.customSessions ?? []).filter((s) => {
    const meta = existingState.sessionMeta?.[s.id];
    const isCompleted =
      s.status === 'completed' ||
      meta?.status === 'completed' ||
      Boolean(s.completedWorkoutId) ||
      Boolean(meta?.completedWorkoutId) ||
      Boolean(existingState.done[s.id]);
    const isPast = dayNum(s.date) < todayDn;
    const isLinkedCheckpoint =
      linkedSessionIds.has(s.id) || (s.checkpointId != null && linkedCheckpointIds.has(s.checkpointId));
    return isCompleted || isPast || isLinkedCheckpoint;
  });

  const preservedDates = new Set(preservedSessions.filter((s) => s.kind !== 'race').map((s) => s.date));
  const preservedIds = new Set(preservedSessions.map((s) => s.id));

  const incomingRaw = customProgramToPlanSessions(newProgram, maxHr, restingHr);
  const mergedCheckpoints: RaceCheckpoint[] = [...linkedCheckpoints];
  const mergedCpIds = new Set(linkedCheckpoints.map((cp) => cp.id));
  const newFutureSessions: PlanSession[] = [];

  for (const session of incomingRaw) {
    if (dayNum(session.date) < todayDn) continue;
    if (preservedIds.has(session.id)) continue;
    if (session.kind !== 'race' && preservedDates.has(session.date)) continue;

    if (session.checkpointRole && session.distanceKm != null && session.distanceKm > 0) {
      const cpId = `cp-${newProgram.id}-${session.id}`.slice(0, 120);
      if (!mergedCpIds.has(cpId)) {
        const targetPaceSecPerKm =
          session.pace && session.pace[0] > 0 && session.pace[1] > 0
            ? Math.round((session.pace[0] + session.pace[1]) / 2)
            : null;
        mergedCheckpoints.push({
          id: cpId,
          sessionId: session.id,
          role: session.checkpointRole,
          continuous: session.checkpointContinuous === true,
          distanceKm: Math.round(session.distanceKm * 100) / 100,
          targetPaceSecPerKm,
          workoutId: null,
          actualTimeSec: null,
          predictedTargetSec: null,
        });
        mergedCpIds.add(cpId);
      }
      newFutureSessions.push({ ...session, checkpointId: cpId });
    } else {
      newFutureSessions.push(session);
    }
  }

  const combinedSessions = [...preservedSessions, ...newFutureSessions].sort(
    (a, b) => dayNum(a.date) - dayNum(b.date),
  );
  const activeDays = [0, 1, 2, 3, 4, 5, 6]
    .filter((d) => !newProgram.restDays.includes(d))
    .sort((a, b) => a - b);

  const { clearedByUser: _cl, deletedIds: _del, raceCheckpoints: _oldCp, ...rest } = existingState;
  return {
    ...rest,
    days: activeDays.length > 0 ? activeDays : existingState.days,
    overrides: {},
    initialized: true,
    customOnly: true,
    programTitle: newProgram.name,
    customSessions: combinedSessions,
    ...(mergedCheckpoints.length > 0 ? { raceCheckpoints: mergedCheckpoints } : {}),
  };
}
