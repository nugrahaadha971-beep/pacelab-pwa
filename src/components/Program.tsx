import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Download,
  FileBarChart2,
  Moon,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  MissedScheduleAdvice,
  PlanSession,
  ProgramTargetProposal,
  ScheduleState,
  SessionCategory,
  UserProfile,
  Workout,
  WorkoutBlock,
} from '../engine/index';
import {
  addCustomSession,
  addDays,
  analyzeMissedSchedules,
  applyFlexibleProgramToSchedule,
  buildProgramReport,
  calcDailyReadinessV2,
  calcScheduleAdherence,
  calcWeeklyVolumeKm28,
  calcWorkloadMetricsV2,
  canonicalToSleepCondition,
  categoryToKind,
  currentVdot,
  dayNum,
  DEFAULT_MAX_HR,
  deleteSession,
  distanceToKm,
  formatDayMonthYear,
  getMondayIso,
  inspectAdaptiveSleepContext,
  isoFromRaceTs,
  isSessionContentLocked,
  isSleepAdjustmentSynced,
  isValidIso,
  kindToCategory,
  mergeProgramCheckpointsIntoState,
  planProgramAutoLink,
  predictRaceDistance,
  regenerateRemainingProgramWeeks,
  remaining,
  removeProgramSessionsAndCheckpoints,
  resolveMaxHr,
  resolveScheduleItems,
  SLEEP_MODERATE_NOTE,
  SLEEP_PENDEK_NOTE,
  sleepConditionToStatus,
  syncMissedSchedules,
  unlinkProgramCheckpoints,
  upsertEditedSession,
  velocityFor,
  ZONE_FRACTION,
  zoneRestingHr,
} from '../engine/index';
import { useAppEngine } from '../hooks/useAppEngineContext';
import { db } from '../db/database';
import { browserEnv, saveBackupFile } from '../db/backupFile';
import { mergeProfileTarget } from '../db/profileUpdates';
import { loadDailySleepCondition } from '../storage/dailySleepStore';
import { ToggleSwitch } from './ui';
import {
  applyCustomProgramToSchedule,
  deleteCustomProgram,
  exportCustomProgramJson,
  extractWarmupCooldownFromNotes,
  getActiveCustomProgramId,
  getLastProgramStorageError,
  importCustomProgramJson,
  loadCustomPrograms,
  loadCustomProgramsLocal,
  saveCustomProgram,
  setActiveCustomProgramId,
  type CustomProgram,
} from '../plans/customProgramStore';
import {
  applyMissedRecoveryActionState,
  applyAdaptiveSleepScheduleState,
  downgradeTodaySessionToEasyState,
  getLastScheduleSaveError,
  loadScheduleState,
  saveScheduleState,
  syncMissedScheduleInStore,
} from '../storage/scheduleStore';
import { todayStr } from './format';
import { buildNextSessionView } from './nextSession';
import AdherenceProgressBar from './AdherenceProgressBar';
import CustomProgramModal from './CustomProgramModal';
import FlexibleProgramBuilderPanel from './FlexibleProgramBuilderPanel';
import QuickLog from './QuickLog';
import ScheduleSessionModal from './ScheduleSessionModal';
import Sheet from './Sheet';
import TargetRaceModal from './TargetRaceModal';
import TrainingPlan from './TrainingPlan';
import WorkoutBuilderModal from './WorkoutBuilderModal';
import ProgramReportModal from './ProgramReportModal';

export default function Program({
  profile,
  workouts,
  scheduleVersion = 0,
  onProfileChange,
  onScheduleChanged,
}: {
  profile: UserProfile;
  workouts: Workout[];
  scheduleVersion?: number;
  onProfileChange: () => void;
  onScheduleChanged?: () => void;
}) {
  const engineCtx = useAppEngine();
  const now = engineCtx?.now ?? Date.now();
  const todayIso = engineCtx?.todayIso ?? todayStr(now);
  const defaultProgramStartDate = getMondayIso(todayIso);

  const [targetModalOpen, setTargetModalOpen] = useState(false);
  const [freeRunOpen, setFreeRunOpen] = useState(false);
  const [st, setSt] = useState<ScheduleState>(loadScheduleState);
  const [detailSession, setDetailSession] = useState<PlanSession | null>(null);
  const [weekStartIso, setWeekStartIso] = useState(() => getMondayIso(todayIso));
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [builderState, setBuilderState] = useState<{
    mode: 'create' | 'edit';
    session?: PlanSession;
    baseIdsOnDate?: string[];
    remainingIfDeleted?: number;
  } | null>(null);

  const [customPrograms, setCustomPrograms] = useState<CustomProgram[]>(loadCustomProgramsLocal);
  const [activeProgramId, setActiveProgramIdState] = useState<string | null>(
    getActiveCustomProgramId,
  );
  const [programPanelOpen, setProgramPanelOpen] = useState(false);
  const [builderPanelOpen, setBuilderPanelOpen] = useState(false);
  const [programModalState, setProgramModalState] = useState<{
    open: boolean;
    initialProgram: CustomProgram | null;
  }>({ open: false, initialProgram: null });
  const [programNotice, setProgramNotice] = useState<string | null>(null);
  const [programError, setProgramError] = useState<string | null>(null);
  const [pendingTargetConflict, setPendingTargetConflict] = useState<{
    program: CustomProgram;
    proposal: ProgramTargetProposal;
    nextSchedule: ScheduleState;
    notice: string;
  } | null>(null);
  const [raceShiftUndo, setRaceShiftUndo] = useState<{
    prevSchedule: ScheduleState;
    prevTargetRaceDate: number;
    newIso: string;
  } | null>(null);
  const [deleteDialogProg, setDeleteDialogProg] = useState<CustomProgram | null>(null);
  const [alsoClearTarget, setAlsoClearTarget] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [otherProgramsOpen, setOtherProgramsOpen] = useState(false);
  const [openMenuProgramId, setOpenMenuProgramId] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!openMenuProgramId) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-program-menu-root]')) {
        setOpenMenuProgramId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuProgramId(null);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuProgramId]);

  const refreshCustomPrograms = async () => {
    const list = await loadCustomPrograms();
    setCustomPrograms(list);
    setActiveProgramIdState(getActiveCustomProgramId());
  };

  useEffect(() => {
    refreshCustomPrograms();
  }, []);

  useEffect(() => {
    if (!programNotice) return;
    const timer = window.setTimeout(() => setProgramNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [programNotice]);

  useEffect(() => {
    const synced = syncMissedScheduleInStore(profile, workouts, todayIso, Date.now());
    setSt(synced.state);
  }, [profile, workouts, todayIso, scheduleVersion]);

  const updateSchedule = (next: ScheduleState) => {
    const ok = saveScheduleState(next);
    if (!ok) {
      setProgramError(getLastScheduleSaveError() ?? 'Penyimpanan jadwal penuh atau gagal.');
    }
    setSt(next);
    onScheduleChanged?.();
  };

  const profileRaceIso = profile.targetRaceDate > 0 ? isoFromRaceTs(profile.targetRaceDate) : '';
  const validRaceIso = profileRaceIso && isValidIso(profileRaceIso) ? profileRaceIso : null;
  const rem = validRaceIso ? remaining(validRaceIso, todayIso) : null;
  const daysLeft = rem ? rem.daysRemaining : null;

  const pred =
    engineCtx?.core.predictionTarget ??
    predictRaceDistance(workouts, profile.targetDistance, {
      customDistanceKm: profile.customDistanceKm,
      weatherCondition: 'cool',
      now,
    });
  const currentPace =
    pred.estimatedSec != null
      ? pred.estimatedSec / distanceToKm(profile.targetDistance, profile.customDistanceKm)
      : null;
  const weeklyKm = calcWeeklyVolumeKm28(workouts, now);
  const vd = currentVdot(workouts, now);
  const easyPace = vd != null ? 60000 / velocityFor(vd, ZONE_FRACTION.easy) : 360;
  const maxHr = resolveMaxHr(profile, workouts) ?? DEFAULT_MAX_HR;
  const restingHr = zoneRestingHr(profile);

  const activeProgram =
    customPrograms.find((p) => p.id === activeProgramId) ??
    customPrograms.find((p) => p.status === 'active') ??
    null;
  const otherPrograms = customPrograms.filter((p) => p.id !== activeProgram?.id);
  const isArchivedProgram = (prog: CustomProgram): boolean => {
    const endIso =
      prog.endDate && isValidIso(prog.endDate)
        ? prog.endDate
        : addDays(getMondayIso(prog.startDate), Math.max(1, prog.totalWeeks) * 7 - 1);
    return dayNum(endIso) < dayNum(todayIso);
  };
  const activeOtherPrograms = otherPrograms.filter((p) => !isArchivedProgram(p));
  const archivedPrograms = otherPrograms.filter((p) => isArchivedProgram(p));
  const showBuilderPanel = !activeProgram || builderPanelOpen;

  const programReport = useMemo(() => {
    if (!activeProgram) return null;
    return buildProgramReport(activeProgram, workouts, {
      todayIso,
      scheduleCheckpoints: st.raceCheckpoints,
      scheduleSessions: st.customSessions,
      targetDistanceKm: distanceToKm(profile.targetDistance, profile.customDistanceKm),
    });
  }, [activeProgram, workouts, todayIso, st.raceCheckpoints, st.customSessions, profile.targetDistance, profile.customDistanceKm]);

  const resolvedItems = useMemo(
    () =>
      syncMissedSchedules(
        resolveScheduleItems(profile, workouts, st, todayIso, now),
        todayIso,
        workouts,
        st.done,
        st.sessionMeta,
      ),
    [profile, workouts, st, todayIso], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const adherenceSummary = useMemo(
    () =>
      calcScheduleAdherence(resolvedItems, {
        todayIso,
      }),
    [resolvedItems, todayIso],
  );

  const workloadV2 = useMemo(
    () => engineCtx?.analytics.workload ?? calcWorkloadMetricsV2(workouts, profile, now),
    [engineCtx, workouts, profile, now],
  );

  const missedAdvice = useMemo(
    () =>
      analyzeMissedSchedules({
        scheduleItems: resolvedItems,
        workouts,
        profile,
        acwrRatio: workloadV2.ewmaAcwr,
        targetRaceIso: validRaceIso,
        todayIso,
        now,
      }),
    [resolvedItems, workouts, profile, workloadV2.ewmaAcwr, validRaceIso, todayIso], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const todayScheduledSession = useMemo(
    () =>
      resolvedItems.find(
        (s) => s.date === todayIso && s.status !== 'completed' && s.status !== 'skipped_safe',
      ) ?? null,
    [resolvedItems, todayIso],
  );

  const todaySleep = engineCtx
    ? engineCtx.recovery.todaySleep
      ? canonicalToSleepCondition(engineCtx.recovery.todaySleep.status)
      : null
    : loadDailySleepCondition(todayIso);
  const dailyReadiness = useMemo(
    () =>
      calcDailyReadinessV2({
        dateIso: todayIso,
        sleepCondition: todaySleep,
        workloadV2,
        workouts,
        todaySession: todayScheduledSession,
        profile,
        now,
      }),
    [todayIso, todaySleep, workloadV2, workouts, todayScheduledSession, profile], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const isTodaySleepSynced = useMemo(() => {
    const activeAdaptedToday = resolvedItems.find(
      (s) =>
        s.sleepAdaptation &&
        (s.sleepAdaptation.appliedOnDate === todayIso ||
          (s.date === todayIso && s.sleepAdaptation.appliedForDate === todayIso)),
    );
    if (activeAdaptedToday && !isSessionContentLocked(activeAdaptedToday)) return true;
    if (!todayScheduledSession || todayScheduledSession.kind === 'race') return true;
    if (isSessionContentLocked(todayScheduledSession)) return true;
    if (todayScheduledSession.sleepAdaptation) return true;
    if (!todaySleep || todaySleep === 'cukup') {
      return isSleepAdjustmentSynced(st, todayIso, todaySleep, todayScheduledSession);
    }
    const targetStatus = sleepConditionToStatus(todaySleep);
    const adaptiveCtx = inspectAdaptiveSleepContext({
      state: st,
      resolvedItems,
      sleepStatus: todaySleep,
      profile,
      workouts,
      todayIso,
      raceIso: validRaceIso,
      now,
    });
    if (
      adaptiveCtx.suggestedDecision?.mode === 'normal' &&
      st.sleepHistory?.[todayIso] === targetStatus
    ) {
      return true;
    }
    return isSleepAdjustmentSynced(st, todayIso, todaySleep, todayScheduledSession);
  }, [st, resolvedItems, todayIso, todaySleep, todayScheduledSession, profile, workouts, validRaceIso]);

  const handleSyncSleepToday = () => {
    if (!todaySleep) return;
    const res = applyAdaptiveSleepScheduleState({
      current: st,
      todayIso,
      sleepStatus: todaySleep,
      profile,
      workouts,
      now,
    });
    if (res.changed) {
      setSt(res.state);
      onScheduleChanged?.();
    }
    setProgramNotice(
      res.reason ??
        (todaySleep === 'cukup'
          ? 'Target sesi hari ini dipulihkan ke 100% rencana asli.'
          : todaySleep === 'kurang'
            ? 'Penyesuaian tidur 5–6 jam diterapkan pada jadwal.'
            : 'Penyesuaian tidur pendek (<5 jam) diterapkan pada jadwal.'),
    );
  };

  const handleDowngradeToday = () => {
    if (!todayScheduledSession) return;
    const next = downgradeTodaySessionToEasyState(
      st,
      todayScheduledSession,
      profile,
      workouts,
      todayIso,
      dailyReadiness.downgradeReasons,
    );
    setSt(next);
    onScheduleChanged?.();
    setProgramNotice(
      `Sesi "${todayScheduledSession.name}" hari ini diturunkan menjadi Recovery / Easy Run Z1–Z2.`,
    );
  };

  const detailNextSession = useMemo(
    () => (detailSession ? buildNextSessionView(detailSession, profile, workouts, now) : null),
    [detailSession, profile, workouts, now],
  );

  const handleApplyAdvice = (advice: MissedScheduleAdvice) => {
    const next = applyMissedRecoveryActionState(
      st,
      advice,
      resolvedItems,
      profile,
      workouts,
      todayIso,
    );
    setSt(next);
    onScheduleChanged?.();
    setProgramNotice(`Penyesuaian "${advice.actionLabel}" diterapkan pada jadwal.`);
  };

  const handleSelectProgramWeek = (startIso: string) => {
    setWeekStartIso(startIso);
    setSelectedDate(null);
  };

  const handleShiftWeek = (delta: -1 | 1) => {
    setWeekStartIso((prev) => addDays(prev, delta * 7));
    setSelectedDate(null);
  };

  const finalizeActivateProgram = async (
    prog: CustomProgram,
    nextSchedule: ScheduleState,
    notice: string,
    proposalToApply?: ProgramTargetProposal | null,
  ) => {
    const saved = await saveCustomProgram({ ...prog, status: 'active' });
    setActiveCustomProgramId(saved.id);
    setActiveProgramIdState(saved.id);
    // Tulis jadwal baru ke localStorage sebelum memicu onProfileChange agar useEffect sinkronisasi tidak membaca jadwal lama.
    updateSchedule(nextSchedule);
    setWeekStartIso(getMondayIso(saved.startDate));
    setSelectedDate(null);
    if (proposalToApply) {
      const latest = (await db.userProfile.get('default')) ?? profile;
      const updatedProfile = mergeProfileTarget(latest, {
        targetDistance: proposalToApply.targetDistance,
        customDistanceKm: proposalToApply.customDistanceKm,
        targetRaceDate: proposalToApply.targetRaceDate,
        targetTimeSec: proposalToApply.targetTimeSec ?? latest.targetTimeSec,
        weeklyTargetKm: latest.weeklyTargetKm,
      });
      await db.userProfile.put(updatedProfile);
      onProfileChange();
    }
    await refreshCustomPrograms();
    setProgramNotice(notice);
  };

  const handleConfirmProfileTarget = async (applyNew: boolean) => {
    const ctx = pendingTargetConflict;
    setPendingTargetConflict(null);
    if (!ctx) return;
    if (!applyNew) {
      setProgramNotice(`${ctx.notice} Target lama tetap dipertahankan.`);
      return;
    }
    try {
      const latest = (await db.userProfile.get('default')) ?? profile;
      const updatedProfile = mergeProfileTarget(latest, {
        targetDistance: ctx.proposal.targetDistance,
        customDistanceKm: ctx.proposal.customDistanceKm,
        targetRaceDate: ctx.proposal.targetRaceDate,
        targetTimeSec: ctx.proposal.targetTimeSec ?? latest.targetTimeSec,
        weeklyTargetKm: latest.weeklyTargetKm,
      });
      await db.userProfile.put(updatedProfile);
      onProfileChange();
      setProgramNotice(
        `${ctx.notice} Target diperbarui ke ${ctx.proposal.targetDistance} (${formatDayMonthYear(ctx.proposal.raceIso)}).`,
      );
    } catch (err) {
      setProgramError(err instanceof Error ? err.message : 'Gagal memperbarui target profil.');
    }
  };

  const activateAndApplyProgram = async (
    prog: CustomProgram,
    notice: string,
    opts?: { isFreshImport?: boolean },
  ) => {
    setProgramError(null);
    const freshState = loadScheduleState();
    const baseState: ScheduleState = opts?.isFreshImport
      ? {
          days: [...freshState.days],
          shift: 0,
          overrides: {},
          done: {},
          initialized: true,
          ...(freshState.sleepScores ? { sleepScores: freshState.sleepScores } : {}),
          ...(freshState.sleepHistory ? { sleepHistory: freshState.sleepHistory } : {}),
          ...(freshState.adaptationDecisions ? { adaptationDecisions: freshState.adaptationDecisions } : {}),
          ...(freshState.raceCheckpoints?.some((cp) => cp.workoutId != null)
            ? { raceCheckpoints: freshState.raceCheckpoints.filter((cp) => cp.workoutId != null) }
            : {}),
        }
      : freshState;

    const applied = applyCustomProgramToSchedule(baseState, prog, maxHr, restingHr);
    const autoPlan = planProgramAutoLink(
      prog.id,
      applied.customSessions ?? [],
      profile,
      baseState.raceCheckpoints ?? [],
    );
    const mergedSchedule = mergeProgramCheckpointsIntoState(applied, autoPlan);

    const enrichedProposal: ProgramTargetProposal | null = autoPlan.proposal
      ? {
          ...autoPlan.proposal,
          ...(prog.targetTimeSec != null && prog.targetTimeSec > 0
            ? { targetTimeSec: prog.targetTimeSec }
            : {}),
          ...(prog.targetRaceDate != null && prog.targetRaceDate > 0
            ? {
                targetRaceDate: prog.targetRaceDate,
                ...(isValidIso(isoFromRaceTs(prog.targetRaceDate))
                  ? { raceIso: isoFromRaceTs(prog.targetRaceDate) }
                  : {}),
              }
            : {}),
        }
      : null;

    if (autoPlan.action === 'confirm_conflict' && enrichedProposal) {
      // Tetap aktifkan & terapkan jadwal program baru segera; dialog konflik hanya mengonfirmasi pembaruan target di profil.
      await finalizeActivateProgram(prog, mergedSchedule, notice, null);
      setPendingTargetConflict({
        program: prog,
        proposal: enrichedProposal,
        nextSchedule: mergedSchedule,
        notice,
      });
      return;
    }

    setPendingTargetConflict(null);
    await finalizeActivateProgram(
      prog,
      mergedSchedule,
      autoPlan.action === 'auto_fill' && enrichedProposal
        ? `${notice} Target lomba otomatis diisi (${enrichedProposal.targetDistance} · ${formatDayMonthYear(enrichedProposal.raceIso)}).`
        : notice,
      autoPlan.action === 'auto_fill' ? enrichedProposal : null,
    );
  };

  const handleSaveCustomProgram = async (program: CustomProgram) => {
    await activateAndApplyProgram(
      program,
      `Program "${program.name}" disimpan dan diterapkan ke kalender latihan.`,
    );
    setProgramModalState({ open: false, initialProgram: null });
    setBuilderPanelOpen(false);
    setProgramPanelOpen(false);
  };

  const handleApplyFlexibleProgram = async (
    program: CustomProgram,
    mode: 'replace' | 'remaining_weeks',
  ) => {
    setProgramError(null);
    const saved = await saveCustomProgram({ ...program, status: 'active' });
    setActiveCustomProgramId(saved.id);
    setActiveProgramIdState(saved.id);

    const nextSchedule =
      mode === 'remaining_weeks'
        ? regenerateRemainingProgramWeeks(st, saved, todayIso, maxHr, restingHr)
        : applyFlexibleProgramToSchedule(st, saved, maxHr, restingHr);

    updateSchedule(nextSchedule);
    setWeekStartIso(getMondayIso(mode === 'remaining_weeks' ? todayIso : saved.startDate));
    setSelectedDate(null);
    setBuilderPanelOpen(false);
    await refreshCustomPrograms();
    setProgramNotice(
      mode === 'remaining_weeks'
        ? `Sisa minggu diperbarui dengan "${saved.name}". Sesi selesai & riwayat checkpoint tetap aman.`
        : `Program "${saved.name}" diterapkan (${saved.totalWeeks} minggu).`,
    );
  };

  const handleDeleteCustomProgram = async (prog: CustomProgram) => {
    const isActive = activeProgram?.id === prog.id;
    if (isActive && (st.raceCheckpoints?.length ?? 0) > 0) {
      setAlsoClearTarget(false);
      setDeleteDialogProg(prog);
      return;
    }
    if (isActive) {
      const prefix = `cp-${prog.id}-`;
      const idsToRemove = new Set(
        (st.customSessions ?? [])
          .filter((s) => s.id.startsWith(prefix))
          .map((s) => s.id),
      );
      if (idsToRemove.size > 0 || st.customOnly) {
        updateSchedule(removeProgramSessionsAndCheckpoints(st, idsToRemove));
      }
    }
    try {
      await deleteCustomProgram(prog.id);
      const warn = getLastProgramStorageError();
      if (warn) setProgramError(warn);
      await refreshCustomPrograms();
      setProgramNotice(`Program "${prog.name}" dihapus dari daftar tersimpan.`);
    } catch (err) {
      setProgramError(err instanceof Error ? err.message : 'Gagal menghapus program.');
    }
  };

  const handleConfirmUnlinkProgram = async () => {
    if (!deleteDialogProg) return;
    const nextSchedule = unlinkProgramCheckpoints(st);
    updateSchedule(nextSchedule);
    setDeleteDialogProg(null);
    setProgramNotice(
      `Tautan checkpoint program "${deleteDialogProg.name}" diputuskan. Riwayat hasil TT yang sudah tercatat tetap disimpan.`,
    );
  };

  const handleConfirmDeleteProgram = async () => {
    if (!deleteDialogProg) return;
    const prefix = `cp-${deleteDialogProg.id}-`;
    const idsToRemove = new Set(
      (st.customSessions ?? [])
        .filter((s) => s.id.startsWith(prefix))
        .map((s) => s.id),
    );
    const nextSchedule = removeProgramSessionsAndCheckpoints(st, idsToRemove);
    updateSchedule(nextSchedule);
    await deleteCustomProgram(deleteDialogProg.id);
    if (alsoClearTarget) {
      const latest = (await db.userProfile.get('default')) ?? profile;
      const cleared = mergeProfileTarget(latest, {
        targetDistance: latest.targetDistance,
        customDistanceKm: latest.customDistanceKm,
        targetRaceDate: 0,
        targetTimeSec: latest.targetTimeSec,
        weeklyTargetKm: latest.weeklyTargetKm,
      });
      await db.userProfile.put(cleared);
      onProfileChange();
    }
    await refreshCustomPrograms();
    setDeleteDialogProg(null);
    setProgramNotice(
      `Program "${deleteDialogProg.name}" dihapus${alsoClearTarget ? ' beserta tanggal target' : ' (Target profil tetap disimpan)'}.`,
    );
  };

  const handleExportProgram = async (prog: CustomProgram) => {
    setProgramError(null);
    try {
      const json = exportCustomProgramJson(prog);
      const slug = prog.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      const filename = `${slug || 'program-laju'}.json`;
      const outcome = await saveBackupFile(json, filename, browserEnv(), {
        title: `Program LAJU — ${prog.name}`,
        description: 'File Program Latihan LAJU (JSON)',
      });
      if (outcome === 'cancelled') return;
      if (outcome === 'saved') {
        setProgramNotice(`Program "${prog.name}" disimpan sebagai ${filename}.`);
      } else if (outcome === 'shared') {
        setProgramNotice(`Program "${prog.name}" siap disimpan atau dibagikan (${filename}).`);
      } else {
        setProgramNotice(`Unduhan program "${prog.name}" dimulai (${filename}).`);
      }
    } catch (err) {
      setProgramNotice(null);
      setProgramError(
        err instanceof Error ? err.message : `Gagal mengekspor program "${prog.name}" ke JSON.`,
      );
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProgramError(null);
    try {
      const text = await file.text();
      const imported = importCustomProgramJson(text, { maxHr, restingHr });
      await activateAndApplyProgram(
        imported,
        `Program "${imported.name}" berhasil diimpor dan diaktifkan.`,
        { isFreshImport: true },
      );
    } catch (err) {
      setProgramNotice(null);
      setProgramError(err instanceof Error ? err.message : 'Gagal mengimpor file JSON program.');
    }
  };

  const handleSaveBuilder = async (payload: {
    date: string;
    category: SessionCategory;
    title: string;
    durationMin: number;
    distanceKm: number;
    hrRange: [number, number];
    paceRange: [number, number] | null;
    steps: string[];
    structuredSteps: WorkoutBlock[];
    notes?: string;
    contentModified?: boolean;
  }) => {
    const kind = categoryToKind(payload.category);
    if (builderState?.mode === 'edit' && builderState.session) {
      const editedSession = builderState.session;
      const contentModified = payload.contentModified !== false;
      const dateChanged = payload.date !== editedSession.date;

      if (!contentModified && !dateChanged) {
        setBuilderState(null);
        return;
      }

      const prevSchedule = st;
      const prevTargetRaceDate = profile.targetRaceDate;
      const raceDateChanged =
        editedSession.kind === 'race' &&
        dateChanged &&
        isValidIso(payload.date);

      const originCandidate =
        editedSession.originalDate ??
        editedSession.rescheduledFromDate ??
        (dateChanged ? editedSession.date : undefined);
      const nextOriginalDate =
        originCandidate && originCandidate !== payload.date ? originCandidate : undefined;
      const nextStatus =
        editedSession.status === 'completed'
          ? 'completed'
          : nextOriginalDate
            ? 'rescheduled'
            : editedSession.status === 'rescheduled'
              ? 'upcoming'
              : editedSession.status;

      if (!contentModified) {
        const alreadyLocked = isSessionContentLocked(editedSession);
        updateSchedule(
          upsertEditedSession(
            st,
            editedSession,
            {
              date: payload.date,
              kind: editedSession.kind,
              name: editedSession.name,
              distanceKm: editedSession.distanceKm,
              durationMin: editedSession.durationMin,
              hr: editedSession.hr,
              pace: editedSession.pace,
              steps: editedSession.steps,
              structuredSteps: editedSession.structuredSteps,
              note: editedSession.note,
              status: nextStatus,
              originalDate: nextOriginalDate,
              rescheduledFromDate: nextOriginalDate,
              contentLocked: alreadyLocked,
              manualLocked: alreadyLocked,
              sleepAdaptation: editedSession.sleepAdaptation,
              checkpointRole: editedSession.checkpointRole,
              checkpointContinuous: editedSession.checkpointContinuous,
              checkpointId: editedSession.checkpointId,
              sessionPattern: editedSession.sessionPattern,
              targetCadenceSpm: editedSession.targetCadenceSpm,
              targetRpe: editedSession.targetRpe,
              primaryMetric: editedSession.primaryMetric,
              ignoreHr: editedSession.ignoreHr,
              formCues: editedSession.formCues,
              executionTips: editedSession.executionTips,
            },
            builderState.baseIdsOnDate ?? [],
          ),
        );
      } else {
        updateSchedule(
          upsertEditedSession(
            st,
            editedSession,
            {
              date: payload.date,
              kind,
              name: payload.title,
              distanceKm: payload.distanceKm,
              durationMin: payload.durationMin,
              hr: payload.hrRange,
              pace: payload.paceRange,
              steps: payload.steps,
              structuredSteps: payload.structuredSteps,
              note: payload.notes,
              status: nextStatus,
              originalDate: nextOriginalDate,
              rescheduledFromDate: nextOriginalDate,
              contentLocked: true,
              manualLocked: true,
            },
            builderState.baseIdsOnDate ?? [],
          ),
        );
      }

      if (raceDateChanged) {
        const latest = (await db.userProfile.get('default')) ?? profile;
        const nextTs = Date.parse(`${payload.date}T00:00:00Z`);
        await db.userProfile.put(
          mergeProfileTarget(latest, {
            targetDistance: latest.targetDistance,
            customDistanceKm: latest.customDistanceKm,
            targetRaceDate: nextTs,
            targetTimeSec: latest.targetTimeSec,
            weeklyTargetKm: latest.weeklyTargetKm,
          }),
        );
        onProfileChange();
        setRaceShiftUndo({
          prevSchedule,
          prevTargetRaceDate,
          newIso: payload.date,
        });
      }

      if (contentModified && activeProgram) {
        const prefix = `cp-${activeProgram.id}-`;
        if (editedSession.id.startsWith(prefix)) {
          const suffix = editedSession.id.slice(prefix.length);
          const match = /^w(\d+)-d(\d+)-/.exec(suffix);
          if (match) {
            const weekNum = Number(match[1]);
            const dow = Number(match[2]);
            const parsedCue = extractWarmupCooldownFromNotes(payload.notes);
            const nextProg = structuredClone(activeProgram);
            let changed = false;
            for (const week of nextProg.weeks) {
              if (week.weekNumber !== weekNum) continue;
              const day = week.days.find((d) => d.dayOfWeek === dow);
              if (day && day.sessionType !== 'rest') {
                day.title = payload.title;
                day.durationMin = payload.durationMin;
                day.distanceKm = payload.distanceKm;
                if (payload.notes?.trim()) {
                  day.notes = payload.notes.trim();
                } else {
                  delete day.notes;
                }
                if (parsedCue.warmupSec !== undefined) day.warmupSec = parsedCue.warmupSec;
                if (parsedCue.warmupZone !== undefined) day.warmupZone = parsedCue.warmupZone;
                if (parsedCue.cooldownSec !== undefined) day.cooldownSec = parsedCue.cooldownSec;
                if (parsedCue.cooldownZone !== undefined) day.cooldownZone = parsedCue.cooldownZone;
                changed = true;
              }
            }
            if (changed) {
              await saveCustomProgram(nextProg);
              await refreshCustomPrograms();
            }
          }
        }
      }
    } else {
      updateSchedule(
        addCustomSession(st, {
          date: payload.date,
          kind,
          name: payload.title,
          distanceKm: payload.distanceKm,
          durationMin: payload.durationMin,
          hr: payload.hrRange,
          pace: payload.paceRange,
          steps: payload.steps,
          structuredSteps: payload.structuredSteps,
          note: payload.notes,
          manualLocked: true,
        }),
      );
    }
    setBuilderState(null);
  };

  const handleDeleteFromBuilder = () => {
    if (builderState?.mode !== 'edit' || !builderState.session) return;
    const nextState = deleteSession(st, builderState.session.id, {
      extraDeletedIds: builderState.baseIdsOnDate ?? [],
      markClearedIfEmpty: (builderState.remainingIfDeleted ?? 0) === 0,
    });
    updateSchedule(nextState);
    setBuilderState(null);
  };

  const distanceTitle =
    profile.targetDistance === '21.1K'
      ? 'HM'
      : profile.targetDistance === '42.2K'
        ? 'FM'
        : profile.targetDistance;

  const currentProgramWeek = activeProgram
    ? Math.min(
        activeProgram.totalWeeks,
        Math.max(
          1,
          Math.floor((dayNum(weekStartIso) - dayNum(getMondayIso(activeProgram.startDate))) / 7) + 1,
        ),
      )
    : null;

  const programSummaryTitle = activeProgram
    ? `${activeProgram.name} · Minggu ${currentProgramWeek}/${activeProgram.totalWeeks}`
    : st.programTitle?.trim() || 'Program Latihan';

  const targetBadgeLabel =
    daysLeft == null
      ? validRaceIso
        ? `${distanceTitle} · ${formatDayMonthYear(validRaceIso)}`
        : `${distanceTitle} · Atur Target`
      : daysLeft === 0
        ? `${distanceTitle} · H-0`
        : daysLeft < 0
          ? `${distanceTitle} · Lewat`
          : `${distanceTitle} · H-${daysLeft}`;

  return (
    <div className="space-y-3">
      {/* Header Ringkas Gabungan: Program Aktif + Target Lomba + Accordion Atur Program */}
      <section aria-label="Ringkasan Program dan Target Lomba" className="rounded-2xl border border-white/[0.08] bg-[#151518]">
        <div className="flex items-center justify-between gap-2.5 px-4 py-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="break-words font-display text-sm font-bold tracking-tight text-white sm:text-base">
              {programSummaryTitle}
            </h1>
            <span className="inline-flex shrink-0 items-center rounded-md border border-white/15 bg-white/[0.04] px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-zinc-200">
              {targetBadgeLabel}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setOpenMenuProgramId(null);
                setProgramPanelOpen((v) => !v);
              }}
              aria-expanded={programPanelOpen}
              className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-3 text-xs font-semibold text-zinc-200 transition duration-150 hover:border-white/25 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span>Atur Program</span>
              <ChevronDown
                size={14}
                strokeWidth={1.75}
                className={`transition-transform duration-200 ${programPanelOpen ? 'rotate-180' : ''}`}
                aria-hidden
              />
            </button>
          </div>
        </div>

        <input
          ref={importInputRef}
          type="file"
          accept="application/json,.json"
          onChange={handleImportFile}
          className="sr-only"
          aria-label="Impor berkas JSON program kustom"
        />

        {programPanelOpen && (
          <div className="space-y-4 border-t border-white/[0.08] p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-extrabold text-white">
                Program Latihan
              </h2>

              <div className="flex flex-wrap items-center gap-1.5">
                {activeProgram && (
                  <button
                    type="button"
                    onClick={() => setBuilderPanelOpen((v) => !v)}
                    aria-expanded={builderPanelOpen}
                    className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-accent/35 bg-accent/10 px-2.5 text-xs font-bold text-accent transition duration-150 hover:bg-accent/20 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Sparkles size={13} aria-hidden />
                    <span>{builderPanelOpen ? 'Tutup Builder' : 'Buat / Ganti Program'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setProgramError(null);
                    setProgramModalState({ open: true, initialProgram: null });
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-xl border border-white/15 bg-[#18181D] px-2.5 text-xs font-semibold text-zinc-200 transition duration-150 hover:border-white/25 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <Plus size={13} aria-hidden />
                  <span>Buat Program Sendiri</span>
                </button>

                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-xl border border-white/15 bg-[#18181D] px-2.5 text-xs font-semibold text-zinc-200 transition duration-150 hover:border-white/25 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <Upload size={13} aria-hidden />
                  <span>Impor JSON</span>
                </button>
              </div>
            </div>

            {activeProgram ? (
              <div className="space-y-3 rounded-xl border border-accent/25 bg-[#0C0C0E] p-3.5 text-xs">
                <div className="space-y-1">
                  <div className="break-words font-display text-sm font-semibold leading-snug text-white">
                    {activeProgram.name}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-zinc-400">
                    <span>
                      {activeProgram.totalWeeks} minggu · Mulai {activeProgram.startDate}
                    </span>
                    {activeProgram.generatorConfig?.mode === 'focus_block' ? (
                      <span>· Blok Fokus Mandiri</span>
                    ) : validRaceIso ? (
                      <button
                        type="button"
                        onClick={() => setTargetModalOpen(true)}
                        className="text-left font-medium text-accent transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        · Target {distanceTitle} {formatDayMonthYear(validRaceIso)}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setReportModalOpen(true)}
                    aria-label={`Lihat laporan ${activeProgram.name}`}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-[#151518] px-3.5 text-xs font-semibold text-zinc-200 transition duration-150 hover:border-white/25 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <FileBarChart2 size={14} strokeWidth={1.75} aria-hidden />
                    <span>Laporan</span>
                  </button>

                  <div className="relative shrink-0" data-program-menu-root>
                    <button
                      type="button"
                      onClick={() =>
                        setOpenMenuProgramId((prev) =>
                          prev === activeProgram.id ? null : activeProgram.id,
                        )
                      }
                      aria-label={`Menu opsi ${activeProgram.name}`}
                      aria-haspopup="menu"
                      aria-expanded={openMenuProgramId === activeProgram.id}
                      className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#151518] text-zinc-300 transition duration-150 hover:border-white/25 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <MoreVertical size={16} strokeWidth={1.75} aria-hidden />
                    </button>

                    {openMenuProgramId === activeProgram.id && (
                      <div
                        role="menu"
                        aria-label={`Opsi untuk ${activeProgram.name}`}
                        className="absolute right-0 top-full z-30 mt-1.5 w-44 divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#151518] shadow-xl"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuProgramId(null);
                            setProgramModalState({ open: true, initialProgram: activeProgram });
                          }}
                          className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.04] hover:text-white"
                        >
                          <Pencil size={14} strokeWidth={1.75} aria-hidden />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuProgramId(null);
                            void handleExportProgram(activeProgram);
                          }}
                          className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.04] hover:text-white"
                        >
                          <Download size={14} strokeWidth={1.75} aria-hidden />
                          <span>Ekspor JSON</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuProgramId(null);
                            handleDeleteCustomProgram(activeProgram);
                          }}
                          className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-left text-xs font-medium text-rose-300 transition hover:bg-rose-500/10"
                        >
                          <Trash2 size={14} strokeWidth={1.75} aria-hidden />
                          <span>Hapus</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-white/15 bg-[#0C0C0E] px-3.5 py-3 text-xs text-zinc-300">
                Belum ada program aktif. Susun jadwal baru di bawah atau impor berkas JSON.
              </div>
            )}

            {pendingTargetConflict && (
              <div
                role="alertdialog"
                aria-label="Konfirmasi target program baru"
                className="space-y-2.5 rounded-xl border border-amber-400/40 bg-amber-400/10 px-3.5 py-3 text-xs text-amber-100"
              >
                <p className="font-semibold">
                  Program "{pendingTargetConflict.program.name}" memiliki target berbeda (
                  {pendingTargetConflict.proposal.targetDistance} •{' '}
                  {formatDayMonthYear(pendingTargetConflict.proposal.raceIso)}). Gunakan target baru?
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleConfirmProfileTarget(true)}
                    className="min-h-[36px] rounded-lg bg-accent px-3 text-xs font-extrabold text-[#09090B] transition-transform duration-150 active:scale-[0.98]"
                  >
                    Pakai Target baru dari program
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmProfileTarget(false)}
                    className="min-h-[36px] rounded-lg border border-white/25 bg-[#18181D] px-3 text-xs font-bold text-zinc-100 transition-transform duration-150 active:scale-[0.98]"
                  >
                    Pertahankan Target lama
                  </button>
                </div>
              </div>
            )}

            {deleteDialogProg && (
              <div
                role="alertdialog"
                aria-label="Pilihan hapus program aktif"
                className="space-y-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-3 text-xs text-rose-100"
              >
                <p className="font-semibold">
                  Kelola checkpoint untuk "{deleteDialogProg.name}":
                </p>
                <div className="flex items-center gap-2.5 text-[11px] text-zinc-200">
                  <ToggleSwitch
                    checked={alsoClearTarget}
                    onChange={setAlsoClearTarget}
                    label="Ikut hapus tanggal target di profil saat menghapus program"
                  />
                  <span>Ikut hapus tanggal target di profil saat menghapus program</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleConfirmUnlinkProgram()}
                    className="min-h-[36px] rounded-lg border border-white/25 bg-[#18181D] px-3 text-xs font-bold text-zinc-100 transition-transform duration-150 active:scale-[0.98]"
                  >
                    Putuskan tautan
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmDeleteProgram()}
                    className="min-h-[36px] rounded-lg bg-rose-500 px-3 text-xs font-extrabold text-white transition-transform duration-150 active:scale-[0.98]"
                  >
                    Hapus program
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteDialogProg(null)}
                    className="min-h-[36px] rounded-lg px-2.5 text-xs font-semibold text-zinc-300"
                  >
                    Batal
                  </button>
                </div>
              </div>
            )}

            {programError && (
              <p role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {programError}
              </p>
            )}

            {/* Buat dari Preset Fleksibel (dilipat default jika sudah ada program aktif) */}
            {showBuilderPanel && (
              <FlexibleProgramBuilderPanel
                profile={profile}
                workouts={workouts}
                todayIso={todayIso}
                hasActiveProgram={Boolean(activeProgram)}
                onApplyProgram={handleApplyFlexibleProgram}
              />
            )}

            {/* Daftar Program Lainnya & Arsip (terlipat default agar panel ringkas di 390px) */}
            {otherPrograms.length > 0 && (
              <div className="border-t border-white/[0.08] pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuProgramId(null);
                    setOtherProgramsOpen((v) => !v);
                  }}
                  aria-expanded={otherProgramsOpen}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left text-xs font-semibold text-zinc-300 transition duration-150 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="tabular-nums">Program Lainnya ({otherPrograms.length})</span>
                  <ChevronDown
                    size={16}
                    strokeWidth={1.75}
                    className={`shrink-0 text-zinc-400 transition-transform duration-200 ${otherProgramsOpen ? 'rotate-180' : ''}`}
                    aria-hidden
                  />
                </button>

                {otherProgramsOpen && (
                  <div className="mt-1 space-y-3">
                    {activeOtherPrograms.length > 0 && (
                      <div className="divide-y divide-white/[0.08]">
                        {activeOtherPrograms.map((prog) => (
                          <div
                            key={prog.id}
                            className="flex items-center justify-between gap-2.5 py-3"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="break-words text-xs font-semibold leading-snug text-zinc-100">
                                {prog.name}
                                {prog.status === 'completed' ? ' · Selesai' : ''}
                              </div>
                              <div className="text-[11px] tabular-nums text-zinc-400">
                                {prog.totalWeeks} minggu · Mulai {prog.startDate}
                              </div>
                            </div>

                            <div className="relative flex shrink-0 items-center gap-1.5" data-program-menu-root>
                              <button
                                type="button"
                                onClick={() =>
                                  activateAndApplyProgram(
                                    prog,
                                    `Program "${prog.name}" diaktifkan kembali.`,
                                  )
                                }
                                className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl border border-accent/35 bg-accent/10 px-3 text-xs font-semibold text-accent transition duration-150 hover:bg-accent/20 active:scale-[0.98]"
                              >
                                Aktifkan
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setOpenMenuProgramId((prev) =>
                                    prev === prog.id ? null : prog.id,
                                  )
                                }
                                aria-label={`Menu opsi ${prog.name}`}
                                aria-haspopup="menu"
                                aria-expanded={openMenuProgramId === prog.id}
                                className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#0C0C0E] text-zinc-300 transition hover:border-white/25 hover:text-white"
                              >
                                <MoreVertical size={16} strokeWidth={1.75} aria-hidden />
                              </button>

                              {openMenuProgramId === prog.id && (
                                <div
                                  role="menu"
                                  aria-label={`Opsi untuk ${prog.name}`}
                                  className="absolute right-0 top-full z-30 mt-1.5 w-44 divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#151518] shadow-xl"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuProgramId(null);
                                      setProgramModalState({ open: true, initialProgram: prog });
                                    }}
                                    className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.04] hover:text-white"
                                  >
                                    <Pencil size={14} strokeWidth={1.75} aria-hidden />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuProgramId(null);
                                      void handleExportProgram(prog);
                                    }}
                                    className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.04] hover:text-white"
                                  >
                                    <Download size={14} strokeWidth={1.75} aria-hidden />
                                    <span>Ekspor JSON</span>
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuProgramId(null);
                                      handleDeleteCustomProgram(prog);
                                    }}
                                    className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-left text-xs font-medium text-rose-300 transition hover:bg-rose-500/10"
                                  >
                                    <Trash2 size={14} strokeWidth={1.75} aria-hidden />
                                    <span>Hapus</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {archivedPrograms.length > 0 && (
                      <div className="space-y-1 border-t border-white/[0.08] pt-3">
                        <div className="text-xs font-medium tabular-nums text-zinc-400">
                          Arsip ({archivedPrograms.length})
                        </div>
                        <div className="divide-y divide-white/[0.08]">
                          {archivedPrograms.map((prog) => (
                            <div
                              key={prog.id}
                              className="flex items-center justify-between gap-2.5 py-3"
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="break-words text-xs font-semibold leading-snug text-zinc-300">
                                  {prog.name}
                                </div>
                                <div className="text-[11px] tabular-nums text-zinc-400">
                                  {prog.totalWeeks} minggu · Mulai {prog.startDate}
                                </div>
                              </div>

                              <div className="relative flex shrink-0 items-center gap-1.5" data-program-menu-root>
                                <button
                                  type="button"
                                  onClick={() =>
                                    activateAndApplyProgram(
                                      prog,
                                      `Program "${prog.name}" diaktifkan kembali.`,
                                    )
                                  }
                                  className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl border border-white/15 bg-[#0C0C0E] px-3 text-xs font-semibold text-zinc-200 transition duration-150 hover:border-white/25 hover:text-white active:scale-[0.98]"
                                >
                                  Aktifkan
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenMenuProgramId((prev) =>
                                      prev === prog.id ? null : prog.id,
                                    )
                                  }
                                  aria-label={`Menu opsi ${prog.name}`}
                                  aria-haspopup="menu"
                                  aria-expanded={openMenuProgramId === prog.id}
                                  className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#0C0C0E] text-zinc-300 transition hover:border-white/25 hover:text-white"
                                >
                                  <MoreVertical size={16} strokeWidth={1.75} aria-hidden />
                                </button>

                                {openMenuProgramId === prog.id && (
                                  <div
                                    role="menu"
                                    aria-label={`Opsi untuk ${prog.name}`}
                                    className="absolute right-0 top-full z-30 mt-1.5 w-44 divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#151518] shadow-xl"
                                  >
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMenuProgramId(null);
                                        setProgramModalState({ open: true, initialProgram: prog });
                                      }}
                                      className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.04] hover:text-white"
                                    >
                                      <Pencil size={14} strokeWidth={1.75} aria-hidden />
                                      <span>Edit</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMenuProgramId(null);
                                        void handleExportProgram(prog);
                                      }}
                                      className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.04] hover:text-white"
                                    >
                                      <Download size={14} strokeWidth={1.75} aria-hidden />
                                      <span>Ekspor JSON</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMenuProgramId(null);
                                        handleDeleteCustomProgram(prog);
                                      }}
                                      className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-left text-xs font-medium text-rose-300 transition hover:bg-rose-500/10"
                                    >
                                      <Trash2 size={14} strokeWidth={1.75} aria-hidden />
                                      <span>Hapus</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {programNotice && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-2 rounded-2xl border border-accent/40 bg-[#121215]/95 px-3.5 py-2.5 text-xs font-medium text-accent shadow-xl backdrop-blur"
        >
          <span className="min-w-0 flex-1">{programNotice}</span>
          <button
            type="button"
            onClick={() => setProgramNotice(null)}
            aria-label="Tutup pemberitahuan"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/10 hover:text-white"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}

      {raceShiftUndo && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent/35 bg-accent/10 px-3.5 py-2.5 text-xs text-accent"
        >
          <span>
            Tanggal Target lomba ikut diperbarui ke{' '}
            <strong className="font-mono text-white">
              {formatDayMonthYear(raceShiftUndo.newIso)}
            </strong>
            .
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const snap = raceShiftUndo;
                setRaceShiftUndo(null);
                updateSchedule(snap.prevSchedule);
                const latest = (await db.userProfile.get('default')) ?? profile;
                await db.userProfile.put(
                  mergeProfileTarget(latest, {
                    targetDistance: latest.targetDistance,
                    customDistanceKm: latest.customDistanceKm,
                    targetRaceDate: snap.prevTargetRaceDate,
                    targetTimeSec: latest.targetTimeSec,
                    weeklyTargetKm: latest.weeklyTargetKm,
                  }),
                );
                onProfileChange();
              }}
              className="min-h-[44px] rounded-lg border border-accent/50 bg-[#09090B] px-3 text-xs font-bold text-accent transition-transform duration-150 active:scale-[0.98]"
            >
              Urungkan
            </button>
            <button
              type="button"
              onClick={() => setRaceShiftUndo(null)}
              className="min-h-[44px] rounded-lg px-3 text-xs text-zinc-300"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* Info / Sinkronisasi Penyesuaian Tidur Hari Ini */}
      {todayScheduledSession && (todaySleep === 'kurang' || todaySleep === 'pendek' || !isTodaySleepSynced) && (
        <section
          aria-label="Penyesuaian jadwal tidur hari ini"
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-[#151518] p-4 text-xs ${
            todaySleep === 'pendek'
              ? 'border-sky-400/35 text-sky-100'
              : 'border-amber-400/35 text-amber-100'
          }`}
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <Moon size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-sky-400" aria-hidden />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-sm font-bold text-white">
                  {todaySleep === 'pendek'
                    ? 'Mode Pemulihan Tidur Pendek Aktif'
                    : todaySleep === 'kurang'
                      ? 'Penyesuaian Tidur 5–6 Jam'
                      : 'Pemulihan Jadwal Hari Ini'}
                </h2>
                {isTodaySleepSynced && (
                  <span className="inline-flex items-center gap-1 font-sans text-[11px] font-semibold text-accent">
                    <Check size={12} strokeWidth={2.2} aria-hidden />
                    <span>Tersinkron</span>
                  </span>
                )}
              </div>
              <p className="leading-relaxed text-zinc-300">
                {todaySleep === 'pendek'
                  ? SLEEP_PENDEK_NOTE
                  : todaySleep === 'kurang'
                    ? SLEEP_MODERATE_NOTE
                    : 'Kembalikan sesi hari ini ke target rencana asli.'}
              </p>
            </div>
          </div>
          {!isTodaySleepSynced && (
            <button
              type="button"
              onClick={handleSyncSleepToday}
              className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-1.5 rounded-xl border border-accent/45 bg-accent/10 px-4 font-display text-xs font-bold text-accent transition duration-150 hover:bg-accent/20 active:scale-[0.98] sm:w-auto"
            >
              <RefreshCw size={14} strokeWidth={1.75} aria-hidden />
              <span>Terapkan ke Jadwal</span>
            </button>
          )}
        </section>
      )}

      {/* Peringatan Kesiapan Harian (EWMA ACWR > 1.35) */}
      {dailyReadiness.shouldDowngrade &&
        todayScheduledSession &&
        dailyReadiness.ewmaAcwr != null &&
        dailyReadiness.ewmaAcwr > 1.35 &&
        todaySleep !== 'pendek' && (
        <section
          role="alert"
          aria-label="Penyesuaian intensitas jadwal hari ini"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/35 bg-[#151518] p-4 text-xs"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-rose-400" aria-hidden />
            <div className="space-y-1">
              <h2 className="font-display text-sm font-bold text-white">
                {dailyReadiness.downgradeTitle}
              </h2>
              <p className="leading-relaxed text-zinc-300">{dailyReadiness.downgradeMessage}</p>
              <p className="text-[11px] text-rose-300/85">
                Pemicu: {dailyReadiness.downgradeReasons.join(' · ')}.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDowngradeToday}
            className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-1.5 rounded-xl border border-accent/45 bg-accent/10 px-4 font-display text-xs font-bold text-accent transition duration-150 hover:bg-accent/20 active:scale-[0.98] sm:w-auto"
          >
            <Sparkles size={14} strokeWidth={1.75} aria-hidden />
            <span>Turunkan ke Recovery Z1–Z2</span>
          </button>
        </section>
      )}

      {/* Banner Laporan Hasil Program (tampil saat lewat endDate atau sesi race tercatat) */}
      {activeProgram && programReport?.isCompleted && (
        <section
          aria-label="Laporan hasil program selesai"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/30 bg-[#151518] px-4 py-3 text-xs"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="break-words font-display text-sm font-bold text-white">
              {programReport.programName} selesai
            </div>
            <div className="tabular-nums text-zinc-300">
              {programReport.targetStatusLabel} · Adherence {programReport.adherence.adherencePct}% · {programReport.adherence.actualKm} km
            </div>
          </div>
          <button
            type="button"
            onClick={() => setReportModalOpen(true)}
            className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-accent px-4 text-xs font-bold text-[#0C0C0E] transition duration-150 hover:brightness-105 active:scale-[0.98] sm:w-auto"
          >
            <FileBarChart2 size={14} strokeWidth={1.75} aria-hidden />
            <span>Lihat Laporan Program</span>
          </button>
        </section>
      )}

      {/* Progress Bar Kepatuhan & Peta Minggu Rolling + Penasihat Sesi Terlewat */}
      <AdherenceProgressBar
        summary={adherenceSummary}
        programTitle={activeProgram?.name ?? st.programTitle?.trim()}
        selectedWeekStartIso={weekStartIso}
        onSelectWeek={handleSelectProgramWeek}
        advice={missedAdvice}
        onApplyAdvice={handleApplyAdvice}
      />

      {/* WeekStrip + Tombol Aksi + Kartu Sesi Minimalis */}
      <TrainingPlan
        profile={profile}
        workouts={workouts}
        defaultK5Sec={pred.base5K.estimatedSec ?? null}
        currentPaceSecPerKm={currentPace}
        startWeeklyKm={weeklyKm}
        easyPaceSecPerKm={easyPace}
        scheduleState={st}
        weekStartIso={weekStartIso}
        selectedDate={selectedDate}
        onShiftWeek={handleShiftWeek}
        onSelectDate={setSelectedDate}
        onScheduleChange={updateSchedule}
        onAddCustomSession={() => setBuilderState({ mode: 'create' })}
        onAddFreeRun={() => setFreeRunOpen(true)}
        onOpenSessionDetail={(session) => setDetailSession(session)}
        onEditSession={(session, baseIdsOnDate, remainingIfDeleted) =>
          setBuilderState({ mode: 'edit', session, baseIdsOnDate, remainingIfDeleted })
        }
      />

      {detailNextSession && (
        <ScheduleSessionModal
          open
          next={detailNextSession}
          profile={profile}
          workouts={workouts}
          onClose={() => setDetailSession(null)}
          onSaved={onProfileChange}
          onScheduleChanged={() => {
            setSt(loadScheduleState());
            onScheduleChanged?.();
          }}
        />
      )}

      {targetModalOpen && (
        <TargetRaceModal
          profile={profile}
          onClose={() => setTargetModalOpen(false)}
          onSaved={onProfileChange}
        />
      )}

      {programModalState.open && (
        <CustomProgramModal
          isOpen
          initialProgram={programModalState.initialProgram}
          defaultStartDate={defaultProgramStartDate}
          onClose={() => setProgramModalState({ open: false, initialProgram: null })}
          onSave={handleSaveCustomProgram}
        />
      )}

      {builderState && (
        <WorkoutBuilderModal
          isOpen
          initialDate={selectedDate ?? todayIso}
          initialData={
            builderState.mode === 'edit' && builderState.session
              ? {
                  date: builderState.session.date,
                  category: kindToCategory(builderState.session.kind),
                  title: builderState.session.name,
                  durationMin:
                    builderState.session.adjDurationMin ?? builderState.session.durationMin,
                  distanceKm: builderState.session.distanceKm,
                  hr: builderState.session.hr,
                  pace: builderState.session.pace,
                  structuredSteps: builderState.session.structuredSteps,
                  notes: builderState.session.note,
                }
              : undefined
          }
          maxHr={maxHr}
          restingHr={restingHr}
          onClose={() => setBuilderState(null)}
          onDelete={builderState.mode === 'edit' ? handleDeleteFromBuilder : undefined}
          onSave={handleSaveBuilder}
        />
      )}
      {reportModalOpen && activeProgram && programReport && (
        <ProgramReportModal
          open
          report={programReport}
          program={activeProgram}
          onClose={() => setReportModalOpen(false)}
          onApplyDraft={async (draft) => {
            await activateAndApplyProgram(
              draft,
              `Program baru "${draft.name}" diterapkan (${draft.totalWeeks} minggu).`,
              { isFreshImport: true },
            );
            setReportModalOpen(false);
            setProgramPanelOpen(false);
          }}
        />
      )}
      {freeRunOpen && (
        <Sheet
          title="Lari Bebas"
          titleId="lari-bebas-judul"
          onClose={() => setFreeRunOpen(false)}
        >
          <p className="mb-4 text-xs leading-relaxed text-zinc-400">
            Dicatat di luar program latihan. Tetap dihitung di total jarak, durasi, dan Statistik tanpa menyelesaikan sesi terjadwal.
          </p>
          <QuickLog
            profile={profile}
            mode="free_run"
            defaultDate={selectedDate && selectedDate <= todayIso ? selectedDate : todayIso}
            onSaved={onProfileChange}
            onDone={() => setFreeRunOpen(false)}
          />
        </Sheet>
      )}
    </div>
  );
}
