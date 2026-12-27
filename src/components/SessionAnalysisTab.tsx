import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Info,
  Mountain,
  XCircle,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { WorkoutType } from '../analytics/types';
import type {
  PeriodComplianceSummary,
  SessionAnalysis,
  SessionCheckTone,
  SessionVerdictStatus,
} from '../analytics/sessionAnalysis';
import type { CurriculumId } from '../plans/schedule';

const PROGRAM_BADGE_LABEL: Record<CurriculumId, string> = {
  progressive5k: 'Progresif 5K',
  nike5k: 'Nike 5K',
  maf: 'MAF',
  beginner8020: 'Pemula 80:20',
  custom: 'Program Saya',
};
import { fmtPace } from '../plans/pace';
import { fmtDate, fmtHms } from './format';
import GlossarySheet from './GlossarySheet';
import { IntervalLapsAccordion } from './IntervalLapsAccordion';
import Sheet from './Sheet';
import { StatusPill, type Tone } from './ui';

type StatusFilter = 'all' | 'optimal' | 'caution' | 'off_target';

const FILTER_PILLS: ReadonlyArray<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'optimal', label: 'Sesuai' },
  { id: 'caution', label: 'Perhatian' },
  { id: 'off_target', label: 'Belum sesuai' },
];

const TYPE_LABEL: Record<WorkoutType, string> = {
  easy: 'Easy',
  tempo: 'Tempo',
  interval: 'Interval',
  long_run: 'Long Run',
  race: 'Race',
  walk: 'Jalan Kaki',
};

export const STATUS_PILL_TONE: Record<SessionVerdictStatus, Exclude<Tone, 'neutral'>> = {
  optimal: 'good',
  caution: 'warn',
  off_target: 'bad',
  incomplete: 'info',
};

/** Skala warna resmi HR Zone 1-5: Slate, Blue, Emerald, Amber, Rose. */
const HR_ZONE_META = [
  { label: 'Z1', name: 'Pemulihan', color: '#64748B', textClass: 'text-slate-400' },
  { label: 'Z2', name: 'Aerobik', color: '#38BDF8', textClass: 'text-sky-400' },
  { label: 'Z3', name: 'Tempo', color: '#10B981', textClass: 'text-emerald-400' },
  { label: 'Z4', name: 'Ambang', color: '#F59E0B', textClass: 'text-amber-400' },
  { label: 'Z5', name: 'Maksimal', color: '#F43F5E', textClass: 'text-rose-400' },
] as const;

const dec1 = (x: number) => x.toFixed(1).replace('.', ',');
const dec2 = (x: number) => x.toFixed(2).replace('.', ',');
const fmtMinShort = (sec: number) => Math.round(sec / 60);
const fmtPaceSafe = (sec: number) => {
  if (!Number.isFinite(sec) || sec <= 0) return '–';
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function splitStrategyMeta(ratio: number): { label: string; tone: Exclude<Tone, 'neutral'> } {
  if (ratio < 0.99) return { label: 'Negative Split', tone: 'good' };
  if (ratio <= 1.02) return { label: 'Ritme Stabil', tone: 'info' };
  return { label: 'Positive Split', tone: 'warn' };
}

function CheckIcon({ tone }: { tone: SessionCheckTone }) {
  if (tone === 'good') return <CheckCircle2 size={15} aria-hidden className="mt-0.5 shrink-0 text-accent" />;
  if (tone === 'warn') return <AlertTriangle size={15} aria-hidden className="mt-0.5 shrink-0 text-amber-400" />;
  if (tone === 'bad') return <XCircle size={15} aria-hidden className="mt-0.5 shrink-0 text-rose-400" />;
  return <Info size={15} aria-hidden className="mt-0.5 shrink-0 text-sky-400" />;
}

interface LapChartPoint {
  km: string;
  pace: number;
  hr: number | null;
  cadence: number | null;
  stepLengthM: number | null;
}

interface LapTooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{ payload?: LapChartPoint }>;
  elevationGain: number | null;
}

function LapChartTooltip({ active, label, payload, elevationGain }: LapTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;
  return (
    <div className="rounded-2xl border border-white/15 bg-[#121215]/95 px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      <div className="font-semibold text-zinc-200">{label}</div>
      <div className="mt-1.5 space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-zinc-400">Pace</span>
          <span className="font-mono font-bold text-accent">{fmtPaceSafe(pt.pace)} /km</span>
        </div>
        {pt.hr != null && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-zinc-400">HR</span>
            <span className="font-mono font-bold text-sky-400">{pt.hr} bpm</span>
          </div>
        )}
        {pt.cadence != null && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-zinc-400">Kadens</span>
            <span className="font-mono font-bold text-amber-400">{pt.cadence} spm</span>
          </div>
        )}
        {pt.stepLengthM != null && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-zinc-400">Langkah</span>
            <span className="font-mono font-semibold text-zinc-200">{dec2(pt.stepLengthM)} m</span>
          </div>
        )}
        {elevationGain != null && elevationGain > 0 && (
          <div className="flex items-center justify-between gap-4 border-t border-white/[0.08] pt-1 text-[11px]">
            <span className="text-zinc-400">Elevasi</span>
            <span className="font-mono text-zinc-300">+{Math.round(elevationGain)} m</span>
          </div>
        )}
      </div>
    </div>
  );
}

function HrZoneBar({ range, avgHr, peakHr }: { range: [number, number]; avgHr: number; peakHr: number | null }) {
  const [lo, hi] = range;
  const minScale = Math.min(lo - 15, avgHr - 8);
  const maxScale = Math.max(hi + 15, (peakHr ?? avgHr) + 8);
  const span = Math.max(1, maxScale - minScale);
  const pct = (v: number) => Math.min(98, Math.max(2, ((v - minScale) / span) * 100));

  const zoneLeft = pct(lo);
  const zoneWidth = Math.max(4, pct(hi) - zoneLeft);
  const avgPos = pct(avgHr);
  const inZone = avgHr >= lo - 3 && avgHr <= hi;

  return (
    <div className="sport-subcard p-3.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-zinc-300">HR vs Zona Target</span>
        <span className="font-mono font-bold tabular-nums text-accent">{lo}–{hi} bpm</span>
      </div>
      <div
        className="relative mt-3 h-3 rounded-full bg-white/10"
        role="img"
        aria-label={`HR rata-rata ${Math.round(avgHr)} bpm terhadap zona target ${lo} sampai ${hi} bpm`}
      >
        <div
          className="absolute inset-y-0 rounded-full bg-emerald-500/35 ring-1 ring-emerald-400/60"
          style={{ left: `${zoneLeft}%`, width: `${zoneWidth}%` }}
        />
        {peakHr != null && peakHr > avgHr + 2 && (
          <div
            title={`HR puncak ${Math.round(peakHr)} bpm`}
            className="absolute top-1/2 h-3 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-400"
            style={{ left: `${pct(peakHr)}%` }}
          />
        )}
        <div
          title={`HR rata-rata ${Math.round(avgHr)} bpm`}
          className={`absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#09090B] shadow ${
            inZone ? 'bg-accent' : 'bg-rose-500'
          }`}
          style={{ left: `${avgPos}%` }}
        />
      </div>
      <div className="mt-2 flex justify-between text-[11px] tabular-nums text-zinc-400">
        <span>
          Rata-rata: <strong className="font-mono text-zinc-100">{Math.round(avgHr)} bpm</strong>
        </span>
        {peakHr != null && (
          <span>
            Puncak: <strong className="font-mono text-zinc-100">{Math.round(peakHr)} bpm</strong>
          </span>
        )}
      </div>
    </div>
  );
}

/** Tampilan analisis mendalam untuk 1 sesi lari (dipakai di sheet detail Riwayat). */
export function SessionDetailView({
  item,
  shoeName,
  hideExecutiveSummary = false,
}: {
  item: SessionAnalysis;
  shoeName?: string | null;
  hideExecutiveSummary?: boolean;
}) {
  const { workout: w, metrics: m } = item;
  const [showCadence, setShowCadence] = useState(true);
  const [cadenceSheetOpen, setCadenceSheetOpen] = useState(false);
  const [glossaryTermId, setGlossaryTermId] = useState<string | null>(null);

  const hasPartialLap = w.laps.some((l) => l.isPartial === true);
  const totalLapDistKm =
    w.laps.reduce((s, l) => s + (l.distM != null && l.distM > 0 ? l.distM : 1000), 0) / 1000;
  const lapWeightedPaceSec = (() => {
    const valid = w.laps.filter((l) => l.paceSec > 0 && Number.isFinite(l.paceSec));
    if (valid.length === 0) return w.avgPaceSecPerKm;
    let dSum = 0;
    let tSum = 0;
    for (const l of valid) {
      const d = l.distM != null && l.distM > 0 ? l.distM : 1000;
      dSum += d;
      tSum += (l.paceSec * d) / 1000;
    }
    return dSum > 0 ? (tSum * 1000) / dSum : w.avgPaceSecPerKm;
  })();

  const lapChart: LapChartPoint[] = w.laps
    .filter((l) => l.paceSec > 0 && Number.isFinite(l.paceSec))
    .map((l) => ({
      km: l.isPartial && l.distM != null ? `Km ${l.km}*` : `Km ${l.km}`,
      pace: Math.round(l.paceSec),
      hr: l.avgHr != null && l.avgHr > 0 ? Math.round(l.avgHr) : null,
      cadence: l.avgCadence != null && l.avgCadence > 0 ? Math.round(l.avgCadence) : null,
      stepLengthM: l.avgStepLengthM != null && l.avgStepLengthM > 0 ? l.avgStepLengthM : null,
    }));

  const hasLapHr = lapChart.some((d) => d.hr != null);
  const hasLapCadence = lapChart.some((d) => d.cadence != null);
  const hrValues = lapChart.map((d) => d.hr).filter((v): v is number => v != null);
  const cadValues = lapChart.map((d) => d.cadence).filter((v): v is number => v != null);
  const minHrY = item.targetHrRange
    ? Math.min(item.targetHrRange[0] - 10, ...(hrValues.length ? hrValues : [item.targetHrRange[0]]))
    : Math.min(...(hrValues.length ? hrValues : [100]));
  const maxHrY = item.targetHrRange
    ? Math.max(item.targetHrRange[1] + 10, ...(hrValues.length ? hrValues : [item.targetHrRange[1]]))
    : Math.max(...(hrValues.length ? hrValues : [180]));
  const minCadY = cadValues.length ? Math.max(100, Math.min(...cadValues) - 10) : 140;
  const maxCadY = cadValues.length ? Math.max(...cadValues) + 10 : 200;

  const isWalkWorkout = w.workoutType === 'walk';
  const hasRunWalk = !isWalkWorkout && w.runSec != null && w.walkSec != null && w.runSec + w.walkSec > 0;
  const totalMoveSec = hasRunWalk ? (w.runSec ?? 0) + (w.walkSec ?? 0) : 0;
  const runPct = hasRunWalk ? Math.round(((w.runSec ?? 0) / totalMoveSec) * 100) : 0;
  const walkPct = hasRunWalk ? 100 - runPct : 0;

  const splitRatio =
    m.firstHalfPaceSec != null && m.secondHalfPaceSec != null && m.firstHalfPaceSec > 0
      ? m.secondHalfPaceSec / m.firstHalfPaceSec
      : (m.splitRatio ?? w.splitRatio ?? null);
  const splitMeta = splitRatio != null ? splitStrategyMeta(splitRatio) : null;

  const hrSubText = [
    m.peakHr != null ? `Maks sesi ${Math.round(m.peakHr)} bpm` : null,
    m.avgHrPctLabel,
  ]
    .filter(Boolean)
    .join(' • ');

  const paceSubText = [
    !isWalkWorkout && m.runPaceSecPerKm != null ? `Lari ${fmtPaceSafe(m.runPaceSecPerKm)}/km` : null,
    m.splitDeltaSec != null ? `Split ${m.splitDeltaSec > 0 ? '+' : ''}${Math.round(m.splitDeltaSec)} dtk` : null,
  ]
    .filter(Boolean)
    .join(' • ');

  const efSubText = [
    !isWalkWorkout && m.runEf != null ? `EF Lari ${dec2(m.runEf)}` : null,
    m.efDiffPct != null
      ? `${m.efDiffPct > 0 ? '+' : ''}${dec1(m.efDiffPct)}% ${m.efRefLabel ?? (item.comparison.hasPrevious ? `vs ${item.patternChipLabel} terakhir` : 'vs rata-rata 28 hr')}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const hasLapCadCol = w.laps.some((l) => l.avgCadence != null && l.avgCadence > 0);
  const hasLapStepCol = w.laps.some((l) => l.avgStepLengthM != null && l.avgStepLengthM > 0);
  const showSplitCard = Boolean(splitMeta) && item.pattern !== 'interval' && item.pattern !== 'recovery';

  const isRunWalk = ((w.walkCount ?? 0) > 0 || (w.walkSec ?? 0) >= 15) && !isWalkWorkout;
  const cadenceScopeBadge = isWalkWorkout ? 'JALAN' : isRunWalk ? 'TOTAL' : 'LARI';
  const totalCadence =
    w.avgCadence != null && Number.isFinite(w.avgCadence) && w.avgCadence > 0
      ? Math.round(w.avgCadence)
      : m.runAvgCadence;
  const totalStepM =
    w.avgStepLengthM != null && Number.isFinite(w.avgStepLengthM) && w.avgStepLengthM > 0
      ? w.avgStepLengthM
      : m.runAvgStepLengthM;
  const runOnlyCadence =
    w.runAvgCadence != null && Number.isFinite(w.runAvgCadence) && w.runAvgCadence > 0
      ? Math.round(w.runAvgCadence)
      : null;
  const runOnlyStepM =
    w.runAvgStepLengthM != null && Number.isFinite(w.runAvgStepLengthM) && w.runAvgStepLengthM > 0
      ? w.runAvgStepLengthM
      : null;
  const walkOnlyCadence =
    w.walkAvgCadence != null && Number.isFinite(w.walkAvgCadence) && w.walkAvgCadence > 0
      ? Math.round(w.walkAvgCadence)
      : null;
  const walkOnlyStepM =
    w.walkAvgStepLengthM != null && Number.isFinite(w.walkAvgStepLengthM) && w.walkAvgStepLengthM > 0
      ? w.walkAvgStepLengthM
      : null;
  const runWalkSplitNote = isRunWalk ? 'Mencakup seluruh segmen aktif (lari & jalan).' : null;

  const filteredChecks = hideExecutiveSummary
    ? item.checks.filter((c) => {
        if (c.key === 'hr') return false;
        if (c.key === 'pacing' && /^Pace fase lari|^Pacing|^Negative split|^Positive split|^Even split|^Pace melambat|^Pace terlalu cepat/i.test(c.title)) {
          return false;
        }
        if (c.key === 'schedule_ef' && /^Efisiensi aerobik \(EF\)/i.test(c.title)) {
          return false;
        }
        return true;
      })
    : item.checks;

  return (
    <div className="space-y-4">
      {/* Banner Evaluasi Target, Pola Sesi, & Info Zona */}
      <div className="sport-subcard p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusPill tone={STATUS_PILL_TONE[item.status]}>{item.verdictLabel}</StatusPill>
            <span className="rounded-lg border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 text-[11px] font-bold text-sky-300">
              {item.patternChipLabel}
            </span>
          </div>
          <span className="text-[11px] font-medium text-zinc-400">{item.targetZoneLabel}</span>
        </div>
        {!hideExecutiveSummary && (
          <p className="mt-2 text-xs leading-relaxed text-zinc-200">{item.summary}</p>
        )}
      </div>

      {item.intervalFitNote && (
        <div className="flex items-start gap-2 rounded-2xl border border-sky-400/25 bg-sky-400/[0.06] px-3.5 py-2.5 text-[11px] leading-snug text-sky-200">
          <Info size={14} aria-hidden className="mt-0.5 shrink-0 text-sky-400" />
          <span>{item.intervalFitNote}</span>
        </div>
      )}

      {/* Breakdown Khusus Pola: Easy + Strides 2 Fase */}
      {item.pattern === 'easy_strides' && item.easyStridesBreakdown?.hasStructuredLaps && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
          {item.easyStridesBreakdown.easyPhase && (
            <div className="sport-subcard p-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-sky-400">Fase 1 · Easy</div>
              <div className="mt-1.5 font-mono text-sm font-extrabold tabular-nums text-white">
                {item.easyStridesBreakdown.easyPhase.avgHr != null
                  ? `${item.easyStridesBreakdown.easyPhase.avgHr} bpm`
                  : '–'}{' '}
                <span className="font-normal text-zinc-400">
                  · {fmtPaceSafe(item.easyStridesBreakdown.easyPhase.avgPaceSec ?? 0)} /km
                </span>
              </div>
              <div className="mt-1 text-[11px] tabular-nums text-zinc-400">
                {Math.round(item.easyStridesBreakdown.easyPhase.durationSec / 60)} mnt ·{' '}
                {item.easyStridesBreakdown.easyPhase.distanceKm.toFixed(2)} km
                {item.easyStridesBreakdown.easyPhase.ef != null ? ` · EF ${dec2(item.easyStridesBreakdown.easyPhase.ef)}` : ''}
                {item.easyStridesBreakdown.easyPhase.avgCadence != null ? ` · ${item.easyStridesBreakdown.easyPhase.avgCadence} spm` : ''}
              </div>
            </div>
          )}
          {item.easyStridesBreakdown.stridesPhase && (
            <div className="sport-subcard p-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-accent">Fase 2 · Strides</div>
              <div className="mt-1.5 font-mono text-sm font-extrabold tabular-nums text-white">
                {item.easyStridesBreakdown.stridesPhase.repsHit}
                {item.easyStridesBreakdown.stridesPhase.repsPlanned
                  ? `/${item.easyStridesBreakdown.stridesPhase.repsPlanned}`
                  : ''}{' '}
                rep{' '}
                <span className="font-normal text-amber-300">
                  · {item.easyStridesBreakdown.stridesPhase.peakCadence != null
                    ? `${item.easyStridesBreakdown.stridesPhase.peakCadence} spm`
                    : '–'}
                </span>
              </div>
              <div className="mt-1 text-[11px] tabular-nums text-zinc-400">
                {item.easyStridesBreakdown.stridesPhase.avgDurationSec != null
                  ? `~${item.easyStridesBreakdown.stridesPhase.avgDurationSec} dtk/rep`
                  : '–'}
                {item.easyStridesBreakdown.stridesPhase.avgStrideLengthM != null
                  ? ` · langkah ${dec2(item.easyStridesBreakdown.stridesPhase.avgStrideLengthM)} m`
                  : ''}
                {item.easyStridesBreakdown.stridesPhase.fastestPaceSec != null
                  ? ` · ${fmtPaceSafe(item.easyStridesBreakdown.stridesPhase.fastestPaceSec)} /km`
                  : ''}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Breakdown Khusus Pola: Interval / VO2max */}
      {item.pattern === 'interval' && item.intervalBreakdown?.hasStructuredLaps && (
        <div className="sport-subcard grid grid-cols-2 gap-2.5 p-3.5 text-xs sm:grid-cols-4">
          <div>
            <div className="text-[11px] text-zinc-400">Repetisi Kerja</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-accent">
              {item.intervalBreakdown.repsHit}
              {item.intervalBreakdown.repsPlanned ? `/${item.intervalBreakdown.repsPlanned}` : ''} rep
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">Pace &amp; Penurunan</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-white">
              {fmtPaceSafe(item.intervalBreakdown.workAvgPaceSec ?? 0)} /km
              {item.intervalBreakdown.fadePct != null ? ` (melambat ${dec1(item.intervalBreakdown.fadePct)}%)` : ''}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">HR Peak (rep) / Pulih</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-sky-400">
              {item.intervalBreakdown.peakRepHr ?? '–'} bpm
              {item.intervalBreakdown.avgHrRecoveryBpm != null
                ? ` / ${
                    item.intervalBreakdown.avgHrRecoveryBpm > 0
                      ? `−${item.intervalBreakdown.avgHrRecoveryBpm}`
                      : item.intervalBreakdown.avgHrRecoveryBpm < 0
                        ? `+${Math.abs(item.intervalBreakdown.avgHrRecoveryBpm)}`
                        : '0'
                  }`
                : ''}
              {item.intervalBreakdown.hrRecoveryPairsTotal != null &&
              item.intervalBreakdown.hrRecoveryPairsTotal > 0 &&
              item.intervalBreakdown.hrRecoveryPairsUsed != null ? (
                <span className="ml-1 text-[11px] font-normal text-zinc-400">
                  ({item.intervalBreakdown.hrRecoveryPairsUsed}/{item.intervalBreakdown.hrRecoveryPairsTotal} rep)
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-400">
              Puncak lap kerja · perubahan ke rata-rata lap pulih berikutnya
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">Kadens Kerja</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-amber-300">
              {item.intervalBreakdown.workAvgCadence != null ? `${item.intervalBreakdown.workAvgCadence} spm` : '–'}
            </div>
          </div>
        </div>
      )}

      {/* Breakdown Khusus Pola: Tempo */}
      {item.pattern === 'tempo' && item.tempoBreakdown && (
        <div className="sport-subcard grid grid-cols-2 gap-2.5 p-3.5 text-xs sm:grid-cols-4">
          <div>
            <div className="text-[11px] text-zinc-400">Pace Blok Inti</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-accent">
              {item.tempoBreakdown.corePaceSec != null ? `${fmtPaceSafe(item.tempoBreakdown.corePaceSec)} /km` : '–'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">HR Blok Inti</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-white">
              {item.tempoBreakdown.coreAvgHr != null ? `${item.tempoBreakdown.coreAvgHr} bpm` : '–'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">Waktu Z3–Z4</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-emerald-400">
              {item.tempoBreakdown.timeInZ3Z4Pct != null ? `${item.tempoBreakdown.timeInZ3Z4Pct}%` : '–'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">Split / Naik HR</div>
            <div className="mt-0.5 font-extrabold text-sky-400">
              {item.tempoBreakdown.coreStrategyLabel ?? '–'}
              {item.tempoBreakdown.hrRiseBpm != null ? (
                <span className="font-mono tabular-nums">
                  {` (${item.tempoBreakdown.hrRiseBpm >= 0 ? '+' : ''}${item.tempoBreakdown.hrRiseBpm} bpm)`}
                </span>
              ) : (
                ''
              )}
            </div>
          </div>
        </div>
      )}

      {/* Breakdown Khusus Pola: Long Run */}
      {item.pattern === 'long_run' && item.longRunBreakdown && (item.longRunBreakdown.finalQuarterAvgHr != null || item.longRunBreakdown.cadenceStartSpm != null) && (
        <div className="sport-subcard grid grid-cols-2 gap-2.5 p-3.5 text-xs">
          <div>
            <div className="text-[11px] text-zinc-400">HR 25% Km Akhir</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-sky-400">
              {item.longRunBreakdown.finalQuarterAvgHr != null ? `${item.longRunBreakdown.finalQuarterAvgHr} bpm` : '–'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">Kadens Awal → Akhir</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-amber-300">
              {item.longRunBreakdown.cadenceStartSpm != null && item.longRunBreakdown.cadenceEndSpm != null
                ? `${item.longRunBreakdown.cadenceStartSpm} → ${item.longRunBreakdown.cadenceEndSpm} spm`
                : '–'}
            </div>
          </div>
        </div>
      )}

      {/* Breakdown Khusus Pola: Tes / Race */}
      {item.pattern === 'race_test' && item.raceTestBreakdown && (
        <div className="sport-subcard grid grid-cols-2 gap-2.5 p-3.5 text-xs sm:grid-cols-4">
          <div>
            <div className="text-[11px] text-zinc-400">Selisih vs Target</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-accent">
              {item.raceTestBreakdown.paceDeltaSecPerKm != null
                ? `${item.raceTestBreakdown.paceDeltaSecPerKm > 0 ? '+' : ''}${item.raceTestBreakdown.paceDeltaSecPerKm} dtk/km`
                : '–'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">Kick Km Akhir</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-white">
              {item.raceTestBreakdown.lastKmKickSec != null
                ? `${item.raceTestBreakdown.lastKmKickSec > 0 ? '+' : ''}${item.raceTestBreakdown.lastKmKickSec} dtk/km`
                : '–'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">Kadens Km 4–5</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-amber-300">
              {item.raceTestBreakdown.cadenceKm45Avg != null ? `${item.raceTestBreakdown.cadenceKm45Avg} spm` : '–'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">Estimasi VDOT</div>
            <div className="mt-0.5 font-mono font-extrabold tabular-nums text-sky-400">
              {item.raceTestBreakdown.estimatedVdot != null ? dec1(item.raceTestBreakdown.estimatedVdot) : '–'}
            </div>
          </div>
        </div>
      )}

      {/* Grid Metrik Inti 2x3 */}
      <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
        <div className="sport-subcard p-3">
          <div className="font-medium text-zinc-400">Detak Jantung</div>
          <div className="mt-1 font-mono text-base font-extrabold tabular-nums text-white">
            {m.avgHr != null ? `${Math.round(m.avgHr)} bpm` : '–'}
          </div>
          <div className="mt-0.5 tabular-nums text-[11px] text-zinc-400">{hrSubText || '–'}</div>
        </div>

        <div className="sport-subcard p-3">
          <div className="font-medium text-zinc-400">Pace & Split</div>
          <div className="mt-1 font-mono text-base font-extrabold tabular-nums text-accent">
            {fmtPaceSafe(w.avgPaceSecPerKm)}
            <span className="ml-0.5 font-sans text-xs font-normal text-zinc-400">/km</span>
          </div>
          <div className="mt-0.5 tabular-nums text-[11px] text-zinc-400">{paceSubText || '–'}</div>
        </div>

        <button
          type="button"
          onClick={() => setCadenceSheetOpen(true)}
          aria-haspopup="dialog"
          aria-label="Kadens dan Langkah, ketuk untuk penjelasan cakupan metrik"
          className="sport-subcard flex w-full flex-col items-start p-3 text-left transition hover:border-amber-400/40 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <div className="flex w-full items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium text-zinc-400">Kadens & Langkah</span>
              <span className="shrink-0 rounded border border-white/15 bg-[#121215] px-1.5 py-0.5 font-sans text-[11px] font-bold tracking-wider text-zinc-300">
                {cadenceScopeBadge}
              </span>
            </div>
            <Info size={13} aria-hidden className="shrink-0 text-zinc-400" />
          </div>
          <div className="mt-1 font-mono text-base font-extrabold tabular-nums text-amber-400">
            {totalCadence != null ? `${totalCadence} spm` : '–'}
          </div>
          <div className="mt-0.5 tabular-nums text-[11px] text-zinc-400">
            {totalStepM != null ? `Langkah ${dec2(totalStepM)} m` : 'Langkah –'}
            {m.maxCadence != null ? ` · Maks ${m.maxCadence}` : ''}
          </div>
          {isRunWalk && runOnlyCadence != null && (
            <div className="mt-1 font-mono text-[11px] font-semibold tabular-nums text-accent">
              Lari {runOnlyCadence} spm{runOnlyStepM != null ? ` · ${dec2(runOnlyStepM)} m` : ''}
            </div>
          )}
        </button>

        <div className="sport-subcard p-3">
          <div className="font-medium text-zinc-400">Efisiensi (EF)</div>
          <div className="mt-1 font-mono text-base font-extrabold tabular-nums text-sky-400">
            {m.ef != null ? dec2(m.ef) : '–'}
          </div>
          <div className="mt-0.5 tabular-nums text-[11px] text-zinc-400">{efSubText || 'Kecepatan ÷ HR'}</div>
        </div>

        <div className="sport-subcard p-3">
          <div className="font-medium text-zinc-400">Beban & Drift</div>
          <div className="mt-1 font-mono text-base font-extrabold tabular-nums text-white">
            TRIMP {Math.round(m.trimp)}
            {w.elevationGain != null && w.elevationGain > 0 && (
              <span className="ml-1.5 inline-flex items-center gap-0.5 font-mono text-xs font-semibold text-zinc-300">
                <Mountain size={12} aria-hidden />+{Math.round(w.elevationGain)}m
              </span>
            )}
          </div>
          <div className="mt-0.5 tabular-nums text-[11px] text-zinc-400">
            {m.driftPct != null ? `Drift ${dec1(m.driftPct)}%` : (m.driftReason ?? 'Drift –')}
          </div>
        </div>

        <div className="sport-subcard p-3">
          <div className="font-medium text-zinc-400">Kalori & Sepatu</div>
          <div className="mt-1 font-mono text-base font-extrabold tabular-nums text-white">
            {m.calories != null ? `${m.calories} kkal` : '–'}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-zinc-400" title={shoeName ?? undefined}>
            {shoeName || '–'}
          </div>
        </div>
      </div>

      {/* Proporsi Lari vs Jalan */}
      {hasRunWalk && (
        <div className="sport-subcard space-y-2 p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-zinc-300">Lari vs Jalan</span>
            <span className="tabular-nums text-zinc-400">{w.walkCount ?? 0} jeda jalan</span>
          </div>
          <div
            className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/10"
            role="img"
            aria-label={`Lari ${runPct} persen, jalan kaki ${walkPct} persen`}
          >
            <div className="transition-[width] duration-300 ease-out" style={{ width: `${runPct}%`, backgroundColor: '#C6F432' }} />
            <div className="transition-[width] duration-300 ease-out" style={{ width: `${walkPct}%`, backgroundColor: '#38BDF8' }} />
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
            <div>
              <div className="text-accent">Lari {fmtMinShort(w.runSec ?? 0)}m ({runPct}%)</div>
              {(m.runPaceSecPerKm != null || m.runAvgHr != null) && (
                <div className="mt-0.5 text-[11px] text-zinc-400">
                  {m.runPaceSecPerKm != null ? `${fmtPaceSafe(m.runPaceSecPerKm)}/km` : '–'}
                  {m.runAvgHr != null ? ` • ${m.runAvgHr} bpm` : ''}
                </div>
              )}
            </div>
            <div className="text-right">
              <div className="text-sky-400">Jalan {fmtMinShort(w.walkSec ?? 0)}m ({walkPct}%)</div>
              {(m.walkPaceSecPerKm != null || m.walkAvgHr != null) && (
                <div className="mt-0.5 text-[11px] text-zinc-400">
                  {m.walkPaceSecPerKm != null ? `${fmtPaceSafe(m.walkPaceSecPerKm)}/km` : '–'}
                  {m.walkAvgHr != null ? ` • ${m.walkAvgHr} bpm` : ''}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Strategi Pace & Distribusi Zona HR 1-5 */}
      {(showSplitCard || w.hrZonePct) && (
        <div className="sport-subcard space-y-3 p-3.5">
          {showSplitCard && splitMeta && (
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-300">Strategi Pace</span>
                <StatusPill tone={splitMeta.tone}>{splitMeta.label}</StatusPill>
              </div>
              {(m.excludedPartialCount ?? 0) > 0 && m.partialLapDistM != null && (
                <p className="text-[11px] text-zinc-400">
                  Dihitung berbobot jarak tanpa lap akhir parsial ({dec2(m.partialLapDistM / 1000)} km).
                </p>
              )}
            </div>
          )}

          {w.hrZonePct && (
            <div className={showSplitCard ? 'border-t border-white/[0.08] pt-3' : ''}>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-300">Zona Detak Jantung (Z1–Z5)</span>
              </div>
              <div
                className="flex h-3 w-full overflow-hidden rounded-full bg-white/10"
                role="img"
                aria-label={w.hrZonePct.map((p, i) => `Zona ${i + 1} ${p}%`).join(', ')}
              >
                {w.hrZonePct.map((pct, i) =>
                  pct > 0 ? (
                    <div
                      key={HR_ZONE_META[i].label}
                      className="transition-[width] duration-300 ease-out"
                      style={{ width: `${pct}%`, backgroundColor: HR_ZONE_META[i].color }}
                    />
                  ) : null,
                )}
              </div>
              <div className="mt-2.5 grid grid-cols-5 gap-1 text-center text-[11px] sm:gap-1.5">
                {w.hrZonePct.map((pct, i) => (
                  <div key={HR_ZONE_META[i].label} className="min-w-0 rounded-xl border border-white/[0.08] bg-[#121215] px-0.5 py-1.5 sm:px-1">
                    <div className={`font-bold ${HR_ZONE_META[i].textClass}`}>{HR_ZONE_META[i].label}</div>
                    <div className="mt-0.5 truncate font-mono font-extrabold tabular-nums text-zinc-100">{pct}%</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {item.targetHrRange && m.avgHr != null && (
        <HrZoneBar range={item.targetHrRange} avgHr={m.avgHr} peakHr={m.peakHr} />
      )}

      {/* Grafik Pace, HR & Kadens per Kilometer */}
      {lapChart.length >= 2 && (
        <div className="sport-subcard p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-zinc-200">
              Pace{hasLapHr ? ', HR' : ''}{hasLapCadence ? ' & Kadens' : ''} per Km
              <span className="ml-2 font-mono text-[11px] font-normal text-zinc-400">
                Rata-rata {fmtPaceSafe(lapWeightedPaceSec)}/km
              </span>
            </h3>
            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <span className="font-semibold text-accent">● Pace</span>
              {hasLapHr && <span className="font-semibold text-sky-400">● HR</span>}
              {hasLapCadence && (
                <button
                  type="button"
                  aria-pressed={showCadence}
                  onClick={() => setShowCadence((v) => !v)}
                  className={`inline-flex min-h-[44px] items-center rounded-lg border px-3 font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    showCadence
                      ? 'border-amber-400/40 bg-amber-400/15 text-amber-300'
                      : 'border-white/15 bg-[#121215] text-zinc-400 hover:text-zinc-300'
                  }`}
                >
                  ● Kadens
                </button>
              )}
            </div>
          </div>

          <div className="h-[185px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={lapChart} margin={{ top: 8, right: hasLapHr ? 4 : 8, left: 4, bottom: 0 }}>
                <defs>
                  <linearGradient id={`lapPaceGrad-${w.id ?? w.date}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#C6F432" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="#C6F432" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                {item.targetHrRange && hasLapHr && (
                  <ReferenceArea
                    yAxisId="hr"
                    y1={item.targetHrRange[0]}
                    y2={item.targetHrRange[1]}
                    fill="#10B981"
                    fillOpacity={0.12}
                  />
                )}
                <XAxis dataKey="km" stroke="#71717A" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis
                  yAxisId="pace"
                  reversed
                  domain={['auto', 'auto']}
                  stroke="#C6F432"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  width={46}
                  tickFormatter={(v: number) => fmtPaceSafe(Number(v))}
                />
                {hasLapHr && (
                  <YAxis
                    yAxisId="hr"
                    orientation="right"
                    domain={[minHrY, maxHrY]}
                    stroke="#38BDF8"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    width={36}
                  />
                )}
                {hasLapCadence && showCadence && (
                  <YAxis yAxisId="cadence" hide domain={[minCadY, maxCadY]} />
                )}
                <ReferenceLine
                  yAxisId="pace"
                  y={lapWeightedPaceSec}
                  stroke="#C6F432"
                  strokeDasharray="4 4"
                  strokeOpacity={0.45}
                />
                <Tooltip content={<LapChartTooltip elevationGain={w.elevationGain} />} />
                <Area
                  yAxisId="pace"
                  type="monotone"
                  dataKey="pace"
                  stroke="#C6F432"
                  strokeWidth={2.2}
                  fill={`url(#lapPaceGrad-${w.id ?? w.date})`}
                  dot={{ r: 3, fill: '#09090B', stroke: '#C6F432', strokeWidth: 1.5 }}
                />
                {hasLapHr && (
                  <Line
                    yAxisId="hr"
                    type="monotone"
                    dataKey="hr"
                    stroke="#38BDF8"
                    strokeWidth={2}
                    dot={{ r: 3, fill: '#09090B', stroke: '#38BDF8', strokeWidth: 1.5 }}
                    connectNulls
                  />
                )}
                {hasLapCadence && showCadence && (
                  <Line
                    yAxisId="cadence"
                    type="monotone"
                    dataKey="cadence"
                    stroke="#F59E0B"
                    strokeWidth={1.8}
                    strokeDasharray="3 2"
                    dot={{ r: 2.5, fill: '#09090B', stroke: '#F59E0B', strokeWidth: 1.5 }}
                    connectNulls
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Checklist Pemeriksaan Ringkas (saring duplikasi metrik saat di bawah EVALUASI MESIN LAJU) */}
      {filteredChecks.length > 0 && (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {filteredChecks.map((c, idx) => (
            <li
              key={`${c.key}-${idx}`}
              className="flex items-start gap-2 rounded-2xl border border-white/[0.08] bg-[#18181D]/80 p-3 text-xs"
            >
              <CheckIcon tone={c.tone} />
              <div className="min-w-0">
                <div className="font-bold text-zinc-100">{c.title}</div>
                {c.detail && <div className="mt-0.5 text-[11px] leading-snug text-zinc-400">{c.detail}</div>}
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="px-1 text-[11px] leading-snug text-zinc-400">
        Fokus pola <span className="font-semibold text-zinc-400">{item.patternLabel}</span>: {item.patternProfile.suppressedNote}
      </p>

      {/* Split per Lap asli FIT di atas Split per km */}
      <IntervalLapsAccordion
        key={`${w.id ?? w.date}-${item.pattern}`}
        workout={w}
        pattern={item.pattern}
        note={runWalkSplitNote}
      />

      {/* Tabel Split per Km */}
      {w.laps.length > 0 && (
        <details className="group rounded-2xl border border-white/[0.08] bg-[#18181D]/70">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3.5 text-xs font-semibold text-zinc-300">
            <span>
              {hasPartialLap
                ? `Split per km (${dec2(totalLapDistKm)} km · ${w.laps.length} split)`
                : `Split per km (${w.laps.length} km)`}
            </span>
            <ChevronDown className="h-4 w-4 text-zinc-400 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="overflow-x-auto border-t border-white/[0.08] px-3.5 py-2.5">
            {runWalkSplitNote && <p className="mb-2 text-[11px] text-zinc-400">{runWalkSplitNote}</p>}
            <table className="w-full text-xs">
              <thead className="text-left text-[11px] font-semibold text-zinc-400">
                <tr>
                  <th className="py-1.5 pr-2">KM</th>
                  <th className="py-1.5 pr-2">Pace</th>
                  <th className="py-1.5 pr-2 text-right">HR</th>
                  {hasLapCadCol && <th className="py-1.5 pr-2 text-right">Kadens</th>}
                  {hasLapStepCol && <th className="py-1.5 text-right">Langkah</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {w.laps.map((l) => (
                  <tr key={l.km}>
                    <td className="py-1.5 pr-2 font-semibold text-zinc-300">
                      {l.isPartial && l.distM != null
                        ? `KM ${l.km} (${(l.distM / 1000).toFixed(2).replace('.', ',')} km)`
                        : `KM ${l.km}`}
                    </td>
                    <td className="py-1.5 pr-2 font-mono font-bold tabular-nums text-accent">{fmtPaceSafe(l.paceSec)} /km</td>
                    <td className="py-1.5 pr-2 text-right font-mono tabular-nums text-sky-400">
                      {l.avgHr != null ? `${Math.round(l.avgHr)} bpm` : '–'}
                    </td>
                    {hasLapCadCol && (
                      <td className="py-1.5 pr-2 text-right font-mono tabular-nums text-amber-400">
                        {l.avgCadence != null ? `${Math.round(l.avgCadence)} spm` : '–'}
                      </td>
                    )}
                    {hasLapStepCol && (
                      <td className="py-1.5 text-right font-mono tabular-nums text-zinc-300">
                        {l.avgStepLengthM != null ? `${dec2(l.avgStepLengthM)} m` : '–'}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {cadenceSheetOpen && (
        <Sheet
          title="Penjelasan Kadens & Langkah"
          titleId={`cadence-sheet-${w.id ?? w.date}`}
          z="z-[60]"
          onClose={() => setCadenceSheetOpen(false)}
          footer={
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-between">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setGlossaryTermId('cadence')}
                  className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-sky-400/35 bg-sky-400/10 px-3.5 text-xs font-bold text-sky-300 transition hover:bg-sky-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span>Buka di Kamus</span>
                  <ChevronRight size={14} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => setGlossaryTermId('stride_length')}
                  className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-white/15 bg-[#18181D] px-3.5 text-xs font-semibold text-zinc-200 transition hover:border-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span>Panjang Langkah →</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setCadenceSheetOpen(false)}
                className="min-h-[42px] rounded-xl bg-accent px-4 text-xs font-extrabold text-[#09090B] transition hover:bg-[#d2f88c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Tutup
              </button>
            </div>
          }
        >
          <div className="space-y-4 text-xs">
            <div className="overflow-hidden rounded-2xl border border-white/15 bg-[#18181D]">
              <table className="w-full text-xs">
                <thead className="border-b border-white/[0.08] bg-[#09090B]/70 text-left text-[11px] font-semibold text-zinc-400">
                  <tr>
                    <th className="px-3.5 py-2">Cakupan</th>
                    <th className="px-3 py-2 text-right">Kadens</th>
                    <th className="px-3.5 py-2 text-right">Langkah</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] font-mono tabular-nums">
                  <tr>
                    <td className="px-3.5 py-2.5 font-sans font-semibold text-zinc-200">Keseluruhan</td>
                    <td className="px-3 py-2.5 text-right font-bold text-amber-400">
                      {w.avgCadence != null && w.avgCadence > 0 ? `${Math.round(w.avgCadence)} spm` : '–'}
                    </td>
                    <td className="px-3.5 py-2.5 text-right text-zinc-200">
                      {w.avgStepLengthM != null && w.avgStepLengthM > 0 ? `${dec2(w.avgStepLengthM)} m` : '–'}
                    </td>
                  </tr>
                  {!isWalkWorkout && (
                    <tr>
                      <td className="px-3.5 py-2.5 font-sans font-semibold text-accent">Lari</td>
                      <td className="px-3 py-2.5 text-right font-bold text-accent">
                        {runOnlyCadence != null ? `${runOnlyCadence} spm` : '–'}
                      </td>
                      <td className="px-3.5 py-2.5 text-right text-zinc-200">
                        {runOnlyStepM != null ? `${dec2(runOnlyStepM)} m` : '–'}
                      </td>
                    </tr>
                  )}
                  {(isRunWalk || isWalkWorkout) && (
                    <tr>
                      <td className="px-3.5 py-2.5 font-sans font-semibold text-sky-400">Jalan</td>
                      <td className="px-3 py-2.5 text-right font-bold text-sky-400">
                        {walkOnlyCadence != null ? `${walkOnlyCadence} spm` : '–'}
                      </td>
                      <td className="px-3.5 py-2.5 text-right text-zinc-200">
                        {walkOnlyStepM != null ? `${dec2(walkOnlyStepM)} m` : '–'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              {(isRunWalk || isWalkWorkout) && walkOnlyCadence == null && walkOnlyStepM == null && (
                <p className="border-t border-white/[0.08] px-3.5 py-2 text-[11px] text-zinc-400">
                  Perlu impor ulang untuk data fase jalan.
                </p>
              )}
            </div>

            <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-[#18181D]/70 p-3.5 leading-snug text-zinc-300">
              <p>
                <strong className="text-white">Kadens Keseluruhan:</strong> rata-rata langkah per menit dari seluruh segmen aktif sesi (menggabungkan lari dan jalan bila ada).
              </p>
              <p>
                <strong className="text-accent">Kadens Lari:</strong> rata-rata berbobot waktu khusus segmen lari aktif (kecepatan ≥ 1,8 m/s atau kadens ≥ 135 spm).
              </p>
              <p>
                <strong className="text-sky-400">Kadens Jalan:</strong> rata-rata berbobot waktu khusus segmen jalan aktif selama bergerak (tidak menghitung jeda berhenti).
              </p>
              <p>
                <strong className="text-amber-300">Kadens vs Panjang Langkah:</strong> kadens mengukur seberapa cepat kaki berpijak (spm), sedangkan panjang langkah mengukur jarak tiap satu pijakan (m).
              </p>
            </div>
          </div>
        </Sheet>
      )}

      <GlossarySheet
        open={glossaryTermId != null}
        initialTermId={glossaryTermId}
        z="z-[70]"
        onClose={() => setGlossaryTermId(null)}
      />
    </div>
  );
}

function SessionCard({ item, defaultOpen }: { item: SessionAnalysis; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const { workout: w, metrics: m } = item;

  return (
    <article className="sport-card p-4 sm:p-5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-start justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
            <span className="font-display text-sm font-bold text-white">{fmtDate(w.date)}</span>
            <span aria-hidden>·</span>
            <span className="font-semibold text-zinc-300">{TYPE_LABEL[w.workoutType]}</span>
            <span className="rounded-md border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 text-[11px] font-bold text-sky-300">
              {item.patternChipLabel}
            </span>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-zinc-300">
            <span className="font-bold text-sky-400">{w.distanceKm.toFixed(2)} km</span>
            <span className="text-zinc-500" aria-hidden>·</span>
            <span>{fmtHms(w.durationSec)}</span>
            <span className="text-zinc-500" aria-hidden>·</span>
            <span className="font-bold text-accent">{fmtPace(w.avgPaceSecPerKm)} /km</span>
            {m.avgHr != null && (
              <>
                <span className="text-zinc-500" aria-hidden>·</span>
                <span>{Math.round(m.avgHr)} bpm</span>
              </>
            )}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <StatusPill tone={STATUS_PILL_TONE[item.status]}>{item.verdictLabel}</StatusPill>
            <span className="truncate text-[11px] font-medium text-zinc-400">{item.comparison.headline}</span>
          </div>
        </div>
        <span className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#18181D] text-zinc-400">
          {open ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
        </span>
      </button>

      {open && (
        <div className="mt-4 border-t border-white/[0.08] pt-4">
          <SessionDetailView item={item} />
        </div>
      )}
    </article>
  );
}

interface Props {
  days: number;
  curriculum: CurriculumId;
  items: SessionAnalysis[];
  summary: PeriodComplianceSummary;
}

export default function SessionAnalysisTab({ days, curriculum, items, summary }: Props) {
  const [filter, setFilter] = useState<StatusFilter>('all');

  const filtered = filter === 'all' ? items : items.filter((it) => it.status === filter);
  const countOf = (f: StatusFilter) =>
    f === 'all' ? items.length : items.filter((it) => it.status === f).length;

  return (
    <div className="space-y-4">
      <section className="sport-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-white">Kepatuhan Sesi · {days} Hari</h2>
          <StatusPill tone="good">{PROGRAM_BADGE_LABEL[curriculum] ?? 'Program Saya'}</StatusPill>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2.5 text-center">
          <div className="sport-subcard p-3">
            <div className="text-xs font-medium text-zinc-400">Sesuai</div>
            <div className="mt-1 font-mono text-xl font-extrabold tabular-nums text-accent">
              {summary.compliancePct != null ? `${summary.compliancePct}%` : '–'}
            </div>
          </div>

          <div className="sport-subcard p-3">
            <div className="text-xs font-medium text-zinc-400">Perhatian</div>
            <div className="mt-1 font-mono text-xl font-extrabold tabular-nums text-amber-400">
              {summary.caution}
            </div>
          </div>

          <div className="sport-subcard p-3">
            <div className="text-xs font-medium text-zinc-400">Belum sesuai</div>
            <div className="mt-1 font-mono text-xl font-extrabold tabular-nums text-rose-400">
              {summary.offTarget}
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Filter status evaluasi">
          {FILTER_PILLS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={filter === p.id}
              onClick={() => setFilter(p.id)}
              className={`min-h-[40px] whitespace-nowrap rounded-2xl border px-3.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                filter === p.id
                  ? 'border-accent bg-accent text-[#09090B]'
                  : 'border-white/15 bg-[#18181D] text-zinc-300 hover:border-white/25 hover:text-white'
              }`}
            >
              {p.label} ({countOf(p.id)})
            </button>
          ))}
        </div>
      </section>

      {items.length === 0 ? (
        <div className="sport-card flex flex-col items-center justify-center px-4 py-12 text-center">
          <Activity size={24} className="text-zinc-400" aria-hidden />
          <p className="mt-2.5 text-sm font-semibold text-zinc-200">Belum ada sesi pada periode {days} hari ini</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="sport-card p-6 text-center text-sm text-zinc-400">
          Tidak ada sesi pada kategori filter ini.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item, idx) => (
            <SessionCard key={item.workout.id ?? `${item.workout.date}-${idx}`} item={item} defaultOpen={idx === 0} />
          ))}
        </div>
      )}
    </div>
  );
}
