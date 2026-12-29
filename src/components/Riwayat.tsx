import { useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, Search, Share2, SlidersHorizontal, Trash2, X, Zap } from 'lucide-react';
import { db } from '../db/database';
import { editWorkout } from '../db/workoutEdit';
import type {
  AppEngineContext,
  CurriculumId,
  PlanSession,
  SessionAnalysis,
  SessionPattern,
  UserProfile,
  Workout,
  WorkoutType,
} from '../engine/index';
import {
  analyzeWorkoutSession,
  applyAcceptedSuggestions,
  applyScheduleState,
  buildAdaptiveSuggestions,
  buildPlan,
  calcWeeklyVolumeKm28,
  calcZoneWeightedTrimpV2,
  completedIds,
  currentVdot,
  customProgramToPlanSessions,
  dayNum,
  defaultWeeklyKmFor,
  detectPatternFromPlanSession,
  distanceToKm,
  evaluateAdaptation,
  fallbackPatternFromWorkoutType,
  flattenPlan,
  fmtPace,
  formatDateId,
  gatherAdaptiveInput,
  isoFromLocal,
  isoFromRaceTs,
  mafHr,
  nearestRow,
  paceSecPerKm,
  PATTERN_FILTER_CHIPS,
  PATTERN_PROFILES,
  predictRaceDistance,
  RACE_KM,
  resolveHrBoundsV2,
  resolveMaxHr,
  resolvePlan,
  selectBestPlan,
  velocityFor,
  ZONE_FRACTION,
  zoneRestingHr,
} from '../engine/index';
import { useAppEngine } from '../hooks/useAppEngineContext';
import { parseDuration } from '../parsers/manual';
import { getActiveCustomProgramId, loadCustomProgramsLocal } from '../storage/customProgramStore';
import { loadK5 } from '../storage/k5Store';
import {
  loadMafAdj,
  loadPlanMode,
  loadScheduleState,
  unlinkDeletedWorkoutState,
} from '../storage/scheduleStore';
import { loadShoes } from '../storage/shoeStore';
import { fmtDate, fmtHms, todayStr } from './format';
import { filterWorkouts, type DistFilter, type PatternFilter, type SourceFilter, type TypeFilter } from './historyFilter';
import { SessionDetailView } from './SessionAnalysisTab';
import ShareRunModal from './ShareRunModal';
import {
  buildHistoryMiniPaceStrip,
  buildWorkoutSplitAnalysis,
  fmtCompactDuration,
  fmtShortWeekdayDate,
  formatWorkoutDisplayTitle,
  type SplitBlockZone,
} from './statistikHelpers';
import { Button, Field, ScreenHeader, SelectField } from './ui';
import ConfirmDialog from './ConfirmDialog';
import Sheet from './Sheet';
import { useDialog } from './useDialog';

const DISTS: DistFilter[] = ['all', '5K', '10K', '21.1K', '42.2K'];
const SOURCES: SourceFilter[] = ['all', 'fit', 'gpx', 'manual'];
const SOURCE_LABEL: Record<SourceFilter, string> = { all: 'Semua', fit: 'File FIT', gpx: 'File GPX', manual: 'Manual' };
const TYPE_LABEL: Record<WorkoutType, string> = {
  easy: 'Easy',
  tempo: 'Tempo',
  interval: 'Interval',
  long_run: 'Long Run',
  race: 'Race',
  walk: 'Jalan Kaki',
};
const TYPE_IDS = Object.keys(TYPE_LABEL) as WorkoutType[];

const BLOCK_GRADIENT: Record<SplitBlockZone, string> = {
  steady: 'from-sky-600 to-sky-400',
  target: 'from-lime-500 to-accent',
  push: 'from-orange-500 to-amber-400',
};

interface Filters { dist: DistFilter; source: SourceFilter; type: TypeFilter }
const NO_FILTER: Filters = { dist: 'all', source: 'all', type: 'all' };

const chip = (on: boolean) =>
  `min-h-[44px] rounded-full border px-4 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
    on ? 'border-accent/50 bg-accent/10 text-accent' : 'border-white/[0.08] bg-[#151518] text-zinc-300 hover:border-white/25'
  }`;

const textareaCls =
  'mt-1 block w-full rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-400 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30';

function buildAnalysisContext(
  profile: UserProfile,
  workouts: Workout[],
  engineCtx?: AppEngineContext | null,
) {
  const now = engineCtx?.now ?? Date.now();
  const todayIso = engineCtx?.todayIso ?? todayStr(now);
  const pred5k =
    engineCtx?.core.prediction5k ??
    predictRaceDistance(workouts, '5K', { weatherCondition: 'cool', now });

  const vd = currentVdot(workouts, now);
  const easyVdot = vd != null ? 60000 / velocityFor(vd, ZONE_FRACTION.easy) : 360;
  const saved = loadK5();
  const k5 = parseDuration(saved ?? (pred5k.estimatedSec != null ? fmtHms(pred5k.estimatedSec) : ''));
  const row = k5 != null ? nearestRow(k5) : null;
  const easyPace = paceSecPerKm('rec', row) ?? easyVdot;

  const maxHr = resolveMaxHr(profile, workouts);
  const restingHr = zoneRestingHr(profile);
  const st = loadScheduleState();
  const planMode = loadPlanMode();
  const mafAdjustment = loadMafAdj();
  const selection =
    engineCtx?.planner.planSelection ??
    selectBestPlan(workouts, profile, {
      now,
      projected5kSec: pred5k.estimatedSec ?? null,
    });
  const baseCurriculum = resolvePlan(planMode, selection);

  const localPrograms = loadCustomProgramsLocal();
  const activeProgId = getActiveCustomProgramId();
  const activeProgram = activeProgId
    ? (localPrograms.find((p) => p.id === activeProgId) ?? null)
    : (localPrograms.find((p) => p.status === 'active') ?? null);

  let plannedSessions: PlanSession[] | undefined;
  let effectiveCurriculum: CurriculumId = baseCurriculum;
  const raceIso = profile.targetRaceDate ? isoFromRaceTs(profile.targetRaceDate) : null;

  if (st.customOnly && (st.customSessions?.length ?? 0) > 0) {
    plannedSessions = [...(st.customSessions ?? [])]
      .map((item) => ({ ...item, date: st.overrides[item.id] ?? item.date }))
      .sort((a, b) => dayNum(a.date) - dayNum(b.date));
    effectiveCurriculum = 'custom';
  } else if (activeProgram && activeProgram.weeks.length > 0) {
    plannedSessions = customProgramToPlanSessions(activeProgram, maxHr, restingHr);
    effectiveCurriculum = 'custom';
  } else if (raceIso) {
    const startWeeklyKm = calcWeeklyVolumeKm28(workouts, now);
    const maxWeeklyKm =
      profile.weeklyTargetKm ?? defaultWeeklyKmFor(profile.targetDistance, profile.customDistanceKm);
    const base = buildPlan({
      raceIso,
      todayIso,
      days: st.days,
      raceName: `${profile.targetDistance} · Hari Lomba`,
      startWeeklyKm,
      maxWeeklyKm,
      easyPaceSecPerKm: easyPace,
      curriculum: baseCurriculum,
      maxHr,
      mafHr: mafHr(profile.age, mafAdjustment),
    });
    const flat = flattenPlan(applyScheduleState(base, st, raceIso));
    const done = completedIds(
      flat,
      new Set(workouts.filter((w) => !w.isUnscheduled && w.workoutType !== 'walk').map((w) => isoFromLocal(w.date))),
      st,
      todayIso,
    );
    const decision =
      engineCtx?.planner.adaptation.decision ??
      evaluateAdaptation(gatherAdaptiveInput(workouts, profile, now).input);
    const effectiveSleepScores = (() => {
      if (!engineCtx) return st.sleepScores;
      const baseScores = { ...(st.sleepScores ?? {}) };
      if (engineCtx.recovery.todaySleep?.score != null) {
        baseScores[todayIso] = engineCtx.recovery.todaySleep.score;
      } else if (!engineCtx.recovery.todaySleep) {
        delete baseScores[todayIso];
      }
      return baseScores;
    })();
    const suggestions = buildAdaptiveSuggestions({
      sessions: flat,
      decision,
      todayIso,
      done,
      sleepScores: effectiveSleepScores,
      hrProfile: { maxHr, restingHr: profile.restingHr, hrMethod: profile.hrMethod },
      decisions: st.adaptationDecisions,
    });
    plannedSessions = applyAcceptedSuggestions(flat, suggestions);
  } else if ((st.customSessions?.length ?? 0) > 0) {
    plannedSessions = [...(st.customSessions ?? [])]
      .map((item) => ({ ...item, date: st.overrides[item.id] ?? item.date }))
      .sort((a, b) => dayNum(a.date) - dayNum(b.date));
    effectiveCurriculum = 'custom';
  }

  const raceKmVal = distanceToKm(profile.targetDistance, profile.customDistanceKm);
  const targetRacePaceSecPerKm =
    profile.targetTimeSec > 0 && raceKmVal > 0 ? profile.targetTimeSec / raceKmVal : null;

  return {
    profile,
    curriculum: effectiveCurriculum,
    mafAdjustment,
    easyPaceSecPerKm: easyPace,
    mafPaceSecPerKm: null,
    targetRacePaceSecPerKm,
    plannedSessions,
    previousWorkouts: workouts,
  };
}

export default function Riwayat({
  profile,
  workouts,
  reload,
  embedded = false,
}: {
  profile: UserProfile;
  workouts: Workout[];
  reload: () => void;
  embedded?: boolean;
}) {
  const [q, setQ] = useState('');
  const [f, setF] = useState<Filters>(NO_FILTER);
  const [activityMode, setActivityMode] = useState<'all' | 'run' | 'walk'>('all');
  const [patternFilter, setPatternFilter] = useState<PatternFilter>('all');
  const [panel, setPanel] = useState(false);
  const [sel, setSel] = useState<Workout | null>(null);
  const [shareTarget, setShareTarget] = useState<Workout | null>(null);
  const [ask, setAsk] = useState<Workout | null>(null);

  const engineCtx = useAppEngine();
  const sorted = useMemo(() => [...workouts].sort((a, b) => b.date - a.date), [workouts]);
  const analysisCtx = useMemo(
    () => buildAnalysisContext(profile, workouts, engineCtx),
    [profile, workouts, engineCtx],
  );
  const analysisByWorkout = useMemo(() => {
    const map = new Map<Workout, SessionAnalysis>();
    for (const w of sorted) {
      map.set(w, analyzeWorkoutSession(w, analysisCtx));
    }
    return map;
  }, [sorted, analysisCtx]);

  const effectiveFilter = useMemo(
    () => ({
      q,
      ...f,
      pattern: patternFilter,
      resolvePattern: (w: Workout) =>
        analysisByWorkout.get(w)?.pattern ?? fallbackPatternFromWorkoutType(w.workoutType),
      ...(activityMode === 'walk'
        ? { type: 'walk' as TypeFilter }
        : activityMode === 'run'
          ? { excludeTypes: ['walk' as WorkoutType] }
          : {}),
    }),
    [q, f, patternFilter, activityMode, analysisByWorkout],
  );
  const list = useMemo(() => filterWorkouts(sorted, effectiveFilter, RACE_KM), [sorted, effectiveFilter]);

  const active: { key: keyof Filters; label: string }[] = [];
  if (f.dist !== 'all') active.push({ key: 'dist', label: f.dist });
  if (f.type !== 'all') active.push({ key: 'type', label: TYPE_LABEL[f.type] });
  if (f.source !== 'all') active.push({ key: 'source', label: SOURCE_LABEL[f.source] });

  const remove = async (w: Workout) => {
    if (w.id == null) return;
    await db.workouts.delete(w.id);
    const remainingWorkouts = await db.workouts.toArray();
    unlinkDeletedWorkoutState(String(w.id), remainingWorkouts);
    setAsk(null);
    setSel(null);
    reload();
  };

  return (
    <div className="space-y-2.5">
      {!embedded && <ScreenHeader title="Riwayat" subtitle="Ketuk sesi untuk melihat blok split atau bagikan kartu PNG" />}

      {/* Search + Filter + Count */}
      <div className="flex items-center gap-2">
        <label className="relative block flex-1">
          <span className="sr-only">Cari sesi</span>
          <Search size={16} strokeWidth={1.75} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            type="search"
            placeholder="Cari sesi atau catatan"
            className="block min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#151518] py-2 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-400 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
          />
        </label>
        <button
          type="button"
          onClick={() => setPanel(true)}
          aria-haspopup="dialog"
          className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#151518] px-3 text-xs font-semibold text-zinc-200 transition hover:border-white/25 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <SlidersHorizontal size={15} strokeWidth={1.75} aria-hidden />
          <span>Filter</span>
          {active.length > 0 && (
            <span className="rounded-full bg-accent px-1.5 font-mono text-[11px] font-extrabold tabular-nums text-[#0C0C0E]">
              {active.length}
            </span>
          )}
        </button>
      </div>

      {/* Filter Pills: Semua | Lari | Jalan (segmen kompak 1 baris) */}
      <div className="flex items-center gap-2">
        <div
          role="group"
          aria-label="Filter jenis aktivitas"
          className="grid flex-1 grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-[#151518] p-1"
        >
          {(
            [
              { id: 'all', label: 'Semua' },
              { id: 'run', label: 'Lari' },
              { id: 'walk', label: 'Jalan' },
            ] as const
          ).map((mode) => {
            const on = activityMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setActivityMode(mode.id);
                  if (mode.id === 'run' && f.type === 'walk') setF({ ...f, type: 'all' });
                  if (mode.id === 'walk' && f.type !== 'all' && f.type !== 'walk') setF({ ...f, type: 'all' });
                }}
                className={`min-h-[44px] rounded-lg px-2 font-display text-xs transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  on
                    ? 'bg-accent font-extrabold text-[#0C0C0E]'
                    : 'font-semibold text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {mode.label}
              </button>
            );
          })}
        </div>
        {sorted.length > 0 && (
          <span
            aria-live="polite"
            className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-zinc-400"
          >
            {list.length} sesi
          </span>
        )}
      </div>

      {/* Horizontal Scroll Chip Pola Sesi (mulus tanpa scrollbar kasar) */}
      <div
        role="group"
        aria-label="Filter pola latihan"
        className="no-scrollbar flex snap-x gap-1.5 overflow-x-auto scroll-smooth py-0.5"
      >
        {PATTERN_FILTER_CHIPS.map((opt) => {
          const on = patternFilter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={on}
              onClick={() => setPatternFilter(opt.id)}
              className={`min-h-[44px] shrink-0 snap-start whitespace-nowrap rounded-full border px-3.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                on
                  ? 'border-accent/50 bg-accent/10 text-accent'
                  : 'border-white/[0.08] bg-[#151518] text-zinc-400 hover:border-white/25 hover:text-zinc-200'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {active.length > 0 && (
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto py-0.5">
          {active.map((a) => (
            <button
              key={a.key}
              type="button"
              onClick={() => setF({ ...f, [a.key]: 'all' })}
              aria-label={`Hapus filter ${a.label}`}
              className="flex min-h-[44px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-accent/40 bg-accent/10 pl-3 pr-2.5 text-xs font-semibold text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {a.label}
              <X size={13} strokeWidth={1.75} aria-hidden />
            </button>
          ))}
          <button
            type="button"
            onClick={() => setF(NO_FILTER)}
            className="min-h-[44px] shrink-0 whitespace-nowrap px-2 text-xs font-medium text-zinc-400 underline hover:text-zinc-200"
          >
            Hapus semua
          </button>
        </div>
      )}

      {sorted.length === 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#151518] p-5 text-sm text-zinc-300">
          Belum ada sesi tercatat. Catat lari atau unggah file <strong className="text-accent">.FIT</strong> dari tab <strong className="text-white">Hari Ini</strong>.
        </div>
      )}

      {sorted.length > 0 && list.length === 0 && (
        <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#151518] p-4 text-sm text-zinc-300">
          <p>Tidak ada sesi yang cocok dengan filter ini.</p>
          <Button variant="secondary" onClick={() => { setQ(''); setF(NO_FILTER); setActivityMode('all'); setPatternFilter('all'); }}>
            Reset filter
          </Button>
        </div>
      )}

      {/* Daftar Kartu Aktivitas Kompak (1 lapis kartu, 4 metrik sejajar, tombol share ikon) */}
      <div className="space-y-2.5 pt-1">
        {list.map((w, i) => {
          const splitInfo = buildWorkoutSplitAnalysis(w);
          const miniStrip = buildHistoryMiniPaceStrip(w, 6);
          const title = formatWorkoutDisplayTitle(w);
          const hasExtraDetail =
            miniStrip.visible ||
            w.laps.length > 0 ||
            (w.intervalLaps?.length ?? 0) > 0 ||
            (w.hrZonePct?.length ?? 0) > 0 ||
            (w.avgCadence != null && w.avgCadence > 0) ||
            (w.elevationGain != null && w.elevationGain > 0) ||
            Boolean(w.note?.trim());
          const sessionAnalysis = analysisByWorkout.get(w);
          const patternChip = sessionAnalysis?.patternChipLabel ?? PATTERN_PROFILES[fallbackPatternFromWorkoutType(w.workoutType)].chipLabel;
          const cmpHeadline = sessionAnalysis?.comparison.headline;
          const cmpTone =
            sessionAnalysis?.comparison.tone === 'good'
              ? 'text-emerald-400'
              : sessionAnalysis?.comparison.tone === 'warn'
                ? 'text-amber-300'
                : 'text-zinc-300';

          return (
            <article
              key={w.id ?? i}
              role="button"
              tabIndex={0}
              onClick={() => setSel(w)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSel(w);
                }
              }}
              className="cursor-pointer space-y-2.5 rounded-2xl border border-white/[0.08] bg-[#151518] p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:border-white/25 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {/* Baris Atas: Tanggal + Tipe + Tombol Share Ikon */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-300">
                    <span className="font-medium tabular-nums">{fmtShortWeekdayDate(w.date)}</span>
                    <span aria-hidden className="text-zinc-500">·</span>
                    <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-xs font-semibold text-zinc-200">
                      {patternChip}
                    </span>
                    {w.isUnscheduled && (
                      <span className="rounded-md border border-accent/35 bg-accent/10 px-1.5 py-0.5 text-xs font-semibold text-accent">
                        Lari Bebas
                      </span>
                    )}
                    <span aria-hidden className="text-zinc-500">·</span>
                    <span className="font-medium text-sky-300">{splitInfo.strategyLabel}</span>
                  </div>
                  <h3 className="mt-1 break-words font-display text-sm font-bold text-white">
                    {title}
                  </h3>
                  {cmpHeadline && (
                    <p className={`mt-0.5 break-words text-xs font-medium ${cmpTone}`}>{cmpHeadline}</p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShareTarget(w);
                  }}
                  aria-label={`Bagikan ${title}`}
                  title="Bagikan kartu sesi"
                  className="-mr-1 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-zinc-400 transition hover:bg-white/[0.06] hover:text-accent active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <Share2 size={17} strokeWidth={1.75} aria-hidden />
                </button>
              </div>

              {/* Baris Bawah: 4 Metrik Sejajar (Jarak | Waktu | Pace | Avg HR) */}
              <div className="grid grid-cols-4 divide-x divide-white/[0.08] border-t border-white/[0.08] pt-2.5 tabular-nums">
                <div className="min-w-0 pr-1.5 sm:pr-2">
                  <p className="truncate font-mono text-[13px] font-extrabold text-white sm:text-sm">
                    {w.distanceKm.toFixed(2)}
                    <span className="ml-0.5 font-sans text-[11px] font-medium text-zinc-400 sm:text-xs">km</span>
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-300">Jarak</p>
                </div>
                <div className="min-w-0 px-1.5 sm:px-2">
                  <p className="truncate font-mono text-[13px] font-extrabold text-white sm:text-sm">
                    {fmtCompactDuration(w.durationSec)}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-300">Waktu</p>
                </div>
                <div className="min-w-0 px-1.5 sm:px-2">
                  <p className="truncate font-mono text-[13px] font-extrabold text-white sm:text-sm">
                    {fmtPace(w.avgPaceSecPerKm)}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-300">Pace</p>
                </div>
                <div className="min-w-0 pl-1.5 sm:pl-2">
                  <p className="truncate font-mono text-[13px] font-extrabold text-rose-400 sm:text-sm">
                    {w.avgHr != null && w.avgHr > 0 ? Math.round(w.avgHr) : '–'}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-300">HR</p>
                </div>
              </div>

              {/* Opsi B: Mini Pace Strip Netral (>= 2 lap asli); sembunyikan total bila 0/1 split */}
              {(miniStrip.visible || hasExtraDetail) && (
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-white/[0.08] pt-2">
                  {miniStrip.visible ? (
                    <div
                      aria-label="Ringkasan split pace"
                      className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-snug text-zinc-200"
                    >
                      {miniStrip.items.map((item, idx) => (
                        <span key={item.key} className="inline-flex items-baseline gap-1 whitespace-nowrap">
                          {idx > 0 && (
                            <span aria-hidden className="mr-0.5 text-zinc-500">·</span>
                          )}
                          <span className="font-sans text-zinc-400">{item.label}</span>
                          <span className="font-mono font-semibold tabular-nums text-zinc-100">
                            {item.paceStr}
                          </span>
                        </span>
                      ))}
                      {miniStrip.overflowCount > 0 && (
                        <span className="inline-flex items-baseline gap-1 whitespace-nowrap text-zinc-400">
                          <span aria-hidden className="text-zinc-500">·</span>
                          <span>+{miniStrip.overflowCount} split</span>
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="flex-1" aria-hidden />
                  )}

                  {hasExtraDetail && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-zinc-300">
                      <span>Detail split</span>
                      <ChevronRight size={13} strokeWidth={1.75} className="text-zinc-400" aria-hidden />
                    </span>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {panel && (
        <FilterPanel
          q={q}
          sorted={sorted}
          initial={f}
          onApply={(next) => { setF(next); setPanel(false); }}
          onClose={() => setPanel(false)}
        />
      )}

      {sel && (
        <DetailModal
          key={sel.id ?? sel.date}
          w={sel}
          allWorkouts={workouts}
          analysisCtx={analysisCtx}
          onClose={() => setSel(null)}
          onOpenShare={() => {
            const target = sel;
            setSel(null);
            setShareTarget(target);
          }}
          onDelete={() => setAsk(sel)}
          onSaved={(updated) => {
            setSel(updated);
            reload();
          }}
        />
      )}

      {shareTarget && (
        <ShareRunModal
          workout={shareTarget}
          profile={profile}
          allWorkouts={workouts}
          onClose={() => setShareTarget(null)}
        />
      )}

      {ask && (
        <ConfirmDialog
          id="hapus-sesi"
          title="Hapus sesi ini?"
          confirmLabel="Hapus"
          onCancel={() => setAsk(null)}
          onConfirm={() => void remove(ask)}
        >
          <p>
            Sesi {fmtDate(ask.date)} ({ask.distanceKm.toFixed(2)} km) akan dihapus permanen dari perangkat ini.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function FilterPanel({ q, sorted, initial, onApply, onClose }: { q: string; sorted: Workout[]; initial: Filters; onApply: (f: Filters) => void; onClose: () => void }) {
  const [d, setD] = useState<Filters>(initial);
  const count = (patch: Partial<Filters>) => filterWorkouts(sorted, { q, ...d, ...patch }, RACE_KM).length;
  const group = (title: string, children: ReactNode) => (
    <div className="mb-4">
      <div className="text-sm font-semibold text-zinc-200">{title}</div>
      <div className="mt-1.5 flex flex-wrap gap-2">{children}</div>
    </div>
  );
  return (
    <Sheet title="Filter" titleId="filter-judul" onClose={onClose}>
      {group('Jarak', DISTS.map((x) => (
        <button key={x} type="button" aria-pressed={d.dist === x} onClick={() => setD({ ...d, dist: x })} className={chip(d.dist === x)}>
          {x === 'all' ? 'Semua' : x} <span className="font-normal opacity-70">({count({ dist: x })})</span>
        </button>
      )))}
      {group('Jenis sesi', (['all', ...TYPE_IDS] as TypeFilter[]).map((x) => (
        <button key={x} type="button" aria-pressed={d.type === x} onClick={() => setD({ ...d, type: x })} className={chip(d.type === x)}>
          {x === 'all' ? 'Semua' : TYPE_LABEL[x]} <span className="font-normal opacity-70">({count({ type: x })})</span>
        </button>
      )))}
      {group('Sumber data', SOURCES.map((x) => (
        <button key={x} type="button" aria-pressed={d.source === x} onClick={() => setD({ ...d, source: x })} className={chip(d.source === x)}>
          {SOURCE_LABEL[x]} <span className="font-normal opacity-70">({count({ source: x })})</span>
        </button>
      )))}
      <div className="grid grid-cols-2 gap-3 pt-2">
        <Button variant="secondary" onClick={() => setD(NO_FILTER)}>Atur ulang</Button>
        <Button onClick={() => onApply(d)}>Tampilkan {count({})} sesi</Button>
      </div>
    </Sheet>
  );
}

const RPE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function maskDuration(raw: string): string {
  const d = raw.replace(/\D/g, '').replace(/^0+/, '').slice(-6);
  if (d === '') return '';
  const p = d.padStart(6, '0');
  return `${p.slice(0, 2)}:${p.slice(2, 4)}:${p.slice(4)}`;
}

function DetailModal({
  w,
  allWorkouts,
  analysisCtx,
  onClose,
  onOpenShare,
  onDelete,
  onSaved,
}: {
  w: Workout;
  allWorkouts: ReadonlyArray<Workout>;
  analysisCtx: ReturnType<typeof buildAnalysisContext>;
  onClose: () => void;
  onOpenShare: () => void;
  onDelete: () => void;
  onSaved: (updated: Workout) => void;
}) {
  const dialogRef = useDialog<HTMLDivElement>(onClose, true);
  const isManual = w.source === 'manual';
  const origDateStr = isoFromLocal(w.date);
  const [dateStr, setDateStr] = useState(origDateStr);
  const [distanceText, setDistanceText] = useState(w.distanceKm.toFixed(2));
  const [durationText, setDurationText] = useState(fmtHms(w.durationSec));
  const [avgHrText, setAvgHrText] = useState(w.avgHr != null ? String(Math.round(w.avgHr)) : '');
  const [maxHrText, setMaxHrText] = useState(w.maxHr != null ? String(Math.round(w.maxHr)) : '');
  const [cadenceText, setCadenceText] = useState(
    w.avgCadence != null ? String(Math.round(w.avgCadence)) : '',
  );
  const [rpe, setRpe] = useState<number | null>(w.rpe);
  const [note, setNote] = useState(w.note ?? '');
  const [type, setType] = useState<WorkoutType>(w.workoutType);
  const [linkedScheduleId, setLinkedScheduleId] = useState<string | null>(
    w.isUnscheduled ? null : (w.linkedScheduleId ?? null),
  );
  const [patternOverride, setPatternOverride] = useState<SessionPattern | null>(w.sessionPatternOverride ?? null);
  const [shoes] = useState(() => loadShoes());
  const [shoeId, setShoeId] = useState(w.shoeId ?? '');
  const [saved, setSaved] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const selectableShoes = shoes.filter((s) => !s.retired || s.id === w.shoeId);
  const selectedShoeId = shoeId || undefined;
  const resolvedShoeName =
    (selectedShoeId ? shoes.find((s) => s.id === selectedShoeId)?.name : null) ??
    shoes.find((s) => !s.retired && s.isDefault)?.name ??
    shoes.find((s) => !s.retired)?.name ??
    null;

  const liveWorkout = useMemo(
    () => ({
      ...w,
      workoutType: type,
      linkedScheduleId,
      sessionPatternOverride: patternOverride,
    }),
    [w, type, linkedScheduleId, patternOverride],
  );

  const analysis = useMemo(
    () =>
      analyzeWorkoutSession(liveWorkout, {
        ...analysisCtx,
        previousWorkouts: allWorkouts,
        workoutEditOverride: { workoutType: type, linkedScheduleId, sessionPatternOverride: patternOverride },
        shoeName: resolvedShoeName,
      }),
    [liveWorkout, analysisCtx, allWorkouts, type, linkedScheduleId, patternOverride, resolvedShoeName],
  );
  const splitAnalysis = useMemo(() => buildWorkoutSplitAnalysis(liveWorkout), [liveWorkout]);
  const trimpVal = useMemo(() => {
    const hrBounds = resolveHrBoundsV2(analysisCtx.profile, [...allWorkouts]);
    return Math.round(calcZoneWeightedTrimpV2(w, hrBounds));
  }, [w, analysisCtx.profile, allWorkouts]);

  const title = formatWorkoutDisplayTitle({ ...w, workoutType: type, note });
  const isRunWalkModal = ((w.walkCount ?? 0) > 0 || (w.walkSec ?? 0) >= 15) && type !== 'walk';
  const cadenceVal =
    w.avgCadence != null && w.avgCadence > 0
      ? Math.round(w.avgCadence)
      : w.runAvgCadence != null && w.runAvgCadence > 0
        ? Math.round(w.runAvgCadence)
        : null;
  const runCadenceSub =
    isRunWalkModal &&
    w.runAvgCadence != null &&
    w.runAvgCadence > 0 &&
    Math.round(w.runAvgCadence) !== cadenceVal
      ? Math.round(w.runAvgCadence)
      : null;

  const linkOptions = useMemo(() => {
    const sessions = (analysisCtx.plannedSessions ?? []).filter((s) => s.kind !== 'rest');
    const wDay = dayNum(origDateStr);
    return [...sessions].sort((a, b) => Math.abs(dayNum(a.date) - wDay) - Math.abs(dayNum(b.date) - wDay));
  }, [analysisCtx.plannedSessions, origDateStr]);

  const linkSelectValue = patternOverride
    ? `pattern:${patternOverride}`
    : linkedScheduleId && linkOptions.some((s) => s.id === linkedScheduleId)
      ? `plan:${linkedScheduleId}`
      : 'auto';

  const handleWorkoutTypeChange = (nextType: WorkoutType) => {
    setType(nextType);
    setSaved(false);
    setErrMsg(null);
    const nextPattern = fallbackPatternFromWorkoutType(nextType);
    const currentPlan = linkedScheduleId
      ? linkOptions.find((s) => s.id === linkedScheduleId) ?? null
      : null;
    if (currentPlan) {
      const planPattern = detectPatternFromPlanSession(currentPlan, nextType);
      if (planPattern === nextPattern) {
        setPatternOverride(null);
        return;
      }
      setLinkedScheduleId(null);
    }
    setPatternOverride(nextPattern);
  };

  const handleLinkOrPatternChange = (val: string) => {
    setSaved(false);
    setErrMsg(null);
    if (val === 'auto') {
      setLinkedScheduleId(null);
      setPatternOverride(null);
      return;
    }
    if (val.startsWith('plan:')) {
      setLinkedScheduleId(val.slice(5));
      setPatternOverride(null);
      return;
    }
    if (val.startsWith('pattern:')) {
      setPatternOverride(val.slice(8) as SessionPattern);
    }
  };

  const save = async () => {
    setErrMsg(null);
    setSaved(false);
    const today = todayStr();
    if (!dateStr || dateStr > today) {
      setErrMsg('Tanggal sesi tidak valid atau melebihi hari ini.');
      return;
    }
    const nextDate =
      dateStr === origDateStr
        ? w.date
        : dateStr === today
          ? Date.now()
          : new Date(`${dateStr}T12:00:00`).getTime();

    const parsedDuration = isManual ? parseDuration(durationText) : w.durationSec;
    if (parsedDuration == null || parsedDuration <= 0) {
      setErrMsg('Durasi harus lebih dari 00:00:00 (format jam:menit:detik).');
      return;
    }
    const parsedDistance = isManual ? Number(distanceText.replace(',', '.')) : w.distanceKm;
    if (!Number.isFinite(parsedDistance) || parsedDistance <= 0 || parsedDistance > 300) {
      setErrMsg('Jarak harus antara 0 dan 300 km.');
      return;
    }
    const canEditMetrics = isManual || w.isUnscheduled === true;
    const nextAvgHr = canEditMetrics
      ? avgHrText.trim() === ''
        ? null
        : Number(avgHrText.replace(',', '.'))
      : w.avgHr;
    const nextMaxHr = canEditMetrics
      ? maxHrText.trim() === ''
        ? null
        : Number(maxHrText.replace(',', '.'))
      : w.maxHr;
    const nextAvgCadence = canEditMetrics
      ? cadenceText.trim() === ''
        ? null
        : Number(cadenceText.replace(',', '.'))
      : w.avgCadence;

    if (nextAvgHr == null && rpe == null) {
      setErrMsg('Sesi tanpa data HR wajib memiliki skala RPE (1–10).');
      return;
    }

    try {
      const updated = await editWorkout(
        w,
        {
          date: nextDate,
          distanceKm: parsedDistance,
          durationSec: parsedDuration,
          ...(canEditMetrics
            ? { avgHr: nextAvgHr, maxHr: nextMaxHr, avgCadence: nextAvgCadence }
            : {}),
          rpe,
          workoutType: type,
          note,
          shoeId: shoeId || undefined,
          linkedScheduleId: w.isUnscheduled ? null : linkedScheduleId,
          sessionPatternOverride: patternOverride,
        },
        analysisCtx.profile,
      );
      setAvgHrText(updated.avgHr != null ? String(Math.round(updated.avgHr)) : '');
      setMaxHrText(updated.maxHr != null ? String(Math.round(updated.maxHr)) : '');
      setCadenceText(updated.avgCadence != null ? String(Math.round(updated.avgCadence)) : '');
      setLinkedScheduleId(updated.isUnscheduled ? null : (updated.linkedScheduleId ?? null));
      setPatternOverride(updated.sessionPatternOverride ?? null);
      setSaved(true);
      onSaved(updated);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Gagal menyimpan perubahan sesi.');
    }
  };

  const modalContent = (
    <div
      className="sheet-backdrop-in fixed inset-0 z-[60] flex flex-col justify-end bg-black/80 backdrop-blur-sm sm:items-center sm:justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-aktivitas-judul"
        onClick={(e) => e.stopPropagation()}
        className="sheet-panel-in flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-[28px] border-t border-white/[0.08] bg-[#151518] shadow-2xl sm:rounded-[28px] sm:border"
      >
        {/* Header (shrink-0) */}
        <div className="shrink-0 border-b border-white/[0.08] px-5 pb-3 pt-3">
          <div aria-hidden className="mx-auto mb-2.5 h-1 w-9 rounded-full bg-white/15 sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="text-[11px] font-semibold text-sky-400">
                {fmtDate(w.date)} · {TYPE_LABEL[type]} ({w.source.toUpperCase()})
              </span>
              <h3 id="detail-aktivitas-judul" className="mt-0.5 truncate font-display text-base font-bold leading-snug text-white">
                {title}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup detail sesi"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.06] hover:text-white active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={20} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        </div>

        {/* Scrollable Body (flex-1 overflow-y-auto overscroll-contain) */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-4">
          {/* Ringkasan 6 Metrik (flat 3x2 grid, tanpa card-in-card) */}
          <div className="overflow-hidden border-y border-white/[0.08] tabular-nums">
            <div className="grid grid-cols-3 divide-x divide-white/[0.08]">
              <div className="px-2 py-3 text-center">
                <p className="font-mono text-base font-extrabold text-white">
                  {w.distanceKm.toFixed(2)}
                  <span className="ml-0.5 font-sans text-xs font-medium text-zinc-400">km</span>
                </p>
                <p className="mt-0.5 text-xs text-zinc-300">Jarak</p>
              </div>
              <div className="px-2 py-3 text-center">
                <p className="font-mono text-base font-extrabold text-white">
                  {fmtCompactDuration(w.durationSec)}
                </p>
                <p className="mt-0.5 text-xs text-zinc-300">Waktu</p>
              </div>
              <div className="px-2 py-3 text-center">
                <p className="font-mono text-base font-extrabold text-white">
                  {fmtPace(w.avgPaceSecPerKm)}
                </p>
                <p className="mt-0.5 text-xs text-zinc-300">Pace Rata-rata</p>
              </div>
            </div>
            <div className="grid grid-cols-3 divide-x divide-white/[0.08] border-t border-white/[0.08]">
              <div className="px-2 py-3 text-center">
                <p className="font-mono text-base font-extrabold text-rose-400">
                  {w.avgHr != null && w.avgHr > 0 ? Math.round(w.avgHr) : '–'}
                  {w.avgHr != null && w.avgHr > 0 && (
                    <span className="ml-0.5 font-sans text-xs font-medium text-zinc-400">bpm</span>
                  )}
                </p>
                <p className="mt-0.5 text-xs text-zinc-300">HR Rata-rata</p>
              </div>
              <div className="px-2 py-3 text-center">
                <p className="font-mono text-base font-extrabold text-sky-400">
                  {cadenceVal != null && cadenceVal > 0 ? cadenceVal : '–'}
                  {cadenceVal != null && cadenceVal > 0 && (
                    <span className="ml-0.5 font-sans text-xs font-medium text-zinc-400">spm</span>
                  )}
                </p>
                <p className="mt-0.5 text-xs text-zinc-300">
                  Kadens{runCadenceSub != null ? ` (Lari ${runCadenceSub})` : ''}
                </p>
              </div>
              <div className="px-2 py-3 text-center">
                <p className="font-mono text-base font-extrabold text-amber-300">
                  {trimpVal}
                </p>
                <p className="mt-0.5 text-xs text-zinc-300">TRIMP</p>
              </div>
            </div>
          </div>

          {/* Grafik Blok Horizontal Split Pace per KM (flat section) */}
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="font-display text-xs font-bold text-white">
                  Split Pace per KM
                </h4>
                <p className="text-xs text-zinc-300">
                  {splitAnalysis.isEstimated
                    ? 'Estimasi ritme per km (input manual)'
                    : 'Blok lebih panjang = pace lebih cepat'}
                </p>
              </div>
              <span className="shrink-0 rounded-full border border-white/15 bg-white/[0.04] px-2.5 py-0.5 text-xs font-bold text-zinc-200">
                {splitAnalysis.strategyLabel}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-sky-400" />
                Stabil / Z2
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-accent" />
                Cepat / Target
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-amber-400" />
                Push / Finis
              </span>
            </div>

            {/* Horizontal Block Chart Container dengan Garis Referensi Vertikal Avg Pace */}
            <div className="relative pb-1 pt-5">
              <div
                className="pointer-events-none absolute bottom-0 top-0 z-10 border-l border-dashed border-white/25"
                style={{
                  left: `calc(48px + (100% - 120px) * ${(splitAnalysis.avgBarWidthPct / 100).toFixed(3)})`,
                }}
              >
                <span className="inline-block -translate-x-1/2 whitespace-nowrap rounded border border-white/15 bg-[#0C0C0E] px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-zinc-200">
                  Rata-rata {fmtPace(splitAnalysis.avgPaceSec)}
                </span>
              </div>

              <div className="space-y-2 pt-2">
                {splitAnalysis.blocks.map((s) => {
                  const deltaText =
                    s.deltaSec === 0
                      ? '0 dtk'
                      : s.deltaSec < 0
                        ? `${s.deltaSec} dtk`
                        : `+${s.deltaSec} dtk`;
                  const deltaColor = s.deltaSec <= 0 ? 'text-emerald-400' : 'text-zinc-300';

                  return (
                    <div key={s.kmNum} className="flex items-center gap-2">
                      <span className="w-10 shrink-0 font-mono text-xs font-bold tabular-nums text-zinc-300">
                        {s.kmLabel}
                      </span>
                      <div className="relative flex h-8 flex-1 items-center rounded-lg bg-[#0C0C0E]/70 p-0.5">
                        <div
                          className={`flex h-full items-center justify-between rounded-md bg-gradient-to-r px-2.5 transition-[width] duration-300 ease-out ${BLOCK_GRADIENT[s.zone]}`}
                          style={{ width: `${s.widthPct}%` }}
                        >
                          <span className="whitespace-nowrap font-mono text-xs font-extrabold tabular-nums text-[#0C0C0E]">
                            {s.paceStr}
                          </span>
                          {s.isFastest && (
                            <span className="ml-1 inline-flex items-center gap-0.5 whitespace-nowrap rounded bg-[#0C0C0E]/85 px-1.5 py-0.5 text-xs font-bold text-accent">
                              <Zap size={10} strokeWidth={2} aria-hidden />
                              <span>Cepat</span>
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="w-16 shrink-0 text-right font-mono leading-tight tabular-nums">
                        <p className={`text-xs font-bold ${deltaColor}`}>{deltaText}</p>
                        <p className="text-xs text-zinc-400">
                          {s.hr != null ? `${s.hr} bpm` : '–'}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Evaluasi Singkat Mesin LAJU (flat hairline section) */}
          <div className="space-y-1.5 border-t border-white/[0.08] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                Evaluasi Mesin LAJU
              </p>
              <span className="rounded-md border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 text-xs font-semibold text-sky-300">
                {analysis.patternChipLabel}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-zinc-200">{analysis.summary}</p>
          </div>

          {/* Analisis Lengkap (Grafik Pace vs HR, Zona HR, & Tabel Lap) */}
          <details className="group rounded-xl border border-white/[0.08] bg-[#0C0C0E]/40">
            <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3.5 text-xs font-semibold text-zinc-200">
              <span>Analisis lengkap &amp; metrik lanjutan</span>
              <ChevronDown strokeWidth={1.75} className="h-4 w-4 text-zinc-400 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <div className="border-t border-white/[0.08] p-3.5">
              <SessionDetailView item={analysis} shoeName={resolvedShoeName} hideExecutiveSummary />
            </div>
          </details>

          {/* Edit Sesi & Catatan */}
          <details className="group rounded-xl border border-white/[0.08] bg-[#0C0C0E]/40">
            <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3.5 text-xs font-semibold text-zinc-200">
              <span>Edit sesi &amp; catatan</span>
              <ChevronDown strokeWidth={1.75} className="h-4 w-4 text-zinc-400 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <div className="space-y-3 border-t border-white/[0.08] p-3.5">
              <Field
                label="Tanggal"
                type="date"
                value={dateStr}
                max={todayStr()}
                onChange={(e) => { setDateStr(e.target.value); setSaved(false); setErrMsg(null); }}
              />

              <div className="grid grid-cols-2 gap-3">
                <Field
                  label="Jarak"
                  term="km"
                  inputMode="decimal"
                  disabled={!isManual}
                  value={distanceText}
                  onChange={(e) => { setDistanceText(e.target.value); setSaved(false); setErrMsg(null); }}
                  hint={!isManual ? 'Terkunci pada sesi impor' : undefined}
                />
                <Field
                  label="Durasi"
                  term="HH:MM:SS"
                  inputMode="numeric"
                  disabled={!isManual}
                  value={durationText}
                  onChange={(e) => { setDurationText(maskDuration(e.target.value)); setSaved(false); setErrMsg(null); }}
                  hint={!isManual ? 'Terkunci pada sesi impor' : undefined}
                />
              </div>

              {(isManual || w.isUnscheduled) && (
                <div className="grid grid-cols-3 gap-2.5">
                  <Field
                    label="Avg HR"
                    term="bpm"
                    inputMode="numeric"
                    value={avgHrText}
                    onChange={(e) => { setAvgHrText(e.target.value); setSaved(false); setErrMsg(null); }}
                    placeholder="Opsional"
                  />
                  <Field
                    label="Max HR"
                    term="bpm"
                    inputMode="numeric"
                    value={maxHrText}
                    onChange={(e) => { setMaxHrText(e.target.value); setSaved(false); setErrMsg(null); }}
                    placeholder="Opsional"
                  />
                  <Field
                    label="Kadens"
                    term="spm"
                    inputMode="numeric"
                    value={cadenceText}
                    onChange={(e) => { setCadenceText(e.target.value); setSaved(false); setErrMsg(null); }}
                    placeholder="Opsional"
                  />
                </div>
              )}

              <div>
                <div className="text-sm font-semibold text-zinc-200">
                  Tingkat usaha <span className="font-normal text-zinc-400">(RPE 1–10)</span>
                </div>
                <div role="radiogroup" aria-label="Tingkat berat sesi, 1 sampai 10" className="mt-1.5 grid grid-cols-5 gap-1.5">
                  {RPE_VALUES.map((n) => {
                    const on = rpe === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => {
                          const hasHr = (isManual || w.isUnscheduled) ? avgHrText.trim() !== '' : w.avgHr != null;
                          setRpe(on && hasHr ? null : n);
                          setSaved(false);
                          setErrMsg(null);
                        }}
                        className={`min-h-[44px] rounded-xl border font-mono text-sm font-bold tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          on ? 'border-transparent bg-accent text-[#0C0C0E]' : 'border-white/[0.08] bg-[#151518] text-zinc-300 hover:border-white/25'
                        }`}
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>
              </div>

              <SelectField
                label="Jenis sesi"
                value={type}
                onChange={(e) => handleWorkoutTypeChange(e.target.value as WorkoutType)}
              >
                {TYPE_IDS.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
              </SelectField>

              {w.isUnscheduled ? (
                <div className="rounded-xl border border-accent/25 bg-accent/10 px-3 py-2 text-xs text-accent">
                  Lari Bebas (di luar program) — tidak ditautkan ke sesi jadwal.
                </div>
              ) : (
                <SelectField
                  label="Tautkan ke Program / Pola Latihan"
                  value={linkSelectValue}
                  onChange={(e) => handleLinkOrPatternChange(e.target.value)}
                >
                  <option value="auto">Otomatis (deteksi tanggal &amp; tipe)</option>
                  {linkOptions.length > 0 && (
                    <optgroup label="Tautkan ke Sesi Program">
                      {linkOptions.map((s) => (
                        <option key={s.id} value={`plan:${s.id}`}>
                          {formatDateId(s.date)} · {s.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Pilih Pola Latihan Manual">
                    {PATTERN_FILTER_CHIPS.filter((c) => c.id !== 'all').map((c) => (
                      <option key={c.id} value={`pattern:${c.id}`}>
                        Pola: {c.label}
                      </option>
                    ))}
                  </optgroup>
                </SelectField>
              )}

              {selectableShoes.length > 0 && (
                <SelectField
                  label="Sepatu"
                  value={shoeId}
                  onChange={(e) => { setShoeId(e.target.value); setSaved(false); setErrMsg(null); }}
                >
                  <option value="">Otomatis (Sepatu Utama)</option>
                  {selectableShoes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}{s.isDefault ? ' (Utama)' : s.retired ? ' (Pensiun)' : ''}
                    </option>
                  ))}
                </SelectField>
              )}

              <label className="block text-sm font-semibold text-zinc-200">
                Catatan
                <textarea
                  value={note}
                  onChange={(e) => { setNote(e.target.value); setSaved(false); setErrMsg(null); }}
                  rows={2}
                  className={textareaCls}
                />
              </label>

              {errMsg && (
                <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                  {errMsg}
                </p>
              )}
              {saved && (
                <p role="status" className="flex items-center gap-1.5 rounded-xl border border-accent/25 bg-accent/10 px-3 py-2 text-xs font-semibold text-accent">
                  <Check size={14} strokeWidth={1.75} aria-hidden />
                  <span>Perubahan tersimpan.</span>
                </p>
              )}
              <Button onClick={() => void save()}>Simpan perubahan</Button>
            </div>
          </details>
        </div>

        {/* Sticky Footer (shrink-0, safe-area-inset-bottom) */}
        <div
          className="shrink-0 border-t border-white/[0.08] bg-[#151518] px-5 pt-3"
          style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}
        >
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onDelete}
              aria-label="Hapus sesi"
              className="flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-transparent px-3.5 text-xs font-semibold text-rose-400 transition hover:bg-rose-500/10 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              <Trash2 size={15} strokeWidth={1.75} aria-hidden />
              <span>Hapus</span>
            </button>
            <button
              type="button"
              onClick={onOpenShare}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-extrabold text-[#0C0C0E] transition hover:bg-accent/90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Share2 size={16} strokeWidth={1.75} aria-hidden />
              <span>Bagikan Hasil Lari</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}

