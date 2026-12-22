export type StandardRaceDistance = '5K' | '10K' | '21.1K' | '42.2K';
export type RaceDistance = StandardRaceDistance | `${number}K`;
export type Source = 'fit' | 'gpx' | 'manual';
/** Cara menghitung zona HR: Karvonen (% HRR, default) atau % HRmaks. */
export type HrMethod = 'hrr' | 'hrmax';
export type WorkoutType = 'easy' | 'tempo' | 'interval' | 'long_run' | 'race' | 'walk';

export type SessionPattern =
  | 'recovery'
  | 'easy'
  | 'easy_strides'
  | 'long_run'
  | 'tempo'
  | 'interval'
  | 'race_test';

export interface LapSplit {
  km: number;
  paceSec: number;
  avgHr: number | null;
  avgCadence?: number | null;
  avgStepLengthM?: number | null;
  distM?: number;
  isPartial?: boolean;
}

export type LapStepType = 'warmup' | 'run' | 'recover' | 'cooldown' | 'lap';

export interface IntervalLap {
  lap: number;
  stepType?: LapStepType;
  durationSec: number;
  distanceKm: number;
  paceSec: number | null;
  avgHr: number | null;
  maxHr?: number | null;
  avgCadence?: number | null;
  avgStepLengthM?: number | null;
  calories?: number | null;
}

export interface Workout {
  id?: number;
  date: number;
  source: Source;
  workoutType: WorkoutType;
  distanceKm: number;
  durationSec: number;
  avgPaceSecPerKm: number;
  avgHr: number | null;
  maxHr: number | null;
  avgCadence: number | null;
  elevationGain: number | null;
  rpe: number | null;
  trimp?: number | null;
  efficiencyFactor?: number | null;
  laps: LapSplit[];
  note?: string;
  shoeId?: string;
  elapsedSec?: number;
  splitRatio?: number;
  hrZonePct?: [number, number, number, number, number];
  runSec?: number;
  walkSec?: number;
  runPaceSecPerKm?: number | null;
  walkCount?: number;
  calories?: number | null;
  maxCadence?: number | null;
  avgStepLengthM?: number | null;
  runAvgCadence?: number | null;
  runAvgStepLengthM?: number | null;
  runAvgHr?: number | null;
  runEfficiencyFactor?: number | null;
  walkPaceSecPerKm?: number | null;
  walkAvgHr?: number | null;
  walkAvgCadence?: number | null;
  walkAvgStepLengthM?: number | null;
  intervalLaps?: IntervalLap[];
  linkedScheduleId?: string | null;
  sessionPatternOverride?: SessionPattern | null;
  /** Versi parser/normalisasi yang menghasilkan rekaman ini (kosong = v1 / legacy). */
  parserVersion?: number;
}

export type WorkoutDraft = Omit<Workout, 'id' | 'trimp' | 'efficiencyFactor'>;

export type Sex = 'male' | 'female';

export interface UserProfile {
  id: 'default';
  age: number;
  restingHr: number;
  maxHr: number;
  /** Memilih koefisien Banister TRIMP. Kosong = 'male' (perilaku lama). */
  sex?: Sex;
  targetDistance: RaceDistance;
  /** Jarak lomba kustom dalam km (opsional, melengkapi label targetDistance seperti '7.7K'). */
  customDistanceKm?: number;
  targetRaceDate: number;
  targetTimeSec: number;
  weeklyTargetKm?: number;
  /** Kosong = 'hrr' (Karvonen). 'hrmax' mengabaikan Resting HR untuk zona. */
  hrMethod?: HrMethod;
  /** Preferensi kondisi suhu hari lomba untuk proyeksi & pacing ('cool' | 'humid_hot'). */
  raceWeatherCondition?: 'cool' | 'humid_hot';
}
