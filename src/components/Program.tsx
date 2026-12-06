import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { UserProfile, Workout } from '../analytics/types';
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
  deleteSession,
  formatDayMonthYear,
  getMondayIso,
  isoFromRaceTs,
  isValidIso,
  remaining,
  upsertEditedSession,
} from '../plans/schedule';
import type { PlanSession, ScheduleState } from '../plans/schedule';
import { loadScheduleState, saveScheduleState } from '../plans/scheduleStore';
import {
  categoryToKind,
  kindToCategory,
  type SessionCategory,
  type WorkoutBlock,
} from '../plans/workoutTypes';
import { DAY_MS } from '../analytics/workload';
import { todayStr } from './format';
import CustomProgramModal from './CustomProgramModal';
import ProgramEvaluationCard from './ProgramEvaluationCard';
import RaceDayCard from './RaceDayCard';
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
  onProfileChange,
}: {
  profile: UserProfile;
  workouts: Workout[];
  onProfileChange: () => void;
}) {
  const now = Date.now();
  const todayIso = todayStr();
  const defaultProgramStartDate = getMondayIso(todayIso);

  const [targetModalOpen, setTargetModalOpen] = useState(false);
  const [st, setSt] = useState<ScheduleState>(loadScheduleState);
  const [scheduleVersion, setScheduleVersion] = useState(0);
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
  const [presetsExpanded, setPresetsExpanded] = useState(() => !getActiveCustomProgramId());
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

  const updateSchedule = (next: ScheduleState) => {
    saveScheduleState(next);
    setSt(next);
    setScheduleVersion((v) => v + 1);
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
  const last28 = workouts.filter((w) => w.date <= now && now - w.date <= 28 * DAY_MS);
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

  const handleShiftWeek = (delta: -1 | 1) => {
    setWeekStartIso((prev) => addDays(prev, delta * 7));
    setSelectedDate(null);
  };

  const activateAndApplyProgram = async (prog: CustomProgram, notice: string) => {
    setProgramError(null);
    const saved = await saveCustomProgram({ ...prog, status: 'active' });
    setActiveCustomProgramId(saved.id);
    setActiveProgramIdState(saved.id);
    const nextSchedule = applyCustomProgramToSchedule(st, saved, maxHr);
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
    setPresetsExpanded(false);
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
      const imported = importCustomProgramJson(text);
      await activateAndApplyProgram(
        imported,
        `Program "${imported.name}" berhasil diimpor dan diaktifkan.`,
      );
    } catch (err) {
      setProgramError(err instanceof Error ? err.message : 'Gagal mengimpor file JSON program.');
    }
  };

  const handleSaveBuilder = (payload: {
    date: string;
    category: SessionCategory;
    title: string;
    durationMin: number;
    distanceKm: number;
    hrRange: [number, number];
    paceRange: [number, number] | null;
    steps: string[];
    structuredSteps: WorkoutBlock[];
  }) => {
    const kind = categoryToKind(payload.category);
    if (builderState?.mode === 'edit' && builderState.session) {
      updateSchedule(
        upsertEditedSession(
          st,
          builderState.session,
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
          },
          builderState.baseIdsOnDate ?? [],
        ),
      );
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
    saveScheduleState(nextState);
    setSt(nextState);
    setScheduleVersion((v) => v + 1);
    setBuilderState(null);
  };

  const distanceTitle =
    profile.targetDistance === '21.1K'
      ? 'HM'
      : profile.targetDistance === '42.2K'
        ? 'FM'
        : profile.targetDistance;

  const countdownLabel =
    daysLeft == null
      ? ''
      : daysLeft === 0
        ? ' (H-0)'
        : daysLeft < 0
          ? ' (Lewat)'
          : ` (H-${daysLeft})`;

  return (
    <div className="space-y-4">
      {/* Header 1 baris: Target Lomba + tombol Edit */}
      <header
        aria-label="Target Lomba"
        className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#121215] px-4 py-2.5"
      >
        <h1 className="min-w-0 truncate font-display text-sm font-extrabold tracking-tight text-white sm:text-base">
          Target: {distanceTitle} · {validRaceIso ? formatDayMonthYear(validRaceIso) : 'Atur Tanggal'}
          {countdownLabel && <span className="font-mono text-[#BEF264]">{countdownLabel}</span>}
        </h1>

        <button
          type="button"
          onClick={() => setTargetModalOpen(true)}
          className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/10 bg-[#18181D] px-3 text-xs font-bold text-[#BEF264] transition hover:border-[#BEF264]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
        >
          <Pencil size={12} aria-hidden />
          <span>Edit</span>
        </button>
      </header>

      {/* Hub Custom Program Builder & 3-Tier Preset 80:20 */}
      <section aria-label="Program dan Preset 80:20" className="sport-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-extrabold text-white sm:text-base">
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
              className="inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#BEF264] px-3.5 text-xs font-extrabold text-[#09090B] transition hover:bg-[#d4fc82] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <Plus size={14} strokeWidth={2.5} aria-hidden />
              <span>+ Buat Program Sendiri</span>
            </button>

            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              className="sr-only"
              aria-label="Impor berkas JSON program kustom"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-[#18181D] px-3 text-xs font-bold text-zinc-200 transition hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <Upload size={14} aria-hidden />
              <span>Impor JSON</span>
            </button>

            <button
              type="button"
              onClick={() => setPresetsExpanded((v) => !v)}
              aria-expanded={presetsExpanded}
              className="inline-flex min-h-[42px] items-center gap-1 whitespace-nowrap rounded-xl border border-white/10 bg-[#18181D] px-3 text-xs font-bold text-zinc-300 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <span>{presetsExpanded ? 'Tutup Preset' : 'Preset & Tersimpan'}</span>
              <ChevronDown
                size={14}
                className={`transition-transform ${presetsExpanded ? 'rotate-180' : ''}`}
                aria-hidden
              />
            </button>
          </div>
        </div>

        {activeProgram && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#BEF264]/25 bg-[#BEF264]/[0.06] px-3.5 py-2.5 text-xs">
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
          <p className="mt-2.5 rounded-xl border border-[#BEF264]/30 bg-[#BEF264]/10 px-3 py-2 text-xs text-[#BEF264]">
            {programNotice}
          </p>
        )}
        {programError && (
          <p role="alert" className="mt-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {programError}
          </p>
        )}

        {presetsExpanded && (
          <div className="mt-4 space-y-4 border-t border-white/[0.08] pt-4">
            {/* 3 Preset Bawaan 80:20 */}
            <div>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  3 Preset Bawaan 80:20 (6 Minggu · Senin &amp; Kamis Libur · M4 Deload)
                </h3>
              </div>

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
        onEditSession={(session, baseIdsOnDate, remainingIfDeleted) =>
          setBuilderState({ mode: 'edit', session, baseIdsOnDate, remainingIfDeleted })
        }
      />

      {/* Evaluasi Progres & Auto-Progression Siklus */}
      <ProgramEvaluationCard
        profile={profile}
        workouts={workouts}
        activeProgram={activeProgram}
        scheduleVersion={scheduleVersion}
        onProgramApplied={() => {
          const next = loadScheduleState();
          setSt(next);
          setScheduleVersion((v) => v + 1);
          refreshCustomPrograms();
        }}
      />

      {/* Analisa D-Day Lomba (Inline Terpadu) */}
      <details className="group sport-card overflow-hidden">
        <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-bold text-white">
          <span>Analisa Kesiapan &amp; Strategi Lomba</span>
          <ChevronDown
            className="h-4 w-4 text-zinc-400 transition-transform group-open:rotate-180"
            aria-hidden
          />
        </summary>
        <div className="border-t border-white/[0.08] p-3 sm:p-4">
          <RaceDayCard
            profile={profile}
            workouts={workouts}
            simDistance={profile.targetDistance}
            simDateIso={profileRaceIso}
            hideTargetControls
          />
        </div>
      </details>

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
