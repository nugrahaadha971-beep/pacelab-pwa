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
  RefreshCw,
  Sparkles,
  Trophy,
  Upload,
  Watch,
} from 'lucide-react';
import type { AppTab } from '../App';
import type { StatistikSubTab } from './Statistik';
import type { UserProfile, Workout } from '../analytics/types';
import {
  calcDailyReadinessV2,
  calcWorkloadMetricsV2,
  loadDailySleepCondition,
  saveDailySleepCondition,
  SLEEP_CONDITION_OPTIONS,
  type SleepCondition,
} from '../analytics/engineV2';
import { predictAllStandardDistancesFrom5K } from '../analytics/racePrediction';
import { DAY_MS } from '../analytics/workload';
import { stripMarkdown } from '../analytics/raceDayAnalyzer';
import { backupOverdue } from '../db/backupReminder';
import { formatHrWithZone, resolveMaxHr, ZONE_LABEL, zoneRestingHr } from '../plans/hrZones';
import { formatDateId, isoFromRaceTs, remaining } from '../plans/schedule';
import {
  calcScheduleAdherence,
  resolveScheduleItems,
  syncMissedSchedules,
} from '../plans/scheduleAdherence';
import {
  applySleepAdjustmentToTodayState,
  downgradeTodaySessionToEasyState,
  loadScheduleState,
  syncMissedScheduleInStore,
} from '../plans/scheduleStore';
import {
  adjustSessionForSleep,
  isSleepAdjustmentSynced,
  SLEEP_MODERATE_NOTE,
  SLEEP_PENDEK_NOTE,
} from '../plans/sleepScheduleAdaptation';
import { fmtPace } from '../plans/pace';
import {
  loadRaceChecklist,
  saveRaceChecklist,
  type RaceDayPhase,
  type RaceDayState,
} from '../plans/raceDay';
import { calcAllShoesMileage, loadShoes } from '../plans/shoeStore';
import { fmtHms, todayStr } from './format';
import { nextSession, type NextSession } from './nextSession';
import RaceDayView from './RaceDayView';
import RacePredictionModal from './RacePredictionModal';
import ScheduleSessionModal from './ScheduleSessionModal';
import { KIND_LABEL } from './sessionMeta';
import SessionNotesCard from './SessionNotesCard';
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

const KIND_ACCENT: Record<string, string> = {
  recovery: 'text-[#BEF264]',
  long: 'text-sky-400',
  speed: 'text-rose-400',
  race: 'text-amber-400',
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
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [raceModalOpen, setRaceModalOpen] = useState(false);
  const now = Date.now();
  const todayIso = todayStr(now);
  const raceIso = profile.targetRaceDate > 0 ? isoFromRaceTs(profile.targetRaceDate) : null;
  const checklistKey = raceIso ?? 'calculator';
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(() =>
    loadRaceChecklist(checklistKey),
  );
  const [sleepCondition, setSleepCondition] = useState<SleepCondition | null>(() =>
    loadDailySleepCondition(todayIso),
  );
  const [downgradeNotice, setDowngradeNotice] = useState<string | null>(null);

  useEffect(() => {
    setSleepCondition(loadDailySleepCondition(todayIso));
  }, [todayIso]);

  useEffect(() => {
    setCheckedMap(loadRaceChecklist(checklistKey));
  }, [checklistKey]);

  useEffect(() => {
    const res = syncMissedScheduleInStore(profile, workouts, todayIso, Date.now());
    if (res.changed) {
      onScheduleChanged?.();
    }
  }, [profile, workouts, todayIso, scheduleVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const programSummary = useMemo(() => {
    const st = loadScheduleState();
    const items = syncMissedSchedules(
      resolveScheduleItems(profile, workouts, st, todayIso, now),
      todayIso,
      workouts,
      st.done,
    );
    return calcScheduleAdherence(items, { todayIso });
  }, [profile, workouts, todayIso, scheduleVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const next = nextSession(profile, workouts, now);

  const workloadV2 = useMemo(
    () => calcWorkloadMetricsV2(workouts, profile, now),
    [workouts, profile], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const dailyReadiness = useMemo(
    () =>
      calcDailyReadinessV2({
        dateIso: todayIso,
        sleepCondition,
        workloadV2,
        workouts,
        todaySession: next?.isToday ? next.session : null,
        profile,
        now,
      }),
    [todayIso, sleepCondition, workloadV2, workouts, next, profile], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const scheduleState = useMemo(
    () => loadScheduleState(),
    [scheduleVersion], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const handleSelectSleep = (cond: SleepCondition) => {
    setSleepCondition(cond);
    saveDailySleepCondition(todayIso, cond);
    const current = loadScheduleState();
    const res = applySleepAdjustmentToTodayState(
      current,
      todayIso,
      cond,
      next?.isToday ? next.session : null,
      profile,
      workouts,
    );
    if (res.changed) {
      onScheduleChanged?.();
    }
    setDowngradeNotice(
      cond === 'cukup' && current.sleepBaselines?.[todayIso]
        ? 'Target latihan hari ini dikembalikan ke 100% rencana asli.'
        : null,
    );
  };

  const handleApplySleepToSchedule = () => {
    const effectiveCond: SleepCondition = sleepCondition ?? 'cukup';
    saveDailySleepCondition(todayIso, effectiveCond);
    const current = loadScheduleState();
    const res = applySleepAdjustmentToTodayState(
      current,
      todayIso,
      effectiveCond,
      next?.isToday ? next.session : null,
      profile,
      workouts,
    );
    if (res.changed) {
      onScheduleChanged?.();
    }
    setDowngradeNotice(
      effectiveCond === 'cukup'
        ? 'Jadwal hari ini dipulihkan ke target asli 100%.'
        : effectiveCond === 'kurang'
          ? 'Penyesuaian moderat (-20% volume, target HR -5 bpm) tersinkron ke Jadwal & Garmin.'
          : 'Mode Pemulihan Z1 (maks 20 mnt · 125–138 bpm) tersinkron ke Jadwal & Garmin.',
    );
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
    setDowngradeNotice('Jadwal hari ini diturunkan ke Recovery / Easy Run Z1–Z2 (25 mnt).');
    onScheduleChanged?.();
  };

  const handleToggleGarminCheck = (id: string) => {
    setCheckedMap((prev) => {
      const nextMap = { ...prev, [id]: !prev[id] };
      saveRaceChecklist(checklistKey, nextMap);
      return nextMap;
    });
  };

  const unifiedPredictions = useMemo(
    () =>
      predictAllStandardDistancesFrom5K(workouts, {
        targetSeconds: profile.targetTimeSec > 0 ? profile.targetTimeSec : undefined,
        now,
      }),
    [workouts, profile.targetTimeSec], // eslint-disable-line react-hooks/exhaustive-deps
  );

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

  const baseSessionToday =
    next?.isToday && next.session
      ? scheduleState.sleepBaselines?.[todayIso]?.original ?? next.session
      : next?.session;

  const sleepSynced =
    next?.isToday && next.session
      ? isSleepAdjustmentSynced(scheduleState, todayIso, sleepCondition, next.session)
      : true;

  const sleepPreview = useMemo(() => {
    if (!next?.isToday || !baseSessionToday || !sleepCondition) return null;
    if (sleepSynced) return null;
    return adjustSessionForSleep({
      session: baseSessionToday,
      sleepCondition,
      profile,
      workouts,
    });
  }, [next?.isToday, baseSessionToday, sleepCondition, sleepSynced, profile, workouts]);

  const s = sleepPreview ? sleepPreview.session : next?.session;
  const activeSleepApplied: SleepCondition | null =
    next?.isToday && s
      ? scheduleState.sleepBaselines?.[todayIso]?.appliedSleep ??
        (sleepCondition === 'kurang' || sleepCondition === 'pendek' ? sleepCondition : null)
      : null;

  const showName = s && s.name && s.kind !== 'race' && !['Easy Run', 'Long Run'].includes(s.name);
  const rawTitle = s
    ? s.convertedFrom || s.test === 'maf'
      ? s.name
      : `${KIND_LABEL[s.kind]}${showName ? ` · ${s.name}` : ''}`
    : '';
  const sessionTitle = rawTitle ? stripMarkdown(rawTitle) : '';

  const dateText =
    next && s
      ? next.isToday
        ? `Hari ini · ${formatDateId(s.date)}`
        : next.dayLabel === 'Besok'
          ? `Besok · ${formatDateId(s.date)}`
          : formatDateId(s.date)
      : '';

  const displayDurationMin = s?.adjDurationMin ?? s?.durationMin ?? next?.durationMin ?? null;
  const targetDistanceOrDuration =
    next && s
      ? s.kind === 'race'
        ? profile.targetDistance
        : s.distanceKm != null
          ? `${s.distanceKm.toFixed(1)} km${displayDurationMin != null ? ` · ${Math.round(displayDurationMin)} mnt` : ''}`
          : displayDurationMin != null
            ? `${Math.round(displayDurationMin)} mnt`
            : 'Sesuai jadwal'
      : '–';

  const maxHr = resolveMaxHr(profile, workouts);
  const hrTuple: [number, number] | null =
    next && s
      ? s.hr
        ? [s.hr[0], s.hr[1]]
        : next.hr
          ? [next.hr[0], next.hr[1]]
          : null
      : null;
  const formattedHr = next && s ? formatHrWithZone(hrTuple, s.zone, maxHr, zoneRestingHr(profile)) : null;

  const targetHrText =
    next && s
      ? formattedHr
        ? formattedHr
        : s.zone
          ? ZONE_LABEL[s.zone]
          : 'Isi HR di Profil'
      : '–';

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

  const garminChecklistIds = [
    'garmin_autolap',
    'garmin_pace_alert',
    'garmin_cadence_alert',
    'garmin_corral_warmup',
  ] as const;
  const garminDoneCount = garminChecklistIds.filter((id) => Boolean(checkedMap[id])).length;

  const { base5K: base5kPred, byDistance: unifiedByDistance } = unifiedPredictions;
  const pred5k = unifiedByDistance['5K'];
  const pred10k = unifiedByDistance['10K'];
  const activeStdKey =
    profile.targetDistance === '5K' ||
    profile.targetDistance === '10K' ||
    profile.targetDistance === '21.1K' ||
    profile.targetDistance === '42.2K'
      ? profile.targetDistance
      : '5K';
  const activePred = unifiedByDistance[activeStdKey];
  const secondaryKey = activeStdKey === '10K' ? '5K' : '10K';
  const secondaryPred = unifiedByDistance[secondaryKey];
  const hasRacePred = base5kPred.hasData && activePred.estimatedSec != null;

  return (
    <div className="space-y-4 pb-28 md:pb-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <ScreenHeader title="Hari Ini" subtitle="Ringkasan target, jadwal berikutnya & catatan lari" />
        <button
          type="button"
          onClick={onOpenCatat}
          className="inline-flex min-h-[48px] w-full shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[#C6FF00] px-5 font-display text-sm font-extrabold text-[#09090B] shadow-[0_0_24px_rgba(198,255,0,0.2)] transition duration-150 hover:bg-[#d4ff33] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6FF00] focus-visible:ring-offset-2 focus-visible:ring-offset-[#09090B] sm:w-auto"
        >
          <Upload size={17} strokeWidth={2.4} aria-hidden />
          <span>Upload .FIT / Catat Lari</span>
        </button>
      </div>

      {isActualRaceDay && (
        <section
          aria-label="Kembali ke Mode Hari H Lomba"
          className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[#BEF264]/30 bg-[#BEF264]/[0.08] px-4 py-3.5"
        >
          <p className="text-xs font-semibold text-zinc-100 sm:text-sm">
            Hari ini adalah Hari H target <strong className="text-[#BEF264]">{profile.targetDistance}</strong>.
          </p>
          <button
            type="button"
            onClick={onEnterRaceView}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#BEF264] px-4 text-xs font-extrabold text-[#111312] transition hover:bg-[#d4f98a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <Flag size={14} strokeWidth={2.4} aria-hidden />
            <span>Buka Mode Hari H</span>
          </button>
        </section>
      )}

      {backupOverdue(workouts.length, now) && (
        <section
          aria-label="Pengingat cadangan data"
          className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-sky-400/25 bg-sky-400/[0.07] px-4 py-3.5"
        >
          <p className="text-xs leading-relaxed text-zinc-200 sm:text-sm">
            Terakhir mencadangkan &gt; 14 hari lalu. Buka <strong className="text-white">Profil → Cadangan</strong>.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('profil')}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-2xl border border-sky-400/35 bg-sky-400/15 px-3.5 text-xs font-bold text-sky-300 transition hover:bg-sky-400/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <span>Buka Profil</span>
            <ArrowRight size={13} aria-hidden />
          </button>
        </section>
      )}

      {/* 1. Ringkasan Target & Progres Singkat */}
      <section aria-label="Ringkasan target dan progres singkat" className="sport-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-white">Target & Progres 7 Hari</h2>
          <span className="font-mono text-xs tabular-nums text-zinc-400">
            {last7Runs.length} sesi tercatat
          </span>
        </div>

        <dl className="mt-3 grid grid-cols-3 gap-2.5">
          <div className="sport-subcard p-3 sm:p-3.5">
            <dt className="text-[11px] font-medium text-zinc-400">Target Lomba</dt>
            <dd className="mt-1 font-mono text-base font-extrabold tabular-nums text-white sm:text-xl">
              {profile.targetDistance}
            </dd>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
              {fmtHms(profile.targetTimeSec)}
            </div>
          </div>

          <div className="sport-subcard p-3 sm:p-3.5">
            <dt className="text-[11px] font-medium text-zinc-400">Hitung Mundur</dt>
            <dd className="mt-1 font-mono text-base font-extrabold tabular-nums text-[#BEF264] sm:text-xl">
              {countdownText}
            </dd>
            <div className="mt-0.5 truncate text-[11px] tabular-nums text-zinc-400">
              {countdownHint}
            </div>
          </div>

          <div className="sport-subcard p-3 sm:p-3.5">
            <dt className="text-[11px] font-medium text-zinc-400">Jarak 7 Hari</dt>
            <dd className="mt-1 font-mono text-base font-extrabold tabular-nums text-sky-400 sm:text-xl">
              {dec(km7, 1)} <span className="font-sans text-xs font-semibold text-zinc-400">km</span>
            </dd>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
              {last7Runs.length} sesi lari
            </div>
          </div>
        </dl>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenStatistik('analitik')}
            className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-2xl border border-white/10 bg-[#18181D] px-4 text-xs font-bold text-zinc-100 transition hover:border-white/25 hover:text-white active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <span>Detail Analitik →</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenStatistik('riwayat')}
            className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-2xl border border-white/10 bg-[#18181D] px-4 text-xs font-bold text-zinc-100 transition hover:border-white/25 hover:text-white active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <span>Lihat Riwayat →</span>
          </button>
          {!isActualRaceDay && (
            <button
              type="button"
              onClick={onStartRacePreview}
              className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-2xl border border-[#BEF264]/30 bg-[#BEF264]/10 px-4 text-xs font-bold text-[#BEF264] transition hover:border-[#BEF264]/50 hover:bg-[#BEF264]/15 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <Flag size={13} aria-hidden />
              <span>Pratinjau Hari H</span>
            </button>
          )}
        </div>
      </section>

      {/* 2. Jadwal Singkat (Latihan Berikutnya) */}
      <section
        aria-label="Jadwal latihan berikutnya"
        role={next && s ? 'button' : undefined}
        tabIndex={next && s ? 0 : undefined}
        onClick={next && s ? () => setSessionModalOpen(true) : undefined}
        onKeyDown={
          next && s
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSessionModalOpen(true);
                }
              }
            : undefined
        }
        className={`relative overflow-hidden rounded-3xl border border-white/10 bg-[#121216] p-5 ${
          next && s
            ? 'cursor-pointer transition hover:border-[#BEF264]/35 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]'
            : ''
        }`}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 rounded-full bg-[#BEF264]/10 blur-3xl"
        />

        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-zinc-400">
            <CalendarDays size={15} className="text-[#BEF264]" aria-hidden />
            <span>Latihan Berikutnya</span>
            <span aria-hidden className="text-zinc-600">·</span>
            <span
              className={`font-mono font-bold tabular-nums ${
                dailyReadiness.readinessTone === 'good'
                  ? 'text-[#BEF264]'
                  : dailyReadiness.readinessTone === 'warn'
                    ? 'text-amber-300'
                    : 'text-rose-400'
              }`}
            >
              Kesiapan {dailyReadiness.readinessScorePct}% ({dailyReadiness.readinessLabel})
            </span>
          </div>
          {next ? (
            <span className={`text-xs font-semibold ${next.isToday ? 'text-[#BEF264]' : 'text-zinc-400'}`}>
              {dateText}
            </span>
          ) : null}
        </div>

        {/* Pemilih Kondisi Tidur / Pemulihan Hari Ini (Lokal-First) */}
        <div
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="relative mt-3 rounded-2xl border border-white/[0.08] bg-[#18181D]/85 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-300">
              <Moon size={13} className="text-sky-400" aria-hidden />
              <span>Kondisi Tidur / Pemulihan Hari Ini</span>
            </span>
            {dailyReadiness.hoursSinceLastHard != null && (
              <span className="font-mono tabular-nums text-zinc-400">
                Jeda sesi berat: {dailyReadiness.hoursSinceLastHard} jam
              </span>
            )}
          </div>
          <div
            role="radiogroup"
            aria-label="Kondisi Tidur Hari Ini"
            className="mt-2 grid grid-cols-3 gap-1.5"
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
                  className={`min-h-[44px] rounded-xl border px-2 py-1.5 text-center text-[11px] font-bold leading-tight transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                    selected
                      ? opt.id === 'pendek'
                        ? 'border-rose-400/70 bg-rose-500/20 text-rose-200'
                        : opt.id === 'kurang'
                          ? 'border-amber-400/70 bg-amber-400/20 text-amber-200'
                          : 'border-[#BEF264]/70 bg-[#BEF264]/20 text-[#BEF264]'
                      : 'border-white/10 bg-[#121216] text-zinc-300 hover:border-white/25 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Peringatan Beban Tinggi (EWMA ACWR > 1.35) saat tidur tidak dalam mode pemulihan otomatis */}
        {dailyReadiness.shouldDowngrade &&
          next?.isToday &&
          next.session &&
          dailyReadiness.ewmaAcwr != null &&
          dailyReadiness.ewmaAcwr > 1.35 &&
          activeSleepApplied !== 'pendek' && (
          <div
            role="alert"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            className="relative mt-3 space-y-2.5 rounded-2xl border border-rose-500/45 bg-rose-950/35 p-3.5 text-xs"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-rose-400" aria-hidden />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-display text-xs font-extrabold text-white">
                  {dailyReadiness.downgradeTitle}
                </p>
                <p className="leading-relaxed text-rose-100">
                  {dailyReadiness.downgradeMessage}
                </p>
                <p className="text-[11px] text-rose-200/80">
                  Pemicu: {dailyReadiness.downgradeReasons.join(' · ')}.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDowngradeToday}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#BEF264] px-3.5 font-display text-xs font-extrabold text-[#09090B] transition hover:bg-[#d4f98a] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] sm:w-auto"
            >
              <Sparkles size={14} aria-hidden />
              <span>Turunkan ke Recovery / Easy Run Z1–Z2 (25 mnt)</span>
            </button>
          </div>
        )}

        {downgradeNotice && (
          <p
            role="status"
            onClick={(e) => e.stopPropagation()}
            className="relative mt-3 rounded-2xl border border-[#BEF264]/35 bg-[#BEF264]/10 px-3.5 py-2 text-xs font-semibold text-[#BEF264]"
          >
            {downgradeNotice}
          </p>
        )}

        {next && s ? (
          <>
            <div className="relative mt-3 flex items-start justify-between gap-3">
              <h2 className="font-display text-xl font-bold leading-tight tracking-tight sm:text-2xl">
                <span className={KIND_ACCENT[s.kind] ?? 'text-[#BEF264]'}>{sessionTitle}</span>
              </h2>
              <span className="inline-flex shrink-0 items-center gap-0.5 pt-0.5 text-xs font-semibold text-[#BEF264]">
                <span>Panduan &amp; Input</span>
                <ChevronRight size={14} aria-hidden />
              </span>
            </div>

            <dl className="relative mt-3.5 grid grid-cols-2 gap-2.5">
              <div className="sport-subcard p-3 sm:p-3.5">
                <dt className="text-[11px] font-medium text-zinc-400">Target Jarak / Durasi</dt>
                <dd className="mt-1 font-mono text-base font-extrabold tabular-nums text-sky-400 sm:text-lg">
                  {targetDistanceOrDuration}
                </dd>
              </div>

              <div className="sport-subcard p-3 sm:p-3.5">
                <dt className="text-[11px] font-medium text-zinc-400">Target HR</dt>
                <dd
                  className={`mt-1 font-mono text-base font-extrabold tabular-nums sm:text-lg ${
                    hrTuple ? 'text-[#BEF264]' : 'text-zinc-300'
                  }`}
                >
                  {targetHrText}
                </dd>
              </div>
            </dl>

            {/* Badge Penyesuaian Otomatis Kondisi Tidur & Sinkronisasi Jadwal / Garmin */}
            {next.isToday && s.kind !== 'race' && (activeSleepApplied === 'kurang' || activeSleepApplied === 'pendek' || !sleepSynced) && (
              <div
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
                className={`relative mt-3 flex flex-col gap-2.5 rounded-2xl border p-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
                  activeSleepApplied === 'pendek'
                    ? 'border-sky-400/35 bg-sky-500/[0.08] text-sky-100'
                    : 'border-amber-400/35 bg-amber-400/[0.08] text-amber-100'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-extrabold uppercase tracking-wider ${
                        activeSleepApplied === 'pendek'
                          ? 'border-sky-400/40 bg-sky-400/15 text-sky-300'
                          : 'border-amber-400/40 bg-amber-400/15 text-amber-300'
                      }`}
                    >
                      {activeSleepApplied === 'pendek'
                        ? 'Mode Pemulihan Z1'
                        : 'Adaptasi Tidur -20%'}
                    </span>
                    {sleepSynced && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#BEF264]">
                        <CheckCircle2 size={12} aria-hidden />
                        <span>Jadwal &amp; Garmin tersinkron</span>
                      </span>
                    )}
                  </div>
                  <p className="leading-relaxed text-zinc-200">
                    {activeSleepApplied === 'pendek'
                      ? SLEEP_PENDEK_NOTE
                      : SLEEP_MODERATE_NOTE}
                  </p>
                </div>

                {!sleepSynced && (
                  <button
                    type="button"
                    onClick={handleApplySleepToSchedule}
                    className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#BEF264] px-3 text-xs font-extrabold text-[#09090B] transition hover:bg-[#d4f98a] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                  >
                    <RefreshCw size={13} aria-hidden />
                    <span>Terapkan ke Jadwal Hari Ini</span>
                  </button>
                )}
              </div>
            )}

            <SessionNotesCard
              notes={s.note ?? (s as { notes?: string }).notes}
              className="relative mt-3"
            />
          </>
        ) : (
          <div className="relative mt-3 rounded-2xl border border-dashed border-white/10 bg-[#18181D]/60 p-4">
            <p className="text-sm font-semibold text-zinc-100">Belum ada jadwal latihan aktif</p>
            <p className="mt-1 text-xs text-zinc-400">
              Susun jadwal mandiri atau pilih preset 80:20 di tab Jadwal.
            </p>
          </div>
        )}

        {/* Strip Ringkas Progres & Kepatuhan Program */}
        <div
          onClick={(e) => {
            e.stopPropagation();
            onNavigate('program');
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              onNavigate('program');
            }
          }}
          aria-label="Buka progres dan peta minggu program di tab Jadwal"
          className="relative mt-3.5 rounded-2xl border border-white/10 bg-[#18181D]/80 px-3.5 py-2.5 transition hover:border-white/20 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-zinc-300">
              {programSummary.totalProgramSessions > 0 ? (
                <>
                  Progres Program:{' '}
                  <span className="font-mono font-extrabold tabular-nums text-[#BEF264]">
                    {programSummary.overallProgressPct}%
                  </span>{' '}
                  <span className="font-mono tabular-nums text-zinc-300">
                    ({Number.isInteger(programSummary.completedTotal)
                      ? programSummary.completedTotal
                      : programSummary.completedTotal.toFixed(1).replace('.', ',')}
                    /{programSummary.totalProgramSessions} sesi)
                  </span>
                </>
              ) : (
                'Progres Program: Belum ada sesi'
              )}
            </span>

            {programSummary.totalProgramSessions > 0 && (
              <span
                className={`font-mono text-[11px] font-bold tabular-nums ${
                  programSummary.dueSessionsCount === 0 || programSummary.adherencePct >= 80
                    ? 'text-[#BEF264]'
                    : programSummary.adherencePct >= 60
                      ? 'text-amber-400'
                      : 'text-rose-400'
                }`}
              >
                Kepatuhan {programSummary.adherencePct}%
              </span>
            )}
          </div>

          <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-[#27272E]">
            {programSummary.totalProgramSessions > 0 && (
              <>
                {programSummary.completedCount > 0 && (
                  <div
                    className="h-full bg-[#BEF264] transition-all duration-500"
                    style={{
                      width: `${(programSummary.completedCount / programSummary.totalProgramSessions) * 100}%`,
                    }}
                  />
                )}
                {programSummary.rescheduledCount > 0 && (
                  <div
                    className="h-full bg-amber-400 transition-all duration-500"
                    style={{
                      width: `${(programSummary.rescheduledCount / programSummary.totalProgramSessions) * 100}%`,
                    }}
                  />
                )}
                {programSummary.missedCount > 0 && (
                  <div
                    className="h-full bg-rose-500 transition-all duration-500"
                    style={{
                      width: `${(programSummary.missedCount / programSummary.totalProgramSessions) * 100}%`,
                    }}
                  />
                )}
              </>
            )}
          </div>
        </div>

        <div className="relative mt-4 flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="primary"
            block={false}
            onClick={(e) => {
              e.stopPropagation();
              onNavigate('program');
            }}
            className="gap-2"
          >
            <span className="whitespace-nowrap">Atur / Lihat Jadwal →</span>
          </Button>
          {next && s && (
            <span className="text-[11px] font-medium text-zinc-400">
              Ketuk kartu untuk panduan &amp; input hasil
            </span>
          )}
        </div>
      </section>

      {next && (
        <ScheduleSessionModal
          open={sessionModalOpen}
          next={
            {
              ...next,
              session: s ?? next.session,
              durationMin: displayDurationMin ?? next.durationMin,
              hr: hrTuple ?? next.hr,
            } satisfies NextSession
          }
          profile={profile}
          workouts={workouts}
          onClose={() => setSessionModalOpen(false)}
          onSaved={onSaved}
          onScheduleChanged={onScheduleChanged}
        />
      )}

      {/* Kartu Ringkas PREDIKSI LOMBA (Buka Pop-Up Modal Lengkap) */}
      <section
        aria-label="Prediksi waktu lomba, kalkulator pacing, dan checklist Garmin"
        role="button"
        tabIndex={0}
        onClick={() => setRaceModalOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setRaceModalOpen(true);
          }
        }}
        className="sport-card cursor-pointer space-y-3 p-5 transition duration-150 hover:border-[#BEF264]/40 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Trophy size={16} className="text-[#BEF264]" aria-hidden />
            <h2 className="font-display text-sm font-extrabold tracking-wide text-white sm:text-base">
              PREDIKSI LOMBA
            </h2>
            {hasRacePred && (
              <span
                className={`text-[11px] font-bold ${
                  base5kPred.confidence === 'tinggi'
                    ? 'text-[#BEF264]'
                    : base5kPred.confidence === 'sedang'
                      ? 'text-sky-400'
                      : 'text-amber-300'
                }`}
              >
                Keyakinan: {base5kPred.confidenceLabel}
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-0.5 text-xs font-bold text-[#BEF264]">
            <span>Detail &amp; Pacing ›</span>
          </span>
        </div>

        {hasRacePred ? (
          <div className="grid grid-cols-2 gap-2.5">
            <div className="sport-subcard border-[#BEF264]/25 p-3">
              <div className="font-mono text-base font-extrabold tabular-nums text-[#BEF264] sm:text-lg">
                {activeStdKey} · {activePred.estimatedFormatted}
              </div>
              <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-300">
                {activePred.estimatedPaceSecPerKm != null
                  ? `Pace ${fmtPace(activePred.estimatedPaceSecPerKm)} /km`
                  : '–'}
                {base5kPred.vdotScore != null ? ` · VDOT ${dec(base5kPred.vdotScore, 1)}` : ''}
              </div>
            </div>

            <div className="sport-subcard p-3">
              <div className="font-mono text-base font-extrabold tabular-nums text-sky-400 sm:text-lg">
                {secondaryKey} · {secondaryPred.estimatedFormatted ?? pred10k.estimatedFormatted ?? pred5k.estimatedFormatted ?? '–'}
              </div>
              <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
                {secondaryPred.estimatedPaceSecPerKm != null
                  ? `Pace ${fmtPace(secondaryPred.estimatedPaceSecPerKm)} /km`
                  : 'Simulasi jarak lomba'}
              </div>
            </div>
          </div>
        ) : (
          <div className="sport-subcard p-3.5">
            <p className="text-xs font-semibold text-zinc-200">
              Belum ada segmen lari aktif ≥ 1,5 km dalam 42 hari terakhir
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              Ketuk untuk simulasi target split negatif &amp; checklist jam Garmin.
            </p>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-xs text-zinc-300">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Watch size={13} className="shrink-0 text-[#BEF264]" aria-hidden />
            <span>
              Checklist Garmin:{' '}
              <strong className="font-mono font-bold tabular-nums text-[#BEF264]">
                {garminDoneCount}/4 Siap
              </strong>{' '}
              · Ketuk untuk simulasi pacing
            </span>
          </span>
        </div>
      </section>

      <RacePredictionModal
        open={raceModalOpen}
        onClose={() => setRaceModalOpen(false)}
        profile={profile}
        workouts={workouts}
        checklistKey={checklistKey}
        checkedMap={checkedMap}
        onToggleCheck={handleToggleGarminCheck}
      />

      {/* 3. Panduan Singkat */}
      <section aria-label="Panduan singkat latihan" className="sport-card p-5">
        <div className="flex items-center gap-2">
          <BookOpen size={16} className="text-sky-400" aria-hidden />
          <h2 className="font-display text-base font-bold text-white">Panduan Singkat</h2>
        </div>

        <ol className="mt-3 space-y-2.5 text-xs leading-relaxed text-zinc-300 sm:text-sm">
          <li className="flex items-start gap-2.5 rounded-2xl border border-white/[0.06] bg-[#18181D]/60 px-3.5 py-2.5">
            <span className="font-mono text-xs font-extrabold text-[#BEF264]">01</span>
            <span>
              Prinsip <em>HR-First</em>: jadikan zona detak jantung sebagai patokan utama intensitas, bukan sekadar mengejar kecepatan.
            </span>
          </li>
          <li className="flex items-start gap-2.5 rounded-2xl border border-white/[0.06] bg-[#18181D]/60 px-3.5 py-2.5">
            <span className="font-mono text-xs font-extrabold text-sky-400">02</span>
            <span>
              <em>Easy &amp; Long Run</em> di zona santai: pertahankan ritme nyaman sehingga Anda tetap bisa berbicara lancar saat berlari.
            </span>
          </li>
          <li className="flex items-start gap-2.5 rounded-2xl border border-white/[0.06] bg-[#18181D]/60 px-3.5 py-2.5">
            <span className="font-mono text-xs font-extrabold text-rose-400">03</span>
            <span>
              <em>Speed / Interval</em> dipisah dari <em>Long Run</em>: sisipkan hari mudah atau istirahat di antaranya agar otot pulih optimal.
            </span>
          </li>
        </ol>

        <div className="mt-4">
          <button
            type="button"
            onClick={() => onNavigate('program')}
            className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-2xl border border-[#BEF264]/35 bg-[#BEF264]/10 px-4 text-xs font-bold text-[#BEF264] transition hover:border-[#BEF264]/55 hover:bg-[#BEF264]/15 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <span>Pelajari & Susun Program →</span>
          </button>
        </div>
      </section>

      {/* Peringatan Sepatu Aus (hanya tampil bila ada) */}
      {warningShoes.length > 0 && (
        <section
          aria-label="Peringatan sepatu aus"
          className="rounded-3xl border border-amber-400/30 bg-amber-400/[0.07] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle size={16} className="text-amber-400" aria-hidden />
              <h2 className="font-display text-sm font-bold text-amber-100">Peringatan Sepatu Lari</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('profil')}
              className="inline-flex min-h-[36px] items-center gap-1 text-xs font-bold text-[#BEF264] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <span>Kelola di Profil</span>
              <ArrowRight size={13} aria-hidden />
            </button>
          </div>

          <ul className="mt-3 space-y-2">
            {warningShoes.map((item) => (
              <li
                key={item.shoe.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#121216]/90 px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Footprints size={14} className="shrink-0 text-amber-400" aria-hidden />
                  <span className="truncate font-semibold text-white">{item.shoe.name}</span>
                </div>
                <div className="flex items-center gap-2.5 tabular-nums">
                  <span className="font-mono text-zinc-300">
                    {dec(item.totalKm, 0)} / {dec(item.shoe.maxKm, 0)} km ({Math.round(item.pct)}%)
                  </span>
                  <span className={`text-xs font-bold ${item.status === 'replace' ? 'text-rose-400' : 'text-amber-400'}`}>
                    {item.status === 'replace' ? 'Perlu Ganti' : 'Hampir Aus'}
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
