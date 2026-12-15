import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Download,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { UserProfile, Workout } from '../analytics/types';
import {
  calcDailyReadinessV2,
  calcWorkloadMetricsV2,
  loadDailySleepCondition,
} from '../analytics/engineV2';
import {
  currentVdot,
  distanceToKm,
  predictAll,
  predictForDistance,
  velocityFor,
  ZONE_FRACTION,
} from '../analytics/predictor';
import { resolveMaxHr, zoneRestingHr } from '../plans/hrZones';
import {
  applyCustomProgramToSchedule,
  deleteCustomProgram,
  duplicateProgramForEdit,
  exportCustomProgramJson,
  extractWarmupCooldownFromNotes,
  getActiveCustomProgramId,
  importCustomProgramJson,
  loadCustomPrograms,
  loadCustomProgramsLocal,
  saveCustomProgram,
  setActiveCustomProgramId,
  type CustomProgram,
} from '../plans/customProgramStore';
import {
  instantiatePreset8020,
  PRESET_8020_TIERS,
  type Preset8020Definition,
} from '../plans/preset8020Templates';
import { recommend8020PresetId } from '../plans/planSelector';
import {
  addCustomSession,
  addDays,
  dayNum,
  deleteSession,
  formatDayMonthYear,
  getMondayIso,
  isoFromRaceTs,
  isValidIso,
  remaining,
  upsertEditedSession,
} from '../plans/schedule';
import type { PlanSession, ScheduleState } from '../plans/schedule';
import {
  analyzeMissedSchedules,
  calcScheduleAdherence,
  resolveScheduleItems,
  syncMissedSchedules,
  type MissedScheduleAdvice,
} from '../plans/scheduleAdherence';
import {
  applyMissedRecoveryActionState,
  applySleepAdjustmentToTodayState,
  downgradeTodaySessionToEasyState,
  loadScheduleState,
  saveScheduleState,
  syncMissedScheduleInStore,
} from '../plans/scheduleStore';
import {
  isSleepAdjustmentSynced,
  SLEEP_MODERATE_NOTE,
  SLEEP_PENDEK_NOTE,
} from '../plans/sleepScheduleAdaptation';
import {
  categoryToKind,
  kindToCategory,
  type SessionCategory,
  type WorkoutBlock,
} from '../plans/workoutTypes';
import { DAY_MS } from '../analytics/workload';
import { todayStr } from './format';
import { buildNextSessionView } from './nextSession';
import AdherenceProgressBar from './AdherenceProgressBar';
import CustomProgramModal from './CustomProgramModal';
import ScheduleSessionModal from './ScheduleSessionModal';
import TargetRaceModal from './TargetRaceModal';
import TrainingPlan from './TrainingPlan';
import WorkoutBuilderModal from './WorkoutBuilderModal';

function fmtPaceRangeMmSs(range: readonly [number, number]): string {
  const fmt = (s: number) => {
    const m = Math.floor(s / 60);
    const r = Math.round(s % 60);
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  };
  return `${fmt(range[0])}–${fmt(range[1])}/km`;
}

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
  const now = Date.now();
  const todayIso = todayStr();
  const defaultProgramStartDate = getMondayIso(todayIso);

  const [targetModalOpen, setTargetModalOpen] = useState(false);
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
  const [programModalState, setProgramModalState] = useState<{
    open: boolean;
    initialProgram: CustomProgram | null;
  }>({ open: false, initialProgram: null });
  const [programNotice, setProgramNotice] = useState<string | null>(null);
  const [programError, setProgramError] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const refreshCustomPrograms = async () => {
    const list = await loadCustomPrograms();
    setCustomPrograms(list);
    setActiveProgramIdState(getActiveCustomProgramId());
  };

  useEffect(() => {
    refreshCustomPrograms();
  }, []);

  useEffect(() => {
    const synced = syncMissedScheduleInStore(profile, workouts, todayIso, Date.now());
    setSt(synced.state);
  }, [profile, workouts, todayIso, scheduleVersion]);

  const updateSchedule = (next: ScheduleState) => {
    saveScheduleState(next);
    setSt(next);
    onScheduleChanged?.();
  };

  const profileRaceIso = profile.targetRaceDate > 0 ? isoFromRaceTs(profile.targetRaceDate) : '';
  const validRaceIso = profileRaceIso && isValidIso(profileRaceIso) ? profileRaceIso : null;
  const rem = validRaceIso ? remaining(validRaceIso, todayIso) : null;
  const daysLeft = rem ? rem.daysRemaining : null;

  const preds = predictAll(workouts, now);
  const pred = predictForDistance(workouts, now, profile.targetDistance, profile.customDistanceKm);
  const currentPace = pred
    ? pred.finalSec / distanceToKm(profile.targetDistance, profile.customDistanceKm)
    : null;
  const last28 = workouts.filter((w) => w.workoutType !== 'walk' && w.date <= now && now - w.date <= 28 * DAY_MS);
  const weeklyKm = last28.reduce((s, w) => s + w.distanceKm, 0) / 4;
  const vd = currentVdot(workouts, now);
  const easyPace = vd != null ? 60000 / velocityFor(vd, ZONE_FRACTION.easy) : 360;
  const maxHr = resolveMaxHr(profile, workouts) ?? 195;
  const restingHr = zoneRestingHr(profile);

  const recommendedPresetId = recommend8020PresetId(workouts, now);
  const activeProgram =
    customPrograms.find((p) => p.id === activeProgramId) ??
    customPrograms.find((p) => p.status === 'active') ??
    null;

  const resolvedItems = useMemo(
    () =>
      syncMissedSchedules(
        resolveScheduleItems(profile, workouts, st, todayIso, now),
        todayIso,
        workouts,
        st.done,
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
    () => calcWorkloadMetricsV2(workouts, profile, now),
    [workouts, profile], // eslint-disable-line react-hooks/exhaustive-deps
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

  const todaySleep = loadDailySleepCondition(todayIso);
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

  const isTodaySleepSynced = useMemo(
    () => isSleepAdjustmentSynced(st, todayIso, todaySleep, todayScheduledSession),
    [st, todayIso, todaySleep, todayScheduledSession],
  );

  const handleSyncSleepToday = () => {
    if (!todaySleep) return;
    const res = applySleepAdjustmentToTodayState(
      st,
      todayIso,
      todaySleep,
      todayScheduledSession,
      profile,
      workouts,
    );
    if (res.changed) {
      setSt(res.state);
      onScheduleChanged?.();
    }
    setProgramNotice(
      todaySleep === 'cukup'
        ? 'Target sesi hari ini dipulihkan ke 100% rencana asli.'
        : todaySleep === 'kurang'
          ? 'Penyesuaian tidur 5–6 jam (-20% volume, HR -5 bpm) diterapkan pada jadwal hari ini.'
          : 'Sesi hari ini dialihkan ke Pemulihan Ringan Z1 (maks 20 mnt · 125–138 bpm).',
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

  const activateAndApplyProgram = async (prog: CustomProgram, notice: string) => {
    setProgramError(null);
    const saved = await saveCustomProgram({ ...prog, status: 'active' });
    setActiveCustomProgramId(saved.id);
    setActiveProgramIdState(saved.id);
    const nextSchedule = applyCustomProgramToSchedule(st, saved, maxHr, restingHr);
    updateSchedule(nextSchedule);
    setWeekStartIso(getMondayIso(saved.startDate));
    setSelectedDate(null);
    await refreshCustomPrograms();
    setProgramNotice(notice);
  };

  const handleApplyPreset = async (preset: Preset8020Definition) => {
    const prog = instantiatePreset8020(preset, defaultProgramStartDate);
    await activateAndApplyProgram(
      prog,
      `Preset "${preset.shortLabel}" (${preset.totalWeeks} minggu · Senin & Kamis libur) aktif di jadwal.`,
    );
  };

  const handleDuplicatePreset = (preset: Preset8020Definition) => {
    const base = instantiatePreset8020(preset, defaultProgramStartDate);
    const clone = duplicateProgramForEdit(base, `${preset.shortLabel} (Kustom)`);
    setProgramError(null);
    setProgramModalState({ open: true, initialProgram: clone });
  };

  const handleSaveCustomProgram = async (program: CustomProgram) => {
    await activateAndApplyProgram(
      program,
      `Program "${program.name}" disimpan dan diterapkan ke kalender latihan.`,
    );
    setProgramModalState({ open: false, initialProgram: null });
    setProgramPanelOpen(false);
  };

  const handleDeleteCustomProgram = async (prog: CustomProgram) => {
    await deleteCustomProgram(prog.id);
    await refreshCustomPrograms();
    setProgramNotice(`Program "${prog.name}" dihapus dari daftar tersimpan.`);
  };

  const handleExportProgram = (prog: CustomProgram) => {
    const json = exportCustomProgramJson(prog);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${prog.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'program-laju'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setProgramNotice(`Program "${prog.name}" diekspor ke JSON.`);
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
      );
    } catch (err) {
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
  }) => {
    const kind = categoryToKind(payload.category);
    if (builderState?.mode === 'edit' && builderState.session) {
      const editedSession = builderState.session;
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
          },
          builderState.baseIdsOnDate ?? [],
        ),
      );

      if (activeProgram) {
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
      <section aria-label="Ringkasan Program dan Target Lomba" className="sport-card overflow-hidden">
        <div className="flex items-center justify-between gap-2.5 px-3.5 py-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="truncate font-display text-sm font-extrabold tracking-tight text-white sm:text-base">
              {programSummaryTitle}
            </h1>
            <span className="inline-flex shrink-0 items-center rounded-lg border border-[#BEF264]/30 bg-[#BEF264]/10 px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-[#BEF264]">
              {targetBadgeLabel}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setProgramPanelOpen((v) => !v)}
              aria-expanded={programPanelOpen}
              className="inline-flex min-h-[38px] items-center gap-1 whitespace-nowrap rounded-xl border border-white/10 bg-[#18181D] px-2.5 text-xs font-bold text-zinc-200 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <span>Atur Program</span>
              <ChevronDown
                size={14}
                className={`transition-transform ${programPanelOpen ? 'rotate-180' : ''}`}
                aria-hidden
              />
            </button>

            <button
              type="button"
              onClick={() => setTargetModalOpen(true)}
              aria-label="Edit Target"
              title="Edit Target"
              className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#18181D] text-[#BEF264] transition hover:border-[#BEF264]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <Pencil size={14} aria-hidden />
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
              <div className="min-w-0">
                <h2 className="font-display text-sm font-extrabold text-white">
                  Program &amp; Preset 80:20
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {activeProgram
                    ? `Aktif: ${activeProgram.name} · Level ${activeProgram.generationLevel} · ${activeProgram.totalWeeks} minggu`
                    : 'Pilih salah satu preset 6 minggu atau susun program kustom sendiri.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setProgramError(null);
                    setProgramModalState({ open: true, initialProgram: null });
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#A3E635] px-3.5 text-xs font-extrabold text-[#09090B] transition hover:bg-[#BEF264] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                >
                  <Plus size={14} strokeWidth={2.5} aria-hidden />
                  <span>Buat Program Sendiri</span>
                </button>

                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-[#18181D] px-3 text-xs font-bold text-zinc-200 transition hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                >
                  <Upload size={14} aria-hidden />
                  <span>Impor JSON</span>
                </button>
              </div>
            </div>

            {activeProgram && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#BEF264]/25 bg-[#BEF264]/[0.06] px-3.5 py-2.5 text-xs">
                <span className="font-semibold text-zinc-200">
                  {activeProgram.name} · Mulai{' '}
                  <span className="font-mono tabular-nums text-white">{activeProgram.startDate}</span>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setProgramModalState({ open: true, initialProgram: activeProgram })}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-white/15 bg-[#18181D] px-2.5 text-xs font-bold text-zinc-200 hover:border-white/30"
                  >
                    <Pencil size={12} aria-hidden />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportProgram(activeProgram)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-white/15 bg-[#18181D] px-2.5 text-xs font-bold text-zinc-200 hover:border-white/30"
                  >
                    <Download size={12} aria-hidden />
                    <span>Ekspor JSON</span>
                  </button>
                </div>
              </div>
            )}

            {programNotice && (
              <p className="rounded-xl border border-[#BEF264]/30 bg-[#BEF264]/10 px-3 py-2 text-xs text-[#BEF264]">
                {programNotice}
              </p>
            )}
            {programError && (
              <p role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {programError}
              </p>
            )}

            {/* 3 Preset Bawaan 80:20 */}
            <div>
              <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
                3 Preset Bawaan 80:20 (6 Minggu · Senin &amp; Kamis Libur · M4 Deload)
              </h3>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                {PRESET_8020_TIERS.map((preset) => {
                  const isRecommended = preset.id === recommendedPresetId;
                  const isCurrentPreset = activeProgram?.sourceTemplateId === preset.id;
                  return (
                    <article
                      key={preset.id}
                      className={`flex flex-col justify-between rounded-2xl border p-3.5 transition ${
                        isCurrentPreset
                          ? 'border-[#BEF264]/50 bg-[#BEF264]/[0.06]'
                          : 'border-white/10 bg-[#18181D]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="font-display text-sm font-extrabold text-white">
                            {preset.shortLabel}
                          </h4>
                          {isRecommended && (
                            <span className="text-[11px] font-bold text-[#BEF264]">
                              Direkomendasikan
                            </span>
                          )}
                        </div>

                        <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                          {preset.tagline}
                        </p>

                        <p className="mt-2 font-mono text-[11px] tabular-nums text-zinc-400">
                          {preset.volumeRangeKm[0]}–{preset.volumeRangeKm[1]} km/mgg · 80%{' '}
                          {preset.hrZoneLow[0]}–{preset.hrZoneLow[1]} bpm (
                          {fmtPaceRangeMmSs(preset.paceRangeLowSecPerKm)}) · 20%{' '}
                          {preset.hrZoneHigh[0]}–{preset.hrZoneHigh[1]} bpm
                          {preset.longRunRangeKm
                            ? ` · LR ${preset.longRunRangeKm[0]}–${preset.longRunRangeKm[1]} km`
                            : ''}
                        </p>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleApplyPreset(preset)}
                          className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#BEF264] px-3 text-xs font-extrabold text-[#09090B] transition hover:bg-[#d4fc82]"
                        >
                          <Check size={14} strokeWidth={2.5} aria-hidden />
                          <span>Terapkan</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicatePreset(preset)}
                          className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-[#121215] px-3 text-xs font-bold text-zinc-200 transition hover:border-white/30"
                        >
                          <Copy size={13} aria-hidden />
                          <span>Duplikat &amp; Edit Preset</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>

            {/* Daftar Program Kustom Tersimpan */}
            {customPrograms.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Program Tersimpan ({customPrograms.length})
                </h3>
                <div className="space-y-2">
                  {customPrograms.map((prog) => {
                    const isActive = activeProgram?.id === prog.id;
                    return (
                      <div
                        key={prog.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#18181D] px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-white">
                            {prog.name}
                            {isActive ? ' · Aktif' : prog.status === 'completed' ? ' · Selesai' : ''}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
                            {prog.totalWeeks} mgg · Lv.{prog.generationLevel} · Mulai {prog.startDate}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() =>
                                activateAndApplyProgram(
                                  prog,
                                  `Program "${prog.name}" diaktifkan kembali.`,
                                )
                              }
                              className="min-h-[36px] rounded-lg border border-[#BEF264]/40 bg-[#BEF264]/10 px-2.5 text-xs font-bold text-[#BEF264]"
                            >
                              Aktifkan
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setProgramModalState({ open: true, initialProgram: prog })
                            }
                            aria-label={`Edit ${prog.name}`}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-white/10 bg-[#121215] px-2.5 text-xs font-semibold text-zinc-300 hover:text-white"
                          >
                            <Pencil size={12} aria-hidden />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportProgram(prog)}
                            aria-label={`Ekspor JSON ${prog.name}`}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-white/10 bg-[#121215] px-2.5 text-xs font-semibold text-zinc-300 hover:text-white"
                          >
                            <Download size={12} aria-hidden />
                            <span>Ekspor</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCustomProgram(prog)}
                            aria-label={`Hapus ${prog.name}`}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                          >
                            <Trash2 size={12} aria-hidden />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Info / Sinkronisasi Penyesuaian Tidur Hari Ini */}
      {todayScheduledSession && (todaySleep === 'kurang' || todaySleep === 'pendek' || !isTodaySleepSynced) && (
        <section
          aria-label="Penyesuaian jadwal tidur hari ini"
          className={`flex flex-wrap items-center justify-between gap-3 rounded-3xl border p-4 text-xs ${
            todaySleep === 'pendek'
              ? 'border-sky-400/35 bg-sky-500/[0.08] text-sky-100'
              : 'border-amber-400/35 bg-amber-400/[0.08] text-amber-100'
          }`}
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <Moon size={17} className="mt-0.5 shrink-0 text-sky-400" aria-hidden />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-sm font-extrabold text-white">
                  {todaySleep === 'pendek'
                    ? 'Mode Pemulihan Z1 Aktif'
                    : todaySleep === 'kurang'
                      ? 'Penyesuaian Tidur 5–6 Jam (-20%)'
                      : 'Pemulihan Jadwal Hari Ini'}
                </h2>
                {isTodaySleepSynced && (
                  <span className="font-mono text-[11px] font-bold text-[#BEF264]">
                    ✓ Tersinkron
                  </span>
                )}
              </div>
              <p className="leading-relaxed text-zinc-200">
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
              className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-[#BEF264] px-4 font-display text-xs font-extrabold text-[#111312] transition hover:bg-[#d4f98a] sm:w-auto"
            >
              <RefreshCw size={14} aria-hidden />
              <span>Terapkan ke Jadwal Hari Ini</span>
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
          className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-rose-500/40 bg-rose-950/35 p-4 text-xs"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle size={17} className="mt-0.5 shrink-0 text-rose-400" aria-hidden />
            <div className="space-y-1">
              <h2 className="font-display text-sm font-extrabold text-white">
                {dailyReadiness.downgradeTitle}
              </h2>
              <p className="leading-relaxed text-rose-100">{dailyReadiness.downgradeMessage}</p>
              <p className="text-[11px] text-rose-200/80">
                Pemicu: {dailyReadiness.downgradeReasons.join(' · ')}.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDowngradeToday}
            className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-[#BEF264] px-4 font-display text-xs font-extrabold text-[#111312] transition hover:bg-[#d4f98a] sm:w-auto"
          >
            <Sparkles size={14} aria-hidden />
            <span>Turunkan ke Recovery Z1–Z2</span>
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
        defaultK5Sec={preds['5K']?.finalSec ?? null}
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
    </div>
  );
}
