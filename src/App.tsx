import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, CalendarDays, Flame, Home, Plus, Target, User } from 'lucide-react';
import { db, migrateLegacyDatabase } from './db/database';
import { evaluateAchievements, markAchievementsNotified } from './db/achievementStore';
import type { AchievementStatus } from './engine/analytics/achievements';
import type { UserProfile, Workout } from './engine/types';
import {
  getRaceDayState,
  type RaceDayPhase,
} from './engine/planner/raceDay';
import { isoFromRaceTs } from './engine/dates';
import {
  hasWelcomedRaceDay,
  markRaceDayWelcomed,
} from './storage/raceDayUiStore';
import { loadCanonicalSleepHistory } from './storage/dailySleepStore';
import { getActiveCustomProgramId, loadCustomProgramsLocal } from './storage/customProgramStore';
import { loadShoes } from './storage/shoeStore';
import {
  loadMafAdj,
  loadPlanMode,
  loadScheduleState,
  syncMissedScheduleInStore,
} from './storage/scheduleStore';
import { AppEngineReactContext, useAppEngineContext } from './hooks/useAppEngineContext';
import AchievementToastModal from './components/AchievementToastModal';
import Beranda from './components/Beranda';
import Program from './components/Program';
import TargetLomba from './components/TargetLomba';
import Statistik, { type StatistikSubTab } from './components/Statistik';
import Profil from './components/Profil';
import CatatSheet from './components/CatatSheet';
import BrandLogo from './components/BrandLogo';
import { PWAInstallButton } from './components/PWAInstallButton';
import RaceDayIgnitionModal from './components/RaceDayIgnitionModal';
import RaceDayInfernoLayer from './components/RaceDayInfernoLayer';
import { fmtHms, todayStr } from './components/format';
import { clearSwUpdate, subscribeSwUpdate } from './swUpdate';

export type AppTab = 'beranda' | 'program' | 'target' | 'statistik' | 'profil';

const MAIN_TABS = [
  { id: 'beranda', label: 'Hari Ini', mobileLabel: 'Hari Ini', Icon: Home },
  { id: 'program', label: 'Jadwal', mobileLabel: 'Jadwal', Icon: CalendarDays },
  { id: 'target', label: 'Target Lomba', mobileLabel: 'Target', Icon: Target },
  { id: 'statistik', label: 'Statistik', mobileLabel: 'Statistik', Icon: BarChart3 },
] as const;

export default function App() {
  const [tab, setTab] = useState<AppTab>('beranda');
  const [statistikTab, setStatistikTab] = useState<StatistikSubTab>('analitik');
  const [catatOpen, setCatatOpen] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null | undefined>(undefined);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [achievements, setAchievements] = useState<AchievementStatus[]>([]);
  const [newlyUnlocked, setNewlyUnlocked] = useState<AchievementStatus[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [swUpdateFn, setSwUpdateFn] = useState<(() => void) | null>(null);
  const [racePhaseOverride, setRacePhaseOverride] = useState<RaceDayPhase | null>(null);
  const [previewPhase, setPreviewPhase] = useState<RaceDayPhase | null>(null);
  const [showStandardToday, setShowStandardToday] = useState(false);
  const [fireEnabled, setFireEnabled] = useState(true);
  const [ignitionOpen, setIgnitionOpen] = useState(false);
  const [checklistHighlight, setChecklistHighlight] = useState(false);
  const [scheduleVersion, setScheduleVersion] = useState(0);
  const autoWelcomedDateRef = useRef<string | null>(null);

  const refreshAchievements = async (w: Workout[], p: UserProfile | null) => {
    try {
      const res = await evaluateAchievements({ workouts: w, profile: p });
      setAchievements(res.statuses);
      if (res.newlyUnlocked.length > 0) {
        setNewlyUnlocked(res.newlyUnlocked);
      }
    } catch {
      /* abaikan jika evaluasi pencapaian gagal */
    }
  };

  const dismissNewlyUnlocked = async (openBadges = false) => {
    const ids = newlyUnlocked.map((b) => b.id);
    setNewlyUnlocked([]);
    if (ids.length > 0) {
      await markAchievementsNotified(ids);
      setAchievements((prev) =>
        prev.map((a) =>
          ids.includes(a.id) ? { ...a, notifiedLevel: a.level, notified: true } : a,
        ),
      );
    }
    if (openBadges) {
      setStatistikTab('analitik');
      setTab('statistik');
    }
  };

  const handleScheduleChanged = () => {
    setScheduleVersion((v) => v + 1);
    void refreshAchievements(workouts, profile ?? null);
  };

  const reload = async () => {
    try {
      await migrateLegacyDatabase();
      const [p, w] = await Promise.all([db.userProfile.get('default'), db.workouts.toArray()]);
      setProfile(p ?? null);
      setWorkouts(w);
      setLoadError(null);
      if (p) {
        syncMissedScheduleInStore(p, w, todayStr());
        setScheduleVersion((v) => v + 1);
      }
      void refreshAchievements(w, p ?? null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Penyimpanan lokal tidak dapat dibuka.');
    }
  };
  useEffect(() => { void reload(); }, []);
  useEffect(() => subscribeSwUpdate((fn) => setSwUpdateFn(() => fn)), []);
  useEffect(() => { window.scrollTo(0, 0); }, [tab, statistikTab]);
  const openStatistik = (subTab: StatistikSubTab) => {
    setStatistikTab(subTab);
    setTab('statistik');
  };
  useEffect(() => {
    const splash = document.getElementById('initial-splash');
    if (!splash) return;
    splash.style.opacity = '0';
    splash.style.pointerEvents = 'none';
    const timer = window.setTimeout(() => {
      splash.remove();
    }, 320);
    return () => window.clearTimeout(timer);
  }, []);

  const todayIso = useMemo(() => todayStr(), [workouts.length, scheduleVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const scheduleState = useMemo(() => loadScheduleState(), [scheduleVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const planMode = useMemo(() => loadPlanMode(), [scheduleVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const mafAdjustment = useMemo(() => loadMafAdj(), [scheduleVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const sleepHistory = useMemo(() => loadCanonicalSleepHistory(), [scheduleVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const shoes = useMemo(() => loadShoes(), [scheduleVersion, workouts.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const activeCustomProgram = useMemo(() => {
    const programs = loadCustomProgramsLocal();
    const activeId = getActiveCustomProgramId();
    return (
      (activeId ? programs.find((p) => p.id === activeId) : null) ??
      programs.find((p) => p.status === 'active') ??
      null
    );
  }, [scheduleVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const engineCtx = useAppEngineContext({
    profile,
    workouts,
    scheduleState,
    activeCustomProgram,
    sleepHistory,
    planMode,
    mafAdjustment,
    shoes,
    todayIso,
  });

  const now = engineCtx?.now ?? Date.now();
  const raceIso = profile && profile.targetRaceDate > 0 ? isoFromRaceTs(profile.targetRaceDate) : null;
  const isActualRaceDay = raceIso != null && raceIso === todayIso;
  const activeRaceDay = useMemo(() => {
    if (!profile) return null;
    if (isActualRaceDay) {
      return showStandardToday
        ? null
        : getRaceDayState(profile, workouts, { now, todayIso, previewPhase: racePhaseOverride });
    }
    return previewPhase
      ? getRaceDayState(profile, workouts, { now, todayIso, previewPhase })
      : null;
  }, [profile, isActualRaceDay, showStandardToday, workouts, now, todayIso, racePhaseOverride, previewPhase]);
  const isInfernoActive = activeRaceDay != null;
  const hasAppDialogOpen = catatOpen || newlyUnlocked.length > 0 || (isInfernoActive && ignitionOpen);

  useEffect(() => {
    if (!hasAppDialogOpen && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
      document.body.style.overflow = '';
    }
  }, [hasAppDialogOpen, tab, statistikTab]);

  useEffect(() => {
    if (!profile || !isActualRaceDay || !activeRaceDay || activeRaceDay.isPreview) return;
    if (autoWelcomedDateRef.current === activeRaceDay.raceDateIso) return;
    autoWelcomedDateRef.current = activeRaceDay.raceDateIso;
    if (!hasWelcomedRaceDay(activeRaceDay.raceDateIso)) {
      setIgnitionOpen(true);
    }
  }, [profile, isActualRaceDay, activeRaceDay]);

  useEffect(() => {
    if (!checklistHighlight) return;
    const scrollTimer = window.setTimeout(() => {
      const card = document.getElementById('checklist-card');
      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    const clearTimer = window.setTimeout(() => {
      setChecklistHighlight(false);
    }, 1700);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [checklistHighlight]);

  const dismissIgnition = () => {
    if (isActualRaceDay && activeRaceDay) {
      markRaceDayWelcomed(activeRaceDay.raceDateIso);
    }
    setIgnitionOpen(false);
  };

  const handleConfirmEnterRace = () => {
    dismissIgnition();
    setTab('beranda');
    if (isActualRaceDay) setRacePhaseOverride('pre');
    else setPreviewPhase('pre');
  };

  const handleCheckGearFromModal = () => {
    dismissIgnition();
    setTab('beranda');
    if (isActualRaceDay) setRacePhaseOverride('pre');
    else setPreviewPhase('pre');
    setChecklistHighlight(true);
  };

  if (loadError) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-canvas px-6 text-center text-zinc-300">
        <p className="text-sm font-semibold text-rose-400">Gagal membuka penyimpanan lokal.</p>
        <p className="max-w-sm text-xs text-zinc-400">
          {loadError} Jika memakai mode privat, buka LAJU di jendela biasa. Data tidak dihapus.
        </p>
        <button
          type="button"
          onClick={() => void reload()}
          className="min-h-[44px] rounded-2xl bg-accent px-5 font-display text-sm font-extrabold text-canvas transition active:scale-[0.97]"
        >
          Coba lagi
        </button>
      </div>
    );
  }

  if (profile === undefined) {
    return (
      <div
        role="status"
        aria-label="Memuat data latihan"
        className="flex min-h-dvh flex-col bg-canvas text-zinc-100"
      >
        <div className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 pb-12 pt-5 sm:px-6 md:pt-8">
          <div className="flex items-center justify-between">
            <div className="h-6 w-24 animate-pulse rounded-lg bg-surface" />
            <div className="h-9 w-9 animate-pulse rounded-full bg-surface" />
          </div>
          <div className="animate-pulse space-y-3 rounded-2xl border border-white/[0.08] bg-surface p-4 sm:p-5">
            <div className="flex items-center gap-2">
              <div className="h-5 w-20 rounded-md bg-inset" />
              <div className="h-4 w-28 rounded bg-inset" />
            </div>
            <div className="h-7 w-2/3 rounded-lg bg-inset" />
            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="h-12 rounded-xl bg-inset" />
              <div className="h-12 rounded-xl bg-inset" />
              <div className="h-12 rounded-xl bg-inset" />
            </div>
            <div className="h-11 w-full rounded-xl bg-inset" />
          </div>
          <div className="animate-pulse space-y-2.5 rounded-2xl border border-white/[0.08] bg-surface p-4">
            <div className="h-4 w-1/3 rounded bg-inset" />
            <div className="h-2.5 w-full rounded-full bg-inset" />
            <div className="h-10 w-full rounded-xl bg-inset" />
          </div>
          <div className="animate-pulse space-y-2.5 rounded-2xl border border-white/[0.08] bg-surface p-4">
            <div className="h-4 w-2/5 rounded bg-inset" />
            <div className="grid grid-cols-2 gap-2.5">
              <div className="h-16 rounded-xl bg-inset" />
              <div className="h-16 rounded-xl bg-inset" />
            </div>
          </div>
          <span className="sr-only">Memuat data latihan…</span>
        </div>
      </div>
    );
  }

  if (profile === null) {
    return (
      <div className="flex min-h-dvh flex-col bg-canvas text-zinc-100">
        <main className="mx-auto w-full max-w-xl flex-1 min-h-0 px-4 pb-12 pt-8 sm:px-6">
          <Profil profile={null} onSaved={reload} />
        </main>
      </div>
    );
  }

  return (
    <AppEngineReactContext.Provider value={engineCtx}>
    <div
      className={`relative flex min-h-dvh flex-col text-zinc-100 ${
        isInfernoActive ? 'race-day-active bg-canvas' : 'bg-canvas'
      }`}
    >
      {isInfernoActive && <RaceDayInfernoLayer enabled={fireEnabled} />}

      {/* Desktop Left Sidebar (>= 768px): 4 Tab Utama + CTA Catat Lari */}
      <aside
        aria-label="Navigasi desktop"
        className={`hidden md:fixed md:inset-y-0 md:left-0 md:z-30 md:flex md:w-60 md:flex-col md:border-r lg:w-64 ${
          isInfernoActive
            ? 'md:border-amber-500/20 md:bg-inset/95'
            : 'md:border-white/15 md:bg-inset/95 md:backdrop-blur-md'
        }`}
      >
        <div className="flex h-16 items-center px-5">
          <button
            type="button"
            onClick={() => setTab('beranda')}
            aria-label="LAJU Beranda"
            className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <BrandLogo size={32} showText />
          </button>
        </div>

        <div className="px-4 pb-4">
          <button
            type="button"
            onClick={() => setCatatOpen(true)}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-accent px-4 font-display text-sm font-extrabold text-canvas shadow-[0_0_24px_rgba(198,244,50,0.2)] transition duration-150 hover:bg-accent/90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            <Plus size={18} strokeWidth={2.6} aria-hidden />
            <span className="whitespace-nowrap">Upload .FIT / Catat Lari</span>
          </button>
        </div>

        <nav aria-label="Menu utama" className="flex-1 space-y-1 px-3">
          {MAIN_TABS.map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-2xl border px-3.5 text-sm font-semibold transition duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? 'border-accent/25 bg-accent/10 text-accent'
                    : 'border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
                }`}
              >
                <Icon size={18} strokeWidth={active ? 2.4 : 2} aria-hidden />
                <span className="whitespace-nowrap">{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/15 p-4">
          <button
            type="button"
            onClick={() => setTab('target')}
            className="w-full rounded-2xl border border-white/15 bg-canvas px-3.5 py-3 text-left text-xs transition hover:border-accent/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <div className="text-[11px] font-medium text-zinc-400">Target Lomba</div>
            <div className="mt-1 flex items-baseline justify-between gap-2 tabular-nums">
              <span className="font-mono text-sm font-bold text-accent">{profile.targetDistance}</span>
              <span className="font-mono text-zinc-200">{fmtHms(profile.targetTimeSec)}</span>
            </div>
          </button>
        </div>
      </aside>

      {/* Mobile Top Header (< 768px) — Logo + Ikon Profil Pojok Kanan Atas */}
      <header
        className={`sticky top-0 z-30 border-b md:hidden ${
          isInfernoActive
            ? 'border-amber-500/20 bg-canvas/95'
            : 'border-white/15 bg-canvas/90 backdrop-blur-md'
        }`}
      >
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4">
          <button
            type="button"
            onClick={() => setTab('beranda')}
            aria-label="LAJU Beranda"
            className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <BrandLogo size={30} showText />
          </button>
          <div className="flex items-center gap-2">
            {isInfernoActive && (
              <button
                type="button"
                onClick={() => setIgnitionOpen(true)}
                aria-label="Putar ulang Pop-Up Hari H"
                className="inline-flex h-11 items-center gap-1 rounded-full border border-orange-400/50 bg-orange-500/20 px-3 text-xs font-extrabold text-amber-200 transition hover:bg-orange-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Flame size={14} className="text-amber-300" aria-hidden />
                <span>Hari H</span>
              </button>
            )}
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => setTab('profil')}
              aria-label="Profil"
              aria-current={tab === 'profil' ? 'page' : undefined}
              className={`inline-flex h-11 w-11 items-center justify-center rounded-full border transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                tab === 'profil'
                  ? 'border-accent/45 bg-accent/15 text-accent'
                  : 'border-white/15 bg-inset text-zinc-300 hover:border-white/25 hover:text-white'
              }`}
            >
              <User size={18} aria-hidden />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <div className="relative z-10 flex flex-1 flex-col md:pl-60 lg:pl-64">
        {/* Desktop Top Utility Bar (>= 768px) — Install PWA + Ikon Profil Pojok Kanan Atas */}
        <header
          className={`sticky top-0 z-20 hidden h-14 items-center justify-end gap-2.5 border-b px-6 md:flex lg:px-8 ${
            isInfernoActive
              ? 'border-amber-500/20 bg-canvas/95'
              : 'border-white/15 bg-canvas/90 backdrop-blur-md'
          }`}
        >
          {isInfernoActive && (
            <button
              type="button"
              onClick={() => setIgnitionOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-orange-400/50 bg-orange-500/20 px-3.5 text-xs font-extrabold text-amber-200 transition hover:bg-orange-500/30 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Flame size={14} className="text-amber-300" aria-hidden />
              <span>Pop-Up Hari H</span>
            </button>
          )}
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => setTab('profil')}
            aria-label="Profil & Pengaturan"
            aria-current={tab === 'profil' ? 'page' : undefined}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-full border px-3.5 text-xs font-bold transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              tab === 'profil'
                ? 'border-accent/45 bg-accent/15 text-accent'
                : 'border-white/15 bg-inset text-zinc-300 hover:border-white/25 hover:text-white'
            }`}
          >
            <User size={15} aria-hidden />
            <span className="whitespace-nowrap">Profil</span>
          </button>
        </header>

        <main className="pb-nav-safe mx-auto w-full max-w-7xl flex-1 px-4 pt-5 sm:px-6 md:pb-12 md:pt-6 lg:px-8">
          {tab === 'beranda' && (
            <Beranda
              profile={profile}
              workouts={workouts}
              scheduleVersion={scheduleVersion}
              onSaved={reload}
              onScheduleChanged={handleScheduleChanged}
              onNavigate={setTab}
              onOpenStatistik={openStatistik}
              onOpenCatat={() => setCatatOpen(true)}
              activeRaceDay={activeRaceDay}
              isActualRaceDay={isActualRaceDay}
              onChangeRacePhase={(nextPhase) => {
                if (isActualRaceDay) setRacePhaseOverride(nextPhase);
                else setPreviewPhase(nextPhase);
              }}
              onExitRaceView={() => {
                if (isActualRaceDay) setShowStandardToday(true);
                else setPreviewPhase(null);
              }}
              onEnterRaceView={() => {
                setRacePhaseOverride(null);
                setShowStandardToday(false);
              }}
              onStartRacePreview={() => setPreviewPhase('pre')}
              onReplayIgnition={() => setIgnitionOpen(true)}
              fireEnabled={fireEnabled}
              onToggleFire={() => setFireEnabled((prev) => !prev)}
              checklistHighlight={checklistHighlight}
            />
          )}
          {tab === 'program' && (
            <div className="mx-auto max-w-4xl">
              <Program
                profile={profile}
                workouts={workouts}
                scheduleVersion={scheduleVersion}
                onProfileChange={reload}
                onScheduleChanged={handleScheduleChanged}
              />
            </div>
          )}
          {tab === 'target' && (
            <div className="mx-auto max-w-4xl">
              <TargetLomba
                profile={profile}
                workouts={workouts}
                onSaved={reload}
                onNavigate={setTab}
              />
            </div>
          )}
          {tab === 'statistik' && (
            <Statistik
              profile={profile}
              workouts={workouts}
              plannedSessions={engineCtx?.planner.scheduleItems}
              achievements={achievements}
              reload={reload}
              subTab={statistikTab}
              onSubTabChange={setStatistikTab}
              onNavigateToTarget={() => setTab('target')}
              onNavigateToProfil={() => setTab('profil')}
            />
          )}
          {tab === 'profil' && (
            <div className="mx-auto max-w-3xl">
              <Profil
                profile={profile}
                workouts={workouts}
                achievements={achievements}
                onSaved={reload}
              />
            </div>
          )}
        </main>
      </div>

      {catatOpen && (
        <CatatSheet profile={profile} open onClose={() => setCatatOpen(false)} onSaved={reload} />
      )}

      {newlyUnlocked.length > 0 && (
        <AchievementToastModal
          badges={newlyUnlocked}
          onClose={() => void dismissNewlyUnlocked(false)}
          onViewAll={() => void dismissNewlyUnlocked(true)}
        />
      )}

      {activeRaceDay && ignitionOpen && (
        <RaceDayIgnitionModal
          open={ignitionOpen}
          state={activeRaceDay}
          profile={profile}
          workouts={workouts}
          onClose={dismissIgnition}
          onConfirmEnter={handleConfirmEnterRace}
          onCheckGear={handleCheckGearFromModal}
        />
      )}

      {/* Mobile Fixed Bottom Navigation Bar (< 768px): 4 Tab Utama */}
      <div
        className={`pointer-events-none fixed inset-x-0 bottom-0 z-40 border-t md:hidden ${
          isInfernoActive
            ? 'border-amber-500/20 bg-canvas/95'
            : 'border-white/15 bg-canvas/95 backdrop-blur-md'
        }`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <nav
          aria-label="Navigasi utama"
          className="pointer-events-auto mx-auto grid max-w-lg grid-cols-4 items-center px-1.5 py-1.5"
        >
          {MAIN_TABS.map(({ id, label, mobileLabel, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                aria-label={label}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] font-semibold transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active ? 'text-accent' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {active && (
                  <span aria-hidden className="absolute top-0.5 h-0.5 w-6 rounded-full bg-accent" />
                )}
                <Icon size={20} strokeWidth={active ? 2.4 : 1.9} aria-hidden />
                <span className="whitespace-nowrap">{mobileLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {swUpdateFn && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-x-4 bottom-20 z-50 mx-auto flex max-w-md flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent/40 bg-[#171A18]/95 px-4 py-3 text-xs text-zinc-100 shadow-2xl backdrop-blur-md md:bottom-5 md:left-auto md:right-6"
        >
          <span className="font-semibold">Versi baru LAJU tersedia.</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => clearSwUpdate()}
              className="min-h-[44px] rounded-xl border border-white/15 bg-[#1E2220] px-3 font-semibold text-zinc-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              Nanti
            </button>
            <button
              type="button"
              onClick={() => {
                const fn = swUpdateFn;
                clearSwUpdate();
                fn();
              }}
              className="min-h-[44px] rounded-xl bg-accent px-3.5 font-display font-extrabold text-[#111312] hover:bg-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              Muat ulang
            </button>
          </div>
        </div>
      )}
    </div>
    </AppEngineReactContext.Provider>
  );
}
