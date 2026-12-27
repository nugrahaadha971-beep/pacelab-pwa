// Mutasi murni (immutable) untuk ScheduleState: geser tanggal, centang selesai, sleep score, sesi kustom, dan reset.
import type { SessionKind } from './templates/nike5k.ts';
import { hrRange } from '../core/hrZones.ts';
import type { Zone } from '../core/hrZones.ts';
import { normalizeStructuredSteps } from './workoutTypes.ts';
import { addDays, dayNum, fromDayNum, getMondayIso, isValidIso, weekdayOf } from '../dates.ts';
import type { IsoDate } from '../dates.ts';
import { extractSessionGuidanceFields } from './sessionGuidance.ts';
import {
  BEGINNER_80_20_TEMPLATE,
  beginnerDayPrimaryTargets,
  beginnerDayToKind,
  beginnerDayToStepStrings,
  beginnerStepsToWorkoutBlocks,
  buildCustomSessionRecord,
  PRESET_BLUEPRINTS,
} from './templates/scheduleTemplates.ts';
import type {
  CheckpointRole,
  CustomSessionInput,
  Phase,
  PlanSession,
  PresetTemplateId,
  PresetTemplateOptions,
  ScheduleSessionMeta,
  ScheduleStatus,
  SleepAdaptationMeta,
  SleepAdaptationMode,
  SleepBaselineSnapshot,
  SleepStatus,
} from './templates/scheduleTemplates.ts';

export interface RaceCheckpoint {
  id: string;
  sessionId: string;
  role: CheckpointRole;
  continuous: boolean;
  distanceKm: number;
  targetPaceSecPerKm: number | null;
  workoutId: string | null;
  actualTimeSec: number | null;
  predictedTargetSec: number | null;
}

export interface RaceResult {
  workoutId: string;
  actualTimeSec: number;
}

export interface ScheduleState {
  /** Hari latihan rutin (0 = Minggu … 6 = Sabtu). */
  days: number[];
  /** Geser semua sesi (hari); hari lomba tidak ikut bergeser. */
  shift: number;
  /** Tanggal manual per id sesi. */
  overrides: Record<string, IsoDate>;
  /** Centang manual "Selesai". */
  done: Record<string, true>;
  /** Sesi latihan kustom milik pengguna. */
  customSessions?: PlanSession[];
  /** Nama program latihan aktif milik pengguna. */
  programTitle?: string;
  /** Jika true, kalender hanya menampilkan sesi kustom (+ hari lomba) tanpa sesi kurikulum bawaan. */
  customOnly?: boolean;
  /** Menandai jadwal sudah pernah diinisialisasi/disimpan pengguna. */
  initialized?: boolean;
  /** Menandai pengguna sengaja mengosongkan jadwal agar tidak digenerate ulang ke default. */
  clearedByUser?: boolean;
  /** Daftar id sesi bawaan yang dihapus secara individual oleh pengguna. */
  deletedIds?: string[];
  /** Riwayat Sleep Score (1–100) per tanggal lokal YYYY-MM-DD. */
  sleepScores?: Record<IsoDate, number>;
  /** Keputusan pengguna (diterima/ditolak) atas saran adaptasi mesin per id saran. */
  adaptationDecisions?: Record<string, 'accepted' | 'rejected'>;
  /** Metadata kepatuhan jadwal per id sesi (status, workoutId tertaut, asal rescheduling). */
  sessionMeta?: Record<string, ScheduleSessionMeta>;
  /** Snapshot sesi asli per tanggal lokal sebelum penyesuaian durasi tidur diterapkan (mencegah reduksi bertumpuk). */
  sleepBaselines?: Record<IsoDate, SleepBaselineSnapshot>;
  /** Riwayat kondisi tidur harian ('adequate' | 'low' | 'short') per tanggal YYYY-MM-DD. */
  sleepHistory?: Record<IsoDate, SleepStatus>;
  /** Daftar checkpoint Time Trial / Gladi Resik yang terhubung ke sesi program. */
  raceCheckpoints?: RaceCheckpoint[];
  /** Hasil lomba utama (tanpa status ganda completed/missed; dihitung saat tampil). */
  raceResult?: RaceResult;
}

export type AdaptationDecisionStatus = 'pending' | 'accepted' | 'rejected';

export const DEFAULT_SCHEDULE_STATE: ScheduleState = { days: [2, 4, 6, 0], shift: 0, overrides: {}, done: {} };
export const SHIFT_LIMIT = 60;
export const MIN_TRAINING_DAYS = 3;
export const DEFAULT_SLEEP_SCORE: number | null = null;

const CUSTOM_KINDS: readonly SessionKind[] = ['recovery', 'long', 'speed', 'race', 'rest'];
const VALID_PHASES: readonly Phase[] = ['base', 'build', 'taper', 'race'];
const VALID_ZONES: readonly Zone[] = ['easy', 'interval', 'race', 'test', 'maf'];
const VALID_STATUSES: readonly ScheduleStatus[] = [
  'upcoming',
  'completed',
  'missed',
  'skipped_safe',
  'rescheduled',
];

const VALID_ADAPTATION_MODES: readonly SleepAdaptationMode[] = ['normal', 'light', 'rest'];

export function normalizeSleepStatus(raw: unknown): SleepStatus | null {
  if (raw === 'adequate' || raw === 'cukup') return 'adequate';
  if (raw === 'low' || raw === 'kurang') return 'low';
  if (raw === 'short' || raw === 'pendek') return 'short';
  return null;
}

function normalizeSleepAdaptationMeta(
  raw: unknown,
  allowPrevious: false,
): Omit<SleepAdaptationMeta, 'previousAdaptation'> | null;
function normalizeSleepAdaptationMeta(
  raw: unknown,
  allowPrevious?: boolean,
): SleepAdaptationMeta | null;
function normalizeSleepAdaptationMeta(
  raw: unknown,
  allowPrevious = true,
): SleepAdaptationMeta | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const mode =
    typeof r.mode === 'string' && VALID_ADAPTATION_MODES.includes(r.mode as SleepAdaptationMode)
      ? (r.mode as SleepAdaptationMode)
      : null;
  const source =
    r.source === 'auto' || r.source === 'manual_override' ? r.source : null;
  const appliedForDate = isValidIso(r.appliedForDate) ? r.appliedForDate : null;
  const appliedOnDate = isValidIso(r.appliedOnDate) ? r.appliedOnDate : undefined;
  const reason = typeof r.reason === 'string' ? r.reason.trim() : '';
  const rawSnap = normalizeStoredSession(r.originalSnapshot);
  if (!mode || !source || !appliedForDate || !rawSnap) return null;
  const { sleepAdaptation: _nested, ...cleanSnap } = rawSnap;
  const swappedWithDate = isValidIso(r.swappedWithDate) ? r.swappedWithDate : undefined;
  const swappedSessionId =
    typeof r.swappedSessionId === 'string' && r.swappedSessionId.trim()
      ? r.swappedSessionId.trim()
      : undefined;
  const previousAdaptation =
    allowPrevious && r.previousAdaptation != null
      ? (normalizeSleepAdaptationMeta(r.previousAdaptation, false) ?? undefined)
      : undefined;

  return {
    mode,
    reason,
    originalSnapshot: cleanSnap,
    source,
    appliedForDate,
    ...(appliedOnDate ? { appliedOnDate } : {}),
    ...(swappedWithDate ? { swappedWithDate } : {}),
    ...(swappedSessionId ? { swappedSessionId } : {}),
    ...(previousAdaptation ? { previousAdaptation } : {}),
  };
}

function normalizeSessionMetaEntry(raw: unknown): ScheduleSessionMeta | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const status =
    typeof r.status === 'string' && VALID_STATUSES.includes(r.status as ScheduleStatus)
      ? (r.status as ScheduleStatus)
      : undefined;
  const completedWorkoutId =
    typeof r.completedWorkoutId === 'string' && r.completedWorkoutId.trim()
      ? r.completedWorkoutId.trim()
      : undefined;
  const completedAt =
    typeof r.completedAt === 'number' && Number.isFinite(r.completedAt) && r.completedAt > 0
      ? Math.round(r.completedAt)
      : undefined;
  const rescheduledFromDate = isValidIso(r.rescheduledFromDate) ? r.rescheduledFromDate : undefined;
  const originalDate = isValidIso(r.originalDate) ? r.originalDate : undefined;
  const manualLocked = r.manualLocked === true ? true : undefined;
  const contentLocked = typeof r.contentLocked === 'boolean' ? r.contentLocked : undefined;
  const manualUnchecked = r.manualUnchecked === true ? true : undefined;
  const sleepAdaptation = normalizeSleepAdaptationMeta(r.sleepAdaptation) ?? undefined;

  if (
    !status &&
    !completedWorkoutId &&
    !completedAt &&
    !rescheduledFromDate &&
    !originalDate &&
    !manualLocked &&
    contentLocked === undefined &&
    !manualUnchecked &&
    !sleepAdaptation
  ) {
    return null;
  }
  return {
    ...(status ? { status } : {}),
    ...(completedWorkoutId ? { completedWorkoutId } : {}),
    ...(completedAt ? { completedAt } : {}),
    ...(rescheduledFromDate ? { rescheduledFromDate } : {}),
    ...(originalDate ? { originalDate } : {}),
    ...(manualLocked ? { manualLocked } : {}),
    ...(contentLocked !== undefined ? { contentLocked } : {}),
    ...(manualUnchecked ? { manualUnchecked } : {}),
    ...(sleepAdaptation ? { sleepAdaptation } : {}),
  };
}

export function normalizeStoredSession(raw: unknown): PlanSession | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  if (!id || !name) return null;
  if (typeof r.kind !== 'string' || !CUSTOM_KINDS.includes(r.kind as SessionKind)) return null;
  const kind = r.kind as SessionKind;
  if (!isValidIso(r.date)) return null;
  const date = r.date;
  const baseDate = isValidIso(r.baseDate) ? r.baseDate : date;
  const weekNo = typeof r.weekNo === 'number' && Number.isInteger(r.weekNo) && r.weekNo >= 1 ? r.weekNo : 1;
  const phase: Phase = typeof r.phase === 'string' && VALID_PHASES.includes(r.phase as Phase)
    ? (r.phase as Phase)
    : kind === 'race'
      ? 'race'
      : 'build';
  const steps = Array.isArray(r.steps)
    ? r.steps.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
    : [];
  const distanceKm =
    kind === 'rest' && r.distanceKm === 0
      ? 0
      : typeof r.distanceKm === 'number' && Number.isFinite(r.distanceKm) && r.distanceKm > 0
        ? Math.round(r.distanceKm * 10) / 10
        : null;
  const durationMin =
    kind === 'rest' && r.durationMin === 0
      ? 0
      : typeof r.durationMin === 'number' && Number.isFinite(r.durationMin) && r.durationMin > 0
        ? Math.round(r.durationMin)
        : null;
  let hr: [number, number] | null = null;
  if (
    Array.isArray(r.hr) &&
    r.hr.length === 2 &&
    typeof r.hr[0] === 'number' &&
    typeof r.hr[1] === 'number' &&
    Number.isFinite(r.hr[0]) &&
    Number.isFinite(r.hr[1]) &&
    r.hr[0] > 0 &&
    r.hr[1] >= r.hr[0]
  ) {
    hr = [Math.round(r.hr[0]), Math.round(r.hr[1])];
  }
  let pace: [number, number] | null = null;
  if (
    Array.isArray(r.pace) &&
    r.pace.length === 2 &&
    typeof r.pace[0] === 'number' &&
    typeof r.pace[1] === 'number' &&
    Number.isFinite(r.pace[0]) &&
    Number.isFinite(r.pace[1]) &&
    r.pace[0] > 0 &&
    r.pace[1] > 0
  ) {
    const a = Math.round(r.pace[0]);
    const b = Math.round(r.pace[1]);
    pace = [Math.min(a, b), Math.max(a, b)];
  }
  const zone: Zone = typeof r.zone === 'string' && VALID_ZONES.includes(r.zone as Zone)
    ? (r.zone as Zone)
    : kind === 'speed'
      ? 'interval'
      : kind === 'race'
        ? 'race'
        : 'easy';
  const note =
    typeof r.note === 'string' && r.note.trim()
      ? r.note.trim()
      : typeof r.notes === 'string' && r.notes.trim()
        ? r.notes.trim()
        : undefined;
  const structuredSteps =
    kind === 'rest' && Array.isArray(r.structuredSteps) && r.structuredSteps.length === 0
      ? []
      : normalizeStructuredSteps(r.structuredSteps);
  const meta = normalizeSessionMetaEntry(r);
  const convertedFrom =
    typeof r.convertedFrom === 'string' && CUSTOM_KINDS.includes(r.convertedFrom as SessionKind)
      ? (r.convertedFrom as SessionKind)
      : undefined;

  const checkpointRole: CheckpointRole | undefined =
    r.checkpointRole === 'checkpoint_tt' || r.checkpointRole === 'dress_rehearsal'
      ? r.checkpointRole
      : undefined;
  const checkpointContinuous =
    checkpointRole && typeof r.checkpointContinuous === 'boolean'
      ? r.checkpointContinuous
      : undefined;
  const checkpointId =
    typeof r.checkpointId === 'string' && r.checkpointId.trim()
      ? r.checkpointId.trim()
      : undefined;

  return {
    id,
    weekNo,
    phase,
    kind,
    name,
    steps,
    ...(structuredSteps !== undefined ? { structuredSteps } : {}),
    date,
    baseDate,
    distanceKm,
    durationMin,
    zone,
    hr,
    ...(pace ? { pace } : {}),
    ...(note ? { note } : {}),
    ...(convertedFrom ? { convertedFrom } : {}),
    ...(checkpointRole ? { checkpointRole } : {}),
    ...(checkpointContinuous !== undefined ? { checkpointContinuous } : {}),
    ...(checkpointId ? { checkpointId } : {}),
    ...extractSessionGuidanceFields(r),
    ...(meta ?? {}),
  };
}

export function normalizeRaceCheckpoint(raw: unknown): RaceCheckpoint | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  const sessionId = typeof r.sessionId === 'string' ? r.sessionId.trim() : '';
  const role: CheckpointRole | null =
    r.role === 'checkpoint_tt' || r.role === 'dress_rehearsal' ? r.role : null;
  const distanceKm =
    typeof r.distanceKm === 'number' && Number.isFinite(r.distanceKm) && r.distanceKm > 0
      ? Math.round(r.distanceKm * 100) / 100
      : null;
  if (!id || !role || distanceKm == null) return null;
  const continuous = r.continuous === true;
  const targetPaceSecPerKm =
    typeof r.targetPaceSecPerKm === 'number' && Number.isFinite(r.targetPaceSecPerKm) && r.targetPaceSecPerKm > 0
      ? Math.round(r.targetPaceSecPerKm)
      : null;
  const workoutId =
    typeof r.workoutId === 'string' && r.workoutId.trim() ? r.workoutId.trim() : null;
  const actualTimeSec =
    typeof r.actualTimeSec === 'number' && Number.isFinite(r.actualTimeSec) && r.actualTimeSec > 0
      ? Math.round(r.actualTimeSec)
      : null;
  const predictedTargetSec =
    continuous &&
    typeof r.predictedTargetSec === 'number' &&
    Number.isFinite(r.predictedTargetSec) &&
    r.predictedTargetSec > 0
      ? Math.round(r.predictedTargetSec)
      : null;
  return {
    id,
    sessionId,
    role,
    continuous,
    distanceKm,
    targetPaceSecPerKm,
    workoutId,
    actualTimeSec,
    predictedTargetSec,
  };
}

function normalizeRaceResult(raw: unknown): RaceResult | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const workoutId = typeof r.workoutId === 'string' ? r.workoutId.trim() : '';
  const actualTimeSec =
    typeof r.actualTimeSec === 'number' && Number.isFinite(r.actualTimeSec) && r.actualTimeSec > 0
      ? Math.round(r.actualTimeSec)
      : null;
  if (!workoutId || actualTimeSec == null) return undefined;
  return { workoutId, actualTimeSec };
}

export function normalizeScheduleState(raw: unknown): ScheduleState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const days = Array.isArray(r.days)
    ? [...new Set(r.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    : [];
  const shift = typeof r.shift === 'number' && Number.isInteger(r.shift) ? Math.max(-SHIFT_LIMIT, Math.min(SHIFT_LIMIT, r.shift)) : 0;
  const overrides: Record<string, IsoDate> = {};
  if (typeof r.overrides === 'object' && r.overrides !== null) {
    for (const [k, v] of Object.entries(r.overrides)) if (isValidIso(v)) overrides[k] = v;
  }
  const done: Record<string, true> = {};
  if (typeof r.done === 'object' && r.done !== null) {
    for (const [k, v] of Object.entries(r.done)) if (v === true) done[k] = true;
  }
  const customSessions = Array.isArray(r.customSessions)
    ? r.customSessions.map((s) => normalizeStoredSession(s)).filter((s): s is PlanSession => s !== null)
    : [];
  const programTitle = typeof r.programTitle === 'string' && r.programTitle.trim() ? r.programTitle.trim() : '';

  const deletedIds = Array.isArray(r.deletedIds)
    ? [...new Set(r.deletedIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map((id) => id.trim()))]
    : [];

  const sleepScores: Record<IsoDate, number> = {};
  if (typeof r.sleepScores === 'object' && r.sleepScores !== null) {
    for (const [k, v] of Object.entries(r.sleepScores)) {
      if (isValidIso(k) && typeof v === 'number' && Number.isFinite(v)) {
        sleepScores[k] = Math.max(1, Math.min(100, Math.round(v)));
      }
    }
  }

  const adaptationDecisions: Record<string, 'accepted' | 'rejected'> = {};
  if (typeof r.adaptationDecisions === 'object' && r.adaptationDecisions !== null) {
    for (const [k, v] of Object.entries(r.adaptationDecisions)) {
      if (k.trim() && (v === 'accepted' || v === 'rejected')) {
        adaptationDecisions[k.trim()] = v;
      }
    }
  }

  const sessionMeta: Record<string, ScheduleSessionMeta> = {};
  if (typeof r.sessionMeta === 'object' && r.sessionMeta !== null) {
    for (const [k, v] of Object.entries(r.sessionMeta)) {
      if (!k.trim()) continue;
      const entry = normalizeSessionMetaEntry(v);
      if (entry) sessionMeta[k.trim()] = entry;
    }
  }

  const sleepBaselines: Record<IsoDate, SleepBaselineSnapshot> = {};
  if (typeof r.sleepBaselines === 'object' && r.sleepBaselines !== null) {
    for (const [k, v] of Object.entries(r.sleepBaselines)) {
      if (!isValidIso(k) || typeof v !== 'object' || v === null) continue;
      const entry = v as Record<string, unknown>;
      const sessionId = typeof entry.sessionId === 'string' ? entry.sessionId.trim() : '';
      const effectiveId = typeof entry.effectiveId === 'string' ? entry.effectiveId.trim() : '';
      const appliedSleep = entry.appliedSleep;
      const original = normalizeStoredSession(entry.original);
      if (
        sessionId &&
        effectiveId &&
        (appliedSleep === 'cukup' || appliedSleep === 'kurang' || appliedSleep === 'pendek') &&
        original
      ) {
        sleepBaselines[k] = {
          sessionId,
          effectiveId,
          date: k,
          appliedSleep,
          wasBaseSession: entry.wasBaseSession === true,
          original,
        };
      }
    }
  }

  const sleepHistory: Record<IsoDate, SleepStatus> = {};
  if (typeof r.sleepHistory === 'object' && r.sleepHistory !== null) {
    for (const [k, v] of Object.entries(r.sleepHistory)) {
      if (!isValidIso(k)) continue;
      const status = normalizeSleepStatus(v);
      if (status) sleepHistory[k] = status;
    }
  }

  const customSessionIds = new Set(customSessions.map((s) => s.id));
  const rawCheckpoints = Array.isArray(r.raceCheckpoints) ? r.raceCheckpoints : [];
  const raceCheckpoints = rawCheckpoints
    .map((cp) => normalizeRaceCheckpoint(cp))
    .filter((cp): cp is RaceCheckpoint => cp !== null)
    .filter((cp) => {
      // Simpan riwayat jika workoutId sudah terisi meski sessionId sudah tidak ada di customSessions
      if (cp.workoutId != null) return true;
      return Boolean(cp.sessionId) && customSessionIds.has(cp.sessionId);
    });
  const raceResult = normalizeRaceResult(r.raceResult);

  const out: ScheduleState = { days: days.length ? days : [...DEFAULT_SCHEDULE_STATE.days], shift, overrides, done };
  if (customSessions.length > 0) out.customSessions = customSessions;
  if (programTitle) out.programTitle = programTitle;
  if (r.customOnly === true) out.customOnly = true;
  if (r.initialized === true) out.initialized = true;
  if (r.clearedByUser === true) out.clearedByUser = true;
  if (deletedIds.length > 0) out.deletedIds = deletedIds;
  if (Object.keys(sleepScores).length > 0) out.sleepScores = sleepScores;
  if (Object.keys(adaptationDecisions).length > 0) out.adaptationDecisions = adaptationDecisions;
  if (Object.keys(sessionMeta).length > 0) out.sessionMeta = sessionMeta;
  if (Object.keys(sleepBaselines).length > 0) out.sleepBaselines = sleepBaselines;
  if (Object.keys(sleepHistory).length > 0) out.sleepHistory = sleepHistory;
  if (raceCheckpoints.length > 0) out.raceCheckpoints = raceCheckpoints;
  if (raceResult) out.raceResult = raceResult;
  return out;
}

export function toggleDay(state: ScheduleState, day: number): ScheduleState {
  const has = state.days.includes(day);
  if (has && state.days.length <= MIN_TRAINING_DAYS) return state;
  const days = has ? state.days.filter((d) => d !== day) : [...state.days, day].sort((a, b) => a - b);
  return { ...state, days };
}

export const shiftAll = (state: ScheduleState, delta: number): ScheduleState =>
  ({ ...state, shift: Math.max(-SHIFT_LIMIT, Math.min(SHIFT_LIMIT, state.shift + delta)) });

export function resetSchedule(state: ScheduleState): ScheduleState {
  const {
    clearedByUser: _clearedByUser,
    customOnly: _customOnly,
    deletedIds: _deletedIds,
    adaptationDecisions: _adaptationDecisions,
    sessionMeta: _sessionMeta,
    sleepBaselines: _sleepBaselines,
    ...rest
  } = state;
  return { ...rest, shift: 0, overrides: {} };
}

export const setSessionDate = (state: ScheduleState, id: string, iso: IsoDate): ScheduleState =>
  ({ ...state, overrides: { ...state.overrides, [id]: iso } });

export function toggleDone(
  state: ScheduleState,
  id: string,
  opts?: { preserveStatus?: boolean; currentlyCompleted?: boolean },
): ScheduleState {
  const done = { ...state.done };
  const preserveStatus = opts?.preserveStatus === true;
  const sessionMeta = { ...(state.sessionMeta ?? {}) };
  let customSessions = state.customSessions;
  const isCurrentlyDone = Boolean(done[id]) || opts?.currentlyCompleted === true;

  if (isCurrentlyDone) {
    delete done[id];
    if (!preserveStatus) {
      const prevMeta = sessionMeta[id] ?? {};
      const { status: _s, completedWorkoutId: _cw, completedAt: _ca, ...restMeta } = prevMeta;
      sessionMeta[id] = {
        ...restMeta,
        manualUnchecked: true,
      };
      if (customSessions) {
        customSessions = customSessions.map((cs) => {
          if (cs.id !== id) return cs;
          const { status: _cs, completedWorkoutId: _ccw, completedAt: _cca, ...restCs } = cs;
          return restCs;
        });
      }
    }
  } else {
    done[id] = true;
    if (!preserveStatus) {
      const { manualUnchecked: _mu, ...restMeta } = sessionMeta[id] ?? {};
      sessionMeta[id] = {
        ...restMeta,
        status: 'completed',
        completedAt: restMeta.completedAt ?? Date.now(),
      };
      if (customSessions) {
        customSessions = customSessions.map((cs) =>
          cs.id === id
            ? {
                ...cs,
                status: 'completed',
                completedAt: cs.completedAt ?? Date.now(),
              }
            : cs,
        );
      }
    }
  }
  const { sessionMeta: _oldMeta, customSessions: _oldCustom, ...rest } = state;
  return {
    ...rest,
    done,
    ...(customSessions ? { customSessions } : {}),
    ...(Object.keys(sessionMeta).length > 0 ? { sessionMeta } : {}),
  };
}

/**
 * Membersihkan status selesai & tautan jadwal ketika sebuah aktivitas dihapus dari Riwayat.
 * Bila masih ada aktivitas lari lain yang tertaut eksplisit ke sesi yang sama, tautan dipindahkan ke aktivitas tersebut.
 */
export function unlinkDeletedWorkout(
  state: ScheduleState,
  deletedWorkoutId: string,
  remainingWorkouts: readonly { id?: number | string; date: number; workoutType?: string; linkedScheduleId?: string | null }[],
): { state: ScheduleState; changed: boolean } {
  const targetId = String(deletedWorkoutId).trim();
  if (!targetId) return { state, changed: false };

  const affectedIds = new Set<string>();
  if (state.sessionMeta) {
    for (const [sid, meta] of Object.entries(state.sessionMeta)) {
      if (meta.completedWorkoutId === targetId) affectedIds.add(sid);
    }
  }
  if (state.customSessions) {
    for (const cs of state.customSessions) {
      if (cs.completedWorkoutId === targetId) affectedIds.add(cs.id);
    }
  }

  let changed = false;
  const done = { ...state.done };
  const sessionMeta = { ...(state.sessionMeta ?? {}) };
  let customSessions = state.customSessions;

  for (const sid of affectedIds) {
    const replacement = remainingWorkouts.find(
      (w) =>
        w.id != null &&
        String(w.id) !== targetId &&
        w.workoutType !== 'walk' &&
        w.linkedScheduleId === sid,
    );
    changed = true;
    if (replacement && replacement.id != null) {
      const repId = String(replacement.id);
      const { manualUnchecked: _mu, ...restMeta } = sessionMeta[sid] ?? {};
      const nextMeta: ScheduleSessionMeta = {
        ...restMeta,
        status: 'completed',
        completedWorkoutId: repId,
        completedAt: replacement.date,
      };
      done[sid] = true;
      sessionMeta[sid] = nextMeta;
      if (customSessions) {
        customSessions = customSessions.map((cs) =>
          cs.id === sid ? { ...cs, ...nextMeta } : cs,
        );
      }
    } else {
      delete done[sid];
      if (sessionMeta[sid]) {
        const {
          status: _s,
          completedWorkoutId: _cw,
          completedAt: _ca,
          manualUnchecked: _mu,
          ...restMeta
        } = sessionMeta[sid];
        if (Object.keys(restMeta).length > 0) sessionMeta[sid] = restMeta;
        else delete sessionMeta[sid];
      }
      if (customSessions) {
        customSessions = customSessions.map((cs) => {
          if (cs.id !== sid) return cs;
          const { status: _cs, completedWorkoutId: _ccw, completedAt: _cca, ...restCs } = cs;
          return restCs;
        });
      }
    }
  }

  let raceCheckpoints = state.raceCheckpoints;
  if (raceCheckpoints?.some((cp) => cp.workoutId === targetId)) {
    changed = true;
    raceCheckpoints = raceCheckpoints.map((cp) =>
      cp.workoutId === targetId
        ? { ...cp, workoutId: null, actualTimeSec: null, predictedTargetSec: null }
        : cp,
    );
  }

  let raceResult = state.raceResult;
  if (raceResult?.workoutId === targetId) {
    changed = true;
    raceResult = undefined;
  }

  if (!changed) return { state, changed: false };

  const {
    sessionMeta: _oldMeta,
    customSessions: _oldCustom,
    raceCheckpoints: _oldCp,
    raceResult: _oldRr,
    ...rest
  } = state;

  return {
    state: {
      ...rest,
      done,
      ...(customSessions ? { customSessions } : {}),
      ...(Object.keys(sessionMeta).length > 0 ? { sessionMeta } : {}),
      ...(raceCheckpoints ? { raceCheckpoints } : {}),
      ...(raceResult ? { raceResult } : {}),
    },
    changed: true,
  };
}

export function clampSleepScore(score: number): number {
  if (!Number.isFinite(score)) return 1;
  return Math.max(1, Math.min(100, Math.round(score)));
}

export function setSleepScore(state: ScheduleState, dateIso: IsoDate, score: number | null): ScheduleState {
  if (!isValidIso(dateIso)) return state;
  if (score == null || !Number.isFinite(score)) {
    if (!state.sleepScores || !(dateIso in state.sleepScores)) return state;
    const nextScores = { ...state.sleepScores };
    delete nextScores[dateIso];
    const { sleepScores: _old, ...rest } = state;
    return {
      ...rest,
      initialized: true,
      ...(Object.keys(nextScores).length > 0 ? { sleepScores: nextScores } : {}),
    };
  }
  return {
    ...state,
    initialized: true,
    sleepScores: {
      ...(state.sleepScores ?? {}),
      [dateIso]: clampSleepScore(score),
    },
  };
}

export function setSleepHistoryEntry(
  state: ScheduleState,
  dateIso: IsoDate,
  rawStatus: SleepStatus | 'cukup' | 'kurang' | 'pendek',
): ScheduleState {
  if (!isValidIso(dateIso)) return state;
  const status = normalizeSleepStatus(rawStatus);
  if (!status) return state;
  const merged: Record<IsoDate, SleepStatus> = {
    ...(state.sleepHistory ?? {}),
    [dateIso]: status,
  };
  const keys = Object.keys(merged).sort().slice(-60);
  const trimmed: Record<IsoDate, SleepStatus> = {};
  for (const k of keys) trimmed[k] = merged[k];
  return {
    ...state,
    initialized: true,
    sleepHistory: trimmed,
  };
}

export function deleteSleepHistoryEntry(
  state: ScheduleState,
  dateIso: IsoDate,
): ScheduleState {
  if (!isValidIso(dateIso) || !state.sleepHistory || !(dateIso in state.sleepHistory)) {
    return state;
  }
  const nextHistory = { ...state.sleepHistory };
  delete nextHistory[dateIso];
  const { sleepHistory: _old, ...rest } = state;
  return {
    ...rest,
    ...(Object.keys(nextHistory).length > 0 ? { sleepHistory: nextHistory } : {}),
  };
}

export function acceptAdaptationSuggestion(state: ScheduleState, suggestionId: string): ScheduleState {
  const key = suggestionId.trim();
  if (!key) return state;
  return {
    ...state,
    initialized: true,
    adaptationDecisions: {
      ...(state.adaptationDecisions ?? {}),
      [key]: 'accepted',
    },
  };
}

export function rejectAdaptationSuggestion(state: ScheduleState, suggestionId: string): ScheduleState {
  const key = suggestionId.trim();
  if (!key) return state;
  return {
    ...state,
    initialized: true,
    adaptationDecisions: {
      ...(state.adaptationDecisions ?? {}),
      [key]: 'rejected',
    },
  };
}

/** Tukar tanggal dua sesi (berdasarkan tanggal efektif saat ini). */
export function swapSessions(state: ScheduleState, a: PlanSession, b: PlanSession): ScheduleState {
  return { ...state, overrides: { ...state.overrides, [a.id]: b.date, [b.id]: a.date } };
}

export function addCustomSession(state: ScheduleState, input: CustomSessionInput): ScheduleState {
  if (!isValidIso(input.date)) return state;
  const existing = state.customSessions ?? [];
  const uid = `custom-${input.date}-${Date.now().toString(36)}-${existing.length}`;
  const session = buildCustomSessionRecord(input, uid);
  const customSessions = [...existing, session].sort((a, b) => dayNum(a.date) - dayNum(b.date));
  return {
    ...state,
    customSessions,
    ...(state.programTitle ? {} : { programTitle: 'Program Latihan Saya' }),
  };
}

export function updateCustomSession(
  state: ScheduleState,
  id: string,
  patch: Partial<CustomSessionInput>,
): ScheduleState {
  const existing = state.customSessions ?? [];
  const target = existing.find((s) => s.id === id);
  if (!target) return state;

  const nextDate = patch.date && isValidIso(patch.date) ? patch.date : target.date;
  const isExplicitLock =
    patch.contentLocked === true ||
    (patch.contentLocked === undefined && patch.manualLocked === true);
  const isExplicitUnlock =
    patch.contentLocked === false ||
    (patch.contentLocked === undefined && patch.manualLocked === false);
  const nextContentLocked = isExplicitLock
    ? true
    : isExplicitUnlock
      ? false
      : target.contentLocked;
  const nextManualLocked = isExplicitLock
    ? true
    : isExplicitUnlock
      ? undefined
      : target.manualLocked;
  const nextSleepAdaptation =
    patch.sleepAdaptation !== undefined
      ? patch.sleepAdaptation
      : isExplicitLock
        ? undefined
        : target.sleepAdaptation;

  const dateChanged = nextDate !== target.date;
  const candidateOrigin =
    patch.originalDate ??
    target.originalDate ??
    target.rescheduledFromDate ??
    (dateChanged ? target.date : undefined);
  const nextOriginalDate =
    candidateOrigin && candidateOrigin !== nextDate ? candidateOrigin : undefined;
  const nextRescheduledFromDate =
    patch.rescheduledFromDate !== undefined
      ? patch.rescheduledFromDate !== nextDate
        ? patch.rescheduledFromDate
        : undefined
      : nextOriginalDate;
  const nextStatus =
    patch.status !== undefined
      ? patch.status
      : target.status === 'completed'
        ? 'completed'
        : nextOriginalDate
          ? 'rescheduled'
          : target.status === 'rescheduled'
            ? 'upcoming'
            : target.status;

  const updated = buildCustomSessionRecord(
    {
      id: target.id,
      date: nextDate,
      kind: patch.kind ?? target.kind,
      name: patch.name !== undefined ? patch.name : target.name,
      distanceKm: patch.distanceKm !== undefined ? patch.distanceKm : target.distanceKm,
      durationMin: patch.durationMin !== undefined ? patch.durationMin : target.durationMin,
      hr: patch.hr !== undefined ? patch.hr : target.hr,
      pace: patch.pace !== undefined ? patch.pace : target.pace,
      steps: patch.steps !== undefined ? patch.steps : target.steps,
      structuredSteps:
        patch.structuredSteps !== undefined ? patch.structuredSteps : target.structuredSteps,
      note: patch.note !== undefined ? patch.note : target.note,
      status: nextStatus,
      rescheduledFromDate: nextRescheduledFromDate,
      originalDate: nextOriginalDate,
      manualLocked: nextManualLocked,
      contentLocked: nextContentLocked,
      sleepAdaptation: nextSleepAdaptation,
      checkpointRole: patch.checkpointRole !== undefined ? patch.checkpointRole : target.checkpointRole,
      checkpointContinuous:
        patch.checkpointContinuous !== undefined ? patch.checkpointContinuous : target.checkpointContinuous,
      checkpointId: patch.checkpointId !== undefined ? patch.checkpointId : target.checkpointId,
      sessionPattern: patch.sessionPattern !== undefined ? patch.sessionPattern : target.sessionPattern,
      targetCadenceSpm:
        patch.targetCadenceSpm !== undefined ? patch.targetCadenceSpm : target.targetCadenceSpm,
      targetRpe: patch.targetRpe !== undefined ? patch.targetRpe : target.targetRpe,
      primaryMetric: patch.primaryMetric !== undefined ? patch.primaryMetric : target.primaryMetric,
      ignoreHr: patch.ignoreHr !== undefined ? patch.ignoreHr : target.ignoreHr,
      formCues: patch.formCues !== undefined ? patch.formCues : target.formCues,
      executionTips: patch.executionTips !== undefined ? patch.executionTips : target.executionTips,
    },
    target.id,
  );

  const overrides = { ...state.overrides };
  if (patch.date && isValidIso(patch.date)) delete overrides[id];

  let sessionMeta = state.sessionMeta ? { ...state.sessionMeta } : undefined;
  if (sessionMeta?.[id]) {
    const prevMeta = { ...sessionMeta[id] };
    if (isExplicitLock) {
      prevMeta.manualLocked = true;
      prevMeta.contentLocked = true;
      delete prevMeta.sleepAdaptation;
    } else if (isExplicitUnlock) {
      delete prevMeta.manualLocked;
      prevMeta.contentLocked = false;
    }
    if (dateChanged || patch.originalDate !== undefined || patch.rescheduledFromDate !== undefined) {
      if (nextOriginalDate) prevMeta.originalDate = nextOriginalDate;
      else delete prevMeta.originalDate;
      if (nextRescheduledFromDate) prevMeta.rescheduledFromDate = nextRescheduledFromDate;
      else delete prevMeta.rescheduledFromDate;
      if (nextStatus && prevMeta.status !== 'completed') prevMeta.status = nextStatus;
    }
    if (Object.keys(prevMeta).length > 0) sessionMeta[id] = prevMeta;
    else delete sessionMeta[id];
  }

  const partnerIdsToClean = new Set<string>();
  if (isExplicitLock && patch.sleepAdaptation === undefined) {
    if (target.sleepAdaptation?.swappedSessionId) {
      partnerIdsToClean.add(target.sleepAdaptation.swappedSessionId);
    }
    for (const s of existing) {
      if (s.id !== id && s.sleepAdaptation?.swappedSessionId === id) {
        partnerIdsToClean.add(s.id);
      }
    }
  }

  const customSessions = existing
    .map((s) => {
      if (s.id === id) return updated;
      if (
        partnerIdsToClean.has(s.id) &&
        !isSessionContentLocked(s) &&
        s.status !== 'completed' &&
        !s.completedWorkoutId &&
        !state.done[s.id] &&
        s.sleepAdaptation
      ) {
        const {
          swappedSessionId: _sid,
          swappedWithDate: _swd,
          ...cleanedAdapt
        } = s.sleepAdaptation;
        if (sessionMeta?.[s.id]?.sleepAdaptation) {
          sessionMeta[s.id] = {
            ...sessionMeta[s.id],
            sleepAdaptation: cleanedAdapt,
          };
        }
        return {
          ...s,
          sleepAdaptation: cleanedAdapt,
        };
      }
      return s;
    })
    .sort((a, b) => dayNum(a.date) - dayNum(b.date));

  let sleepBaselines = state.sleepBaselines;
  if (sleepBaselines) {
    const cleaned = { ...sleepBaselines };
    let touched = false;
    for (const [k, snap] of Object.entries(cleaned)) {
      if (snap.effectiveId === id || snap.sessionId === id) {
        delete cleaned[k];
        touched = true;
      }
    }
    sleepBaselines = touched ? (Object.keys(cleaned).length > 0 ? cleaned : undefined) : sleepBaselines;
  }

  const { sleepBaselines: _oldSb, sessionMeta: _oldSm, ...rest } = state;
  return {
    ...rest,
    overrides,
    customSessions,
    ...(sessionMeta && Object.keys(sessionMeta).length > 0 ? { sessionMeta } : {}),
    ...(sleepBaselines ? { sleepBaselines } : {}),
  };
}

/**
 * Menentukan apakah isi sesi benar-benar dikunci manual.
 * `contentLocked: false` eksplisit selalu menang (memungkinkan buka kunci backup lama yang membawa `manualLocked: true`).
 * Untuk backup lama tanpa `contentLocked`, fallback ke `manualLocked === true`.
 */
export function isSessionContentLocked(
  session: Pick<PlanSession, 'contentLocked' | 'manualLocked'>,
): boolean {
  if (session.contentLocked === false) return false;
  return session.contentLocked === true || session.manualLocked === true;
}

/** Membuka kunci isi sesi agar adaptasi tidur kembali aktif (kompatibel sesi kustom maupun bawaan). */
export function unlockSessionContent(
  state: ScheduleState,
  sessionId: string,
): ScheduleState {
  if ((state.customSessions ?? []).some((s) => s.id === sessionId)) {
    return updateCustomSession(state, sessionId, {
      contentLocked: false,
      manualLocked: false,
    });
  }
  const prevMeta = state.sessionMeta?.[sessionId];
  if (!prevMeta) return state;
  const { manualLocked: _ml, ...restMeta } = prevMeta;
  const nextSessionMeta = { ...(state.sessionMeta ?? {}) };
  nextSessionMeta[sessionId] = { ...restMeta, contentLocked: false };
  const { sessionMeta: _oldSm, ...rest } = state;
  return {
    ...rest,
    sessionMeta: nextSessionMeta,
  };
}

export function deleteCustomSession(state: ScheduleState, id: string): ScheduleState {
  const existing = state.customSessions ?? [];
  const nextList = existing.filter((s) => s.id !== id);
  const overrides = { ...state.overrides };
  delete overrides[id];
  const done = { ...state.done };
  delete done[id];
  const sessionMeta = state.sessionMeta ? { ...state.sessionMeta } : undefined;
  if (sessionMeta) delete sessionMeta[id];

  let sleepBaselines = state.sleepBaselines;
  if (sleepBaselines) {
    const cleaned = { ...sleepBaselines };
    let touched = false;
    for (const [k, snap] of Object.entries(cleaned)) {
      if (snap.effectiveId === id || snap.sessionId === id) {
        delete cleaned[k];
        touched = true;
      }
    }
    sleepBaselines = touched ? (Object.keys(cleaned).length > 0 ? cleaned : undefined) : sleepBaselines;
  }

  const nextCheckpoints = (state.raceCheckpoints ?? []).filter(
    (cp) => cp.sessionId !== id || cp.workoutId != null,
  );
  const { customSessions: _old, sessionMeta: _oldMeta, sleepBaselines: _oldSb, raceCheckpoints: _oldCp, ...rest } = state;
  return {
    ...rest,
    overrides,
    done,
    ...(sleepBaselines ? { sleepBaselines } : {}),
    ...(sessionMeta && Object.keys(sessionMeta).length > 0 ? { sessionMeta } : {}),
    ...(nextList.length > 0 ? { customSessions: nextList } : {}),
    ...(nextCheckpoints.length > 0 ? { raceCheckpoints: nextCheckpoints } : {}),
  };
}

/** Simpan hasil edit untuk sesi apa pun (kustom atau bawaan) tanpa memunculkan duplikat bawaan. */
export function upsertEditedSession(
  state: ScheduleState,
  original: Pick<PlanSession, 'id' | 'date'>,
  input: CustomSessionInput,
  extraSuppressedIds: string[] = [],
): ScheduleState {
  const existingCustom = state.customSessions ?? [];
  if (existingCustom.some((s) => s.id === original.id)) {
    return updateCustomSession({ ...state, initialized: true }, original.id, input);
  }

  const overrides = { ...state.overrides };
  delete overrides[original.id];

  const done = { ...state.done };
  const wasDone = Boolean(done[original.id]);
  delete done[original.id];

  const deletedSet = new Set(state.deletedIds ?? []);
  deletedSet.add(original.id);
  for (const extra of extraSuppressedIds) {
    if (extra.trim()) deletedSet.add(extra.trim());
  }
  const deletedIds = [...deletedSet];

  const nextId = `custom-${input.date}-${Date.now().toString(36)}-${existingCustom.length}`;
  if (wasDone) done[nextId] = true;

  const updatedRecord = buildCustomSessionRecord({ ...input, id: nextId }, nextId);
  const customSessions = [...existingCustom, updatedRecord].sort(
    (a, b) => dayNum(a.date) - dayNum(b.date),
  );

  let sessionMeta = state.sessionMeta ? { ...state.sessionMeta } : undefined;
  if (sessionMeta?.[original.id]) {
    delete sessionMeta[original.id];
  }

  let sleepBaselines = state.sleepBaselines;
  if (sleepBaselines) {
    const cleaned = { ...sleepBaselines };
    let touched = false;
    for (const [k, snap] of Object.entries(cleaned)) {
      if (snap.effectiveId === original.id || snap.sessionId === original.id || k === input.date) {
        delete cleaned[k];
        touched = true;
      }
    }
    sleepBaselines = touched ? (Object.keys(cleaned).length > 0 ? cleaned : undefined) : sleepBaselines;
  }

  const { deletedIds: _oldDel, sleepBaselines: _oldSb, sessionMeta: _oldSm, ...rest } = state;

  return {
    ...rest,
    initialized: true,
    overrides,
    done,
    customSessions,
    ...(sessionMeta && Object.keys(sessionMeta).length > 0 ? { sessionMeta } : {}),
    ...(sleepBaselines ? { sleepBaselines } : {}),
    ...(deletedIds.length > 0 ? { deletedIds } : {}),
    ...(state.programTitle ? {} : { programTitle: 'Program Latihan Saya' }),
  };
}

/** Hapus satu sesi (kustom atau bawaan) berdasarkan id; opsional menandai jadwal kosong oleh pengguna. */
export function deleteSession(
  state: ScheduleState,
  targetId: string,
  opts?: { extraDeletedIds?: string[]; markClearedIfEmpty?: boolean },
): ScheduleState {
  const existingCustom = state.customSessions ?? [];
  const wasCustom = existingCustom.some((s) => s.id === targetId);
  const nextCustom = existingCustom.filter((s) => s.id !== targetId);

  const overrides = { ...state.overrides };
  delete overrides[targetId];
  const done = { ...state.done };
  delete done[targetId];
  const sessionMeta = state.sessionMeta ? { ...state.sessionMeta } : undefined;
  if (sessionMeta) delete sessionMeta[targetId];

  const deletedSet = new Set(state.deletedIds ?? []);
  if (!wasCustom) deletedSet.add(targetId);
  for (const extra of opts?.extraDeletedIds ?? []) {
    if (extra.trim()) deletedSet.add(extra.trim());
  }
  const deletedIds = [...deletedSet];

  let sleepBaselines = state.sleepBaselines;
  if (sleepBaselines) {
    const cleaned = { ...sleepBaselines };
    let touched = false;
    for (const [k, snap] of Object.entries(cleaned)) {
      if (snap.effectiveId === targetId || snap.sessionId === targetId) {
        delete cleaned[k];
        touched = true;
      }
    }
    sleepBaselines = touched ? (Object.keys(cleaned).length > 0 ? cleaned : undefined) : sleepBaselines;
  }

  const nextCheckpoints = (state.raceCheckpoints ?? []).filter(
    (cp) => cp.sessionId !== targetId || cp.workoutId != null,
  );
  const { customSessions: _oldC, deletedIds: _oldD, sessionMeta: _oldMeta, sleepBaselines: _oldSb, raceCheckpoints: _oldCp, ...rest } = state;

  return {
    ...rest,
    initialized: true,
    ...(opts?.markClearedIfEmpty ? { clearedByUser: true } : {}),
    overrides,
    done,
    ...(sleepBaselines ? { sleepBaselines } : {}),
    ...(sessionMeta && Object.keys(sessionMeta).length > 0 ? { sessionMeta } : {}),
    ...(nextCustom.length > 0 ? { customSessions: nextCustom } : {}),
    ...(deletedIds.length > 0 ? { deletedIds } : {}),
    ...(nextCheckpoints.length > 0 ? { raceCheckpoints: nextCheckpoints } : {}),
  };
}

/** Hapus semua sesi pada tanggal lokal tertentu (`YYYY-MM-DD`). */
export function deleteSessionsOnDate(
  state: ScheduleState,
  dateIso: IsoDate,
  baseIdsOnDate: string[] = [],
  markClearedIfEmpty = false,
): ScheduleState {
  const effDate = (s: PlanSession) => state.overrides[s.id] ?? s.date;
  const existingCustom = state.customSessions ?? [];

  const removedIds = new Set<string>(baseIdsOnDate);
  for (const s of existingCustom) if (effDate(s) === dateIso) removedIds.add(s.id);

  const nextCustom = existingCustom.filter((s) => effDate(s) !== dateIso);

  const overrides = { ...state.overrides };
  const done = { ...state.done };
  const sessionMeta = state.sessionMeta ? { ...state.sessionMeta } : undefined;
  for (const id of removedIds) {
    delete overrides[id];
    delete done[id];
    if (sessionMeta) delete sessionMeta[id];
  }

  const deletedSet = new Set(state.deletedIds ?? []);
  for (const id of baseIdsOnDate) {
    if (id.trim()) deletedSet.add(id.trim());
  }
  const deletedIds = [...deletedSet];

  const nextCheckpoints = (state.raceCheckpoints ?? []).filter(
    (cp) => !removedIds.has(cp.sessionId) || cp.workoutId != null,
  );
  const { customSessions: _oldC, deletedIds: _oldD, sessionMeta: _oldMeta, sleepBaselines: _oldSb, raceCheckpoints: _oldCp, ...rest } = state;
  const nextSleepBaselines = state.sleepBaselines ? { ...state.sleepBaselines } : undefined;
  if (nextSleepBaselines) delete nextSleepBaselines[dateIso];

  return {
    ...rest,
    initialized: true,
    ...(optsFallback(markClearedIfEmpty)),
    overrides,
    done,
    ...(nextSleepBaselines && Object.keys(nextSleepBaselines).length > 0
      ? { sleepBaselines: nextSleepBaselines }
      : {}),
    ...(sessionMeta && Object.keys(sessionMeta).length > 0 ? { sessionMeta } : {}),
    ...(nextCustom.length > 0 ? { customSessions: nextCustom } : {}),
    ...(deletedIds.length > 0 ? { deletedIds } : {}),
    ...(nextCheckpoints.length > 0 ? { raceCheckpoints: nextCheckpoints } : {}),
  };
}

function optsFallback(markClearedIfEmpty: boolean): { clearedByUser?: true } {
  return markClearedIfEmpty ? { clearedByUser: true } : {};
}

/** Kosongkan seluruh sesi jadwal secara eksplisit oleh pengguna. */
export function clearAllSessions(state: ScheduleState): ScheduleState {
  const {
    customSessions: _oldC,
    deletedIds: _oldD,
    sessionMeta: _oldMeta,
    sleepBaselines: _oldSb,
    raceCheckpoints: _oldCp,
    ...rest
  } = state;
  const preservedCheckpoints = (state.raceCheckpoints ?? []).filter((cp) => cp.workoutId != null);
  return {
    ...rest,
    initialized: true,
    clearedByUser: true,
    customOnly: true,
    overrides: {},
    done: {},
    ...(preservedCheckpoints.length > 0 ? { raceCheckpoints: preservedCheckpoints } : {}),
  };
}

export function setProgramTitle(state: ScheduleState, title: string): ScheduleState {
  const trimmed = title.trim();
  if (!trimmed) {
    const { programTitle: _old, ...rest } = state;
    return rest;
  }
  return { ...state, programTitle: trimmed };
}

export function applyPresetTemplate(
  state: ScheduleState,
  templateId: PresetTemplateId,
  opts: PresetTemplateOptions,
): ScheduleState {
  const {
    customSessions: _cs,
    clearedByUser: _cleared,
    deletedIds: _deleted,
    sessionMeta: _oldMeta,
    sleepBaselines: _oldSb,
    ...rest
  } = state;
  const overrides: Record<string, IsoDate> = {};
  for (const [k, v] of Object.entries(rest.overrides)) {
    if (!k.startsWith('custom-') && !k.startsWith('tpl-')) overrides[k] = v;
  }

  if (templateId === 'empty') {
    return {
      ...rest,
      overrides,
      programTitle: 'Program Kustom',
      customOnly: true,
    };
  }

  const raceLimit = opts.raceIso && isValidIso(opts.raceIso) ? dayNum(opts.raceIso) : null;
  const startDay = dayNum(opts.todayIso);

  if (templateId === 'beginner8020') {
    const activeDays = [0, 1, 2, 3, 4, 5, 6]
      .filter((d) => !BEGINNER_80_20_TEMPLATE.restDays.includes(d))
      .sort((a, b) => a - b);
    const week0Monday = getMondayIso(opts.todayIso);
    const customSessions: PlanSession[] = [];

    for (const week of BEGINNER_80_20_TEMPLATE.weeks) {
      const weekMonday = addDays(week0Monday, (week.weekNumber - 1) * 7);
      for (const day of week.days) {
        if (day.isRestDay) continue;
        const offsetFromMonday = (day.dayOfWeek + 6) % 7;
        const date = addDays(weekMonday, offsetFromMonday);
        const dateDn = dayNum(date);
        if (dateDn < startDay) continue;
        if (raceLimit != null && dateDn >= raceLimit) continue;

        const kind = beginnerDayToKind(day);
        const targets = beginnerDayPrimaryTargets(day);
        const id = `tpl-beginner8020-w${week.weekNumber}-d${day.dayOfWeek}-${date}`;
        customSessions.push(
          buildCustomSessionRecord(
            {
              id,
              weekNo: week.weekNumber,
              date,
              kind,
              name: day.title,
              distanceKm: day.estimatedDistanceKm,
              durationMin: day.totalDurationMin,
              zone: kind === 'speed' ? 'interval' : 'easy',
              hr: targets.hr,
              pace: targets.pace,
              steps: beginnerDayToStepStrings(day),
              structuredSteps: beginnerStepsToWorkoutBlocks(
                day,
                `b80-w${week.weekNumber}-d${day.dayOfWeek}`,
              ),
              note: day.notes,
            },
            id,
          ),
        );
      }
    }

    customSessions.sort((a, b) => dayNum(a.date) - dayNum(b.date));
    return {
      ...rest,
      days: activeDays,
      overrides,
      initialized: true,
      programTitle: BEGINNER_80_20_TEMPLATE.name,
      customOnly: true,
      customSessions,
    };
  }

  const days = (opts.trainingDays && opts.trainingDays.length > 0 ? opts.trainingDays : state.days).slice().sort((a, b) => a - b);

  const slots: IsoDate[] = [];
  for (let offset = 0; offset < 14 && slots.length < 8; offset++) {
    const d = startDay + offset;
    if (raceLimit != null && d >= raceLimit) break;
    const iso = fromDayNum(d);
    if (days.includes(weekdayOf(iso))) slots.push(iso);
  }
  if (slots.length === 0 && (raceLimit == null || startDay < raceLimit)) {
    slots.push(opts.todayIso);
  }

  const easyHr = hrRange('easy', opts.maxHr);
  const speedHr = hrRange('interval', opts.maxHr);
  const is10k = templateId === 'base10k';
  const blueprint = is10k ? PRESET_BLUEPRINTS.base10k : PRESET_BLUEPRINTS.base5k;

  const customSessions: PlanSession[] = slots.map((date, idx) => {
    const item = blueprint[idx % blueprint.length];
    return buildCustomSessionRecord(
      {
        id: `tpl-${templateId}-${idx}-${date}`,
        date,
        kind: item.kind,
        name: item.name,
        distanceKm: item.distanceKm,
        durationMin: item.durationMin,
        hr: item.kind === 'speed' ? speedHr : easyHr,
        steps: item.steps,
      },
      `tpl-${templateId}-${idx}`,
    );
  });

  return {
    ...rest,
    overrides,
    programTitle: is10k ? 'Dasar 10K' : 'Dasar 5K',
    customOnly: true,
    customSessions,
  };
}
