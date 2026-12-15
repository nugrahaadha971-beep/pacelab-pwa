// Mutasi murni (immutable) untuk ScheduleState: geser tanggal, centang selesai, sleep score, sesi kustom, dan reset.
import type { SessionKind } from './nike5k.ts';
import { hrRange } from './hrZones.ts';
import type { Zone } from './hrZones.ts';
import { normalizeStructuredSteps } from './workoutTypes.ts';
import { addDays, dayNum, fromDayNum, getMondayIso, isValidIso, weekdayOf } from './scheduleDates.ts';
import type { IsoDate } from './scheduleDates.ts';
import {
  BEGINNER_80_20_TEMPLATE,
  beginnerDayPrimaryTargets,
  beginnerDayToKind,
  beginnerDayToStepStrings,
  beginnerStepsToWorkoutBlocks,
  buildCustomSessionRecord,
  PRESET_BLUEPRINTS,
} from './scheduleTemplates.ts';
import type {
  CustomSessionInput,
  Phase,
  PlanSession,
  PresetTemplateId,
  PresetTemplateOptions,
  ScheduleSessionMeta,
  ScheduleStatus,
  SleepBaselineSnapshot,
} from './scheduleTemplates.ts';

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
}

export type AdaptationDecisionStatus = 'pending' | 'accepted' | 'rejected';

export const DEFAULT_SCHEDULE_STATE: ScheduleState = { days: [2, 4, 6, 0], shift: 0, overrides: {}, done: {} };
export const SHIFT_LIMIT = 60;
export const MIN_TRAINING_DAYS = 3;
export const DEFAULT_SLEEP_SCORE: number | null = null;

const CUSTOM_KINDS: readonly SessionKind[] = ['recovery', 'long', 'speed', 'race'];
const VALID_PHASES: readonly Phase[] = ['base', 'build', 'taper', 'race'];
const VALID_ZONES: readonly Zone[] = ['easy', 'interval', 'race', 'test', 'maf'];
const VALID_STATUSES: readonly ScheduleStatus[] = [
  'upcoming',
  'completed',
  'missed',
  'skipped_safe',
  'rescheduled',
];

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

  if (!status && !completedWorkoutId && !completedAt && !rescheduledFromDate) return null;
  return {
    ...(status ? { status } : {}),
    ...(completedWorkoutId ? { completedWorkoutId } : {}),
    ...(completedAt ? { completedAt } : {}),
    ...(rescheduledFromDate ? { rescheduledFromDate } : {}),
  };
}

function normalizeStoredSession(raw: unknown): PlanSession | null {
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
  const distanceKm = typeof r.distanceKm === 'number' && Number.isFinite(r.distanceKm) && r.distanceKm > 0
    ? Math.round(r.distanceKm * 10) / 10
    : null;
  const durationMin = typeof r.durationMin === 'number' && Number.isFinite(r.durationMin) && r.durationMin > 0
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
  const structuredSteps = normalizeStructuredSteps(r.structuredSteps);
  const meta = normalizeSessionMetaEntry(r);
  const convertedFrom =
    typeof r.convertedFrom === 'string' && CUSTOM_KINDS.includes(r.convertedFrom as SessionKind)
      ? (r.convertedFrom as SessionKind)
      : undefined;

  return {
    id,
    weekNo,
    phase,
    kind,
    name,
    steps,
    ...(structuredSteps ? { structuredSteps } : {}),
    date,
    baseDate,
    distanceKm,
    durationMin,
    zone,
    hr,
    ...(pace ? { pace } : {}),
    ...(note ? { note } : {}),
    ...(convertedFrom ? { convertedFrom } : {}),
    ...(meta ?? {}),
  };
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

export function toggleDone(state: ScheduleState, id: string): ScheduleState {
  const done = { ...state.done };
  const sessionMeta = { ...(state.sessionMeta ?? {}) };
  if (done[id]) {
    delete done[id];
    if (sessionMeta[id]?.status === 'completed' && !sessionMeta[id]?.completedWorkoutId) {
      const { status: _s, completedAt: _ca, ...restMeta } = sessionMeta[id];
      if (Object.keys(restMeta).length > 0) sessionMeta[id] = restMeta;
      else delete sessionMeta[id];
    }
  } else {
    done[id] = true;
    sessionMeta[id] = {
      ...(sessionMeta[id] ?? {}),
      status: 'completed',
      completedAt: sessionMeta[id]?.completedAt ?? Date.now(),
    };
  }
  const { sessionMeta: _oldMeta, ...rest } = state;
  return {
    ...rest,
    done,
    ...(Object.keys(sessionMeta).length > 0 ? { sessionMeta } : {}),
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
    },
    target.id,
  );

  const overrides = { ...state.overrides };
  if (patch.date && isValidIso(patch.date)) delete overrides[id];

  const customSessions = existing
    .map((s) => (s.id === id ? updated : s))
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

  const { sleepBaselines: _oldSb, ...rest } = state;
  return {
    ...rest,
    overrides,
    customSessions,
    ...(sleepBaselines ? { sleepBaselines } : {}),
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

  const { customSessions: _old, sessionMeta: _oldMeta, sleepBaselines: _oldSb, ...rest } = state;
  return {
    ...rest,
    overrides,
    done,
    ...(sleepBaselines ? { sleepBaselines } : {}),
    ...(sessionMeta && Object.keys(sessionMeta).length > 0 ? { sessionMeta } : {}),
    ...(nextList.length > 0 ? { customSessions: nextList } : {}),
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

  const { deletedIds: _oldDel, sleepBaselines: _oldSb, ...rest } = state;

  return {
    ...rest,
    initialized: true,
    overrides,
    done,
    customSessions,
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

  const { customSessions: _oldC, deletedIds: _oldD, sessionMeta: _oldMeta, sleepBaselines: _oldSb, ...rest } = state;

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

  const { customSessions: _oldC, deletedIds: _oldD, sessionMeta: _oldMeta, sleepBaselines: _oldSb, ...rest } = state;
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
    ...rest
  } = state;
  return {
    ...rest,
    initialized: true,
    clearedByUser: true,
    customOnly: true,
    overrides: {},
    done: {},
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
