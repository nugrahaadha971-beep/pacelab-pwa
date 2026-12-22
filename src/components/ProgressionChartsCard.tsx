import { useMemo, useRef, useState } from 'react';
import {
  buildProgressionChartData,
  CADENCE_TARGET_RANGE,
  type ProgressionPoint,
  type ProgressionRangeFilter,
  type ProgressionTypeFilter,
} from '../analytics/progressionStats';
import type { UserProfile, Workout } from '../analytics/types';
import { fmtPace } from '../plans/pace';
import { buildSmoothBezierPath } from './statistikHelpers';

const RANGE_TABS: ReadonlyArray<{ id: ProgressionRangeFilter; label: string }> = [
  { id: '4w', label: '4 Minggu' },
  { id: '8w', label: '8 Minggu' },
  { id: 'all', label: 'Semua' },
];

const TYPE_TABS: ReadonlyArray<{ id: ProgressionTypeFilter; label: string }> = [
  { id: 'all', label: 'Semua Lari' },
  { id: 'easy_long', label: 'Easy & Long' },
  { id: 'speed', label: 'Interval / Speed' },
];

const dec = (n: number, digits = 2) => n.toFixed(digits).replace('.', ',');

const SVG_W = 360;

const clampX = (x: number, labelHalfWidth: number, width: number) =>
  Math.min(Math.max(x, labelHalfWidth), width - labelHalfWidth);

/** Batasi maksimal 4 label sumbu-X agar tidak berdesakan pada lebar 390px. */
function getStaticLabelIndices(n: number): number[] {
  if (n <= 4) return Array.from({ length: n }, (_, i) => i);
  return Array.from(
    new Set([
      0,
      Math.round((n - 1) / 3),
      Math.round(((n - 1) * 2) / 3),
      n - 1,
    ]),
  );
}

function closestIndexIn(indices: ReadonlyArray<number>, target: number): number {
  let best = indices[0] ?? 0;
  let bestDist = Infinity;
  for (const idx of indices) {
    const d = Math.abs(idx - target);
    if (d < bestDist) {
      bestDist = d;
      best = idx;
    }
  }
  return best;
}

function buildScaleY(
  values: ReadonlyArray<number>,
  topY: number,
  bottomY: number,
  invert = false,
): (val: number) => number {
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const rawSpan = rawMax - rawMin;
  const margin = rawSpan > 1e-6 ? rawSpan * 0.18 : Math.max(Math.abs(rawMin) * 0.05, 1);
  const yMin = rawMin - margin;
  const yMax = rawMax + margin;
  const ySpan = Math.max(1e-6, yMax - yMin);

  return (val: number) => {
    const ratio = (val - yMin) / ySpan;
    const t = invert ? 1 - ratio : ratio;
    const clamped = Math.max(0, Math.min(1, t));
    return bottomY - clamped * (bottomY - topY);
  };
}

interface ChartProps {
  profile: UserProfile;
  workouts: ReadonlyArray<Workout>;
  now: number;
}

export default function ProgressionChartsCard({ profile, workouts, now }: ChartProps) {
  const [rangeFilter, setRangeFilter] = useState<ProgressionRangeFilter>('4w');
  const [typeFilter, setTypeFilter] = useState<ProgressionTypeFilter>('all');
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const isScrubbingRef = useRef(false);

  const chartData = useMemo(
    () => buildProgressionChartData(workouts, profile, rangeFilter, typeFilter, now),
    [workouts, profile, rangeFilter, typeFilter, now],
  );

  const layout = useMemo(() => {
    if (!chartData.hasData || chartData.points.length === 0) return null;
    const pts = chartData.points;
    const n = pts.length;
    const padLeft = 28;
    const padRight = 28;
    const usableW = SVG_W - padLeft - padRight;
    const stepX = n > 1 ? usableW / (n - 1) : 0;
    const xAt = (idx: number) => (n === 1 ? SVG_W / 2 : padLeft + idx * stepX);

    const safeIdx =
      selectedIdx != null && selectedIdx >= 0 && selectedIdx < n ? selectedIdx : n - 1;
    const activePt = pts[safeIdx];
    const staticLabelIndices = getStaticLabelIndices(n);
    const highlightedLabelIdx = closestIndexIn(staticLabelIndices, safeIdx);

    // 1. Plot EF (height 136, plot 20..104)
    const efEntries = pts
      .map((p, idx) => ({ p, idx, val: p.ef }))
      .filter((e): e is { p: ProgressionPoint; idx: number; val: number } => e.val != null && e.val > 0);
    let efPlot: {
      coords: Array<{ id: string; idx: number; x: number; y: number; pt: ProgressionPoint }>;
      linePath: string;
      areaPath: string;
      avgY: number;
      avgLabel: string;
      pillW: number;
      pillY: number;
    } | null = null;
    if (efEntries.length > 0) {
      const toY = buildScaleY(
        efEntries.map((e) => e.val),
        20,
        104,
        false,
      );
      const coords = efEntries.map((e) => ({
        id: e.p.id,
        idx: e.idx,
        x: xAt(e.idx),
        y: toY(e.val),
        pt: e.p,
      }));
      const linePath = buildSmoothBezierPath(coords);
      const areaPath =
        coords.length > 1
          ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} 104 L ${coords[0].x.toFixed(1)} 104 Z`
          : '';
      const avgVal = efEntries.reduce((s, e) => s + e.val, 0) / efEntries.length;
      const avgY = toY(avgVal);
      const avgLabel = `Avg ${dec(avgVal, 2)}`;
      const pillW = Math.max(62, Math.round(avgLabel.length * 5.6 + 16));
      const pillY = Math.max(4, Math.min(82, avgY - 20));
      efPlot = { coords, linePath, areaPath, avgY, avgLabel, pillW, pillY };
    }

    // 2. Plot Pace vs HR (height 120, plot 18..90)
    const paceToY = buildScaleY(
      pts.map((p) => p.paceSecPerKm),
      18,
      90,
      true, // pace lebih rendah = lebih cepat = lebih tinggi secara visual
    );
    const paceCoords = pts.map((p, idx) => ({
      id: p.id,
      idx,
      x: xAt(idx),
      y: paceToY(p.paceSecPerKm),
    }));
    const paceLinePath = buildSmoothBezierPath(paceCoords);

    const hrEntries = pts
      .map((p, idx) => ({ p, idx, val: p.avgHr }))
      .filter((e): e is { p: ProgressionPoint; idx: number; val: number } => e.val != null && e.val > 0);
    let hrCoords: Array<{ id: string; idx: number; x: number; y: number }> = [];
    let hrLinePath = '';
    if (hrEntries.length > 0) {
      const hrToY = buildScaleY(
        hrEntries.map((e) => e.val),
        18,
        90,
        false,
      );
      hrCoords = hrEntries.map((e) => ({
        id: e.p.id,
        idx: e.idx,
        x: xAt(e.idx),
        y: hrToY(e.val),
      }));
      hrLinePath = buildSmoothBezierPath(hrCoords);
    }

    // 3. Plot Kadens (height 112, plot 18..82) dengan pita target 160–168 spm
    const cadEntries = pts
      .map((p, idx) => ({ p, idx, val: p.cadenceSpm }))
      .filter((e): e is { p: ProgressionPoint; idx: number; val: number } => e.val != null && e.val > 0);
    let cadPlot: {
      coords: Array<{ id: string; idx: number; x: number; y: number }>;
      linePath: string;
      bandTopY: number;
      bandHeight: number;
    } | null = null;
    if (cadEntries.length > 0) {
      const valsWithTarget = [
        ...cadEntries.map((e) => e.val),
        CADENCE_TARGET_RANGE[0],
        CADENCE_TARGET_RANGE[1],
      ];
      const cadToY = buildScaleY(valsWithTarget, 18, 82, false);
      const coords = cadEntries.map((e) => ({
        id: e.p.id,
        idx: e.idx,
        x: xAt(e.idx),
        y: cadToY(e.val),
      }));
      const bandTopY = cadToY(CADENCE_TARGET_RANGE[1]);
      const bandBotY = cadToY(CADENCE_TARGET_RANGE[0]);
      cadPlot = {
        coords,
        linePath: buildSmoothBezierPath(coords),
        bandTopY,
        bandHeight: Math.max(6, bandBotY - bandTopY),
      };
    }

    const xCoords = pts.map((p, idx) => ({ id: p.id, idx, x: xAt(idx), pt: p }));

    return {
      pts,
      xCoords,
      safeIdx,
      activePt,
      staticLabelIndices,
      highlightedLabelIdx,
      efPlot,
      paceCoords,
      paceLinePath,
      hrCoords,
      hrLinePath,
      cadPlot,
    };
  }, [chartData, selectedIdx]);

  const selectNearestByClientX = (clientX: number, svgEl: SVGSVGElement) => {
    if (!layout || layout.xCoords.length === 0) return;
    const rect = svgEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * SVG_W;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (const item of layout.xCoords) {
      const d = Math.abs(item.x - svgX);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = item.idx;
      }
    }
    setSelectedIdx(bestIdx);
  };

  const pointerHandlers = {
    onPointerDown: (e: React.PointerEvent<SVGSVGElement>) => {
      isScrubbingRef.current = true;
      selectNearestByClientX(e.clientX, e.currentTarget);
    },
    onPointerMove: (e: React.PointerEvent<SVGSVGElement>) => {
      if (!isScrubbingRef.current) return;
      selectNearestByClientX(e.clientX, e.currentTarget);
    },
    onPointerUp: () => {
      isScrubbingRef.current = false;
    },
    onPointerCancel: () => {
      isScrubbingRef.current = false;
    },
    onPointerLeave: () => {
      isScrubbingRef.current = false;
    },
  };

  return (
    <section aria-label="Grafik Tren Perkembangan" className="space-y-2.5">
      {/* Header */}
      <div className="px-0.5">
        <h2 className="font-display text-sm font-bold text-white">Tren Perkembangan</h2>
        <p className="text-[11px] text-zinc-400">
          Fase lari aktif{layout && chartData.isWeeklyGrouped ? ' · Dikelompokkan mingguan' : ''} · Ketuk atau geser grafik
        </p>
      </div>

      {/* Filter Rentang Waktu: segmen kompak 1 baris */}
      <div
        role="group"
        aria-label="Filter rentang waktu perkembangan"
        className="grid grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-[#151518] p-1"
      >
        {RANGE_TABS.map((r) => {
          const active = rangeFilter === r.id;
          return (
            <button
              key={r.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setRangeFilter(r.id);
                setSelectedIdx(null);
              }}
              className={`min-h-[44px] whitespace-nowrap rounded-lg px-2 font-display text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432] ${
                active
                  ? 'bg-[#C6F432] font-extrabold text-[#0C0C0E]'
                  : 'font-semibold text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {r.label}
            </button>
          );
        })}
      </div>

      {/* Filter Tipe Sesi: strip kompak 1 baris */}
      <div
        role="tablist"
        aria-label="Filter tipe sesi grafik"
        className="grid grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-[#0C0C0E] p-1"
      >
        {TYPE_TABS.map((tab) => {
          const active = typeFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setTypeFilter(tab.id);
                setSelectedIdx(null);
              }}
              className={`min-h-[44px] whitespace-nowrap truncate rounded-lg px-2 text-[11px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432] ${
                active
                  ? 'bg-[#151518] font-bold text-[#C6F432]'
                  : 'font-medium text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {layout ? (
        <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151518] divide-y divide-white/[0.08]">
          {/* Inspector Titik Aktif (flat, tanpa card-in-card) */}
          <div>
            <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2">
              <span className="font-mono text-[11px] font-bold tabular-nums text-sky-400">
                {layout.activePt.dateFull}
              </span>
              <span className="truncate text-xs font-medium text-zinc-300">
                {layout.activePt.title}
              </span>
            </div>
            <div className="grid grid-cols-4 divide-x divide-white/[0.08] border-t border-white/[0.08] text-center">
              <div className="px-1.5 py-2.5">
                <p className="font-mono text-sm font-extrabold tabular-nums text-[#C6F432]">
                  {layout.activePt.ef != null ? dec(layout.activePt.ef, 2) : '–'}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-400">EF</p>
              </div>
              <div className="px-1.5 py-2.5">
                <p className="font-mono text-sm font-extrabold tabular-nums text-white">
                  {fmtPace(layout.activePt.paceSecPerKm)}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-400">Pace</p>
              </div>
              <div className="px-1.5 py-2.5">
                <p className="font-mono text-sm font-extrabold tabular-nums text-rose-300">
                  {layout.activePt.avgHr != null ? layout.activePt.avgHr : '–'}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-400">HR</p>
              </div>
              <div className="px-1.5 py-2.5">
                <p className="font-mono text-sm font-extrabold tabular-nums text-sky-300">
                  {layout.activePt.cadenceSpm != null ? layout.activePt.cadenceSpm : '–'}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-400">Kadens</p>
              </div>
            </div>
          </div>

          {/* 1. GRAFIK UTAMA: EFFICIENCY FACTOR (EF) */}
          <div className="space-y-2 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="text-xs font-semibold text-zinc-200">Efficiency Factor (EF)</span>
              <span className="text-[11px] text-zinc-400">Naik = makin hemat</span>
            </div>
            {layout.efPlot ? (
              <div className="select-none" style={{ WebkitTapHighlightColor: 'transparent' }}>
                <svg
                  viewBox={`0 0 ${SVG_W} 136`}
                  className="h-36 w-full select-none outline-none focus:outline-none focus-visible:outline-none"
                  style={{ WebkitTapHighlightColor: 'transparent', outline: 'none', touchAction: 'pan-y' }}
                  role="img"
                  aria-label="Grafik tren Efficiency Factor"
                  {...pointerHandlers}
                >
                  <defs>
                    <linearGradient id="progEfAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="rgba(198, 244, 50, 0.22)" />
                      <stop offset="100%" stopColor="rgba(198, 244, 50, 0)" />
                    </linearGradient>
                  </defs>

                  {[24, 64, 104].map((y) => (
                    <line key={y} x1="16" y1={y} x2={SVG_W - 16} y2={y} stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" strokeWidth="1" />
                  ))}

                  <line
                    x1="16"
                    y1={layout.efPlot.avgY.toFixed(1)}
                    x2={SVG_W - 16}
                    y2={layout.efPlot.avgY.toFixed(1)}
                    stroke="#38BDF8"
                    strokeOpacity="0.45"
                    strokeDasharray="4 4"
                    strokeWidth="1.1"
                  />

                  <line
                    x1={layout.xCoords[layout.safeIdx].x.toFixed(1)}
                    y1="14"
                    x2={layout.xCoords[layout.safeIdx].x.toFixed(1)}
                    y2="104"
                    stroke="rgba(198,244,50,0.45)"
                    strokeDasharray="2 2"
                    strokeWidth="1.2"
                  />

                  {layout.efPlot.areaPath && <path d={layout.efPlot.areaPath} fill="url(#progEfAreaGrad)" />}
                  {layout.efPlot.coords.length > 1 && (
                    <path
                      d={layout.efPlot.linePath}
                      fill="none"
                      stroke="#C6F432"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  <g className="pointer-events-none select-none">
                    {layout.efPlot.coords.map((c) => {
                      const isSel = c.idx === layout.safeIdx;
                      return (
                        <g key={`ef-dot-${c.id}`}>
                          {isSel && (
                            <circle cx={c.x.toFixed(1)} cy={c.y.toFixed(1)} r="9" fill="rgba(198,244,50,0.2)" />
                          )}
                          <circle
                            cx={c.x.toFixed(1)}
                            cy={c.y.toFixed(1)}
                            r={isSel ? 4.5 : 3}
                            fill={isSel ? '#C6F432' : '#151518'}
                            stroke={isSel ? '#0C0C0E' : '#C6F432'}
                            strokeWidth="2"
                          />
                        </g>
                      );
                    })}
                  </g>

                  <g className="pointer-events-none select-none">
                    <rect
                      x="16"
                      y={layout.efPlot.pillY.toFixed(1)}
                      width={layout.efPlot.pillW}
                      height="18"
                      rx="9"
                      fill="#0C0C0E"
                      fillOpacity="0.92"
                      stroke="rgba(255,255,255,0.1)"
                      strokeWidth="1"
                    />
                    <text
                      x="24"
                      y={(layout.efPlot.pillY + 12.2).toFixed(1)}
                      textAnchor="start"
                      fill="#38BDF8"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                      fontWeight="700"
                    >
                      {layout.efPlot.avgLabel}
                    </text>
                  </g>

                  <g className="pointer-events-none select-none">
                    {layout.staticLabelIndices.map((idx) => {
                      const item = layout.xCoords[idx];
                      if (!item) return null;
                      const isHighlighted = idx === layout.highlightedLabelIdx;
                      return (
                        <text
                          key={`ef-lbl-${item.id}`}
                          x={clampX(item.x, 32, SVG_W).toFixed(1)}
                          y="126"
                          textAnchor="middle"
                          fill={isHighlighted ? '#C6F432' : '#71717A'}
                          fontSize="9.5"
                          fontWeight={isHighlighted ? '700' : '500'}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {item.pt.shortLabel}
                        </text>
                      );
                    })}
                  </g>

                  {layout.efPlot.coords.map((c) => (
                    <circle
                      key={`ef-hit-${c.id}`}
                      cx={c.x.toFixed(1)}
                      cy={c.y.toFixed(1)}
                      r="18"
                      fill="transparent"
                      className="cursor-pointer outline-none focus:outline-none focus-visible:outline-none select-none"
                      style={{ WebkitTapHighlightColor: 'transparent', outline: 'none' }}
                      role="button"
                      tabIndex={0}
                      aria-label={`${c.pt.dateFull}: EF ${dec(c.pt.ef ?? 0, 2)}`}
                      onClick={() => setSelectedIdx(c.idx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedIdx(c.idx);
                        }
                      }}
                    />
                  ))}
                </svg>
              </div>
            ) : (
              <p className="py-4 text-xs text-zinc-400">
                Belum ada sesi dengan data detak jantung untuk menghitung Efficiency Factor.
              </p>
            )}
          </div>

          {/* 2. GRAFIK PACE LARI VS RATA-RATA HR */}
          <div className="space-y-2 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-xs font-semibold text-zinc-200">Pace Lari vs Rata-rata HR</span>
              <div className="flex items-center gap-3 text-[11px] tabular-nums">
                <span className="text-[#C6F432]">— Pace (naik = cepat)</span>
                <span className="text-rose-300">- - HR</span>
              </div>
            </div>
            <div className="select-none" style={{ WebkitTapHighlightColor: 'transparent' }}>
              <svg
                viewBox={`0 0 ${SVG_W} 120`}
                className="h-32 w-full select-none outline-none focus:outline-none focus-visible:outline-none"
                style={{ WebkitTapHighlightColor: 'transparent', outline: 'none', touchAction: 'pan-y' }}
                role="img"
                aria-label="Grafik perbandingan rata-rata pace lari dan rata-rata detak jantung"
                {...pointerHandlers}
              >
                {[22, 56, 90].map((y) => (
                  <line key={y} x1="16" y1={y} x2={SVG_W - 16} y2={y} stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" strokeWidth="1" />
                ))}
                <line
                  x1={layout.xCoords[layout.safeIdx].x.toFixed(1)}
                  y1="10"
                  x2={layout.xCoords[layout.safeIdx].x.toFixed(1)}
                  y2="90"
                  stroke="rgba(198,244,50,0.4)"
                  strokeDasharray="2 2"
                  strokeWidth="1.1"
                />

                {layout.paceCoords.length > 1 && (
                  <path
                    d={layout.paceLinePath}
                    fill="none"
                    stroke="#C6F432"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {layout.hrCoords.length > 1 && (
                  <path
                    d={layout.hrLinePath}
                    fill="none"
                    stroke="#FB7185"
                    strokeWidth="2"
                    strokeDasharray="4 3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                <g className="pointer-events-none select-none">
                  {layout.paceCoords.map((c) => {
                    const isSel = c.idx === layout.safeIdx;
                    return (
                      <circle
                        key={`p-dot-${c.id}`}
                        cx={c.x.toFixed(1)}
                        cy={c.y.toFixed(1)}
                        r={isSel ? 4.2 : 2.8}
                        fill={isSel ? '#C6F432' : '#151518'}
                        stroke="#C6F432"
                        strokeWidth="1.8"
                      />
                    );
                  })}
                  {layout.hrCoords.map((c) => {
                    const isSel = c.idx === layout.safeIdx;
                    return (
                      <circle
                        key={`h-dot-${c.id}`}
                        cx={c.x.toFixed(1)}
                        cy={c.y.toFixed(1)}
                        r={isSel ? 4 : 2.6}
                        fill={isSel ? '#FB7185' : '#151518'}
                        stroke="#FB7185"
                        strokeWidth="1.6"
                      />
                    );
                  })}
                </g>

                <g className="pointer-events-none select-none">
                  {layout.staticLabelIndices.map((idx) => {
                    const item = layout.xCoords[idx];
                    if (!item) return null;
                    const isHighlighted = idx === layout.highlightedLabelIdx;
                    return (
                      <text
                        key={`ph-lbl-${item.id}`}
                        x={clampX(item.x, 32, SVG_W).toFixed(1)}
                        y="110"
                        textAnchor="middle"
                        fill={isHighlighted ? '#C6F432' : '#71717A'}
                        fontSize="9.5"
                        fontWeight={isHighlighted ? '700' : '500'}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {item.pt.shortLabel}
                      </text>
                    );
                  })}
                </g>
              </svg>
            </div>
          </div>

          {/* 3. GRAFIK KADENS LARI (SPM) */}
          <div className="space-y-2 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="text-xs font-semibold text-zinc-200">Kadens Lari (spm)</span>
              <span className="text-[11px] tabular-nums text-sky-300">Pita target 160–168 spm</span>
            </div>
            {layout.cadPlot ? (
              <div className="select-none" style={{ WebkitTapHighlightColor: 'transparent' }}>
                <svg
                  viewBox={`0 0 ${SVG_W} 112`}
                  className="h-28 w-full select-none outline-none focus:outline-none focus-visible:outline-none"
                  style={{ WebkitTapHighlightColor: 'transparent', outline: 'none', touchAction: 'pan-y' }}
                  role="img"
                  aria-label="Grafik tren kadens lari dalam spm"
                  {...pointerHandlers}
                >
                  <rect
                    x="16"
                    y={layout.cadPlot.bandTopY.toFixed(1)}
                    width={SVG_W - 32}
                    height={layout.cadPlot.bandHeight.toFixed(1)}
                    fill="rgba(56, 189, 248, 0.12)"
                    rx="3"
                  />
                  <line
                    x1={layout.xCoords[layout.safeIdx].x.toFixed(1)}
                    y1="10"
                    x2={layout.xCoords[layout.safeIdx].x.toFixed(1)}
                    y2="82"
                    stroke="rgba(56,189,248,0.45)"
                    strokeDasharray="2 2"
                    strokeWidth="1.1"
                  />
                  {layout.cadPlot.coords.length > 1 && (
                    <path
                      d={layout.cadPlot.linePath}
                      fill="none"
                      stroke="#38BDF8"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  <g className="pointer-events-none select-none">
                    {layout.cadPlot.coords.map((c) => {
                      const isSel = c.idx === layout.safeIdx;
                      return (
                        <circle
                          key={`cad-dot-${c.id}`}
                          cx={c.x.toFixed(1)}
                          cy={c.y.toFixed(1)}
                          r={isSel ? 4.2 : 2.8}
                          fill={isSel ? '#38BDF8' : '#151518'}
                          stroke="#38BDF8"
                          strokeWidth="1.8"
                        />
                      );
                    })}
                  </g>
                  <g className="pointer-events-none select-none">
                    {layout.staticLabelIndices.map((idx) => {
                      const item = layout.xCoords[idx];
                      if (!item) return null;
                      const isHighlighted = idx === layout.highlightedLabelIdx;
                      return (
                        <text
                          key={`cad-lbl-${item.id}`}
                          x={clampX(item.x, 32, SVG_W).toFixed(1)}
                          y="102"
                          textAnchor="middle"
                          fill={isHighlighted ? '#38BDF8' : '#71717A'}
                          fontSize="9.5"
                          fontWeight={isHighlighted ? '700' : '500'}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {item.pt.shortLabel}
                        </text>
                      );
                    })}
                  </g>
                </svg>
              </div>
            ) : (
              <p className="py-3 text-xs text-zinc-400">
                Belum ada data kadens pada rentang dan filter ini.
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.08] bg-[#151518] px-4 py-8 text-center text-xs text-zinc-400">
          Belum ada sesi lari yang cocok dengan filter rentang waktu dan tipe sesi ini.
        </div>
      )}
    </section>
  );
}

