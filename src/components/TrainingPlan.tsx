import { useState } from 'react';
import {
  Check,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type { UserProfile, Workout } from '../analytics/types';
import { stripMarkdown } from '../analytics/raceDayAnalyzer';
import { defaultWeeklyKmFor, distanceToKm } from '../analytics/predictor';
import { weekPace } from '../plans/adaptiveEngine';
import { formatHrWithZone, resolveMaxHr, ZONE_LABEL, zoneRestingHr } from '../plans/hrZones';
import { fmtKm, fmtPace, fmtRangeKm, nearestRow, paceSecPerKm } from '../plans/pace';
import {
  addDays,
  applyScheduleState,
  autoCompleted,
  buildPlan,
  completedIds,
  dayNum,
  deleteSessionsOnDate,
  flattenPlan,
  formatDateId,
  isoFromLocal,
  isoFromRaceTs,
  resetSchedule,
  toggleDone,
} from '../plans/schedule';
import type { IsoDate, PlanSession, ScheduleState } from '../plans/schedule';
import { formatDuration, kindToCategory } from '../plans/workoutTypes';
import { loadK5 } from '../plans/k5Store';
import {
  getLastScheduleSaveError,
  revertSingleSessionSleepAdaptationState,
  saveScheduleState,
} from '../plans/scheduleStore';
import { parseDuration } from '../parsers/manual';
import { fmtHms, todayStr } from './format';
import WeekStrip from './WeekStrip';
import { KIND_LABEL } from './sessionMeta';
import SessionNotesCard from './SessionNotesCard';

const CATEGORY_BADGE_LABEL: Record<PlanSession['kind'], string> = {
  recovery: 'Easy 80%',
  long: 'Long Run',
  speed: 'Quality 20%',
  race: 'Lomba',
  rest: 'Istirahat',
};

const CATEGORY_BADGE_STYLE: Record<PlanSession['kind'], string> = {
  recovery: 'border-[#A3E635]/35 bg-[#A3E635]/10 text-[#A3E635]',
  long: 'border-sky-400/35 bg-sky-400/10 text-sky-300',
  speed: 'border-rose-400/35 bg-rose-500/10 text-rose-300',
  race: 'border-amber-400/35 bg-amber-400/10 text-amber-300',
  rest: 'border-white/15 bg-white/[0.06] text-zinc-300',
};

interface Props {
  profile: UserProfile;
  workouts: Workout[];
  defaultK5Sec: number | null;
  currentPaceSecPerKm: number | null;
  startWeeklyKm: number;
  easyPaceSecPerKm: number;
  scheduleState: ScheduleState;
  weekStartIso: IsoDate;
  selectedDate: IsoDate | null;
  onShiftWeek: (delta: -1 | 1) => void;
  onSelectDate: (iso: IsoDate | null) => void;
  onScheduleChange: (next: ScheduleState) => void;
  onAddCustomSession: () => void;
  onOpenSessionDetail: (session: PlanSession) => void;
  onEditSession: (
    session: PlanSession,
    baseIdsOnDate: string[],
    remainingIfDeleted: number,
  ) => void;
}

export default function TrainingPlan({
  profile,
  workouts,
  defaultK5Sec,
  currentPaceSecPerKm,
  startWeeklyKm,
  easyPaceSecPerKm,
  scheduleState: st,
  weekStartIso,
  selectedDate,
  onShiftWeek,
  onSelectDate,
  onScheduleChange: update,
  onAddCustomSession,
  onOpenSessionDetail,
  onEditSession,
}: Props) {
  const todayIso = todayStr();
  const [saveError, setSaveError] = useState<string | null>(null);

  const k5 = parseDuration(loadK5() ?? (defaultK5Sec != null ? fmtHms(defaultK5Sec) : ''));
  const row = k5 != null ? nearestRow(k5) : null;

  const raceIso = profile.targetRaceDate ? isoFromRaceTs(profile.targetRaceDate) : null;
  const targetPace =
    profile.targetTimeSec / distanceToKm(profile.targetDistance, profile.customDistanceKm);
  const maxHr = resolveMaxHr(profile, workouts);
  const maxWeeklyKm =
    profile.weeklyTargetKm ?? defaultWeeklyKmFor(profile.targetDistance, profile.customDistanceKm);
  const easyPace = paceSecPerKm('rec', row) ?? easyPaceSecPerKm;
  const workoutDays = new Set(
    workouts.filter((w) => w.workoutType !== 'walk').map((w) => isoFromLocal(w.date)),
  );

  const deletedSet = new Set(st.deletedIds ?? []);
  const useStandalone = !raceIso || st.customOnly === true;
  const standaloneSessions: PlanSession[] = useStandalone
    ? [...(st.customSessions ?? [])]
        .filter((item) => !deletedSet.has(item.id))
        .map((item) => ({
          ...item,
          ...(st.sessionMeta?.[item.id] ?? {}),
          date: st.overrides[item.id] ?? item.date,
        }))
        .sort((a, b) => dayNum(a.date) - dayNum(b.date))
    : [];

  const basePlan =
    !useStandalone && raceIso
      ? buildPlan({
          raceIso,
          todayIso,
          days: st.days,
          raceName: `${profile.targetDistance} · Hari Lomba`,
          startWeeklyKm,
          maxWeeklyKm,
          easyPaceSecPerKm: easyPace,
          curriculum: 'custom',
          maxHr,
        })
      : null;

  const plan = basePlan && raceIso ? applyScheduleState(basePlan, st, raceIso) : null;
  const flat = plan ? flattenPlan(plan) : standaloneSessions;
  const done = completedIds(flat, workoutDays, st, todayIso);
  const totalWeeks = plan ? plan.totalWeeks : 1;

  const weekEndIso = addDays(weekStartIso, 6);
  const weekDots = flat
    .filter((s) => s.kind !== 'rest')
    .map((s) => ({
      id: s.id,
      date: s.date,
      category: kindToCategory(s.kind),
    }));

  const weekRawSessions = flat.filter(
    (s) => dayNum(s.date) >= dayNum(weekStartIso) && dayNum(s.date) <= dayNum(weekEndIso),
  );
  const visibleRawSessions = selectedDate
    ? weekRawSessions.filter((s) => s.date === selectedDate)
    : weekRawSessions;

  const goalPaceFor = (s: PlanSession): number | null =>
    s.kind === 'race'
      ? targetPace
      : currentPaceSecPerKm == null
        ? null
        : weekPace(currentPaceSecPerKm, targetPace, s.weekNo, totalWeeks);

  const loadOf = (s: PlanSession): { min: number | null; km: number | null } => {
    const rawMin = s.adjDurationMin ?? s.durationMin;
    if (s.kind === 'speed' || s.kind === 'race') return { min: rawMin, km: s.distanceKm ?? null };
    const min =
      rawMin ?? (s.distanceKm != null ? Math.round((s.distanceKm * easyPace) / 60) : null);
    if (min == null) return { min: null, km: s.distanceKm ?? null };
    const km =
      s.distanceKm != null && s.durationMin
        ? (s.distanceKm * min) / s.durationMin
        : s.distanceKm ?? (min * 60) / easyPace;
    return { min, km };
  };

  const baseSessionsOnDate = (dateIso: IsoDate): string[] => {
    if (!basePlan || !raceIso) return [];
    const baseOnly = applyScheduleState(
      basePlan,
      {
        days: st.days,
        shift: st.shift,
        overrides: st.overrides,
        done: {},
      },
      raceIso,
    );
    return flattenPlan(baseOnly)
      .filter((b) => b.date === dateIso)
      .map((b) => b.id);
  };

  const handleDeleteDay = (dateIso: IsoDate) => {
    const baseIdsOnDate = baseSessionsOnDate(dateIso);
    const remainingCount = flat.filter((item) => item.date !== dateIso).length;
    const nextState = deleteSessionsOnDate(st, dateIso, baseIdsOnDate, remainingCount === 0);
    if (!saveScheduleState(nextState)) {
      setSaveError(getLastScheduleSaveError() ?? 'Gagal menyimpan perubahan jadwal.');
      return;
    }
    setSaveError(null);
    update(nextState);
  };

  const handleResetToDefault = () => {
    const nextState: ScheduleState = { ...resetSchedule(st), initialized: true };
    if (!saveScheduleState(nextState)) {
      setSaveError(getLastScheduleSaveError() ?? 'Gagal menyimpan perubahan jadwal.');
      return;
    }
    setSaveError(null);
    update(nextState);
  };

  return (
    <div className="space-y-3 pb-10">
      {saveError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-semibold text-rose-200"
        >
          {saveError}
        </div>
      )}
      {/* Kalender Mingguan Horizontal (Sen–Min) */}
      <WeekStrip
        weekStartIso={weekStartIso}
        weekEndIso={
          raceIso && dayNum(raceIso) >= dayNum(weekStartIso) && dayNum(raceIso) < dayNum(weekEndIso)
            ? raceIso
            : undefined
        }
        todayIso={todayIso}
        selectedDate={selectedDate}
        sessions={weekDots}
        onSelectDate={onSelectDate}
        onShiftWeek={onShiftWeek}
      />

      {/* Kosongkan Hari (hanya muncul bila tanggal terpilih memiliki sesi) */}
      {selectedDate && visibleRawSessions.length > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#121215] px-3.5 py-2 text-xs">
          <span className="font-semibold text-zinc-300">
            {formatDateId(selectedDate)} · {visibleRawSessions.length} sesi
          </span>
          <button
            type="button"
            onClick={() => handleDeleteDay(selectedDate)}
            className="inline-flex min-h-[40px] items-center gap-1 whitespace-nowrap rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-semibold text-rose-400 transition hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          >
            <Trash2 size={13} aria-hidden />
            <span>Kosongkan Hari</span>
          </button>
        </div>
      )}

      {/* Tombol Tambah Sesi */}
      <div aria-label="Aksi Jadwal">
        <button
          type="button"
          onClick={onAddCustomSession}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#A3E635] px-4 text-xs font-extrabold text-[#09090B] transition hover:bg-[#BEF264] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635] sm:text-sm"
        >
          <Plus size={16} strokeWidth={2.5} aria-hidden />
          <span>Tambah Sesi</span>
        </button>
      </div>

      {/* Daftar Kartu Sesi Minimalis */}
      <section className="space-y-2.5" aria-label="Daftar Sesi Jadwal">
        {visibleRawSessions.length === 0 ? (
          <div className="sport-card border-dashed border-white/15 p-5 text-center">
            <p className="text-sm text-zinc-300">
              {selectedDate
                ? `Tidak ada sesi pada ${formatDateId(selectedDate)}.`
                : 'Belum ada sesi latihan pada minggu ini.'}
            </p>
            {raceIso && (st.clearedByUser || (st.deletedIds?.length ?? 0) > 0) && (
              <div className="mt-3 flex justify-center">
                <button
                  type="button"
                  onClick={handleResetToDefault}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-2xl border border-white/10 bg-[#18181D] px-4 text-xs font-semibold text-zinc-300 transition hover:text-white"
                >
                  <RotateCcw size={13} aria-hidden />
                  <span>Reset ke Default</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          visibleRawSessions.map((s) => {
            const isDone = s.kind === 'rest' ? Boolean(st.done[s.id]) : done.has(s.id);
            const auto = autoCompleted(s, workoutDays, todayIso);
            const gp = goalPaceFor(s);
            const delta = s.paceDeltaSec ?? 0;
            const easy = s.kind === 'recovery' || s.kind === 'long';
            const { min, km } = loadOf(s);

            const showName =
              s.name && s.kind !== 'race' && !['Easy Run', 'Long Run'].includes(s.name);
            const rawTitle = s.convertedFrom
              ? s.name
              : showName
                ? s.name
                : KIND_LABEL[s.kind];
            const sessionTitle = stripMarkdown(rawTitle);

            const singleStep =
              s.structuredSteps?.length === 1 && s.structuredSteps[0].type === 'step'
                ? s.structuredSteps[0]
                : null;
            const exactTimeText =
              singleStep &&
              singleStep.durationType === 'time' &&
              singleStep.durationValue &&
              (singleStep.durationValue < 60 || singleStep.durationValue % 60 !== 0)
                ? formatDuration('time', singleStep.durationValue)
                : null;

            const loadPrimary =
              s.kind === 'rest'
                ? 'Pemulihan Penuh'
                : s.kind === 'race'
                  ? `${profile.targetDistance} · ${fmtHms(profile.targetTimeSec)}`
                  : exactTimeText
                    ? exactTimeText
                    : easy && km != null && min != null
                      ? `${km.toFixed(1)} km · ${Math.round(min)} mnt`
                      : easy && km != null
                        ? `${km.toFixed(1)} km`
                        : min != null
                          ? s.distanceKm != null
                            ? `${s.distanceKm.toFixed(1)} km · ${Math.round(min)} mnt`
                            : `${Math.round(min)} mnt`
                          : s.distanceKm != null
                            ? `${s.distanceKm.toFixed(1)} km`
                            : 'Sesuai langkah';

            const customPaceText = s.pace
              ? s.pace[0] === s.pace[1]
                ? fmtKm(s.pace[0])
                : `${fmtPace(s.pace[0])}–${fmtPace(s.pace[1])} /km`
              : null;

            const targetHrDisplay =
              s.kind === 'rest'
                ? 'Tanpa beban lari'
                : s.hr
                  ? (formatHrWithZone(s.hr, s.zone, maxHr, zoneRestingHr(profile)) ?? `${s.hr[0]}–${s.hr[1]} bpm`)
                  : customPaceText
                    ? customPaceText
                    : easy
                      ? fmtRangeKm(easyPace + delta)
                      : gp != null
                        ? fmtKm(gp)
                        : s.zone
                          ? ZONE_LABEL[s.zone]
                          : 'Target HR';

            const dateDisplay = s.date === todayIso ? 'Hari ini' : formatDateId(s.date);
            const remainingIfDeleted = flat.filter((item) => item.id !== s.id).length;
            const openEditor = () =>
              onEditSession(s, baseSessionsOnDate(s.date), remainingIfDeleted);

            const sessionNotes = s.note ?? (s as { notes?: string }).notes;

            return (
              <article
                key={s.id}
                role="button"
                tabIndex={0}
                onClick={() => onOpenSessionDetail(s)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenSessionDetail(s);
                  }
                }}
                aria-label={`Buka panduan & input hasil: ${sessionTitle}`}
                className={`sport-card cursor-pointer space-y-2.5 p-3.5 transition hover:border-[#BEF264]/35 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                  isDone ? 'opacity-65' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2.5">
                  <div className="min-w-0 flex-1 text-left">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${CATEGORY_BADGE_STYLE[s.kind]}`}
                      >
                        {CATEGORY_BADGE_LABEL[s.kind]}
                      </span>
                      <span className="text-xs font-medium tabular-nums text-zinc-400">
                        {dateDisplay}
                      </span>
                      {(s.checkpointId || s.checkpointRole) && (
                        <span className="inline-flex items-center rounded-md border border-sky-400/35 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                          {s.checkpointRole === 'dress_rehearsal' ? 'Gladi Resik' : 'Checkpoint'}
                        </span>
                      )}
                      {!isDone &&
                        s.kind !== 'rest' &&
                        (s.status === 'missed' ||
                          (s.status !== 'skipped_safe' && dayNum(s.date) < dayNum(todayIso))) && (
                          <span className="inline-flex items-center rounded-md border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-bold text-rose-400">
                            Terlewat
                          </span>
                        )}
                      {!isDone && s.status === 'rescheduled' && (
                        <span className="inline-flex items-center rounded-md border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                          Digeser
                        </span>
                      )}
                      {!isDone && s.status === 'skipped_safe' && (
                        <span className="inline-flex items-center rounded-md border border-white/15 bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold text-zinc-400">
                          Dilewati Aman
                        </span>
                      )}
                      {s.sleepAdaptation &&
                        (s.sleepAdaptation.mode !== 'normal' ||
                          Boolean(s.sleepAdaptation.swappedWithDate)) && (
                          <span
                            title={s.sleepAdaptation.reason}
                            className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${
                              s.sleepAdaptation.swappedWithDate && s.sleepAdaptation.mode === 'normal'
                                ? 'border-sky-400/35 bg-sky-500/10 text-sky-300'
                                : 'border-amber-400/35 bg-amber-400/10 text-amber-300'
                            }`}
                          >
                            {s.sleepAdaptation.swappedWithDate && s.sleepAdaptation.mode === 'normal'
                              ? 'Swap Tidur'
                              : s.sleepAdaptation.swappedWithDate
                                ? 'Adaptasi Tidur · Swap'
                                : 'Adaptasi Tidur'}
                          </span>
                        )}
                    </div>

                    <h3 className="mt-1.5 truncate font-display text-sm font-bold text-white sm:text-base">
                      {sessionTitle}
                    </h3>

                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-xs tabular-nums">
                      <span className="font-semibold text-sky-400">{loadPrimary}</span>
                      <span className="text-zinc-500" aria-hidden>·</span>
                      <span className="font-semibold text-[#A3E635]">{targetHrDisplay}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {s.sleepAdaptation &&
                      (s.sleepAdaptation.mode !== 'normal' ||
                        Boolean(s.sleepAdaptation.swappedWithDate)) &&
                      !s.manualLocked &&
                      s.status !== 'completed' &&
                      !isDone && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const res = revertSingleSessionSleepAdaptationState(
                              st,
                              s.date,
                              workouts,
                            );
                            if (res.changed) {
                              update(res.state);
                            }
                          }}
                          aria-label={`Pulihkan Asli: ${sessionTitle}`}
                          title="Pulihkan Asli"
                          className="inline-flex h-11 shrink-0 items-center gap-1 rounded-2xl border border-amber-400/35 bg-amber-400/10 px-2.5 text-[11px] font-bold text-amber-200 transition hover:border-amber-400/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635]"
                        >
                          <RotateCcw size={13} aria-hidden />
                          <span className="hidden sm:inline">Pulihkan Asli</span>
                        </button>
                      )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditor();
                      }}
                      aria-label={`Edit Struktur: ${sessionTitle}`}
                      title="Edit Struktur"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-[#18181D] text-zinc-300 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635]"
                    >
                      <SlidersHorizontal size={16} aria-hidden />
                    </button>

                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isDone}
                      disabled={auto}
                      onClick={(e) => {
                        e.stopPropagation();
                        update(toggleDone(st, s.id, { preserveStatus: s.kind === 'rest' }));
                      }}
                      aria-label={`Tandai selesai: ${sessionTitle}`}
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635] disabled:opacity-60 ${
                        isDone
                          ? 'border-[#A3E635] bg-[#A3E635] text-[#09090B]'
                          : 'border-white/15 bg-[#18181D] text-transparent hover:border-white/30'
                      }`}
                    >
                      <Check size={20} strokeWidth={3} aria-hidden />
                    </button>
                  </div>
                </div>

                {sessionNotes && <SessionNotesCard notes={sessionNotes} />}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
