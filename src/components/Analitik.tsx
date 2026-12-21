import { useMemo, useState } from 'react';
import { Footprints } from 'lucide-react';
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
        pill: 'border-[#BEF264]/35 bg-[#BEF264]/15 text-[#BEF264]',
        dot: 'bg-[#BEF264]',
      };
    case 'bad':
      return {
        pill: 'border-rose-500/35 bg-rose-500/15 text-rose-400',
        dot: 'bg-rose-400',
      };
    case 'warn':
      return {
        pill: 'border-amber-400/35 bg-amber-400/15 text-amber-300',
        dot: 'bg-amber-400',
      };
    case 'info':
      return {
        pill: 'border-sky-400/35 bg-sky-400/15 text-sky-300',
        dot: 'bg-sky-400',
      };
    default:
      return {
        pill: 'border-white/15 bg-[#1A1A20] text-zinc-300',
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
    if (d == null) return { text: 'Belum ada pembanding', cls: 'text-zinc-400' };
    if (d <= -2) return { text: `Lebih cepat ${Math.abs(d)} dtk/km`, cls: 'text-[#BEF264]' };
    if (d >= 3) return { text: `+${d} dtk/km lebih lambat`, cls: 'text-amber-300' };
    return { text: 'Stabil vs 2 mgg lalu', cls: 'text-sky-300' };
  }, [status30d.easyPace.deltaSec]);

  const efDeltaBadge = useMemo(() => {
    const pct = status30d.aerobicEf.deltaPct;
    if (pct == null) return { text: 'Belum ada pembanding', cls: 'text-zinc-400', arrow: '' };
    if (pct >= 1) return { text: `+${dec(pct, 1)}% lebih hemat`, cls: 'text-[#BEF264]', arrow: '▲' };
    if (pct <= -2) return { text: `${dec(pct, 1)}% menurun`, cls: 'text-rose-400', arrow: '▼' };
    const arrow = pct > 0 ? '▲' : pct < 0 ? '▼' : '•';
    return { text: `${pct > 0 ? '+' : ''}${dec(pct, 1)}% stabil`, cls: 'text-sky-300', arrow };
  }, [status30d.aerobicEf.deltaPct]);

  const cadenceBadge = useMemo(() => {
    const d = status30d.cadence.deltaSpm;
    const t = status30d.cadence.targetStatus;
    const deltaPart = d == null ? '' : d > 0 ? `+${d} spm · ` : d < 0 ? `${d} spm · ` : '0 spm · ';
    if (t === 'optimal') {
      return {
        text: `${deltaPart}Ideal (${CADENCE_TARGET_RANGE[0]}–${CADENCE_TARGET_RANGE[1]})`,
        cls: 'text-[#BEF264]',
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
      cls: 'text-zinc-400',
    };
  }, [status30d.cadence.deltaSpm, status30d.cadence.targetStatus]);

  // Status ringkas EWMA ACWR (0.8–1.3 hijau aman, 1.3–1.5 amber waspada, >1.5 merah)
  const acwrVal = status30d.ewmaAcwr;
  const acwrState = useMemo(() => {
    if (acwrVal == null) {
      return {
        badge: 'Data Awal',
        cls: 'border-white/10 bg-[#18181D] text-zinc-400',
        note: 'Butuh lebih banyak sesi lari untuk menghitung rasio beban 7 vs 28 hari.',
      };
    }
    if (acwrVal > 1.5) {
      return {
        badge: 'Risiko Tinggi (>1,5)',
        cls: 'border-rose-500/40 bg-rose-500/15 text-rose-400',
        note: 'Lonjakan beban 7 hari melampaui 1,50. Prioritaskan istirahat atau recovery run ringan.',
      };
    }
    if (acwrVal > ACWR_SWEET_SPOT_MAX) {
      return {
        badge: 'Waspada (1,3–1,5)',
        cls: 'border-amber-400/40 bg-amber-400/15 text-amber-300',
        note: 'Beban mulai naik di atas batas optimal (1,30). Pantau rasa pegal & jaga tidur cukup.',
      };
    }
    if (acwrVal < ACWR_SWEET_SPOT_MIN) {
      return {
        badge: 'Ringan (<0,8)',
        cls: 'border-sky-400/35 bg-sky-400/15 text-sky-300',
        note: 'Beban minggu ini lebih rendah dari kebiasaan 28 hari; aman naikkan volume bertahap.',
      };
    }
    return {
      badge: 'Zona Aman (0,8–1,3)',
      cls: 'border-[#BEF264]/35 bg-[#BEF264]/15 text-[#BEF264]',
      note: 'Rasio beban 7 vs 28 hari berada dalam zona adaptasi aman (0,80–1,30).',
    };
  }, [acwrVal]);

  return (
    <div className="space-y-5">
      {!embedded && (
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-xl font-extrabold text-white">Analitik</h1>
        </div>
      )}

      {/* 1. KARTU UTAMA: STATUS PERKEMBANGAN (30 HARI TERAKHIR) */}
      <section
        aria-label="Status Perkembangan 30 Hari Terakhir"
        className="space-y-3.5 rounded-2xl border border-white/10 bg-[#121216] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="font-display text-sm font-extrabold text-white">
              Status Perkembangan (30 Hari Terakhir)
            </h2>
            <p className="font-mono text-[10px] tabular-nums text-zinc-400">
              14 hari terakhir ({status30d.runsCurrent14Count} lari) vs 14–28 hari lalu (
              {status30d.runsPrev14Count} lari)
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-extrabold ${statusToneStyle.pill}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${statusToneStyle.dot}`} aria-hidden />
            {status30d.badge}
          </span>
        </div>

        <p className="text-[13px] leading-relaxed text-zinc-200">{status30d.summaryText}</p>
        {legacyCount30d > 0 && (
          <p className="text-[11px] text-zinc-400">
            Catatan: {legacyCount30d} sesi dalam 30 hari terakhir berasal dari format impor lama; impor ulang berkas asli untuk akurasi split &amp; zona HR terbaru.
          </p>
        )}

        {/* Grid 3 Metrik Delta Utama */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {/* 1. Tren Pace Lari Santai (Z2) */}
          <div className="rounded-xl border border-white/10 bg-[#09090B] p-3">
            <p className="text-[11px] font-semibold text-zinc-400">Pace Lari Santai (Z2)</p>
            <p className="mt-1 font-mono text-xl font-extrabold tabular-nums text-white">
              {status30d.easyPace.currentSec != null
                ? fmtPace(status30d.easyPace.currentSec)
                : '–'}
              {status30d.easyPace.currentSec != null && (
                <span className="ml-1 text-[11px] font-semibold text-zinc-400">/km</span>
              )}
            </p>
            <p className={`mt-1 font-mono text-[11px] font-bold tabular-nums ${paceDeltaBadge.cls}`}>
              {paceDeltaBadge.text}
            </p>
          </div>

          {/* 2. Tren HR pada Pace Setara (Aerobic EF) */}
          <div className="rounded-xl border border-white/10 bg-[#09090B] p-3">
            <p className="text-[11px] font-semibold text-zinc-400">Aerobic EF (Fase Lari)</p>
            <div className="mt-1 flex items-baseline gap-2">
              <p className="font-mono text-xl font-extrabold tabular-nums text-white">
                {status30d.aerobicEf.currentEf != null
                  ? dec(status30d.aerobicEf.currentEf, 2)
                  : '–'}
              </p>
              {status30d.aerobicEf.currentAvgHr != null && (
                <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                  Avg {status30d.aerobicEf.currentAvgHr} bpm
                </span>
              )}
            </div>
            <p className={`mt-1 inline-flex items-center gap-1 font-mono text-[11px] font-bold tabular-nums ${efDeltaBadge.cls}`}>
              {efDeltaBadge.arrow && <span aria-hidden>{efDeltaBadge.arrow}</span>}
              <span>{efDeltaBadge.text}</span>
            </p>
          </div>

          {/* 3. Konsistensi Kadens Lari */}
          <div className="rounded-xl border border-white/10 bg-[#09090B] p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold text-zinc-400">Kadens Fase Lari</p>
              <button
                type="button"
                onClick={() => openTerm('cadence')}
                aria-label="Penjelasan Kadens di Kamus"
                className="rounded text-[10px] font-semibold text-sky-400 transition hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
              >
                Kamus →
              </button>
            </div>
            <p className="mt-1 font-mono text-xl font-extrabold tabular-nums text-white">
              {status30d.cadence.currentSpm != null ? status30d.cadence.currentSpm : '–'}
              {status30d.cadence.currentSpm != null && (
                <span className="ml-1 text-[11px] font-semibold text-zinc-400">spm</span>
              )}
            </p>
            <p className={`mt-1 font-mono text-[11px] font-bold tabular-nums ${cadenceBadge.cls}`}>
              {cadenceBadge.text}
            </p>
          </div>
        </div>
      </section>

      {/* 2. GRAFIK TREN PERKEMBANGAN (4 Minggu | 8 Minggu | Semua + Filter Tipe Sesi) */}
      <ProgressionChartsCard profile={profile} workouts={workouts} now={now} />

      {/* 3. PERBANDINGAN HEAD-TO-HEAD (SESI TERBARU VS BASELINE 2–4 MINGGU LALU) */}
      <section
        aria-label="Perbandingan Head-to-Head"
        className="space-y-3 border-t border-white/10 pt-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-extrabold text-white">
              Perbandingan Head-to-Head
            </h2>
            <p className="text-[11px] text-zinc-400">
              Sesi lari terbaru vs sesi bertipe sama 2–4 minggu sebelumnya
            </p>
          </div>
          <span className="rounded-full border border-white/10 bg-[#1A1A20] px-2.5 py-0.5 font-mono text-[10px] font-bold text-zinc-200">
            {headToHead.workoutTypeLabel}
            {headToHead.daysBetween != null ? ` · selang ${headToHead.daysBetween} hari` : ''}
          </span>
        </div>

        {headToHead.available ? (
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#121216]">
            {/* Info Pasangan Sesi */}
            <div className="grid grid-cols-1 gap-2 border-b border-white/10 bg-[#09090B]/80 px-3.5 py-2.5 sm:grid-cols-2">
              <div className="min-w-0">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  Patokan ({headToHead.baselineDateLabel})
                </span>
                <p className="truncate text-xs font-semibold text-zinc-300">
                  {headToHead.baselineTitle}
                  {headToHead.usedActivePhaseBaseline ? ' · fase lari' : ''}
                </p>
              </div>
              <div className="min-w-0">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#BEF264]">
                  Terbaru ({headToHead.latestDateLabel})
                </span>
                <p className="truncate text-xs font-bold text-white">
                  {headToHead.latestTitle}
                  {headToHead.usedActivePhaseLatest ? ' · fase lari' : ''}
                </p>
              </div>
            </div>

            {/* Tabel 4 Baris Metrik */}
            <div className="divide-y divide-white/10">
              <div className="grid grid-cols-[1.2fr_0.9fr_0.9fr_0.9fr] items-center gap-2 px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                <span>Metrik</span>
                <span className="text-right">Patokan</span>
                <span className="text-right">Terbaru</span>
                <span className="text-right">Selisih</span>
              </div>

              {headToHead.rows.map((row) => {
                const deltaCls =
                  row.tone === 'good'
                    ? 'border-[#BEF264]/30 bg-[#BEF264]/15 text-[#BEF264]'
                    : row.tone === 'bad'
                      ? 'border-rose-500/35 bg-rose-500/15 text-rose-400'
                      : 'border-white/10 bg-[#1A1A20] text-zinc-300';
                return (
                  <div
                    key={row.id}
                    className="grid grid-cols-[1.2fr_0.9fr_0.9fr_0.9fr] items-center gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <span className="font-semibold text-zinc-200">{row.label}</span>
                    <span className="text-right font-mono text-[11px] tabular-nums text-zinc-400">
                      {row.baselineDisplay}
                    </span>
                    <span className="text-right font-mono text-[11px] font-bold tabular-nums text-white">
                      {row.latestDisplay}
                    </span>
                    <div className="flex justify-end">
                      <span
                        className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-extrabold tabular-nums ${deltaCls}`}
                      >
                        {row.deltaDisplay}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-[#121216] p-4 text-xs text-zinc-400">
            {headToHead.latestDateLabel !== '–' ? (
              <p className="leading-relaxed">
                Sesi terakhir tercatat pada{' '}
                <strong className="text-zinc-200">{headToHead.latestDateLabel}</strong> (
                {headToHead.latestTitle}). Perbandingan Head-to-Head muncul otomatis setelah tersedia
                sesi <strong className="text-zinc-200">{headToHead.workoutTypeLabel}</strong> dari
                2–4 minggu sebelumnya.
              </p>
            ) : (
              <p>Belum ada sesi lari yang dapat dibandingkan.</p>
            )}
          </div>
        )}
      </section>

      {/* 4. PROYEKSI TARGET AKTIF PROFIL */}
      <section
        aria-label={
          activeTarget.hasTarget
            ? `Proyeksi Target ${activeTarget.distanceLabel}`
            : 'Proyeksi Target Aktif'
        }
        className="space-y-3 border-t border-white/10 pt-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-extrabold text-white">
              {activeTarget.hasTarget
                ? `Proyeksi Target ${activeTarget.distanceLabel} ${activeTarget.targetFormatted}`
                : 'Proyeksi Target Aktif'}
            </h2>
            <p className="text-[11px] text-zinc-400">
              {activeTarget.hasTarget
                ? `Estimasi Riegel 1,09 fase lari aktif (< 10:00/km) ${activeTarget.windowDays} hari terakhir`
                : 'Sinkron dengan jarak dan waktu target aktif Anda'}
            </p>
          </div>
          {activeTarget.hasTarget && (
            <div className="flex flex-wrap items-center gap-1.5">
              {activeTarget.successProbabilityPct != null && (
                <span className="rounded-full border border-sky-400/35 bg-sky-400/10 px-2.5 py-0.5 font-mono text-[10px] font-extrabold tabular-nums text-sky-300">
                  {activeTarget.successProbabilityPct}% Peluang Berhasil
                </span>
              )}
              <span className="rounded-full border border-[#BEF264]/30 bg-[#BEF264]/10 px-2.5 py-0.5 font-mono text-[10px] font-extrabold text-[#BEF264]">
                Target {activeTarget.targetFormatted}
                {activeTarget.targetPaceFormatted ? ` (${activeTarget.targetPaceFormatted})` : ''}
              </span>
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-2xl border border-white/10 bg-[#121216] p-4">
          {!activeTarget.hasTarget ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-bold text-zinc-200">Belum ada target aktif</p>
                <p className="text-xs leading-relaxed text-zinc-400">
                  {activeTarget.statusMessage}
                </p>
              </div>
              {onNavigateToTarget && (
                <button
                  type="button"
                  onClick={onNavigateToTarget}
                  className="shrink-0 rounded-lg border border-[#BEF264]/35 bg-[#BEF264]/10 px-3 py-1.5 text-xs font-bold text-[#BEF264] transition hover:bg-[#BEF264]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                >
                  Atur Target →
                </button>
              )}
            </div>
          ) : activeTarget.hasData && activeTarget.estimatedFormatted ? (
            <>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <span className="text-[11px] font-semibold text-zinc-400">
                    Estimasi Waktu {activeTarget.distanceLabel} Saat Ini
                  </span>
                  <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                    <span className="font-mono text-3xl font-extrabold tabular-nums text-white">
                      {activeTarget.estimatedFormatted}
                    </span>
                    {activeTarget.estimatedPaceFormatted && (
                      <span className="font-mono text-xs font-bold text-[#BEF264]">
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
                </div>

                {activeTarget.vdotScore != null && (
                  <div className="text-right">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      VDOT
                    </span>
                    <p className="font-mono text-lg font-extrabold tabular-nums text-sky-300">
                      {dec(activeTarget.vdotScore, 1)}
                    </p>
                  </div>
                )}
              </div>

              {/* Progress Bar Dinamis Menuju Target Aktif */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                  <span>Patokan {activeTarget.baselineFormatted}</span>
                  <span className="font-bold text-white">{activeTarget.progressPct}%</span>
                  <span className="font-bold text-[#BEF264]">
                    Target {activeTarget.targetFormatted}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={activeTarget.progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Progres menuju ${activeTarget.distanceLabel} ${activeTarget.targetFormatted}`}
                  className="h-2.5 w-full overflow-hidden rounded-full bg-[#09090B]"
                >
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      activeTarget.achieved
                        ? 'bg-[#BEF264]'
                        : 'bg-gradient-to-r from-[#38BDF8] to-[#BEF264]'
                    }`}
                    style={{ width: `${activeTarget.progressPct}%` }}
                  />
                </div>
              </div>

              <p
                className={`text-xs font-bold leading-relaxed ${
                  activeTarget.achieved ? 'text-[#BEF264]' : 'text-zinc-200'
                }`}
              >
                {activeTarget.statusMessage}
              </p>

              {activeTarget.extrapolationWarning && (
                <p className="text-[11px] leading-snug text-amber-300">
                  {activeTarget.extrapolationWarning}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <p className="font-mono text-[10px] text-zinc-400">
                  {activeTarget.basisLabel
                    ? `Basis terbaik: ${activeTarget.basisLabel} · ${activeTarget.qualifyingSessions} sesi memenuhi syarat`
                    : `${activeTarget.qualifyingSessions} sesi memenuhi syarat`}
                </p>
                {onNavigateToTarget && (
                  <button
                    type="button"
                    onClick={onNavigateToTarget}
                    className="rounded text-[11px] font-bold text-[#BEF264] transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                  >
                    Detail &amp; Simulator →
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs leading-relaxed text-zinc-400">{activeTarget.statusMessage}</p>
              {onNavigateToTarget && (
                <button
                  type="button"
                  onClick={onNavigateToTarget}
                  className="shrink-0 rounded text-[11px] font-bold text-[#BEF264] transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                >
                  Detail &amp; Simulator →
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* RINGKASAN BEBAN (EWMA ACWR) & KONSISTENSI 14 HARI (maks 1-2 baris + Kamus) */}
      <section
        aria-label="Beban Latihan dan Konsistensi"
        className="grid grid-cols-1 gap-3 border-t border-white/10 pt-5 sm:grid-cols-2"
      >
        {/* EWMA ACWR */}
        <article className="flex flex-col justify-between space-y-2 rounded-2xl border border-white/10 bg-[#121216] p-3.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-zinc-300">EWMA ACWR (Beban Kerja)</h3>
              <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-extrabold tabular-nums ${acwrState.cls}`}>
                {acwrState.badge}
              </span>
            </div>
            <p className="font-mono text-2xl font-extrabold tabular-nums text-white">
              {acwrVal != null ? dec(acwrVal, 2) : '–'}
            </p>
            <p className="text-xs leading-snug text-zinc-400">{acwrState.note}</p>
          </div>
          <button
            type="button"
            onClick={() => openTerm('acwr')}
            className="inline-flex min-h-[36px] items-center self-start rounded text-xs font-semibold text-sky-400 transition hover:text-sky-300 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            Pelajari istilahnya di Kamus →
          </button>
        </article>

        {/* Konsistensi 14 Hari */}
        <article className="flex flex-col justify-between space-y-2 rounded-2xl border border-white/10 bg-[#121216] p-3.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-zinc-300">Konsistensi 14 Hari</h3>
              <span className="font-mono text-[11px] font-bold tabular-nums text-zinc-400">
                {consistency14.totalKm.toFixed(1).replace('.', ',')} km
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-mono text-2xl font-extrabold tabular-nums text-white">
                {consistency14.sessions}
                <span className="ml-1 text-xs font-bold text-zinc-400">sesi</span>
              </p>
              <div className="flex items-center gap-1" aria-label="Titik aktivitas 14 hari terakhir">
                {consistency14.activeDots.map((active, idx) => (
                  <span
                    key={idx}
                    title={active ? `H-${13 - idx}: Ada latihan` : `H-${13 - idx}: Tidak ada latihan`}
                    className={`h-2 w-2 rounded-full ${
                      active ? 'bg-[#BEF264]' : 'bg-[#23232A]'
                    }`}
                  />
                ))}
              </div>
            </div>
            <p className="text-xs leading-snug text-zinc-400">
              Ritme sekitar 3 sesi lari per minggu menjaga adaptasi otot dan tendon secara aman.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openTerm('easy_run')}
            className="inline-flex min-h-[36px] items-center self-start rounded text-xs font-semibold text-sky-400 transition hover:text-sky-300 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            Pelajari istilahnya di Kamus →
          </button>
        </article>
      </section>

      {/* PELACAK UMUR SEPATU */}
      <section aria-label="Pelacak Umur Sepatu" className="space-y-2 border-t border-white/10 pt-4">
        {activeShoe ? (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <Footprints size={14} className="shrink-0 text-[#BEF264]" aria-hidden />
                <span className="truncate font-bold text-white">{activeShoe.name}</span>
              </div>
              <span
                className={`shrink-0 font-mono text-[11px] font-extrabold tabular-nums ${
                  activeShoe.status === 'replace'
                    ? 'text-rose-400'
                    : activeShoe.status === 'warn'
                      ? 'text-amber-300'
                      : 'text-[#BEF264]'
                }`}
              >
                {Math.round(activeShoe.totalKm)} / {Math.round(activeShoe.maxKm)} km{' '}
                <span className="font-normal text-zinc-400">
                  ({activeShoe.pctRemaining}% {activeShoe.status === 'replace' ? 'Aus' : 'Prima'})
                </span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1A1A20]">
              <div
                className={`h-full rounded-full ${
                  activeShoe.status === 'replace'
                    ? 'bg-rose-500'
                    : activeShoe.status === 'warn'
                      ? 'bg-amber-400'
                      : 'bg-gradient-to-r from-[#BEF264] to-[#38BDF8]'
                }`}
                style={{ width: `${activeShoe.pctUsed}%` }}
              />
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
            <span className="flex items-center gap-2">
              <Footprints size={14} className="shrink-0 text-zinc-500" aria-hidden />
              <span>Belum ada sepatu aktif terdaftar</span>
            </span>
            <span className="font-mono text-[11px] text-zinc-500">Atur di tab Profil</span>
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
