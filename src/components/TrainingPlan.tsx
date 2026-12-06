import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { UserProfile, Workout } from '../analytics/types';
import { acwr, cardiacDrift, efTrend } from '../analytics/workload';
import {
  generateDailyAiWorkout,
  generateWeeklyAiSchedule,
  loadGeminiApiKey,
} from '../analytics/aiCoach';
import { stripMarkdown } from '../analytics/raceDayAnalyzer';
import { defaultWeeklyKmFor, distanceToKm } from '../analytics/predictor';
import { weekPace } from '../plans/adaptiveEngine';
import { resolveMaxHr, ZONE_LABEL } from '../plans/hrZones';
import { fmtKm, fmtPace, fmtRangeKm, nearestRow, paceSecPerKm } from '../plans/pace';
import {
  addDays,
  applyScheduleState,
  autoCompleted,
  buildPlan,
  clearAiSchedule,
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
  saveAiScheduleState,
  saveScheduleState,
  upsertAiSessionForDateState,
} from '../plans/scheduleStore';
import { parseDuration } from '../parsers/manual';
import { fmtHms, todayStr } from './format';
import AiLoader from './AiLoader';
import WeekStrip from './WeekStrip';
import { KIND_LABEL } from './sessionMeta';

const CATEGORY_BADGE_LABEL: Record<PlanSession['kind'], string> = {
  recovery: 'Easy 80%',
  long: 'Long Run',
  speed: 'Quality 20%',
  race: 'Lomba',
};

const CATEGORY_BADGE_STYLE: Record<PlanSession['kind'], string> = {
  recovery: 'border-[#A3E635]/35 bg-[#A3E635]/10 text-[#A3E635]',
  long: 'border-sky-400/35 bg-sky-400/10 text-sky-300',
  speed: 'border-rose-400/35 bg-rose-500/10 text-rose-300',
  race: 'border-amber-400/35 bg-amber-400/10 text-amber-300',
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
  onEditSession,
}: Props) {
  const [aiLoadingMode, setAiLoadingMode] = useState<'daily' | 'weekly' | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const aiMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!aiMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (aiMenuRef.current && !aiMenuRef.current.contains(e.target as Node)) {
        setAiMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAiMenuOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [aiMenuOpen]);

  const todayIso = todayStr();
  const activeDate = selectedDate ?? todayIso;

  const k5 = parseDuration(loadK5() ?? (defaultK5Sec != null ? fmtHms(defaultK5Sec) : ''));
  const row = k5 != null ? nearestRow(k5) : null;

  const raceIso = profile.targetRaceDate ? isoFromRaceTs(profile.targetRaceDate) : null;
  const targetPace =
    profile.targetTimeSec / distanceToKm(profile.targetDistance, profile.customDistanceKm);
  const maxHr = resolveMaxHr(profile, workouts);
  const maxWeeklyKm =
    profile.weeklyTargetKm ?? defaultWeeklyKmFor(profile.targetDistance, profile.customDistanceKm);
  const easyPace = paceSecPerKm('rec', row) ?? easyPaceSecPerKm;
  const workoutDays = new Set(workouts.map((w) => isoFromLocal(w.date)));

  const deletedSet = new Set(st.deletedIds ?? []);
  const useStandalone = !raceIso || st.customOnly === true;
  const standaloneSessions: PlanSession[] = useStandalone
    ? [...(st.aiSessions ?? []), ...(st.customSessions ?? [])]
        .filter((item) => !deletedSet.has(item.id))
        .map((item) => ({ ...item, date: st.overrides[item.id] ?? item.date }))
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
  const weekDots = flat.map((s) => ({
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

  const hasAiActive = Boolean(st.aiSessions && st.aiSessions.length > 0);

  const latestMetrics = () => {
    const now = Date.now();
    const sorted = [...workouts].filter((w) => w.date <= now).sort((a, b) => b.date - a.date);
    const latestW = sorted[0];
    const latestPace = latestW
      ? latestW.avgPaceSecPerKm > 0
        ? latestW.avgPaceSecPerKm
        : latestW.distanceKm > 0
          ? latestW.durationSec / latestW.distanceKm
          : null
      : null;
    return {
      now,
      acwrVal: acwr(workouts, profile, now),
      efTrendVal: efTrend(workouts, now),
      latestDriftPct: latestW ? cardiacDrift(latestW.laps) : null,
      latestPace,
    };
  };

  const handleGenerateDailyAi = async () => {
    setAiLoadingMode('daily');
    setAiError(null);
    try {
      const { now, acwrVal, efTrendVal, latestDriftPct, latestPace } = latestMetrics();
      const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

      const result = await generateDailyAiWorkout(
        {
          dateIso: activeDate,
          profile,
          acwr: acwrVal,
          efTrend: efTrendVal,
          latestDriftPct,
          weeklyVolumeKm: startWeeklyKm,
          latestAvgPaceSec: latestPace,
          workouts,
          now,
        },
        { apiKey: loadGeminiApiKey(), isOnline: online },
      );

      const nextState = upsertAiSessionForDateState(st, result.session, result.summary);
      update(nextState);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Gagal menyusun jadwal harian AI.');
    } finally {
      setAiLoadingMode(null);
    }
  };

  const handleGenerateWeeklyAi = async () => {
    setAiLoadingMode('weekly');
    setAiError(null);
    try {
      const { now, acwrVal, efTrendVal, latestDriftPct, latestPace } = latestMetrics();
      const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
      const nonRestDays = st.days.filter((d) => d !== 1 && d !== 4);
      const trainingDays = nonRestDays.length >= 3 ? nonRestDays : [2, 3, 5, 6, 0];

      const result = await generateWeeklyAiSchedule(
        {
          profile,
          programTitle: st.programTitle,
          trainingDays,
          weekStartIso,
          weekEndIso,
          acwr: acwrVal,
          efTrend: efTrendVal,
          latestDriftPct,
          weeklyVolumeKm: startWeeklyKm,
          latestAvgPaceSec: latestPace,
          workouts,
          todayIso,
          now,
        },
        { apiKey: loadGeminiApiKey(), isOnline: online },
      );

      const nextState = saveAiScheduleState(st, result.sessions, result.summary);
      update(nextState);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Gagal menyusun jadwal minggu AI.');
    } finally {
      setAiLoadingMode(null);
    }
  };

  const handleRestoreStandard = () => {
    const nextState: ScheduleState = { ...clearAiSchedule(st), initialized: true };
    saveScheduleState(nextState);
    update(nextState);
    setAiError(null);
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
    saveScheduleState(nextState);
    update(nextState);
  };

  const handleResetToDefault = () => {
    const nextState: ScheduleState = { ...resetSchedule(st), initialized: true };
    saveScheduleState(nextState);
    update(nextState);
  };

  return (
    <div className="space-y-3 pb-8">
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

      {/* Baris Tombol Aksi (2 Tombol Sejajar Proporsional) */}
      <div className="grid grid-cols-2 gap-2.5" aria-label="Aksi Jadwal">
        <button
          type="button"
          onClick={onAddCustomSession}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#A3E635] px-4 text-xs font-extrabold text-[#09090B] transition hover:bg-[#BEF264] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635] sm:text-sm"
        >
          <Plus size={16} strokeWidth={2.5} aria-hidden />
          <span>Tambah Sesi</span>
        </button>

        <div ref={aiMenuRef} className="relative">
          <button
            type="button"
            disabled={aiLoadingMode !== null}
            aria-expanded={aiMenuOpen}
            aria-haspopup="menu"
            onClick={() => setAiMenuOpen((v) => !v)}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border border-white/15 bg-[#18181D] px-4 text-xs font-bold text-zinc-100 transition hover:border-white/25 hover:text-white disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635] sm:text-sm"
          >
            <Sparkles size={14} className="text-[#A3E635]" aria-hidden />
            <span>
              {aiLoadingMode === 'daily'
                ? 'Menyusun Harian…'
                : aiLoadingMode === 'weekly'
                  ? 'Menyusun Minggu…'
                  : 'Susun AI'}
            </span>
            <ChevronDown
              size={14}
              className={`transition-transform ${aiMenuOpen ? 'rotate-180' : ''}`}
              aria-hidden
            />
          </button>

          {aiMenuOpen && (
            <div
              role="menu"
              aria-label="Menu Susun AI"
              className="absolute right-0 top-full z-30 mt-1.5 w-full min-w-[200px] rounded-2xl border border-white/15 bg-[#18181D] p-1.5 shadow-2xl"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAiMenuOpen(false);
                  handleGenerateDailyAi();
                }}
                className="flex min-h-[40px] w-full items-center gap-2 rounded-xl px-3 text-left text-xs font-semibold text-zinc-100 transition hover:bg-white/[0.06]"
              >
                <Sparkles size={13} className="text-[#A3E635]" aria-hidden />
                <span>Jadwal Hari Ini</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAiMenuOpen(false);
                  handleGenerateWeeklyAi();
                }}
                className="flex min-h-[40px] w-full items-center gap-2 rounded-xl px-3 text-left text-xs font-semibold text-zinc-100 transition hover:bg-white/[0.06]"
              >
                <Sparkles size={13} className="text-[#A3E635]" aria-hidden />
                <span>Susun Minggu</span>
              </button>

              <div className="my-1 border-t border-white/[0.08]" />

              <button
                type="button"
                role="menuitem"
                disabled={!hasAiActive}
                onClick={() => {
                  setAiMenuOpen(false);
                  handleRestoreStandard();
                }}
                className="flex min-h-[40px] w-full items-center gap-2 rounded-xl px-3 text-left text-xs font-semibold text-rose-300 transition hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw size={13} aria-hidden />
                <span>Hapus Sesi AI</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {aiLoadingMode !== null && <AiLoader />}

      {aiError && (
        <p
          role="alert"
          className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
        >
          {aiError}
        </p>
      )}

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
            const isDone = done.has(s.id);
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
              s.kind === 'race'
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

            const targetHrDisplay = s.hr
              ? `${s.hr[0]}–${s.hr[1]} bpm`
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

            return (
              <article
                key={s.id}
                className={`sport-card flex items-center justify-between gap-2.5 p-3.5 transition hover:border-white/20 ${
                  isDone ? 'opacity-65' : ''
                }`}
              >
                <div
                  onClick={openEditor}
                  className="min-w-0 flex-1 cursor-pointer rounded-xl text-left"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${CATEGORY_BADGE_STYLE[s.kind]}`}
                    >
                      {CATEGORY_BADGE_LABEL[s.kind]}
                    </span>
                    <span className="text-xs font-medium tabular-nums text-zinc-400">
                      {dateDisplay}
                    </span>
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
                  <button
                    type="button"
                    onClick={openEditor}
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
                      update(toggleDone(st, s.id));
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
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
