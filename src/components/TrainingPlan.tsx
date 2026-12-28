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
import { db } from '../db/database';
import {
  addDays,
  applyScheduleState,
  buildPlan,
  completedIds,
  dayNum,
  deleteSessionsOnDate,
  flattenPlan,
  formatDateId,
  isoFromLocal,
  isoFromRaceTs,
  isSessionContentLocked,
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

const DAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const;

function parseIsoDayMeta(iso: IsoDate): { day: string; dateNum: string } {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return { day: '—', dateNum: '—' };
  const dt = new Date(y, m - 1, d);
  return {
    day: DAY_SHORT[dt.getDay()] ?? '—',
    dateNum: String(d),
  };
}

const KIND_DOT_CLASS: Record<PlanSession['kind'], string> = {
  recovery: 'bg-accent',
  long: 'bg-sky-400',
  speed: 'bg-rose-400',
  race: 'bg-amber-400',
  rest: 'bg-zinc-600',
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
  onAddFreeRun?: () => void;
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
  onAddFreeRun,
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
    workouts.filter((w) => !w.isUnscheduled && w.workoutType !== 'walk').map((w) => isoFromLocal(w.date)),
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
    s.kind === 'race' ? targetPace : null;

  const loadOf = (s: PlanSession): { min: number | null; km: number | null } => {
    const rawMin = s.adjDurationMin ?? s.durationMin;
    if (s.kind === 'speed' || s.kind === 'race') return { min: rawMin, km: s.distanceKm ?? null };
    if (s.distanceKm == null && s.pace == null) {
      return { min: rawMin, km: null };
    }
    const min =
      rawMin ?? (s.distanceKm != null ? Math.round((s.distanceKm * easyPace) / 60) : null);
    if (min == null) return { min: null, km: s.distanceKm ?? null };
    const km =
      s.distanceKm != null && s.durationMin
        ? (s.distanceKm * min) / s.durationMin
        : s.distanceKm ?? (s.pace ? (min * 60) / Math.round((s.pace[0] + s.pace[1]) / 2) : null);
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
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-[#151518] px-3.5 py-2 text-xs">
          <span className="font-medium tabular-nums text-zinc-300">
            {formatDateId(selectedDate)} · {visibleRawSessions.length} sesi
          </span>
          <button
            type="button"
            onClick={() => handleDeleteDay(selectedDate)}
            className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-semibold text-rose-400 transition hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          >
            <Trash2 size={13} strokeWidth={1.75} aria-hidden />
            <span>Kosongkan Hari</span>
          </button>
        </div>
      )}

      {/* CTA Utama: + Tambah Sesi & + Lari Bebas */}
      <div
        aria-label="Aksi Jadwal"
        className={onAddFreeRun ? 'grid grid-cols-2 gap-3' : undefined}
      >
        <button
          type="button"
          onClick={onAddCustomSession}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-accent px-3 font-display text-sm font-extrabold text-[#0C0C0E] transition hover:bg-accent/90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Plus size={16} strokeWidth={2.25} className="shrink-0" aria-hidden />
          <span>Tambah Sesi</span>
        </button>
        {onAddFreeRun && (
          <button
            type="button"
            onClick={onAddFreeRun}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-[#151518] px-3 font-display text-sm font-extrabold text-accent transition hover:border-accent/45 hover:bg-[#1A1A1F] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Plus size={16} strokeWidth={2.25} className="shrink-0" aria-hidden />
            <span>Lari Bebas</span>
          </button>
        )}
      </div>

      {/* Daftar Jadwal Mingguan (Flat 1-lapis, divider tipis, tanggal & hari sejajar) */}
      <section aria-label="Daftar Sesi Jadwal">
        {visibleRawSessions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-[#151518] p-6 text-center">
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
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-4 text-xs font-semibold text-zinc-300 transition hover:border-white/25 hover:text-white"
                >
                  <RotateCcw size={13} strokeWidth={1.75} aria-hidden />
                  <span>Reset ke Default</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151518] divide-y divide-white/[0.08]">
            {visibleRawSessions.map((s) => {
              const isDone = s.kind === 'rest' ? Boolean(st.done[s.id]) : done.has(s.id);
              const gp = goalPaceFor(s);
              const delta = s.paceDeltaSec ?? 0;
              const easy = s.kind === 'recovery' || s.kind === 'long';
              const { min, km } = loadOf(s);
              const isToday = s.date === todayIso;
              const isMissed =
                !isDone &&
                s.kind !== 'rest' &&
                (s.status === 'missed' ||
                  (s.status !== 'skipped_safe' && dayNum(s.date) < dayNum(todayIso)));
              const isRescheduled = !isDone && s.status === 'rescheduled';
              const isAdapted = Boolean(
                s.sleepAdaptation &&
                  (s.sleepAdaptation.mode !== 'normal' ||
                    Boolean(s.sleepAdaptation.swappedWithDate)),
              );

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
                  ? 'Pemulihan'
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
                  ? 'Tanpa beban'
                  : s.hr
                    ? (formatHrWithZone(s.hr, s.zone, maxHr, zoneRestingHr(profile)) ?? `${s.hr[0]}–${s.hr[1]} bpm`)
                    : customPaceText
                      ? customPaceText
                      : s.kind === 'race' && gp != null
                        ? fmtKm(gp)
                        : s.zone
                          ? ZONE_LABEL[s.zone]
                          : 'Target HR';

              const { day, dateNum } = parseIsoDayMeta(s.date);
              const remainingIfDeleted = flat.filter((item) => item.id !== s.id).length;
              const openEditor = () =>
                onEditSession(s, baseSessionsOnDate(s.date), remainingIfDeleted);

              const statusBorderClass = isDone
                ? 'border-l-accent/70'
                : isToday
                  ? 'border-l-accent'
                  : isMissed
                    ? 'border-l-rose-500'
                    : isRescheduled
                      ? 'border-l-amber-400'
                      : 'border-l-transparent';

              const statusText = isDone
                ? null
                : isMissed
                  ? { label: 'Terlewat', className: 'text-rose-400' }
                  : isRescheduled
                    ? { label: 'Digeser', className: 'text-amber-300' }
                    : s.status === 'skipped_safe'
                      ? { label: 'Dilewati', className: 'text-zinc-400' }
                      : s.checkpointId || s.checkpointRole
                        ? {
                            label: s.checkpointRole === 'dress_rehearsal' ? 'Gladi Resik' : 'Checkpoint',
                            className: 'text-sky-300',
                          }
                        : isAdapted
                          ? { label: 'Adaptasi', className: 'text-amber-300' }
                          : isToday
                            ? { label: 'Hari ini', className: 'text-emerald-300' }
                            : null;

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
                  className={`flex cursor-pointer items-center gap-3 border-l-2 py-3 pl-3 pr-3 transition hover:bg-white/[0.03] active:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${statusBorderClass} ${
                    isDone ? 'opacity-60' : ''
                  }`}
                >
                  {/* Kolom Tanggal & Hari Sejajar */}
                  <div className="w-10 shrink-0 text-center tabular-nums">
                    <div
                      className={`text-xs font-semibold uppercase tracking-wide ${
                        isToday ? 'text-emerald-300' : 'text-zinc-400'
                      }`}
                    >
                      {day}
                    </div>
                    <div
                      className={`font-mono text-base font-bold leading-tight ${
                        isToday ? 'text-emerald-300' : isDone ? 'text-zinc-400' : 'text-zinc-100'
                      }`}
                    >
                      {dateNum}
                    </div>
                  </div>

                  {/* Konten Sesi Ringkas */}
                  <div className="min-w-0 flex-1 text-left">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium text-zinc-300">
                      <span
                        aria-hidden
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${KIND_DOT_CLASS[s.kind]}`}
                      />
                      <span className="break-words">{KIND_LABEL[s.kind]}</span>
                      {statusText && (
                        <>
                          <span aria-hidden className="text-zinc-500">·</span>
                          <span className={`shrink-0 font-semibold ${statusText.className}`}>
                            {statusText.label}
                          </span>
                        </>
                      )}
                    </div>

                    <h3 className="mt-0.5 break-words font-display text-sm font-bold text-white">
                      {sessionTitle}
                    </h3>

                    <div className="mt-0.5 break-words font-sans text-xs tabular-nums text-zinc-300">
                      <span className="text-zinc-100">{loadPrimary}</span>
                      <span className="mx-1.5 text-zinc-500" aria-hidden>·</span>
                      <span>{targetHrDisplay}</span>
                    </div>
                  </div>

                  {/* Aksi Kompak (min-h/w 44px) */}
                  <div className="flex shrink-0 items-center gap-1">
                    {isAdapted &&
                      !isSessionContentLocked(s) &&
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
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-amber-300 transition hover:bg-amber-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <RotateCcw size={15} strokeWidth={1.75} aria-hidden />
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
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-zinc-400 transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden />
                    </button>

                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isDone}
                      onClick={(e) => {
                        e.stopPropagation();
                        const nextState = toggleDone(st, s.id, {
                          preserveStatus: s.kind === 'rest',
                          currentlyCompleted: isDone,
                        });
                        if (isDone && s.kind !== 'rest') {
                          const linkedWorkouts = workouts.filter(
                            (w) => w.id != null && w.linkedScheduleId === s.id,
                          );
                          for (const w of linkedWorkouts) {
                            if (w.id != null) {
                              void db.workouts.update(w.id, { linkedScheduleId: null });
                            }
                          }
                        }
                        update(nextState);
                      }}
                      aria-label={`Tandai selesai: ${sessionTitle}`}
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        isDone
                          ? 'text-accent'
                          : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-300'
                      }`}
                    >
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-lg border transition ${
                          isDone
                            ? 'border-accent bg-accent text-[#0C0C0E]'
                            : 'border-white/25 bg-transparent text-transparent'
                        }`}
                      >
                        <Check size={14} strokeWidth={2.2} aria-hidden />
                      </span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
