import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Flag,
  Flame,
  Footprints,
  Snowflake,
  Trophy,
  Upload,
} from 'lucide-react';
import type { UserProfile, Workout } from '../engine/types';
import { sessionTrimp } from '../engine/analytics/workloadBase';
import { calcAllShoesMileage } from '../engine/analytics/shoeMileage';
import { fmtPace } from '../engine/format';
import {
  formatClockHms,
  formatTargetDiff,
  getRaceHrTarget,
  type RaceDayPhase,
  type RaceDayState,
} from '../engine/planner/raceDay';
import { formatDateId } from '../engine/dates';
import { loadRaceChecklist, saveRaceChecklist } from '../storage/raceDayUiStore';
import { loadShoes } from '../storage/shoeStore';
import { useAppEngine } from '../hooks/useAppEngineContext';
import RacePacingStrategyCard from './RacePacingStrategyCard';

interface RaceDayViewProps {
  state: RaceDayState;
  profile: UserProfile;
  workouts: ReadonlyArray<Workout>;
  onOpenCatat: () => void;
  onChangePhase: (phase: RaceDayPhase) => void;
  onExitView?: () => void;
  onOpenJadwal?: () => void;
  onOpenRiwayat?: () => void;
  onReplayIgnition?: () => void;
  fireEnabled?: boolean;
  onToggleFire?: () => void;
  checklistHighlight?: boolean;
}

const dec = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');

export default function RaceDayView({
  state,
  profile,
  workouts,
  onOpenCatat,
  onChangePhase,
  onExitView,
  onOpenJadwal,
  onOpenRiwayat,
  onReplayIgnition,
  fireEnabled = true,
  onToggleFire,
  checklistHighlight = false,
}: RaceDayViewProps) {
  const { phase, isPreview, raceDateIso, targetDistance, plan, raceWorkout, diffFromTargetSec, isPersonalBest, splitEvaluation } =
    state;

  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(() =>
    loadRaceChecklist(raceDateIso),
  );

  useEffect(() => {
    setCheckedMap(loadRaceChecklist(raceDateIso));
  }, [raceDateIso]);

  const shoeEntries = useMemo(
    () => calcAllShoesMileage(workouts, loadShoes()),
    [workouts],
  );
  const primaryShoe = useMemo(() => {
    if (raceWorkout?.shoeId) {
      const used = shoeEntries.find((e) => e.shoe.id === raceWorkout.shoeId);
      if (used) return used;
    }
    return shoeEntries.find((e) => e.shoe.isDefault) ?? shoeEntries[0] ?? null;
  }, [shoeEntries, raceWorkout]);

  const checklistItems = useMemo(
    () => [
      {
        id: 'shoe',
        title: primaryShoe
          ? `Sepatu Utama: ${primaryShoe.shoe.name}`
          : 'Sepatu lari utama sudah disiapkan',
        subtitle: 'Tali sepatu sudah diikat ganda (runner’s loop)',
      },
      {
        id: 'gps',
        title: 'Jam GPS & sensor HR terisi penuh',
        subtitle: 'Kunci sinyal GPS & siapkan mode Lari Outdoor sebelum start',
      },
      {
        id: 'bib',
        title: 'Nomor BIB terpasang rapi & 4 peniti aman',
        subtitle: 'Pastikan posisi tidak menutupi sensor detak jantung',
      },
      {
        id: 'hydration',
        title: 'Hidrasi 300–350 ml air (60 menit pra-lomba)',
        subtitle: 'Kurangi minum banyak sekitar 25 menit sebelum flag-off',
      },
      {
        id: 'warmup',
        title: 'Pemanasan dinamis 10 mnt + 3× strides 60 m',
        subtitle: 'Selesai 10 menit sebelum masuk corral start',
      },
    ],
    [primaryShoe],
  );

  const toggleCheck = (id: string) => {
    setCheckedMap((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveRaceChecklist(raceDateIso, next);
      return next;
    });
  };

  const doneCount = checklistItems.filter((item) => checkedMap[item.id]).length;

  const engineCtx = useAppEngine();
  const acwrState = engineCtx?.analytics.workload ?? null;
  const hrTarget = useMemo(() => getRaceHrTarget(profile, workouts), [profile, workouts]);

  const taperingMeta = useMemo(() => {
    const r = acwrState?.ewmaAcwr ?? null;
    if (r == null) {
      return {
        headline: 'Belum ada ACWR',
        headlineClass: 'text-zinc-400',
        subLabel: 'Data terbatas',
        subClass: 'text-zinc-400',
        valueClass: 'text-zinc-200',
      };
    }
    if (r > 1.3) {
      return {
        headline: 'Beban Tinggi · Jaga Ritme',
        headlineClass: 'text-amber-300',
        subLabel: 'Mulai konservatif',
        subClass: 'text-amber-300',
        valueClass: 'text-amber-300',
      };
    }
    if (r >= 0.7 && r <= 0.95) {
      return {
        headline: 'Optimal · Fresh',
        headlineClass: 'text-emerald-400',
        subLabel: 'Zona Taper',
        subClass: 'text-emerald-400',
        valueClass: 'text-[#BEF264]',
      };
    }
    if (r > 0.95) {
      return {
        headline: 'Zona Aman · Siap',
        headlineClass: 'text-[#BEF264]',
        subLabel: 'Optimal',
        subClass: 'text-[#BEF264]',
        valueClass: 'text-[#BEF264]',
      };
    }
    return {
      headline: 'Sangat Segar',
      headlineClass: 'text-sky-400',
      subLabel: 'Beban ringan',
      subClass: 'text-sky-400',
      valueClass: 'text-sky-400',
    };
  }, [acwrState?.ewmaAcwr]);

  const shoeSubLabel = primaryShoe
    ? primaryShoe.status === 'replace'
      ? 'Perlu Ganti'
      : primaryShoe.status === 'warn'
        ? 'Hampir Aus'
        : 'Bantalan Prima'
    : 'Atur di Profil';
  const shoeSubClass = primaryShoe
    ? primaryShoe.status === 'replace'
      ? 'text-rose-400'
      : primaryShoe.status === 'warn'
        ? 'text-amber-300'
        : 'text-emerald-400'
    : 'text-zinc-400';

  const dateCaption = formatDateId(raceDateIso);
  const raceTrimp = raceWorkout
    ? Math.round(raceWorkout.trimp ?? sessionTrimp(raceWorkout, profile))
    : null;

  return (
    <div className="space-y-4 pb-28">
      {/* Bar Pratinjau Manual (hanya tampil ketika dibuka sebelum/di luar hari H) */}
      {isPreview && (
        <div
          role="region"
          aria-label="Kontrol pratinjau Mode Hari H"
          className="flex flex-col gap-2.5 rounded-2xl border border-amber-500/25 bg-[#131317]/95 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-xs text-zinc-200">
            <strong className="font-semibold text-amber-300">Mode Pratinjau Hari H</strong> · Target {dateCaption}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Simulasi fase hari lomba"
              className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-[#111312]/90 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={phase === 'pre'}
                onClick={() => onChangePhase('pre')}
                className={`min-h-[36px] whitespace-nowrap rounded-lg px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                  phase === 'pre' ? 'bg-[#BEF264] text-[#111312]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Pra-Lomba
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={phase === 'post'}
                onClick={() => onChangePhase('post')}
                className={`min-h-[36px] whitespace-nowrap rounded-lg px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                  phase === 'post' ? 'bg-[#BEF264] text-[#111312]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Pasca-Lomba
              </button>
            </div>
            {onExitView && (
              <button
                type="button"
                onClick={onExitView}
                className="min-h-[44px] whitespace-nowrap rounded-xl border border-white/15 bg-[#1E2220] px-3.5 text-xs font-bold text-zinc-200 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
              >
                Tutup
              </button>
            )}
          </div>
        </div>
      )}

      {/* Header Hari H */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-amber-200/90 drop-shadow">
            {dateCaption} · {phase === 'pre' ? 'Hari H Target' : 'Lomba Selesai'}
          </p>
          <h1 className="mt-0.5 font-display text-2xl font-extrabold tracking-tight text-white drop-shadow sm:text-3xl">
            {phase === 'pre' ? 'Hari Ini' : 'Ringkasan Lomba'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onToggleFire && (
            <button
              type="button"
              aria-pressed={fireEnabled}
              onClick={onToggleFire}
              className={`inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-2xl border px-3 text-xs font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                fireEnabled
                  ? 'border-amber-500/35 bg-[#131317]/95 text-amber-200 hover:border-amber-400/60'
                  : 'border-white/10 bg-[#131317]/95 text-zinc-400 hover:text-white'
              }`}
            >
              <Flame
                size={13}
                className={fireEnabled ? 'text-amber-300' : 'text-zinc-500'}
                aria-hidden
              />
              <span>Api: {fireEnabled ? 'Ringan' : 'Mati'}</span>
            </button>
          )}
          {onReplayIgnition && (
            <button
              type="button"
              onClick={onReplayIgnition}
              title="Putar ulang Pop-Up Sambutan Hari H"
              className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-2xl border border-amber-500/35 bg-[#131317]/95 px-3 text-xs font-extrabold text-amber-200 transition hover:border-amber-300 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <Flame size={14} className="text-amber-300" aria-hidden />
              <span>Pop-Up</span>
            </button>
          )}
          {phase === 'post' && (
            <button
              type="button"
              onClick={() => onChangePhase('pre')}
              className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-2xl border border-white/15 bg-[#131317]/95 px-3.5 text-xs font-bold text-zinc-200 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <ArrowLeft size={14} aria-hidden />
              <span>Pra-Lomba</span>
            </button>
          )}
          {phase === 'pre' && raceWorkout && (
            <button
              type="button"
              onClick={() => onChangePhase('post')}
              className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-2xl border border-amber-500/30 bg-[#131317]/95 px-3.5 text-xs font-bold text-amber-300 transition hover:border-amber-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              Lihat Hasil Lomba
            </button>
          )}
          {!isPreview && (
            <span className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-amber-500/35 bg-[#131317]/95 px-3 py-1 font-mono text-xs font-extrabold tracking-wide text-amber-200">
              <Flame size={12} className="text-amber-300" aria-hidden />
              <span>H-0 LOMBA</span>
            </span>
          )}
        </div>
      </div>

      {/* ========================================================= */}
      {/* FASE A: PRA-LOMBA                                         */}
      {/* ========================================================= */}
      {phase === 'pre' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Hero Banner Hari Lomba dengan Api Berkobar */}
          <section
            aria-label="Banner target hari lomba"
            className="fire-hero-active relative space-y-4 overflow-hidden p-5 sm:p-6 lg:col-span-12"
          >
            <span aria-hidden="true" className="ember ember-h1" />
            <span aria-hidden="true" className="ember ember-h2" />
            <span aria-hidden="true" className="ember ember-h3" />
            <span aria-hidden="true" className="ember ember-h4" />
            <span aria-hidden="true" className="ember ember-h5" />

            <svg
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-2 left-0 h-24 w-full opacity-55"
              viewBox="0 0 400 90"
              preserveAspectRatio="none"
              fill="none"
            >
              <path
                className="flame-outer"
                d="M0 90 L0 68 C25 52, 42 74, 65 48 C88 72, 110 40, 138 62 C164 38, 192 66, 218 42 C245 68, 272 44, 302 64 C330 42, 362 68, 400 50 L400 90 Z"
                fill="#DC2626"
              />
              <path
                className="flame-mid"
                d="M0 90 L0 74 C30 60, 52 78, 78 58 C105 76, 132 52, 162 70 C190 50, 220 74, 250 56 C282 76, 315 54, 348 72 C372 60, 388 74, 400 64 L400 90 Z"
                fill="#F97316"
              />
              <path
                className="flame-core"
                d="M0 90 L0 80 C45 70, 75 84, 115 68 C155 84, 195 66, 235 80 C275 66, 325 82, 400 72 L400 90 Z"
                fill="#FEF08A"
              />
            </svg>

            <div className="relative z-10">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-orange-500 to-amber-300 px-3 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-zinc-950 shadow-sm">
                <Flag size={12} strokeWidth={2.6} aria-hidden />
                <span>HARI LOMBA • {targetDistance}</span>
              </div>
              <h2 className="mt-2.5 text-balance font-display text-xl font-extrabold leading-snug text-white sm:text-2xl">
                Target Lomba {targetDistance} Utama
              </h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-zinc-200 sm:text-sm">
                Semua porsi latihan sudah selesai. Fokus eksekusi, kendalikan adrenalin start, dan nikmati tiap kilometernya.
              </p>
            </div>

            <dl className="relative z-10 grid grid-cols-2 gap-3 sm:max-w-xl">
              <div className="rounded-2xl border border-amber-500/20 bg-[#131317]/95 p-3.5 sm:p-4">
                <dt className="text-[11px] font-medium text-zinc-300">Target Waktu Finish</dt>
                <dd className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-[#BEF264] sm:text-3xl">
                  {formatClockHms(plan.targetTimeSec)}
                </dd>
              </div>
              <div className="rounded-2xl border border-amber-500/20 bg-[#131317]/95 p-3.5 sm:p-4">
                <dt className="text-[11px] font-medium text-zinc-300">Rata-rata Target Pace</dt>
                <dd className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-white sm:text-3xl">
                  {fmtPace(plan.targetPaceSecPerKm)}{' '}
                  <span className="font-sans text-xs font-semibold text-zinc-400">/km</span>
                </dd>
              </div>
            </dl>

            <div className="relative z-10 flex flex-col gap-2.5 pt-1 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={onOpenCatat}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[#BEF264] px-5 font-display text-sm font-extrabold text-[#111312] shadow-lg shadow-[#BEF264]/25 transition duration-150 hover:bg-[#d4f98a] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] focus-visible:ring-offset-2 focus-visible:ring-offset-[#111312] sm:w-auto"
              >
                <Upload size={16} strokeWidth={2.4} aria-hidden />
                <span>Impor .FIT / Catat Hasil Lomba</span>
              </button>
              {!isPreview && onExitView && (
                <button
                  type="button"
                  onClick={onExitView}
                  className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-2xl border border-white/10 bg-[#131317]/95 px-4 text-xs font-bold text-zinc-200 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                >
                  Lihat tampilan harian
                </button>
              )}
            </div>
          </section>

          {/* Kalkulator & Strategi Pacing Hari H */}
          <RacePacingStrategyCard
            profile={profile}
            workouts={workouts}
            checklistKey={raceDateIso}
            checkedMap={checkedMap}
            onToggleCheck={toggleCheck}
            className="lg:col-span-12"
          />

          {/* Kartu Checklist Hari H & Pemanasan Interaktif */}
          <section
            id="checklist-card"
            aria-label="Checklist hari H dan pemanasan"
            className={`sport-card space-y-3 p-5 transition-all duration-300 lg:col-span-6 ${
              checklistHighlight ? 'ring-2 ring-[#BEF264] shadow-[0_0_28px_rgba(190,242,100,0.3)]' : ''
            }`}
          >
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold text-white">
                  Checklist Hari H & Pemanasan
                </h3>
                <p className="mt-0.5 text-xs text-zinc-400">Ketuk item untuk menandai kesiapan</p>
              </div>
              <span
                aria-live="polite"
                className="shrink-0 font-mono text-xs font-bold tabular-nums text-[#BEF264]"
              >
                {doneCount}/{checklistItems.length} Siap
              </span>
            </div>

            <div className="space-y-2">
              {checklistItems.map((item) => {
                const done = Boolean(checkedMap[item.id]);
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={done}
                    onClick={() => toggleCheck(item.id)}
                    className={`sport-subcard flex min-h-[56px] w-full items-start gap-3 p-3.5 text-left transition duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                      done ? 'border-[#BEF264]/30 bg-[#BEF264]/[0.06]' : 'hover:border-white/15'
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                        done
                          ? 'border-[#BEF264] bg-[#BEF264] text-[#111312]'
                          : 'border-zinc-500 bg-[#111312]'
                      }`}
                    >
                      {done && <Check size={13} strokeWidth={3} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block text-xs font-bold sm:text-sm ${
                          done ? 'text-zinc-400 line-through' : 'text-white'
                        }`}
                      >
                        {item.title}
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-zinc-400">
                        {item.subtitle}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Kartu Kesiapan Tubuh (Tapering) */}
          <section
            aria-label="Kesiapan tubuh dan tapering"
            className="sport-card space-y-3 p-5 lg:col-span-6"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-base font-bold text-white">
                Kesiapan Tubuh (Tapering)
              </h3>
              <span className={`text-xs font-bold ${taperingMeta.headlineClass}`}>
                {taperingMeta.headline}
              </span>
            </div>

            <dl className="grid grid-cols-3 gap-2.5 text-center sm:gap-3">
              <div className="sport-subcard p-3 sm:p-4">
                <dt className="text-[11px] text-zinc-400">Beban (ACWR)</dt>
                <dd className={`mt-1 font-mono text-lg font-extrabold tabular-nums sm:text-xl ${taperingMeta.valueClass}`}>
                  {acwrState?.ewmaAcwr != null ? dec(acwrState.ewmaAcwr, 2) : '–'}
                </dd>
                <div className={`mt-0.5 text-[11px] font-medium ${taperingMeta.subClass}`}>
                  {taperingMeta.subLabel}
                </div>
              </div>

              <div className="sport-subcard p-3 sm:p-4">
                <dt className="text-[11px] text-zinc-400">Zona Target HR</dt>
                <dd className="mt-1 font-mono text-lg font-extrabold tabular-nums text-white sm:text-xl">
                  Z4–Z5
                </dd>
                <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
                  {hrTarget ? `${hrTarget.rangeLabel}` : 'Isi HR di Profil'}
                </div>
              </div>

              <div className="sport-subcard p-3 sm:p-4">
                <dt className="text-[11px] text-zinc-400">Sepatu Utama</dt>
                <dd className="mt-1 font-mono text-lg font-extrabold tabular-nums text-white sm:text-xl">
                  {primaryShoe ? `${Math.round(primaryShoe.totalKm)} km` : '–'}
                </dd>
                <div className={`mt-0.5 truncate text-[11px] font-medium ${shoeSubClass}`}>
                  {shoeSubLabel}
                </div>
              </div>
            </dl>
          </section>
        </div>
      )}

      {/* ========================================================= */}
      {/* FASE B: PASCA-LOMBA                                       */}
      {/* ========================================================= */}
      {phase === 'post' && (
        raceWorkout ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Finish Hero Card dengan Api Kemenangan */}
            <section
              aria-label="Ringkasan hasil finish lomba"
              className="finish-fire-active relative space-y-4 overflow-hidden p-5 sm:p-6 lg:col-span-12"
            >
              <span aria-hidden="true" className="ember ember-h1" />
              <span aria-hidden="true" className="ember ember-h3" />
              <span aria-hidden="true" className="ember ember-h4" />

              <svg
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-2 left-0 h-20 w-full opacity-45"
                viewBox="0 0 400 80"
                preserveAspectRatio="none"
                fill="none"
              >
                <path
                  className="flame-outer"
                  d="M0 80 L0 58 C35 42, 65 68, 100 44 C135 68, 170 38, 205 58 C240 38, 280 66, 320 44 C355 64, 380 48, 400 54 L400 80 Z"
                  fill="#F97316"
                />
                <path
                  className="flame-core"
                  d="M0 80 L0 68 C50 56, 95 74, 145 58 C195 74, 245 54, 300 70 C345 56, 375 68, 400 62 L400 80 Z"
                  fill="#FEF08A"
                />
              </svg>

              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[#111312]">
                  <Trophy size={12} strokeWidth={2.6} aria-hidden />
                  <span>{isPersonalBest ? 'FINISH • PERSONAL BEST' : 'FINISH'}</span>
                </span>
                {diffFromTargetSec != null && (
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold tabular-nums ${
                      diffFromTargetSec <= 0
                        ? 'border-emerald-400/30 bg-emerald-500/20 text-emerald-300'
                        : 'border-amber-400/30 bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {formatTargetDiff(diffFromTargetSec)}
                  </span>
                )}
              </div>

              <div className="relative z-10">
                <p className="text-xs text-zinc-200">
                  Waktu Resmi Finish ({dec(raceWorkout.distanceKm, 2)} km)
                </p>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <p className="font-mono text-4xl font-extrabold tracking-tight tabular-nums text-white sm:text-5xl">
                    {formatClockHms(raceWorkout.durationSec)}
                  </p>
                  <p className="font-mono text-sm font-bold tabular-nums text-[#BEF264] sm:text-base">
                    {fmtPace(raceWorkout.avgPaceSecPerKm)} /km
                  </p>
                </div>
              </div>

              <dl className="relative z-10 grid grid-cols-3 gap-2.5 pt-1 sm:max-w-xl">
                <div className="rounded-2xl border border-white/10 bg-[#131317]/95 p-3">
                  <dt className="text-[11px] text-zinc-400">Rata-rata HR</dt>
                  <dd className="mt-1 font-mono text-base font-extrabold tabular-nums text-white">
                    {raceWorkout.avgHr != null ? (
                      <>
                        {Math.round(raceWorkout.avgHr)}{' '}
                        <span className="font-sans text-[11px] font-normal text-zinc-400">bpm</span>
                      </>
                    ) : (
                      '–'
                    )}
                  </dd>
                </div>

                <div className="rounded-2xl border border-white/10 bg-[#131317]/95 p-3">
                  <dt className="text-[11px] text-zinc-400">Cadence</dt>
                  <dd className="mt-1 font-mono text-base font-extrabold tabular-nums text-white">
                    {raceWorkout.avgCadence != null ? (
                      <>
                        {Math.round(raceWorkout.avgCadence)}{' '}
                        <span className="font-sans text-[11px] font-normal text-zinc-400">spm</span>
                      </>
                    ) : (
                      '–'
                    )}
                  </dd>
                </div>

                <div className="rounded-2xl border border-white/10 bg-[#131317]/95 p-3">
                  <dt className="text-[11px] text-zinc-400">TRIMP Lomba</dt>
                  <dd className="mt-1 font-mono text-base font-extrabold tabular-nums text-amber-300">
                    {raceTrimp != null ? (
                      <>
                        {raceTrimp}{' '}
                        <span className="font-sans text-[11px] font-normal text-zinc-400">pts</span>
                      </>
                    ) : (
                      '–'
                    )}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Evaluasi Eksekusi Split */}
            <section
              aria-label="Evaluasi eksekusi split lomba"
              className="sport-card space-y-3 p-5 lg:col-span-7"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-bold text-white">
                    Evaluasi Eksekusi Split
                  </h3>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Perbandingan pace aktual vs strategi target ({plan.targetPaceLabel})
                  </p>
                </div>
                {splitEvaluation && (
                  <span
                    className={`text-xs font-bold ${
                      splitEvaluation.isNegativeSplit ? 'text-[#BEF264]' : 'text-zinc-300'
                    }`}
                  >
                    {splitEvaluation.splitSummaryLabel}
                  </span>
                )}
              </div>

              {splitEvaluation && splitEvaluation.splits.length > 0 ? (
                <ul className="space-y-2">
                  {splitEvaluation.splits.map((s) => (
                    <li
                      key={s.km}
                      className="sport-subcard flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className="w-12 font-mono font-bold text-zinc-400">{s.label}</span>
                        <span className="font-mono font-bold text-white">{s.actualPaceLabel}</span>
                        <span className="font-mono text-[11px] text-zinc-500">
                          target {s.targetPaceLabel}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 font-semibold ${
                          s.onTarget ? 'text-[#BEF264]' : 'text-amber-300'
                        }`}
                      >
                        {s.statusLabel}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="sport-subcard space-y-2 p-4 text-xs">
                  <div className="flex items-center justify-between tabular-nums">
                    <span className="text-zinc-400">Pace aktual rata-rata</span>
                    <span className="font-mono font-bold text-[#BEF264]">
                      {fmtPace(raceWorkout.avgPaceSecPerKm)} /km
                    </span>
                  </div>
                  <div className="flex items-center justify-between tabular-nums">
                    <span className="text-zinc-400">Target rata-rata profil</span>
                    <span className="font-mono font-bold text-white">{plan.targetPaceLabel}</span>
                  </div>
                  <p className="pt-1 text-zinc-400">
                    Impor berkas <code className="text-zinc-200">.FIT</code> atau <code className="text-zinc-200">.GPX</code> untuk melihat evaluasi split per kilometer.
                  </p>
                </div>
              )}
            </section>

            {/* Kartu Pemulihan 48 Jam & Pembaruan Sepatu */}
            <section
              aria-label="Pemulihan 48 jam dan pembaruan sepatu"
              className="sport-card space-y-3 p-5 lg:col-span-5"
            >
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-base font-bold text-white">
                  Pemulihan 48 Jam & Sepatu
                </h3>
                <span className="text-xs font-semibold text-amber-300">Mode Recovery</span>
              </div>

              <div className="sport-subcard flex items-start gap-3 p-3.5 text-xs leading-relaxed text-zinc-300">
                <Snowflake size={18} className="mt-0.5 shrink-0 text-sky-400" aria-hidden />
                <div>
                  <p className="font-bold text-white">
                    Prioritaskan Istirahat / Jalan Santai 48–72 Jam
                  </p>
                  <p className="mt-1 text-zinc-400">
                    Hindari lari intensitas tinggi sementara waktu, cukupi cairan, protein, dan tidur agar otot serta tendon pulih optimal.
                  </p>
                </div>
              </div>

              {primaryShoe ? (
                <div className="sport-subcard flex items-center justify-between gap-3 p-3.5">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <Footprints size={16} className="mt-0.5 shrink-0 text-[#BEF264]" aria-hidden />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-white">{primaryShoe.shoe.name}</p>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
                        +{dec(raceWorkout.distanceKm, 1)} km → {dec(primaryShoe.totalKm, 1)} / {primaryShoe.shoe.maxKm} km
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[#BEF264]">
                    {Math.round(primaryShoe.pct)}%
                  </span>
                </div>
              ) : (
                <p className="sport-subcard p-3.5 text-xs text-zinc-400">
                  Belum ada sepatu utama tercatat. Tambahkan di tab Profil untuk memantau jarak tempuh setelah lomba.
                </p>
              )}
            </section>
          </div>
        ) : (
          <section
            aria-label="Belum ada data hasil lomba"
            className="finish-fire-active relative space-y-3 overflow-hidden p-5 sm:p-6"
          >
            <span aria-hidden="true" className="ember ember-h1" />
            <span aria-hidden="true" className="ember ember-h3" />
            <span aria-hidden="true" className="ember ember-h4" />

            <svg
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-2 left-0 h-20 w-full opacity-40"
              viewBox="0 0 400 80"
              preserveAspectRatio="none"
              fill="none"
            >
              <path
                className="flame-outer"
                d="M0 80 L0 58 C35 42, 65 68, 100 44 C135 68, 170 38, 205 58 C240 38, 280 66, 320 44 C355 64, 380 48, 400 54 L400 80 Z"
                fill="#F97316"
              />
              <path
                className="flame-core"
                d="M0 80 L0 68 C50 56, 95 74, 145 58 C195 74, 245 54, 300 70 C345 56, 375 68, 400 62 L400 80 Z"
                fill="#FEF08A"
              />
            </svg>

            <div className="relative z-10 space-y-3">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[#111312]">
                <Trophy size={12} strokeWidth={2.6} aria-hidden />
                <span>PASCA-LOMBA</span>
              </span>
              <h2 className="font-display text-lg font-bold text-white sm:text-xl">
                Belum ada sesi lomba tercatat pada {dateCaption}
              </h2>
              <p className="max-w-xl text-xs leading-relaxed text-zinc-200 sm:text-sm">
                Begitu sesi lari minimal {dec(plan.targetDistanceKm * 0.85, 1)} km (85% dari target {targetDistance}) disimpan pada hari lomba via .FIT, .GPX, atau input manual, kartu finish, status Personal Best, evaluasi split per km, dan pengingat pemulihan 48 jam akan muncul otomatis di sini.
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onOpenCatat}
                  className="inline-flex min-h-[46px] items-center gap-2 whitespace-nowrap rounded-2xl bg-[#BEF264] px-5 font-display text-sm font-extrabold text-[#111312] transition hover:bg-[#d4f98a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                >
                  <Upload size={16} strokeWidth={2.4} aria-hidden />
                  <span>Impor .FIT / Catat Hasil Lomba</span>
                </button>
              </div>
            </div>
          </section>
        )
      )}

      {/* Akses cepat ke Jadwal, Riwayat, & Tampilan Harian */}
      <div className="flex flex-wrap items-center gap-2.5">
        {onOpenJadwal && (
          <button
            type="button"
            onClick={onOpenJadwal}
            className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-2xl border border-white/10 bg-[#171A18] px-4 text-xs font-bold text-zinc-200 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            Lihat Jadwal →
          </button>
        )}
        {onOpenRiwayat && (
          <button
            type="button"
            onClick={onOpenRiwayat}
            className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-2xl border border-white/10 bg-[#171A18] px-4 text-xs font-bold text-zinc-200 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            Lihat Riwayat →
          </button>
        )}
        {onExitView && (
          <button
            type="button"
            onClick={onExitView}
            className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-2xl px-3 text-xs font-semibold text-zinc-400 transition hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            Buka Ringkasan Harian
          </button>
        )}
      </div>
    </div>
  );
}
