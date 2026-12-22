// Logika murni integrasi Program, Checkpoint (Time Trial / Gladi Resik), & Target Lomba.
// Tanpa ketergantungan DB/UI agar mudah diuji dengan node:test.
import type { RaceDistance, UserProfile, Workout } from '../analytics/types.ts';
import {
  distanceToKm,
  formatRaceDistanceLabel,
  normalizeRaceDistance,
} from '../analytics/predictor.ts';
import { getWorkoutWalkShare, projectRiegelTimeSec } from '../analytics/racePrediction.ts';
import { DRIFT_MAX_WALK_SHARE } from '../analytics/thresholds.ts';
import { dayNum, isoFromLocal, isoFromRaceTs, isValidIso } from './scheduleDates.ts';
import type { IsoDate } from './scheduleDates.ts';
import type { PlanSession } from './scheduleTemplates.ts';
import type { RaceCheckpoint, RaceResult, ScheduleState } from './scheduleMutations.ts';

/** Toleransi jarak untuk auto-link checkpoint `continuous: true` (±10%). */
export const CHECKPOINT_CONTINUOUS_DIST_TOLERANCE = 0.10;
/** Toleransi jarak untuk kandidat konfirmasi checkpoint `continuous: false` (±25%). */
export const CHECKPOINT_NONCONTINUOUS_DIST_TOLERANCE = 0.25;
/** Toleransi tanggal untuk pencocokan otomatis workout → checkpoint (±1 hari). */
export const CHECKPOINT_DATE_WINDOW_DAYS = 1;
/** Selisih hari target lomba yang memicu konfirmasi saat impor/buat program baru (> 3 hari). */
export const PROGRAM_TARGET_DATE_CONFLICT_DAYS = 3;

/** Tipe workout yang mendukung id number (Dexie) maupun string saat pencocokan checkpoint. */
export type CheckpointWorkoutInput = Omit<Workout, 'id'> & { id?: number | string };

export interface CheckpointCandidateMatch {
  checkpoint: RaceCheckpoint;
  session: PlanSession | null;
  effectiveDate: IsoDate | null;
  dateDiffDays: number | null;
  viaLinkedScheduleId: boolean;
}

export type MatchWorkoutCheckpointsResult =
  | {
      status: 'matched';
      checkpointId: string;
      sessionId: string;
      state: ScheduleState;
      checkpoint: RaceCheckpoint;
    }
  | {
      status: 'confirm';
      reason: 'non_continuous' | 'tie';
      candidates: CheckpointCandidateMatch[];
    }
  | {
      status: 'none';
      reason:
        | 'walk_rejected'
        | 'corrupt_duration'
        | 'no_available_checkpoint'
        | 'no_candidate';
    };

function effectiveSessionDate(
  session: PlanSession | undefined,
  overrides: Readonly<Record<string, IsoDate>>,
): IsoDate | null {
  if (!session) return null;
  return overrides[session.id] ?? session.date;
}

function findSessionForCheckpoint(
  cp: RaceCheckpoint,
  sessions: readonly PlanSession[],
): PlanSession | null {
  return (
    sessions.find((s) => s.id === cp.sessionId) ??
    sessions.find((s) => s.checkpointId === cp.id) ??
    null
  );
}

function isWithinRelativeTolerance(actual: number, expected: number, tolerance: number): boolean {
  if (!Number.isFinite(actual) || actual <= 0 || !Number.isFinite(expected) || expected <= 0) {
    return false;
  }
  return Math.abs(actual - expected) / expected <= tolerance;
}

/**
 * Validasi dasar workout untuk pencocokan checkpoint (langkah 1–2):
 * 1. Tolak `walk`.
 * 2. Tolak jika `elapsedSec` tersedia dan `durationSec > elapsedSec` (log korup).
 *    Catatan: bila `elapsedSec` tidak tersedia (null/undefined), langkah 2 dilewati.
 */
function checkWorkoutEligibility(
  workout: Pick<Workout, 'workoutType' | 'durationSec' | 'elapsedSec'>,
): 'ok' | 'walk_rejected' | 'corrupt_duration' {
  if (workout.workoutType === 'walk') return 'walk_rejected';
  if (
    workout.elapsedSec != null &&
    Number.isFinite(workout.elapsedSec) &&
    Number.isFinite(workout.durationSec) &&
    workout.durationSec > workout.elapsedSec
  ) {
    return 'corrupt_duration';
  }
  return 'ok';
}

/**
 * Terapkan tautan workout → checkpoint pada `ScheduleState` (immutable):
 * - `actualTimeSec` selalu memakai `workout.durationSec` (bukan `elapsedSec`).
 * - Jika `continuous: true` & `targetDistanceKm > 0`, hitung `predictedTargetSec` via `projectRiegelTimeSec`.
 * - Jika `continuous: false`, biarkan `predictedTargetSec = null`.
 * - Menandai sesi jadwal terkait `completedWorkoutId` dan `status = 'completed'`.
 */
export function applyCheckpointMatch(
  state: ScheduleState,
  checkpointId: string,
  workout: CheckpointWorkoutInput,
  targetDistanceKm: number | null,
): ScheduleState {
  const checkpoints = state.raceCheckpoints ?? [];
  const cpIdx = checkpoints.findIndex((cp) => cp.id === checkpointId);
  if (cpIdx < 0) return state;

  const cp = checkpoints[cpIdx];
  const workoutIdStr = workout.id != null ? String(workout.id) : '';
  if (!workoutIdStr) return state;
  const actualTimeSec =
    Number.isFinite(workout.durationSec) && workout.durationSec > 0
      ? Math.round(workout.durationSec)
      : null;
  if (actualTimeSec == null) return state;

  const fromKm =
    Number.isFinite(workout.distanceKm) && workout.distanceKm > 0
      ? workout.distanceKm
      : cp.distanceKm;
  const predictedTargetSec =
    cp.continuous && targetDistanceKm != null && targetDistanceKm > 0
      ? projectRiegelTimeSec(actualTimeSec, fromKm, targetDistanceKm)
      : null;

  const updatedCp: RaceCheckpoint = {
    ...cp,
    workoutId: workoutIdStr,
    actualTimeSec,
    predictedTargetSec,
  };
  const nextCheckpoints = checkpoints.map((item, idx) => (idx === cpIdx ? updatedCp : item));

  const sessionMeta = { ...(state.sessionMeta ?? {}) };
  if (cp.sessionId) {
    sessionMeta[cp.sessionId] = {
      ...(sessionMeta[cp.sessionId] ?? {}),
      status: 'completed',
      completedWorkoutId: workoutIdStr,
      completedAt: Number.isFinite(workout.date) ? Math.round(workout.date) : Date.now(),
    };
  }
  const done = cp.sessionId ? { ...state.done, [cp.sessionId]: true as const } : state.done;
  const customSessions = state.customSessions?.map((s) =>
    s.id === cp.sessionId
      ? {
          ...s,
          status: 'completed' as const,
          completedWorkoutId: workoutIdStr,
          completedAt: Number.isFinite(workout.date) ? Math.round(workout.date) : Date.now(),
        }
      : s,
  );

  return {
    ...state,
    done,
    sessionMeta,
    ...(customSessions ? { customSessions } : {}),
    raceCheckpoints: nextCheckpoints,
  };
}

/**
 * Mencocokkan workout ke `raceCheckpoints` dengan urutan aturan ketat 1–8:
 * 1. Tolak `walk`.
 * 2. Tolak bila `elapsedSec` ada & `durationSec > elapsedSec`.
 * 3. Lewati checkpoint yang sudah punya `workoutId`.
 * 4. Jika `workout.linkedScheduleId` mengarah ke sesi checkpoint, prioritaskan dan lewati HANYA langkah 5 (±1 hari).
 * 5. Kandidat = checkpoint dengan tanggal sesi efektif dalam ±1 hari dari `isoFromLocal(workout.date)`.
 * 6. Untuk `continuous: true`: jarak ±10% & `getWorkoutWalkShare(w) <= DRIFT_MAX_WALK_SHARE`.
 * 7. Untuk `continuous: false`: jangan auto-link dari tanggal+jarak saja; tawarkan konfirmasi bila jarak ±25%.
 * 8. Jika >1 kandidat: pilih tanggal terdekat; jika seri → kembalikan kandidat untuk konfirmasi pengguna.
 */
export function matchWorkoutToCheckpoints(
  state: ScheduleState,
  workout: CheckpointWorkoutInput,
  targetDistanceKm: number | null,
  sessions?: readonly PlanSession[],
): MatchWorkoutCheckpointsResult {
  const eligibility = checkWorkoutEligibility(workout);
  if (eligibility !== 'ok') {
    return { status: 'none', reason: eligibility };
  }

  const allCheckpoints = state.raceCheckpoints ?? [];
  const available = allCheckpoints.filter((cp) => cp.workoutId == null);
  if (available.length === 0) {
    return { status: 'none', reason: 'no_available_checkpoint' };
  }

  const pool = sessions ?? state.customSessions ?? [];
  const workoutIso = isoFromLocal(workout.date);
  const workoutDay = dayNum(workoutIso);
  const walkShare = getWorkoutWalkShare(workout);

  const buildCandidate = (
    cp: RaceCheckpoint,
    viaLinkedScheduleId: boolean,
  ): CheckpointCandidateMatch => {
    const session = findSessionForCheckpoint(cp, pool);
    const effectiveDate = effectiveSessionDate(session ?? undefined, state.overrides);
    const dateDiffDays = effectiveDate != null ? Math.abs(dayNum(effectiveDate) - workoutDay) : null;
    return { checkpoint: cp, session, effectiveDate, dateDiffDays, viaLinkedScheduleId };
  };

  // Langkah 4: prioritas linkedScheduleId (hanya melewati filter ±1 hari pada langkah 5)
  if (workout.linkedScheduleId) {
    const linkedSession = pool.find((s) => s.id === workout.linkedScheduleId) ?? null;
    const linkedCp = available.find(
      (cp) =>
        cp.sessionId === workout.linkedScheduleId ||
        (linkedSession?.checkpointId != null && cp.id === linkedSession.checkpointId),
    );
    if (linkedCp) {
      const cand = buildCandidate(linkedCp, true);
      if (linkedCp.continuous) {
        // Langkah 6 tetap berlaku untuk continuous: true
        const distOk = isWithinRelativeTolerance(
          workout.distanceKm,
          linkedCp.distanceKm,
          CHECKPOINT_CONTINUOUS_DIST_TOLERANCE,
        );
        if (distOk && (walkShare == null || walkShare <= DRIFT_MAX_WALK_SHARE)) {
          const nextState = applyCheckpointMatch(state, linkedCp.id, workout, targetDistanceKm);
          const updated = nextState.raceCheckpoints?.find((c) => c.id === linkedCp.id) ?? linkedCp;
          return {
            status: 'matched',
            checkpointId: linkedCp.id,
            sessionId: linkedCp.sessionId,
            state: nextState,
            checkpoint: updated,
          };
        }
        return { status: 'none', reason: 'no_candidate' };
      }
      // Langkah 7 untuk continuous: false: linkedScheduleId boleh menautkan (tetap predictedTargetSec = null)
      const nextState = applyCheckpointMatch(state, linkedCp.id, workout, targetDistanceKm);
      const updated = nextState.raceCheckpoints?.find((c) => c.id === linkedCp.id) ?? linkedCp;
      return {
        status: 'matched',
        checkpointId: cand.checkpoint.id,
        sessionId: cand.checkpoint.sessionId,
        state: nextState,
        checkpoint: updated,
      };
    }
  }

  // Langkah 5: filter tanggal ±1 hari dari tanggal sesi efektif
  const dateCandidates = available
    .map((cp) => buildCandidate(cp, false))
    .filter((cand) => cand.dateDiffDays != null && cand.dateDiffDays <= CHECKPOINT_DATE_WINDOW_DAYS);

  if (dateCandidates.length === 0) {
    return { status: 'none', reason: 'no_candidate' };
  }

  // Pisahkan continuous: true (auto-link bila lolos langkah 6) vs continuous: false (konfirmasi bila ±25%)
  const autoCandidates = dateCandidates.filter((cand) => {
    if (!cand.checkpoint.continuous) return false;
    return (
      isWithinRelativeTolerance(
        workout.distanceKm,
        cand.checkpoint.distanceKm,
        CHECKPOINT_CONTINUOUS_DIST_TOLERANCE,
      ) && (walkShare == null || walkShare <= DRIFT_MAX_WALK_SHARE)
    );
  });

  if (autoCandidates.length === 1) {
    const pick = autoCandidates[0];
    const nextState = applyCheckpointMatch(state, pick.checkpoint.id, workout, targetDistanceKm);
    const updated = nextState.raceCheckpoints?.find((c) => c.id === pick.checkpoint.id) ?? pick.checkpoint;
    return {
      status: 'matched',
      checkpointId: pick.checkpoint.id,
      sessionId: pick.checkpoint.sessionId,
      state: nextState,
      checkpoint: updated,
    };
  }

  if (autoCandidates.length > 1) {
    const sorted = [...autoCandidates].sort(
      (a, b) => (a.dateDiffDays ?? 999) - (b.dateDiffDays ?? 999),
    );
    if ((sorted[0].dateDiffDays ?? 999) < (sorted[1].dateDiffDays ?? 999)) {
      const pick = sorted[0];
      const nextState = applyCheckpointMatch(state, pick.checkpoint.id, workout, targetDistanceKm);
      const updated = nextState.raceCheckpoints?.find((c) => c.id === pick.checkpoint.id) ?? pick.checkpoint;
      return {
        status: 'matched',
        checkpointId: pick.checkpoint.id,
        sessionId: pick.checkpoint.sessionId,
        state: nextState,
        checkpoint: updated,
      };
    }
    const minDiff = sorted[0].dateDiffDays;
    return {
      status: 'confirm',
      reason: 'tie',
      candidates: sorted.filter((c) => c.dateDiffDays === minDiff),
    };
  }

  // Langkah 7: continuous: false hanya kandidat konfirmasi bila jarak ±25%
  const confirmCandidates = dateCandidates.filter(
    (cand) =>
      !cand.checkpoint.continuous &&
      isWithinRelativeTolerance(
        workout.distanceKm,
        cand.checkpoint.distanceKm,
        CHECKPOINT_NONCONTINUOUS_DIST_TOLERANCE,
      ),
  );

  if (confirmCandidates.length > 0) {
    const sorted = [...confirmCandidates].sort(
      (a, b) => (a.dateDiffDays ?? 999) - (b.dateDiffDays ?? 999),
    );
    return {
      status: 'confirm',
      reason: 'non_continuous',
      candidates: sorted,
    };
  }

  return { status: 'none', reason: 'no_candidate' };
}

/**
 * Cocokkan workout lomba utama ke `ScheduleState.raceResult` bila:
 * - bukan `walk`, log tidak korup
 * - ada sesi `kind === 'race'` (atau `targetRaceDate` valid) dalam ±1 hari
 * - jarak workout dalam ±10% dari jarak target
 */
export function matchWorkoutToFinalRace(
  state: ScheduleState,
  workout: CheckpointWorkoutInput,
  profile: Pick<UserProfile, 'targetDistance' | 'customDistanceKm' | 'targetRaceDate'>,
  sessions?: readonly PlanSession[],
): { state: ScheduleState; matched: boolean } {
  if (state.raceResult?.workoutId) return { state, matched: false };
  if (checkWorkoutEligibility(workout) !== 'ok') return { state, matched: false };
  if (workout.id == null) return { state, matched: false };

  const targetKm = distanceToKm(profile.targetDistance, profile.customDistanceKm);
  if (!isWithinRelativeTolerance(workout.distanceKm, targetKm, CHECKPOINT_CONTINUOUS_DIST_TOLERANCE)) {
    return { state, matched: false };
  }

  const pool = sessions ?? state.customSessions ?? [];
  const raceSession = pool.find((s) => s.kind === 'race') ?? null;
  const raceIso =
    (raceSession ? effectiveSessionDate(raceSession, state.overrides) : null) ??
    (profile.targetRaceDate > 0 ? isoFromRaceTs(profile.targetRaceDate) : null);

  if (!raceIso || !isValidIso(raceIso)) return { state, matched: false };

  const workoutIso = isoFromLocal(workout.date);
  const diffDays = Math.abs(dayNum(workoutIso) - dayNum(raceIso));
  if (workout.linkedScheduleId !== raceSession?.id && diffDays > CHECKPOINT_DATE_WINDOW_DAYS) {
    return { state, matched: false };
  }

  const actualTimeSec = Math.round(workout.durationSec);
  if (!(actualTimeSec > 0)) return { state, matched: false };

  const workoutIdStr = String(workout.id);
  const raceResult: RaceResult = { workoutId: workoutIdStr, actualTimeSec };
  const sessionMeta = { ...(state.sessionMeta ?? {}) };
  if (raceSession) {
    sessionMeta[raceSession.id] = {
      ...(sessionMeta[raceSession.id] ?? {}),
      status: 'completed',
      completedWorkoutId: workoutIdStr,
      completedAt: Number.isFinite(workout.date) ? Math.round(workout.date) : Date.now(),
    };
  }
  const done = raceSession ? { ...state.done, [raceSession.id]: true as const } : state.done;

  return {
    matched: true,
    state: {
      ...state,
      done,
      sessionMeta,
      raceResult,
    },
  };
}

export interface RaceResultDisplay {
  state: 'logged' | 'unlogged_past' | 'pending';
  statusLabel: 'Selesai' | 'Belum dicatat' | 'Menunggu hari lomba';
  goalMet: boolean | null;
  actualTimeSec: number | null;
  diffSec: number | null;
  diffLabel: string | null;
}

/**
 * Hitung tampilan hasil lomba utama di waktu tampil (tanpa menyimpan status ganda).
 * Memisahkan "Selesai" (ada log lomba) dari `goalMet` ("Target tercapai").
 */
export function evaluateRaceResultDisplay(
  raceResult: RaceResult | undefined,
  targetTimeSec: number,
  raceIso: IsoDate | null,
  todayIso: IsoDate,
): RaceResultDisplay {
  if (raceResult && raceResult.workoutId && raceResult.actualTimeSec > 0) {
    const validTarget = Number.isFinite(targetTimeSec) && targetTimeSec > 0;
    const goalMet = validTarget ? raceResult.actualTimeSec <= targetTimeSec : null;
    const diffSec = validTarget ? Math.round(raceResult.actualTimeSec - targetTimeSec) : null;
    const diffLabel =
      diffSec == null
        ? null
        : diffSec === 0
          ? '0 dtk'
          : `${diffSec > 0 ? '+' : '-'}${Math.abs(diffSec)} dtk`;
    return {
      state: 'logged',
      statusLabel: 'Selesai',
      goalMet,
      actualTimeSec: raceResult.actualTimeSec,
      diffSec,
      diffLabel,
    };
  }
  if (raceIso && isValidIso(raceIso) && dayNum(raceIso) < dayNum(todayIso)) {
    return {
      state: 'unlogged_past',
      statusLabel: 'Belum dicatat',
      goalMet: null,
      actualTimeSec: null,
      diffSec: null,
      diffLabel: null,
    };
  }
  return {
    state: 'pending',
    statusLabel: 'Menunggu hari lomba',
    goalMet: null,
    actualTimeSec: null,
    diffSec: null,
    diffLabel: null,
  };
}

/**
 * Hitung ulang `predictedTargetSec` untuk seluruh checkpoint `continuous: true` yang sudah
 * punya `workoutId` saat jarak Target di `UserProfile` berubah.
 */
export function recalculateCheckpointPredictions(
  state: ScheduleState,
  targetDistanceKm: number,
  workouts: readonly CheckpointWorkoutInput[] = [],
): ScheduleState {
  const checkpoints = state.raceCheckpoints ?? [];
  if (checkpoints.length === 0) return state;

  const workoutById = new Map<string, CheckpointWorkoutInput>();
  for (const w of workouts) {
    if (w.id != null) workoutById.set(String(w.id), w);
  }

  let changed = false;
  const nextCheckpoints = checkpoints.map((cp) => {
    if (!cp.continuous) {
      if (cp.predictedTargetSec !== null) {
        changed = true;
        return { ...cp, predictedTargetSec: null };
      }
      return cp;
    }
    if (!cp.workoutId || !cp.actualTimeSec || cp.actualTimeSec <= 0 || !(targetDistanceKm > 0)) {
      if (cp.predictedTargetSec !== null) {
        changed = true;
        return { ...cp, predictedTargetSec: null };
      }
      return cp;
    }
    const w = workoutById.get(cp.workoutId);
    const fromKm = w && Number.isFinite(w.distanceKm) && w.distanceKm > 0 ? w.distanceKm : cp.distanceKm;
    const nextPred = projectRiegelTimeSec(cp.actualTimeSec, fromKm, targetDistanceKm);
    if (nextPred !== cp.predictedTargetSec) {
      changed = true;
      return { ...cp, predictedTargetSec: nextPred };
    }
    return cp;
  });

  if (!changed) return state;
  return { ...state, raceCheckpoints: nextCheckpoints };
}

/**
 * Tanggal efektif checkpoint diturunkan dari `session.date`.
 * Jika `sessionId` sudah tidak ditemukan atau `checkpointId` sudah dilepas,
 * fallback ke `isoFromLocal(workout.date)` bila `workoutId` ada; selain itu `null`.
 */
export function getCheckpointDisplayDate(
  cp: RaceCheckpoint,
  sessions: readonly PlanSession[],
  overrides: Readonly<Record<string, IsoDate>>,
  workoutById: ReadonlyMap<string, Pick<Workout, 'date'>>,
): IsoDate | null {
  const session = findSessionForCheckpoint(cp, sessions);
  if (session) {
    return effectiveSessionDate(session, overrides);
  }
  if (cp.workoutId) {
    const w = workoutById.get(cp.workoutId);
    if (w && Number.isFinite(w.date)) return isoFromLocal(w.date);
  }
  return null;
}

export interface ProgramTargetProposal {
  raceSessionId: string;
  raceIso: IsoDate;
  targetRaceDate: number;
  targetDistance: RaceDistance;
  customDistanceKm?: number;
  distanceKm: number;
  targetTimeSec?: number;
}

export interface ProgramAutoLinkPlan {
  proposal: ProgramTargetProposal | null;
  action: 'none' | 'auto_fill' | 'confirm_conflict';
  checkpointsToCreate: RaceCheckpoint[];
  sessionsWithCheckpointIds: PlanSession[];
}

function deriveTargetPaceFromSession(session: PlanSession): number | null {
  if (session.pace && session.pace[0] > 0 && session.pace[1] > 0) {
    return Math.round((session.pace[0] + session.pace[1]) / 2);
  }
  return null;
}

/**
 * Rencanakan tautan otomatis saat membuat/mengimpor program:
 * - Hanya membuat checkpoint dari sesi yang memiliki `checkpointRole` (tidak menebak dari nama).
 * - Jika program punya sesi `kind === 'race'`:
 *   - Target profil kosong (`!targetRaceDate` atau `!targetTimeSec`) → `auto_fill`.
 *   - Target profil sudah ada & berbeda jarak atau selisih tanggal > 3 hari → `confirm_conflict`.
 */
export function planProgramAutoLink(
  programId: string,
  programSessions: readonly PlanSession[],
  currentProfile: Pick<UserProfile, 'targetDistance' | 'customDistanceKm' | 'targetRaceDate' | 'targetTimeSec'>,
  existingCheckpoints: readonly RaceCheckpoint[] = [],
): ProgramAutoLinkPlan {
  const existingBySession = new Map<string, RaceCheckpoint>();
  for (const cp of existingCheckpoints) {
    if (cp.sessionId) existingBySession.set(cp.sessionId, cp);
  }

  const checkpointsToCreate: RaceCheckpoint[] = [];
  const sessionsWithCheckpointIds: PlanSession[] = programSessions.map((session) => {
    if (!session.checkpointRole) return session;
    const existing = existingBySession.get(session.id);
    if (existing) {
      return { ...session, checkpointId: existing.id };
    }
    const cpId = `cp-${programId}-${session.id}`.slice(0, 120);
    const distanceKm =
      session.distanceKm != null && session.distanceKm > 0
        ? Math.round(session.distanceKm * 100) / 100
        : 0;
    if (distanceKm <= 0) return session;
    checkpointsToCreate.push({
      id: cpId,
      sessionId: session.id,
      role: session.checkpointRole,
      continuous: session.checkpointContinuous === true,
      distanceKm,
      targetPaceSecPerKm: deriveTargetPaceFromSession(session),
      workoutId: null,
      actualTimeSec: null,
      predictedTargetSec: null,
    });
    return { ...session, checkpointId: cpId };
  });

  const raceSession = sessionsWithCheckpointIds.find((s) => s.kind === 'race' && isValidIso(s.date));
  if (!raceSession) {
    return {
      proposal: null,
      action: 'none',
      checkpointsToCreate,
      sessionsWithCheckpointIds,
    };
  }

  const raceKm =
    raceSession.distanceKm != null && raceSession.distanceKm > 0
      ? Math.round(raceSession.distanceKm * 10) / 10
      : distanceToKm(currentProfile.targetDistance, currentProfile.customDistanceKm);
  const stdDist = normalizeRaceDistance(raceKm);
  const isStandard = stdDist != null && ['5K', '10K', '21.1K', '42.2K'].includes(stdDist);
  const proposalDistance: RaceDistance = isStandard
    ? stdDist
    : formatRaceDistanceLabel(raceKm);
  const targetRaceDate = Date.parse(`${raceSession.date}T00:00:00Z`);
  const inferredTargetSec =
    raceSession.durationMin != null && raceSession.durationMin > 0
      ? Math.round(raceSession.durationMin * 60)
      : undefined;

  const proposal: ProgramTargetProposal = {
    raceSessionId: raceSession.id,
    raceIso: raceSession.date,
    targetRaceDate,
    targetDistance: proposalDistance,
    ...(isStandard ? {} : { customDistanceKm: raceKm }),
    distanceKm: raceKm,
    ...(inferredTargetSec != null ? { targetTimeSec: inferredTargetSec } : {}),
  };

  const hasProfileTarget =
    Number.isFinite(currentProfile.targetRaceDate) &&
    currentProfile.targetRaceDate > 0 &&
    Number.isFinite(currentProfile.targetTimeSec) &&
    currentProfile.targetTimeSec > 0;

  if (!hasProfileTarget) {
    return {
      proposal,
      action: 'auto_fill',
      checkpointsToCreate,
      sessionsWithCheckpointIds,
    };
  }

  const currentKm = distanceToKm(currentProfile.targetDistance, currentProfile.customDistanceKm);
  const currentRaceIso = isoFromRaceTs(currentProfile.targetRaceDate);
  const diffDays = isValidIso(currentRaceIso)
    ? Math.abs(dayNum(raceSession.date) - dayNum(currentRaceIso))
    : Infinity;
  const distDiffers = Math.abs(currentKm - raceKm) > 0.15;

  if (distDiffers || diffDays > PROGRAM_TARGET_DATE_CONFLICT_DAYS) {
    return {
      proposal,
      action: 'confirm_conflict',
      checkpointsToCreate,
      sessionsWithCheckpointIds,
    };
  }

  return {
    proposal,
    action: 'none',
    checkpointsToCreate,
    sessionsWithCheckpointIds,
  };
}

/**
 * Gabungkan hasil `planProgramAutoLink` ke `ScheduleState` dalam satu objek pembaruan
 * (menyimpan sesi dengan `checkpointId` dan entri `raceCheckpoints`, mempertahankan riwayat).
 */
export function mergeProgramCheckpointsIntoState(
  state: ScheduleState,
  plan: ProgramAutoLinkPlan,
): ScheduleState {
  const existing = state.raceCheckpoints ?? [];
  const merged = [...existing];
  const existingIds = new Set(existing.map((c) => c.id));
  for (const cp of plan.checkpointsToCreate) {
    if (!existingIds.has(cp.id)) {
      merged.push(cp);
      existingIds.add(cp.id);
    }
  }
  return {
    ...state,
    customSessions: plan.sessionsWithCheckpointIds,
    ...(merged.length > 0 ? { raceCheckpoints: merged } : {}),
  };
}

/**
 * Opsi 1 (Putuskan tautan): hapus `checkpointId` dari seluruh sesi jadwal,
 * pertahankan `raceCheckpoints` yang sudah punya `workoutId` & `actualTimeSec`,
 * dan buang checkpoint kosong (`workoutId === null`).
 */
export function unlinkProgramCheckpoints(state: ScheduleState): ScheduleState {
  const nextCustom = state.customSessions?.map((s) => {
    if (!s.checkpointId) return s;
    const { checkpointId: _removed, ...rest } = s;
    return rest;
  });
  const keptCheckpoints = (state.raceCheckpoints ?? []).filter((cp) => cp.workoutId != null);
  const { raceCheckpoints: _oldCp, customSessions: _oldCs, ...rest } = state;
  return {
    ...rest,
    ...(nextCustom && nextCustom.length > 0 ? { customSessions: nextCustom } : {}),
    ...(keptCheckpoints.length > 0 ? { raceCheckpoints: keptCheckpoints } : {}),
  };
}

/**
 * Opsi 2 (Hapus program): hapus sesi milik program & checkpoint terkaitnya
 * (tidak menyentuh Target `UserProfile` kecuali pengguna memilih secara eksplisit).
 */
export function removeProgramSessionsAndCheckpoints(
  state: ScheduleState,
  sessionIdsToRemove: ReadonlySet<string>,
): ScheduleState {
  const nextCustom = (state.customSessions ?? []).filter((s) => !sessionIdsToRemove.has(s.id));
  const nextCheckpoints = (state.raceCheckpoints ?? []).filter(
    (cp) => !sessionIdsToRemove.has(cp.sessionId),
  );
  const overrides = { ...state.overrides };
  const done = { ...state.done };
  const sessionMeta = state.sessionMeta ? { ...state.sessionMeta } : undefined;
  for (const id of sessionIdsToRemove) {
    delete overrides[id];
    delete done[id];
    if (sessionMeta) delete sessionMeta[id];
  }
  const {
    customSessions: _oldCs,
    raceCheckpoints: _oldCp,
    sessionMeta: _oldMeta,
    ...rest
  } = state;
  return {
    ...rest,
    overrides,
    done,
    ...(sessionMeta && Object.keys(sessionMeta).length > 0 ? { sessionMeta } : {}),
    ...(nextCustom.length > 0 ? { customSessions: nextCustom } : {}),
    ...(nextCheckpoints.length > 0 ? { raceCheckpoints: nextCheckpoints } : {}),
  };
}

/** Antrean konfirmasi checkpoint ambigu agar tidak saling menimpa dalam satu batch (BH-11). */
export interface PendingCheckpointConfirm {
  workout: CheckpointWorkoutInput;
  candidates: CheckpointCandidateMatch[];
  reason: 'non_continuous' | 'tie';
}

/**
 * Tentukan indeks workout dalam batch yang harus ditautkan ke `sessionDate` terbuka:
 * - Untuk batch 1 file: tetap tautkan indeks 0 (perilaku catch-up manual lama).
 * - Untuk batch >1 file: hanya tautkan file yang tanggal lokalnya sama dengan `sessionDate` (`-1` bila tidak ada).
 */
export function resolveBatchLinkedIndex(
  workouts: readonly Pick<CheckpointWorkoutInput, 'date'>[],
  sessionDate: IsoDate,
): number {
  if (workouts.length === 0) return -1;
  if (workouts.length === 1) return 0;
  return workouts.findIndex((w) => isoFromLocal(w.date) === sessionDate);
}

/**
 * Cocokkan seluruh workout hasil impor batch ke checkpoint dan target lomba utama secara berurutan.
 * Mengembalikan state terbaru beserta seluruh antrean konfirmasi ambigu tanpa ada yang tertimpa.
 */
export function matchBatchWorkoutsToCheckpoints(
  initialState: ScheduleState,
  workouts: readonly CheckpointWorkoutInput[],
  profile: Pick<UserProfile, 'targetDistance' | 'customDistanceKm' | 'targetRaceDate'>,
  sessions?: readonly PlanSession[],
): {
  state: ScheduleState;
  changed: boolean;
  pendingConfirms: PendingCheckpointConfirm[];
} {
  const targetKm = distanceToKm(profile.targetDistance, profile.customDistanceKm);
  let state = initialState;
  let changed = false;
  const pendingConfirms: PendingCheckpointConfirm[] = [];

  for (const w of workouts) {
    const cpRes = matchWorkoutToCheckpoints(state, w, targetKm, sessions);
    if (cpRes.status === 'matched') {
      state = cpRes.state;
      changed = true;
    } else if (cpRes.status === 'confirm') {
      pendingConfirms.push({
        workout: w,
        candidates: cpRes.candidates,
        reason: cpRes.reason,
      });
    }
    const raceRes = matchWorkoutToFinalRace(state, w, profile, sessions);
    if (raceRes.matched) {
      state = raceRes.state;
      changed = true;
    }
  }

  return { state, changed, pendingConfirms };
}

