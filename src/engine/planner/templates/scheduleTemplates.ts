// Tipe model jadwal, builder sesi kustom, templat preset, dan pembaca kurikulum.
import { NIKE_5K_PLAN } from './nike5k.ts';
import type { Session, SessionKind } from './nike5k.ts';
import { PROGRESSIVE_5K, PROGRESSIVE_RACE_STEPS } from './progressive5k.ts';
import type { TestKind } from './progressive5k.ts';
import { MAF_5K, MAF_RACE_STEPS } from '../../core/maf.ts';
import type { Zone } from '../../core/hrZones.ts';
import { normalizeStructuredSteps } from '../workoutTypes.ts';
import type { RepeatBlock, SingleStep, WorkoutBlock } from '../workoutTypes.ts';
import type { IsoDate } from '../../dates.ts';
import {
  pickDefinedGuidanceFields,
  type ExecutionTip,
  type PlanSessionPattern,
  type PrimaryMetric,
} from '../sessionGuidance.ts';
import {
  adaptBeginnerSessionBySleepScore,
  BEGINNER_80_20_TEMPLATE,
  type DaySessionTemplate,
  type IntensityBucket,
  type ProgramTemplate8020,
  type WeekPlanTemplate,
  type WorkoutIntervalStep,
} from './beginner8020Template.ts';

export {
  BEGINNER_80_20_TEMPLATE,
  adaptBeginnerSessionBySleepScore,
  type DaySessionTemplate,
  type IntensityBucket,
  type ProgramTemplate8020,
  type WeekPlanTemplate,
  type WorkoutIntervalStep,
};

export const PROGRAM_TEMPLATES = {
  beginner8020: BEGINNER_80_20_TEMPLATE,
} as const;

export type CurriculumId = 'nike5k' | 'progressive5k' | 'maf' | 'beginner8020' | 'custom';
export type Phase = 'base' | 'build' | 'taper' | 'race';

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

export type SleepStatus = 'adequate' | 'low' | 'short';
export type SleepAdaptationMode = 'normal' | 'light' | 'rest';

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

export interface ScheduleSessionMeta {
  status?: ScheduleStatus;
  completedWorkoutId?: string;
  completedAt?: number;
  rescheduledFromDate?: IsoDate;
  originalDate?: IsoDate;
  manualLocked?: boolean;
  contentLocked?: boolean;
  /** Menandai pengguna sengaja melepas centang "Selesai" agar tidak langsung di-override ulang oleh kalkulasi otomatis. */
  manualUnchecked?: boolean;
  sleepAdaptation?: SleepAdaptationMeta;
}

export interface SleepBaselineSnapshot {
  sessionId: string;
  effectiveId: string;
  date: IsoDate;
  appliedSleep: 'cukup' | 'kurang' | 'pendek';
  wasBaseSession: boolean;
  original: PlanSession;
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
  demoted?: boolean; // speed → easy karena tidak ada hari yang tidak bersebelahan dengan Long Run
  zone?: Zone; // zona HR: easy (Easy/Long), interval, race, test
  hr?: [number, number] | null; // target bpm dari HR maks
  pace?: [number, number] | null; // target pace [minSec, maxSec] per km (opsional)
  test?: TestKind;
  repKm?: number; // jarak ulangan interval (km)
  // Diisi oleh adaptiveEngine
  adjDurationMin?: number;
  paceDeltaSec?: number; // + lebih lambat, − lebih cepat (detik/km)
  convertedFrom?: SessionKind;
  adjustments?: Adjustment[];
  // Status kepatuhan jadwal (lokal-first)
  status?: ScheduleStatus;
  completedWorkoutId?: string;
  completedAt?: number;
  rescheduledFromDate?: IsoDate;
  originalDate?: IsoDate;
  // Pengunci edit manual & metadata adaptasi tidur (Skema B+C+D)
  manualLocked?: boolean;
  contentLocked?: boolean;
  sleepAdaptation?: SleepAdaptationMeta;
  // Integrasi checkpoint Time Trial / Gladi Resik (opsional, backward-compatible)
  checkpointRole?: CheckpointRole;
  checkpointContinuous?: boolean;
  checkpointId?: string;
  // Panduan sesi dinamis per pola latihan (opsional, backward-compatible)
  sessionPattern?: PlanSessionPattern;
  targetCadenceSpm?: [number, number];
  targetRpe?: [number, number];
  primaryMetric?: PrimaryMetric;
  ignoreHr?: boolean;
  formCues?: string[];
  executionTips?: ExecutionTip[];
}

export type CheckpointRole = 'checkpoint_tt' | 'dress_rehearsal';

export interface PlanWeek {
  weekNo: number;
  phase: Phase;
  startIso: IsoDate;
  endIso: IsoDate;
  plannedKm: number | null; // target volume mingguan (hanya fase Base)
  title?: string; // judul fase kurikulum (mis. "Fondasi Lari-Jalan")
  deload?: boolean;
  sessions: PlanSession[];
}

export interface Plan {
  weeks: PlanWeek[];
  daysRemaining: number;
  weeksRemaining: number;
  baseWeeks: number;
  totalWeeks: number;
}

export interface PlanOptions {
  raceIso: IsoDate;
  todayIso: IsoDate;
  days: number[];
  raceName: string;
  startWeeklyKm: number;
  maxWeeklyKm: number;
  easyPaceSecPerKm: number;
  curriculum?: CurriculumId; // default 'nike5k'
  maxHr?: number | null; // untuk target bpm per sesi
  mafHr?: number | null; // HR MAF (180 − usia ± penyesuaian) untuk zona 'maf'
}

export interface Draft {
  id: string;
  kind: SessionKind;
  name: string;
  steps: string[];
  distanceKm: number | null;
  durationMin: number | null;
  demoted?: boolean;
  zone?: Zone;
  test?: TestKind;
  repKm?: number;
  fixedWeekday?: number;
}

export interface CustomSessionInput {
  id?: string;
  weekNo?: number;
  date: IsoDate;
  kind: SessionKind;
  name: string;
  distanceKm?: number | null;
  durationMin?: number | null;
  zone?: Zone;
  hr?: [number, number] | null;
  pace?: [number, number] | null;
  steps?: string[];
  structuredSteps?: WorkoutBlock[];
  note?: string;
  status?: ScheduleStatus;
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

export type PresetTemplateId = 'base5k' | 'base10k' | 'beginner8020' | 'empty';

export interface PresetTemplateOptions {
  todayIso: IsoDate;
  raceIso?: IsoDate | null;
  maxHr?: number | null;
  trainingDays?: number[];
}

export interface PresetSessionBlueprint {
  kind: SessionKind;
  name: string;
  distanceKm: number | null;
  durationMin: number;
  steps: string[];
}

export const PRESET_BLUEPRINTS: Record<'base5k' | 'base10k', PresetSessionBlueprint[]> = {
  base10k: [
    { kind: 'recovery', name: 'Easy Run Aerobik', distanceKm: 5, durationMin: 35, steps: ['Lari santai di zona HR mudah', 'Fokus ritme napas rileks'] },
    { kind: 'speed', name: 'Tempo Terkontrol', distanceKm: 6, durationMin: 38, steps: ['10 menit pemanasan', '18 menit tempo stabil', '10 menit pendinginan'] },
    { kind: 'recovery', name: 'Easy Run Pemulihan', distanceKm: 5, durationMin: 32, steps: ['Lari santai menjaga konsistensi'] },
    { kind: 'long', name: 'Long Run Dasar', distanceKm: 10, durationMin: 68, steps: ['Jaga detak jantung stabil di zona aerobik'] },
    { kind: 'recovery', name: 'Easy Run + Strides', distanceKm: 5.5, durationMin: 35, steps: ['30 menit easy run', '4 × 20 dtk strides rileks'] },
    { kind: 'speed', name: 'Interval 5×600m', distanceKm: 6.5, durationMin: 40, steps: ['10 menit pemanasan', '5 × 600m cepat, jeda 2 menit jalan', '10 menit pendinginan'] },
    { kind: 'recovery', name: 'Easy Run Ringan', distanceKm: 4.5, durationMin: 30, steps: ['Lari ringan menjaga kesegaran kaki'] },
    { kind: 'long', name: 'Long Run Progresif', distanceKm: 12, durationMin: 80, steps: ['Mulai santai, pertahankan ritme stabil hingga selesai'] },
  ],
  base5k: [
    { kind: 'recovery', name: 'Easy Run Aerobik', distanceKm: 3.5, durationMin: 25, steps: ['Lari santai di zona HR mudah'] },
    { kind: 'speed', name: 'Fartlek Ringan', distanceKm: 4, durationMin: 28, steps: ['10 menit pemanasan', '5 × (1 mnt cepat / 2 mnt santai)', '5 menit pendinginan'] },
    { kind: 'recovery', name: 'Easy Run Pemulihan', distanceKm: 3, durationMin: 22, steps: ['Jaga napas santai, bisa berbicara lancar'] },
    { kind: 'long', name: 'Long Run Dasar', distanceKm: 6, durationMin: 42, steps: ['Lari terjauh minggu ini dengan ritme nyaman'] },
    { kind: 'recovery', name: 'Easy Run + Strides', distanceKm: 4, durationMin: 28, steps: ['22 menit easy run', '4 × 20 dtk strides rileks'] },
    { kind: 'speed', name: 'Interval 4×400m', distanceKm: 4.5, durationMin: 32, steps: ['10 menit pemanasan', '4 × 400m ritme cepat, jeda 90 dtk jalan', '8 menit pendinginan'] },
    { kind: 'recovery', name: 'Easy Run Ringan', distanceKm: 3, durationMin: 22, steps: ['Pemulihan aktif sebelum long run'] },
    { kind: 'long', name: 'Long Run Akhir Pekan', distanceKm: 7.5, durationMin: 52, steps: ['Pertahankan detak jantung stabil hingga akhir'] },
  ],
};

const SPEED_MIN_MINUTES = 30;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function zoneForKind(kind: SessionKind): Zone {
  if (kind === 'speed') return 'interval';
  if (kind === 'race') return 'race';
  return 'easy';
}

export function buildCustomSessionRecord(input: CustomSessionInput, fallbackId: string): PlanSession {
  const name = input.name.trim() || 'Sesi Latihan';
  const distanceKm =
    input.kind === 'rest' && input.distanceKm === 0
      ? 0
      : typeof input.distanceKm === 'number' && Number.isFinite(input.distanceKm) && input.distanceKm > 0
        ? Math.round(input.distanceKm * 10) / 10
        : null;
  const durationMin =
    input.kind === 'rest' && input.durationMin === 0
      ? 0
      : typeof input.durationMin === 'number' && Number.isFinite(input.durationMin) && input.durationMin > 0
        ? Math.round(input.durationMin)
        : null;
  const hr: [number, number] | null =
    input.hr &&
    Number.isFinite(input.hr[0]) &&
    Number.isFinite(input.hr[1]) &&
    input.hr[0] > 0 &&
    input.hr[1] >= input.hr[0]
      ? [Math.round(input.hr[0]), Math.round(input.hr[1])]
      : null;
  const pace: [number, number] | null =
    input.pace &&
    Number.isFinite(input.pace[0]) &&
    Number.isFinite(input.pace[1]) &&
    input.pace[0] > 0 &&
    input.pace[1] > 0
      ? [Math.min(Math.round(input.pace[0]), Math.round(input.pace[1])), Math.max(Math.round(input.pace[0]), Math.round(input.pace[1]))]
      : null;
  const steps = (input.steps ?? []).map((s) => s.trim()).filter(Boolean);
  const structuredSteps =
    input.kind === 'rest' && Array.isArray(input.structuredSteps) && input.structuredSteps.length === 0
      ? []
      : normalizeStructuredSteps(input.structuredSteps);
  const note = input.note?.trim() ? input.note.trim() : undefined;

  return {
    id: input.id?.trim() || fallbackId,
    weekNo:
      typeof input.weekNo === 'number' && Number.isInteger(input.weekNo) && input.weekNo >= 1
        ? input.weekNo
        : 1,
    phase: input.kind === 'race' ? 'race' : 'build',
    kind: input.kind,
    name,
    steps,
    ...(structuredSteps !== undefined ? { structuredSteps } : {}),
    date: input.date,
    baseDate: input.date,
    distanceKm,
    durationMin,
    zone: input.zone ?? zoneForKind(input.kind),
    hr,
    ...(pace ? { pace } : {}),
    ...(note ? { note } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.rescheduledFromDate ? { rescheduledFromDate: input.rescheduledFromDate } : {}),
    ...(input.originalDate ? { originalDate: input.originalDate } : {}),
    ...(input.manualLocked ? { manualLocked: true } : {}),
    ...(typeof input.contentLocked === 'boolean' ? { contentLocked: input.contentLocked } : {}),
    ...(input.sleepAdaptation ? { sleepAdaptation: input.sleepAdaptation } : {}),
    ...(input.checkpointRole ? { checkpointRole: input.checkpointRole } : {}),
    ...(input.checkpointRole && input.checkpointContinuous !== undefined
      ? { checkpointContinuous: Boolean(input.checkpointContinuous) }
      : {}),
    ...(input.checkpointId?.trim() ? { checkpointId: input.checkpointId.trim() } : {}),
    ...pickDefinedGuidanceFields(input),
  };
}

export function beginnerDayToKind(day: DaySessionTemplate): SessionKind {
  if (day.bucket === 'high_20') return 'speed';
  if (day.dayOfWeek === 6) return 'long';
  return 'recovery';
}

export function beginnerDayPrimaryTargets(day: DaySessionTemplate): {
  hr: [number, number] | null;
  pace: [number, number] | null;
} {
  const work = day.steps.find((s) => s.phase === 'work') ?? day.steps[0];
  if (!work) return { hr: null, pace: null };
  return {
    hr: [work.targetHrMin, work.targetHrMax],
    pace:
      work.targetPaceMinSecPerKm != null && work.targetPaceMaxSecPerKm != null
        ? [work.targetPaceMinSecPerKm, work.targetPaceMaxSecPerKm]
        : null,
  };
}

const fmtStepSec = (sec: number) =>
  sec >= 60 && sec % 60 === 0 ? `${sec / 60} menit` : `${sec} detik`;

export function beginnerDayToStepStrings(day: DaySessionTemplate): string[] {
  const warmup = day.steps.filter((s) => s.phase === 'warmup');
  const cooldown = day.steps.filter((s) => s.phase === 'cooldown');
  const main = day.steps.filter((s) => s.phase === 'work' || s.phase === 'recover');
  const fmtLine = (s: WorkoutIntervalStep) =>
    `${fmtStepSec(s.durationSec)} (${s.targetHrMin}–${s.targetHrMax} bpm) — ${s.instruction}`;

  const out: string[] = [];
  for (const s of warmup) out.push(`Pemanasan ${fmtLine(s)}`);
  if (day.repeatCount && day.repeatCount > 1 && main.length > 0) {
    out.push(`${day.repeatCount}× [${main.map(fmtLine).join(' + ')}]`);
  } else {
    for (const s of main) out.push(fmtLine(s));
  }
  for (const s of cooldown) out.push(`Pendinginan ${fmtLine(s)}`);
  return out;
}

export function beginnerStepsToWorkoutBlocks(
  day: DaySessionTemplate,
  idPrefix = 'b8020',
): WorkoutBlock[] {
  const toSingle = (s: WorkoutIntervalStep, idx: number): SingleStep => ({
    id: `${idPrefix}-s-${idx}`,
    type: 'step',
    kind:
      s.phase === 'warmup'
        ? 'warmup'
        : s.phase === 'cooldown'
          ? 'cooldown'
          : s.phase === 'recover'
            ? 'recover'
            : 'run',
    durationType: 'time',
    durationValue: s.durationSec,
    targetType: 'custom_hr',
    hrRange: [s.targetHrMin, s.targetHrMax],
    note: s.instruction,
  });

  const blocks: WorkoutBlock[] = [];
  const warmup = day.steps.filter((s) => s.phase === 'warmup');
  const main = day.steps.filter((s) => s.phase === 'work' || s.phase === 'recover');
  const cooldown = day.steps.filter((s) => s.phase === 'cooldown');

  let idx = 0;
  for (const w of warmup) {
    blocks.push(toSingle(w, idx++));
  }
  if (day.repeatCount && day.repeatCount > 1 && main.length > 0) {
    const repeatBlock: RepeatBlock = {
      id: `${idPrefix}-rep-${idx++}`,
      type: 'repeat',
      count: day.repeatCount,
      steps: main.map((m, subIdx) => toSingle(m, idx + subIdx)),
    };
    idx += main.length;
    blocks.push(repeatBlock);
  } else {
    for (const m of main) {
      blocks.push(toSingle(m, idx++));
    }
  }
  for (const c of cooldown) {
    blocks.push(toSingle(c, idx++));
  }

  return normalizeStructuredSteps(blocks) ?? [];
}

export function estimateSpeedMinutes(steps: string[]): number {
  let sum = 0;
  for (const s of steps) {
    const m = /^(?:(\d+) x )?(\d+):(\d{2})\b/.exec(s);
    if (m) sum += (m[1] ? Number(m[1]) : 1) * (Number(m[2]) + Number(m[3]) / 60);
  }
  return Math.max(SPEED_MIN_MINUTES, Math.round(sum));
}

/** Durasi/jarak sesi templat Nike. Nama "25:00" = menit; "3.2K / 2 Mile" = km (dikonversi lewat easy pace). */
export function sessionLoad(
  s: Pick<Session, 'kind' | 'name' | 'steps'>,
  easyPaceSec: number,
): { durationMin: number | null; distanceKm: number | null } {
  if (s.kind === 'race' || s.kind === 'rest') return { durationMin: null, distanceKm: null };
  if (s.kind === 'speed') return { durationMin: estimateSpeedMinutes(s.steps), distanceKm: null };
  const safeEasyPace = Number.isFinite(easyPaceSec) && easyPaceSec > 0 ? easyPaceSec : 360;
  const t = /^(\d+):(\d{2})/.exec(s.name);
  if (t) {
    const min = Number(t[1]) + Number(t[2]) / 60;
    return { durationMin: Math.round(min), distanceKm: round1((min * 60) / safeEasyPace) };
  }
  const k = /^(\d+(?:\.\d+)?)K\b/.exec(s.name);
  if (k) {
    const km = Number(k[1]);
    return { durationMin: Math.round((km * safeEasyPace) / 60), distanceKm: km };
  }
  return { durationMin: null, distanceKm: null };
}

export interface TplSession {
  key: number;
  kind: SessionKind;
  name: string;
  steps: string[];
  structuredSteps?: WorkoutBlock[];
  zone: Zone;
  durationMin: number | null;
  distanceKm: number | null;
  hr?: [number, number] | null;
  pace?: [number, number] | null;
  note?: string;
  test?: TestKind;
  repKm?: number;
  fixedWeekday?: number;
}

export interface CurriculumTemplate {
  weeks: Array<{ title?: string; deload?: boolean; sessions: TplSession[] }>;
  idPrefix: string;
  capRecovery: boolean; // kunci Easy/Recovery ≤ 30 menit (templat Nike); kurikulum Progresif sudah menetapkan durasinya sendiri
  taperCut: boolean; // pangkas minggu terakhir (templat Nike); Progresif sudah memuat taper sendiri
  keepPreRaceDay: boolean; // Progresif memprogram shake-out sehari sebelum lomba
  raceSteps: string[];
}

export function buildCurriculumTemplate(c: CurriculumId, easyPace: number): CurriculumTemplate {
  const safeEasyPace = Number.isFinite(easyPace) && easyPace > 0 ? easyPace : 360;
  if (c === 'beginner8020') {
    return {
      idPrefix: 'b80-',
      capRecovery: false,
      taperCut: false,
      keepPreRaceDay: true,
      raceSteps: [],
      weeks: BEGINNER_80_20_TEMPLATE.weeks.map((w) => ({
        title: w.theme,
        deload: w.isDeload,
        sessions: w.days
          .filter((d) => !d.isRestDay)
          .map((d, key): TplSession => {
            const kind = beginnerDayToKind(d);
            const targets = beginnerDayPrimaryTargets(d);
            return {
              key,
              kind,
              name: d.title,
              steps: beginnerDayToStepStrings(d),
              structuredSteps: beginnerStepsToWorkoutBlocks(d, `b80-w${w.weekNumber}-d${d.dayOfWeek}`),
              zone: kind === 'speed' ? 'interval' : 'easy',
              durationMin: d.totalDurationMin,
              distanceKm: d.estimatedDistanceKm,
              hr: targets.hr,
              pace: targets.pace,
              note: d.notes,
              fixedWeekday: d.dayOfWeek,
            };
          }),
      })),
    };
  }
  if (c === 'maf') {
    return {
      idPrefix: 'm',
      capRecovery: false,
      taperCut: false,
      keepPreRaceDay: true,
      raceSteps: MAF_RACE_STEPS,
      weeks: MAF_5K.map((w) => ({
        title: w.title,
        deload: w.deload,
        sessions: w.sessions.map((x, key) => ({
          ...x,
          key,
          distanceKm: x.kind === 'speed' ? null : round1((x.durationMin * 60) / safeEasyPace),
        })),
      })),
    };
  }
  if (c === 'progressive5k') {
    return {
      idPrefix: 'p',
      capRecovery: false,
      taperCut: false,
      keepPreRaceDay: true,
      raceSteps: PROGRESSIVE_RACE_STEPS,
      weeks: PROGRESSIVE_5K.map((w) => ({
        title: w.title,
        deload: w.deload,
        sessions: w.sessions.map((x, key) => ({
          ...x,
          key,
          distanceKm: x.kind === 'speed' ? null : round1((x.durationMin * 60) / safeEasyPace),
        })),
      })),
    };
  }
  return {
    idPrefix: 'n',
    capRecovery: true,
    taperCut: true,
    keepPreRaceDay: false,
    raceSteps: [],
    weeks: NIKE_5K_PLAN.map((w) => ({
      sessions: w.sessions.flatMap((x, key): TplSession[] =>
        x.kind === 'race'
          ? []
          : [
              {
                key,
                kind: x.kind,
                name: x.name,
                steps: x.steps,
                zone: x.kind === 'speed' ? 'interval' : 'easy',
                ...sessionLoad(x, safeEasyPace),
              },
            ],
      ),
    })),
  };
}
