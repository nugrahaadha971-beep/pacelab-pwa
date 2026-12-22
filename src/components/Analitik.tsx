import { useMemo, useState } from 'react';
import { ChevronRight, Footprints, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import type { AchievementStatus } from '../analytics/achievements';
import {
  CADENCE_TARGET_RANGE,
  computeActiveTargetProjection,
  computeDevelopmentStatus30d,
  computeHeadToHeadComparison,
  type DevelopmentTone,
} from '../analytics/progressionStats';
import {
  ACWR_SWEET_SPOT_MAX,
  ACWR_SWEET_SPOT_MIN,
  CURRENT_PARSER_VERSION,
} from '../analytics/thresholds';
import type { UserProfile, Workout } from '../analytics/types';
import { fmtPace } from '../plans/pace';
import { loadShoes } from '../plans/shoeStore';
import GlossarySheet from './GlossarySheet';
import ProgressionChartsCard from './ProgressionChartsCard';
import { build14DayConsistencyDots, getActiveShoeSummary } from './statistikHelpers';

const dec = (n: number, digits = 2) => n.toFixed(digits).replace('.', ',');

function badgeStyleByTone(tone: DevelopmentTone) {
  switch (tone) {
    case 'good':
      return {
        pill: 'border-[#C6F432]/30 bg-[#C6F432]/10 text-[#C6F432]',
        dot: 'bg-[#C6F432]',
      };
    case 'bad':
      return {
        pill: 'border-rose-500/35 bg-rose-500/10 text-rose-400',
        dot: 'bg-rose-400',
      };
    case 'warn':
      return {
        pill: 'border-amber-400/35 bg-amber-400/10 text-amber-300',
        dot: 'bg-amber-400',
      };
    case 'info':
      return {
        pill: 'border-sky-400/35 bg-sky-400/10 text-sky-300',
        dot: 'bg-sky-400',
      };
    default:
      return {
        pill: 'border-white/[0.08] bg-white/[0.04] text-zinc-300',
        dot: 'bg-zinc-400',
      };
  }
}

export default function Analitik({
  profile,
  workouts,
  embedded = false,
  onOpenGlossary,
  onNavigateToTarget,
}: {
  profile: UserProfile;
  workouts: Workout[];
  achievements?: ReadonlyArray<AchievementStatus>;
  embedded?: boolean;
  onOpenGlossary?: (termId?: string) => void;
  onNavigateToTarget?: () => void;
}) {
  const [localGlossaryOpen, setLocalGlossaryOpen] = useState(false);
  const [localGlossaryTermId, setLocalGlossaryTermId] = useState<string | null>(null);

  const openTerm = (termId?: string) => {
    if (onOpenGlossary) {
      onOpenGlossary(termId);
    } else {
      setLocalGlossaryTermId(termId ?? null);
      setLocalGlossaryOpen(true);
    }
  };

  const now = Date.now();
  const status30d = useMemo(
    () => computeDevelopmentStatus30d(workouts, profile, now),
    [workouts, profile, now],
  );
  const headToHead = useMemo(
    () => computeHeadToHeadComparison(workouts, now),
    [workouts, now],
  );
  const activeTarget = useMemo(
    () => computeActiveTargetProjection(workouts, profile, now),
    [workouts, profile, now],
  );
  const consistency14 = useMemo(
    () => build14DayConsistencyDots(workouts, now),
    [workouts, now],
  );
  const activeShoe = useMemo(
    () => getActiveShoeSummary(workouts, loadShoes()),
    [workouts],
  );
  const legacyCount30d = useMemo(() => {
    const minDate = now - 30 * 86_400_000;
    return workouts.filter(
      (w) =>
        Number.isFinite(w.date) &&
        w.date >= minDate &&
        w.date <= now &&
        (w.parserVersion ?? 1) < CURRENT_PARSER_VERSION,
    ).length;
  }, [workouts, now]);

  const statusToneStyle = badgeStyleByTone(status30d.tone);

  // Delta formatting untuk Grid 3 Metrik Utama
  const paceDeltaBadge = useMemo(() => {
    const d = status30d.easyPace.deltaSec;
    if (d == null) return { text: 'Belum ada pembanding', cls: 'text-zinc-500' };
    if (d <= -2) return { text: `Lebih cepat ${Math.abs(d)} dtk/km`, cls: 'text-[#C6F432]' };
    if (d >= 3) return { text: `+${d} dtk/km lebih lambat`, cls: 'text-amber-300' };
    return { text: 'Stabil vs 2 mgg lalu', cls: 'text-sky-300' };
  }, [status30d.easyPace.deltaSec]);

  const efDeltaBadge = useMemo(() => {
    const pct = status30d.aerobicEf.deltaPct;
    if (pct == null) return { text: 'Belum ada pembanding', cls: 'text-zinc-500', trend: 'none' as const };
    if (pct >= 1) return { text: `+${dec(pct, 1)}% lebih hemat`, cls: 'text-[#C6F432]', trend: 'up' as const };
    if (pct <= -2) return { text: `${dec(pct, 1)}% menurun`, cls: 'text-rose-400', trend: 'down' as const };
    const trend = pct > 0 ? ('up' as const) : pct < 0 ? ('down' as const) : ('flat' as const);
    return { text: `${pct > 0 ? '+' : ''}${dec(pct, 1)}% stabil`, cls: 'text-sky-300', trend };
  }, [status30d.aerobicEf.deltaPct]);

  const cadenceBadge = useMemo(() => {
    const d = status30d.cadence.deltaSpm;
    const t = status30d.cadence.targetStatus;
    const deltaPart = d == null ? '' : d > 0 ? `+${d} spm · ` : d < 0 ? `${d} spm · ` : '0 spm · ';
    if (t === 'optimal') {
      return {
        text: `${deltaPart}Ideal (${CADENCE_TARGET_RANGE[0]}–${CADENCE_TARGET_RANGE[1]})`,
        cls: 'text-[#C6F432]',
      };
    }
    if (t === 'below') {
      return {
        text: `${deltaPart}Target ${CADENCE_TARGET_RANGE[0]}–${CADENCE_TARGET_RANGE[1]}`,
        cls: 'text-amber-300',
      };
    }
    if (t === 'above') {
      return {
        text: `${deltaPart}Tinggi (> ${CADENCE_TARGET_RANGE[1]})`,
        cls: 'text-sky-300',
      };
    }
    return {
      text: `Target ${CADENCE_TARGET_RANGE[0]}–${CADENCE_TARGET_RANGE[1]} spm`,
      cls: 'text-zinc-500',
    };
  }, [status30d.cadence.deltaSpm, status30d.cadence.targetStatus]);

  // Status ringkas EWMA ACWR (0.8–1.3 hijau aman, 1.3–1.5 amber waspada, >1.5 merah)
  const acwrVal = status30d.ewmaAcwr;
  const acwrState = useMemo(() => {
    if (acwrVal == null) {
      return {
        badge: 'Data Awal',
        cls: 'border-white/[0.08] bg-white/[0.04] text-zinc-400',
        note: 'Butuh lebih banyak sesi lari untuk menghitung rasio beban 7 vs 28 hari.',
      };
    }
    if (acwrVal > 1.5) {
      return {
        badge: 'Risiko Tinggi',
        cls: 'border-rose-500/35 bg-rose-500/10 text-rose-400',
        note: 'Lonjakan beban 7 hari melampaui 1,50. Prioritaskan istirahat atau recovery ringan.',
      };
    }
    if (acwrVal > ACWR_SWEET_SPOT_MAX) {
      return {
        badge: 'Waspada',
        cls: 'border-amber-400/35 bg-amber-400/10 text-amber-300',
        note: 'Beban di atas batas optimal (1,30). Pantau rasa pegal & jaga tidur cukup.',
      };
    }
    if (acwrVal < ACWR_SWEET_SPOT_MIN) {
      return {
        badge: 'Ringan',
        cls: 'border-sky-400/35 bg-sky-400/10 text-sky-300',
        note: 'Beban 7 hari di bawah kebiasaan 28 hari; aman naikkan volume bertahap.',
      };
    }
    return {
      badge: 'Zona Aman',
      cls: 'border-[#C6F432]/30 bg-[#C6F432]/10 text-[#C6F432]',
      note: 'Rasio beban 7 vs 28 hari dalam zona adaptasi aman (0,80–1,30).',
    };
  }, [acwrVal]);

  return (
    <div className="space-y-5">
      {!embedded && (
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-2xl font-bold text-white">Analitik</h1>
        </div>
      )}

      {/* 1. KARTU UTAMA: STATUS PERKEMBANGAN (30 HARI TERAKHIR) */}
      <section
        aria-label="Status Perkembangan 30 Hari Terakhir"
        className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151518]"
      >
        <div className="space-y-2.5 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold text-white">
                Status Perkembangan · 30 Hari
              </h2>
              <p className="mt-0.5 text-[11px] tabular-nums text-zinc-400">
                14 hr terakhir ({status30d.runsCurrent14Count} lari) vs 14–28 hr lalu ({status30d.runsPrev14Count} lari)
              </p>
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusToneStyle.pill}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${statusToneStyle.dot}`} aria-hidden />
              {status30d.badge}
            </span>
          </div>

          <p className="text-[13px] leading-relaxed text-zinc-300">{status30d.summaryText}</p>
          {legacyCount30d > 0 && (
            <p className="text-[11px] leading-snug text-zinc-500">
              Catatan: {legacyCount30d} sesi dalam 30 hari terakhir berasal dari format impor lama; impor ulang berkas asli untuk akurasi split &amp; zona HR terbaru.
            </p>
          )}
        </div>

        {/* 3 Metrik Utama: flat divide-y / divide-x tanpa card-in-card */}
        <div className="grid grid-cols-1 divide-y divide-white/[0.08] border-t border-white/[0.08] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {/* 1. Tren Pace Lari Santai (Z2) */}
          <div className="px-4 py-3.5">
            <p className="font-mono text-2xl font-extrabold tracking-tight tabular-nums text-white">
              {status30d.easyPace.currentSec != null
                ? fmtPace(status30d.easyPace.currentSec)
                : '–'}
              {status30d.easyPace.currentSec != null && (
                <span className="ml-1 font-sans text-xs font-medium text-zinc-400">/km</span>
              )}
            </p>
            <p className="mt-1 text-xs font-medium text-zinc-400">Pace Santai (Z2)</p>
            <p className={`mt-1 text-[11px] font-semibold tabular-nums ${paceDeltaBadge.cls}`}>
              {paceDeltaBadge.text}
            </p>
          </div>

          {/* 2. Tren HR pada Pace Setara (Aerobic EF) */}
          <div className="px-4 py-3.5">
            <div className="flex items-baseline gap-2">
              <p className="font-mono text-2xl font-extrabold tracking-tight tabular-nums text-white">
                {status30d.aerobicEf.currentEf != null
                  ? dec(status30d.aerobicEf.currentEf, 2)
                  : '–'}
              </p>
              {status30d.aerobicEf.currentAvgHr != null && (
                <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                  {status30d.aerobicEf.currentAvgHr} bpm
                </span>
              )}
            </div>
            <p className="mt-1 text-xs font-medium text-zinc-400">Aerobic EF (Lari)</p>
            <p className={`mt-1 inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${efDeltaBadge.cls}`}>
              {efDeltaBadge.trend === 'up' && <TrendingUp size={13} strokeWidth={1.75} aria-hidden />}
              {efDeltaBadge.trend === 'down' && <TrendingDown size={13} strokeWidth={1.75} aria-hidden />}
              {efDeltaBadge.trend === 'flat' && <Minus size={13} strokeWidth={1.75} aria-hidden />}
              <span>{efDeltaBadge.text}</span>
            </p>
          </div>

          {/* 3. Konsistensi Kadens Lari */}
          <div className="px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-mono text-2xl font-extrabold tracking-tight tabular-nums text-white">
                {status30d.cadence.currentSpm != null ? status30d.cadence.currentSpm : '–'}
                {status30d.cadence.currentSpm != null && (
                  <span className="ml-1 font-sans text-xs font-medium text-zinc-400">spm</span>
                )}
              </p>
              <button
                type="button"
                onClick={() => openTerm('cadence')}
                aria-label="Penjelasan Kadens di Kamus"
                className="inline-flex min-h-[44px] items-center gap-0.5 -my-2.5 -mr-1 px-1 text-[11px] font-semibold text-zinc-400 transition hover:text-[#C6F432] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
              >
                <span>Kamus</span>
                <ChevronRight size={13} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
            <p className="mt-1 text-xs font-medium text-zinc-400">Kadens Lari</p>
            <p className={`mt-1 text-[11px] font-semibold tabular-nums ${cadenceBadge.cls}`}>
              {cadenceBadge.text}
            </p>
          </div>
        </div>
      </section>

      {/* 2. GRAFIK TREN PERKEMBANGAN (4 Minggu | 8 Minggu | Semua + Filter Tipe Sesi) */}
      <ProgressionChartsCard profile={profile} workouts={workouts} now={now} />

      {/* 3. RINGKASAN BEBAN (EWMA ACWR) & KONSISTENSI 14 HARI */}
      <section
        aria-label="Beban Latihan dan Konsistensi"
        className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151518]"
      >
        <div className="grid grid-cols-1 divide-y divide-white/[0.08] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          {/* EWMA ACWR */}
          <article className="flex flex-col justify-between gap-2 p-4">
            <div>
              <div className="flex items-start justify-between gap-2">
                <p className="font-mono text-2xl font-extrabold tracking-tight tabular-nums text-white">
                  {acwrVal != null ? dec(acwrVal, 2) : '–'}
                </p>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${acwrState.cls}`}>
                  {acwrState.badge}
                </span>
              </div>
              <h3 className="mt-1 text-xs font-medium text-zinc-400">
                Rasio Beban (EWMA ACWR)
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">{acwrState.note}</p>
            </div>
            <button
              type="button"
              onClick={() => openTerm('acwr')}
              className="inline-flex min-h-[44px] items-center gap-0.5 self-start -mb-2 text-xs font-semibold text-zinc-300 transition hover:text-[#C6F432] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
            >
              <span>Arti ACWR di Kamus</span>
              <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
            </button>
          </article>

          {/* Konsistensi 14 Hari */}
          <article className="flex flex-col justify-between gap-2 p-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-2xl font-extrabold tracking-tight tabular-nums text-white">
                  {consistency14.sessions}
                  <span className="ml-1 font-sans text-xs font-medium text-zinc-400">sesi</span>
                </p>
                <span className="font-mono text-xs font-semibold tabular-nums text-zinc-300">
                  {consistency14.totalKm.toFixed(1).replace('.', ',')} km
                </span>
              </div>
              <h3 className="mt-1 text-xs font-medium text-zinc-400">
                Volume &amp; Konsistensi 14 Hari
              </h3>
              <div
                className="mt-3 flex items-center gap-1.5"
                aria-label="Titik aktivitas 14 hari terakhir"
              >
                {consistency14.activeDots.map((active, idx) => (
                  <span
                    key={idx}
                    title={active ? `H-${13 - idx}: Ada latihan` : `H-${13 - idx}: Tidak ada latihan`}
                    className={`h-2 flex-1 rounded-full ${
                      active ? 'bg-[#C6F432]' : 'bg-white/[0.08]'
                    }`}
                  />
                ))}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                Ritme sekitar 3 sesi lari per minggu menjaga adaptasi otot dan tendon secara aman.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openTerm('easy_run')}
              className="inline-flex min-h-[44px] items-center gap-0.5 self-start -mb-2 text-xs font-semibold text-zinc-300 transition hover:text-[#C6F432] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
            >
              <span>Panduan Easy Run di Kamus</span>
              <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
            </button>
          </article>
        </div>
      </section>

      {/* 4. PROYEKSI TARGET AKTIF PROFIL */}
      <section
        aria-label={
          activeTarget.hasTarget
            ? `Proyeksi Target ${activeTarget.distanceLabel}`
            : 'Proyeksi Target Aktif'
        }
        className="space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div>
            <h2 className="font-display text-sm font-bold text-white">
              {activeTarget.hasTarget
                ? `Proyeksi Target ${activeTarget.distanceLabel}`
                : 'Proyeksi Target Aktif'}
            </h2>
            <p className="text-[11px] text-zinc-400">
              {activeTarget.hasTarget
                ? `Riegel 1,09 fase lari aktif (${activeTarget.windowDays} hari terakhir)`
                : 'Sinkron dengan jarak dan waktu target aktif'}
            </p>
          </div>
          {activeTarget.hasTarget && activeTarget.successProbabilityPct != null && (
            <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-sky-300">
              {activeTarget.successProbabilityPct}% peluang
            </span>
          )}
        </div>

        <div className="space-y-3.5 rounded-2xl border border-white/[0.08] bg-[#151518] p-4">
          {!activeTarget.hasTarget ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-semibold text-zinc-200">Belum ada target aktif</p>
                <p className="text-xs leading-relaxed text-zinc-400">
                  {activeTarget.statusMessage}
                </p>
              </div>
              {onNavigateToTarget && (
                <button
                  type="button"
                  onClick={onNavigateToTarget}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-[#C6F432]/35 bg-[#C6F432]/10 px-3.5 text-xs font-bold text-[#C6F432] transition hover:bg-[#C6F432]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
                >
                  <span>Atur Target</span>
                  <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
                </button>
              )}
            </div>
          ) : activeTarget.hasData && activeTarget.estimatedFormatted ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="font-mono text-3xl font-extrabold tracking-tight tabular-nums text-white">
                      {activeTarget.estimatedFormatted}
                    </span>
                    {activeTarget.estimatedPaceFormatted && (
                      <span className="font-mono text-xs font-bold tabular-nums text-zinc-300">
                        {activeTarget.estimatedPaceFormatted}
                      </span>
                    )}
                    {activeTarget.gapSec != null && activeTarget.gapSec > 0 && (
                      <span className="font-mono text-[11px] font-semibold tabular-nums text-amber-300">
                        +{Math.floor(activeTarget.gapSec / 60)}:{String(activeTarget.gapSec % 60).padStart(2, '0')}
                        {activeTarget.gapPaceSecPerKm != null && activeTarget.gapPaceSecPerKm > 0
                          ? ` (+${activeTarget.gapPaceSecPerKm} dtk/km)`
                          : ''}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs font-medium text-zinc-400">
                    Estimasi {activeTarget.distanceLabel} saat ini · Target {activeTarget.targetFormatted}
                    {activeTarget.targetPaceFormatted ? ` (${activeTarget.targetPaceFormatted})` : ''}
                  </p>
                </div>

                {activeTarget.vdotScore != null && (
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-xl font-extrabold tabular-nums text-white">
                      {dec(activeTarget.vdotScore, 1)}
                    </p>
                    <p className="text-[11px] font-medium text-zinc-400">VDOT</p>
                  </div>
                )}
              </div>

              {/* Progress Bar Dinamis Menuju Target Aktif */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-zinc-400">
                  <span>{activeTarget.baselineFormatted}</span>
                  <span className="font-bold text-white">{activeTarget.progressPct}%</span>
                  <span className="font-bold text-[#C6F432]">{activeTarget.targetFormatted}</span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={activeTarget.progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Progres menuju ${activeTarget.distanceLabel} ${activeTarget.targetFormatted}`}
                  className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]"
                >
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      activeTarget.achieved
                        ? 'bg-[#C6F432]'
                        : 'bg-gradient-to-r from-[#38BDF8] to-[#C6F432]'
                    }`}
                    style={{ width: `${activeTarget.progressPct}%` }}
                  />
                </div>
              </div>

              <p
                className={`text-xs font-medium leading-relaxed ${
                  activeTarget.achieved ? 'text-[#C6F432]' : 'text-zinc-300'
                }`}
              >
                {activeTarget.statusMessage}
              </p>

              {activeTarget.extrapolationWarning && (
                <p className="text-[11px] leading-snug text-amber-300">
                  {activeTarget.extrapolationWarning}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-2">
                <p className="text-[11px] tabular-nums text-zinc-400">
                  {activeTarget.basisLabel
                    ? `Basis: ${activeTarget.basisLabel} · ${activeTarget.qualifyingSessions} sesi`
                    : `${activeTarget.qualifyingSessions} sesi memenuhi syarat`}
                </p>
                {onNavigateToTarget && (
                  <button
                    type="button"
                    onClick={onNavigateToTarget}
                    className="inline-flex min-h-[44px] items-center gap-0.5 -my-2 text-xs font-semibold text-[#C6F432] transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
                  >
                    <span>Detail &amp; Simulator</span>
                    <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex-1 text-xs leading-relaxed text-zinc-400">{activeTarget.statusMessage}</p>
              {onNavigateToTarget && (
                <button
                  type="button"
                  onClick={onNavigateToTarget}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-0.5 text-xs font-semibold text-[#C6F432] transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
                >
                  <span>Detail &amp; Simulator</span>
                  <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 5. PERBANDINGAN HEAD-TO-HEAD (SESI TERBARU VS BASELINE 2–4 MINGGU LALU) */}
      <section aria-label="Perbandingan Head-to-Head" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div>
            <h2 className="font-display text-sm font-bold text-white">
              Perbandingan Head-to-Head
            </h2>
            <p className="text-[11px] text-zinc-400">
              Sesi terbaru vs sesi bertipe sama 2–4 minggu lalu
            </p>
          </div>
          <span className="rounded-full border border-white/[0.08] bg-[#151518] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-zinc-300">
            {headToHead.workoutTypeLabel}
            {headToHead.daysBetween != null ? ` · ${headToHead.daysBetween} hr` : ''}
          </span>
        </div>

        {headToHead.available ? (
          <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151518]">
            {/* Info Pasangan Sesi */}
            <div className="grid grid-cols-1 divide-y divide-white/[0.08] border-b border-white/[0.08] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
              <div className="min-w-0 px-4 py-3">
                <span className="text-[11px] font-medium text-zinc-400">
                  Patokan · {headToHead.baselineDateLabel}
                </span>
                <p className="mt-0.5 truncate text-xs font-semibold text-zinc-200">
                  {headToHead.baselineTitle}
                  {headToHead.usedActivePhaseBaseline ? ' · fase lari' : ''}
                </p>
              </div>
              <div className="min-w-0 px-4 py-3">
                <span className="text-[11px] font-semibold text-[#C6F432]">
                  Terbaru · {headToHead.latestDateLabel}
                </span>
                <p className="mt-0.5 truncate text-xs font-bold text-white">
                  {headToHead.latestTitle}
                  {headToHead.usedActivePhaseLatest ? ' · fase lari' : ''}
                </p>
              </div>
            </div>

            {/* Tabel 4 Baris Metrik */}
            <div className="divide-y divide-white/[0.08]">
              <div className="grid grid-cols-[1.15fr_0.9fr_0.9fr_0.9fr] items-center gap-2 px-4 py-2 text-[11px] font-medium text-zinc-400">
                <span>Metrik</span>
                <span className="text-right">Patokan</span>
                <span className="text-right">Terbaru</span>
                <span className="text-right">Selisih</span>
              </div>

              {headToHead.rows.map((row) => {
                const deltaCls =
                  row.tone === 'good'
                    ? 'text-[#C6F432]'
                    : row.tone === 'bad'
                      ? 'text-rose-400'
                      : 'text-zinc-400';
                return (
                  <div
                    key={row.id}
                    className="grid grid-cols-[1.15fr_0.9fr_0.9fr_0.9fr] items-center gap-2 px-4 py-3 text-xs"
                  >
                    <span className="font-medium text-zinc-300">{row.label}</span>
                    <span className="text-right font-mono text-[11px] tabular-nums text-zinc-400">
                      {row.baselineDisplay}
                    </span>
                    <span className="text-right font-mono text-xs font-bold tabular-nums text-white">
                      {row.latestDisplay}
                    </span>
                    <span className={`text-right font-mono text-[11px] font-bold tabular-nums ${deltaCls}`}>
                      {row.deltaDisplay}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.08] bg-[#151518] p-4 text-xs text-zinc-400">
            {headToHead.latestDateLabel !== '–' ? (
              <p className="leading-relaxed">
                Sesi terakhir tercatat pada{' '}
                <strong className="text-zinc-200">{headToHead.latestDateLabel}</strong> (
                {headToHead.latestTitle}). Perbandingan muncul otomatis setelah tersedia sesi{' '}
                <strong className="text-zinc-200">{headToHead.workoutTypeLabel}</strong> dari 2–4
                minggu sebelumnya.
              </p>
            ) : (
              <p>Belum ada sesi lari yang dapat dibandingkan.</p>
            )}
          </div>
        )}
      </section>

      {/* 6. PELACAK UMUR SEPATU */}
      <section aria-label="Pelacak Umur Sepatu" className="space-y-2 border-t border-white/[0.08] pt-4">
        {activeShoe ? (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <Footprints size={15} strokeWidth={1.75} className="shrink-0 text-zinc-400" aria-hidden />
                <span className="truncate font-semibold text-white">{activeShoe.name}</span>
              </div>
              <span
                className={`shrink-0 font-mono text-[11px] font-bold tabular-nums ${
                  activeShoe.status === 'replace'
                    ? 'text-rose-400'
                    : activeShoe.status === 'warn'
                      ? 'text-amber-300'
                      : 'text-zinc-200'
                }`}
              >
                {Math.round(activeShoe.totalKm)} / {Math.round(activeShoe.maxKm)} km{' '}
                <span className="font-sans font-normal text-zinc-400">
                  ({activeShoe.pctRemaining}% {activeShoe.status === 'replace' ? 'Aus' : 'Prima'})
                </span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  activeShoe.status === 'replace'
                    ? 'bg-rose-500'
                    : activeShoe.status === 'warn'
                      ? 'bg-amber-400'
                      : 'bg-[#C6F432]'
                }`}
                style={{ width: `${activeShoe.pctUsed}%` }}
              />
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
            <span className="flex items-center gap-2">
              <Footprints size={15} strokeWidth={1.75} className="shrink-0 text-zinc-500" aria-hidden />
              <span>Belum ada sepatu aktif terdaftar</span>
            </span>
            <span className="text-[11px] text-zinc-500">Atur di Profil</span>
          </div>
        )}
      </section>

      {!onOpenGlossary && (
        <GlossarySheet
          open={localGlossaryOpen}
          initialTermId={localGlossaryTermId}
          onClose={() => setLocalGlossaryOpen(false)}
        />
      )}
    </div>
  );
}

