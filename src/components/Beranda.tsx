import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Flag,
  Footprints,
  Moon,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { AppTab } from '../App';
import type { StatistikSubTab } from './Statistik';
import type {
  EwmaAcwrZone,
  RaceDayPhase,
  RaceDayState,
  SleepAdaptationMode,
  SleepCondition,
  UserProfile,
  Workout,
} from '../engine/index';
import {
  calcAllShoesMileage,
  calcDailyReadinessV2,
  calcScheduleAdherence,
  calcWorkloadMetricsV2,
  canonicalToSleepCondition,
  DAY_MS,
  dayNum,
  findRevertibleAdaptations,
  formatDateId,
  formatHrWithZone,
  inspectAdaptiveSleepContext,
  isoFromLocal,
  isoFromRaceTs,
  isSessionContentLocked,
  isTodaySessionDone,
  projectAcwrForAdaptiveMode,
  remaining,
  resolveMaxHr,
  resolveScheduleItems,
  SLEEP_CONDITION_OPTIONS,
  stripMarkdown,
  syncMissedSchedules,
  WEEKDAY_LONG,
  weekdayOf,
  ZONE_LABEL,
  zoneRestingHr,
} from '../engine/index';
import { useAppEngine } from '../hooks/useAppEngineContext';
import { backupOverdue } from '../db/backupReminder';
import {
  loadDailySleepCondition,
  removeDailySleepCondition,
} from '../storage/dailySleepStore';
import {
  applyAdaptiveSleepScheduleState,
  downgradeTodaySessionToEasyState,
  loadScheduleState,
  overrideSleepAdaptationModeState,
  syncMissedScheduleInStore,
  undoSleepAdaptationState,
  unlockSessionContentState,
} from '../storage/scheduleStore';
import { loadShoes } from '../storage/shoeStore';
import { fmtHms, todayStr } from './format';
import { buildNextSessionView, nextSession, type NextSession } from './nextSession';
import RaceDayView from './RaceDayView';
import ScheduleSessionModal from './ScheduleSessionModal';
import { KIND_LABEL } from './sessionMeta';
import { Button, ScreenHeader } from './ui';

interface BerandaProps {
  profile: UserProfile;
  workouts: Workout[];
  scheduleVersion?: number;
  onSaved: () => void;
  onScheduleChanged?: () => void;
  onNavigate: (tab: AppTab) => void;
  onOpenStatistik: (subTab: StatistikSubTab) => void;
  onOpenCatat: () => void;
  activeRaceDay: RaceDayState | null;
  isActualRaceDay: boolean;
  onChangeRacePhase: (phase: RaceDayPhase) => void;
  onExitRaceView: () => void;
  onEnterRaceView: () => void;
  onStartRacePreview: () => void;
  onReplayIgnition: () => void;
  fireEnabled: boolean;
  onToggleFire: () => void;
  checklistHighlight: boolean;
}

const PROJECTION_ZONE_PILL: Record<
  EwmaAcwrZone,
  { shortLabel: string; className: string }
> = {
  sweet_spot: {
    shortLabel: 'Optimal',
    className: 'border-accent/35 bg-accent/10 text-accent',
  },
  undertraining: {
    shortLabel: 'Beban Ringan',
    className: 'border-sky-400/35 bg-sky-400/10 text-sky-300',
  },
  caution: {
    shortLabel: 'Waspada',
    className: 'border-amber-400/35 bg-amber-400/10 text-amber-300',
  },
  high_fatigue: {
    shortLabel: 'Risiko Tinggi',
    className: 'border-rose-400/40 bg-rose-500/15 text-rose-300',
  },
  unknown: {
    shortLabel: 'Data Kurang',
    className: 'border-white/15 bg-white/[0.06] text-zinc-400',
  },
};

const dec = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');

export default function Beranda({
  profile,
  workouts,
  scheduleVersion = 0,
  onSaved,
  onScheduleChanged,
  onNavigate,
  onOpenStatistik,
  onOpenCatat,
  activeRaceDay,
  isActualRaceDay,
  onChangeRacePhase,
  onExitRaceView,
  onEnterRaceView,
  onStartRacePreview,
  onReplayIgnition,
  fireEnabled,
  onToggleFire,
  checklistHighlight,
}: BerandaProps) {
  const engineCtx = useAppEngine();
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [localScheduleTick, setLocalScheduleTick] = useState(0);
  const now = engineCtx?.now ?? Date.now();
  const todayIso = engineCtx?.todayIso ?? todayStr(now);
  const raceIso = profile.targetRaceDate > 0 ? isoFromRaceTs(profile.targetRaceDate) : null;
  const canonicalTodaySleep = engineCtx?.recovery.todaySleep
    ? canonicalToSleepCondition(engineCtx.recovery.todaySleep.status)
    : null;
  const [sleepCondition, setSleepCondition] = useState<SleepCondition | null>(() =>
    engineCtx ? canonicalTodaySleep : loadDailySleepCondition(todayIso),
  );
  const [downgradeNotice, setDowngradeNotice] = useState<string | null>(null);
  const [dismissedRecalKey, setDismissedRecalKey] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem('laju_recal_dismissed_v1') : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    setSleepCondition(engineCtx ? canonicalTodaySleep : loadDailySleepCondition(todayIso));
  }, [todayIso, engineCtx, canonicalTodaySleep]);

  useEffect(() => {
    const res = syncMissedScheduleInStore(profile, workouts, todayIso, Date.now());
    if (res.changed) {
      setLocalScheduleTick((t) => t + 1);
      onScheduleChanged?.();
    }
  }, [profile, workouts, todayIso, scheduleVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const scheduleState = useMemo(
    () => loadScheduleState(),
    [scheduleVersion, localScheduleTick], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const resolvedItems = useMemo(() => {
    return syncMissedSchedules(
      resolveScheduleItems(profile, workouts, scheduleState, todayIso, now),
      todayIso,
      workouts,
      scheduleState.done,
      scheduleState.sessionMeta,
    );
  }, [profile, workouts, scheduleState, todayIso]); // eslint-disable-line react-hooks/exhaustive-deps

  const programSummary = useMemo(
    () => calcScheduleAdherence(resolvedItems, { todayIso }),
    [resolvedItems, todayIso],
  );

  const todaySessions = useMemo(
    () => resolvedItems.filter((item) => item.date === todayIso),
    [resolvedItems, todayIso],
  );

  const todayScheduledSession = useMemo(() => {
    return (
      todaySessions.find(
        (item) =>
          item.kind !== 'rest' &&
          isTodaySessionDone(item, scheduleState, workouts, todaySessions),
      ) ??
      todaySessions.find((item) => item.kind !== 'rest') ??
      todaySessions[0] ??
      null
    );
  }, [todaySessions, scheduleState, workouts]);

  const todayRunWorkouts = useMemo(
    () => workouts.filter((w) => !w.isUnscheduled && w.workoutType !== 'walk' && isoFromLocal(w.date) === todayIso),
    [workouts, todayIso],
  );

  const isTodaySessionCompleted = Boolean(
    todayScheduledSession &&
      isTodaySessionDone(todayScheduledSession, scheduleState, workouts, todaySessions),
  );

  const next = useMemo(
    () => nextSession(profile, workouts, now, engineCtx),
    [profile, workouts, now, engineCtx, scheduleVersion, localScheduleTick], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const workloadV2 = useMemo(
    () => engineCtx?.analytics.workload ?? calcWorkloadMetricsV2(workouts, profile, now),
    [engineCtx, workouts, profile, now],
  );

  const dailyReadiness = useMemo(
    () =>
      calcDailyReadinessV2({
        dateIso: todayIso,
        sleepCondition,
        workloadV2,
        workouts,
        todaySession: todayScheduledSession ?? (next?.isToday ? next.session : null),
        profile,
        now,
      }),
    [todayIso, sleepCondition, workloadV2, workouts, todayScheduledSession, next, profile], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const adaptiveContext = useMemo(
    () =>
      inspectAdaptiveSleepContext({
        state: scheduleState,
        resolvedItems,
        sleepStatus: sleepCondition,
        profile,
        workouts,
        todayIso,
        raceIso,
        nextActiveSession: next?.session ?? null,
        now,
      }),
    [scheduleState, resolvedItems, sleepCondition, profile, workouts, todayIso, raceIso, next?.session], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const acwrProjection7d = useMemo(
    () =>
      projectAcwrForAdaptiveMode({
        workloadV2,
        resolvedItems,
        targetDate: adaptiveContext.targetDate,
        targetSession: adaptiveContext.targetSession,
        mode: adaptiveContext.effectiveMode,
        severeRecovery: adaptiveContext.suggestedDecision?.severeRecovery,
        workouts,
        profile,
        todayIso,
        now,
      }),
    [
      workloadV2,
      resolvedItems,
      adaptiveContext.targetDate,
      adaptiveContext.targetSession,
      adaptiveContext.effectiveMode,
      adaptiveContext.suggestedDecision?.severeRecovery,
      workouts,
      profile,
      todayIso,
    ], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const canUndoAdaptation = useMemo(
    () =>
      findRevertibleAdaptations(scheduleState, todayIso, workouts, {
        targetDate: adaptiveContext.targetDate,
      }).length > 0,
    [scheduleState, todayIso, workouts, adaptiveContext.targetDate],
  );

  const handleSelectSleep = (cond: SleepCondition) => {
    setSleepCondition(cond);
    const current = loadScheduleState();
    const res = applyAdaptiveSleepScheduleState({
      current,
      todayIso,
      sleepStatus: cond,
      profile,
      workouts,
      nextActiveSession: next?.session ?? null,
      now,
    });
    setLocalScheduleTick((t) => t + 1);
    onScheduleChanged?.();
    if (res.blockedByGuard === 'completed_or_workout') {
      setDowngradeNotice(res.reason);
    } else {
      setDowngradeNotice(null);
    }
  };

  const handleUnlockContent = () => {
    const target = adaptiveContext.targetSession;
    if (!target) return;
    const current = loadScheduleState();
    const unlocked = unlockSessionContentState(current, target.id);
    if (sleepCondition != null && sleepCondition !== 'cukup') {
      applyAdaptiveSleepScheduleState({
        current: unlocked,
        todayIso,
        sleepStatus: sleepCondition,
        profile,
        workouts,
        nextActiveSession: next?.session ?? null,
        now,
      });
    }
    setLocalScheduleTick((t) => t + 1);
    onScheduleChanged?.();
    setDowngradeNotice(null);
  };

  const handleOverrideMode = (mode: SleepAdaptationMode) => {
    const current = loadScheduleState();
    const res = overrideSleepAdaptationModeState({
      current,
      todayIso,
      mode,
      profile,
      workouts,
      nextActiveSession: next?.session ?? null,
      now,
    });
    setLocalScheduleTick((t) => t + 1);
    if (res.changed) {
      onScheduleChanged?.();
    }
    setDowngradeNotice(null);
  };

  const handleUndoAdaptation = () => {
    const current = loadScheduleState();
    undoSleepAdaptationState({
      current,
      todayIso,
      profile,
      workouts,
      nextActiveSession: next?.session ?? null,
      now,
    });
    removeDailySleepCondition(todayIso);
    setSleepCondition(null);
    setLocalScheduleTick((t) => t + 1);
    onScheduleChanged?.();
    setDowngradeNotice(null);
  };

  const handleDowngradeToday = () => {
    if (!next?.session) return;
    const current = loadScheduleState();
    downgradeTodaySessionToEasyState(
      current,
      next.session,
      profile,
      workouts,
      todayIso,
      dailyReadiness.downgradeReasons,
    );
    setLocalScheduleTick((t) => t + 1);
    setDowngradeNotice(
      `Jadwal hari ini diturunkan ke Recovery / Easy Run (${dailyReadiness.recommendedEasyMinutes} mnt).`,
    );
    onScheduleChanged?.();
  };

  const raceRemaining = raceIso ? remaining(raceIso, todayIso) : null;

  if (activeRaceDay) {
    return (
      <RaceDayView
        state={activeRaceDay}
        profile={profile}
        workouts={workouts}
        onOpenCatat={onOpenCatat}
        onChangePhase={onChangeRacePhase}
        onExitView={onExitRaceView}
        onOpenJadwal={() => onNavigate('program')}
        onOpenRiwayat={() => onOpenStatistik('riwayat')}
        onReplayIgnition={onReplayIgnition}
        fireEnabled={fireEnabled}
        onToggleFire={onToggleFire}
        checklistHighlight={checklistHighlight}
      />
    );
  }

  const last7Runs = workouts.filter((w) => w.workoutType !== 'walk' && w.date <= now && now - w.date <= 7 * DAY_MS);
  const km7 = last7Runs.reduce((sum, w) => sum + w.distanceKm, 0);

  const warningShoes = calcAllShoesMileage(workouts, loadShoes()).filter(
    (s) => s.status === 'warn' || s.status === 'replace',
  );

  const effectiveNext: NextSession | null =
    adaptiveContext.targetSession &&
    (adaptiveContext.targetDate === todayIso ||
      !next ||
      next.session.date === adaptiveContext.targetDate ||
      adaptiveContext.activeAdaptation != null)
      ? buildNextSessionView(adaptiveContext.targetSession, profile, workouts, now)
      : next;

  const s = effectiveNext?.session;

  const showName = s && s.name && s.kind !== 'race' && !['Easy Run', 'Long Run'].includes(s.name);
  const rawTitle = s
    ? s.kind === 'rest'
      ? s.name
      : s.convertedFrom || s.test === 'maf'
        ? s.name
        : `${KIND_LABEL[s.kind]}${showName ? ` · ${s.name}` : ''}`
    : '';
  const sessionTitle = rawTitle ? stripMarkdown(rawTitle) : '';

  const dateText =
    effectiveNext && s
      ? effectiveNext.isToday
        ? `Hari ini · ${formatDateId(s.date)}`
        : effectiveNext.dayLabel === 'Besok'
          ? `Besok · ${formatDateId(s.date)}`
          : formatDateId(s.date)
      : '';
  const shiftedFromDate = s ? (s.originalDate ?? s.rescheduledFromDate ?? null) : null;
  const showRescheduledCaption = Boolean(
    s && shiftedFromDate && shiftedFromDate !== s.date && !isSessionContentLocked(s),
  );

  const displayDurationMin = s?.adjDurationMin ?? s?.durationMin ?? effectiveNext?.durationMin ?? null;
  const targetDistanceOrDuration =
    effectiveNext && s
      ? s.kind === 'rest'
        ? 'Pemulihan Penuh'
        : s.kind === 'race'
          ? profile.targetDistance
          : s.distanceKm != null
            ? `${s.distanceKm.toFixed(1)} km${displayDurationMin != null ? ` · ${Math.round(displayDurationMin)} mnt` : ''}`
            : displayDurationMin != null
              ? `${Math.round(displayDurationMin)} mnt`
              : 'Sesuai jadwal'
      : '–';

  const maxHr = resolveMaxHr(profile, workouts);
  const hrTuple: [number, number] | null =
    effectiveNext && s && s.kind !== 'rest'
      ? s.hr
        ? [s.hr[0], s.hr[1]]
        : effectiveNext.hr
          ? [effectiveNext.hr[0], effectiveNext.hr[1]]
          : null
      : null;
  const formattedHr =
    effectiveNext && s && s.kind !== 'rest'
      ? formatHrWithZone(hrTuple, s.zone, maxHr, zoneRestingHr(profile))
      : null;

  const targetHrText =
    effectiveNext && s
      ? s.kind === 'rest'
        ? 'Tanpa beban lari'
        : formattedHr
          ? formattedHr
          : s.zone
            ? ZONE_LABEL[s.zone]
            : 'Isi HR di Profil'
      : '–';

  const sleepTargetLabel = (() => {
    if (!adaptiveContext.targetDate) return 'Belum ada sesi aktif mendatang';
    if (adaptiveContext.targetDate === todayIso) return 'Diterapkan ke: Hari Ini';
    const diff = dayNum(adaptiveContext.targetDate) - dayNum(todayIso);
    if (diff === 1) return `Diterapkan ke: Besok (${formatDateId(adaptiveContext.targetDate)})`;
    return `Diterapkan ke: ${formatDateId(adaptiveContext.targetDate)}`;
  })();

  const countdownText =
    raceRemaining == null
      ? 'Belum diatur'
      : raceRemaining.daysRemaining === 0
        ? 'Hari Ini'
        : raceRemaining.daysRemaining > 0
          ? `H-${raceRemaining.daysRemaining}`
          : 'Lewat';

  const countdownHint =
    raceRemaining == null
      ? 'Atur tanggal lomba'
      : raceRemaining.daysRemaining === 0
        ? 'Hari Lomba (H-0)'
        : raceRemaining.daysRemaining > 0
          ? `${raceRemaining.daysRemaining} hari lagi`
          : 'Perbarui target';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          <ScreenHeader
            title="Hari Ini"
            subtitle={
              <>
                Sesi latihan, kesiapan &amp; progres{' '}
                <span className="whitespace-nowrap">7 hari</span>
              </>
            }
          />
        </div>
        <button
          type="button"
          onClick={onOpenCatat}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-[#151518] px-3.5 text-xs font-semibold text-zinc-100 transition hover:border-white/25 hover:bg-white/[0.04] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Upload size={15} strokeWidth={1.75} aria-hidden />
          <span>Impor .FIT</span>
        </button>
      </div>

      {isActualRaceDay && (
        <section
          aria-label="Kembali ke Mode Lomba"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/30 bg-[#151518] px-4 py-3"
        >
          <p className="text-xs font-medium text-zinc-200 sm:text-sm">
            Hari ini adalah hari lomba target <strong className="font-bold text-white">{profile.targetDistance}</strong>.
          </p>
          <button
            type="button"
            onClick={onEnterRaceView}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-accent/40 bg-accent/10 px-3.5 text-xs font-bold text-accent transition hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Flag size={14} strokeWidth={1.75} aria-hidden />
            <span>Mode Lomba</span>
          </button>
        </section>
      )}

      {backupOverdue(workouts.length, now) && (
        <section
          aria-label="Pengingat cadangan data"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-400/25 bg-[#151518] px-4 py-3"
        >
          <p className="text-xs leading-relaxed text-zinc-300">
            Cadangan terakhir &gt; 14 hari lalu. Buka <strong className="text-white">Profil → Cadangan</strong>.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('profil')}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.08] px-3 text-xs font-semibold text-sky-300 transition hover:border-sky-400/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span>Buka Profil</span>
            <ArrowRight size={13} strokeWidth={1.75} aria-hidden />
          </button>
        </section>
      )}

      {/* 1. HERO: Sesi Hari Ini (Flat #151518, tanpa glow, 1 CTA Lime) */}
      <section
        aria-label="Sesi latihan hari ini"
        className="rounded-2xl border border-white/[0.08] bg-[#151518] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] sm:p-5"
      >
        {/* Baris Meta: Jenis Sesi (1 pill) + Tanggal + Kesiapan */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {s ? (
              <span className="inline-flex shrink-0 items-center rounded-md border border-white/15 bg-white/[0.04] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-200">
                {KIND_LABEL[s.kind]}
              </span>
            ) : (
              <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                <CalendarDays size={13} strokeWidth={1.75} aria-hidden />
                <span>Sesi Hari Ini</span>
              </span>
            )}
            {effectiveNext && dateText && (
              <span className={`break-words text-xs font-medium tabular-nums ${effectiveNext.isToday ? 'text-emerald-300' : 'text-zinc-300'}`}>
                {dateText}
              </span>
            )}
          </div>

          <span
            className={`shrink-0 text-xs font-semibold tabular-nums ${
              dailyReadiness.readinessTone === 'good'
                ? 'text-emerald-400'
                : dailyReadiness.readinessTone === 'warn'
                  ? 'text-amber-300'
                  : 'text-rose-400'
            }`}
          >
            Kesiapan <span className="font-mono">{dailyReadiness.readinessScorePct}%</span>
          </span>
        </div>

        {showRescheduledCaption && shiftedFromDate && (
          <p className="mt-1.5 text-[11px] font-medium text-zinc-400">
            Digeser dari {WEEKDAY_LONG[weekdayOf(shiftedFromDate)]}
          </p>
        )}

        {/* Status selesai jika hari ini sudah dituntaskan */}
        {isTodaySessionCompleted && todayScheduledSession && (
          <div
            role="status"
            className="mt-3 flex items-center gap-2 border-t border-white/[0.08] pt-3 text-xs text-zinc-200"
          >
            <CheckCircle2 size={15} strokeWidth={1.75} className="shrink-0 text-emerald-400" aria-hidden />
            <span className="min-w-0 break-words">
              <strong className="font-semibold text-emerald-300">Selesai:</strong>{' '}
              {stripMarkdown(todayScheduledSession.name || KIND_LABEL[todayScheduledSession.kind])}
              {todayRunWorkouts.length > 0
                ? ` · ${todayRunWorkouts.reduce((sum, w) => sum + w.distanceKm, 0).toFixed(2).replace('.', ',')} km`
                : ''}
            </span>
          </div>
        )}

        {/* Judul Tegas + Target Utama */}
        {effectiveNext && s ? (
          <>
            <h2 className="mt-3 font-display text-2xl font-extrabold leading-tight tracking-tight text-white sm:text-[26px]">
              <span className={s.kind === 'rest' ? 'text-zinc-200' : 'text-white'}>{sessionTitle}</span>
            </h2>

            <dl className="mt-4 grid grid-cols-2 divide-x divide-white/[0.08] border-t border-white/[0.08] pt-3.5">
              <div className="pr-3">
                <dt className="text-xs font-medium text-zinc-400">Durasi / Jarak</dt>
                <dd className="mt-1 font-mono text-base font-extrabold tabular-nums text-white sm:text-lg">
                  {targetDistanceOrDuration}
                </dd>
              </div>
              <div className="pl-3">
                <dt className="text-xs font-medium text-zinc-400">Target HR</dt>
                <dd
                  className={`mt-1 text-base font-extrabold sm:text-lg ${
                    hrTuple ? 'font-mono tabular-nums text-white' : 'font-sans text-zinc-300'
                  }`}
                >
                  {targetHrText}
                </dd>
              </div>
            </dl>

            {/* Rincian ringkas bila sesi hasil adaptasi ringan/rest */}
            {s.steps.length > 0 &&
              (s.sleepAdaptation?.mode === 'light' || s.sleepAdaptation?.mode === 'rest') && (
                <ul className="mt-3 space-y-1 border-t border-white/[0.08] pt-3 text-xs text-zinc-300">
                  {s.steps.map((stepLine, idx) => (
                    <li key={idx} className="flex items-start gap-2 leading-relaxed">
                      <span className="font-mono text-[11px] font-semibold tabular-nums text-zinc-400">
                        {idx + 1}.
                      </span>
                      <span>{stepLine}</span>
                    </li>
                  ))}
                </ul>
              )}
          </>
        ) : isTodaySessionCompleted ? (
          <div className="mt-3 border-t border-white/[0.08] pt-3">
            <h2 className="font-display text-lg font-bold text-white">
              Tidak ada sesi tersisa hari ini
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Istirahat cukup atau tambahkan sesi berikutnya di tab Jadwal.
            </p>
          </div>
        ) : (
          <div className="mt-3 border-t border-white/[0.08] pt-3">
            <h2 className="font-display text-lg font-bold text-white">
              Belum ada jadwal latihan aktif
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Susun jadwal mandiri atau pilih preset 80:20 di tab Jadwal.
            </p>
          </div>
        )}

        {/* 1 CTA Utama Lime (#C6F432) */}
        <div className="mt-4">
          <Button
            variant="primary"
            onClick={() => (effectiveNext && s ? setSessionModalOpen(true) : onOpenCatat())}
            className="gap-2"
          >
            <span>{effectiveNext && s ? 'Mulai / Catat Sesi' : 'Catat Lari'}</span>
            <ArrowRight size={16} strokeWidth={2} aria-hidden />
          </Button>
        </div>

        {/* Baris Penyesuaian Cepat Kompak (chip/ikon satu lapis, tanpa kartu bertumpuk) */}
        <div className="mt-4 space-y-2.5 border-t border-white/[0.08] pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-zinc-400">
              <Moon size={13} strokeWidth={1.75} className="text-zinc-400" aria-hidden />
              <span>Tidur</span>
            </span>
            <span className="truncate font-mono text-[11px] tabular-nums text-zinc-400">
              {sleepTargetLabel}
            </span>
          </div>

          <div
            role="radiogroup"
            aria-label="Kondisi Tidur Hari Ini"
            className="grid grid-cols-3 gap-1.5"
          >
            {SLEEP_CONDITION_OPTIONS.map((opt) => {
              const selected = sleepCondition === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => handleSelectSleep(opt.id)}
                  className={`min-h-[44px] rounded-xl border px-2 text-center text-[11px] font-semibold leading-tight transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    selected
                      ? opt.id === 'pendek'
                        ? 'border-rose-400/55 bg-rose-500/10 text-rose-200'
                        : opt.id === 'kurang'
                          ? 'border-amber-400/55 bg-amber-400/10 text-amber-200'
                          : 'border-accent/60 bg-accent/10 text-accent'
                      : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-400 hover:border-white/25 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Baris kompak Mode Adaptasi + Proyeksi ACWR */}
          {acwrProjection7d != null && (() => {
            const zonePill = PROJECTION_ZONE_PILL[acwrProjection7d.endZone];
            const pillLabel =
              acwrProjection7d.endZoneLabel === 'Membangun Fondasi'
                ? 'Fondasi'
                : zonePill.shortLabel;
            const projectionLabel =
              acwrProjection7d.evaluatedOn === 'target'
                ? 'ACWR di hari sesi'
                : 'ACWR 7 hari';
            return (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
                <span className="tabular-nums text-zinc-300">
                  {projectionLabel}:{' '}
                  <strong className="font-mono text-zinc-100">{dec(acwrProjection7d.startAcwr, 2)}</strong>
                  <span aria-hidden className="mx-1 text-zinc-500">→</span>
                  <strong className="font-mono text-white">{dec(acwrProjection7d.projectedAcwr, 2)}</strong>
                </span>
                <span
                  title={acwrProjection7d.endZoneLabel}
                  className={`inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs font-semibold ${zonePill.className}`}
                >
                  {pillLabel}
                </span>
              </div>
            );
          })()}

          {/* Kontrol Override Ringkas (Normal / Ringan / Rest / Urungkan) */}
          {(() => {
            const recal = adaptiveContext.recalibration;
            const recalKey = recal.suggested
              ? `${todayIso}:${recal.triggerSource ?? 'none'}:${recal.compliance.missedKeySessions}:${recal.chronicShortSleep ? 1 : 0}`
              : null;
            const showRecalibration = Boolean(recal.suggested && recalKey && dismissedRecalKey !== recalKey);
            const handleDismissRecalibration = () => {
              if (!recalKey) return;
              setDismissedRecalKey(recalKey);
              try {
                window.localStorage.setItem('laju_recal_dismissed_v1', recalKey);
              } catch {
                // ignore storage quota / privacy mode
              }
            };
            const showPanel =
              (adaptiveContext.targetSession != null || canUndoAdaptation) &&
              (adaptiveContext.activeAdaptation != null ||
                canUndoAdaptation ||
                adaptiveContext.dualGuard.cautionLowBaseline ||
                adaptiveContext.dualGuard.isRealOverload ||
                showRecalibration ||
                adaptiveContext.blockedReason === 'race' ||
                adaptiveContext.blockedReason === 'manual_locked' ||
                (sleepCondition != null && sleepCondition !== 'cukup'));
            if (!showPanel) return null;
            const activeMeta = adaptiveContext.activeAdaptation;
            const reasonText =
              activeMeta?.reason ??
              (adaptiveContext.blockedReason === 'manual_locked'
                ? 'Sesi ini dikunci/diedit manual sehingga tidak diubah otomatis.'
                : adaptiveContext.blockedReason === 'race' && sleepCondition !== 'cukup'
                    ? 'Hari Lomba dilindungi. Utamakan tidur, hidrasi, dan mulai konservatif.'
                    : adaptiveContext.dualGuard.cautionLowBaseline &&
                        adaptiveContext.effectiveMode === 'normal'
                      ? 'Beban dasar kronis masih rendah (<30 TRIMP); lonjakan ACWR dipantau.'
                      : adaptiveContext.suggestedDecision?.reason ??
                        (canUndoAdaptation ? 'Adaptasi tidur aktif pada jadwal.' : null));

              const pillOptions: ReadonlyArray<{ id: SleepAdaptationMode; label: string }> = [
                { id: 'normal', label: 'Normal' },
                { id: 'light', label: 'Ringan' },
                { id: 'rest', label: 'Rest' },
              ];

              return (
                <div className="space-y-2 border-t border-white/[0.08] pt-2.5 text-xs">
                  {reasonText && (
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-zinc-400">
                        {activeMeta?.swappedWithDate && (
                          <span className="mr-1.5 font-mono font-semibold text-sky-300">
                            Swap → {formatDateId(activeMeta.swappedWithDate)} ·
                          </span>
                        )}
                        {reasonText}
                      </p>
                      {adaptiveContext.blockedReason === 'manual_locked' &&
                        adaptiveContext.targetSession != null && (
                          <button
                            type="button"
                            onClick={handleUnlockContent}
                            className="inline-flex min-h-[44px] shrink-0 items-center text-[11px] font-semibold text-accent transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            Buka kunci
                          </button>
                        )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5">
                    {!adaptiveContext.isProtected && adaptiveContext.targetSession != null &&
                      pillOptions.map((pill) => {
                        const active = adaptiveContext.effectiveMode === pill.id;
                        return (
                          <button
                            key={pill.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleOverrideMode(pill.id)}
                            className={`min-h-[44px] flex-1 rounded-xl border px-2.5 text-xs font-semibold transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                              active
                                ? pill.id === 'rest'
                                  ? 'border-sky-400/55 bg-sky-500/10 text-sky-200'
                                  : pill.id === 'light'
                                    ? 'border-amber-400/55 bg-amber-400/10 text-amber-200'
                                    : 'border-accent/60 bg-accent/10 text-accent'
                                : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-400 hover:border-white/25 hover:text-zinc-200'
                            }`}
                          >
                            {pill.label}
                          </button>
                        );
                      })}

                    {canUndoAdaptation && (
                      <button
                        type="button"
                        onClick={handleUndoAdaptation}
                        aria-label="Urungkan adaptasi jadwal"
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1 rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-3 text-xs font-semibold text-zinc-300 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <RotateCcw size={13} strokeWidth={1.75} aria-hidden />
                        <span>Urungkan</span>
                      </button>
                    )}
                  </div>

                  {showRecalibration && (
                    <div className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3 text-xs">
                      <p className="font-semibold text-amber-200">Saran Penyesuaian Jadwal</p>
                      <p className="text-[11px] leading-relaxed text-zinc-200">
                        {recal.reason}
                      </p>
                      <ul className="space-y-1 text-[11px] leading-relaxed text-zinc-300">
                        {recal.options.map((opt) => (
                          <li key={opt.id} className="flex items-start gap-1.5">
                            <span aria-hidden className="mt-0.5 text-amber-300/80">•</span>
                            <span>
                              <strong className="font-semibold text-zinc-100">{opt.title}</strong>
                              <span className="text-zinc-400"> — {opt.description}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                      {recal.detailMetric && (
                        <p
                          title={recal.detailMetric}
                          className="text-[11px] tabular-nums text-zinc-400"
                        >
                          {recal.detailMetric}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => onNavigate('program')}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-amber-300/40 bg-amber-400/10 px-3 text-xs font-semibold text-amber-200 transition hover:bg-amber-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          Atur di Jadwal
                        </button>
                        <button
                          type="button"
                          onClick={handleDismissRecalibration}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-3 text-xs font-semibold text-zinc-300 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          Lanjut Sesuai Jadwal
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

          {/* Peringatan Beban Tinggi (jika overload nyata belum ditangani adaptasi) */}
          {dailyReadiness.shouldDowngrade &&
            next?.isToday &&
            next.session &&
            adaptiveContext.dualGuard.isRealOverload &&
            adaptiveContext.activeAdaptation == null && (
              <div
                role="alert"
                className="space-y-2 border-t border-rose-500/30 pt-2.5 text-xs"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-rose-400" aria-hidden />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="font-semibold text-rose-200">{dailyReadiness.downgradeTitle}</p>
                    <p className="text-[11px] leading-relaxed text-zinc-300">
                      {dailyReadiness.downgradeMessage}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDowngradeToday}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-accent/45 bg-accent/10 px-3 text-xs font-bold text-accent transition hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:w-auto"
                >
                  <Sparkles size={14} strokeWidth={1.75} aria-hidden />
                  <span>Turunkan ke Recovery ({dailyReadiness.recommendedEasyMinutes} mnt)</span>
                </button>
              </div>
            )}

          {downgradeNotice && (
            <p role="status" className="text-[11px] font-medium text-accent">
              {downgradeNotice}
            </p>
          )}
        </div>

        {/* Strip Progres Program (flat divider row, tanpa nested box) */}
        <button
          type="button"
          onClick={() => onNavigate('program')}
          aria-label="Buka progres dan peta minggu program di tab Jadwal"
          className="mt-4 block w-full border-t border-white/[0.08] pt-3.5 text-left transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-zinc-400">
              {programSummary.totalProgramSessions > 0 ? (
                <>
                  Progres Program{' '}
                  <strong className="font-mono font-bold tabular-nums text-white">
                    {programSummary.overallProgressPct}%
                  </strong>{' '}
                  <span className="font-mono tabular-nums text-zinc-400">
                    ({Number.isInteger(programSummary.completedTotal)
                      ? programSummary.completedTotal
                      : programSummary.completedTotal.toFixed(1).replace('.', ',')}
                    /{programSummary.totalProgramSessions})
                  </span>
                </>
              ) : (
                'Belum ada sesi program'
              )}
            </span>

            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums text-zinc-400">
              {programSummary.totalProgramSessions > 0 && (
                <span
                  className={
                    programSummary.dueSessionsCount === 0 || programSummary.adherencePct >= 80
                      ? 'text-accent'
                      : programSummary.adherencePct >= 60
                        ? 'text-amber-300'
                        : 'text-rose-400'
                  }
                >
                  Patuh {programSummary.adherencePct}%
                </span>
              )}
              <ChevronRight size={14} strokeWidth={1.75} className="text-zinc-400" aria-hidden />
            </span>
          </div>

          <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            {programSummary.totalProgramSessions > 0 && (
              <>
                {programSummary.completedCount > 0 && (
                  <div
                    className="h-full bg-accent transition-all duration-300"
                    style={{
                      width: `${(programSummary.completedCount / programSummary.totalProgramSessions) * 100}%`,
                    }}
                  />
                )}
                {programSummary.rescheduledCount > 0 && (
                  <div
                    className="h-full bg-amber-400 transition-all duration-300"
                    style={{
                      width: `${(programSummary.rescheduledCount / programSummary.totalProgramSessions) * 100}%`,
                    }}
                  />
                )}
                {programSummary.missedCount > 0 && (
                  <div
                    className="h-full bg-rose-500 transition-all duration-300"
                    style={{
                      width: `${(programSummary.missedCount / programSummary.totalProgramSessions) * 100}%`,
                    }}
                  />
                )}
              </>
            )}
          </div>
        </button>
      </section>

      {/* 2. Target & Progres 7 Hari (flat 1-layer card dengan vertical divider) */}
      <section aria-label="Ringkasan target dan progres singkat" className="rounded-2xl border border-white/[0.08] bg-[#151518] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            Target &amp; Progres 7 Hari
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-zinc-400">
            {last7Runs.length} sesi
          </span>
        </div>

        <dl className="mt-3 grid grid-cols-3 divide-x divide-white/[0.08]">
          <button
            type="button"
            onClick={() => onNavigate('target')}
            aria-label="Buka tab Target Lomba dan simulasi"
            className="group min-w-0 pr-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <div className="flex items-center gap-0.5 text-[11px] font-medium text-zinc-400">
              <span className="truncate">Target</span>
              <ChevronRight
                size={12}
                strokeWidth={1.75}
                aria-hidden
                className="shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
              />
            </div>
            <div className="mt-1 font-mono text-lg font-extrabold tabular-nums text-white sm:text-xl">
              {profile.targetDistance}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
              {fmtHms(profile.targetTimeSec)}
            </div>
          </button>

          <div className="min-w-0 px-2.5">
            <dt className="text-xs font-medium text-zinc-400">Mundur</dt>
            <dd
              className={`mt-1 text-lg font-extrabold sm:text-xl ${
                raceRemaining != null && raceRemaining.daysRemaining > 0
                  ? 'font-mono tabular-nums text-white'
                  : 'font-sans text-zinc-200'
              }`}
            >
              {countdownText}
            </dd>
            <div className="mt-0.5 break-words text-xs tabular-nums text-zinc-300">
              {countdownHint}
            </div>
          </div>

          <div className="min-w-0 pl-2.5">
            <dt className="text-xs font-medium text-zinc-400">7 Hari</dt>
            <dd className="mt-1 font-mono text-lg font-extrabold tabular-nums text-white sm:text-xl">
              {dec(km7, 1)}
              <span className="ml-0.5 font-sans text-xs font-medium text-zinc-400">km</span>
            </dd>
            <div className="mt-0.5 break-words text-xs tabular-nums text-zinc-300">
              <span className="font-mono">{last7Runs.length}</span> lari
            </div>
          </div>
        </dl>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-3">
          <button
            type="button"
            onClick={() => onOpenStatistik('analitik')}
            className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-3.5 text-xs font-semibold text-zinc-200 transition hover:border-white/25 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span>Analitik</span>
            <ChevronRight size={13} strokeWidth={1.75} className="text-zinc-400" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => onOpenStatistik('riwayat')}
            className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-3.5 text-xs font-semibold text-zinc-200 transition hover:border-white/25 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span>Riwayat</span>
            <ChevronRight size={13} strokeWidth={1.75} className="text-zinc-400" aria-hidden />
          </button>
          {!isActualRaceDay && (
            <button
              type="button"
              onClick={onStartRacePreview}
              className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-3.5 text-xs font-semibold text-zinc-200 transition hover:border-accent/40 hover:text-accent active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Flag size={13} strokeWidth={1.75} aria-hidden />
              <span>Mode Lomba</span>
            </button>
          )}
        </div>
      </section>

      {effectiveNext && (
        <ScheduleSessionModal
          open={sessionModalOpen}
          next={
            {
              ...effectiveNext,
              session: s ?? effectiveNext.session,
              durationMin: displayDurationMin ?? effectiveNext.durationMin,
              hr: hrTuple ?? effectiveNext.hr,
            } satisfies NextSession
          }
          profile={profile}
          workouts={workouts}
          onClose={() => setSessionModalOpen(false)}
          onSaved={onSaved}
          onScheduleChanged={() => {
            setLocalScheduleTick((t) => t + 1);
            onScheduleChanged?.();
          }}
        />
      )}

      {/* 3. Panduan Singkat (flat divider list, tanpa nested cards) */}
      <section aria-label="Panduan singkat latihan" className="rounded-2xl border border-white/[0.08] bg-[#151518] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen size={15} strokeWidth={1.75} className="text-zinc-400" aria-hidden />
            <h2 className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Panduan Singkat
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('program')}
            className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-zinc-300 transition hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span>Susun Program</span>
            <ChevronRight size={13} strokeWidth={1.75} aria-hidden />
          </button>
        </div>

        <ol className="mt-2 divide-y divide-white/[0.08] text-xs leading-relaxed text-zinc-300">
          <li className="flex items-start gap-3 py-2.5">
            <span className="font-mono text-xs font-bold tabular-nums text-zinc-400">01</span>
            <span>
              <strong className="font-semibold text-zinc-100">Patokan HR (detak jantung):</strong> jadikan zona detak jantung patokan utama intensitas, bukan sekadar mengejar kecepatan.
            </span>
          </li>
          <li className="flex items-start gap-3 py-2.5">
            <span className="font-mono text-xs font-bold tabular-nums text-zinc-400">02</span>
            <span>
              <strong className="font-semibold text-zinc-100">Easy &amp; Long Run:</strong> pertahankan ritme santai sehingga Anda tetap bisa berbicara lancar saat berlari.
            </span>
          </li>
          <li className="flex items-start gap-3 pt-2.5">
            <span className="font-mono text-xs font-bold tabular-nums text-zinc-400">03</span>
            <span>
              <strong className="font-semibold text-zinc-100">Pisahkan sesi cepat:</strong> sisipkan hari mudah atau istirahat di antara sesi cepat dan <em>Long Run</em>.
            </span>
          </li>
        </ol>
      </section>

      {/* Peringatan Sepatu Aus (hanya tampil bila ada) */}
      {warningShoes.length > 0 && (
        <section
          aria-label="Peringatan sepatu aus"
          className="rounded-2xl border border-amber-400/30 bg-[#151518] p-4 sm:p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle size={15} strokeWidth={1.75} className="text-amber-400" aria-hidden />
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                Peringatan Sepatu
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('profil')}
              className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-zinc-300 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span>Kelola</span>
              <ArrowRight size={13} strokeWidth={1.75} aria-hidden />
            </button>
          </div>

          <ul className="mt-2 divide-y divide-white/[0.08]">
            {warningShoes.map((item) => (
              <li
                key={item.shoe.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Footprints size={14} strokeWidth={1.75} className="shrink-0 text-amber-400" aria-hidden />
                  <span className="truncate font-medium text-white">{item.shoe.name}</span>
                </div>
                <div className="flex items-center gap-2.5 tabular-nums">
                  <span className="font-mono text-zinc-400">
                    {dec(item.totalKm, 0)}/{dec(item.shoe.maxKm, 0)} km ({Math.round(item.pct)}%)
                  </span>
                  <span className={`text-[11px] font-semibold ${item.status === 'replace' ? 'text-rose-400' : 'text-amber-300'}`}>
                    {item.status === 'replace' ? 'Ganti' : 'Aus'}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
