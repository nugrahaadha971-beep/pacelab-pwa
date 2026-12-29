import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Footprints,
  HelpCircle,
  TrendingUp,
} from 'lucide-react';
import type { AchievementStatus } from '../analytics/achievements';
import {
  computeActiveTargetProjection,
  computeDevelopmentStatus30d,
  computeHeadToHeadComparison,
  computeWeeklyTrendSummary,
  H2H_HR_BAD_THRESHOLD_BPM,
  H2H_HR_GOOD_THRESHOLD_BPM,
  H2H_PACE_BAD_THRESHOLD_SEC,
  H2H_PACE_GOOD_THRESHOLD_SEC,
  type HeadToHeadComparison,
  type HeadToHeadMetricRow,
  type WeeklyTrendIntensityStatus,
} from '../engine/analytics/progressionStats';
import {
  ACWR_HIGH_RISK,
  ACWR_SWEET_SPOT_MAX,
  ACWR_SWEET_SPOT_MIN,
  CURRENT_PARSER_VERSION,
} from '../analytics/thresholds';
import type { PlanSession, UserProfile, Workout } from '../analytics/types';
import {
  buildAnalyticsNarrative,
  buildH2HConclusion,
  parseHeadToHeadDeltas,
  type H2HConclusionStatus,
  type NarrativeHighlightKind,
} from '../engine/analytics/analyticsNarrative';
import { fmtPace } from '../engine/format';
import { loadShoes } from '../plans/shoeStore';
import GlossarySheet from './GlossarySheet';
import ProgressionChartsCard from './ProgressionChartsCard';
import { build14DayConsistencyDots, getActiveShoeSummary } from './statistikHelpers';

const dec = (n: number, digits = 2) => n.toFixed(digits).replace('.', ',');

function formatGapIndonesian(gapSec: number): string {
  const total = Math.max(0, Math.round(gapSec));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} jam`);
  if (mins > 0) parts.push(`${mins} menit`);
  if (secs > 0 || parts.length === 0) parts.push(`${secs} detik`);
  return parts.join(' ');
}

/** Memisahkan angka dari teks unit agar font-mono hanya dipakai untuk angka. */
function renderGapParts(gapSec: number) {
  const total = Math.max(0, Math.round(gapSec));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const chunks: Array<{ num: number; unit: string }> = [];
  if (hours > 0) chunks.push({ num: hours, unit: 'jam' });
  if (mins > 0) chunks.push({ num: mins, unit: 'menit' });
  if (secs > 0 || chunks.length === 0) chunks.push({ num: secs, unit: 'detik' });
  return chunks.map((c, idx) => (
    <span key={c.unit}>
      {idx > 0 ? ' ' : ''}
      <span className="font-mono font-bold tabular-nums text-white">{c.num}</span>{' '}
      <span className="font-bold text-white">{c.unit}</span>
    </span>
  ));
}

function formatH2HRow(row: HeadToHeadMetricRow): {
  label: string;
  baseline: string;
  latest: string;
  deltaNum: string;
  deltaUnit: string;
} {
  const stripStep = (val: string) => val.split('·')[0].trim();

  if (row.id === 'pace') {
    const cleanDelta = stripStep(row.deltaDisplay).replace(/\s*\/km$/i, '').trim();
    const dtkMatch = cleanDelta.match(/^(.+?)\s*(dtk)$/i);
    return {
      label: 'Pace /km',
      baseline: stripStep(row.baselineDisplay).replace(/\s*\/km$/i, '').trim(),
      latest: stripStep(row.latestDisplay).replace(/\s*\/km$/i, '').trim(),
      deltaNum: dtkMatch ? dtkMatch[1] : cleanDelta,
      deltaUnit: dtkMatch ? ` ${dtkMatch[2]}` : '',
    };
  }
  if (row.id === 'hr') {
    return {
      label: 'HR (bpm)',
      baseline: stripStep(row.baselineDisplay).replace(/\s*bpm$/i, '').trim(),
      latest: stripStep(row.latestDisplay).replace(/\s*bpm$/i, '').trim(),
      deltaNum: stripStep(row.deltaDisplay).replace(/\s*bpm$/i, '').trim(),
      deltaUnit: '',
    };
  }
  if (row.id === 'ef') {
    return {
      label: 'Efisiensi',
      baseline: stripStep(row.baselineDisplay),
      latest: stripStep(row.latestDisplay),
      deltaNum: stripStep(row.deltaDisplay),
      deltaUnit: '',
    };
  }
  if (row.id === 'distance') {
    return {
      label: 'Jarak (km)',
      baseline: stripStep(row.baselineDisplay).replace(/\s*km$/i, '').trim(),
      latest: stripStep(row.latestDisplay).replace(/\s*km$/i, '').trim(),
      deltaNum: stripStep(row.deltaDisplay).replace(/\s*km$/i, '').trim(),
      deltaUnit: '',
    };
  }
  // cadence_step: buang panjang langkah (· ... m) sesuai aturan tampilan
  return {
    label: 'Kadens',
    baseline: stripStep(row.baselineDisplay).replace(/\s*spm$/i, '').trim(),
    latest: stripStep(row.latestDisplay).replace(/\s*spm$/i, '').trim(),
    deltaNum: stripStep(row.deltaDisplay).replace(/\s*spm$/i, '').trim(),
    deltaUnit: '',
  };
}

function buildH2HSummary(headToHead: HeadToHeadComparison): string | null {
  if (!headToHead.available) return null;
  const { paceSecDelta: paceDelta, hrBpmDelta: hrDelta } = parseHeadToHeadDeltas(headToHead);
  const parts: string[] = [];
  if (paceDelta != null) {
    const roundedPace = Math.round(paceDelta);
    if (roundedPace <= H2H_PACE_GOOD_THRESHOLD_SEC) {
      parts.push(`Lebih cepat ${Math.abs(roundedPace)} dtk/km`);
    } else if (roundedPace >= H2H_PACE_BAD_THRESHOLD_SEC) {
      parts.push(`Lebih lambat ${roundedPace} dtk/km`);
    }
  }
  if (hrDelta != null) {
    const roundedHr = Math.round(hrDelta);
    if (roundedHr <= H2H_HR_GOOD_THRESHOLD_BPM) {
      parts.push(`HR ${Math.abs(roundedHr)} bpm lebih rendah`);
    } else if (roundedHr >= H2H_HR_BAD_THRESHOLD_BPM) {
      parts.push(`HR ${roundedHr} bpm lebih tinggi`);
    }
  }
  if (parts.length === 0) return null;
  return `${parts.join(' dengan ')}.`;
}

function h2hConclusionStyle(status: H2HConclusionStatus): {
  boxCls: string;
  labelCls: string;
  icon: JSX.Element;
} {
  switch (status) {
    case 'berkembang':
      return {
        boxCls: 'border-emerald-400/25 bg-emerald-400/10',
        labelCls: 'text-emerald-300',
        icon: <TrendingUp size={15} strokeWidth={2} className="shrink-0 text-emerald-300" aria-hidden />,
      };
    case 'stabil':
      return {
        boxCls: 'border-amber-400/25 bg-amber-400/10',
        labelCls: 'text-amber-300',
        icon: <ArrowRight size={15} strokeWidth={2} className="shrink-0 text-amber-300" aria-hidden />,
      };
    case 'menurun':
      return {
        boxCls: 'border-rose-400/25 bg-rose-400/10',
        labelCls: 'text-rose-400',
        icon: <AlertTriangle size={15} strokeWidth={2} className="shrink-0 text-rose-400" aria-hidden />,
      };
    default:
      return {
        boxCls: 'border-white/[0.08] bg-white/[0.04]',
        labelCls: 'text-zinc-300',
        icon: <HelpCircle size={15} strokeWidth={2} className="shrink-0 text-zinc-400" aria-hidden />,
      };
  }
}

function highlightMeta(kind: NarrativeHighlightKind, labelOverride?: string) {
  switch (kind) {
    case 'good': {
      const isMixed = labelOverride === 'Sebagian membaik';
      return {
        label: labelOverride ?? 'Membaik',
        labelCls: isMixed ? 'text-amber-300' : 'text-emerald-300',
        icon: (
          <TrendingUp
            size={18}
            strokeWidth={2.2}
            className={`mt-0.5 shrink-0 ${isMixed ? 'text-amber-300' : 'text-emerald-300'}`}
            aria-hidden
          />
        ),
      };
    }
    case 'watch':
      return {
        label: labelOverride ?? 'Perhatikan',
        labelCls: 'text-amber-400',
        icon: <AlertTriangle size={18} strokeWidth={2.2} className="mt-0.5 shrink-0 text-amber-400" aria-hidden />,
      };
    default:
      return {
        label: labelOverride ?? 'Langkah berikutnya',
        labelCls: 'text-sky-300',
        icon: <ArrowRight size={18} strokeWidth={2.2} className="mt-0.5 shrink-0 text-sky-300" aria-hidden />,
      };
  }
}

function easyRatioToneClass(status: WeeklyTrendIntensityStatus): string {
  switch (status) {
    case 'balanced':
      return 'text-emerald-300';
    case 'too_hard':
      return 'text-amber-400';
    case 'base_building':
      return 'text-sky-300';
    default:
      return 'text-zinc-400';
  }
}

export default function Analitik({
  profile,
  workouts,
  plannedSessions,
  embedded = false,
  onOpenGlossary,
  onNavigateToTarget,
  onNavigateToProfil,
}: {
  profile: UserProfile;
  workouts: Workout[];
  plannedSessions?: ReadonlyArray<PlanSession>;
  achievements?: ReadonlyArray<AchievementStatus>;
  embedded?: boolean;
  onOpenGlossary?: (termId?: string) => void;
  onNavigateToTarget?: () => void;
  onNavigateToProfil?: () => void;
}) {
  const [localGlossaryOpen, setLocalGlossaryOpen] = useState(false);
  const [localGlossaryTermId, setLocalGlossaryTermId] = useState<string | null>(null);
  const [chartsOpen, setChartsOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [selectedLatestId, setSelectedLatestId] = useState<string | null>(null);
  const [selectedBaselineId, setSelectedBaselineId] = useState<string | null>(null);

  const openTerm = (termId?: string) => {
    if (onOpenGlossary) {
      onOpenGlossary(termId);
    } else {
      setLocalGlossaryTermId(termId ?? null);
      setLocalGlossaryOpen(true);
    }
  };

  const now = useMemo(() => Date.now(), []);
  const status30d = useMemo(
    () => computeDevelopmentStatus30d(workouts, profile, now),
    [workouts, profile, now],
  );
  const headToHead = useMemo(
    () =>
      computeHeadToHeadComparison(workouts, now, plannedSessions, {
        ...(selectedLatestId ? { latestId: selectedLatestId } : {}),
        ...(selectedBaselineId ? { baselineId: selectedBaselineId } : {}),
      }),
    [workouts, now, plannedSessions, selectedLatestId, selectedBaselineId],
  );
  const compareOptions = headToHead.options ?? [];
  const comparedLatestDate = compareOptions.find((o) => o.id === headToHead.latestId)?.date ?? Infinity;
  const h2hConclusion = useMemo(() => {
    const keyOf = (w: Workout) => (w.id != null ? String(w.id) : String(w.date));
    const latestWorkout = headToHead.latestId
      ? workouts.find((w) => keyOf(w) === headToHead.latestId)
      : undefined;
    const baselineWorkout = headToHead.baselineId
      ? workouts.find((w) => keyOf(w) === headToHead.baselineId)
      : undefined;
    return buildH2HConclusion(headToHead, {
      latestRpe: latestWorkout?.rpe ?? null,
      baselineRpe: baselineWorkout?.rpe ?? null,
      latestIsUnscheduled: latestWorkout?.isUnscheduled === true,
      baselineIsUnscheduled: baselineWorkout?.isUnscheduled === true,
    });
  }, [headToHead, workouts]);
  const activeTarget = useMemo(
    () => computeActiveTargetProjection(workouts, profile, now),
    [workouts, profile, now],
  );
  const narrative = useMemo(
    () => buildAnalyticsNarrative({ status30d, headToHead, activeTarget, now }),
    [status30d, headToHead, activeTarget, now],
  );
  const consistency14 = useMemo(
    () => build14DayConsistencyDots(workouts, now),
    [workouts, now],
  );
  const weeklyTrend = useMemo(
    () => computeWeeklyTrendSummary(workouts, now),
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

  const acwrRangeText = `${dec(ACWR_SWEET_SPOT_MIN, 2)}–${dec(ACWR_SWEET_SPOT_MAX, 2)}`;
  const acwrVal = status30d.ewmaAcwr;
  const acwrDisplay =
    acwrVal != null && Number.isFinite(acwrVal)
      ? dec(
          acwrVal,
          acwrVal > ACWR_SWEET_SPOT_MAX && Number(acwrVal.toFixed(2)) <= ACWR_SWEET_SPOT_MAX
            ? 3
            : 2,
        )
      : '–';
  const acwrState = useMemo(() => {
    if (acwrVal == null || !Number.isFinite(acwrVal)) {
      return {
        label: 'Belum cukup data',
        cls: 'text-zinc-400',
        note: 'Butuh lebih banyak sesi lari untuk menghitung rasio beban 7 vs 28 hari.',
      };
    }
    if (acwrVal > ACWR_HIGH_RISK) {
      return {
        label: 'Risiko tinggi',
        cls: 'text-rose-400',
        note: `Beban 7 hari melampaui ${dec(ACWR_HIGH_RISK, 2)}. Prioritaskan istirahat atau lari ringan.`,
      };
    }
    if (acwrVal > ACWR_SWEET_SPOT_MAX) {
      return {
        label: 'Waspada',
        cls: 'text-amber-400',
        note: `Beban 7 hari dibanding 28 hari di atas rentang aman ${acwrRangeText}.`,
      };
    }
    if (acwrVal < ACWR_SWEET_SPOT_MIN) {
      return {
        label: 'Ringan',
        cls: 'text-sky-300',
        note: `Beban 7 hari di bawah kebiasaan 28 hari. Rentang aman ${acwrRangeText}.`,
      };
    }
    return {
      label: 'Aman',
      cls: 'text-emerald-300',
      note: `Beban 7 hari dibanding 28 hari. Rentang aman ${acwrRangeText}.`,
    };
  }, [acwrVal, acwrRangeText]);

  // Skala bar ACWR: 0,00 sampai 2,00
  const safeZoneLeftPct = Math.max(0, Math.min(100, (ACWR_SWEET_SPOT_MIN / 2) * 100));
  const safeZoneWidthPct = Math.max(
    0,
    Math.min(100 - safeZoneLeftPct, ((ACWR_SWEET_SPOT_MAX - ACWR_SWEET_SPOT_MIN) / 2) * 100),
  );
  const acwrMarkerPct =
    acwrVal != null && Number.isFinite(acwrVal)
      ? Math.max(2, Math.min(98, (acwrVal / 2) * 100))
      : null;

  const h2hSummary = useMemo(() => buildH2HSummary(headToHead), [headToHead]);
  const hasLoadSectionData = acwrVal != null || consistency14.sessions > 0;
  const hasTargetCard =
    activeTarget.hasTarget && activeTarget.hasData && Boolean(activeTarget.estimatedFormatted);

  return (
    <div className="space-y-5">
      {!embedded && (
        <h1 className="font-display text-2xl font-extrabold text-white">Analitik</h1>
      )}

      {/* 1. BAGAIMANA PERKEMBANGANMU? */}
      <section aria-labelledby="analitik-progress-heading" className="space-y-2.5">
        <div>
          <h2
            id="analitik-progress-heading"
            className="font-display text-lg font-extrabold leading-snug text-white"
          >
            Bagaimana perkembanganmu?
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            14 hari terakhir vs 14 hari sebelumnya
          </p>
        </div>

        {status30d.hasData ? (
          <div className="flex flex-col gap-3 rounded-2xl bg-surface p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <p className="text-base leading-relaxed text-zinc-100">{narrative.headline}</p>

            {narrative.highlights.map((item, idx) => {
              const meta = highlightMeta(item.kind, item.label);
              return (
                <div
                  key={`${item.kind}-${idx}`}
                  className="flex items-start gap-3 border-t border-white/[0.08] pt-3"
                >
                  {meta.icon}
                  <div className="min-w-0 flex-1">
                    <div className={`text-sm font-bold ${meta.labelCls}`}>{meta.label}</div>
                    <p className="mt-0.5 text-sm leading-relaxed text-zinc-200">{item.text}</p>
                  </div>
                </div>
              );
            })}

            {legacyCount30d > 0 && (
              <p className="border-t border-white/[0.08] pt-3 text-xs leading-snug text-zinc-400">
                Catatan: <span className="font-mono tabular-nums">{legacyCount30d}</span> sesi dalam{' '}
                <span className="font-mono tabular-nums">30</span> hari terakhir berasal dari format
                impor lama; impor ulang berkas asli untuk akurasi split &amp; zona HR terbaru.
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm leading-relaxed text-zinc-400">{narrative.headline}</p>
        )}
      </section>

      {/* 2. APAKAH BEBANMU AMAN? */}
      <section aria-labelledby="analitik-load-heading" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="analitik-load-heading"
            className="font-display text-lg font-extrabold leading-snug text-white"
          >
            Apakah bebanmu aman?
          </h2>
          <button
            type="button"
            onClick={() => openTerm('acwr')}
            aria-label="Penjelasan ACWR di Kamus"
            className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full text-zinc-400 transition duration-150 hover:bg-white/[0.06] hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <HelpCircle size={20} strokeWidth={1.75} aria-hidden />
          </button>
        </div>

        {hasLoadSectionData ? (
          <div className="flex flex-col gap-3 rounded-2xl bg-surface p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <div className="flex items-baseline justify-between gap-3">
              <div className="font-mono text-[32px] font-bold leading-none tabular-nums text-white">
                {acwrDisplay}
              </div>
              <div className={`text-sm font-bold ${acwrState.cls}`}>{acwrState.label}</div>
            </div>

            {acwrMarkerPct != null && (
              <div
                role="img"
                aria-label={`Rasio beban ${acwrDisplay}, rentang aman ${dec(ACWR_SWEET_SPOT_MIN, 2)} sampai ${dec(ACWR_SWEET_SPOT_MAX, 2)}`}
                className="relative h-2.5 w-full rounded-full bg-white/[0.08]"
              >
                <div
                  className="absolute top-0 h-2.5 bg-[#2F6B55]"
                  style={{ left: `${safeZoneLeftPct}%`, width: `${safeZoneWidthPct}%` }}
                />
                <div
                  className="absolute -top-[3px] h-4 w-1 -translate-x-1/2 rounded-sm bg-white"
                  style={{ left: `${acwrMarkerPct}%` }}
                />
              </div>
            )}

            <p className="text-[13px] leading-relaxed text-zinc-400">{acwrState.note}</p>

            <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] pt-3">
              <span className="text-sm font-bold text-zinc-100">
                <span className="font-mono tabular-nums">{consistency14.sessions}</span> sesi dalam{' '}
                <span className="font-mono tabular-nums">14</span> hari
              </span>
              <span className="text-sm font-bold text-white">
                <span className="font-mono tabular-nums">
                  {consistency14.totalKm.toFixed(1).replace('.', ',')}
                </span>{' '}
                km
              </span>
            </div>

            <div aria-hidden="true" className="flex items-center gap-1">
              {consistency14.activeDots.map((active, idx) => (
                <span
                  key={idx}
                  title={active ? `H-${13 - idx}: Ada latihan` : `H-${13 - idx}: Tidak ada latihan`}
                  className={`h-2.5 flex-1 rounded-full ${
                    active ? 'bg-emerald-300' : 'bg-white/[0.08]'
                  }`}
                />
              ))}
            </div>
          </div>
        ) : (
          <p className="text-sm leading-relaxed text-zinc-400">
            Belum ada sesi lari dalam 14 hari terakhir untuk menghitung beban dan konsistensi.
          </p>
        )}
      </section>

      {/* 2B. TREN MINGGUAN (Senin–Minggu) */}
      <section aria-labelledby="analitik-weekly-trend-heading" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2
              id="analitik-weekly-trend-heading"
              className="font-display text-lg font-extrabold leading-snug text-white"
            >
              Tren Mingguan
            </h2>
            <p className="mt-0.5 font-sans text-xs text-zinc-400">
              Senin–Minggu · {weeklyTrend.currentWeek.label}
            </p>
          </div>
          {weeklyTrend.currentWeek.isPartial && (
            <span className="inline-flex items-center rounded-md border border-white/15 bg-inset px-2 py-0.5 font-sans text-[11px] font-semibold text-zinc-400">
              Minggu berjalan
            </span>
          )}
        </div>

        {weeklyTrend.hasData ? (
          <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-surface p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <div className="grid grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))] items-end gap-1.5 border-b border-white/[0.08] pb-2 font-sans text-[11px] font-semibold text-zinc-400 sm:gap-2">
              <span className="min-w-0 truncate">Metrik</span>
              <span className="min-w-0 text-right text-zinc-200">Minggu Ini</span>
              <span className="min-w-0 text-right">Minggu Lalu</span>
              <span className="min-w-0 text-right leading-tight" title="Rata-rata 4 minggu penuh sebelumnya">
                <span className="block">Rata-rata</span>
                <span className="block">4 minggu</span>
              </span>
            </div>

            <div className="space-y-2.5">
              {/* Jarak (km) */}
              <div className="grid grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))] items-baseline gap-1.5 sm:gap-2">
                <span className="min-w-0 truncate font-sans text-xs text-zinc-400">Jarak (km)</span>
                <span
                  className={`min-w-0 text-right font-mono text-xs font-bold tabular-nums sm:text-[13px] ${
                    weeklyTrend.currentWeek.sessionCount > 0 ? 'text-accent' : 'text-zinc-400'
                  }`}
                >
                  {weeklyTrend.currentWeek.sessionCount > 0
                    ? dec(weeklyTrend.currentWeek.totalDistanceKm, 1)
                    : '–'}
                </span>
                <span className="min-w-0 text-right font-mono text-xs font-bold tabular-nums text-zinc-100 sm:text-[13px]">
                  {weeklyTrend.previousWeek.sessionCount > 0
                    ? dec(weeklyTrend.previousWeek.totalDistanceKm, 1)
                    : '–'}
                </span>
                <span className="min-w-0 text-right font-mono text-xs font-bold tabular-nums text-zinc-100 sm:text-[13px]">
                  {weeklyTrend.avg4Weeks.activeWeeksCount > 0
                    ? dec(weeklyTrend.avg4Weeks.totalDistanceKm, 1)
                    : '–'}
                </span>
              </div>

              {/* Sesi */}
              <div className="grid grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))] items-baseline gap-1.5 sm:gap-2">
                <span className="min-w-0 truncate font-sans text-xs text-zinc-400">Sesi</span>
                <span className="min-w-0 text-right font-mono text-xs font-bold tabular-nums text-zinc-100 sm:text-[13px]">
                  {weeklyTrend.currentWeek.sessionCount > 0
                    ? weeklyTrend.currentWeek.sessionCount
                    : '–'}
                </span>
                <span className="min-w-0 text-right font-mono text-xs font-bold tabular-nums text-zinc-100 sm:text-[13px]">
                  {weeklyTrend.previousWeek.sessionCount > 0
                    ? weeklyTrend.previousWeek.sessionCount
                    : '–'}
                </span>
                <span className="min-w-0 text-right font-mono text-xs font-bold tabular-nums text-zinc-100 sm:text-[13px]">
                  {weeklyTrend.avg4Weeks.activeWeeksCount > 0
                    ? Number.isInteger(weeklyTrend.avg4Weeks.sessionCount)
                      ? weeklyTrend.avg4Weeks.sessionCount
                      : dec(weeklyTrend.avg4Weeks.sessionCount, 1)
                    : '–'}
                </span>
              </div>

              {/* Easy Pace / HR */}
              <div className="grid grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))] items-start gap-1.5 sm:gap-2">
                <span className="min-w-0 truncate font-sans text-xs text-zinc-400">Pace Santai / HR</span>
                {[
                  weeklyTrend.currentWeek,
                  weeklyTrend.previousWeek,
                  weeklyTrend.avg4Weeks,
                ].map((col, idx) => (
                  <div key={idx} className="min-w-0 text-right leading-tight">
                    <div className="font-mono text-xs font-bold tabular-nums text-zinc-100">
                      {col.easyAvgPaceSecPerKm != null ? fmtPace(col.easyAvgPaceSecPerKm) : '–'}
                    </div>
                    <div className="mt-0.5 truncate font-sans text-[11px] text-zinc-400">
                      {col.easyAvgHr != null ? (
                        <>
                          <span className="font-mono tabular-nums">{col.easyAvgHr}</span> bpm
                        </>
                      ) : (
                        '–'
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Rasio Mudah (%) */}
              <div className="grid grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))] items-baseline gap-1.5 sm:gap-2">
                <span className="min-w-0 truncate font-sans text-xs text-zinc-400">Rasio Mudah</span>
                {[
                  weeklyTrend.currentWeek,
                  weeklyTrend.previousWeek,
                  weeklyTrend.avg4Weeks,
                ].map((col, idx) => (
                  <span
                    key={idx}
                    className={`min-w-0 text-right font-mono text-xs font-bold tabular-nums sm:text-[13px] ${easyRatioToneClass(col.status8020)}`}
                  >
                    {col.easyPct != null ? `${col.easyPct}%` : '–'}
                  </span>
                ))}
              </div>
            </div>

            {(weeklyTrend.deltas.distanceDeltaKm != null ||
              weeklyTrend.deltas.easyPaceDeltaSec != null ||
              weeklyTrend.deltas.easyHrDeltaBpm != null) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/[0.08] pt-2.5 font-sans text-[11px] text-zinc-400">
                <span>dibanding minggu lalu:</span>
                {weeklyTrend.deltas.distanceDeltaKm != null && (
                  <span className="text-zinc-200">
                    Jarak{' '}
                    <span className="font-mono font-semibold tabular-nums">
                      {weeklyTrend.deltas.distanceDeltaKm > 0 ? '+' : ''}
                      {dec(weeklyTrend.deltas.distanceDeltaKm, 1)}
                    </span>{' '}
                    km
                  </span>
                )}
                {weeklyTrend.deltas.easyPaceDeltaSec != null && (
                  <span
                    className={
                      weeklyTrend.deltas.easyPaceDeltaSec < 0
                        ? 'text-emerald-300'
                        : weeklyTrend.deltas.easyPaceDeltaSec > 0
                          ? 'text-amber-400'
                          : 'text-zinc-300'
                    }
                  >
                    Pace{' '}
                    <span className="font-mono font-semibold tabular-nums">
                      {weeklyTrend.deltas.easyPaceDeltaSec > 0 ? '+' : ''}
                      {weeklyTrend.deltas.easyPaceDeltaSec}
                    </span>{' '}
                    dtk/km
                  </span>
                )}
                {weeklyTrend.deltas.easyHrDeltaBpm != null && (
                  <span
                    className={
                      weeklyTrend.deltas.easyHrDeltaBpm < 0
                        ? 'text-emerald-300'
                        : weeklyTrend.deltas.easyHrDeltaBpm > 0
                          ? 'text-amber-400'
                          : 'text-zinc-300'
                    }
                  >
                    HR{' '}
                    <span className="font-mono font-semibold tabular-nums">
                      {weeklyTrend.deltas.easyHrDeltaBpm > 0 ? '+' : ''}
                      {weeklyTrend.deltas.easyHrDeltaBpm}
                    </span>{' '}
                    bpm
                  </span>
                )}
              </div>
            )}

            {weeklyTrend.avg4Weeks.activeWeeksCount > 0 &&
              weeklyTrend.avg4Weeks.activeWeeksCount < 4 && (
                <p className="font-sans text-[11px] text-zinc-400">
                  Rata-rata dihitung dari{' '}
                  <span className="font-mono font-semibold tabular-nums text-zinc-300">
                    {weeklyTrend.avg4Weeks.activeWeeksCount}
                  </span>{' '}
                  minggu aktif terakhir.
                </p>
              )}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.08] bg-surface p-4">
            <p className="font-sans text-sm leading-relaxed text-zinc-400">
              Belum ada sesi lari pada 5 minggu terakhir untuk menyusun perbandingan mingguan.
            </p>
          </div>
        )}
      </section>

      {/* 3. SEBERAPA DEKAT TARGET {JARAK}? */}
      <section aria-labelledby="analitik-target-heading" className="space-y-2.5">
        <h2
          id="analitik-target-heading"
          className="font-display text-lg font-extrabold leading-snug text-white"
        >
          {activeTarget.hasTarget
            ? `Seberapa dekat target ${activeTarget.distanceLabel}?`
            : 'Seberapa dekat target?'}
        </h2>

        {hasTargetCard ? (
          <div className="flex flex-col gap-3 rounded-2xl bg-surface p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-[13px] text-zinc-400">Estimasi</p>
                <div className="mt-0.5 font-mono text-[32px] font-bold leading-tight tabular-nums text-white">
                  {activeTarget.estimatedFormatted}
                </div>
              </div>
              <div className="text-right">
                <p className="text-[13px] text-zinc-400">Target</p>
                <div className="mt-0.5 font-mono text-[32px] font-bold leading-tight tabular-nums text-white">
                  {activeTarget.targetFormatted}
                </div>
              </div>
            </div>

            {activeTarget.achieved || (activeTarget.gapSec != null && activeTarget.gapSec <= 0) ? (
              <p className="text-sm font-bold text-emerald-300">Target sudah tercapai.</p>
            ) : activeTarget.gapSec != null && activeTarget.gapSec > 0 ? (
              <p className="text-sm text-zinc-100" aria-label={`Selisih ${formatGapIndonesian(activeTarget.gapSec)}`}>
                Selisih {renderGapParts(activeTarget.gapSec)}.
              </p>
            ) : null}

            {narrative.targetWarning && (
              <p className="text-[13px] leading-relaxed text-amber-400">
                {narrative.targetWarning}
              </p>
            )}

            {onNavigateToTarget && (
              <button
                type="button"
                onClick={onNavigateToTarget}
                className="min-h-[44px] w-full rounded-xl border border-zinc-700 bg-transparent px-4 text-sm font-bold text-zinc-100 transition duration-150 hover:bg-white/[0.04] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                Detail &amp; simulator
              </button>
            )}
          </div>
        ) : !activeTarget.hasTarget ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm leading-relaxed text-zinc-400">
              Belum ada target lomba aktif. {activeTarget.statusMessage}
            </p>
            {onNavigateToTarget && (
              <button
                type="button"
                onClick={onNavigateToTarget}
                className="min-h-[44px] rounded-xl bg-accent px-4 text-sm font-bold text-canvas transition duration-150 hover:brightness-95 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Atur target
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm leading-relaxed text-zinc-400">{activeTarget.statusMessage}</p>
            {onNavigateToTarget && (
              <button
                type="button"
                onClick={onNavigateToTarget}
                className="min-h-[44px] rounded-xl border border-zinc-700 bg-transparent px-4 text-sm font-bold text-zinc-100 transition duration-150 hover:bg-white/[0.04] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                Detail &amp; simulator
              </button>
            )}
          </div>
        )}
      </section>

      {/* 4. LIHAT DETAIL (2 Akordeon, tertutup saat awal) */}
      <section aria-labelledby="analitik-detail-heading" className="space-y-2.5">
        <h2
          id="analitik-detail-heading"
          className="font-display text-lg font-extrabold leading-snug text-white"
        >
          Lihat detail
        </h2>

        {/* Akordeon A: Grafik tren */}
        <div className="space-y-3">
          <button
            type="button"
            aria-expanded={chartsOpen}
            aria-controls="analitik-charts-panel"
            onClick={() => setChartsOpen((v) => !v)}
            className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-[16px] bg-surface px-4 text-left text-sm font-bold text-zinc-100 transition duration-150 hover:bg-surface-raised active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <span>Grafik tren</span>
            <span className="inline-flex items-center gap-1.5 text-[13px] font-normal text-zinc-400">
              <span>EF, pace &amp; HR, kadens</span>
              {chartsOpen ? (
                <ChevronDown size={16} strokeWidth={1.75} className="transition-transform duration-200" aria-hidden />
              ) : (
                <ChevronRight size={16} strokeWidth={1.75} className="transition-transform duration-200" aria-hidden />
              )}
            </span>
          </button>

          {chartsOpen && (
            <div id="analitik-charts-panel" className="sheet-panel-in">
              <ProgressionChartsCard profile={profile} workouts={workouts} now={now} embedded />
            </div>
          )}
        </div>

        {/* Akordeon B: Bandingkan sesi */}
        <div className="space-y-3">
          <button
            type="button"
            aria-expanded={compareOpen}
            aria-controls="analitik-compare-panel"
            onClick={() => setCompareOpen((v) => !v)}
            className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-[16px] bg-surface px-4 text-left text-sm font-bold text-zinc-100 transition duration-150 hover:bg-surface-raised active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <span>Bandingkan sesi</span>
            <span className="inline-flex items-center gap-1.5 text-[13px] font-normal text-zinc-400">
              <span>
                {headToHead.available
                  ? `${headToHead.latestDateLabel} vs ${headToHead.baselineDateLabel}`
                  : 'Belum tersedia'}
              </span>
              {compareOpen ? (
                <ChevronDown size={16} strokeWidth={1.75} className="transition-transform duration-200" aria-hidden />
              ) : (
                <ChevronRight size={16} strokeWidth={1.75} className="transition-transform duration-200" aria-hidden />
              )}
            </span>
          </button>

          <div
            aria-hidden={!compareOpen}
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
              compareOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
            }`}
          >
            <div className="overflow-hidden">
              <div id="analitik-compare-panel" className={compareOpen ? undefined : 'invisible'}>
                <div className="flex flex-col gap-3 rounded-2xl bg-surface p-4">
                  {compareOptions.length >= 2 && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="space-y-1 text-xs text-zinc-300">
                        <span className="font-semibold">Sesi terbaru</span>
                        <select
                          aria-label="Sesi terbaru"
                          value={selectedLatestId ?? headToHead.latestId ?? ''}
                          onChange={(e) => {
                            const nextId = e.target.value || null;
                            setSelectedLatestId(nextId);
                            setSelectedBaselineId(null); // pembanding lama bisa jadi lebih baru / beda pola
                          }}
                          className="min-h-[40px] w-full rounded-xl border border-white/15 bg-inset px-2.5 text-xs font-medium text-white focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/30"
                        >
                          {compareOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.dateLabel} · {dec(opt.distanceKm, 2)} km
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1 text-xs text-zinc-300">
                        <span className="font-semibold">Dibanding dengan</span>
                        <select
                          aria-label="Dibanding dengan"
                          value={selectedBaselineId ?? headToHead.baselineId ?? ''}
                          onChange={(e) => setSelectedBaselineId(e.target.value || null)}
                          className="min-h-[40px] w-full rounded-xl border border-white/15 bg-inset px-2.5 text-xs font-medium text-white focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/30"
                        >
                          <option value="">Otomatis (2–4 mgg)</option>
                          {compareOptions
                            .filter((opt) => opt.date < comparedLatestDate)
                            .map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.dateLabel} · {dec(opt.distanceKm, 2)} km
                              </option>
                            ))}
                        </select>
                      </label>
                    </div>
                  )}

                  {headToHead.available ? (
                    <>
                      {h2hSummary && (
                        <p className="text-[15px] leading-relaxed text-zinc-100">{h2hSummary}</p>
                      )}

                      {headToHead.distanceWarning && (
                        <p
                          role="note"
                          className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs leading-relaxed text-amber-200"
                        >
                          {headToHead.distanceWarning}
                        </p>
                      )}

                      <table className="w-full border-collapse text-sm">
                        <thead>
                          <tr className="text-[13px] font-bold text-zinc-400">
                            <th scope="col" className="pb-2.5 text-left font-bold">
                              {headToHead.workoutTypeLabel}
                            </th>
                            <th scope="col" className="pb-2.5 text-right font-bold">
                              {headToHead.baselineDateLabel}
                            </th>
                            <th scope="col" className="pb-2.5 text-right font-bold">
                              {headToHead.latestDateLabel}
                            </th>
                            <th scope="col" className="pb-2.5 text-right font-bold">
                              Selisih
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {headToHead.rows.map((row) => {
                            const formatted = formatH2HRow(row);
                            const isNonNumeric = (val: string) =>
                              val === 'Sama' || val === '–' || val === '—' || val === '-';
                            const deltaCls =
                              row.tone === 'good'
                                ? 'text-emerald-300'
                                : row.tone === 'bad'
                                  ? 'text-rose-400'
                                  : 'text-zinc-400';
                            return (
                              <tr key={row.id} className="border-t border-white/[0.08]">
                                <td className="py-3 text-left text-sm font-medium text-zinc-300">
                                  {formatted.label}
                                </td>
                                <td
                                  className={`py-3 text-right text-sm font-bold text-white ${
                                    isNonNumeric(formatted.baseline)
                                      ? 'font-sans'
                                      : 'font-mono tabular-nums'
                                  }`}
                                >
                                  {formatted.baseline}
                                </td>
                                <td
                                  className={`py-3 text-right text-sm font-bold text-white ${
                                    isNonNumeric(formatted.latest)
                                      ? 'font-sans'
                                      : 'font-mono tabular-nums'
                                  }`}
                                >
                                  {formatted.latest}
                                </td>
                                <td className={`py-3 text-right text-sm font-bold ${deltaCls}`}>
                                  <span
                                    className={
                                      isNonNumeric(formatted.deltaNum)
                                        ? 'font-sans'
                                        : 'font-mono tabular-nums'
                                    }
                                  >
                                    {formatted.deltaNum}
                                  </span>
                                  {formatted.deltaUnit && (
                                    <span className="font-sans font-bold">{formatted.deltaUnit}</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>

                      {(() => {
                        const style = h2hConclusionStyle(h2hConclusion.status);
                        return (
                          <div className={`space-y-2 rounded-xl border p-3 text-xs leading-relaxed ${style.boxCls}`}>
                            <div className={`flex items-center gap-1.5 font-bold ${style.labelCls}`}>
                              {style.icon}
                              <span>Kesimpulan: {h2hConclusion.label}</span>
                            </div>
                            <p className="text-zinc-200">{h2hConclusion.narrative}</p>
                            {h2hConclusion.contextNotes.length > 0 && (
                              <ul className="space-y-1 border-t border-white/[0.08] pt-2 text-[11px] leading-snug text-zinc-400">
                                {h2hConclusion.contextNotes.map((note, idx) => (
                                  <li key={idx}>{note}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        );
                      })()}
                    </>
                  ) : (
                    <p className="text-xs leading-relaxed text-zinc-400">
                      {headToHead.latestDateLabel !== '–'
                        ? `Belum ada sesi ${headToHead.workoutTypeLabel} pembanding dari 2–4 minggu sebelum ${headToHead.latestDateLabel}.`
                        : 'Belum ada sesi lari yang dapat dibandingkan.'}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. INFO SEPATU (tetap paling bawah) */}
      <section
        aria-label="Pelacak Umur Sepatu"
        className="space-y-2 border-t border-white/[0.08] pt-4"
      >
        {activeShoe ? (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <Footprints size={15} strokeWidth={1.75} className="shrink-0 text-zinc-400" aria-hidden />
                <span className="truncate font-semibold text-white">{activeShoe.name}</span>
              </div>
              <span
                className={`shrink-0 text-xs font-bold ${
                  activeShoe.status === 'replace'
                    ? 'text-rose-400'
                    : activeShoe.status === 'warn'
                      ? 'text-amber-400'
                      : 'text-zinc-200'
                }`}
              >
                <span className="font-mono tabular-nums">{Math.round(activeShoe.totalKm)}</span>
                {' / '}
                <span className="font-mono tabular-nums">{Math.round(activeShoe.maxKm)}</span>
                {' km '}
                <span className="font-normal text-zinc-300">
                  (<span className="font-mono tabular-nums">{activeShoe.pctRemaining}</span>%{' '}
                  {activeShoe.status === 'replace' ? 'Aus' : 'Prima'})
                </span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                  activeShoe.status === 'replace'
                    ? 'bg-rose-500'
                    : activeShoe.status === 'warn'
                      ? 'bg-amber-400'
                      : 'bg-emerald-300'
                }`}
                style={{ width: `${activeShoe.pctUsed}%` }}
              />
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-300">
            <span className="flex items-center gap-2">
              <Footprints size={15} strokeWidth={1.75} className="shrink-0 text-zinc-400" aria-hidden />
              <span>Belum ada sepatu aktif terdaftar</span>
            </span>
            {onNavigateToProfil ? (
              <button
                type="button"
                onClick={onNavigateToProfil}
                className="inline-flex min-h-[44px] shrink-0 items-center text-xs font-semibold text-accent transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Atur di Profil
              </button>
            ) : (
              <span className="text-xs text-zinc-400">Atur di Profil</span>
            )}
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
