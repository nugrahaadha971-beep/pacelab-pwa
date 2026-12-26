import { useMemo, useRef, useState } from 'react';
import {
  buildProgressionChartData,
  type ProgressionPoint,
  type ProgressionRangeFilter,
  type ProgressionTypeFilter,
} from '../analytics/progressionStats';
import type { UserProfile, Workout } from '../analytics/types';
import { fmtPace } from '../plans/pace';
import { buildSmoothBezierPath } from './statistikHelpers';

type ChartMetricTab = 'ef' | 'pace_hr' | 'cadence';

const METRIC_TABS: ReadonlyArray<{ id: ChartMetricTab; label: string }> = [
  { id: 'ef', label: 'Efisiensi' },
  { id: 'pace_hr', label: 'Pace & HR' },
  { id: 'cadence', label: 'Kadens' },
];

const RANGE_TABS: ReadonlyArray<{ id: ProgressionRangeFilter; label: string }> = [
  { id: '4w', label: '4 Minggu' },
  { id: '8w', label: '8 Minggu' },
  { id: 'all', label: 'Semua' },
];

const TYPE_TABS: ReadonlyArray<{ id: ProgressionTypeFilter; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'easy_long', label: 'Easy & Long' },
  { id: 'speed', label: 'Speed' },
];

const dec = (n: number, digits = 2) => n.toFixed(digits).replace('.', ',');

const SVG_W = 340;
const SVG_H = 128;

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
  embedded?: boolean;
}

export default function ProgressionChartsCard({
  profile,
  workouts,
  now,
  embedded = false,
}: ChartProps) {
  const [activeMetric, setActiveMetric] = useState<ChartMetricTab>('ef');
  const [rangeFilter, setRangeFilter] = useState<ProgressionRangeFilter>('4w');
  const [typeFilter, setTypeFilter] = useState<ProgressionTypeFilter>('all');
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const isScrubbingRef = useRef(false);

  const chartData = useMemo(
    () => buildProgressionChartData(workouts, profile, rangeFilter, typeFilter, now),
    [workouts, profile, rangeFilter, typeFilter, now],
  );

  const geometry = useMemo(() => {
    if (!chartData.hasData || chartData.points.length === 0) return null;
    const pts = chartData.points;
    const n = pts.length;
    const padX = 14;
    const usableW = SVG_W - padX * 2;
    const stepX = n > 1 ? usableW / (n - 1) : 0;
    const xAt = (idx: number) => (n === 1 ? SVG_W / 2 : padX + idx * stepX);

    const firstPt = pts[0];
    const lastPt = pts[n - 1];

    // 1. Plot EF
    const efEntries = pts
      .map((p, idx) => ({ p, idx, val: p.ef }))
      .filter(
        (e): e is { p: ProgressionPoint; idx: number; val: number } =>
          e.val != null && Number.isFinite(e.val) && e.val > 0,
      );
    let efPlot: {
      coords: Array<{ id: string; idx: number; x: number; y: number; pt: ProgressionPoint }>;
      linePath: string;
      avgY: number;
      avgVal: number;
    } | null = null;
    if (efEntries.length > 0) {
      const toY = buildScaleY(
        efEntries.map((e) => e.val),
        16,
        SVG_H - 16,
        false,
      );
      const coords = efEntries.map((e) => ({
        id: e.p.id,
        idx: e.idx,
        x: xAt(e.idx),
        y: toY(e.val),
        pt: e.p,
      }));
      const avgVal = efEntries.reduce((s, e) => s + e.val, 0) / efEntries.length;
      efPlot = {
        coords,
        linePath: buildSmoothBezierPath(coords),
        avgY: toY(avgVal),
        avgVal,
      };
    }

    // 2. Plot Pace vs HR
    const paceEntries = pts
      .map((p, idx) => ({ p, idx, val: p.paceSecPerKm }))
      .filter(
        (e): e is { p: ProgressionPoint; idx: number; val: number } =>
          Number.isFinite(e.val) && e.val > 0,
      );
    let paceCoords: Array<{ id: string; idx: number; x: number; y: number; pt: ProgressionPoint }> = [];
    let paceLinePath = '';
    if (paceEntries.length > 0) {
      const paceToY = buildScaleY(
        paceEntries.map((e) => e.val),
        16,
        SVG_H - 16,
        true,
      );
      paceCoords = paceEntries.map((e) => ({
        id: e.p.id,
        idx: e.idx,
        x: xAt(e.idx),
        y: paceToY(e.val),
        pt: e.p,
      }));
      paceLinePath = buildSmoothBezierPath(paceCoords);
    }

    const hrEntries = pts
      .map((p, idx) => ({ p, idx, val: p.avgHr }))
      .filter(
        (e): e is { p: ProgressionPoint; idx: number; val: number } =>
          e.val != null && Number.isFinite(e.val) && e.val > 0,
      );
    let hrCoords: Array<{ id: string; idx: number; x: number; y: number }> = [];
    let hrLinePath = '';
    if (hrEntries.length > 0) {
      const hrToY = buildScaleY(
        hrEntries.map((e) => e.val),
        16,
        SVG_H - 16,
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

    // 3. Plot Kadens (tanpa pita target kadens)
    const cadEntries = pts
      .map((p, idx) => ({ p, idx, val: p.cadenceSpm }))
      .filter(
        (e): e is { p: ProgressionPoint; idx: number; val: number } =>
          e.val != null && Number.isFinite(e.val) && e.val > 0,
      );
    let cadPlot: {
      coords: Array<{ id: string; idx: number; x: number; y: number; pt: ProgressionPoint }>;
      linePath: string;
      avgVal: number;
      avgY: number;
    } | null = null;
    if (cadEntries.length > 0) {
      const cadToY = buildScaleY(
        cadEntries.map((e) => e.val),
        16,
        SVG_H - 16,
        false,
      );
      const coords = cadEntries.map((e) => ({
        id: e.p.id,
        idx: e.idx,
        x: xAt(e.idx),
        y: cadToY(e.val),
        pt: e.p,
      }));
      const avgVal = cadEntries.reduce((s, e) => s + e.val, 0) / cadEntries.length;
      cadPlot = {
        coords,
        linePath: buildSmoothBezierPath(coords),
        avgVal,
        avgY: cadToY(avgVal),
      };
    }

    const xCoords = pts.map((p, idx) => ({ id: p.id, idx, x: xAt(idx), pt: p }));

    return {
      pts,
      xCoords,
      firstPt,
      lastPt,
      efPlot,
      paceCoords,
      paceLinePath,
      hrCoords,
      hrLinePath,
      cadPlot,
    };
  }, [chartData]);

  const layout = useMemo(() => {
    if (!geometry) return null;
    const n = geometry.pts.length;
    const safeIdx =
      selectedIdx != null && selectedIdx >= 0 && selectedIdx < n ? selectedIdx : n - 1;
    return {
      ...geometry,
      safeIdx,
      activePt: geometry.pts[safeIdx],
    };
  }, [geometry, selectedIdx]);

  const selectNearestByClientX = (clientX: number, svgEl: SVGSVGElement) => {
    if (!geometry || geometry.xCoords.length === 0) return;
    const rect = svgEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * SVG_W;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (const item of geometry.xCoords) {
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

  const activeTypeLabel =
    typeFilter === 'easy_long' ? 'Easy & Long' : typeFilter === 'speed' ? 'Speed' : null;
  const activeRangeLabel = [
    rangeFilter === '4w' ? '4 minggu' : rangeFilter === '8w' ? '8 minggu' : 'semua periode',
    activeTypeLabel,
  ]
    .filter(Boolean)
    .join(' · ');

  const efSummary = useMemo(() => {
    if (!layout?.efPlot) return null;
    const pt = layout.activePt;
    if (pt.ef == null) return 'Pilih titik pada grafik untuk melihat efisiensi sesi.';
    const avg = layout.efPlot.avgVal;
    const diff = pt.ef - avg;
    const comparison =
      Math.abs(diff) < 0.005
        ? 'setara rata-rata'
        : diff > 0
          ? 'di atas rata-rata'
          : 'di bawah rata-rata';
    return {
      date: pt.dateFull,
      value: dec(pt.ef, 2),
      avg: dec(avg, 2),
      comparison,
    };
  }, [layout]);

  return (
    <section aria-label="Grafik Tren Perkembangan" className="space-y-3">
      {!embedded && (
        <h2 className="font-display text-lg font-extrabold text-white">Grafik tren</h2>
      )}

      {/* Selector 1 grafik aktif: Efisiensi | Pace & HR | Kadens */}
      <div
        role="tablist"
        aria-label="Pilih grafik tren"
        className="flex gap-1 rounded-[16px] bg-[#161619] p-1"
      >
        {METRIC_TABS.map((tab) => {
          const active = activeMetric === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveMetric(tab.id)}
              className={`min-h-[44px] flex-1 whitespace-nowrap rounded-xl px-2 text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                active
                  ? 'bg-[#2A2A30] text-white'
                  : 'bg-transparent text-[#A1A1AA] hover:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Filter rentang & tipe ringkas */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div role="group" aria-label="Filter rentang waktu" className="flex items-center gap-1">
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
                className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                  active
                    ? 'bg-[#2A2A30] text-white'
                    : 'text-[#A1A1AA] hover:text-zinc-200'
                }`}
              >
                {r.label}
              </button>
            );
          })}
        </div>

        <div role="group" aria-label="Filter tipe sesi" className="flex items-center gap-1">
          {TYPE_TABS.map((t) => {
            const active = typeFilter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setTypeFilter(t.id);
                  setSelectedIdx(null);
                }}
                className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                  active
                    ? 'bg-[#2A2A30] text-white'
                    : 'text-[#A1A1AA] hover:text-zinc-200'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 1 Kartu Grafik Tunggal */}
      {layout ? (
        <div className="flex flex-col gap-3 rounded-[20px] bg-[#161619] p-4">
          {activeMetric === 'ef' && (
            <>
              {typeof efSummary === 'object' && efSummary !== null ? (
                <p className="text-[15px] leading-relaxed text-[#F4F4F5]">
                  Efisiensi sesi {efSummary.date}{' '}
                  <strong className="font-mono font-bold tabular-nums text-white">
                    {efSummary.value}
                  </strong>
                  , {efSummary.comparison} {activeRangeLabel} (
                  <span className="font-mono font-bold tabular-nums text-white">
                    {efSummary.avg}
                  </span>
                  ).
                </p>
              ) : (
                <p className="text-[15px] leading-relaxed text-[#F4F4F5]">
                  {efSummary ?? 'Belum ada data detak jantung untuk menghitung efisiensi.'}
                </p>
              )}

              {layout.efPlot ? (
                <>
                  <div className="select-none" style={{ WebkitTapHighlightColor: 'transparent' }}>
                    <svg
                      viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                      className="h-32 w-full select-none outline-none"
                      style={{ touchAction: 'pan-y' }}
                      role="img"
                      aria-label={`Tren efisiensi dari ${layout.firstPt.shortLabel} sampai ${layout.lastPt.shortLabel}, rata-rata ${dec(layout.efPlot.avgVal, 2)}`}
                      {...pointerHandlers}
                    >
                      <line
                        x1="0"
                        y1={layout.efPlot.avgY.toFixed(1)}
                        x2={SVG_W}
                        y2={layout.efPlot.avgY.toFixed(1)}
                        stroke="#52525B"
                        strokeDasharray="4 4"
                        strokeWidth="1.2"
                      />

                      {layout.efPlot.coords.length > 1 && (
                        <path
                          d={layout.efPlot.linePath}
                          fill="none"
                          stroke="#C6F432"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}

                      <g className="pointer-events-none">
                        {layout.efPlot.coords.map((c) => {
                          const isSel = c.idx === layout.safeIdx;
                          return (
                            <circle
                              key={`ef-dot-${c.id}`}
                              cx={c.x.toFixed(1)}
                              cy={c.y.toFixed(1)}
                              r={isSel ? 5 : 4}
                              fill={isSel ? '#C6F432' : '#161619'}
                              stroke="#C6F432"
                              strokeWidth="2"
                            />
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
                          className="cursor-pointer outline-none"
                          role="button"
                          tabIndex={0}
                          aria-label={`${c.pt.dateFull}: efisiensi ${dec(c.pt.ef ?? 0, 2)}`}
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

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA]">
                    <span>{layout.firstPt.shortLabel}</span>
                    <span>
                      Garis putus: rata-rata{' '}
                      <span className="font-mono font-bold tabular-nums text-zinc-200">
                        {dec(layout.efPlot.avgVal, 2)}
                      </span>
                    </span>
                    <span>{layout.lastPt.shortLabel}</span>
                  </div>

                  <p className="text-xs leading-relaxed text-[#A1A1AA]">
                    Naik berarti jantung bekerja lebih hemat.
                    {chartData.isWeeklyGrouped ? ' Data dikelompokkan mingguan.' : ''}
                  </p>
                </>
              ) : (
                <p className="text-xs leading-relaxed text-[#A1A1AA]">
                  Belum ada sesi dengan data detak jantung pada filter ini.
                </p>
              )}
            </>
          )}

          {activeMetric === 'pace_hr' && (
            <>
              <p className="text-[15px] leading-relaxed text-[#F4F4F5]">
                Sesi {layout.activePt.dateFull}: pace{' '}
                <strong className="font-mono font-bold tabular-nums text-white">
                  {fmtPace(layout.activePt.paceSecPerKm)}
                </strong>
                {' /km'}
                {layout.activePt.avgHr != null ? (
                  <>
                    {' '}dengan HR{' '}
                    <strong className="font-mono font-bold tabular-nums text-white">
                      {layout.activePt.avgHr}
                    </strong>
                    {' bpm'}.
                  </>
                ) : (
                  '.'
                )}
              </p>

              <div className="select-none" style={{ WebkitTapHighlightColor: 'transparent' }}>
                <svg
                  viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                  className="h-32 w-full select-none outline-none"
                  style={{ touchAction: 'pan-y' }}
                  role="img"
                  aria-label={`Tren pace dan detak jantung dari ${layout.firstPt.shortLabel} sampai ${layout.lastPt.shortLabel}`}
                  {...pointerHandlers}
                >
                  {[24, 64, 104].map((y) => (
                    <line
                      key={y}
                      x1="0"
                      y1={y}
                      x2={SVG_W}
                      y2={y}
                      stroke="#29292E"
                      strokeDasharray="3 3"
                      strokeWidth="1"
                    />
                  ))}

                  {layout.paceCoords.length > 1 && (
                    <path
                      d={layout.paceLinePath}
                      fill="none"
                      stroke="#F4F4F5"
                      strokeWidth="2.4"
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

                  <g className="pointer-events-none">
                    {layout.paceCoords.map((c) => {
                      const isSel = c.idx === layout.safeIdx;
                      return (
                        <circle
                          key={`p-dot-${c.id}`}
                          cx={c.x.toFixed(1)}
                          cy={c.y.toFixed(1)}
                          r={isSel ? 5 : 3.5}
                          fill={isSel ? '#F4F4F5' : '#161619'}
                          stroke="#F4F4F5"
                          strokeWidth="2"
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
                          r={isSel ? 4.5 : 3}
                          fill={isSel ? '#FB7185' : '#161619'}
                          stroke="#FB7185"
                          strokeWidth="1.8"
                        />
                      );
                    })}
                  </g>

                  {layout.paceCoords.map((c) => (
                    <circle
                      key={`p-hit-${c.id}`}
                      cx={c.x.toFixed(1)}
                      cy={c.y.toFixed(1)}
                      r="18"
                      fill="transparent"
                      className="cursor-pointer outline-none"
                      role="button"
                      tabIndex={0}
                      aria-label={`${c.pt.dateFull}: pace ${fmtPace(c.pt.paceSecPerKm)} per km${c.pt.avgHr != null ? `, HR ${c.pt.avgHr} bpm` : ''}`}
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

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA]">
                <span>{layout.firstPt.shortLabel}</span>
                <div className="flex items-center gap-3">
                  <span className="text-zinc-200">— Pace</span>
                  <span className="text-rose-300">- - HR</span>
                </div>
                <span>{layout.lastPt.shortLabel}</span>
              </div>

              <p className="text-xs leading-relaxed text-[#A1A1AA]">
                Garis pace naik berarti lari lebih cepat.
                {chartData.isWeeklyGrouped ? ' Data dikelompokkan mingguan.' : ''}
              </p>
            </>
          )}

          {activeMetric === 'cadence' && (
            <>
              {layout.cadPlot ? (
                <>
                  <p className="text-[15px] leading-relaxed text-[#F4F4F5]">
                    {layout.activePt.cadenceSpm != null ? (
                      <>
                        Kadens sesi {layout.activePt.dateFull}{' '}
                        <strong className="font-mono font-bold tabular-nums text-white">
                          {layout.activePt.cadenceSpm}
                        </strong>
                        {' spm'}, rata-rata {activeRangeLabel}{' '}
                        <strong className="font-mono font-bold tabular-nums text-white">
                          {Math.round(layout.cadPlot.avgVal)}
                        </strong>
                        {' spm'}.
                      </>
                    ) : (
                      'Pilih titik pada grafik untuk melihat kadens sesi.'
                    )}
                  </p>

                  <div className="select-none" style={{ WebkitTapHighlightColor: 'transparent' }}>
                    <svg
                      viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                      className="h-32 w-full select-none outline-none"
                      style={{ touchAction: 'pan-y' }}
                      role="img"
                      aria-label={`Tren kadens dari ${layout.firstPt.shortLabel} sampai ${layout.lastPt.shortLabel}, rata-rata ${Math.round(layout.cadPlot.avgVal)} spm`}
                      {...pointerHandlers}
                    >
                      <line
                        x1="0"
                        y1={layout.cadPlot.avgY.toFixed(1)}
                        x2={SVG_W}
                        y2={layout.cadPlot.avgY.toFixed(1)}
                        stroke="#52525B"
                        strokeDasharray="4 4"
                        strokeWidth="1.2"
                      />

                      {layout.cadPlot.coords.length > 1 && (
                        <path
                          d={layout.cadPlot.linePath}
                          fill="none"
                          stroke="#7DD3FC"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}

                      <g className="pointer-events-none">
                        {layout.cadPlot.coords.map((c) => {
                          const isSel = c.idx === layout.safeIdx;
                          return (
                            <circle
                              key={`cad-dot-${c.id}`}
                              cx={c.x.toFixed(1)}
                              cy={c.y.toFixed(1)}
                              r={isSel ? 5 : 4}
                              fill={isSel ? '#7DD3FC' : '#161619'}
                              stroke="#7DD3FC"
                              strokeWidth="2"
                            />
                          );
                        })}
                      </g>

                      {layout.cadPlot.coords.map((c) => (
                        <circle
                          key={`cad-hit-${c.id}`}
                          cx={c.x.toFixed(1)}
                          cy={c.y.toFixed(1)}
                          r="18"
                          fill="transparent"
                          className="cursor-pointer outline-none"
                          role="button"
                          tabIndex={0}
                          aria-label={`${c.pt.dateFull}: kadens ${c.pt.cadenceSpm ?? 0} spm`}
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

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA]">
                    <span>{layout.firstPt.shortLabel}</span>
                    <span>
                      Garis putus: rata-rata{' '}
                      <span className="font-mono font-bold tabular-nums text-zinc-200">
                        {Math.round(layout.cadPlot.avgVal)}
                      </span>{' '}
                      spm
                    </span>
                    <span>{layout.lastPt.shortLabel}</span>
                  </div>

                  <p className="text-xs leading-relaxed text-[#A1A1AA]">
                    Ketuk atau geser titik pada grafik untuk memeriksa sesi.
                    {chartData.isWeeklyGrouped ? ' Data dikelompokkan mingguan.' : ''}
                  </p>
                </>
              ) : (
                <p className="text-xs leading-relaxed text-[#A1A1AA]">
                  Belum ada data kadens pada rentang dan filter ini.
                </p>
              )}
            </>
          )}
        </div>
      ) : (
        <p className="px-1 py-2 text-xs text-[#A1A1AA]">
          Belum ada sesi lari yang cocok dengan filter rentang waktu dan tipe sesi ini.
        </p>
      )}
    </section>
  );
}
