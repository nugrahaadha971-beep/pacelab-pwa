import { useEffect, useState } from 'react';
import {
  CalendarCheck2,
  Check,
  Moon,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { UserProfile, Workout } from '../analytics/types';
import { acwr, cardiacDrift, efTrend } from '../analytics/workload';
import {
  generateDailyAiWorkout,
  generateWeeklyAiSchedule,
  getSleepReadiness,
  loadGeminiApiKey,
  type SleepReadinessStatus,
} from '../analytics/aiCoach';
import { stripMarkdown } from '../analytics/raceDayAnalyzer';
import { defaultWeeklyKmFor, distanceToKm } from '../analytics/predictor';
import {
  applyAcceptedSuggestions,
  buildAdaptiveSuggestions,
  evaluateAdaptation,
  evaluateReadiness,
  gatherAdaptiveInput,
  weekPace,
} from '../plans/adaptiveEngine';
import { formatHrWithZone, resolveMaxHr, ZONE_LABEL, zoneRestingHr } from '../plans/hrZones';
import { fmtKm, fmtPace, fmtRangeKm, nearestRow, paceSecPerKm } from '../plans/pace';
import {
  addDays,
  applyScheduleState,
  autoCompleted,
  BEGINNER_80_20_TEMPLATE,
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
  acceptAdaptationSuggestionState,
  applyPresetTemplateState,
  getSleepScoreForDate,
  rejectAdaptationSuggestionState,
  saveAiScheduleState,
  saveScheduleState,
  setSleepScoreState,
  upsertAiSessionForDateState,
} from '../plans/scheduleStore';
import { parseDuration } from '../parsers/manual';
import { fmtHms, todayStr } from './format';
import AiLoader from './AiLoader';
import WeekStrip from './WeekStrip';
import { KIND_LABEL } from './sessionMeta';

const SHORT_CATEGORY_LABEL: Record<PlanSession['kind'], string> = {
  recovery: 'Easy',
  long: 'Long Run',
  speed: 'Interval',
  race: 'Lomba',
};

const KIND_DOT: Record<PlanSession['kind'], string> = {
  recovery: 'bg-[#BEF264]',
  long: 'bg-sky-400',
  speed: 'bg-rose-500',
  race: 'bg-amber-400',
};

const READINESS_BADGE_STYLE: Record<SleepReadinessStatus, string> = {
  prima: 'border-[#BEF264]/40 bg-[#BEF264]/15 text-[#BEF264]',
  cukup: 'border-amber-400/40 bg-amber-400/15 text-amber-300',
  pemulihan: 'border-rose-400/40 bg-rose-500/15 text-rose-300',
  unknown: 'border-white/15 bg-white/[0.06] text-zinc-300',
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

  const todayIso = todayStr();
  const activeDate = selectedDate ?? todayIso;
  const storedSleepScore = getSleepScoreForDate(st, activeDate);
  const [draftScore, setDraftScore] = useState(() =>
    storedSleepScore != null ? String(storedSleepScore) : '',
  );

  useEffect(() => {
    setDraftScore(storedSleepScore != null ? String(storedSleepScore) : '');
  }, [activeDate, storedSleepScore]);

  const trimmedDraft = draftScore.trim();
  const parsedDraft = Number(trimmedDraft);
  const effectiveSleepScore: number | null =
    trimmedDraft === ''
      ? null
      : Number.isFinite(parsedDraft)
        ? Math.max(1, Math.min(100, Math.round(parsedDraft)))
        : storedSleepScore;
  const readiness = getSleepReadiness(effectiveSleepScore);

  const k5 = parseDuration(loadK5() ?? (defaultK5Sec != null ? fmtHms(defaultK5Sec) : ''));
  const row = k5 != null ? nearestRow(k5) : null;

  const raceIso = profile.targetRaceDate ? isoFromRaceTs(profile.targetRaceDate) : null;
  const targetPace =
    profile.targetTimeSec / distanceToKm(profile.targetDistance, profile.customDistanceKm);
  const maxHr = resolveMaxHr(profile, workouts);
  const restingHr = zoneRestingHr(profile);
  const hrProfile = { maxHr, restingHr: profile.restingHr, hrMethod: profile.hrMethod };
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

  const nowMs = Date.now();
  const gathered = gatherAdaptiveInput(workouts, profile, nowMs);
  const decision = evaluateAdaptation(gathered.input);
  const effectiveSleepScores: Record<IsoDate, number> = { ...(st.sleepScores ?? {}) };
  if (effectiveSleepScore != null) {
    effectiveSleepScores[activeDate] = effectiveSleepScore;
  } else {
    delete effectiveSleepScores[activeDate];
  }

  const latestEasyRun = [...workouts]
    .filter((w) => w.date <= nowMs && (w.workoutType === 'easy' || w.workoutType === 'long_run') && w.avgHr != null)
    .sort((a, b) => b.date - a.date)[0];
  const readinessEval = evaluateReadiness({
    acwrRatio: gathered.input.acwrRatio,
    sleepScore: effectiveSleepScore,
    lastDriftPct: gathered.input.lastDriftPct,
    efGainPct: decision.efGainPct,
    lastEasyAvgHr: latestEasyRun?.avgHr ?? null,
    hrProfile,
  });

  const adaptiveSuggestions = buildAdaptiveSuggestions({
    sessions: flat,
    decision,
    todayIso,
    done,
    sleepScores: effectiveSleepScores,
    hrProfile,
    decisions: st.adaptationDecisions,
  });
  const pendingSuggestions = adaptiveSuggestions.filter((s) => s.status === 'pending');
  const finalSessions = applyAcceptedSuggestions(flat, adaptiveSuggestions);

  const byId = new Map(finalSessions.map((s) => [s.id, s]));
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

  const commitSleepScore = (value: string, normalizeDraft: boolean) => {
    const trimmed = value.trim();
    if (!trimmed) {
      if (normalizeDraft) setDraftScore('');
      if (st.sleepScores?.[activeDate] != null) {
        update(setSleepScoreState(st, activeDate, null));
      }
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      if (normalizeDraft) {
        setDraftScore(storedSleepScore != null ? String(storedSleepScore) : '');
      }
      return;
    }
    const clamped = Math.max(1, Math.min(100, Math.round(parsed)));
    if (normalizeDraft) setDraftScore(String(clamped));
    if (clamped !== storedSleepScore) {
      const next = setSleepScoreState(st, activeDate, clamped);
      update(next);
    }
  };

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
      const scoreToUse = effectiveSleepScore;
      const stateWithScore =
        scoreToUse != null ? setSleepScoreState(st, activeDate, scoreToUse) : st;
      const { now, acwrVal, efTrendVal, latestDriftPct, latestPace } = latestMetrics();
      const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

      const result = await generateDailyAiWorkout(
        {
          dateIso: activeDate,
          sleepScore: scoreToUse,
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

      const nextState = upsertAiSessionForDateState(stateWithScore, result.session, result.summary);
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
      const scoreToUse = effectiveSleepScore;
      const stateWithScore =
        scoreToUse != null ? setSleepScoreState(st, activeDate, scoreToUse) : st;
      const { now, acwrVal, efTrendVal, latestDriftPct, latestPace } = latestMetrics();
      const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

      const result = await generateWeeklyAiSchedule(
        {
          profile,
          programTitle: st.programTitle,
          trainingDays: st.days,
          sleepScore: scoreToUse,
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

      const nextState = saveAiScheduleState(stateWithScore, result.sessions, result.summary);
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

  const handleApplyBeginner8020 = () => {
    const nextState = applyPresetTemplateState(st, 'beginner8020', {
      todayIso,
      raceIso,
      maxHr,
    });
    update(nextState);
    setAiError(null);
  };

  const isBeginner8020Active = st.programTitle === BEGINNER_80_20_TEMPLATE.name;

  return (
    <div className="space-y-4 pb-8">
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

      {/* Kartu Kesiapan Sleep Score (1 Baris Ringkas) */}
      <section
        aria-label="Kesiapan Sleep Score"
        className="rounded-2xl border border-white/10 bg-[#121215] px-3.5 py-2.5"
      >
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <Moon size={16} className="shrink-0 text-indigo-300" aria-hidden />
            <label
              htmlFor="sleep-score-input"
              className="whitespace-nowrap text-xs font-bold text-zinc-200"
            >
              Sleep Score
            </label>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5">
              <input
                id="sleep-score-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                placeholder="—"
                value={draftScore}
                onChange={(e) => {
                  const v = e.target.value;
                  setDraftScore(v);
                  if (v.trim() === '') return;
                  if (/^\d+$/.test(v.trim())) {
                    const num = Number(v.trim());
                    if (num >= 1 && num <= 100) {
                      commitSleepScore(v, false);
                    }
                  }
                }}
                onBlur={() => commitSleepScore(draftScore, true)}
                aria-label="Input Sleep Score 1 sampai 100"
                className="h-11 w-16 rounded-xl border border-white/15 bg-[#18181D] px-2 text-center font-mono text-sm font-bold tabular-nums text-white placeholder:text-zinc-500 transition focus:border-[#BEF264] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
              />
              <span className="font-mono text-xs text-zinc-400">/100</span>
            </div>

            <span
              className={`inline-flex min-h-[32px] items-center whitespace-nowrap rounded-lg border px-2.5 text-xs font-bold ${READINESS_BADGE_STYLE[readiness.status]}`}
            >
              {readiness.label}
            </span>
          </div>
        </div>

        {(readinessEval.zone2MaxBpm != null || readiness.status === 'unknown') && (
          <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
            {readiness.status === 'unknown'
              ? 'Sleep Score belum diisi — kesiapan tidak diasumsikan optimal.'
              : readiness.description}
            {readinessEval.zone2MaxBpm != null
              ? ` · Batas Z2 Anda: ≤ ${readinessEval.zone2MaxBpm} bpm`
              : ''}
          </p>
        )}
      </section>

      {/* Saran Penyesuaian Adaptif (Menunggu Konfirmasi Terima / Tolak) */}
      {pendingSuggestions.length > 0 && (
        <section
          aria-label="Saran Penyesuaian Adaptif"
          className="space-y-2.5 rounded-2xl border border-amber-400/35 bg-amber-400/[0.06] p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-xs font-bold uppercase tracking-wider text-amber-300">
              Saran Penyesuaian Adaptif ({pendingSuggestions.length})
            </h2>
            <span className="text-[11px] text-zinc-400">Jadwal tidak diubah sebelum disetujui</span>
          </div>

          <div className="space-y-2">
            {pendingSuggestions.map((sug) => (
              <div
                key={sug.id}
                className="rounded-xl border border-white/10 bg-[#121215] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-white">
                    {formatDateId(sug.date)} · {sug.sessionName}
                  </div>
                  <span className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                    {sug.badge}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">{sug.reason}</p>
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => update(acceptAdaptationSuggestionState(st, sug.id))}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#BEF264] px-3 text-xs font-extrabold text-[#09090B] transition hover:bg-[#d4fc82] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                  >
                    <Check size={14} strokeWidth={2.5} aria-hidden />
                    <span>Terima</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => update(rejectAdaptationSuggestionState(st, sug.id))}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#18181D] px-3 text-xs font-bold text-zinc-200 transition hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                  >
                    <X size={14} aria-hidden />
                    <span>Tolak</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3 Tombol Aksi Bersih */}
      <div className="space-y-2" aria-label="Aksi Jadwal">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={aiLoadingMode !== null}
            onClick={handleGenerateDailyAi}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border border-[#BEF264]/35 bg-[#BEF264]/10 px-3 text-xs font-bold text-[#BEF264] transition hover:bg-[#BEF264]/15 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <Sparkles size={14} aria-hidden />
            <span>{aiLoadingMode === 'daily' ? 'Menyusun…' : 'Jadwal Hari Ini'}</span>
          </button>

          <button
            type="button"
            disabled={aiLoadingMode !== null}
            onClick={handleGenerateWeeklyAi}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border border-white/15 bg-[#18181D] px-3 text-xs font-bold text-zinc-100 transition hover:border-white/25 hover:text-white disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <Sparkles size={14} className="text-[#BEF264]" aria-hidden />
            <span>{aiLoadingMode === 'weekly' ? 'Menyusun…' : 'Susun Minggu'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={onAddCustomSession}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#BEF264] px-4 text-xs font-extrabold text-[#09090B] transition hover:bg-[#d4fc82] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <Plus size={15} strokeWidth={2.5} aria-hidden />
            <span>Tambah Sesi Manual</span>
          </button>

          <button
            type="button"
            onClick={handleApplyBeginner8020}
            className={`inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
              isBeginner8020Active
                ? 'border-[#BEF264]/45 bg-[#BEF264]/12 text-[#BEF264]'
                : 'border-white/15 bg-[#18181D] text-zinc-100 hover:border-white/25 hover:text-white'
            }`}
          >
            <CalendarCheck2 size={14} aria-hidden />
            <span>Pemula 80:20 (Sen & Kam Libur)</span>
          </button>
        </div>
      </div>

      {isBeginner8020Active && (
        <p className="rounded-2xl border border-white/10 bg-[#121215] px-3.5 py-2 text-xs leading-relaxed text-zinc-300">
          Program aktif: <span className="font-semibold text-white">{BEGINNER_80_20_TEMPLATE.name}</span> · Baseline 2,13 km @ 10:17/km (146 bpm).
        </p>
      )}

      {aiLoadingMode !== null && <AiLoader />}

      {aiError && (
        <p
          role="alert"
          className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
        >
          {aiError}
        </p>
      )}

      {hasAiActive && st.aiSummary && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#BEF264]/25 bg-[#BEF264]/[0.07] px-3.5 py-2.5 text-xs text-zinc-200">
          <p className="min-w-0 leading-relaxed">{stripMarkdown(st.aiSummary)}</p>
          <button
            type="button"
            onClick={handleRestoreStandard}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-white/15 bg-[#18181D] px-2.5 text-xs font-semibold text-zinc-300 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <RotateCcw size={12} aria-hidden />
            <span>Hapus AI</span>
          </button>
        </div>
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
          visibleRawSessions.map((raw) => {
            const s = (byId.get(raw.id) ?? raw) as PlanSession;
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

            const formattedHr = formatHrWithZone(s.hr, s.zone, maxHr, restingHr);
            const targetHrDisplay = formattedHr
              ? formattedHr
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

            return (
              <article
                key={s.id}
                className={`sport-card flex items-center justify-between gap-3 p-3.5 transition hover:border-white/20 ${
                  isDone ? 'opacity-65' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => onEditSession(s, baseSessionsOnDate(s.date), remainingIfDeleted)}
                  className="min-w-0 flex-1 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                >
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${KIND_DOT[s.kind]}`} aria-hidden />
                    <span className="font-semibold text-zinc-300">
                      {SHORT_CATEGORY_LABEL[s.kind]}
                    </span>
                    <span aria-hidden>·</span>
                    <span className="tabular-nums">{dateDisplay}</span>
                  </div>

                  <h3 className="mt-1 truncate font-display text-base font-bold text-white">
                    {sessionTitle}
                  </h3>

                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs tabular-nums">
                    <span className="font-bold text-sky-400">{loadPrimary}</span>
                    <span className="text-zinc-500" aria-hidden>·</span>
                    <span className="font-semibold text-[#BEF264]">{targetHrDisplay}</span>
                  </div>

                  {s.adjustments?.some(
                    (a) => a.code === 'sleep_low' || a.code === 'sleep_moderate',
                  ) && (
                    <p className="mt-1 text-[11px] font-medium text-amber-300">
                      {s.adjustments.find(
                        (a) => a.code === 'sleep_low' || a.code === 'sleep_moderate',
                      )?.reason}
                    </p>
                  )}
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
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] disabled:opacity-60 ${
                    isDone
                      ? 'border-[#BEF264] bg-[#BEF264] text-[#09090B]'
                      : 'border-white/15 bg-[#18181D] text-transparent hover:border-white/30'
                  }`}
                >
                  <Check size={20} strokeWidth={3} aria-hidden />
                </button>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
