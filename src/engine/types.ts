// Kontrak tipe bersama murni untuk seluruh grup di src/engine/ (core/analytics/recovery/planner).
// File ini bebas efek runtime, tanpa import dari src/storage/, src/db/, src/components/, React, window, atau localStorage.

export type IsoDate = string; // YYYY-MM-DD (kalender, tanpa zona waktu)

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
  /** True untuk sesi lari bebas di luar program yang tidak boleh menautkan/menyelesaikan jadwal. */
  isUnscheduled?: boolean;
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

export interface HrBounds {
  maxHr: number;
  restingHr: number;
  hrMethod: HrMethod;
}

export type SleepCondition = 'cukup' | 'kurang' | 'pendek';
export type SleepStatus = 'adequate' | 'low' | 'short';
export type CanonicalSleepStatus = SleepStatus | 'unknown';
export type SleepAdaptationMode = 'normal' | 'light' | 'rest';
export type SleepEntrySource = 'sleepScores' | 'daily_sleep_v2' | 'sleepHistory' | 'none';

export interface SleepEntry {
  date: IsoDate;
  status: CanonicalSleepStatus;
  score: number | null;
  source: SleepEntrySource;
  updatedAt?: number;
}

export interface ShoeConfig {
  name: string;
  initialKm: number;
  maxKm: number;
  startDate?: string;
}

export interface ShoeItem {
  id: string;
  name: string;
  initialKm: number;
  maxKm: number;
  isDefault: boolean;
  retired?: boolean;
}

export type ShoeStatus = 'good' | 'warn' | 'replace';

export interface ShoeMileage {
  totalKm: number;
  remainingKm: number;
  pct: number;
  status: ShoeStatus;
}

export interface ShoeMileageEntry extends ShoeMileage {
  shoe: ShoeItem;
  loggedKm: number;
}

export type CurriculumId = 'nike5k' | 'progressive5k' | 'maf' | 'beginner8020' | 'custom';
export type Phase = 'base' | 'build' | 'taper' | 'race';
export type SessionKind = 'recovery' | 'speed' | 'long' | 'race' | 'rest';
export type Zone = 'easy' | 'interval' | 'race' | 'test' | 'maf';
export type TestKind = '3k' | '5k' | 'maf';
export type CheckpointRole = 'checkpoint_tt' | 'dress_rehearsal';

export type StepKind = 'warmup' | 'run' | 'recover' | 'cooldown';
export type DurationType = 'time' | 'distance' | 'open';
export type TargetType = 'hr_zone' | 'custom_hr' | 'pace' | 'none';

export interface SingleStep {
  id: string;
  type: 'step';
  kind: StepKind;
  durationType: DurationType;
  /** Detik jika durationType === 'time', meter jika 'distance' */
  durationValue?: number;
  targetType: TargetType;
  hrZone?: 1 | 2 | 3 | 4 | 5;
  hrRange?: [number, number];
  /** Detik per km [min, max] */
  paceRange?: [number, number];
  /** Target kadens [min, max] spm */
  cadenceRange?: [number, number];
  /** Target rasa usaha RPE [min, max] (1–10) */
  rpeRange?: [number, number];
  /** Abaikan alarm/target HR untuk blok singkat seperti strides */
  ignoreHr?: boolean;
  /** Instruksi eksekusi singkat per blok */
  instruction?: string;
  note?: string;
}

export interface RepeatBlock {
  id: string;
  type: 'repeat';
  count: number;
  steps: SingleStep[];
}

export type WorkoutBlock = SingleStep | RepeatBlock;

export type PlanSessionPattern =
  | 'easy'
  | 'cadence'
  | 'strides'
  | 'easy_strides'
  | 'race_pace'
  | 'tempo'
  | 'vo2max'
  | 'long'
  | 'recovery'
  | 'checkpoint_tt'
  | 'dress_rehearsal'
  | 'race';

export type PrimaryMetric = 'hr' | 'pace' | 'cadence' | 'form' | 'effort';

export interface ExecutionTip {
  title: string;
  body: string;
}

export interface Adjustment {
  code: 'high_load' | 'ef_up' | 'drift' | 'add_volume' | 'sleep_low' | 'sleep_moderate';
  badge: string;
  reason: string;
}

export type ScheduleStatus =
  | 'upcoming'
  | 'completed'
  | 'missed'
  | 'skipped_safe'
  | 'rescheduled';

export interface SleepAdaptationMeta {
  mode: SleepAdaptationMode;
  reason: string;
  originalSnapshot: PlanSession;
  source: 'auto' | 'manual_override';
  appliedForDate: IsoDate;
  appliedOnDate?: IsoDate;
  swappedWithDate?: IsoDate;
  swappedSessionId?: string;
  previousAdaptation?: Omit<SleepAdaptationMeta, 'previousAdaptation'>;
}

export interface PlanSession {
  id: string;
  weekNo: number; // 1..totalWeeks
  phase: Phase;
  kind: SessionKind;
  name: string;
  steps: string[];
  structuredSteps?: WorkoutBlock[];
  date: IsoDate; // tanggal efektif (setelah geser/ubah manual)
  baseDate: IsoDate; // tanggal hasil penjadwalan otomatis
  distanceKm: number | null;
  durationMin: number | null;
  note?: string;
  demoted?: boolean;
  zone?: Zone;
  hr?: [number, number] | null;
  pace?: [number, number] | null;
  test?: TestKind;
  repKm?: number;
  adjDurationMin?: number;
  paceDeltaSec?: number;
  convertedFrom?: SessionKind;
  adjustments?: Adjustment[];
  status?: ScheduleStatus;
  completedWorkoutId?: string;
  completedAt?: number;
  rescheduledFromDate?: IsoDate;
  originalDate?: IsoDate;
  manualLocked?: boolean;
  contentLocked?: boolean;
  sleepAdaptation?: SleepAdaptationMeta;
  checkpointRole?: CheckpointRole;
  checkpointContinuous?: boolean;
  checkpointId?: string;
  sessionPattern?: PlanSessionPattern;
  targetCadenceSpm?: [number, number];
  targetRpe?: [number, number];
  primaryMetric?: PrimaryMetric;
  ignoreHr?: boolean;
  formCues?: string[];
  executionTips?: ExecutionTip[];
}
